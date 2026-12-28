"""Reading leads and moving them through the pipeline: routes, rules and the storage contract.

Any member of a business may list its leads and move them between stages. A caller who is not a
member gets the same 404 as for a business that does not exist. Paging is by page number and size,
and every sort ends in the lead id, so a page boundary never repeats or skips a lead.

Stages are a fixed, ordered list. A lead may move to any stage from any other (people make
mistakes), and every real change is recorded in an append-only history. Moving a lead to the stage
it is already in changes nothing and records nothing.
"""

from datetime import UTC, date, datetime, time, timedelta
from typing import Annotated, Literal, Protocol, get_args
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel, ConfigDict

from app.auth import CurrentUser

SortField = Literal["created_at", "name", "company", "email"]
SortOrder = Literal["asc", "desc"]
Stage = Literal["new", "contacted", "qualified", "proposal", "won", "lost"]
Source = Literal["manual", "form", "import", "api"]
STAGES: tuple[Stage, ...] = get_args(Stage)  # pipeline order, first to last
SOURCES: tuple[Source, ...] = get_args(Source)
MAX_STAGE_HISTORY = 200
MAX_PAGE_SIZE = 100
MAX_PAGE = 10_000
MAX_SEARCH_LENGTH = 100
DEFAULT_BOARD_PER_STAGE = 20
MAX_BOARD_PER_STAGE = 50


class Lead(BaseModel):
    id: UUID
    name: str
    email: str | None
    phone: str | None
    company: str | None
    message: str | None
    source: Source
    duplicate_of: UUID | None  # the first lead from the same person, if this is a repeat
    consented_at: datetime | None  # when the visitor agreed to the form's consent statement
    stage: Stage
    stage_changed_at: datetime  # when it entered this stage (its creation time until first moved)
    created_at: datetime


class StageUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    stage: Stage


class StageChange(BaseModel):
    id: UUID
    lead_id: UUID
    from_stage: Stage
    to_stage: Stage
    changed_by: UUID | None  # a member's user id; null if the account has since been deleted
    changed_at: datetime


class LeadPage(BaseModel):
    items: list[Lead]
    page: int
    page_size: int
    total: int  # all leads of the business, not just this page
    has_more: bool


class BoardColumn(BaseModel):
    stage: Stage
    total: int  # every lead of the business in this stage, not just the ones returned
    items: list[Lead]  # the ones that entered the stage most recently, newest first
    has_more: bool


class Board(BaseModel):
    columns: list[BoardColumn]  # always one per stage, in pipeline order, even when empty


class LeadQuery(BaseModel):
    page: int = 1
    page_size: int = 25
    sort: SortField = "created_at"
    order: SortOrder = "desc"
    q: str | None = None  # search text, already trimmed; None means no search
    stages: tuple[Stage, ...] = ()  # keep only these stages; empty means every stage
    sources: tuple[Source, ...] = ()  # keep only these sources; empty means every source
    created_from: date | None = None  # first day (UTC, inclusive) a lead may have arrived
    created_to: date | None = None  # last day (UTC, inclusive) a lead may have arrived

    @property
    def created_after(self) -> datetime | None:
        """The first instant that counts: midnight UTC at the start of `created_from`."""
        return datetime.combine(self.created_from, time.min, UTC) if self.created_from else None

    @property
    def created_before(self) -> datetime | None:
        """The first instant that no longer counts: midnight UTC after `created_to`."""
        if self.created_to is None:
            return None
        return datetime.combine(self.created_to, time.min, UTC) + timedelta(days=1)

    @property
    def offset(self) -> int:
        return (self.page - 1) * self.page_size


class LeadStore(Protocol):
    def list_leads(self, user: UUID, business: UUID, query: LeadQuery) -> LeadPage: ...

    def board(self, user: UUID, business: UUID, per_stage: int) -> Board:
        """One column per stage with its total and its `per_stage` most recent arrivals."""
        ...

    def get_lead(self, user: UUID, business: UUID, lead: UUID) -> Lead:
        """Raises NotFound for a non-member and for a lead that is not in the business."""
        ...

    def move_lead(self, user: UUID, business: UUID, lead: UUID, stage: Stage) -> Lead:
        """Raises NotFound for a non-member and for a lead that is not in the business."""
        ...

    def stage_history(self, user: UUID, business: UUID, lead: UUID) -> list[StageChange]:
        """Newest change first, at most MAX_STAGE_HISTORY. Same NotFound rules as move_lead."""
        ...


def get_lead_store(request: Request) -> LeadStore:
    store: LeadStore | None = request.app.state.business_store
    if store is None:
        raise HTTPException(503, "Business data is temporarily unavailable.")
    return store


Store = Annotated[LeadStore, Depends(get_lead_store)]


def lead_query(
    page: Annotated[int, Query(ge=1, le=MAX_PAGE)] = 1,
    page_size: Annotated[int, Query(ge=1, le=MAX_PAGE_SIZE)] = 25,
    sort: SortField = "created_at",
    order: SortOrder = "desc",
    q: Annotated[str | None, Query(max_length=MAX_SEARCH_LENGTH)] = None,
    stage: Annotated[list[Stage] | None, Query(max_length=len(STAGES))] = None,
    source: Annotated[list[Source] | None, Query(max_length=len(SOURCES))] = None,
    created_from: date | None = None,
    created_to: date | None = None,
) -> LeadQuery:
    if created_from and created_to and created_from > created_to:
        raise RequestValidationError(
            [
                {
                    "type": "value_error",
                    "loc": ("query", "created_to"),
                    "msg": "The end date must not be before the start date.",
                    "input": None,
                }
            ]
        )
    text = (q or "").strip()
    return LeadQuery(
        page=page,
        page_size=page_size,
        sort=sort,
        order=order,
        q=text or None,
        # Repeats add nothing; keep pipeline order so equal filters look equal.
        stages=tuple(s for s in STAGES if s in (stage or [])),
        sources=tuple(s for s in SOURCES if s in (source or [])),
        created_from=created_from,
        created_to=created_to,
    )


def keeps(lead: Lead, query: LeadQuery) -> bool:
    """Whether a lead passes every filter and the search in `query` (used by the in-memory fake)."""
    after, before = query.created_after, query.created_before
    return (
        (not query.q or matches(lead, query.q))
        and (not query.stages or lead.stage in query.stages)
        and (not query.sources or lead.source in query.sources)
        and (after is None or lead.created_at >= after)
        and (before is None or lead.created_at < before)
    )


def matches(lead: Lead, text: str) -> bool:
    """Whether `text` appears in the lead's name, email, company or message, ignoring case."""
    needle = text.casefold()
    return any(
        needle in field.casefold()
        for field in (lead.name, lead.email, lead.company, lead.message)
        if field
    )


router = APIRouter(prefix="/businesses/{business_id}/leads", tags=["leads"])


@router.get("", summary="List a business's leads")
def list_leads(
    business_id: UUID,
    user: CurrentUser,
    store: Store,
    query: Annotated[LeadQuery, Depends(lead_query)],
) -> LeadPage:
    """Newest first by default. Members only.

    Sort by `created_at`, `name`, `company` or `email`; leads with no value for the field come
    last in either direction. Names, companies and emails sort case-insensitively.

    `q` (up to 100 characters) keeps only leads whose name, email, company or message contains
    that text, ignoring case. It is matched literally: `%`, `_` and `\\` have no special meaning.
    `total` then counts the matches. Blank `q` means no search.

    Filters combine with the search and with each other (all must hold): `stage` and `source`
    may be repeated (`stage=new&stage=contacted` means either), and `created_from` /
    `created_to` are `YYYY-MM-DD` days in UTC, both included. An unknown stage or source, a
    malformed date or an end date before the start date is a 422. `total` counts what passes.
    """
    return store.list_leads(user.id, business_id, query)


@router.get("/board", summary="Leads grouped by pipeline stage")
def board(
    business_id: UUID,
    user: CurrentUser,
    store: Store,
    per_stage: Annotated[int, Query(ge=1, le=MAX_BOARD_PER_STAGE)] = DEFAULT_BOARD_PER_STAGE,
) -> Board:
    """Six columns, one per stage, always present and in pipeline order. Each has the total
    number of leads in that stage and up to `per_stage` (1-50, default 20) of them, those that
    entered the stage most recently first. Members only.
    """
    return store.board(user.id, business_id, per_stage)


@router.get("/{lead_id}", summary="Read one lead")
def get_lead(lead_id: UUID, business_id: UUID, user: CurrentUser, store: Store) -> Lead:
    """Members only. A lead of another business, or one that does not exist, is a 404."""
    return store.get_lead(user.id, business_id, lead_id)


@router.patch("/{lead_id}/stage", summary="Move a lead to a pipeline stage")
def move_lead(
    lead_id: UUID, business_id: UUID, body: StageUpdate, user: CurrentUser, store: Store
) -> Lead:
    """Any member may move a lead to any stage: `new`, `contacted`, `qualified`, `proposal`,
    `won` or `lost`. The change is recorded with who made it and when. Moving a lead to the stage
    it is already in is allowed and records nothing.
    """
    return store.move_lead(user.id, business_id, lead_id, body.stage)


@router.get("/{lead_id}/stage-history", summary="A lead's stage changes")
def stage_history(
    lead_id: UUID, business_id: UUID, user: CurrentUser, store: Store
) -> list[StageChange]:
    """Newest first, up to the latest 200 changes. Members only."""
    return store.stage_history(user.id, business_id, lead_id)
