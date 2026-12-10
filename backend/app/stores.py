"""Business stores: an in-memory fake for tests and a Postgres store that relies on RLS."""

import json
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

import psycopg
from psycopg import errors
from psycopg.rows import dict_row

from app.businesses import (
    Business,
    Forbidden,
    LastOwner,
    Member,
    NotFound,
    Role,
    StoreUnavailable,
)


class InMemoryBusinessStore:
    """Same observable behaviour as PostgresBusinessStore, with no database."""

    def __init__(self) -> None:
        self._businesses: dict[UUID, tuple[str, datetime]] = {}
        self._members: dict[UUID, dict[UUID, Member]] = {}

    def add_member(self, business: UUID, user: UUID, role: Role = "member") -> None:
        """Seed helper for tests; real invitations arrive with the team feature."""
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
        if not self._members[business]:  # unreachable while an owner is required; kept for safety
            del self._members[business]
            del self._businesses[business]


class PostgresBusinessStore:
    """Runs every query as the signed-in user, so row-level security is the tenant boundary.

    Each call opens a short transaction, sets the user's claims and drops to the
    `authenticated` role (the same thing PostgREST does). A connection per call is simple and
    correct; add a pool when load needs it.
    """

    def __init__(self, database_url: str) -> None:
        self._url = database_url

    @contextmanager
    def _as_user(self, user: UUID) -> Iterator[psycopg.Connection[dict[str, Any]]]:
        try:
            connection = psycopg.connect(self._url, row_factory=dict_row, connect_timeout=5)
        except psycopg.OperationalError as exc:
            raise StoreUnavailable from exc
        with connection:
            with connection.transaction():
                connection.execute(
                    "select set_config('request.jwt.claims', %s, true)",
                    [json.dumps({"sub": str(user), "role": "authenticated"})],
                )
                connection.execute("set local role authenticated")
                try:
                    yield connection
                except psycopg.OperationalError as exc:
                    raise StoreUnavailable from exc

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
