"""Business stores: an in-memory fake for tests and a Postgres store that relies on RLS."""

import json
import re
from collections.abc import Iterator
from contextlib import AbstractContextManager, contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, LiteralString
from uuid import UUID, uuid4

import psycopg
from psycopg import errors, sql
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from app.businesses import (
    INVITE_LIFETIME,
    Business,
    Forbidden,
    Invite,
    InviteConflict,
    InviteInvalid,
    IssuedInvite,
    LastOwner,
    Member,
    NotFound,
    Role,
    StoreUnavailable,
    hash_invite_code,
    new_invite_code,
)
from app.forms import (
    DEFAULT_HEADING,
    CaptureForm,
    CaptureFormUpdate,
    ConsentChanged,
    ConsentRequired,
    FormUnavailable,
    NewLead,
    PublicConsent,
    PublicForm,
    new_form_key,
)
from app.imports import ImportOutcome
from app.leads import (
    MAX_STAGE_HISTORY,
    STAGES,
    Board,
    BoardColumn,
    Lead,
    LeadArchived,
    LeadContactMissing,
    LeadPage,
    LeadQuery,
    Stage,
    StageChange,
    keeps,
)
from app.notes import Note, NotePage

REPEAT_WINDOW = timedelta(minutes=10)  # matches submit_lead() in the migrations


def _phone_digits(phone: str | None) -> str | None:
    return "".join(c for c in phone or "" if c in "0123456789") or None


@dataclass
class _OpenInvite:
    business: UUID
    invited_by: UUID
    code_hash: bytes
    invite: Invite


class InMemoryBusinessStore:
    """Same observable behaviour as PostgresBusinessStore, with no database."""

    def __init__(self) -> None:
        self._businesses: dict[UUID, tuple[str, datetime]] = {}
        self._members: dict[UUID, dict[UUID, Member]] = {}
        self._invites: dict[UUID, _OpenInvite] = {}  # open invites only
        self._forms: dict[UUID, CaptureForm] = {}
        self.leads: dict[UUID, list[dict[str, Any]]] = {}  # test inspection only
        self._stage_changes: dict[UUID, list[StageChange]] = {}  # by lead, oldest first
        self._notes: dict[UUID, list[Note]] = {}  # by lead, oldest first

    def add_member(self, business: UUID, user: UUID, role: Role = "member") -> None:
        """Seed helper for tests that need a member without going through an invite."""
        now = datetime.now(UTC)
        self._members[business][user] = Member(user_id=user, role=role, created_at=now)

    def _role(self, user: UUID, business: UUID) -> Role:
        member = self._members.get(business, {}).get(user)
        if member is None:
            raise NotFound
        return member.role

    def _view(self, user: UUID, business: UUID) -> Business:
        name, created = self._businesses[business]
        return Business(id=business, name=name, role=self._role(user, business), created_at=created)

    def create(self, user: UUID, name: str) -> Business:
        business, now = uuid4(), datetime.now(UTC)
        self._businesses[business] = (name, now)
        self._members[business] = {user: Member(user_id=user, role="owner", created_at=now)}
        self._forms[business] = CaptureForm(
            public_key=new_form_key(), heading=DEFAULT_HEADING, enabled=False, key_created_at=now
        )
        return self._view(user, business)

    def list_for(self, user: UUID) -> list[Business]:
        mine = [b for b, members in self._members.items() if user in members]
        return sorted((self._view(user, b) for b in mine), key=lambda b: (b.created_at, b.id))

    def get(self, user: UUID, business: UUID) -> Business:
        if business not in self._businesses:
            raise NotFound
        return self._view(user, business)

    def rename(self, user: UUID, business: UUID, name: str) -> Business:
        if self._role(user, business) != "owner":
            raise Forbidden
        self._businesses[business] = (name, self._businesses[business][1])
        return self._view(user, business)

    def members(self, user: UUID, business: UUID) -> list[Member]:
        self._role(user, business)
        return sorted(self._members[business].values(), key=lambda m: (m.created_at, m.user_id))

    def _owners(self, business: UUID) -> int:
        return sum(m.role == "owner" for m in self._members[business].values())

    def set_role(self, user: UUID, business: UUID, member: UUID, role: Role) -> Member:
        if self._role(user, business) != "owner":
            raise Forbidden
        target = self._members[business].get(member)
        if target is None:
            raise NotFound
        if target.role == "owner" and role != "owner" and self._owners(business) == 1:
            raise LastOwner
        updated = target.model_copy(update={"role": role})
        self._members[business][member] = updated
        if role != "owner":
            self._drop_invites_by(business, member)
        return updated

    def remove_member(self, user: UUID, business: UUID, member: UUID) -> None:
        caller = self._role(user, business)
        if member != user and caller != "owner":
            raise Forbidden
        target = self._members[business].get(member)
        if target is None:
            raise NotFound
        if target.role == "owner" and self._owners(business) == 1:
            raise LastOwner
        del self._members[business][member]
        self._drop_invites_by(business, member)
        if not self._members[business]:  # unreachable while an owner is required; kept for safety
            del self._members[business]
            del self._businesses[business]
            del self._forms[business]

    def _require_owner(self, user: UUID, business: UUID) -> None:
        if self._role(user, business) != "owner":
            raise Forbidden

    def _drop_invites_by(self, business: UUID, inviter: UUID) -> None:
        self._invites = {
            key: entry
            for key, entry in self._invites.items()
            if (entry.business, entry.invited_by) != (business, inviter)
        }

    def create_invite(self, user: UUID, business: UUID, email: str, role: Role) -> IssuedInvite:
        self._require_owner(user, business)
        self._invites = {
            key: entry
            for key, entry in self._invites.items()
            if (entry.business, entry.invite.email) != (business, email)
        }
        code, now = new_invite_code(), datetime.now(UTC)
        invite = Invite(
            id=uuid4(), email=email, role=role, created_at=now, expires_at=now + INVITE_LIFETIME
        )
        self._invites[invite.id] = _OpenInvite(business, user, hash_invite_code(code), invite)
        return IssuedInvite(**invite.model_dump(), code=code)

    def invites(self, user: UUID, business: UUID) -> list[Invite]:
        self._require_owner(user, business)
        now = datetime.now(UTC)
        found = [
            entry.invite
            for entry in self._invites.values()
            if entry.business == business and entry.invite.expires_at > now
        ]
        return sorted(found, key=lambda i: (i.created_at, i.id))

    def revoke_invite(self, user: UUID, business: UUID, invite: UUID) -> None:
        self._require_owner(user, business)
        entry = self._invites.get(invite)
        if entry is None or entry.business != business:
            raise NotFound
        del self._invites[invite]

    def accept_invite(self, user: UUID, email: str | None, code: str) -> Business:
        digest = hash_invite_code(code)
        entry = next((e for e in self._invites.values() if e.code_hash == digest), None)
        if (
            entry is None
            or entry.invite.expires_at <= datetime.now(UTC)
            or (email or "").lower() != entry.invite.email
        ):
            raise InviteInvalid
        if user not in self._members[entry.business]:
            self.add_member(entry.business, user, entry.invite.role)
        del self._invites[entry.invite.id]
        return self._view(user, entry.business)

    def get_form(self, user: UUID, business: UUID) -> CaptureForm:
        self._role(user, business)
        return self._forms[business]

    def update_form(self, user: UUID, business: UUID, changes: CaptureFormUpdate) -> CaptureForm:
        self._require_owner(user, business)
        current = self._forms[business]
        update = changes.model_dump(exclude_unset=True)
        if "consent_text" in update and update["consent_text"] != current.consent_text:
            update["consent_version"] = current.consent_version + 1
        updated = current.model_copy(update=update)
        self._forms[business] = updated
        return updated

    def rotate_form_key(self, user: UUID, business: UUID) -> CaptureForm:
        self._require_owner(user, business)
        rotated = self._forms[business].model_copy(
            update={"public_key": new_form_key(), "key_created_at": datetime.now(UTC)}
        )
        self._forms[business] = rotated
        return rotated

    def public_form(self, key: str) -> PublicForm:
        for business, form in self._forms.items():
            if form.public_key == key and form.enabled:
                consent = (
                    PublicConsent(text=form.consent_text, version=form.consent_version)
                    if form.consent_text is not None
                    else None
                )
                return PublicForm(
                    business_name=self._businesses[business][0],
                    heading=form.heading,
                    consent=consent,
                )
        raise FormUnavailable

    def submit_lead(self, key: str, lead: NewLead) -> None:
        for business, form in self._forms.items():
            if form.public_key == key and form.enabled:
                if lead.consent_version is None:
                    if form.consent_text is not None:
                        raise ConsentRequired
                elif form.consent_text is None or lead.consent_version != form.consent_version:
                    raise ConsentChanged
                self._store_lead(business, lead, form.consent_text)
                return
        raise FormUnavailable

    def list_leads(self, user: UUID, business: UUID, query: LeadQuery) -> LeadPage:
        self._role(user, business)
        rows = [
            Lead(**{k: v for k, v in row.items() if k in Lead.model_fields})
            for row in self.leads.get(business, [])
        ]
        rows = [lead for lead in rows if keeps(lead, query)]

        def value(lead: Lead) -> Any:
            found = getattr(lead, query.sort)
            return found.lower() if isinstance(found, str) else found

        # Python's sort is stable, even with reverse=True, so sorting by id first makes it the
        # tie-break. Leads without a value for the field always come last.
        rows.sort(key=lambda lead: lead.id)
        present = sorted(
            (r for r in rows if value(r) is not None), key=value, reverse=query.order == "desc"
        )
        missing = [r for r in rows if value(r) is None]
        rows = present + missing
        page = rows[query.offset : query.offset + query.page_size]
        return LeadPage(
            items=page,
            page=query.page,
            page_size=query.page_size,
            total=len(rows),
            has_more=query.offset + len(page) < len(rows),
        )

    def board(self, user: UUID, business: UUID, per_stage: int) -> Board:
        self._role(user, business)
        rows = [
            Lead(**{k: v for k, v in row.items() if k in Lead.model_fields})
            for row in self.leads.get(business, [])
        ]
        columns = []
        for stage in STAGES:
            inside = [lead for lead in rows if lead.stage == stage and lead.archived_at is None]
            inside.sort(key=lambda lead: lead.id)  # stable tie-break, as in the database
            inside.sort(key=lambda lead: lead.stage_changed_at, reverse=True)
            columns.append(
                BoardColumn(
                    stage=stage,
                    total=len(inside),
                    items=inside[:per_stage],
                    has_more=len(inside) > per_stage,
                )
            )
        return Board(columns=columns)

    def _lead_row(self, user: UUID, business: UUID, lead: UUID) -> dict[str, Any]:
        self._role(user, business)
        for row in self.leads.get(business, []):
            if row["id"] == lead:
                return row
        raise NotFound

    def get_lead(self, user: UUID, business: UUID, lead: UUID) -> Lead:
        row = self._lead_row(user, business, lead)
        return Lead(**{k: v for k, v in row.items() if k in Lead.model_fields})

    def move_lead(self, user: UUID, business: UUID, lead: UUID, stage: Stage) -> Lead:
        row = self._lead_row(user, business, lead)
        if row["stage"] != stage:
            now = datetime.now(UTC)
            self._stage_changes.setdefault(lead, []).append(
                StageChange(
                    id=uuid4(),
                    lead_id=lead,
                    from_stage=row["stage"],
                    to_stage=stage,
                    changed_by=user,
                    changed_at=now,
                )
            )
            row["stage"], row["stage_changed_at"], row["updated_at"] = stage, now, now
        return Lead(**{k: v for k, v in row.items() if k in Lead.model_fields})

    def edit_lead(
        self, user: UUID, business: UUID, lead: UUID, changes: dict[str, str | None]
    ) -> Lead:
        row = self._lead_row(user, business, lead)
        if row["archived_at"] is not None:
            raise LeadArchived
        after = {**row, **changes}
        if after["email"] is None and after["phone"] is None:
            raise LeadContactMissing
        row.update(changes)
        row["updated_at"] = datetime.now(UTC)
        return Lead(**{k: v for k, v in row.items() if k in Lead.model_fields})

    def set_archived(self, user: UUID, business: UUID, lead: UUID, archived: bool) -> Lead:
        row = self._lead_row(user, business, lead)
        if archived != (row["archived_at"] is not None):
            now = datetime.now(UTC)
            row["archived_at"] = now if archived else None
            row["archived_by"] = user if archived else None
            row["updated_at"] = now
        return Lead(**{k: v for k, v in row.items() if k in Lead.model_fields})

    def stage_history(self, user: UUID, business: UUID, lead: UUID) -> list[StageChange]:
        self._lead_row(user, business, lead)
        return list(reversed(self._stage_changes.get(lead, [])))[:MAX_STAGE_HISTORY]

    def list_notes(
        self, user: UUID, business: UUID, lead: UUID, limit: int, offset: int
    ) -> NotePage:
        self._lead_row(user, business, lead)
        newest_first = list(reversed(self._notes.get(lead, [])))
        items = newest_first[offset : offset + limit]
        return NotePage(
            items=items, total=len(newest_first), has_more=offset + len(items) < len(newest_first)
        )

    def add_note(self, user: UUID, business: UUID, lead: UUID, body: str) -> Note:
        self._lead_row(user, business, lead)
        now = datetime.now(UTC)
        note = Note(
            id=uuid4(), lead_id=lead, author_id=user, body=body, created_at=now, updated_at=now
        )
        self._notes.setdefault(lead, []).append(note)
        return note

    def _note(self, user: UUID, business: UUID, lead: UUID, note: UUID) -> Note:
        self._lead_row(user, business, lead)
        for existing in self._notes.get(lead, []):
            if existing.id == note:
                return existing
        raise NotFound

    def edit_note(self, user: UUID, business: UUID, lead: UUID, note: UUID, body: str) -> Note:
        existing = self._note(user, business, lead, note)
        if existing.author_id != user:
            raise Forbidden
        updated = existing.model_copy(update={"body": body, "updated_at": datetime.now(UTC)})
        notes = self._notes[lead]
        notes[notes.index(existing)] = updated
        return updated

    def delete_note(self, user: UUID, business: UUID, lead: UUID, note: UUID) -> None:
        existing = self._note(user, business, lead, note)
        if existing.author_id != user and self._role(user, business) != "owner":
            raise Forbidden
        self._notes[lead].remove(existing)

    def import_leads(self, user: UUID, business: UUID, leads: list[NewLead]) -> ImportOutcome:
        self._role(user, business)
        rows = self.leads.setdefault(business, [])
        linked = 0
        for lead in leads:
            now = datetime.now(UTC)
            original = self._earlier_lead(rows, lead)
            linked += original is not None
            rows.append(self._new_row(lead, "import", None, original, now))
        return ImportOutcome(imported=len(leads), duplicates=linked)

    @staticmethod
    def _earlier_lead(rows: list[dict[str, Any]], lead: NewLead) -> UUID | None:
        """The first lead with the same email or phone digits; repeats point at that one."""
        digits = _phone_digits(lead.phone)
        match = next(
            (
                seen
                for seen in rows
                if (lead.email is not None and seen["email"] == lead.email)
                or (digits is not None and _phone_digits(seen["phone"]) == digits)
            ),
            None,
        )
        return (match["duplicate_of"] or match["id"]) if match else None

    @staticmethod
    def _new_row(
        lead: NewLead,
        source: str,
        consent_text: str | None,
        original: UUID | None,
        now: datetime,
    ) -> dict[str, Any]:
        return {
            **lead.model_dump(),
            "consent_text": consent_text,
            "consented_at": now if consent_text is not None else None,
            "id": uuid4(),
            "duplicate_of": original,
            "source": source,
            "stage": "new",
            "stage_changed_at": now,
            "created_at": now,
            "updated_at": now,
            "archived_at": None,
            "archived_by": None,
        }

    def _store_lead(self, business: UUID, lead: NewLead, consent_text: str | None) -> None:
        leads = self.leads.setdefault(business, [])
        now = datetime.now(UTC)
        fields = {**lead.model_dump(), "consent_text": consent_text}
        for seen in leads:  # an identical resubmission shortly afterwards is not stored again
            if seen["created_at"] > now - REPEAT_WINDOW and all(
                seen[key] == value for key, value in fields.items()
            ):
                return
        original = self._earlier_lead(leads, lead)
        leads.append(self._new_row(lead, "form", consent_text, original, now))


class PostgresBusinessStore:
    """Runs every query as the signed-in user, so row-level security is the tenant boundary.

    Each call opens a short transaction, sets the user's claims and drops to the
    `authenticated` role (the same thing PostgREST does). A connection per call is simple and
    correct; add a pool when load needs it.
    """

    def __init__(self, database_url: str) -> None:
        self._url = database_url

    @contextmanager
    def _session(
        self, role: LiteralString, claims: dict[str, str | None]
    ) -> Iterator[psycopg.Connection[dict[str, Any]]]:
        try:
            connection = psycopg.connect(self._url, row_factory=dict_row, connect_timeout=5)
        except psycopg.OperationalError as exc:
            raise StoreUnavailable from exc
        with connection:
            with connection.transaction():
                connection.execute(
                    "select set_config('request.jwt.claims', %s, true)",
                    [json.dumps({**claims, "role": role})],
                )
                connection.execute(sql.SQL("set local role {}").format(sql.Identifier(role)))
                try:
                    yield connection
                except psycopg.OperationalError as exc:
                    raise StoreUnavailable from exc

    def _as_user(
        self, user: UUID, email: str | None = None
    ) -> AbstractContextManager[psycopg.Connection[dict[str, Any]]]:
        return self._session("authenticated", {"sub": str(user), "email": email})

    @staticmethod
    def _role(db: psycopg.Connection[dict[str, Any]], user: UUID, business: UUID) -> Role:
        row = db.execute(
            "select role from public.memberships where business_id = %s and user_id = %s",
            [business, user],
        ).fetchone()
        if row is None:
            raise NotFound
        role: Role = row["role"]
        return role

    @staticmethod
    def _business(db: psycopg.Connection[dict[str, Any]], user: UUID, business: UUID) -> Business:
        row = db.execute(
            """select b.id, b.name, b.created_at, m.role
               from public.businesses b
               join public.memberships m on m.business_id = b.id and m.user_id = %s
               where b.id = %s""",
            [user, business],
        ).fetchone()
        if row is None:
            raise NotFound
        return Business(**row)

    def create(self, user: UUID, name: str) -> Business:
        with self._as_user(user) as db:
            try:
                row = db.execute("select id from public.create_business(%s)", [name]).fetchone()
            except errors.ForeignKeyViolation as exc:  # token for a user that no longer exists
                raise Forbidden from exc
            assert row is not None
            return self._business(db, user, row["id"])

    def list_for(self, user: UUID) -> list[Business]:
        with self._as_user(user) as db:
            rows = db.execute(
                """select b.id, b.name, b.created_at, m.role
                   from public.businesses b
                   join public.memberships m on m.business_id = b.id and m.user_id = %s
                   order by b.created_at, b.id""",
                [user],
            ).fetchall()
            return [Business(**r) for r in rows]

    def get(self, user: UUID, business: UUID) -> Business:
        with self._as_user(user) as db:
            return self._business(db, user, business)

    def rename(self, user: UUID, business: UUID, name: str) -> Business:
        with self._as_user(user) as db:
            if self._role(db, user, business) != "owner":
                raise Forbidden
            db.execute("update public.businesses set name = %s where id = %s", [name, business])
            return self._business(db, user, business)

    def members(self, user: UUID, business: UUID) -> list[Member]:
        with self._as_user(user) as db:
            self._role(db, user, business)
            rows = db.execute(
                """select user_id, role, created_at from public.memberships
                   where business_id = %s order by created_at, user_id""",
                [business],
            ).fetchall()
            return [Member(**r) for r in rows]

    def set_role(self, user: UUID, business: UUID, member: UUID, role: Role) -> Member:
        with self._as_user(user) as db:
            if self._role(db, user, business) != "owner":
                raise Forbidden
            try:
                row = db.execute(
                    """update public.memberships set role = %s
                       where business_id = %s and user_id = %s
                       returning user_id, role, created_at""",
                    [role, business, member],
                ).fetchone()
            except errors.CheckViolation as exc:
                raise LastOwner from exc
            if row is None:
                raise NotFound
            return Member(**row)

    def remove_member(self, user: UUID, business: UUID, member: UUID) -> None:
        with self._as_user(user) as db:
            caller = self._role(db, user, business)
            if member != user and caller != "owner":
                raise Forbidden
            try:
                row = db.execute(
                    """delete from public.memberships where business_id = %s and user_id = %s
                       returning user_id""",
                    [business, member],
                ).fetchone()
            except errors.CheckViolation as exc:
                raise LastOwner from exc
            if row is None:
                raise NotFound

    def _require_owner(
        self, db: psycopg.Connection[dict[str, Any]], user: UUID, business: UUID
    ) -> None:
        if self._role(db, user, business) != "owner":
            raise Forbidden

    def create_invite(self, user: UUID, business: UUID, email: str, role: Role) -> IssuedInvite:
        code = new_invite_code()
        with self._as_user(user) as db:
            self._require_owner(db, user, business)
            db.execute(
                """update public.invites set revoked_at = now()
                   where business_id = %s and email = %s
                     and accepted_at is null and revoked_at is null""",
                [business, email],
            )
            try:
                row = db.execute(
                    """insert into public.invites (business_id, email, role, token_hash)
                       values (%s, %s, %s, %s)
                       returning id, email, role, created_at, expires_at""",
                    [business, email, role, hash_invite_code(code)],
                ).fetchone()
            except errors.UniqueViolation as exc:
                raise InviteConflict from exc
            assert row is not None
            return IssuedInvite(**row, code=code)

    def invites(self, user: UUID, business: UUID) -> list[Invite]:
        with self._as_user(user) as db:
            self._require_owner(db, user, business)
            rows = db.execute(
                """select id, email, role, created_at, expires_at from public.invites
                   where business_id = %s and accepted_at is null and revoked_at is null
                     and expires_at > now()
                   order by created_at, id""",
                [business],
            ).fetchall()
            return [Invite(**r) for r in rows]

    def revoke_invite(self, user: UUID, business: UUID, invite: UUID) -> None:
        with self._as_user(user) as db:
            self._require_owner(db, user, business)
            row = db.execute(
                """update public.invites set revoked_at = now()
                   where business_id = %s and id = %s
                     and accepted_at is null and revoked_at is null
                   returning id""",
                [business, invite],
            ).fetchone()
            if row is None:
                raise NotFound

    def accept_invite(self, user: UUID, email: str | None, code: str) -> Business:
        with self._as_user(user, email) as db:
            try:
                row = db.execute("select public.accept_invite(%s) as id", [code]).fetchone()
            except errors.NoDataFound as exc:
                raise InviteInvalid from exc
            except errors.ForeignKeyViolation as exc:  # token for a user that no longer exists
                raise Forbidden from exc
            assert row is not None
            return self._business(db, user, row["id"])

    @staticmethod
    def _form(db: psycopg.Connection[dict[str, Any]], business: UUID) -> CaptureForm:
        row = db.execute(
            """select public_key, heading, enabled, key_created_at, consent_text, consent_version
               from public.capture_forms
               where business_id = %s""",
            [business],
        ).fetchone()
        if row is None:
            raise NotFound
        return CaptureForm(**row)

    def get_form(self, user: UUID, business: UUID) -> CaptureForm:
        with self._as_user(user) as db:
            self._role(db, user, business)
            return self._form(db, business)

    def update_form(self, user: UUID, business: UUID, changes: CaptureFormUpdate) -> CaptureForm:
        with self._as_user(user) as db:
            self._require_owner(db, user, business)
            # consent_text can be set to null on purpose, so "not sent" needs its own flag.
            db.execute(
                """update public.capture_forms
                   set heading = coalesce(%s, heading),
                       enabled = coalesce(%s, enabled),
                       consent_text = case when %s then %s else consent_text end
                   where business_id = %s""",
                [
                    changes.heading,
                    changes.enabled,
                    "consent_text" in changes.model_fields_set,
                    changes.consent_text,
                    business,
                ],
            )
            return self._form(db, business)

    def rotate_form_key(self, user: UUID, business: UUID) -> CaptureForm:
        with self._as_user(user) as db:
            self._require_owner(db, user, business)
            try:
                db.execute("select public.rotate_form_key(%s)", [business])
            except errors.InsufficientPrivilege as exc:  # ownership lost since the check
                raise Forbidden from exc
            return self._form(db, business)

    def public_form(self, key: str) -> PublicForm:
        with self._session("anon", {}) as db:
            row = db.execute(
                """select business_name, heading, consent_text, consent_version
                   from public.public_form(%s)""",
                [key],
            ).fetchone()
            if row is None:
                raise FormUnavailable
            consent = (
                PublicConsent(text=row["consent_text"], version=row["consent_version"])
                if row["consent_text"] is not None
                else None
            )
            return PublicForm(
                business_name=row["business_name"], heading=row["heading"], consent=consent
            )

    def submit_lead(self, key: str, lead: NewLead) -> None:
        with self._session("leadflow_intake", {}) as db:
            row = db.execute(
                "select public.submit_lead(%s, %s, %s, %s, %s, %s, %s) as outcome",
                [
                    key,
                    lead.name,
                    lead.email,
                    lead.phone,
                    lead.company,
                    lead.message,
                    lead.consent_version,
                ],
            ).fetchone()
            outcome = row["outcome"] if row else None
            if outcome == "consent_required":
                raise ConsentRequired
            if outcome == "consent_changed":
                raise ConsentChanged
            if outcome != "stored":
                raise FormUnavailable

    def import_leads(self, user: UUID, business: UUID, leads: list[NewLead]) -> ImportOutcome:
        with self._as_user(user) as db:
            self._role(db, user, business)  # a non-member is a 404, before anything else
            if not leads:
                return ImportOutcome(imported=0, duplicates=0)
            entries = [lead.model_dump() for lead in leads]  # exactly the five contact fields
            row = db.execute(
                "select imported_count, duplicate_count from public.import_leads(%s, %s)",
                [business, Jsonb(entries)],
            ).fetchone()
        assert row is not None
        return ImportOutcome(imported=row["imported_count"], duplicates=row["duplicate_count"])

    _LEAD_COLUMNS: LiteralString = (
        "id, name, email, phone, company, message, source, duplicate_of, consented_at, "
        "stage, stage_changed_at, created_at, updated_at, archived_at"
    )

    _LEAD_ORDER: dict[str, LiteralString] = {
        "created_at": "created_at",
        "name": 'lower(name) collate "C"',
        "company": 'lower(company) collate "C"',
        "email": 'lower(email) collate "C"',
    }

    def list_leads(self, user: UUID, business: UUID, query: LeadQuery) -> LeadPage:
        column = self._LEAD_ORDER[query.sort]
        direction: LiteralString = "desc" if query.order == "desc" else "asc"
        where: LiteralString = "business_id = %s"
        args: list[Any] = [business]
        if query.archived == "exclude":
            where += " and archived_at is null"
        elif query.archived == "only":
            where += " and archived_at is not null"
        if query.q:
            # Literal, case-insensitive substring match: escape LIKE's own wildcards.
            pattern = "%" + re.sub(r"([\\%_])", r"\\\1", query.q) + "%"
            where += (
                " and (name ilike %s or email ilike %s or company ilike %s or message ilike %s)"
            )
            args += [pattern] * 4
        if query.stages:
            where += " and stage = any(%s)"
            args.append(list(query.stages))
        if query.sources:
            where += " and source = any(%s)"
            args.append(list(query.sources))
        if query.created_after:
            where += " and created_at >= %s"
            args.append(query.created_after)
        if query.created_before:
            where += " and created_at < %s"
            args.append(query.created_before)
        with self._as_user(user) as db:
            self._role(db, user, business)
            total_row = db.execute(
                sql.SQL("select count(*) as total from public.leads where {where}").format(
                    where=sql.SQL(where)
                ),
                args,
            ).fetchone()
            assert total_row is not None
            rows = db.execute(
                sql.SQL(
                    """select {columns} from public.leads where {where}
                       order by {column} {direction} nulls last, id
                       limit %s offset %s"""
                ).format(
                    where=sql.SQL(where),
                    columns=sql.SQL(self._LEAD_COLUMNS),
                    column=sql.SQL(column),
                    direction=sql.SQL(direction),
                ),
                [*args, query.page_size, query.offset],
            ).fetchall()
        items = [Lead(**row) for row in rows]
        total = int(total_row["total"])
        return LeadPage(
            items=items,
            page=query.page,
            page_size=query.page_size,
            total=total,
            has_more=query.offset + len(items) < total,
        )

    def board(self, user: UUID, business: UUID, per_stage: int) -> Board:
        with self._as_user(user) as db:
            self._role(db, user, business)
            counts = db.execute(
                """select stage, count(*) as total from public.leads
                   where business_id = %s and archived_at is null group by stage""",
                [business],
            ).fetchall()
            rows = db.execute(
                sql.SQL(
                    """select {columns} from (
                         select {columns},
                                row_number() over (
                                  partition by stage order by stage_changed_at desc, id
                                ) as position
                         from public.leads where business_id = %s and archived_at is null
                       ) ranked
                       where position <= %s
                       order by stage_changed_at desc, id"""
                ).format(columns=sql.SQL(self._LEAD_COLUMNS)),
                [business, per_stage],
            ).fetchall()
        totals = {row["stage"]: int(row["total"]) for row in counts}
        columns = []
        for stage in STAGES:
            items = [Lead(**row) for row in rows if row["stage"] == stage]
            total = totals.get(stage, 0)
            columns.append(
                BoardColumn(stage=stage, total=total, items=items, has_more=total > len(items))
            )
        return Board(columns=columns)

    def get_lead(self, user: UUID, business: UUID, lead: UUID) -> Lead:
        with self._as_user(user) as db:
            self._role(db, user, business)
            row = db.execute(
                sql.SQL(
                    "select {columns} from public.leads where business_id = %s and id = %s"
                ).format(columns=sql.SQL(self._LEAD_COLUMNS)),
                [business, lead],
            ).fetchone()
        if row is None:
            raise NotFound
        return Lead(**row)

    def move_lead(self, user: UUID, business: UUID, lead: UUID, stage: Stage) -> Lead:
        # The history row is written by a database trigger, in the same transaction, so it
        # cannot be skipped or forged. Row-level security limits both statements to the
        # caller's businesses; the explicit membership check just gives non-members the 404.
        with self._as_user(user) as db:
            self._role(db, user, business)
            query = sql.SQL(
                """update public.leads set stage = %s
                   where business_id = %s and id = %s and stage is distinct from %s
                   returning {columns}"""
            ).format(columns=sql.SQL(self._LEAD_COLUMNS))
            row = db.execute(query, [stage, business, lead, stage]).fetchone()
            if row is None:  # already in that stage, or no such lead
                row = db.execute(
                    sql.SQL(
                        "select {columns} from public.leads where business_id = %s and id = %s"
                    ).format(columns=sql.SQL(self._LEAD_COLUMNS)),
                    [business, lead],
                ).fetchone()
            if row is None:
                raise NotFound
        return Lead(**row)

    def edit_lead(
        self, user: UUID, business: UUID, lead: UUID, changes: dict[str, str | None]
    ) -> Lead:
        # The column names come from LeadEdit's own fields, never from the request text. The
        # `archived_at is null` condition and the database's own checks (contact required, field
        # lengths, archived leads read-only) hold even if two people edit at once.
        assignments = sql.SQL(", ").join(
            sql.SQL("{} = %s").format(sql.Identifier(column)) for column in changes
        )
        with self._as_user(user) as db:
            self._role(db, user, business)
            try:
                row = db.execute(
                    sql.SQL(
                        """update public.leads set {assignments}
                           where business_id = %s and id = %s and archived_at is null
                           returning {columns}"""
                    ).format(assignments=assignments, columns=sql.SQL(self._LEAD_COLUMNS)),
                    [*changes.values(), business, lead],
                ).fetchone()
            except errors.CheckViolation as error:
                if error.diag.constraint_name == "leads_contact_required":
                    raise LeadContactMissing from error
                raise
            if row is None:  # no such lead, or it is archived
                current = db.execute(
                    sql.SQL(
                        "select {columns} from public.leads where business_id = %s and id = %s"
                    ).format(columns=sql.SQL(self._LEAD_COLUMNS)),
                    [business, lead],
                ).fetchone()
                if current is None:
                    raise NotFound
                raise LeadArchived
        return Lead(**row)

    def set_archived(self, user: UUID, business: UUID, lead: UUID, archived: bool) -> Lead:
        # The database stamps the time and the person, and keeps the first time on a repeat.
        with self._as_user(user) as db:
            self._role(db, user, business)
            row = db.execute(
                sql.SQL(
                    """update public.leads
                       set archived_at = case when %s then now() else null end
                       where business_id = %s and id = %s
                         and (archived_at is not null) is distinct from %s
                       returning {columns}"""
                ).format(columns=sql.SQL(self._LEAD_COLUMNS)),
                [archived, business, lead, archived],
            ).fetchone()
            if row is None:  # already in that state, or no such lead
                row = db.execute(
                    sql.SQL(
                        "select {columns} from public.leads where business_id = %s and id = %s"
                    ).format(columns=sql.SQL(self._LEAD_COLUMNS)),
                    [business, lead],
                ).fetchone()
            if row is None:
                raise NotFound
        return Lead(**row)

    def stage_history(self, user: UUID, business: UUID, lead: UUID) -> list[StageChange]:
        with self._as_user(user) as db:
            self._role(db, user, business)
            found = db.execute(
                "select 1 from public.leads where business_id = %s and id = %s", [business, lead]
            ).fetchone()
            if found is None:
                raise NotFound
            rows = db.execute(
                """select id, lead_id, from_stage, to_stage, changed_by, changed_at
                   from public.lead_stage_changes where business_id = %s and lead_id = %s
                   order by changed_at desc, seq desc limit %s""",
                [business, lead, MAX_STAGE_HISTORY],
            ).fetchall()
        return [StageChange(**row) for row in rows]

    _NOTE_COLUMNS: LiteralString = "id, lead_id, author_id, body, created_at, updated_at"

    @staticmethod
    def _require_lead(db: psycopg.Connection[dict[str, Any]], business: UUID, lead: UUID) -> None:
        found = db.execute(
            "select 1 from public.leads where business_id = %s and id = %s", [business, lead]
        ).fetchone()
        if found is None:
            raise NotFound

    def list_notes(
        self, user: UUID, business: UUID, lead: UUID, limit: int, offset: int
    ) -> NotePage:
        with self._as_user(user) as db:
            self._role(db, user, business)
            self._require_lead(db, business, lead)
            total_row = db.execute(
                "select count(*) as n from public.lead_notes where business_id = %s "
                "and lead_id = %s",
                [business, lead],
            ).fetchone()
            rows = db.execute(
                sql.SQL(
                    """select {columns} from public.lead_notes
                       where business_id = %s and lead_id = %s
                       order by created_at desc, seq desc limit %s offset %s"""
                ).format(columns=sql.SQL(self._NOTE_COLUMNS)),
                [business, lead, limit, offset],
            ).fetchall()
        total = int(total_row["n"]) if total_row else 0
        return NotePage(
            items=[Note(**row) for row in rows], total=total, has_more=offset + len(rows) < total
        )

    def add_note(self, user: UUID, business: UUID, lead: UUID, body: str) -> Note:
        # The author comes from the column default (auth.uid()), and the policy insists on it.
        with self._as_user(user) as db:
            self._role(db, user, business)
            self._require_lead(db, business, lead)
            row = db.execute(
                sql.SQL(
                    """insert into public.lead_notes (business_id, lead_id, body)
                       values (%s, %s, %s) returning {columns}"""
                ).format(columns=sql.SQL(self._NOTE_COLUMNS)),
                [business, lead, body],
            ).fetchone()
        assert row is not None
        return Note(**row)

    def _author_of(
        self, db: psycopg.Connection[dict[str, Any]], business: UUID, lead: UUID, note: UUID
    ) -> UUID | None:
        row = db.execute(
            "select author_id from public.lead_notes "
            "where business_id = %s and lead_id = %s and id = %s",
            [business, lead, note],
        ).fetchone()
        if row is None:
            raise NotFound
        author: UUID | None = row["author_id"]
        return author

    def edit_note(self, user: UUID, business: UUID, lead: UUID, note: UUID, body: str) -> Note:
        with self._as_user(user) as db:
            self._role(db, user, business)
            if self._author_of(db, business, lead, note) != user:
                raise Forbidden
            row = db.execute(
                sql.SQL(
                    """update public.lead_notes set body = %s
                       where business_id = %s and lead_id = %s and id = %s
                       returning {columns}"""
                ).format(columns=sql.SQL(self._NOTE_COLUMNS)),
                [body, business, lead, note],
            ).fetchone()
            if row is None:
                raise NotFound
        return Note(**row)

    def delete_note(self, user: UUID, business: UUID, lead: UUID, note: UUID) -> None:
        with self._as_user(user) as db:
            role = self._role(db, user, business)
            if self._author_of(db, business, lead, note) != user and role != "owner":
                raise Forbidden
            db.execute(
                "delete from public.lead_notes where business_id = %s and lead_id = %s and id = %s",
                [business, lead, note],
            )
