"""Notes on leads: routes, rules and the storage contract.

Any member of a business may read a lead's notes and add one. The author is the signed-in user,
taken from the token and never from the request. Only the author may edit a note, and only its
text; the author or an owner may delete it. A caller who is not a member gets the same 404 as for
a business that does not exist, and a note of another business or lead is a 404 too.

Note text is stored as plain text: surrounding whitespace is trimmed, line breaks are kept, and
other control characters are refused. Clients must show it as text, never as HTML.
"""

from datetime import datetime
from typing import Annotated, Protocol
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, StringConstraints

from app.auth import CurrentUser

MAX_NOTE_LENGTH = 5000
MAX_NOTES_PER_PAGE = 100
DEFAULT_NOTES_PER_PAGE = 50

# Newline and tab are allowed; every other control character is not (NUL cannot be stored at all).
NoteBody = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True,
        min_length=1,
        max_length=MAX_NOTE_LENGTH,
        pattern=r"^[^\x00-\x08\x0b-\x1f\x7f-\x9f]*$",
    ),
]


class NoteInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    body: NoteBody


class Note(BaseModel):
    id: UUID
    lead_id: UUID
    author_id: UUID | None  # null if the author's account has since been deleted
    body: str
    created_at: datetime
    updated_at: datetime  # equals created_at until the note is edited


class NotePage(BaseModel):
    items: list[Note]  # newest first
    total: int  # all notes on the lead, not just this page
    has_more: bool


class NoteStore(Protocol):
    def list_notes(
        self, user: UUID, business: UUID, lead: UUID, limit: int, offset: int
    ) -> NotePage:
        """Newest first. Raises NotFound for a non-member and for a lead not in the business."""
        ...

    def add_note(self, user: UUID, business: UUID, lead: UUID, body: str) -> Note:
        """Same NotFound rules as list_notes."""
        ...

    def edit_note(self, user: UUID, business: UUID, lead: UUID, note: UUID, body: str) -> Note:
        """Raises NotFound for an unseen note and Forbidden when the caller is not the author."""
        ...

    def delete_note(self, user: UUID, business: UUID, lead: UUID, note: UUID) -> None:
        """Raises NotFound for an unseen note and Forbidden unless author or business owner."""
        ...


def get_note_store(request: Request) -> NoteStore:
    store: NoteStore | None = request.app.state.business_store
    if store is None:
        raise HTTPException(503, "Business data is temporarily unavailable.")
    return store


Store = Annotated[NoteStore, Depends(get_note_store)]

router = APIRouter(prefix="/businesses/{business_id}/leads/{lead_id}/notes", tags=["notes"])


@router.get("", summary="List a lead's notes")
def list_notes(
    business_id: UUID,
    lead_id: UUID,
    user: CurrentUser,
    store: Store,
    limit: Annotated[int, Query(ge=1, le=MAX_NOTES_PER_PAGE)] = DEFAULT_NOTES_PER_PAGE,
    offset: Annotated[int, Query(ge=0, le=100_000)] = 0,
) -> NotePage:
    """Newest first, `limit` (1-100, default 50) at a time. Members only."""
    return store.list_notes(user.id, business_id, lead_id, limit, offset)


@router.post("", status_code=201, summary="Add a note to a lead")
def add_note(
    business_id: UUID, lead_id: UUID, body: NoteInput, user: CurrentUser, store: Store
) -> Note:
    """Any member may add a note. The text is 1-5000 characters after trimming; line breaks are
    kept. The author is the caller.
    """
    return store.add_note(user.id, business_id, lead_id, body.body)


@router.patch("/{note_id}", summary="Edit a note")
def edit_note(
    business_id: UUID,
    lead_id: UUID,
    note_id: UUID,
    body: NoteInput,
    user: CurrentUser,
    store: Store,
) -> Note:
    """Only the author may edit a note (403 for anyone else, owners included)."""
    return store.edit_note(user.id, business_id, lead_id, note_id, body.body)


@router.delete("/{note_id}", status_code=204, summary="Delete a note")
def delete_note(
    business_id: UUID, lead_id: UUID, note_id: UUID, user: CurrentUser, store: Store
) -> Response:
    """The author or an owner of the business may delete a note; other members get a 403."""
    store.delete_note(user.id, business_id, lead_id, note_id)
    return Response(status_code=204)
