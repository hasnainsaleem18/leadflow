"""Business accounts: models, the storage contract and the HTTP routes.

Authorisation lives in the store, not the routes. Both stores answer "not a member" with
NotFound (so a business id never reveals whether it exists) and "member but not owner" with
Forbidden. The Postgres store gets this from row-level security plus an explicit role lookup;
the in-memory store mirrors it, and one shared test suite runs against both.
"""

import hashlib
import secrets
from datetime import datetime, timedelta
from typing import Annotated, Literal, Protocol
from uuid import UUID

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request, Response
from pydantic import BaseModel, StringConstraints

from app.auth import CurrentUser
from app.errors import error_response

Role = Literal["owner", "member"]
# Control characters are refused: Postgres cannot store NUL, and the rest have no place in a name.
BusinessName = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True,
        min_length=1,
        max_length=120,
        pattern=r"^[^\x00-\x1f\x7f-\x9f]*$",
    ),
]


class NotFound(Exception):
    """The business or member does not exist, or the caller cannot see it."""


class Forbidden(Exception):
    """The caller can see the business but is not allowed to do this."""


class LastOwner(Exception):
    """The change would leave the business without an owner."""


class InviteInvalid(Exception):
    """The code is unknown, used, revoked, expired or meant for someone else."""


class InviteConflict(Exception):
    """Another invite for the same address was created at the same moment."""


class StoreUnavailable(Exception):
    """The database is not configured or cannot be reached."""


class Business(BaseModel):
    id: UUID
    name: str
    role: Role  # the caller's role in this business
    created_at: datetime


class Member(BaseModel):
    user_id: UUID
    role: Role
    created_at: datetime


class NewBusiness(BaseModel):
    name: BusinessName


class BusinessUpdate(BaseModel):
    name: BusinessName


class RoleUpdate(BaseModel):
    role: Role


INVITE_LIFETIME = timedelta(days=7)  # must match the database default

# ASCII only, so lower-casing agrees between Python and Postgres.
InviteEmail = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True,
        to_lower=True,
        max_length=254,
        pattern=r"^[!-?A-~]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$",
    ),
]
InviteCode = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, min_length=20, max_length=100, pattern=r"^[A-Za-z0-9_-]+$"
    ),
]


def new_invite_code() -> str:
    return secrets.token_urlsafe(32)


def hash_invite_code(code: str) -> bytes:
    return hashlib.sha256(code.encode()).digest()


class NewInvite(BaseModel):
    email: InviteEmail
    role: Role = "member"


class Invite(BaseModel):
    id: UUID
    email: str
    role: Role
    created_at: datetime
    expires_at: datetime


class IssuedInvite(Invite):
    code: str  # shown once, when the invite is created


class AcceptInvite(BaseModel):
    code: InviteCode


class BusinessStore(Protocol):
    def create(self, user: UUID, name: str) -> Business: ...
    def list_for(self, user: UUID) -> list[Business]: ...
    def get(self, user: UUID, business: UUID) -> Business: ...
    def rename(self, user: UUID, business: UUID, name: str) -> Business: ...
    def members(self, user: UUID, business: UUID) -> list[Member]: ...
    def set_role(self, user: UUID, business: UUID, member: UUID, role: Role) -> Member: ...
    def remove_member(self, user: UUID, business: UUID, member: UUID) -> None: ...
    def create_invite(self, user: UUID, business: UUID, email: str, role: Role) -> IssuedInvite: ...
    def invites(self, user: UUID, business: UUID) -> list[Invite]: ...
    def revoke_invite(self, user: UUID, business: UUID, invite: UUID) -> None: ...
    def accept_invite(self, user: UUID, email: str | None, code: str) -> Business: ...


def get_store(request: Request) -> BusinessStore:
    store: BusinessStore | None = request.app.state.business_store
    if store is None:
        raise HTTPException(503, "Business data is temporarily unavailable.")
    return store


Store = Annotated[BusinessStore, Depends(get_store)]

router = APIRouter(prefix="/businesses", tags=["businesses"])


@router.post("", status_code=201)
def create_business(body: NewBusiness, user: CurrentUser, store: Store) -> Business:
    return store.create(user.id, body.name)


@router.get("")
def list_businesses(user: CurrentUser, store: Store) -> list[Business]:
    return store.list_for(user.id)


@router.get("/{business_id}")
def get_business(business_id: UUID, user: CurrentUser, store: Store) -> Business:
    return store.get(user.id, business_id)


@router.patch("/{business_id}")
def rename_business(
    business_id: UUID, body: BusinessUpdate, user: CurrentUser, store: Store
) -> Business:
    return store.rename(user.id, business_id, body.name)


@router.get("/{business_id}/members")
def list_members(business_id: UUID, user: CurrentUser, store: Store) -> list[Member]:
    return store.members(user.id, business_id)


@router.patch("/{business_id}/members/{member_id}")
def change_role(
    business_id: UUID, member_id: UUID, body: RoleUpdate, user: CurrentUser, store: Store
) -> Member:
    return store.set_role(user.id, business_id, member_id, body.role)


@router.delete("/{business_id}/members/{member_id}", status_code=204)
def remove_member(business_id: UUID, member_id: UUID, user: CurrentUser, store: Store) -> Response:
    """Owners can remove anyone; anyone can remove themselves (leave)."""
    store.remove_member(user.id, business_id, member_id)
    return Response(status_code=204)


@router.post("/{business_id}/invites", status_code=201)
def create_invite(
    business_id: UUID, body: NewInvite, user: CurrentUser, store: Store, response: Response
) -> IssuedInvite:
    """Owners only. Nothing is emailed: pass the returned code to the person yourself.
    Inviting the same address again replaces the earlier code."""
    response.headers["Cache-Control"] = "no-store"
    return store.create_invite(user.id, business_id, body.email, body.role)


@router.get("/{business_id}/invites")
def list_invites(business_id: UUID, user: CurrentUser, store: Store) -> list[Invite]:
    """Owners only. Open, unexpired invites."""
    return store.invites(user.id, business_id)


@router.delete("/{business_id}/invites/{invite_id}", status_code=204)
def revoke_invite(business_id: UUID, invite_id: UUID, user: CurrentUser, store: Store) -> Response:
    store.revoke_invite(user.id, business_id, invite_id)
    return Response(status_code=204)


invites_router = APIRouter(prefix="/invites", tags=["invites"])


# The code travels in the body so it never appears in URLs or access logs.
@invites_router.post("/accept")
def accept_invite(body: AcceptInvite, user: CurrentUser, store: Store) -> Business:
    return store.accept_invite(user.id, user.email, body.code)


def install_business_errors(app: FastAPI) -> None:
    def handler(status: int, code: str, message: str):  # type: ignore[no-untyped-def]
        async def respond(request: Request, exc: Exception) -> Response:
            return error_response(request, status, code, message)

        return respond

    app.add_exception_handler(NotFound, handler(404, "not_found", "Not found."))
    app.add_exception_handler(
        Forbidden, handler(403, "forbidden", "You do not have permission to do that.")
    )
    app.add_exception_handler(
        LastOwner, handler(409, "last_owner", "A business must keep at least one owner.")
    )
    app.add_exception_handler(
        InviteInvalid,
        handler(
            404,
            "invite_invalid",
            "That invite code does not work for this account. Check you are signed in with "
            "the invited email address, or ask for a new code.",
        ),
    )
    app.add_exception_handler(
        InviteConflict, handler(409, "conflict", "That address was just invited. Try again.")
    )
    app.add_exception_handler(
        StoreUnavailable,
        handler(503, "service_unavailable", "Business data is temporarily unavailable."),
    )
