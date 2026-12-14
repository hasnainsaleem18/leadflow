"""Capture forms: one per business, addressed by a rotatable public key.

Members can see their business's form; only owners can change it or rotate the key. The
`/public` route needs no sign-in: it answers only for a current key of a switched-on form.
"""

import re
import secrets
from datetime import datetime
from typing import Annotated, Protocol, Self
from uuid import UUID

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, StrictBool, StringConstraints, model_validator

from app.auth import CurrentUser
from app.errors import error_response

DEFAULT_HEADING = "Contact us"
_KEY_PATTERN = re.compile(r"lf_[0-9a-f]{32}")

Heading = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True,
        min_length=1,
        max_length=120,
        pattern=r"^[^\x00-\x1f\x7f-\x9f]*$",
    ),
]


def new_form_key() -> str:
    """Same shape as the database default: 122 random bits."""
    return f"lf_{secrets.token_hex(16)}"


class FormUnavailable(Exception):
    """The key is unknown or rotated, or its form is switched off."""


class CaptureForm(BaseModel):
    public_key: str
    heading: str
    enabled: bool
    key_created_at: datetime


class CaptureFormUpdate(BaseModel):
    """Send only what should change."""

    model_config = ConfigDict(extra="forbid")

    heading: Heading | None = None
    enabled: StrictBool | None = None

    @model_validator(mode="after")
    def require_a_change(self) -> Self:
        if not self.model_fields_set:
            raise ValueError("send heading, enabled or both")
        if any(getattr(self, field) is None for field in self.model_fields_set):
            raise ValueError("fields cannot be null")
        return self


class PublicForm(BaseModel):
    """Everything a visitor may learn from a key. Deliberately no ids."""

    business_name: str
    heading: str


class FormStore(Protocol):
    def get_form(self, user: UUID, business: UUID) -> CaptureForm: ...
    def update_form(
        self, user: UUID, business: UUID, heading: str | None, enabled: bool | None
    ) -> CaptureForm: ...
    def rotate_form_key(self, user: UUID, business: UUID) -> CaptureForm: ...
    def public_form(self, key: str) -> PublicForm: ...


def get_form_store(request: Request) -> FormStore:
    store: FormStore | None = request.app.state.business_store
    if store is None:
        raise HTTPException(503, "Business data is temporarily unavailable.")
    return store


Store = Annotated[FormStore, Depends(get_form_store)]

router = APIRouter(prefix="/businesses/{business_id}/form", tags=["capture forms"])
public_router = APIRouter(prefix="/public/forms", tags=["public"])


@router.get("")
def get_form(business_id: UUID, user: CurrentUser, store: Store) -> CaptureForm:
    return store.get_form(user.id, business_id)


@router.patch("")
def update_form(
    business_id: UUID, body: CaptureFormUpdate, user: CurrentUser, store: Store
) -> CaptureForm:
    """Owners only."""
    return store.update_form(user.id, business_id, body.heading, body.enabled)


@router.post("/rotate-key")
def rotate_key(business_id: UUID, user: CurrentUser, store: Store) -> CaptureForm:
    """Owners only. The old key stops working at once."""
    return store.rotate_form_key(user.id, business_id)


@public_router.get("/{public_key}")
def public_form(public_key: str, store: Store, response: Response) -> PublicForm:
    # Not cached, so rotating or switching off takes effect immediately.
    response.headers["Cache-Control"] = "no-store"
    # A malformed key gets the same answer as an unknown one, without touching the database.
    if not _KEY_PATTERN.fullmatch(public_key):
        raise FormUnavailable
    return store.public_form(public_key)


def install_form_errors(app: FastAPI) -> None:
    async def unavailable(request: Request, exc: Exception) -> Response:
        return error_response(request, 404, "form_not_found", "This form is not available.")

    app.add_exception_handler(FormUnavailable, unavailable)
