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
from app.services.jiosaavn import (
    _is_noisy_album,
    _is_noisy_track,
    _score_named_item,
    _score_track,
    infer_languages,
    saavn_client,
)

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


INDIC_LANGS = {"hindi", "punjabi", "tamil", "telugu", "malayalam", "kannada", "bengali", "marathi", "gujarati", "bhojpuri"}

GENRE_SEARCH_MAP: dict[str, tuple[str, str]] = {
    # Curated JioSaavn playlists on bom1 (Mumbai, India) — full English, K-Pop, and Indian 320kbps catalogs
    "k-pop": ("jiosaavn", "Best Of K-Pop"),
    "kpop": ("jiosaavn", "Best Of K-Pop"),
    "j-pop": ("jiosaavn", "Best Of J-Pop"),
    "jpop": ("jiosaavn", "Best Of J-Pop"),
    "pop": ("jiosaavn", "Best Of Pop - English"),
    "r&b": ("jiosaavn", "Best Of R&B"),
    "rnb": ("jiosaavn", "Best Of R&B"),
    "hip-hop": ("jiosaavn", "Best Of Hip Hop"),
    "hip hop": ("jiosaavn", "Best Of Hip Hop"),
    "rap": ("jiosaavn", "Hip Hop Hits"),
    "rock": ("jiosaavn", "Best Of Rock"),
    "metal": ("jiosaavn", "Heavy Metal"),
    "edm": ("jiosaavn", "Best Of EDM"),
    "phonk": ("jiosaavn", "Phonk"),
    "indie": ("jiosaavn", "Best Of Indie - Hindi"),
    "lo-fi": ("jiosaavn", "Chill Maaro: Lo-Fi Mix"),
    "lofi": ("jiosaavn", "Chill Maaro: Lo-Fi Mix"),
    "blues": ("jiosaavn", "Best Of Blues"),
    "jazz": ("jiosaavn", "Best Of Jazz"),
    "bollywood": ("jiosaavn", "Bollywood Top Hits"),
    "punjabi": ("jiosaavn", "Best Of Punjabi"),
    "hindi": ("jiosaavn", "Hindi 2000s"),
    "tamil": ("jiosaavn", "Tamil Hits"),
    "telugu": ("jiosaavn", "Telugu Hits"),
}

MOOD_PLAYLIST_MAP: dict[str, str] = {
    "chill": "Best Of Pop - Hindi",
    "workout": "Bollywood Workout Hits",
    "late night": "Late Night Drive",
    "focus": "Hindustani Instrumentals",
    "party": "Girls Night Out",
    "romance": "90s Romance - Hindi",
    "romantic": "Best Of Romance Hindi",
    "sad": "Heartbreak Hindi",
    "happy": "Feel Good Bollywood",
    "drive": "Road Trip Hindi",
}


@router.get("/home", response_model=HomeFeed)
async def get_home(
    mood: str | None = Query(default=None, max_length=40),
    current_user: dict | None = Depends(get_optional_user),
):
    uid = current_user["sub"] if current_user else None
    mood_key = (mood or "").strip().lower()
    cache_key = f"home_v6:{uid or 'guest'}:{mood_key or 'all'}"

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
            healthy = len(feed.trending_tracks) >= 6 and len(feed.featured_playlists) >= 4
            if healthy:
                catalog_cache.set(cache_key, feed, ttl_seconds=1800 if row["is_fresh"] else 1)
                if not row["is_fresh"]:
                    asyncio.create_task(_refresh_home_cache(uid, cache_key, mood_key or None))
                return feed

    # 3. Cold build (parallel Deezer + JioSaavn + Kepo Originals)
    return await _refresh_home_cache(uid, cache_key, mood_key or None)


def _dedup_by_key(items: list, key_fn):
    seen = set()
    out = []
    for item in items:
        k = key_fn(item)
        if not k or k in seen:
            continue
        seen.add(k)
        out.append(item)
    return out


async def _filter_playable_playlists(playlists: list, quality: str = "high", max_check: int = 10):
    """Verify JioSaavn playlists actually return playable studio tracks (region/licensing blocks yield empty songs[])."""
    if not playlists:
        return [], []
    candidates = playlists[:max_check]
    details = await asyncio.gather(
        *(saavn_client.get_playlist(p.id, quality=quality) for p in candidates),
        return_exceptions=True,
    )
    playable_playlists = []
    playable_tracks: list[Track] = []
    for pl, det in zip(candidates, details):
        if isinstance(det, Exception) or not det or not det.tracks:
            continue
        clean = [t for t in det.tracks if t.audio_url]
        if len(clean) >= 4:
            playable_playlists.append(pl)
            playable_tracks.extend(clean)
    return playable_playlists, playable_tracks


async def _build_artist_mix(name: str, quality: str):
    """Return (ArtistSummary|None, playable 320kbps tracks, authentic albums) strictly from JioSaavn."""
    js_matches, dz_matches = await asyncio.gather(
        saavn_client.search_artists(name, limit=1),
        deezer_client.search_artists(name, limit=1),
    )
    artist = js_matches[0] if js_matches else None
    if artist and not artist.image and dz_matches and dz_matches[0].image:
        artist = artist.model_copy(update={"image": dz_matches[0].image})

    name_l = name.strip().lower()
    tracks: list[Track] = []
    albums = []
    if js_matches:
        detail = await saavn_client.get_artist(js_matches[0].id, quality=quality)
        if detail:
            tracks = _dedup_by_key(
                [t for t in detail.top_tracks if t.audio_url and not _is_noisy_track(t, name)],
                lambda t: re.sub(r"[^a-z0-9]", "", t.title.lower()),
            )[:12]
            albums = _dedup_by_key(
                [al for al in detail.top_albums if not _is_noisy_album(al, name)],
                lambda al: al.title.strip().lower(),
            )[:4]

    if not tracks:
        candidates = await saavn_client.search_tracks(name, limit=20, quality=quality)
        clean = [
            t for t in candidates
            if t.audio_url
            and not _is_noisy_track(t, name)
            and name_l in (t.artist_name or "").lower()
            and (t.play_count or 0) >= 25000
        ]
        clean.sort(key=lambda t: t.play_count or 0, reverse=True)
        tracks = clean[:12]

    if not albums and tracks:
        # Only accept fallback albums actually credited to this artist (never AI/tribute spam)
        js_albs = await saavn_client.search_albums(name, limit=8)
        albums = [
            al for al in js_albs
            if not _is_noisy_album(al, name)
            and name_l in (al.artist_name or "").lower()
        ][:4]

    # Drop artist card from Home if they have zero authentic playable tracks
    if not tracks:
        return None, [], []
    return artist, tracks, albums


async def _build_genre_mix(genre: str, quality: str):
    """Build genre mix from verified curated playlists so we never match literal title words ('Pop Goes The Weasel')."""
    g_key = genre.strip().lower()
    _source, query = GENRE_SEARCH_MAP.get(g_key, ("jiosaavn", f"Best Of {genre}"))
    allow_lofi = "lofi" in g_key or "lo-fi" in g_key
    pls = await saavn_client.search_playlists(query, limit=8)
    valid_pls, raw_tracks = await _filter_playable_playlists(pls, quality=quality, max_check=5)
    clean_tracks = [
        t for t in raw_tracks
        if t.audio_url and (allow_lofi or not _is_noisy_track(t, query))
    ]
    clean_tracks = _dedup_by_key(clean_tracks, lambda t: re.sub(r"[^a-z0-9]", "", t.title.lower()))
    clean_tracks.sort(key=lambda t: t.play_count or 0, reverse=True)
    return clean_tracks[:12], valid_pls[:4]


async def _refresh_home_cache(uid: str | None, cache_key: str, mood: str | None = None) -> HomeFeed:
    from app.schemas.media import HomeMix

    genres, artists, languages, seed_tracks, quality = await _load_user_tastes(uid)
    effective_langs = infer_languages(languages, genres, artists)
    indic_langs = [l for l in effective_langs if l in INDIC_LANGS]
    allow_mood_noise = bool(mood and mood.strip().lower() in ("focus", "lo-fi", "lofi"))

    if mood:
        mood_q = MOOD_PLAYLIST_MAP.get(mood.strip().lower(), f"{mood} Hindi")
        pls, originals = await asyncio.gather(
            saavn_client.search_playlists(mood_q, limit=10),
            _load_originals(12),
        )
        valid_pls, pl_tracks = await _filter_playable_playlists(pls, quality=quality, max_check=8)
        clean_tr = [
            t for t in pl_tracks
            if t.audio_url and (allow_mood_noise or not _is_noisy_track(t, mood_q))
        ]
        if len(clean_tr) < 8:
            extra = await saavn_client.search_tracks(f"{indic_langs[0] if indic_langs else 'hindi'} {mood}", limit=16, quality=quality)
            clean_tr.extend([t for t in extra if t.audio_url and (allow_mood_noise or not _is_noisy_track(t, mood))])
        clean_tr = _dedup_by_key(clean_tr, lambda t: re.sub(r"[^a-z0-9]", "", t.title.lower()))
        clean_tr.sort(key=lambda t: t.play_count or 0, reverse=True)

        mixes = [HomeMix(key=f"mood_{mood}", title=f"{mood.title()} Mix", type="mood", tracks=clean_tr[:12])] if clean_tr else []
        feed = HomeFeed(
            featured_artists=[],
            featured_playlists=valid_pls[:12],
            trending_tracks=clean_tr[:20],
            new_releases=[],
            mixes=mixes,
            originals=originals,
        )
    else:
        default_artists = ["The Weeknd", "Arijit Singh", "Taylor Swift", "Billie Eilish"]
        target_artists = []
        for a in (artists + default_artists):
            if a and a.lower() not in [x.lower() for x in target_artists]:
                target_artists.append(a)
            if len(target_artists) >= 5:
                break

        default_genres = ["Bollywood", "Indie", "Pop"]
        target_genres = []
        for g in (genres[:3] + default_genres):
            if g and g.lower() not in [x.lower() for x in target_genres]:
                target_genres.append(g)
            if len(target_genres) >= 4:
                break

        artist_coros = [_build_artist_mix(name, quality) for name in target_artists]
        genre_coros = [_build_genre_mix(g, quality) for g in target_genres]
        radio_coro = (
            saavn_client.get_song_suggestions(seed_tracks[0]["id"], limit=12, quality=quality)
            if seed_tracks else None
        )

        trend_lang = indic_langs[0] if indic_langs else "hindi"
        js_trending_coro = saavn_client.search_tracks(f"{trend_lang} top hits", limit=20, quality=quality, preferred_langs=indic_langs or None)
        js_pl_coro = saavn_client.search_playlists(f"{trend_lang} top hits", limit=12)
        js_alb_coro = saavn_client.search_albums(f"{trend_lang} movie albums", limit=12)

        gathered = await asyncio.gather(
            _load_originals(12),
            js_trending_coro,
            js_pl_coro,
            js_alb_coro,
            *artist_coros,
            *genre_coros,
            *([radio_coro] if radio_coro else []),
            return_exceptions=True,
        )

        idx = 0
        originals = gathered[idx] if isinstance(gathered[idx], list) else []
        idx += 1
        base_trending = gathered[idx] if isinstance(gathered[idx], list) else []
        idx += 1
        raw_base_playlists = gathered[idx] if isinstance(gathered[idx], list) else []
        idx += 1
        base_albums = gathered[idx] if isinstance(gathered[idx], list) else []
        idx += 1

        # Verify base playlists actually have playable songs on JioSaavn
        verified_base_pls, verified_base_pl_tracks = await _filter_playable_playlists(
            raw_base_playlists, quality=quality, max_check=8
        )

        featured_artists = []
        artist_tracks_pool = []
        artist_albums_pool = []
        mixes: list[HomeMix] = []

        for name in target_artists:
            res = gathered[idx]
            idx += 1
            if isinstance(res, tuple):
                a_obj, a_tracks, a_albums = res
                if a_obj and getattr(a_obj, "id", ""):
                    featured_artists.append(a_obj)
                if a_tracks:
                    artist_tracks_pool.extend(a_tracks[:5])
                    if artists and len([m for m in mixes if m.type == "artist"]) < 2:
                        mixes.append(HomeMix(key=f"artist_{re.sub(r'[^a-z0-9]', '', name.lower())}", title=f"This Is {name}", type="artist", tracks=a_tracks[:12]))
                if a_albums:
                    artist_albums_pool.extend(a_albums[:3])

        genre_playlists = []
        for g in target_genres:
            res = gathered[idx]
            idx += 1
            if isinstance(res, tuple):
                g_tracks, g_pls = res
                if g_pls:
                    genre_playlists.extend(g_pls[:4])
                if g_tracks and len(mixes) < 5:
                    mixes.append(HomeMix(key=f"genre_{re.sub(r'[^a-z0-9]', '', g.lower())}", title=f"{g} Mix", type="genre", tracks=g_tracks[:12]))

        if radio_coro:
            radio_tracks = gathered[idx] if isinstance(gathered[idx], list) else []
            idx += 1
            playable_radio = [t for t in radio_tracks if t.audio_url and not _is_noisy_track(t)]
            if playable_radio:
                seed_label = seed_tracks[0].get("artist") or seed_tracks[0].get("title") or "Your Recent Play"
                mixes.insert(0, HomeMix(key=f"radio_{seed_tracks[0]['id']}", title=f"Because you listened to {seed_label}", type="artist", tracks=playable_radio[:12]))

        # Guarantee 100% playable 320kbps studio tracks on every single shelf!
        merged_artists = _dedup_by_key(
            featured_artists,
            lambda a: a.name.strip().lower(),
        )[:12]

        merged_playlists = _dedup_by_key(
            genre_playlists + verified_base_pls,
            lambda p: p.title.strip().lower(),
        )[:12]

        clean_pl_tracks = [t for t in verified_base_pl_tracks if t.audio_url and not _is_noisy_track(t)]
        clean_pl_tracks.sort(key=lambda t: t.play_count or 0, reverse=True)
        merged_tracks = _dedup_by_key(
            [t for t in (artist_tracks_pool[:10] + clean_pl_tracks[:15] + base_trending) if t.audio_url and not _is_noisy_track(t)],
            lambda t: re.sub(r"[^a-z0-9]", "", t.title.lower()),
        )[:20]

        merged_albums = _dedup_by_key(
            [al for al in (artist_albums_pool + base_albums) if not _is_noisy_album(al)],
            lambda al: al.title.strip().lower(),
        )
        merged_albums.sort(key=lambda al: int(al.year) if str(al.year).isdigit() else 0, reverse=True)
        merged_albums = merged_albums[:12]

        feed = HomeFeed(
            featured_artists=merged_artists,
            featured_playlists=merged_playlists,
            trending_tracks=merged_tracks,
            new_releases=merged_albums,
            mixes=mixes[:4],
            originals=originals,
        )

    # NEVER poison persistent cache with empty/broken feeds!
    is_healthy = (
        len(feed.trending_tracks) >= 6
        and len(feed.featured_playlists) >= 3
        and (bool(mood) or len(feed.featured_artists) >= 2)
    )
    catalog_cache.set(
        cache_key,
        feed,
        ttl_seconds=1800 if is_healthy else 30,
        stale_seconds=7200 if is_healthy else 60,
    )

    pool = get_pool()
    if pool and is_healthy:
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
        # Return strictly playable, filtered 320kbps tracks so every result plays cleanly!
        js_tracks = await saavn_client.search_tracks(q, limit, preferred_langs=preferred_langs)
        return {"tracks": js_tracks[:limit]}
    if type == "artists":
        js_a, dz_a = await asyncio.gather(saavn_client.search_artists(q, limit), deezer_client.search_artists(q, limit))
        seen = {a.name.lower() for a in js_a}
        return {"artists": (js_a + [a for a in dz_a if a.name.lower() not in seen])[:limit]}
    if type == "albums":
        js_al = await saavn_client.search_albums(q, limit)
        return {"albums": js_al[:limit]}
    if type == "playlists":
        js_pl = await saavn_client.search_playlists(q, limit)
        return {"playlists": js_pl[:limit]}

    tracks, js_artists, dz_artists, js_albums, playlists = await asyncio.gather(
        saavn_client.search_tracks(q, min(limit, 20), preferred_langs=preferred_langs),
        saavn_client.search_artists(q, 8),
        deezer_client.search_artists(q, 4),
        saavn_client.search_albums(q, 8),
        saavn_client.search_playlists(q, 8),
    )

    merged_tracks = tracks

    seen_a = {a.name.lower() for a in js_artists}
    artists_res = (js_artists + [a for a in dz_artists if a.name.lower() not in seen_a])[:10]

    albums = js_albums[:10]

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


def _base_clean_title(title: str) -> str:
    stripped = re.sub(r"\(.*?\)|\[.*?\]", " ", title or "")
    stripped = re.sub(r"\s+-\s+.*$", " ", stripped)
    return re.sub(r"[^a-z0-9]", "", stripped.lower())


def _artist_matches(requested_artist: str, candidate: Track) -> bool:
    req = re.sub(r"[^a-z0-9\s]", " ", (requested_artist or "").lower()).strip()
    if not req:
        return True
    req_compact = req.replace(" ", "")
    req_tokens = [tok for tok in req.split() if len(tok) >= 2 and tok not in ("the", "and", "feat", "ft")]
    cand_names = [candidate.artist_name or ""] + [a.name for a in (candidate.artists or [])]
    for cname in cand_names:
        c = re.sub(r"[^a-z0-9\s]", " ", cname.lower()).strip()
        if not c:
            continue
        if req_compact in c.replace(" ", "") or c.replace(" ", "") in req_compact:
            return True
        if req_tokens and all(tok in c for tok in req_tokens):
            return True
    return False


_REJECT_RESOLVE_TERMS = (
    "karaoke", "instrumental", "zzang", "tribute", "8-bit", "16-bit",
    "emulation", "arcade", "nightcore", "slowed", "reverb", "sped up",
    "ambient version", "piano version", "guitar cover", "cover version",
    "originally performed", "originally perfomed", "made famous by",
    "backing track", "sing along", "accompaniment", "minus one",
    "lullaby", "music box", "techno", "hardstyle", "slap house",
    "ringtone", "lofi flip", "mashup", "parody", "soundalike", "acoustic cover",
)


@router.post("/resolve")
async def resolve_playable_audio(body: ResolveTrackBody):
    """Strictly resolve a Deezer metadata track to an authentic JioSaavn studio track — never karaoke/beats/wrong song."""
    cache_key = f"resolve_v3:{body.id}"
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
    candidates = await saavn_client.search_tracks(query, limit=12)

    req_title_lower = (body.title or "").lower()
    req_base = _base_clean_title(body.title)

    authentic: list[Track] = []
    for c in candidates:
        if not c.audio_url:
            continue
        blob = f"{c.title} {c.artist_name} {c.album_name}".lower()
        # Hard-reject karaoke / instrumental / cover / remix spam unless user explicitly asked for it
        if any(term in blob and term not in req_title_lower for term in _REJECT_RESOLVE_TERMS):
            continue
        # Hard-require matching base title
        cand_base = _base_clean_title(c.title)
        if req_base and cand_base:
            if req_base != cand_base and req_base not in cand_base and cand_base not in req_base:
                continue
        # Hard-require real artist credit match (never "By The Weeknd" in title of a karaoke album)
        if primary_artist and not _artist_matches(primary_artist, c):
            continue
        # Hard-require reasonable duration match when both durations are known
        if body.duration_sec > 0 and c.duration_sec > 0 and abs(c.duration_sec - body.duration_sec) > 25:
            continue
        authentic.append(c)

    if not authentic:
        raise HTTPException(
            status_code=404,
            detail="Original studio audio is unavailable for this track right now.",
        )

    def _match_score(c: Track) -> float:
        s = _score_track(c, body.title)
        cand_base = _base_clean_title(c.title)
        if req_base and cand_base == req_base:
            s += 80
        # Prefer authentic original albums over "Best Of" / "Greatest Hits" compilation covers
        alb_l = (c.album_name or "").lower()
        if any(tag in alb_l for tag in ("best of", "greatest hits", "collection", "top hits", "superhits")):
            s -= 35
        if body.duration_sec > 0 and c.duration_sec > 0:
            diff = abs(c.duration_sec - body.duration_sec)
            if diff <= 3:
                s += 40
            elif diff <= 8:
                s += 20
        return s

    best = max(authentic, key=_match_score)
    audio_quality = "320kbps" if "_320." in best.audio_url else ("160kbps" if "_160." in best.audio_url else ("96kbps" if "_96." in best.audio_url else "HQ"))
    result = {
        "audio_url": best.audio_url,
        "resolved_id": best.id,
        "cover_url": best.cover_url,
        "duration_sec": best.duration_sec,
        "audio_quality": audio_quality,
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
