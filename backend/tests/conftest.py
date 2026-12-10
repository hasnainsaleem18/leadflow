"""Shared test fixtures. Database tests need LEADFLOW_TEST_DATABASE_URL (see scripts/test-db.sh)."""

import os
from collections.abc import Iterator
from pathlib import Path
from uuid import uuid4

import pytest

ADMIN_URL = os.environ.get("LEADFLOW_TEST_DATABASE_URL", "")
ROOT = Path(__file__).resolve().parents[2]
SHIM = Path(__file__).parent / "db" / "supabase_shim.sql"


@pytest.fixture(scope="module")
def database_url() -> Iterator[str]:
    """A fresh database with the shim and all migrations applied, dropped afterwards."""
    if not ADMIN_URL:
        pytest.skip("LEADFLOW_TEST_DATABASE_URL not set")
    import psycopg
    from psycopg import sql
    from psycopg.conninfo import conninfo_to_dict, make_conninfo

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
