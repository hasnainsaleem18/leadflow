"""Tenant isolation tests against a real Postgres. Run with scripts/test-db.sh.

Skipped unless LEADFLOW_TEST_DATABASE_URL points at a local server whose user may
create databases and roles. Each run uses a new database and drops it afterwards.
"""

import json
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import pytest

psycopg = pytest.importorskip("psycopg")

from psycopg import Connection, errors, sql  # noqa: E402

from tests.conftest import ADMIN_URL  # noqa: E402

pytestmark = pytest.mark.skipif(not ADMIN_URL, reason="LEADFLOW_TEST_DATABASE_URL not set")

ROOT = Path(__file__).resolve().parents[2]
SHIM = Path(__file__).parent / "db" / "supabase_shim.sql"

Db = Connection[tuple[Any, ...]]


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
            "insert into public.memberships (business_id, user_id, role) values (%s, %s, 'owner')",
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
        db.execute("update public.memberships set role = 'owner' where user_id = %s", [acme.member])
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
            f"insert into public.leads (business_id, {columns}) values (%s, {values})".encode(),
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


def add_invite(db: Db, tenant: Tenant, code: str, email: str = "sam@example.com") -> UUID:
    with acting_as(db, tenant.owner):
        invite: UUID = scalar(
            db,
            "insert into public.invites (business_id, email, token_hash) "
            "values (%s, %s, sha256(convert_to(%s, 'UTF8'))) returning id",
            tenant.business,
            email,
            code,
        )
    return invite


def test_invites_are_visible_to_owners_of_that_business_only(db: Db) -> None:
    ours, theirs = make_tenant(db, "Ours"), make_tenant(db, "Theirs")
    add_invite(db, ours, "code-ours")
    for user, expected in ((ours.owner, 1), (ours.member, 0), (theirs.owner, 0)):
        with acting_as(db, user):
            assert scalar(db, "select count(id) from public.invites") == expected


@pytest.mark.parametrize(
    "statement",
    [
        "select token_hash from public.invites",
        "update public.invites set role = 'owner'",
        "update public.invites set expires_at = now() + interval '1 year'",
        "delete from public.invites",
    ],
)
def test_owner_cannot_read_hashes_or_rewrite_invites(db: Db, statement: str) -> None:
    tenant = make_tenant(db, "Acme")
    add_invite(db, tenant, "code-1")
    with pytest.raises(errors.InsufficientPrivilege):
        with acting_as(db, tenant.owner):
            db.execute(statement.encode())


def test_revoked_invite_cannot_be_revived(db: Db) -> None:
    tenant = make_tenant(db, "Acme")
    add_invite(db, tenant, "code-2")
    with acting_as(db, tenant.owner):
        db.execute("update public.invites set revoked_at = now()")
        changed = db.execute("update public.invites set revoked_at = null")
        assert changed.rowcount == 0


@pytest.mark.parametrize("who", ["member", "outsider"])
def test_non_owners_cannot_create_invites(db: Db, who: str) -> None:
    tenant = make_tenant(db, "Acme")
    user = tenant.member if who == "member" else new_user(db)
    with pytest.raises(errors.InsufficientPrivilege):
        with acting_as(db, user):
            db.execute(
                "insert into public.invites (business_id, email, token_hash) "
                "values (%s, 'x@example.com', sha256('x'))",
                [tenant.business],
            )


def test_expired_invite_is_refused(db: Db) -> None:
    tenant = make_tenant(db, "Acme")
    invite = add_invite(db, tenant, "code-3")
    db.execute("update public.invites set expires_at = now() where id = %s", [invite])
    newcomer = new_user(db)
    with pytest.raises(errors.NoDataFound):
        with acting_as(db, newcomer):
            db.execute(
                "select set_config('request.jwt.claims', %s, true)",
                [json.dumps({"sub": str(newcomer), "email": "sam@example.com"})],
            )
            db.execute("select public.accept_invite('code-3')")


def test_anonymous_cannot_accept_invites(db: Db) -> None:
    with pytest.raises(errors.InsufficientPrivilege):
        with acting_as(db, None, "anon"):
            db.execute("select public.accept_invite('anything')")


def test_forms_are_visible_to_members_of_that_business_only(db: Db) -> None:
    ours, theirs = make_tenant(db, "Ours"), make_tenant(db, "Theirs")
    for user in (ours.owner, ours.member):
        with acting_as(db, user):
            rows = db.execute("select business_id from public.capture_forms").fetchall()
        assert rows == [(ours.business,)]
    with acting_as(db, theirs.owner):
        changed = db.execute(
            "update public.capture_forms set enabled = true where business_id = %s",
            [ours.business],
        )
        assert changed.rowcount == 0


@pytest.mark.parametrize(
    "statement",
    [
        "update public.capture_forms set public_key = 'lf_' || repeat('0', 32)",
        "update public.capture_forms set business_id = gen_random_uuid()",
        "insert into public.capture_forms (business_id) values (gen_random_uuid())",
        "delete from public.capture_forms",
    ],
)
def test_even_owners_cannot_choose_keys_or_replace_forms(db: Db, statement: str) -> None:
    tenant = make_tenant(db, "Acme")
    with pytest.raises(errors.InsufficientPrivilege):
        with acting_as(db, tenant.owner):
            db.execute(statement.encode())


@pytest.mark.parametrize("who", ["member", "outsider"])
def test_only_owners_can_call_key_rotation_directly(db: Db, who: str) -> None:
    tenant = make_tenant(db, "Acme")
    user = tenant.member if who == "member" else new_user(db)
    with pytest.raises(errors.InsufficientPrivilege):
        with acting_as(db, user):
            db.execute("select public.rotate_form_key(%s)", [tenant.business])


@pytest.mark.parametrize(
    "query",
    [
        "select * from public.capture_forms",
        "select public.rotate_form_key(gen_random_uuid())",
    ],
)
def test_anonymous_cannot_read_forms_or_rotate(db: Db, query: str) -> None:
    with pytest.raises(errors.InsufficientPrivilege), acting_as(db, None, "anon"):
        db.execute(query.encode())


def test_migration_gives_existing_businesses_a_form(database_url: str) -> None:
    """Replays the migrations with a business created before the forms one."""
    from psycopg.conninfo import make_conninfo

    name = f"leadflow_backfill_{uuid4().hex}"
    scripts = sorted((ROOT / "supabase" / "migrations").glob("*.sql"))
    forms = next(i for i, s in enumerate(scripts) if s.name.endswith("_capture_forms.sql"))
    with psycopg.connect(database_url, autocommit=True) as admin:
        admin.execute(sql.SQL("create database {}").format(sql.Identifier(name)))
    try:
        with psycopg.connect(make_conninfo(database_url, dbname=name)) as old:
            for script in [SHIM, *scripts[:forms]]:
                old.execute(script.read_bytes())
            old.execute("insert into public.businesses (name) values ('Old shop')")
            old.execute(scripts[forms].read_bytes())
            assert scalar(old, "select count(*) from public.capture_forms") == 1
    finally:
        with psycopg.connect(database_url, autocommit=True) as admin:
            admin.execute(sql.SQL("drop database {} with (force)").format(sql.Identifier(name)))


def _live_key(db: Db, tenant: Tenant) -> str:
    with acting_as(db, tenant.owner):
        db.execute("update public.capture_forms set enabled = true")
        return str(scalar(db, "select public_key from public.capture_forms"))


def test_intake_role_can_submit_but_not_read_leads(db: Db, acme: Tenant) -> None:
    key = _live_key(db, acme)
    with acting_as(db, None, "leadflow_intake"):
        stored = scalar(
            db, "select public.submit_lead(%s, 'Sam', 'sam@example.com', null, null, null)", key
        )
    assert stored == "stored"
    assert scalar(db, "select source from public.leads where name = 'Sam'") == "form"
    for role in ("anon", "leadflow_intake"):
        with pytest.raises(errors.InsufficientPrivilege), acting_as(db, None, role):
            db.execute("select * from public.leads")
        with pytest.raises(errors.InsufficientPrivilege), acting_as(db, None, role):
            db.execute(
                "insert into public.leads (business_id, name, email) "
                "values (%s, 'X', 'x@example.com')",
                [acme.business],
            )


def test_submit_lead_ignores_unknown_and_switched_off_keys(db: Db, acme: Tenant) -> None:
    with acting_as(db, None, "leadflow_intake"):
        wrong = scalar(
            db,
            "select public.submit_lead('lf_' || repeat('0', 32), 'S', 's@e.co', null, null, null)",
        )
    assert wrong == "unavailable"
    key = scalar(db, "select public_key from public.capture_forms")  # form is still off
    with acting_as(db, None, "leadflow_intake"):
        off = scalar(db, "select public.submit_lead(%s, 'S', 's@e.co', null, null, null)", key)
    assert off == "unavailable"
    assert scalar(db, "select count(*) from public.leads where name = 'S'") == 0


def test_submit_lead_enforces_table_checks(db: Db, acme: Tenant) -> None:
    key = _live_key(db, acme)
    with pytest.raises(errors.CheckViolation), acting_as(db, None, "leadflow_intake"):
        db.execute("select public.submit_lead(%s, 'No contact', null, null, null, null)", [key])


def test_signed_in_users_cannot_call_submit_lead(db: Db, acme: Tenant) -> None:
    key = _live_key(db, acme)
    with pytest.raises(errors.InsufficientPrivilege), acting_as(db, acme.owner):
        db.execute(
            "select public.submit_lead(%s, 'Sam', 'sam@example.com', null, null, null)", [key]
        )


def test_anonymous_cannot_call_submit_lead_directly(db: Db, acme: Tenant) -> None:
    """Otherwise the public anon key would bypass the API's rate limit and honeypot."""
    key = _live_key(db, acme)
    with pytest.raises(errors.InsufficientPrivilege), acting_as(db, None, "anon"):
        db.execute(
            "select public.submit_lead(%s, 'Bot', 'bot@example.com', null, null, null)", [key]
        )


def _submit(db: Db, key: str, message: str) -> None:
    with acting_as(db, None, "leadflow_intake"):
        db.execute(
            "select public.submit_lead(%s, 'Sam', 'sam@example.com', null, null, %s)",
            [key, message],
        )


def test_identical_lead_is_stored_again_after_the_repeat_window(db: Db, acme: Tenant) -> None:
    key = _live_key(db, acme)
    _submit(db, key, "quote")
    _submit(db, key, "quote")
    count = "select count(*) from public.leads where email = 'sam@example.com'"
    assert scalar(db, count) == 1
    db.execute("update public.leads set created_at = now() - interval '11 minutes'")
    _submit(db, key, "quote")
    assert scalar(db, count) == 2


def test_a_lead_cannot_be_a_duplicate_of_another_tenants_lead(db: Db) -> None:
    ours, theirs = make_tenant(db, "Ours"), make_tenant(db, "Theirs")
    with pytest.raises(errors.ForeignKeyViolation), db.transaction():
        db.execute(
            "update public.leads set duplicate_of = %s where id = %s", [theirs.lead, ours.lead]
        )


def test_members_cannot_set_duplicate_links(db: Db, acme: Tenant) -> None:
    with pytest.raises(errors.InsufficientPrivilege), acting_as(db, acme.member):
        db.execute("update public.leads set duplicate_of = null")


def test_deleting_the_original_keeps_its_duplicates(db: Db, acme: Tenant) -> None:
    key = _live_key(db, acme)
    _submit(db, key, "first")
    _submit(db, key, "second")
    linked = "select count(*) from public.leads where duplicate_of is not null"
    assert scalar(db, linked) == 1
    with acting_as(db, acme.member):
        db.execute("delete from public.leads where message = 'first'")
    assert scalar(db, linked) == 0
    assert (
        scalar(db, "select business_id from public.leads where message = 'second'") == acme.business
    )


def test_simultaneous_submissions_are_linked(database_url: str) -> None:
    with psycopg.connect(database_url) as setup:
        tenant = make_tenant(setup, "Race")
        key = _live_key(setup, tenant)
    query = "select public.submit_lead(%s, 'Sam', 'race@example.com', null, null, %s)"
    try:
        with (
            psycopg.connect(database_url) as one,
            psycopg.connect(database_url) as two,
            ThreadPoolExecutor(1) as pool,
        ):
            one.execute("set role leadflow_intake")
            two.execute("set role leadflow_intake")
            one.commit()
            two.commit()
            one.execute(query.encode(), [key, "one"])  # holds the lock until it commits
            waiting = pool.submit(two.execute, query.encode(), [key, "two"])
            with pytest.raises(TimeoutError):
                waiting.result(timeout=0.5)
            one.commit()
            waiting.result(timeout=5)
            two.commit()
        with psycopg.connect(database_url) as check:
            rows = check.execute(
                "select id, duplicate_of from public.leads where email = 'race@example.com' "
                "order by (message = 'two')"
            ).fetchall()
        assert len(rows) == 2
        assert rows[0][1] is None and rows[1][1] == rows[0][0]
    finally:
        with psycopg.connect(database_url) as cleanup:
            cleanup.execute("delete from public.businesses where id = %s", [tenant.business])


@pytest.mark.parametrize(
    "statement",
    [
        "update public.leads set consent_text = 'forged', consented_at = now()",
        "insert into public.leads (business_id, name, email, consent_text, consented_at) "
        "select id, 'X', 'x@example.com', 'forged', now() from public.businesses",
        "update public.capture_forms set consent_version = 99",
    ],
)
def test_even_owners_cannot_forge_consent(db: Db, acme: Tenant, statement: str) -> None:
    with pytest.raises(errors.InsufficientPrivilege), acting_as(db, acme.owner):
        db.execute(statement.encode())


def test_the_old_submit_lead_without_a_consent_check_is_gone(db: Db) -> None:
    count = "select count(*) from pg_proc where proname = 'submit_lead'"
    assert scalar(db, count) == 1


# --- Pipeline stages and their history ---------------------------------------------------------


def stage_rows(db: Db, lead: UUID) -> list[tuple[str, str, UUID | None]]:
    rows = db.execute(
        "select from_stage, to_stage, changed_by from public.lead_stage_changes "
        "where lead_id = %s order by changed_at, seq",
        [lead],
    ).fetchall()
    return [(r[0], r[1], r[2]) for r in rows]


def test_leads_start_in_new_and_history_starts_empty(db: Db, acme: Tenant) -> None:
    assert scalar(db, "select stage from public.leads where id = %s", acme.lead) == "new"
    assert stage_rows(db, acme.lead) == []


def test_a_stage_change_is_recorded_by_the_database_itself(db: Db, acme: Tenant) -> None:
    with acting_as(db, acme.member):
        db.execute("update public.leads set stage = 'contacted' where id = %s", [acme.lead])
    with acting_as(db, acme.owner):
        db.execute("update public.leads set stage = 'won' where id = %s", [acme.lead])
    assert stage_rows(db, acme.lead) == [
        ("new", "contacted", acme.member),
        ("contacted", "won", acme.owner),
    ]


def test_setting_the_same_stage_records_nothing(db: Db, acme: Tenant) -> None:
    with acting_as(db, acme.owner):
        db.execute("update public.leads set stage = 'new' where id = %s", [acme.lead])
        db.execute("update public.leads set name = 'Janet' where id = %s", [acme.lead])
    assert stage_rows(db, acme.lead) == []


def test_stage_changed_at_moves_only_with_the_stage(db: Db, acme: Tenant) -> None:
    query = "select stage_changed_at from public.leads where id = %s"
    # Backdate it (as the admin), so a later change is visibly newer inside one transaction.
    db.execute(
        "update public.leads set stage_changed_at = now() - interval '1 day' where id = %s",
        [acme.lead],
    )
    earlier = scalar(db, query, acme.lead)
    with acting_as(db, acme.owner):
        db.execute("update public.leads set name = 'Janet' where id = %s", [acme.lead])
    assert scalar(db, query, acme.lead) == earlier
    with acting_as(db, acme.owner):
        db.execute("update public.leads set stage = 'qualified' where id = %s", [acme.lead])
    assert scalar(db, query, acme.lead) > earlier


def test_the_database_accepts_exactly_the_stages_the_api_lists(db: Db, acme: Tenant) -> None:
    from app.leads import STAGES

    for stage in STAGES:
        db.execute("update public.leads set stage = 'new' where id = %s", [acme.lead])
        with acting_as(db, acme.owner):
            db.execute("update public.leads set stage = %s where id = %s", [stage, acme.lead])
        assert scalar(db, "select stage from public.leads where id = %s", acme.lead) == stage
    definition = scalar(
        db,
        "select pg_get_constraintdef(oid) from pg_constraint "
        "where conrelid = 'public.leads'::regclass and conname = 'leads_stage_check'",
    )
    assert definition.count("::text") == len(STAGES)  # nothing extra is allowed


def test_only_the_listed_stages_are_accepted(db: Db, acme: Tenant) -> None:
    with pytest.raises(errors.CheckViolation), acting_as(db, acme.owner):
        db.execute("update public.leads set stage = 'archived' where id = %s", [acme.lead])


def test_history_cannot_be_written_edited_or_deleted_by_signed_in_users(
    db: Db, acme: Tenant
) -> None:
    with acting_as(db, acme.owner):
        db.execute("update public.leads set stage = 'contacted' where id = %s", [acme.lead])
    for user in (acme.owner, acme.member):
        for query in [
            "insert into public.lead_stage_changes (business_id, lead_id, from_stage, to_stage) "
            "values (%s, %s, 'new', 'won')",
            "update public.lead_stage_changes set to_stage = 'won' where business_id = %s",
            "delete from public.lead_stage_changes where business_id = %s",
        ]:
            params = [acme.business, acme.lead] if query.startswith("insert") else [acme.business]
            with pytest.raises(errors.InsufficientPrivilege), acting_as(db, user):
                db.execute(query.encode(), params)
    assert stage_rows(db, acme.lead) == [("new", "contacted", acme.owner)]


def test_people_cannot_set_the_timestamp_or_the_starting_stage(db: Db, acme: Tenant) -> None:
    with pytest.raises(errors.InsufficientPrivilege), acting_as(db, acme.owner):
        db.execute("update public.leads set stage_changed_at = now() where id = %s", [acme.lead])
    with pytest.raises(errors.InsufficientPrivilege), acting_as(db, acme.owner):
        db.execute(
            "insert into public.leads (business_id, name, email, stage) "
            "values (%s, 'x', 'x@example.com', 'won')",
            [acme.business],
        )


def test_history_is_private_to_the_business(db: Db, acme: Tenant, globex: Tenant) -> None:
    with acting_as(db, acme.owner):
        db.execute("update public.leads set stage = 'won' where id = %s", [acme.lead])
    with acting_as(db, globex.owner):
        assert scalar(db, "select count(*) from public.lead_stage_changes") == 0
        # And another business's lead cannot be moved at all.
        moved = db.execute("update public.leads set stage = 'lost' where id = %s", [acme.lead])
        assert moved.rowcount == 0
    with acting_as(db, acme.member):
        assert scalar(db, "select count(*) from public.lead_stage_changes") == 1
    assert scalar(db, "select stage from public.leads where id = %s", acme.lead) == "won"


def test_anonymous_cannot_read_history(db: Db) -> None:
    with pytest.raises(errors.InsufficientPrivilege), acting_as(db, None, "anon"):
        db.execute("select * from public.lead_stage_changes")


def test_history_cannot_point_at_another_businesss_lead(
    db: Db, acme: Tenant, globex: Tenant
) -> None:
    with pytest.raises(errors.ForeignKeyViolation):
        db.execute(
            "insert into public.lead_stage_changes (business_id, lead_id, from_stage, to_stage) "
            "values (%s, %s, 'new', 'won')",
            [globex.business, acme.lead],
        )


def test_deleting_a_lead_removes_its_history(db: Db, acme: Tenant) -> None:
    with acting_as(db, acme.owner):
        db.execute("update public.leads set stage = 'won' where id = %s", [acme.lead])
        db.execute("delete from public.leads where id = %s", [acme.lead])
    assert stage_rows(db, acme.lead) == []


def test_deleting_a_user_keeps_the_history_but_forgets_who(db: Db, acme: Tenant) -> None:
    with acting_as(db, acme.member):
        db.execute("update public.leads set stage = 'won' where id = %s", [acme.lead])
    db.execute("delete from public.memberships where user_id = %s", [acme.member])
    db.execute("delete from auth.users where id = %s", [acme.member])
    assert stage_rows(db, acme.lead) == [("new", "won", None)]


def test_the_trigger_function_is_not_callable_by_users(db: Db, acme: Tenant) -> None:
    with pytest.raises(errors.InsufficientPrivilege), acting_as(db, acme.owner):
        db.execute("select private.record_stage_change()")


# --- Lead notes ---------------------------------------------------------------------------------


def add_note(db: Db, user: UUID, t: Tenant, body: str = "Called") -> UUID:
    with acting_as(db, user):
        note: UUID = scalar(
            db,
            "insert into public.lead_notes (business_id, lead_id, body) "
            "values (%s, %s, %s) returning id",
            t.business,
            t.lead,
            body,
        )
    return note


def test_the_database_stamps_the_author(db: Db, acme: Tenant) -> None:
    note = add_note(db, acme.member, acme)
    assert scalar(db, "select author_id from public.lead_notes where id = %s", note) == acme.member


def test_nobody_can_write_a_note_in_someone_elses_name(db: Db, acme: Tenant) -> None:
    with pytest.raises(errors.InsufficientPrivilege), acting_as(db, acme.member):
        db.execute(
            "insert into public.lead_notes (business_id, lead_id, body, author_id) "
            "values (%s, %s, 'x', %s)",
            [acme.business, acme.lead, acme.owner],
        )


def test_only_the_note_text_can_be_edited_and_only_by_its_author(db: Db, acme: Tenant) -> None:
    note = add_note(db, acme.member, acme)
    with acting_as(db, acme.owner):
        changed = db.execute("update public.lead_notes set body = 'x' where id = %s", [note])
        assert changed.rowcount == 0  # row-level security hides it from the update
    with acting_as(db, acme.member):
        db.execute("update public.lead_notes set body = 'Edited' where id = %s", [note])
    with pytest.raises(errors.InsufficientPrivilege), acting_as(db, acme.member):
        db.execute("update public.lead_notes set author_id = %s where id = %s", [acme.owner, note])
    with pytest.raises(errors.InsufficientPrivilege), acting_as(db, acme.member):
        db.execute("update public.lead_notes set created_at = now() where id = %s", [note])
    assert scalar(db, "select body from public.lead_notes where id = %s", note) == "Edited"


def test_updated_at_moves_when_the_text_changes(db: Db, acme: Tenant) -> None:
    note = add_note(db, acme.member, acme)
    db.execute(
        "update public.lead_notes set updated_at = now() - interval '1 day' where id = %s", [note]
    )
    with acting_as(db, acme.member):
        db.execute("update public.lead_notes set body = 'Again' where id = %s", [note])
    query = "select updated_at > now() - interval '1 minute' from public.lead_notes where id = %s"
    assert scalar(db, query, note) is True


def test_delete_is_for_the_author_or_an_owner(db: Db, acme: Tenant) -> None:
    note = add_note(db, acme.owner, acme)
    with acting_as(db, acme.member):
        assert db.execute("delete from public.lead_notes where id = %s", [note]).rowcount == 0
    mine = add_note(db, acme.member, acme)
    with acting_as(db, acme.owner):
        assert db.execute("delete from public.lead_notes where id = %s", [mine]).rowcount == 1
    with acting_as(db, acme.owner):
        assert db.execute("delete from public.lead_notes where id = %s", [note]).rowcount == 1


def test_notes_are_private_to_the_business(db: Db, acme: Tenant, globex: Tenant) -> None:
    note = add_note(db, acme.member, acme)
    with acting_as(db, globex.owner):
        assert scalar(db, "select count(*) from public.lead_notes") == 0
        assert db.execute("delete from public.lead_notes where id = %s", [note]).rowcount == 0
        assert (
            db.execute("update public.lead_notes set body = 'x' where id = %s", [note]).rowcount
            == 0
        )
    with pytest.raises(errors.InsufficientPrivilege), acting_as(db, globex.owner):
        db.execute(
            "insert into public.lead_notes (business_id, lead_id, body) values (%s, %s, 'x')",
            [acme.business, acme.lead],
        )
    assert scalar(db, "select count(*) from public.lead_notes") == 1


def test_a_note_cannot_point_at_another_businesss_lead(
    db: Db, acme: Tenant, globex: Tenant
) -> None:
    with pytest.raises(errors.ForeignKeyViolation):
        db.execute(
            "insert into public.lead_notes (business_id, lead_id, body) values (%s, %s, 'x')",
            [globex.business, acme.lead],
        )


@pytest.mark.parametrize("body", ["", " padded ", "x" * 5001])
def test_the_database_refuses_empty_padded_and_oversized_notes(
    db: Db, acme: Tenant, body: str
) -> None:
    with pytest.raises(errors.CheckViolation):
        add_note(db, acme.owner, acme, body)


def test_anonymous_cannot_touch_notes(db: Db) -> None:
    with pytest.raises(errors.InsufficientPrivilege), acting_as(db, None, "anon"):
        db.execute("select * from public.lead_notes")


def test_deleting_a_lead_removes_its_notes_and_deleting_a_user_keeps_them(
    db: Db, acme: Tenant
) -> None:
    note = add_note(db, acme.member, acme)
    db.execute("delete from public.memberships where user_id = %s", [acme.member])
    db.execute("delete from auth.users where id = %s", [acme.member])
    assert scalar(db, "select author_id is null from public.lead_notes where id = %s", note)
    with acting_as(db, acme.owner):
        db.execute("delete from public.leads where id = %s", [acme.lead])
    assert scalar(db, "select count(*) from public.lead_notes") == 0


# --- Editing and archiving leads ---------------------------------------------------------------


def archive_state(db: Db, lead: UUID) -> tuple[Any, UUID | None]:
    row = db.execute(
        "select archived_at, archived_by from public.leads where id = %s", [lead]
    ).fetchone()
    assert row is not None
    return row[0], row[1]


def test_a_new_lead_is_not_archived(db: Db, acme: Tenant) -> None:
    assert archive_state(db, acme.lead) == (None, None)


def test_the_database_stamps_the_time_and_the_person_when_archiving(db: Db, acme: Tenant) -> None:
    with acting_as(db, acme.member):
        # Whatever time the caller sends, the database uses the real one.
        db.execute("update public.leads set archived_at = '1999-01-01' where id = %s", [acme.lead])
    stamped, by = archive_state(db, acme.lead)
    assert by == acme.member
    assert stamped.year != 1999 and scalar(db, "select now() - %s < interval '1 minute'", stamped)


def test_archiving_again_keeps_the_first_time_and_person(db: Db, acme: Tenant) -> None:
    with acting_as(db, acme.member):
        db.execute("update public.leads set archived_at = now() where id = %s", [acme.lead])
    first = archive_state(db, acme.lead)
    with acting_as(db, acme.owner):
        db.execute("update public.leads set archived_at = '2030-01-01' where id = %s", [acme.lead])
    assert archive_state(db, acme.lead) == first


def test_restoring_clears_the_time_and_the_person(db: Db, acme: Tenant) -> None:
    with acting_as(db, acme.member):
        db.execute("update public.leads set archived_at = now() where id = %s", [acme.lead])
        db.execute("update public.leads set archived_at = null where id = %s", [acme.lead])
    assert archive_state(db, acme.lead) == (None, None)


def test_nobody_can_write_who_archived(db: Db, acme: Tenant) -> None:
    with pytest.raises(errors.InsufficientPrivilege), acting_as(db, acme.owner):
        db.execute(
            "update public.leads set archived_by = %s where id = %s", [acme.owner, acme.lead]
        )


def test_an_archived_lead_refuses_edits_until_restored(db: Db, acme: Tenant) -> None:
    with acting_as(db, acme.member):
        db.execute("update public.leads set archived_at = now() where id = %s", [acme.lead])
    for column in ("name", "email", "phone", "company", "message"):
        value = (
            "+4420794609" if column == "phone" else "x@example.com" if column == "email" else "x"
        )
        with pytest.raises(errors.CheckViolation), acting_as(db, acme.member):
            db.execute(
                sql.SQL("update public.leads set {} = %s where id = %s").format(
                    sql.Identifier(column)
                ),
                [value, acme.lead],
            )
    with acting_as(db, acme.member):
        db.execute("update public.leads set archived_at = null where id = %s", [acme.lead])
        db.execute("update public.leads set name = 'Back' where id = %s", [acme.lead])
    assert scalar(db, "select name from public.leads where id = %s", acme.lead) == "Back"


def test_an_archived_lead_can_still_change_stage_and_take_notes(db: Db, acme: Tenant) -> None:
    with acting_as(db, acme.member):
        db.execute("update public.leads set archived_at = now() where id = %s", [acme.lead])
        db.execute("update public.leads set stage = 'lost' where id = %s", [acme.lead])
    assert stage_rows(db, acme.lead) == [("new", "lost", acme.member)]
    add_note(db, acme.member, acme)


def test_another_tenant_cannot_archive_or_edit_my_lead(
    db: Db, acme: Tenant, globex: Tenant
) -> None:
    with acting_as(db, globex.owner):
        for query in (
            "update public.leads set archived_at = now() where id = %s",
            "update public.leads set name = 'Hacked' where id = %s",
        ):
            assert db.execute(query.encode(), [acme.lead]).rowcount == 0
    assert archive_state(db, acme.lead) == (None, None)
    assert scalar(db, "select name from public.leads where id = %s", acme.lead) == "Jane"


def test_a_lead_keeps_a_way_to_reach_them_when_edited(db: Db, acme: Tenant) -> None:
    with pytest.raises(errors.CheckViolation), acting_as(db, acme.member):
        db.execute("update public.leads set email = null where id = %s", [acme.lead])


def test_the_archive_trigger_functions_are_not_callable_by_users(db: Db, acme: Tenant) -> None:
    for function in ("stamp_archive", "refuse_archived_edit"):
        with pytest.raises(errors.InsufficientPrivilege), acting_as(db, acme.owner):
            db.execute(f"select private.{function}()".encode())


def test_deleting_the_person_who_archived_keeps_the_lead_archived(db: Db, acme: Tenant) -> None:
    with acting_as(db, acme.member):
        db.execute("update public.leads set archived_at = now() where id = %s", [acme.lead])
    db.execute("delete from public.memberships where user_id = %s", [acme.member])
    db.execute("delete from auth.users where id = %s", [acme.member])
    stamped, by = archive_state(db, acme.lead)
    assert stamped is not None and by is None


# --- Bulk import (public.import_leads) ------------------------------------------------------


def _import(db: Db, business: UUID, entries: list[dict[str, str]]) -> Any:
    return db.execute(
        "select imported_count, duplicate_count from public.import_leads(%s, %s::jsonb)",
        [business, json.dumps(entries)],
    ).fetchone()


def test_import_is_refused_to_people_outside_the_business(
    db: Db, acme: Tenant, globex: Tenant
) -> None:
    with pytest.raises(errors.InsufficientPrivilege), acting_as(db, globex.owner):
        _import(db, acme.business, [{"name": "Eve", "email": "eve@example.com"}])
    assert (
        scalar(db, "select count(*) from public.leads where business_id = %s", acme.business) == 1
    )


def test_import_is_refused_to_anonymous_callers(db: Db, acme: Tenant) -> None:
    with pytest.raises(errors.InsufficientPrivilege), acting_as(db, None, "anon"):
        _import(db, acme.business, [{"name": "Eve", "email": "eve@example.com"}])


def test_import_links_repeats_and_stamps_the_source(db: Db, acme: Tenant) -> None:
    entries = [
        {"name": "Jane again", "email": "JANE@example.com"},  # matches the existing lead
        {"name": "Ann", "phone": "555 0100"},
        {"name": "Ann twice", "phone": "555.0100"},
    ]
    with acting_as(db, acme.member):
        assert _import(db, acme.business, entries) == (3, 2)
    rows = db.execute(
        "select name, source, duplicate_of from public.leads "
        "where business_id = %s and source = 'import' order by created_at",
        [acme.business],
    ).fetchall()
    assert [r[0] for r in rows] == ["Jane again", "Ann", "Ann twice"]  # file order is kept
    assert rows[0][2] == acme.lead and rows[1][2] is None
    ann = scalar(db, "select id from public.leads where name = 'Ann'")
    assert rows[2][2] == ann


def test_a_bad_entry_rolls_the_whole_import_back(db: Db, acme: Tenant) -> None:
    entries = [{"name": "Ok", "email": "ok@example.com"}, {"name": "No contact"}]
    with pytest.raises(errors.CheckViolation), acting_as(db, acme.member):
        _import(db, acme.business, entries)
    db.rollback()  # the function call was one transaction, so nothing of it remains
    assert scalar(db, "select count(*) from public.leads where name = 'Ok'") == 0


def test_import_has_a_size_limit_and_needs_an_array(db: Db, acme: Tenant) -> None:
    many = [{"name": f"P{i}", "email": f"p{i}@example.com"} for i in range(1001)]
    with pytest.raises(errors.InvalidParameterValue), acting_as(db, acme.owner):
        _import(db, acme.business, many)
    with pytest.raises(errors.InvalidParameterValue), acting_as(db, acme.owner):
        db.execute("select * from public.import_leads(%s, '{}'::jsonb)", [acme.business])
