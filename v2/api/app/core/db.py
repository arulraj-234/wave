import asyncpg
from app.core.config import get_settings

_pool: asyncpg.Pool | None = None


async def init_db_pool() -> asyncpg.Pool | None:
    """Initialize the asyncpg connection pool once on startup."""
    global _pool
    settings = get_settings()
    if not settings.database_url:
        print("[DB] DATABASE_URL not set — running in catalog-only mode.")
        return None
    if _pool is None:
        # statement_cache_size=0 is required for Supabase Supavisor Transaction Pooler (port 6543)
        _pool = await asyncpg.create_pool(
            dsn=settings.database_url,
            min_size=1,
            max_size=10,
            command_timeout=15,
            statement_cache_size=0,
        )
        print("[DB] Connected to Supabase Postgres.")
    return _pool


async def close_db_pool() -> None:
    global _pool
    if _pool is not None:
        await _pool.close()
        _pool = None
        print("[DB] Connection pool closed.")


def get_pool() -> asyncpg.Pool | None:
    return _pool
