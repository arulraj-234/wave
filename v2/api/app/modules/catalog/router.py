import asyncio
import json
import re
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from app.core.cache import catalog_cache
from app.core.db import get_pool
from app.core.security import get_optional_user
from app.schemas.media import AlbumDetail, ArtistDetail, HomeFeed, PlaylistDetail, Track
from app.services.deezer import deezer_client, is_deezer_id
from app.services.jiosaavn import _score_named_item, _score_track, infer_languages, saavn_client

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
    effective_langs = infer_languages(languages, genres, artists)
    use_deezer_global = not mood and (not effective_langs or effective_langs[0] == "english")

    if use_deezer_global:
        feed, originals, dz_chart = await asyncio.gather(
            saavn_client.build_home_feed(genres, artists, languages, seed_tracks, quality, mood=mood),
            _load_originals(12),
            deezer_client.get_global_chart(),
        )
        # Blend clean global Deezer charts when user is English/global
        if dz_chart.get("artists"):
            seen_a = {a.name.lower() for a in feed.featured_artists}
            merged_a = list(feed.featured_artists)
            for a in dz_chart["artists"]:
                if a.name.lower() not in seen_a:
                    seen_a.add(a.name.lower())
                    merged_a.append(a)
            feed.featured_artists = merged_a[:12]
        if dz_chart.get("albums"):
            feed.new_releases = dz_chart["albums"][:10]
        if dz_chart.get("playlists") and not genres:
            feed.featured_playlists = dz_chart["playlists"][:12]
        if dz_chart.get("tracks") and not genres:
            feed.trending_tracks = dz_chart["tracks"][:20]
    else:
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
        js_tracks, dz_tracks = await asyncio.gather(
            saavn_client.search_tracks(q, limit, preferred_langs=preferred_langs),
            deezer_client.search_tracks(q, min(limit, 15)),
        )
        seen = {re.sub(r"[^a-z0-9]", "", t.title.lower()) for t in js_tracks}
        merged = list(js_tracks) + [t for t in dz_tracks if re.sub(r"[^a-z0-9]", "", t.title.lower()) not in seen]
        return {"tracks": merged[:limit]}
    if type == "artists":
        js_a, dz_a = await asyncio.gather(saavn_client.search_artists(q, limit), deezer_client.search_artists(q, limit))
        seen = {a.name.lower() for a in dz_a}
        return {"artists": (dz_a + [a for a in js_a if a.name.lower() not in seen])[:limit]}
    if type == "albums":
        js_al, dz_al = await asyncio.gather(saavn_client.search_albums(q, limit), deezer_client.search_albums(q, limit))
        seen = {al.title.lower() for al in dz_al}
        return {"albums": (dz_al + [al for al in js_al if al.title.lower() not in seen])[:limit]}
    if type == "playlists":
        js_pl, dz_pl = await asyncio.gather(saavn_client.search_playlists(q, limit), deezer_client.search_playlists(q, limit))
        seen = {pl.title.lower() for pl in js_pl}
        return {"playlists": (js_pl + [pl for pl in dz_pl if pl.title.lower() not in seen])[:limit]}

    tracks, dz_tracks, js_artists, dz_artists, js_albums, dz_albums, playlists = await asyncio.gather(
        saavn_client.search_tracks(q, min(limit, 20), preferred_langs=preferred_langs),
        deezer_client.search_tracks(q, 10),
        saavn_client.search_artists(q, 6),
        deezer_client.search_artists(q, 6),
        saavn_client.search_albums(q, 6),
        deezer_client.search_albums(q, 6),
        saavn_client.search_playlists(q, 8),
    )

    seen_t = {re.sub(r"[^a-z0-9]", "", t.title.lower()) for t in tracks}
    merged_tracks = list(tracks) + [t for t in dz_tracks if re.sub(r"[^a-z0-9]", "", t.title.lower()) not in seen_t]

    seen_a = {a.name.lower() for a in dz_artists}
    artists_res = (dz_artists + [a for a in js_artists if a.name.lower() not in seen_a])[:10]

    seen_al = {al.title.lower() for al in dz_albums}
    albums = (dz_albums + [al for al in js_albums if al.title.lower() not in seen_al])[:10]

    # Pick the best Spotify-style "Top Result" across artists, tracks, and albums
    top_result = None
    best_score = -1.0
    if artists_res:
        a_score = _score_named_item(artists_res[0].name, q, 20.0 if artists_res[0].is_verified else 5.0)
        if a_score > best_score:
            best_score = a_score
            top_result = {"kind": "artist", "item": artists_res[0]}
    if merged_tracks:
        t_score = _score_track(merged_tracks[0], q, preferred_langs=preferred_langs)
        if t_score > best_score:
            best_score = t_score
            top_result = {"kind": "track", "item": merged_tracks[0]}
    if albums:
        al_score = _score_named_item(albums[0].title, q)
        if al_score > best_score:
            top_result = {"kind": "album", "item": albums[0]}

    return {
        "top_result": top_result,
        "tracks": merged_tracks[:20],
        "artists": artists_res,
        "albums": albums,
        "playlists": playlists,
    }


@router.get("/artists/{artist_id}", response_model=ArtistDetail)
async def get_artist(artist_id: str):
    detail = await (deezer_client.get_artist(artist_id) if is_deezer_id(artist_id) else saavn_client.get_artist(artist_id))
    if not detail:
        raise HTTPException(status_code=404, detail="Artist not found")
    return detail


@router.get("/albums/{album_id}", response_model=AlbumDetail)
async def get_album(album_id: str):
    detail = await (deezer_client.get_album(album_id) if is_deezer_id(album_id) else saavn_client.get_album(album_id))
    if not detail:
        raise HTTPException(status_code=404, detail="Album not found")
    return detail


@router.get("/playlists/{playlist_id}", response_model=PlaylistDetail)
async def get_playlist(playlist_id: str):
    # Returns 200 with tracks=[] even if empty — UI decides how to present it.
    detail = await (deezer_client.get_playlist(playlist_id) if is_deezer_id(playlist_id) else saavn_client.get_playlist(playlist_id))
    if not detail:
        raise HTTPException(status_code=404, detail="Playlist not found")
    return detail


class ResolveTrackBody(BaseModel):
    id: str
    title: str
    artist_name: str = ""
    duration_sec: int = 0


@router.post("/resolve")
async def resolve_playable_audio(body: ResolveTrackBody):
    """Lazily resolve a Deezer metadata track to a playable JioSaavn 320kbps stream and cache globally."""
    cache_key = f"resolve:{body.id}"
    cached = catalog_cache.get(cache_key)
    if cached is not None:
        return cached

    pool = get_pool()
    if pool:
        async with pool.acquire() as conn:
            row = await conn.fetchrow(
                "SELECT payload FROM catalog_cache WHERE cache_key = $1 AND expires_at > now()",
                cache_key,
            )
        if row:
            data = row["payload"] if isinstance(row["payload"], dict) else json.loads(row["payload"])
            catalog_cache.set(cache_key, data, ttl_seconds=86400)
            return data

    primary_artist = body.artist_name.split(",")[0].strip()
    query = f"{body.title} {primary_artist}".strip()
    candidates = await saavn_client.search_tracks(query, limit=8)
    playable = [c for c in candidates if c.audio_url]
    if not playable:
        raise HTTPException(status_code=404, detail="No playable stream found for this track")

    def _match_score(c: Track) -> float:
        s = _score_track(c, query)
        if body.duration_sec > 0 and c.duration_sec > 0:
            diff = abs(c.duration_sec - body.duration_sec)
            if diff <= 5:
                s += 30
            elif diff > 25:
                s -= 25
        return s

    best = max(playable, key=_match_score)
    result = {
        "audio_url": best.audio_url,
        "resolved_id": best.id,
        "cover_url": best.cover_url,
        "duration_sec": best.duration_sec,
    }
    catalog_cache.set(cache_key, result, ttl_seconds=86400)
    if pool:
        try:
            async with pool.acquire() as conn:
                await conn.execute(
                    """
                    INSERT INTO catalog_cache (cache_key, payload, expires_at, updated_at)
                    VALUES ($1, $2::jsonb, now() + interval '24 hours', now())
                    ON CONFLICT (cache_key) DO UPDATE
                    SET payload = EXCLUDED.payload, expires_at = EXCLUDED.expires_at, updated_at = now()
                    """,
                    cache_key,
                    json.dumps(result),
                )
        except Exception:
            pass
    return result


@router.get("/tracks/{track_id}/suggestions")
async def get_track_suggestions(track_id: str, limit: int = Query(default=15, ge=1, le=30)):
    tracks = await saavn_client.get_song_suggestions(track_id, limit=limit)
    return {"tracks": tracks}


@router.get("/tracks/{track_id}/lyrics")
async def get_track_lyrics(track_id: str):
    return await saavn_client.get_lyrics(track_id)
