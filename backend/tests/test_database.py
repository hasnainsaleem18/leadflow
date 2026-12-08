"""Tenant isolation tests against a real Postgres. Run with scripts/test-db.sh.

Skipped unless LEADFLOW_TEST_DATABASE_URL points at a local server whose user may
create databases and roles. Each run uses a new database and drops it afterwards.
"""

import json
import os
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import pytest

psycopg = pytest.importorskip("psycopg")

from psycopg import Connection, errors, sql  # noqa: E402
from psycopg.conninfo import conninfo_to_dict, make_conninfo  # noqa: E402

ADMIN_URL = os.environ.get("LEADFLOW_TEST_DATABASE_URL", "")
pytestmark = pytest.mark.skipif(not ADMIN_URL, reason="LEADFLOW_TEST_DATABASE_URL not set")

ROOT = Path(__file__).resolve().parents[2]
SHIM = Path(__file__).parent / "db" / "supabase_shim.sql"

Db = Connection[tuple[Any, ...]]


@pytest.fixture(scope="module")
def database_url() -> Iterator[str]:
    host = str(conninfo_to_dict(ADMIN_URL).get("host", ""))
    # The tests create roles and databases, so refuse anything that is not local.
    if not (host in ("", "localhost", "127.0.0.1") or host.startswith("/")):
        pytest.fail("LEADFLOW_TEST_DATABASE_URL must point at a local Postgres")
    name = sql.Identifier(f"leadflow_test_{uuid4().hex}")
    url = make_conninfo(ADMIN_URL, dbname=name.as_string().strip('"'))
    with psycopg.connect(ADMIN_URL, autocommit=True) as admin:
        admin.execute(sql.SQL("create database {}").format(name))
    try:
        with psycopg.connect(url) as db:
            for script in [SHIM, *sorted((ROOT / "supabase" / "migrations").glob("*.sql"))]:
                db.execute(script.read_bytes())
        yield url
    finally:
        with psycopg.connect(ADMIN_URL, autocommit=True) as admin:
            admin.execute(sql.SQL("drop database {} with (force)").format(name))


@pytest.fixture
def db(database_url: str) -> Iterator[Db]:
    """A connection whose changes are rolled back after each test."""
    with psycopg.connect(database_url) as connection:
        yield connection
        connection.rollback()


@contextmanager
def acting_as(db: Db, user: UUID | None, role: str = "authenticated") -> Iterator[None]:
    claims = json.dumps({"sub": str(user)} if user else {})
    with db.transaction():
        db.execute("select set_config('request.jwt.claims', %s, true)", [claims])
        db.execute(sql.SQL("set local role {}").format(sql.Identifier(role)))
        yield
        db.execute("reset role")


def new_user(db: Db) -> UUID:
    user = uuid4()
    db.execute("insert into auth.users (id) values (%s)", [user])
    return user


def scalar(db: Db, query: str, *params: object) -> Any:
    row = db.execute(query.encode(), params).fetchone()
    assert row is not None
    return row[0]


@dataclass
class Tenant:
    business: UUID
    owner: UUID
    member: UUID
    lead: UUID


def make_tenant(db: Db, name: str) -> Tenant:
    owner, member = new_user(db), new_user(db)
    with acting_as(db, owner):
        business = scalar(db, "select id from public.create_business(%s)", name)
    db.execute(
        "insert into public.memberships (business_id, user_id) values (%s, %s)",
        [business, member],
    )
    with acting_as(db, member):
        lead = scalar(
            db,
            "insert into public.leads (business_id, name, email) "
            "values (%s, 'Jane', 'jane@example.com') returning id",
            business,
        )
    return Tenant(business, owner, member, lead)


@pytest.fixture
def acme(db: Db) -> Tenant:
    return make_tenant(db, "Acme")


@pytest.fixture
def globex(db: Db) -> Tenant:
    return make_tenant(db, "Globex")


def test_every_public_table_has_row_level_security(db: Db) -> None:
    unprotected = db.execute(
        "select relname from pg_class where relnamespace = 'public'::regnamespace "
        "and relkind = 'r' and not relrowsecurity"
    ).fetchall()
    assert unprotected == []


@pytest.mark.parametrize("table", ["businesses", "memberships", "leads"])
def test_members_see_only_their_own_business(
    db: Db, acme: Tenant, globex: Tenant, table: str
) -> None:
    column = "id" if table == "businesses" else "business_id"
    for user in (acme.owner, acme.member):
        with acting_as(db, user):
            rows = db.execute(f"select distinct {column} from public.{table}".encode()).fetchall()
        assert rows == [(acme.business,)]


def test_outsider_cannot_change_another_tenant(db: Db, acme: Tenant, globex: Tenant) -> None:
    with acting_as(db, globex.owner):
        for query, target in [
            ("update public.leads set name = 'x' where id = %s", acme.lead),
            ("delete from public.leads where id = %s", acme.lead),
            ("update public.businesses set name = 'x' where id = %s", acme.business),
            ("update public.memberships set role = 'member' where business_id = %s", acme.business),
            ("delete from public.memberships where business_id = %s", acme.business),
        ]:
            assert db.execute(query.encode(), [target]).rowcount == 0, query


def test_cannot_insert_a_lead_into_another_tenant(db: Db, acme: Tenant, globex: Tenant) -> None:
    with pytest.raises(errors.InsufficientPrivilege), acting_as(db, globex.owner):
        db.execute(
            "insert into public.leads (business_id, name, phone) values (%s, 'x', '12345')",
            [acme.business],
        )


def test_lead_cannot_be_moved_between_tenants(db: Db, acme: Tenant) -> None:
    with pytest.raises(errors.InsufficientPrivilege), acting_as(db, acme.owner):
        db.execute("update public.leads set business_id = %s", [uuid4()])


def test_nobody_can_add_themselves_to_a_business(db: Db, acme: Tenant) -> None:
    intruder = new_user(db)
    with pytest.raises(errors.InsufficientPrivilege), acting_as(db, intruder):
        db.execute(
            "insert into public.memberships (business_id, user_id, role) "
            "values (%s, %s, 'owner')",
            [acme.business, intruder],
        )


@pytest.mark.parametrize(
    "query",
    [
        "select * from public.businesses",
        "select * from public.memberships",
        "select * from public.leads",
        "select public.create_business('x')",
    ],
)
def test_anonymous_has_no_access(db: Db, query: str) -> None:
    with pytest.raises(errors.InsufficientPrivilege), acting_as(db, None, "anon"):
        db.execute(query.encode())


def test_create_business_requires_a_user(db: Db) -> None:
    with pytest.raises(errors.InsufficientPrivilege), acting_as(db, None):
        db.execute("select public.create_business('x')")


def test_members_cannot_use_owner_powers(db: Db, acme: Tenant) -> None:
    with acting_as(db, acme.member):
        assert db.execute("update public.businesses set name = 'x'").rowcount == 0
        assert db.execute("update public.memberships set role = 'owner'").rowcount == 0
        removed = db.execute("delete from public.memberships where user_id = %s", [acme.owner])
        assert removed.rowcount == 0


def test_member_can_leave_and_then_sees_nothing(db: Db, acme: Tenant) -> None:
    with acting_as(db, acme.member):
        left = db.execute("delete from public.memberships where user_id = %s", [acme.member])
        assert left.rowcount == 1
        assert scalar(db, "select count(*) from public.leads") == 0


@pytest.mark.parametrize(
    "query",
    [
        "delete from public.memberships where user_id = %s",
        "update public.memberships set role = 'member' where user_id = %s",
    ],
)
def test_last_owner_cannot_be_removed(db: Db, acme: Tenant, query: str) -> None:
    with pytest.raises(errors.CheckViolation), acting_as(db, acme.owner):
        db.execute(query.encode(), [acme.owner])


def test_owner_can_hand_over_and_leave(db: Db, acme: Tenant) -> None:
    with acting_as(db, acme.owner):
        db.execute(
            "update public.memberships set role = 'owner' where user_id = %s", [acme.member]
        )
        left = db.execute("delete from public.memberships where user_id = %s", [acme.owner])
        assert left.rowcount == 1


def test_deleting_a_business_removes_its_data(db: Db, acme: Tenant, globex: Tenant) -> None:
    with acting_as(db, None, "service_role"):
        db.execute("delete from public.businesses where id = %s", [acme.business])
    assert db.execute("select business_id from public.leads").fetchall() == [(globex.business,)]


@pytest.mark.parametrize(
    ("columns", "values"),
    [
        ("name", "'No contact'"),
        ("name, email", "'   ', 'a@example.com'"),
        ("name, email", "'Jane', 'not-an-email'"),
        ("name, phone", "'Jane', '1'"),
        ("name, email, message", "'Jane', 'a@example.com', repeat('x', 5001)"),
        ("name, email, source", "'Jane', 'a@example.com', 'unknown'"),
    ],
)
def test_invalid_leads_are_rejected(db: Db, acme: Tenant, columns: str, values: str) -> None:
    with pytest.raises(errors.CheckViolation), acting_as(db, acme.member):
        db.execute(
            f"insert into public.leads (business_id, {columns}) "
            f"values (%s, {values})".encode(),
            [acme.business],
        )


def test_business_name_is_trimmed_and_required(db: Db) -> None:
    user = new_user(db)
    with acting_as(db, user):
        assert scalar(db, "select name from public.create_business('  Shop  ')") == "Shop"
    with pytest.raises(errors.CheckViolation), acting_as(db, user):
        db.execute("select public.create_business('   ')")


def test_concurrent_demotions_cannot_leave_a_business_ownerless(database_url: str) -> None:
    demote = "update public.memberships set role = 'member' where user_id = %s"
    with psycopg.connect(database_url) as setup:
        tenant = make_tenant(setup, "Initech")
        setup.execute(
            "update public.memberships set role = 'owner' where user_id = %s", [tenant.member]
        )
    try:
        with psycopg.connect(database_url) as first, psycopg.connect(database_url) as second:
            first.execute(demote, [tenant.member])
            second.execute("set lock_timeout = '200ms'")
            second.commit()
            # While the first change is uncommitted, the second has to wait.
            with pytest.raises(errors.LockNotAvailable):
                second.execute(demote, [tenant.owner])
            second.rollback()
            first.commit()
            # Once it is committed, the second sees it and is refused.
            with pytest.raises(errors.CheckViolation):
                second.execute(demote, [tenant.owner])
            second.rollback()
    finally:
        with psycopg.connect(database_url) as cleanup:
            cleanup.execute("delete from public.businesses where id = %s", [tenant.business])
