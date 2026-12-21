"""Reading leads: the list route, its paging and sorting rules, and the storage contract.

Any member of a business may list its leads. A caller who is not a member gets the same 404 as
for a business that does not exist. Paging is by page number and size, and every sort ends in the
lead id, so a page boundary never repeats or skips a lead.
"""

from datetime import datetime
from typing import Annotated, Literal, Protocol
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel

from app.auth import CurrentUser

SortField = Literal["created_at", "name", "company", "email"]
SortOrder = Literal["asc", "desc"]
MAX_PAGE_SIZE = 100
MAX_PAGE = 10_000


class Lead(BaseModel):
    id: UUID
    name: str
    email: str | None
    phone: str | None
    company: str | None
    message: str | None
    source: Literal["manual", "form", "import", "api"]
    duplicate_of: UUID | None  # the first lead from the same person, if this is a repeat
    consented_at: datetime | None  # when the visitor agreed to the form's consent statement
    created_at: datetime


class LeadPage(BaseModel):
    items: list[Lead]
    page: int
    page_size: int
    total: int  # all leads of the business, not just this page
    has_more: bool


class LeadQuery(BaseModel):
    page: int = 1
    page_size: int = 25
    sort: SortField = "created_at"
    order: SortOrder = "desc"

    @property
    def offset(self) -> int:
        return (self.page - 1) * self.page_size


class LeadStore(Protocol):
    def list_leads(self, user: UUID, business: UUID, query: LeadQuery) -> LeadPage: ...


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
) -> LeadQuery:
    return LeadQuery(page=page, page_size=page_size, sort=sort, order=order)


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
    """
    return store.list_leads(user.id, business_id, query)
