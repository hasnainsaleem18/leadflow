"""Capture forms: one per business, addressed by a rotatable public key.

Members can see their business's form; only owners can change it or rotate the key. The
`/public` route needs no sign-in: it answers only for a current key of a switched-on form.
"""

import re
import secrets
from datetime import datetime
from typing import Annotated, Any, Protocol, Self
from uuid import UUID

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StrictBool, StringConstraints, model_validator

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


ConsentText = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True,
        min_length=1,
        max_length=1000,
        pattern=r"^[^\x00-\x1f\x7f-\x9f]*$",
    ),
]


def new_form_key() -> str:
    """Same shape as the database default: 122 random bits."""
    return f"lf_{secrets.token_hex(16)}"


class FormUnavailable(Exception):
    """The key is unknown or rotated, or its form is switched off."""


class ConsentRequired(Exception):
    """The form asks for consent and the visitor did not give it."""


class ConsentChanged(Exception):
    """The visitor agreed to wording that is no longer what the form says."""


class CaptureForm(BaseModel):
    public_key: str
    heading: str
    enabled: bool
    key_created_at: datetime
    consent_text: str | None = None
    consent_version: int = 1


class CaptureFormUpdate(BaseModel):
    """Send only what should change."""

    model_config = ConfigDict(extra="forbid")

    heading: Heading | None = None
    enabled: StrictBool | None = None
    consent_text: ConsentText | None = None  # null removes the consent statement

    @model_validator(mode="after")
    def require_a_change(self) -> Self:
        if not self.model_fields_set:
            raise ValueError("send heading, enabled or consent_text")
        if any(getattr(self, field) is None for field in self.model_fields_set - {"consent_text"}):
            raise ValueError("fields cannot be null")
        return self


class PublicConsent(BaseModel):
    text: str
    version: int


class PublicForm(BaseModel):
    """Everything a visitor may learn from a key. Deliberately no ids."""

    business_name: str
    heading: str
    consent: PublicConsent | None = None


_NO_CONTROLS = r"^[^\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]*$"  # newlines and tabs are allowed
_EMAIL = r"^[^@\s\x00-\x1f\x7f-\x9f]+@[^@\s\x00-\x1f\x7f-\x9f]+\.[^@\s\x00-\x1f\x7f-\x9f]+$"
_PHONE = r"^\+?[0-9][0-9 ()./-]{1,38}[0-9]$"

# Text arrives from the public internet, so every field is bounded and stripped of control
# characters. Single-line fields reject newlines too (they would corrupt CSV export and logs).
Name = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, min_length=1, max_length=200, pattern=r"^[^\x00-\x1f\x7f-\x9f]*$"
    ),
]
Email = Annotated[
    str,
    StringConstraints(strip_whitespace=True, max_length=254, pattern=_EMAIL, to_lower=True),
]
Phone = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=3, max_length=40, pattern=_PHONE)
]
Company = Annotated[
    str,
    StringConstraints(strip_whitespace=True, max_length=200, pattern=r"^[^\x00-\x1f\x7f-\x9f]*$"),
]
Message = Annotated[
    str, StringConstraints(strip_whitespace=True, max_length=5000, pattern=_NO_CONTROLS)
]


class NewLead(BaseModel):
    """What a visitor may submit. Unknown fields are refused, never silently dropped, so a
    visitor cannot try to set ids, the business, the source or a score."""

    model_config = ConfigDict(extra="forbid", strict=True)

    name: Name
    email: Email | None = None
    phone: Phone | None = None
    company: Company | None = None
    message: Message | None = None
    # Honeypot. The form hides this field from people, so only a bot fills it in. Never stored.
    website: str | None = Field(default=None, exclude=True, repr=False)

    # The version of the form's consent statement the visitor ticked. Checked, not stored as is.
    consent_version: int | None = Field(default=None, ge=1, le=2_147_483_647, exclude=True)

    @property
    def looks_automated(self) -> bool:
        return bool(self.website and self.website.strip())

    @model_validator(mode="after")
    def need_a_way_to_reach_them(self) -> Self:
        if self.email is None and self.phone is None:
            raise ValueError("give an email address or a phone number")
        return self

    @model_validator(mode="after")
    def blank_means_missing(self) -> Self:
        # A form that posts "" for an untouched field is the same as leaving it out.
        for field in ("company", "message"):
            if getattr(self, field) == "":
                setattr(self, field, None)
        return self


class LeadReceipt(BaseModel):
    """The visitor learns only that it worked. No lead id, so nothing can be looked up later."""

    received: bool = True


class FormStore(Protocol):
    def get_form(self, user: UUID, business: UUID) -> CaptureForm: ...
    def update_form(
        self, user: UUID, business: UUID, changes: CaptureFormUpdate
    ) -> CaptureForm: ...
    def rotate_form_key(self, user: UUID, business: UUID) -> CaptureForm: ...
    def public_form(self, key: str) -> PublicForm: ...
    def submit_lead(self, key: str, lead: NewLead) -> None: ...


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
    return store.update_form(user.id, business_id, body)


@router.post("/rotate-key")
def rotate_key(business_id: UUID, user: CurrentUser, store: Store) -> CaptureForm:
    """Owners only. The old key stops working at once."""
    return store.rotate_form_key(user.id, business_id)


class ErrorBody(BaseModel):
    code: str
    message: str
    request_id: str
    details: list[dict[str, str]]


class ErrorResponse(BaseModel):
    """The shape of every error the API returns."""

    error: ErrorBody


_UNAVAILABLE: dict[int | str, dict[str, Any]] = {
    404: {
        "model": ErrorResponse,
        "description": "The key is unknown, rotated, malformed or the form is switched off. "
        "All four look the same on purpose.",
    }
}
_RATE_LIMITED: dict[int | str, dict[str, Any]] = {
    429: {
        "model": ErrorResponse,
        "description": "Too many requests from this address. `Retry-After` gives seconds to wait.",
    }
}


@public_router.get(
    "/{public_key}",
    summary="Read a capture form",
    responses={**_UNAVAILABLE, **_RATE_LIMITED},
)
def public_form(public_key: str, store: Store, response: Response) -> PublicForm:
    """The business name, heading and consent wording a visitor is shown. Needs no sign-in."""
    # Not cached, so rotating or switching off takes effect immediately.
    response.headers["Cache-Control"] = "no-store"
    # A malformed key gets the same answer as an unknown one, without touching the database.
    if not _KEY_PATTERN.fullmatch(public_key):
        raise FormUnavailable
    return store.public_form(public_key)


@public_router.post(
    "/{public_key}/leads",
    status_code=201,
    summary="Submit a lead",
    responses={
        **_UNAVAILABLE,
        **_RATE_LIMITED,
        409: {
            "model": ErrorResponse,
            "description": "`consent_changed`: the wording changed since the form was read.",
        },
        413: {"model": ErrorResponse, "description": "The body is over 64 KiB."},
        422: {
            "model": ErrorResponse,
            "description": "A field is invalid (`details` names it, never its value), or "
            "`consent_required`: the form has a consent statement and `consent_version` is "
            "missing.",
        },
    },
)
def submit_lead(public_key: str, lead: NewLead, store: Store, response: Response) -> LeadReceipt:
    """Add a lead to the business that owns the key. Needs no sign-in.

    Anyone holding the current key of a switched-on form may do this. The business comes from the
    key, never from the body. Answers `201 {"received": true}` and nothing else, so a visitor
    learns nothing about other leads.
    """
    response.headers["Cache-Control"] = "no-store"
    if not _KEY_PATTERN.fullmatch(public_key):
        raise FormUnavailable
    if lead.looks_automated:
        # Answer exactly as for a real lead, including the 404 for a dead key, but store nothing.
        store.public_form(public_key)
    else:
        store.submit_lead(public_key, lead)
    return LeadReceipt()


def install_form_errors(app: FastAPI) -> None:
    async def unavailable(request: Request, exc: Exception) -> Response:
        return error_response(request, 404, "form_not_found", "This form is not available.")

    async def consent_required(request: Request, exc: Exception) -> Response:
        message = "Please agree to the consent statement to send this form."
        return error_response(request, 422, "consent_required", message)

    async def consent_changed(request: Request, exc: Exception) -> Response:
        message = "The consent statement has changed. Reload the form and try again."
        return error_response(request, 409, "consent_changed", message)

    app.add_exception_handler(FormUnavailable, unavailable)
    app.add_exception_handler(ConsentRequired, consent_required)
    app.add_exception_handler(ConsentChanged, consent_changed)
