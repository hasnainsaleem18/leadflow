"""Business API tests.

Every test runs against the in-memory fake and, when LEADFLOW_TEST_DATABASE_URL is set
(scripts/test-db.sh), against the real Postgres store with row-level security.
"""

from collections.abc import Callable
from typing import Any
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient

from app.businesses import BusinessStore
from app.main import create_app
from app.stores import InMemoryBusinessStore, PostgresBusinessStore
from tests.test_auth import settings, token


class Api:
    """A test client plus helpers that work for either store."""

    def __init__(
        self,
        store: BusinessStore,
        register: Callable[[UUID], None],
        add: Callable[[UUID, UUID, str], None],
        leads: Callable[[UUID], list[dict[str, Any]]],
        edit_lead: Callable[[UUID, str, Any], None],
    ) -> None:
        self.store = store
        self.client = TestClient(create_app(settings(), business_store=store))
        self._register = register
        self._add = add
        self.leads = leads  # leads stored for a business, read without row-level security
        self.edit_lead = edit_lead  # set one column of one lead, as a database owner would

    def user(self) -> UUID:
        user = uuid4()
        self._register(user)
        return user

    def add_member(self, business: UUID, role: str = "member") -> UUID:
        user = self.user()
        self._add(business, user, role)
        return user

    def call(self, user: UUID, method: str, path: str, **kw: Any) -> Any:
        headers = {"Authorization": f"Bearer {token(sub=str(user))}", **kw.pop("headers", {})}
        return self.client.request(method, path, headers=headers, **kw)

    def create(self, user: UUID, name: str = "Acme") -> UUID:
        response = self.call(user, "POST", "/businesses", json={"name": name})
        assert response.status_code == 201
        return UUID(response.json()["id"])


@pytest.fixture(params=["memory", "postgres"])
def api(request: pytest.FixtureRequest) -> Api:
    if request.param == "memory":
        memory = InMemoryBusinessStore()

        def edit_memory_lead(lead: UUID, column: str, value: Any) -> None:
            for rows in memory.leads.values():
                for row in rows:
                    if row["id"] == lead:
                        row[column] = value

        return Api(
            memory,
            lambda u: None,
            lambda b, u, r: memory.add_member(b, u, r),  # type: ignore[arg-type]
            lambda b: memory.leads.get(b, []),
            edit_memory_lead,
        )
    import psycopg

    url: str = request.getfixturevalue("database_url")

    def register(user: UUID) -> None:
        with psycopg.connect(url) as admin:
            admin.execute("insert into auth.users (id) values (%s)", [user])

    def add(business: UUID, user: UUID, role: str) -> None:
        with psycopg.connect(url) as admin:  # superuser: bypasses row-level security
            admin.execute(
                "insert into public.memberships (business_id, user_id, role) values (%s, %s, %s)",
                [business, user, role],
            )

    def leads(business: UUID) -> list[dict[str, Any]]:
        from psycopg.rows import dict_row

        with psycopg.connect(url, row_factory=dict_row) as admin:
            return admin.execute(
                "select * from public.leads where business_id = %s order by created_at", [business]
            ).fetchall()

    def edit_lead(lead: UUID, column: str, value: Any) -> None:
        from psycopg import sql

        with psycopg.connect(url) as admin:  # superuser: bypasses row-level security
            admin.execute(
                sql.SQL("update public.leads set {} = %s where id = %s").format(
                    sql.Identifier(column)
                ),
                [value, lead],
            )

    return Api(PostgresBusinessStore(url), register, add, leads, edit_lead)


def test_routes_need_sign_in(api: Api) -> None:
    assert api.client.get("/businesses").status_code == 401
    assert api.client.post("/businesses", json={"name": "x"}).status_code == 401


def test_unconfigured_database_gives_503() -> None:
    client = TestClient(create_app(settings()))
    response = client.get("/businesses", headers={"Authorization": f"Bearer {token()}"})
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "service_unavailable"


def test_create_and_list(api: Api) -> None:
    me = api.user()
    created = api.call(me, "POST", "/businesses", json={"name": "  Acme Plumbing  "})
    assert created.status_code == 201
    body = created.json()
    assert body["name"] == "Acme Plumbing"
    assert body["role"] == "owner"
    assert [b["id"] for b in api.call(me, "GET", "/businesses").json()] == [body["id"]]


@pytest.mark.parametrize("name", ["", "   ", "x" * 121])
def test_create_rejects_bad_names(api: Api, name: str) -> None:
    response = api.call(api.user(), "POST", "/businesses", json={"name": name})
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "validation_error"


def test_create_rejects_missing_or_wrong_type(api: Api) -> None:
    me = api.user()
    assert api.call(me, "POST", "/businesses", json={}).status_code == 422
    assert api.call(me, "POST", "/businesses", json={"name": 5}).status_code == 422


def test_other_users_businesses_are_invisible(api: Api) -> None:
    alice, mallory = api.user(), api.user()
    business = api.create(alice, "Alice Co")
    assert api.call(mallory, "GET", "/businesses").json() == []
    for method, path, kw in [
        ("GET", f"/businesses/{business}", {}),
        ("PATCH", f"/businesses/{business}", {"json": {"name": "Hijacked"}}),
        ("GET", f"/businesses/{business}/members", {}),
        ("DELETE", f"/businesses/{business}/members/{alice}", {}),
        ("PATCH", f"/businesses/{business}/members/{alice}", {"json": {"role": "member"}}),
    ]:
        assert api.call(mallory, method, path, **kw).status_code == 404, (method, path)
    assert api.call(alice, "GET", f"/businesses/{business}").json()["name"] == "Alice Co"


def test_unknown_and_malformed_ids(api: Api) -> None:
    me = api.user()
    assert api.call(me, "GET", f"/businesses/{uuid4()}").status_code == 404
    assert api.call(me, "GET", "/businesses/not-a-uuid").status_code == 422


def test_rename_is_owner_only(api: Api) -> None:
    owner = api.user()
    business = api.create(owner, "Old")
    member = api.add_member(business)
    path = f"/businesses/{business}"
    assert api.call(member, "PATCH", path, json={"name": "New"}).status_code == 403
    assert api.call(owner, "PATCH", path, json={"name": "New"}).json()["name"] == "New"
    seen = api.call(member, "GET", path).json()
    assert (seen["name"], seen["role"]) == ("New", "member")


def test_members_are_listed_for_any_member(api: Api) -> None:
    owner = api.user()
    business = api.create(owner)
    member = api.add_member(business)
    listing = api.call(member, "GET", f"/businesses/{business}/members").json()
    assert {(m["user_id"], m["role"]) for m in listing} == {
        (str(owner), "owner"),
        (str(member), "member"),
    }


def test_member_cannot_escalate_or_remove_others(api: Api) -> None:
    owner = api.user()
    business = api.create(owner)
    member = api.add_member(business)
    path = f"/businesses/{business}/members"
    assert api.call(member, "PATCH", f"{path}/{member}", json={"role": "owner"}).status_code == 403
    assert api.call(member, "DELETE", f"{path}/{owner}").status_code == 403
    assert len(api.call(owner, "GET", path).json()) == 2


def test_last_owner_is_protected(api: Api) -> None:
    owner = api.user()
    business = api.create(owner)
    path = f"/businesses/{business}/members/{owner}"
    assert api.call(owner, "PATCH", path, json={"role": "member"}).status_code == 409
    assert api.call(owner, "DELETE", path).status_code == 409
    assert api.call(owner, "GET", f"/businesses/{business}").json()["role"] == "owner"


def test_ownership_can_be_handed_over_and_members_can_leave(api: Api) -> None:
    owner = api.user()
    business = api.create(owner)
    heir = api.add_member(business)
    path = f"/businesses/{business}/members"
    promoted = api.call(owner, "PATCH", f"{path}/{heir}", json={"role": "owner"})
    assert promoted.json()["role"] == "owner"
    assert api.call(owner, "PATCH", f"{path}/{owner}", json={"role": "member"}).status_code == 200
    assert api.call(owner, "DELETE", f"{path}/{owner}").status_code == 204
    assert api.call(owner, "GET", f"/businesses/{business}").status_code == 404
    assert api.call(owner, "DELETE", f"{path}/{owner}").status_code == 404
    assert api.call(heir, "GET", f"/businesses/{business}").json()["role"] == "owner"


def test_invalid_role_and_unknown_member(api: Api) -> None:
    owner = api.user()
    business = api.create(owner)
    member = api.add_member(business)
    path = f"/businesses/{business}/members"
    assert api.call(owner, "PATCH", f"{path}/{member}", json={"role": "admin"}).status_code == 422
    ghost = f"{path}/{uuid4()}"
    assert api.call(owner, "PATCH", ghost, json={"role": "member"}).status_code == 404
    assert api.call(owner, "DELETE", ghost).status_code == 404


def test_error_shape_has_request_id(api: Api) -> None:
    body = api.call(api.user(), "GET", f"/businesses/{uuid4()}").json()["error"]
    assert body["code"] == "not_found" and body["request_id"]


def test_businesses_are_listed_oldest_first(api: Api) -> None:
    me = api.user()
    first, second = api.create(me, "A"), api.create(me, "B")
    assert [b["id"] for b in api.call(me, "GET", "/businesses").json()] == [str(first), str(second)]


@pytest.mark.parametrize("name", ["Ac\x00me", "Acme\nLtd", "Acme\x1b[31m", "Ac\x85me"])
def test_names_with_control_characters_are_rejected(api: Api, name: str) -> None:
    user = api.user()
    business = api.create(user)

    created = api.call(user, "POST", "/businesses", json={"name": name})
    renamed = api.call(user, "PATCH", f"/businesses/{business}", json={"name": name})

    assert created.status_code == renamed.status_code == 422
    assert [b["name"] for b in api.call(user, "GET", "/businesses").json()] == ["Acme"]


def test_names_in_any_language_are_accepted(api: Api) -> None:
    user = api.user()
    name = "Café Zoë & Sons — کاروبار 🌱"
    response = api.call(user, "POST", "/businesses", json={"name": f"  {name}  "})
    assert response.status_code == 201
    assert response.json()["name"] == name
