"""Business accounts: models, the storage contract and the HTTP routes.

Authorisation lives in the store, not the routes. Both stores answer "not a member" with
NotFound (so a business id never reveals whether it exists) and "member but not owner" with
Forbidden. The Postgres store gets this from row-level security plus an explicit role lookup;
the in-memory store mirrors it, and one shared test suite runs against both.
"""

from datetime import datetime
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


class BusinessStore(Protocol):
    def create(self, user: UUID, name: str) -> Business: ...
    def list_for(self, user: UUID) -> list[Business]: ...
    def get(self, user: UUID, business: UUID) -> Business: ...
    def rename(self, user: UUID, business: UUID, name: str) -> Business: ...
    def members(self, user: UUID, business: UUID) -> list[Member]: ...
    def set_role(self, user: UUID, business: UUID, member: UUID, role: Role) -> Member: ...
    def remove_member(self, user: UUID, business: UUID, member: UUID) -> None: ...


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
        StoreUnavailable,
        handler(503, "service_unavailable", "Business data is temporarily unavailable."),
    )
