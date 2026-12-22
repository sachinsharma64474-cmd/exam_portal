"""Direct PostgreSQL connection helper (Supabase pooler).

The app primarily uses PostgREST via `deps.get_supabase()`. This module
exists for code paths that need real SQL (migrations, reports, bulk ops).

IMPORTANT — transaction pooler (port 6543) constraints:
- Transaction mode: no session-level state survives between statements
  (no temp tables, no SET, no advisory locks, no prepared statements
  kept server-side).
- We therefore use autocommit=False per-transaction blocks and disable
  psycopg's prepared statements (prepare_threshold=None).
- For session-persistent needs use the session pooler (port 5432) instead.

Security: credentials come only from env/settings — never hardcode,
never log the DSN or password.
"""
from __future__ import annotations

from contextlib import contextmanager
from urllib.parse import quote_plus

import psycopg
from psycopg.rows import dict_row

from app.config import get_settings


def is_configured() -> bool:
    s = get_settings()
    return bool(s.database_url or (s.pg_host and s.pg_user))


def _conninfo() -> str:
    s = get_settings()
    if s.database_url:
        return s.database_url
    if not (s.pg_host and s.pg_user):
        raise RuntimeError(
            "PostgreSQL is not configured. Set DATABASE_URL or "
            "PG_HOST/PG_USER/PG_PASSWORD in backend/.env"
        )
    pw = quote_plus(s.pg_password)
    return (
        f"host={s.pg_host} port={s.pg_port} dbname={s.pg_database} "
        f"user={s.pg_user} password={pw} sslmode={s.pg_sslmode}"
    )


@contextmanager
def get_connection(autocommit: bool = False):
    """Yield a psycopg connection; closes on exit.

    prepare_threshold=None disables server-side prepared statements,
    which the transaction pooler cannot guarantee across transactions.
    """
    conn = psycopg.connect(_conninfo(), row_factory=dict_row,
                           prepare_threshold=None,
                           autocommit=autocommit)
    try:
        yield conn
    finally:
        conn.close()


def fetch_all(sql: str, params: tuple | dict | None = None) -> list[dict]:
    """Run a SELECT and return rows as dicts."""
    with get_connection() as conn, conn.cursor() as cur:
        cur.execute(sql, params or ())
        return cur.fetchall()


def execute(sql: str, params: tuple | dict | None = None) -> int:
    """Run a write statement inside a transaction; returns rowcount."""
    with get_connection() as conn, conn.cursor() as cur:
        cur.execute(sql, params or ())
        conn.commit()
        return cur.rowcount


def ping() -> dict:
    """Health check — returns server version + current user. No secrets."""
    row = fetch_all("select version() as version, current_user as db_user, now() as ts")[0]
    return {"ok": True, "user": row["db_user"], "server_time": str(row["ts"]),
            "version": row["version"].split(",")[0]}
