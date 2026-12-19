import asyncio
import json
from fastapi import APIRouter, Depends, HTTPException, Query
from app.core.cache import catalog_cache
from app.core.db import get_pool
from app.core.security import get_optional_user
from app.schemas.media import AlbumDetail, ArtistDetail, HomeFeed, PlaylistDetail, Track
from app.services.jiosaavn import _score_named_item, _score_track, saavn_client

router = APIRouter(prefix="/catalog", tags=["catalog"])


async def _load_user_tastes(
    user_id: str | None,
) -> tuple[list[str], list[str], list[str], list[dict[str, str]], str]:
    if not user_id:
        return [], [], [], [], "high"
    pool = get_pool()
    if not pool:
        return [], [], [], [], "high"
    async with pool.acquire() as conn:
        prefs = await conn.fetch(
            "SELECT pref_type, pref_value FROM user_preferences WHERE user_id = $1::uuid",
            user_id,
        )
        u = await conn.fetchrow("SELECT streaming_quality FROM users WHERE id = $1::uuid", user_id)
        recent_streams = await conn.fetch(
            """
            SELECT external_id, title, artist_names, language
            FROM streams
            WHERE user_id = $1::uuid AND source = 'jiosaavn'
            ORDER BY streamed_at DESC
            LIMIT 12
            """,
            user_id,
        )
        followed = await conn.fetch(
            "SELECT snapshot->>'name' AS name FROM followed_artists WHERE user_id = $1::uuid ORDER BY created_at DESC LIMIT 4",
            user_id,
        )

    genres = [r["pref_value"] for r in prefs if r["pref_type"] == "genre"]
    languages = [r["pref_value"] for r in prefs if r["pref_type"] == "language"]
    artists = [r["pref_value"] for r in prefs if r["pref_type"] == "artist"]

    # Enrich with live followed artists and recent streams
    for f in followed:
        name = (f["name"] or "").strip()
        if name and name not in artists:
            artists.insert(0, name)

    seed_tracks: list[dict[str, str]] = []
    for st in recent_streams:
        lang = (st["language"] or "").strip()
        if lang and lang.lower() not in [l.lower() for l in languages]:
            languages.append(lang)
        primary_artist = (st["artist_names"] or "").split(",")[0].strip()
        if primary_artist and primary_artist not in artists:
            artists.append(primary_artist)
        if len(seed_tracks) < 2 and st["external_id"]:
            seed_tracks.append({"id": st["external_id"], "title": st["title"] or "", "artist": primary_artist})

    quality = u["streaming_quality"] if u else "high"
    return genres, artists, languages, seed_tracks, quality


async def _load_originals(limit: int = 12) -> list[Track]:
    pool = get_pool()
    if not pool:
        return []
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """
            SELECT o.id, o.title, o.album_name, o.cover_url, o.audio_url, o.duration_sec,
                   o.language, o.explicit, o.play_count, u.id AS artist_id, u.username AS artist_name,
                   u.avatar_url AS artist_image
            FROM originals_tracks o
            JOIN users u ON u.id = o.artist_user_id
            WHERE o.is_published = TRUE
            ORDER BY o.created_at DESC
            LIMIT $1
            """,
            limit,
        )
    return [
        Track(
            id=str(r["id"]),
            source="local",
            title=r["title"],
            artist_name=r["artist_name"],
            artists=[{"id": str(r["artist_id"]), "name": r["artist_name"], "image": r["artist_image"], "source": "local"}],
            album_name=r["album_name"],
            cover_url=r["cover_url"],
            audio_url=r["audio_url"],
            duration_sec=r["duration_sec"],
            language=r["language"],
            explicit=bool(r["explicit"]),
            play_count=int(r["play_count"] or 0),
        )
        for r in rows
    ]


@router.get("/home", response_model=HomeFeed)
async def get_home(
    mood: str | None = Query(default=None, max_length=40),
    current_user: dict | None = Depends(get_optional_user),
):
    uid = current_user["sub"] if current_user else None
    mood_key = (mood or "").strip().lower()
    cache_key = f"home_v3:{uid or 'guest'}:{mood_key or 'all'}"

    # 1. Fast in-memory check (SWR)
    mem_entry = catalog_cache.get_entry(cache_key)
    if mem_entry is not None:
        feed, is_fresh = mem_entry
        if not is_fresh:
            asyncio.create_task(_refresh_home_cache(uid, cache_key, mood_key or None))
        return feed

    # 2. Persistent Supabase cache check (survives deploys/restarts)
    pool = get_pool()
    if pool:
        async with pool.acquire() as conn:
            row = await conn.fetchrow(
                "SELECT payload, expires_at > now() AS is_fresh FROM catalog_cache WHERE cache_key = $1",
                cache_key,
            )
        if row:
            data = row["payload"] if isinstance(row["payload"], dict) else json.loads(row["payload"])
            feed = HomeFeed(**data)
            catalog_cache.set(cache_key, feed, ttl_seconds=1800 if row["is_fresh"] else 1)
            if not row["is_fresh"]:
                asyncio.create_task(_refresh_home_cache(uid, cache_key, mood_key or None))
            return feed

    # 3. Cold build (parallel httpx + Kepo Originals)
    return await _refresh_home_cache(uid, cache_key, mood_key or None)


async def _refresh_home_cache(uid: str | None, cache_key: str, mood: str | None = None) -> HomeFeed:
    genres, artists, languages, seed_tracks, quality = await _load_user_tastes(uid)
    feed, originals = await asyncio.gather(
        saavn_client.build_home_feed(genres, artists, languages, seed_tracks, quality, mood=mood),
        _load_originals(12),
    )
    feed.originals = originals
    catalog_cache.set(cache_key, feed, ttl_seconds=1800, stale_seconds=7200)

    pool = get_pool()
    if pool:
        try:
            async with pool.acquire() as conn:
                await conn.execute(
                    """
                    INSERT INTO catalog_cache (cache_key, payload, expires_at, updated_at)
                    VALUES ($1, $2::jsonb, now() + interval '1 hour', now())
                    ON CONFLICT (cache_key) DO UPDATE
                    SET payload = EXCLUDED.payload, expires_at = EXCLUDED.expires_at, updated_at = now()
                    """,
                    cache_key,
                    feed.model_dump_json(),
                )
        except Exception as exc:
            print(f"[Cache] Failed persisting home cache: {exc}")
    return feed


@router.get("/search")
async def search(
    q: str = Query(..., min_length=1, max_length=120),
    type: str = Query(default="all", pattern=r"^(all|tracks|artists|albums|playlists)$"),
    limit: int = Query(default=20, ge=1, le=50),
    current_user: dict | None = Depends(get_optional_user),
):
    uid = current_user["sub"] if current_user else None
    preferred_langs: list[str] = []
    if uid:
        genres, artists, languages, _, _ = await _load_user_tastes(uid)
        from app.services.jiosaavn import infer_languages
        preferred_langs = infer_languages(languages, genres, artists)

    if type == "tracks":
        return {"tracks": await saavn_client.search_tracks(q, limit, preferred_langs=preferred_langs)}
    if type == "artists":
        return {"artists": await saavn_client.search_artists(q, limit)}
    if type == "albums":
        return {"albums": await saavn_client.search_albums(q, limit)}
    if type == "playlists":
        return {"playlists": await saavn_client.search_playlists(q, limit)}

    tracks, artists_res, albums, playlists = await asyncio.gather(
        saavn_client.search_tracks(q, min(limit, 20), preferred_langs=preferred_langs),
        saavn_client.search_artists(q, 8),
        saavn_client.search_albums(q, 8),
        saavn_client.search_playlists(q, 8),
    )

    # Pick the best Spotify-style "Top Result" across artists, tracks, and albums
    top_result = None
    best_score = -1.0
    if artists_res:
        a_score = _score_named_item(artists_res[0].name, q, 20.0 if artists_res[0].is_verified else 5.0)
        if a_score > best_score:
            best_score = a_score
            top_result = {"kind": "artist", "item": artists_res[0]}
    if tracks:
        t_score = _score_track(tracks[0], q, preferred_langs=preferred_langs)
        if t_score > best_score:
            best_score = t_score
            top_result = {"kind": "track", "item": tracks[0]}
    if albums:
        al_score = _score_named_item(albums[0].title, q)
        if al_score > best_score:
            top_result = {"kind": "album", "item": albums[0]}

    return {
        "top_result": top_result,
        "tracks": tracks,
        "artists": artists_res,
        "albums": albums,
        "playlists": playlists,
    }


@router.get("/artists/{artist_id}", response_model=ArtistDetail)
async def get_artist(artist_id: str):
    detail = await saavn_client.get_artist(artist_id)
    if not detail:
        raise HTTPException(status_code=404, detail="Artist not found")
    return detail


@router.get("/albums/{album_id}", response_model=AlbumDetail)
async def get_album(album_id: str):
    detail = await saavn_client.get_album(album_id)
    if not detail:
        raise HTTPException(status_code=404, detail="Album not found")
    return detail


@router.get("/playlists/{playlist_id}", response_model=PlaylistDetail)
async def get_playlist(playlist_id: str):
    # Returns 200 with tracks=[] even if empty — UI decides how to present it.
    detail = await saavn_client.get_playlist(playlist_id)
    if not detail:
        raise HTTPException(status_code=404, detail="Playlist not found")
    return detail


@router.get("/tracks/{track_id}/suggestions")
async def get_track_suggestions(track_id: str, limit: int = Query(default=15, ge=1, le=30)):
    tracks = await saavn_client.get_song_suggestions(track_id, limit=limit)
    return {"tracks": tracks}


@router.get("/tracks/{track_id}/lyrics")
async def get_track_lyrics(track_id: str):
    return await saavn_client.get_lyrics(track_id)
