"""Idempotent TiDB (Wave v1) -> Supabase Postgres (Kepo v2) data migration.

Reads TiDB connection settings from ../../backend/.env.production (or TIDB_* env vars)
and Postgres DATABASE_URL from ../.env. Safe to re-run multiple times (ON CONFLICT DO NOTHING).
"""
import asyncio
import json
import os
import re
from pathlib import Path
import asyncpg
import pymysql


def _load_env_file(path: Path) -> dict[str, str]:
    vals: dict[str, str] = {}
    if not path.exists():
        return vals
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        vals[k.strip()] = v.strip().strip('"').strip("'")
    return vals


def _normalize_quality(val: str | None) -> str:
    q = (val or "high").lower()
    if q == "extreme":
        return "high"
    return q if q in ("auto", "low", "medium", "high") else "high"


def _clean_username(username: str, legacy_id: int) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9_]", "_", username or "")[:30]
    if len(cleaned) < 3:
        cleaned = f"user_{legacy_id}"
    return cleaned


def _song_snapshot(s: dict, source: str, ext_id: str) -> dict:
    return {
        "id": ext_id,
        "source": source,
        "title": s.get("title") or "Unknown Title",
        "artist_name": s.get("artist_name") or "Unknown Artist",
        "artists": [{"id": str(s.get("artist_user_id") or ""), "name": s.get("artist_name") or "Unknown Artist", "image": "", "source": source}],
        "album_name": "",
        "cover_url": s.get("cover_image_url") or "",
        "audio_url": s.get("audio_url") or "",
        "duration_sec": int(s.get("duration") or 0),
        "language": s.get("language") or "",
        "play_count": int(s.get("play_count") or 0),
    }


async def main() -> None:
    root = Path(__file__).resolve().parents[3]
    v2_env = _load_env_file(root / "v2" / "api" / ".env")
    tidb_env = _load_env_file(root / "backend" / ".env.production")

    db_url = os.getenv("DATABASE_URL") or v2_env.get("DATABASE_URL", "")
    if not db_url:
        raise RuntimeError("DATABASE_URL not found in v2/api/.env")

    tidb_host = os.getenv("TIDB_HOST") or tidb_env.get("DB_HOST", "")
    tidb_user = os.getenv("TIDB_USER") or tidb_env.get("DB_USER", "")
    tidb_pass = os.getenv("TIDB_PASSWORD") or tidb_env.get("DB_PASSWORD", "")
    tidb_name = os.getenv("TIDB_NAME") or tidb_env.get("DB_NAME", "test")
    tidb_port = int(os.getenv("TIDB_PORT") or tidb_env.get("DB_PORT", "4000"))

    if not tidb_host:
        raise RuntimeError("TiDB DB_HOST not found in backend/.env.production")

    print(f"Connecting to TiDB ({tidb_host}:{tidb_port}/{tidb_name})...")
    my = pymysql.connect(
        host=tidb_host,
        user=tidb_user,
        password=tidb_pass,
        database=tidb_name,
        port=tidb_port,
        ssl={"ssl": True},
        cursorclass=pymysql.cursors.DictCursor,
        connect_timeout=10,
    )

    pg = await asyncpg.create_pool(dsn=db_url, min_size=1, max_size=5, statement_cache_size=0)

    try:
        with my.cursor() as cur:
            # 1. Real Users (skip fake stub_*/saavn_* @wave.local accounts)
            cur.execute("""
                SELECT user_id, username, email, hashed_password, role,
                       COALESCE(first_name, '') AS first_name,
                       COALESCE(last_name, '') AS last_name,
                       COALESCE(avatar_url, '') AS avatar_url,
                       streaming_quality, onboarding_completed, created_at
                FROM users
                WHERE email NOT LIKE '%@wave.local'
                ORDER BY user_id ASC
            """)
            tidb_users = cur.fetchall()

            user_id_map: dict[int, str] = {}
            migrated_users = 0
            async with pg.acquire() as conn:
                for u in tidb_users:
                    email = (u["email"] or "").strip().lower()
                    if not email:
                        continue
                    existing = await conn.fetchrow("SELECT id FROM public.users WHERE legacy_user_id = $1 OR email = $2", u["user_id"], email)
                    if existing:
                        user_id_map[u["user_id"]] = str(existing["id"])
                        continue
                    uname = _clean_username(u["username"], u["user_id"])
                    if await conn.fetchval("SELECT 1 FROM public.users WHERE username = $1", uname):
                        uname = f"{uname[:24]}_{u['user_id']}"
                    row = await conn.fetchrow(
                        """
                        INSERT INTO public.users
                          (legacy_user_id, username, email, password_hash, role, first_name, last_name,
                           avatar_url, streaming_quality, onboarding_completed, created_at)
                        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, COALESCE($11, now()))
                        RETURNING id
                        """,
                        u["user_id"],
                        uname,
                        email,
                        u["hashed_password"],
                        u["role"] if u["role"] in ("listener", "artist", "admin") else "listener",
                        u["first_name"],
                        u["last_name"],
                        u["avatar_url"],
                        _normalize_quality(u["streaming_quality"]),
                        bool(u["onboarding_completed"]),
                        u["created_at"],
                    )
                    user_id_map[u["user_id"]] = str(row["id"])
                    migrated_users += 1
            print(f"Users: {len(tidb_users)} found in TiDB, {migrated_users} newly migrated ({len(user_id_map)} mapped).")

            # 2. User Preferences
            cur.execute("SELECT user_id, preference_type, preference_value FROM user_preferences")
            prefs = cur.fetchall()
            pref_count = 0
            async with pg.acquire() as conn:
                for p in prefs:
                    uid = user_id_map.get(p["user_id"])
                    if not uid or p["preference_type"] not in ("genre", "language", "artist"):
                        continue
                    res = await conn.execute(
                        """
                        INSERT INTO public.user_preferences (user_id, pref_type, pref_value)
                        VALUES ($1::uuid, $2, $3)
                        ON CONFLICT DO NOTHING
                        """,
                        uid, p["preference_type"], p["preference_value"],
                    )
                    if res.endswith("1"):
                        pref_count += 1
            print(f"Preferences: {pref_count} inserted.")

            # 3. Songs lookup + Kepo Originals (local uploads where saavn_id is empty)
            cur.execute("""
                SELECT s.song_id, s.saavn_id, s.title, s.audio_url, s.cover_image_url,
                       s.duration, s.genre, s.language, s.play_count, s.uploaded_at,
                       ap.user_id AS artist_user_id, u.username AS artist_name
                FROM songs s
                JOIN artist_profiles ap ON s.artist_id = ap.artist_id
                JOIN users u ON ap.user_id = u.user_id
            """)
            all_songs = {r["song_id"]: r for r in cur.fetchall()}

            local_song_uuid_map: dict[int, str] = {}
            originals_count = 0
            async with pg.acquire() as conn:
                for sid, s in all_songs.items():
                    if s.get("saavn_id"):
                        continue
                    artist_uid = user_id_map.get(s["artist_user_id"])
                    if not artist_uid or not s.get("audio_url"):
                        continue
                    existing = await conn.fetchrow(
                        "SELECT id FROM public.originals_tracks WHERE artist_user_id = $1::uuid AND title = $2 AND audio_url = $3",
                        artist_uid, s["title"], s["audio_url"],
                    )
                    if existing:
                        local_song_uuid_map[sid] = str(existing["id"])
                        continue
                    row = await conn.fetchrow(
                        """
                        INSERT INTO public.originals_tracks
                          (artist_user_id, title, genre, language, cover_url, audio_url, duration_sec, play_count, created_at)
                        VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, COALESCE($9, now()))
                        RETURNING id
                        """,
                        artist_uid,
                        s["title"] or "Untitled",
                        s.get("genre") or "",
                        s.get("language") or "",
                        s.get("cover_image_url") or "",
                        s["audio_url"],
                        int(s.get("duration") or 0),
                        int(s.get("play_count") or 0),
                        s.get("uploaded_at"),
                    )
                    local_song_uuid_map[sid] = str(row["id"])
                    originals_count += 1
            print(f"Kepo Originals: {originals_count} inserted.")

            def resolve_song_ref(song_id: int) -> tuple[str, str, dict] | None:
                s = all_songs.get(song_id)
                if not s:
                    return None
                if s.get("saavn_id"):
                    ext_id = str(s["saavn_id"])
                    return "jiosaavn", ext_id, _song_snapshot(s, "jiosaavn", ext_id)
                local_uuid = local_song_uuid_map.get(song_id)
                if local_uuid:
                    return "local", local_uuid, _song_snapshot(s, "local", local_uuid)
                return None

            # 4. Liked Songs
            cur.execute("SELECT user_id, song_id, liked_at FROM user_liked_songs")
            likes = cur.fetchall()
            likes_count = 0
            async with pg.acquire() as conn:
                for lk in likes:
                    uid = user_id_map.get(lk["user_id"])
                    ref = resolve_song_ref(lk["song_id"])
                    if not uid or not ref:
                        continue
                    src, ext_id, snap = ref
                    res = await conn.execute(
                        """
                        INSERT INTO public.liked_tracks (user_id, source, external_id, snapshot, created_at)
                        VALUES ($1::uuid, $2, $3, $4::jsonb, COALESCE($5, now()))
                        ON CONFLICT DO NOTHING
                        """,
                        uid, src, ext_id, json.dumps(snap), lk["liked_at"],
                    )
                    if res.endswith("1"):
                        likes_count += 1
            print(f"Liked tracks: {likes_count} inserted.")

            # 5. Saved JioSaavn Playlists
            cur.execute("SELECT user_id, saavn_playlist_id, title, cover_image_url, liked_at FROM liked_playlists")
            saved_pls = cur.fetchall()
            saved_count = 0
            async with pg.acquire() as conn:
                for sp in saved_pls:
                    uid = user_id_map.get(sp["user_id"])
                    if not uid or not sp.get("saavn_playlist_id"):
                        continue
                    snap = {
                        "id": sp["saavn_playlist_id"],
                        "source": "jiosaavn",
                        "title": sp.get("title") or "Saved Playlist",
                        "cover_url": sp.get("cover_image_url") or "",
                    }
                    res = await conn.execute(
                        """
                        INSERT INTO public.saved_playlists (user_id, source, external_id, snapshot, created_at)
                        VALUES ($1::uuid, 'jiosaavn', $2, $3::jsonb, COALESCE($4, now()))
                        ON CONFLICT DO NOTHING
                        """,
                        uid, sp["saavn_playlist_id"], json.dumps(snap), sp["liked_at"],
                    )
                    if res.endswith("1"):
                        saved_count += 1
            print(f"Saved playlists: {saved_count} inserted.")

            # 6. User-Owned Playlists + Playlist Tracks
            cur.execute("SELECT playlist_id, user_id, title, COALESCE(description, '') AS description, COALESCE(cover_image_url, '') AS cover_url, is_public, created_at FROM playlists")
            pls = cur.fetchall()
            pl_map: dict[int, str] = {}
            pl_count = 0
            async with pg.acquire() as conn:
                for pl in pls:
                    uid = user_id_map.get(pl["user_id"])
                    if not uid:
                        continue
                    existing = await conn.fetchrow(
                        "SELECT id FROM public.playlists WHERE user_id = $1::uuid AND title = $2",
                        uid, pl["title"],
                    )
                    if existing:
                        pl_map[pl["playlist_id"]] = str(existing["id"])
                        continue
                    row = await conn.fetchrow(
                        """
                        INSERT INTO public.playlists (user_id, title, description, cover_url, is_public, created_at)
                        VALUES ($1::uuid, $2, $3, $4, $5, COALESCE($6, now()))
                        RETURNING id
                        """,
                        uid, pl["title"][:120], pl["description"], pl["cover_url"], bool(pl["is_public"]), pl["created_at"],
                    )
                    pl_map[pl["playlist_id"]] = str(row["id"])
                    pl_count += 1

            cur.execute("SELECT playlist_id, song_id, added_at FROM playlist_songs ORDER BY added_at ASC")
            pl_songs = cur.fetchall()
            pl_tracks_count = 0
            async with pg.acquire() as conn:
                for idx, ps in enumerate(pl_songs):
                    new_pl_id = pl_map.get(ps["playlist_id"])
                    ref = resolve_song_ref(ps["song_id"])
                    if not new_pl_id or not ref:
                        continue
                    src, ext_id, snap = ref
                    res = await conn.execute(
                        """
                        INSERT INTO public.playlist_tracks (playlist_id, source, external_id, position, snapshot, added_at)
                        VALUES ($1::uuid, $2, $3, $4, $5::jsonb, COALESCE($6, now()))
                        ON CONFLICT DO NOTHING
                        """,
                        new_pl_id, src, ext_id, idx, json.dumps(snap), ps["added_at"],
                    )
                    if res.endswith("1"):
                        pl_tracks_count += 1
            print(f"User playlists: {pl_count} created, {pl_tracks_count} tracks added.")

            # 7. Recent Streams (last 5000)
            cur.execute("SELECT user_id, song_id, listen_duration, streamed_at FROM streams ORDER BY streamed_at DESC LIMIT 5000")
            streams = cur.fetchall()
            stream_count = 0
            async with pg.acquire() as conn:
                existing_streams = await conn.fetchval("SELECT COUNT(*) FROM public.streams")
                if existing_streams == 0:
                    for st in streams:
                        uid = user_id_map.get(st["user_id"])
                        ref = resolve_song_ref(st["song_id"])
                        if not uid or not ref:
                            continue
                        src, ext_id, snap = ref
                        await conn.execute(
                            """
                            INSERT INTO public.streams
                              (user_id, source, external_id, title, artist_names, language, cover_url, listen_seconds, duration_seconds, snapshot, streamed_at)
                            VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, COALESCE($11, now()))
                            """,
                            uid, src, ext_id, snap["title"], snap["artist_name"], snap["language"],
                            snap["cover_url"], int(st.get("listen_duration") or 0), snap["duration_sec"],
                            json.dumps(snap), st["streamed_at"],
                        )
                        stream_count += 1
            print(f"Streams: {stream_count} inserted.")

        print("MIGRATION_COMPLETE")
    finally:
        my.close()
        await pg.close()


if __name__ == "__main__":
    asyncio.run(main())
