import time
from typing import Any


class TTLCache:
    """Lightweight async-safe in-memory TTL cache with stale-while-revalidate support."""

    def __init__(self, max_entries: int = 500) -> None:
        self._store: dict[str, dict[str, Any]] = {}
        self._max_entries = max_entries

    def get_entry(self, key: str) -> tuple[Any, bool] | None:
        """Returns (value, is_fresh) or None if missing/hard-expired."""
        entry = self._store.get(key)
        if entry is None:
            return None
        now = time.monotonic()
        if now > entry["hard_expires_at"]:
            self._store.pop(key, None)
            return None
        return entry["value"], now <= entry["fresh_until"]

    def get(self, key: str) -> Any | None:
        result = self.get_entry(key)
        if result is None:
            return None
        value, is_fresh = result
        return value if is_fresh else None

    def set(self, key: str, value: Any, ttl_seconds: int = 900, stale_seconds: int = 3600) -> None:
        if len(self._store) >= self._max_entries and key not in self._store:
            # Evict oldest entry
            oldest_key = min(self._store, key=lambda k: self._store[k]["updated_at"])
            self._store.pop(oldest_key, None)
        now = time.monotonic()
        self._store[key] = {
            "value": value,
            "fresh_until": now + ttl_seconds,
            "hard_expires_at": now + ttl_seconds + stale_seconds,
            "updated_at": now,
        }

    def delete(self, key: str) -> None:
        self._store.pop(key, None)


catalog_cache = TTLCache(max_entries=600)
