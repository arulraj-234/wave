import asyncio
import datetime
import html
import math
import re
from typing import Any
import httpx

from app.core.cache import catalog_cache
from app.core.config import get_settings
from app.schemas.media import (
    AlbumDetail,
    AlbumSummary,
    ArtistDetail,
    ArtistRef,
    ArtistSummary,
    HomeFeed,
    HomeMix,
    PlaylistDetail,
    PlaylistSummary,
    Track,
)

QUALITY_WEIGHTS = {
    "12kbps": 0,
    "48kbps": 1,
    "96kbps": 2,
    "160kbps": 3,
    "320kbps": 4,
}
PREF_WEIGHTS = {"low": 1, "medium": 2, "high": 4, "auto": 4}

FALLBACK_COVER = "https://ui-avatars.com/api/?name=Kepo&background=141414&color=ffffff&size=500"


def _format_bio(raw_bio: Any) -> str:
    if not raw_bio:
        return ""
    if isinstance(raw_bio, list):
        parts = []
        for entry in raw_bio:
            if isinstance(entry, dict):
                txt = str(entry.get("text") or "").strip()
                if txt:
                    parts.append(_unescape(txt))
            elif isinstance(entry, str) and entry.strip():
                parts.append(_unescape(entry.strip()))
        return "\n\n".join(parts)
    if isinstance(raw_bio, dict):
        return _unescape(raw_bio.get("text") or "")
    text = str(raw_bio).strip()
    if text.startswith("["):
        import json
        try:
            parsed = json.loads(text)
            if isinstance(parsed, list):
                return _format_bio(parsed)
        except Exception:
            pass
    return _unescape(text)


def _unescape(value: Any, default: str = "") -> str:
    if value is None:
        return default
    return html.unescape(html.unescape(str(value)))


def _best_image(image_data: Any) -> str:
    if isinstance(image_data, str):
        return image_data.replace("50x50", "500x500").replace("150x150", "500x500")
    if isinstance(image_data, list) and image_data:
        for item in image_data:
            if isinstance(item, dict) and item.get("quality") == "500x500" and item.get("url"):
                return str(item["url"])
        last = image_data[-1]
        if isinstance(last, dict) and last.get("url"):
            return str(last["url"]).replace("50x50", "500x500").replace("150x150", "500x500")
    return ""


def _best_audio_url(download_urls: Any, preferred_quality: str = "high") -> str:
    if not isinstance(download_urls, list) or not download_urls:
        return ""
    target = PREF_WEIGHTS.get(preferred_quality, 4)
    best_url = ""
    best_diff = 99
    for item in download_urls:
        if not isinstance(item, dict):
            continue
        url = item.get("url", "")
        if not url:
            continue
        weight = QUALITY_WEIGHTS.get(item.get("quality", ""), -1)
        if weight == -1:
            continue
        diff = abs(target - weight)
        if diff < best_diff:
            best_diff = diff
            best_url = url
    return best_url or (download_urls[-1].get("url", "") if isinstance(download_urls[-1], dict) else "")


def _safe_int(value: Any, default: int = 0) -> int:
    try:
        return int(value) if value not in (None, "") else default
    except (TypeError, ValueError):
        return default


def normalize_track(raw: dict[str, Any], preferred_quality: str = "high") -> Track:
    artists_info = raw.get("artists")
    primary_raw = artists_info.get("primary", []) if isinstance(artists_info, dict) else []
    artists: list[ArtistRef] = []
    if isinstance(primary_raw, list):
        for a in primary_raw:
            if not isinstance(a, dict):
                continue
            name = _unescape(a.get("name") or a.get("title"))
            if not name:
                continue
            # Always preserve artist id so clicking any artist on any card works!
            artists.append(
                ArtistRef(
                    id=str(a.get("id") or ""),
                    name=name,
                    image=_best_image(a.get("image")),
                    source="jiosaavn",
                )
            )

    display_artist = _unescape(raw.get("primaryArtists") or raw.get("singers"))
    if not display_artist and artists:
        display_artist = ", ".join(a.name for a in artists[:2])
    if not display_artist:
        display_artist = "Unknown Artist"

    album_raw = raw.get("album")
    if isinstance(album_raw, dict):
        album_id = str(album_raw.get("id") or "")
        album_name = _unescape(album_raw.get("name") or album_raw.get("title"))
    else:
        album_id = ""
        album_name = _unescape(album_raw)

    return Track(
        id=str(raw.get("id") or ""),
        source="jiosaavn",
        title=_unescape(raw.get("name") or raw.get("title"), "Unknown Title"),
        artist_name=display_artist,
        artists=artists,
        album_id=album_id,
        album_name=album_name,
        cover_url=_best_image(raw.get("image")) or FALLBACK_COVER,
        audio_url=_best_audio_url(raw.get("downloadUrl"), preferred_quality),
        duration_sec=_safe_int(raw.get("duration")),
        language=str(raw.get("language") or ""),
        year=str(raw.get("year") or ""),
        explicit=bool(raw.get("explicitContent", False)),
        has_lyrics=bool(raw.get("hasLyrics", False)),
        play_count=_safe_int(raw.get("playCount")),
    )


def normalize_artist(raw: dict[str, Any]) -> ArtistSummary:
    return ArtistSummary(
        id=str(raw.get("id") or ""),
        name=_unescape(raw.get("name") or raw.get("title"), "Unknown Artist"),
        image=_best_image(raw.get("image")),
        role=str(raw.get("role") or ""),
        is_verified=bool(raw.get("isVerified", False)),
        source="jiosaavn",
    )


def normalize_album(raw: dict[str, Any]) -> AlbumSummary:
    artist_name = ""
    artists_info = raw.get("artists")
    if isinstance(artists_info, dict):
        primary = artists_info.get("primary", [])
        if isinstance(primary, list) and primary:
            artist_name = ", ".join(_unescape(a.get("name")) for a in primary if isinstance(a, dict) and a.get("name"))
    if not artist_name:
        raw_artist = raw.get("artist")
        if isinstance(raw_artist, dict):
            artist_name = _unescape(raw_artist.get("name"))
        else:
            artist_name = _unescape(raw_artist)

    return AlbumSummary(
        id=str(raw.get("id") or ""),
        source="jiosaavn",
        title=_unescape(raw.get("name") or raw.get("title"), "Unknown Album"),
        artist_name=artist_name,
        cover_url=_best_image(raw.get("image")) or FALLBACK_COVER,
        year=str(raw.get("year") or ""),
        language=str(raw.get("language") or ""),
    )


def normalize_playlist(raw: dict[str, Any]) -> PlaylistSummary:
    return PlaylistSummary(
        id=str(raw.get("id") or ""),
        source="jiosaavn",
        title=_unescape(raw.get("name") or raw.get("title"), "Untitled Playlist"),
        description=_unescape(raw.get("description") or raw.get("subtitle")),
        cover_url=_best_image(raw.get("image")) or FALLBACK_COVER,
        song_count=_safe_int(raw.get("songCount")),
        language=str(raw.get("language") or ""),
        is_user_owned=False,
    )


NOISE_TERMS = (
    "8d audio", "8-bit", "16-bit", "emulation", "arcade", "tribute",
    "slowed", "reverb", "karaoke", "zzang", "instrumental", "ringtone",
    "sped up", "nightcore", "ambient version", "backing track", "sing along",
    "accompaniment", "minus one", "originally performed", "originally perfomed",
    "made famous by", "lullaby", "music box", "mashup", "parody",
    "piano version", "guitar cover", "cover version", "acoustic cover",
    "lofi flip", "lofi mix", "lofi", "lo-fi", "(piano)", "[piano]",
    "piano cover", "cover by", "remix by", "dj remix", "demon hunters",
    "soundalike", "techno", "hardstyle", "slap house", "bass boosted",
    "chopped", "screwed", "biography (ai)", "ai version", "string ensemble",
    "string quartet", "performs ",
)

GENRE_LANG_HINTS = {
    "pop": "english",
    "rock": "english",
    "hip-hop": "english",
    "hip hop": "english",
    "r&b": "english",
    "edm": "english",
    "indie": "english",
    "lo-fi": "english",
    "lofi": "english",
    "bollywood": "hindi",
    "punjabi": "punjabi",
    "k-pop": "korean",
    "kpop": "korean",
    "j-pop": "japanese",
    "jpop": "japanese",
}

ARTIST_LANG_HINTS = {
    "billie eilish": "english",
    "the weeknd": "english",
    "taylor swift": "english",
    "dua lipa": "english",
    "kendrick lamar": "english",
    "drake": "english",
    "arctic monkeys": "english",
    "arijit singh": "hindi",
    "shreya ghoshal": "hindi",
    "pritam": "hindi",
    "anuv jain": "hindi",
    "diljit dosanjh": "punjabi",
    "ap dhillon": "punjabi",
    "karan aujla": "punjabi",
    "bts": "korean",
    "blackpink": "korean",
}


def infer_languages(
    explicit_langs: list[str],
    genres: list[str],
    artists: list[str],
) -> list[str]:
    out: list[str] = []
    for lang in explicit_langs:
        clean = lang.strip().lower()
        if clean and clean not in out:
            out.append(clean)
    if out:
        return out
    for a in artists:
        hint = ARTIST_LANG_HINTS.get(a.strip().lower())
        if hint and hint not in out:
            out.append(hint)
    for g in genres:
        hint = GENRE_LANG_HINTS.get(g.strip().lower())
        if hint and hint not in out:
            out.append(hint)
    return out


def _matches_language(item_lang: str, allowed_langs: list[str]) -> bool:
    if not allowed_langs:
        return True
    clean = (item_lang or "").strip().lower()
    if not clean:
        return True
    return any(lang in clean or clean in lang for lang in allowed_langs)


def _filter_by_language(items: list[Any], allowed_langs: list[str], min_keep: int = 4) -> list[Any]:
    if not allowed_langs or not items:
        return items
    matched = [item for item in items if _matches_language(getattr(item, "language", ""), allowed_langs)]
    return matched if len(matched) >= min_keep else (matched + [i for i in items if i not in matched])


def _clean_text(s: str) -> str:
    return re.sub(r"[^a-z0-9\s]", " ", s.lower()).strip()


def _is_noisy_track(track: Track, query: str = "") -> bool:
    q_lower = (query or "").lower()
    meta_blob = f"{track.title} {track.artist_name} {track.album_name}".lower()
    for term in NOISE_TERMS:
        if term in meta_blob and term not in q_lower:
            return True
    return False


def _is_noisy_album(album: AlbumSummary, query: str = "") -> bool:
    q_lower = (query or "").lower()
    meta_blob = f"{album.title} {album.artist_name}".lower()
    for term in NOISE_TERMS:
        if term in meta_blob and term not in q_lower:
            return True
    return False


def _score_track(track: Track, query: str, preferred_langs: list[str] | None = None) -> float:
    q = _clean_text(query)
    title = _clean_text(track.title)
    artist = _clean_text(track.artist_name)
    score = 0.0

    if title == q:
        score += 120
    elif title.startswith(q):
        score += 65
    elif q and q in title:
        score += 35

    if artist == q:
        score += 70
    elif q and q in artist:
        score += 40

    # Popularity boost (0..28)
    if track.play_count > 0:
        score += min(28.0, math.log10(track.play_count + 1) * 4.0)

    # Subtle language affinity boost in search
    if preferred_langs and track.language and _matches_language(track.language, preferred_langs):
        score += 22.0

    # Demote noisy edits/karaoke/covers across title, artist, AND album unless user explicitly asked for them
    if _is_noisy_track(track, query):
        score -= 200.0

    # Prefer original movie/studio albums over "Best Of" / "Greatest Hits" compilation covers
    alb_l = (track.album_name or "").lower()
    if any(tag in alb_l for tag in ("best of", "greatest hits", "collection", "top hits", "superhits")):
        score -= 30.0

    return score


def _score_named_item(name: str, query: str, extra_bonus: float = 0.0) -> float:
    q = _clean_text(query)
    n = _clean_text(name)
    score = extra_bonus
    if n == q:
        score += 120
    elif n.startswith(q):
        score += 65
    elif q and q in n:
        score += 30
    return score


def _dedup_tracks(tracks: list[Track]) -> list[Track]:
    seen: set[str] = set()
    out: list[Track] = []
    for t in tracks:
        if not t.id:
            continue
        clean_title = re.sub(r"[^a-z0-9]", "", re.sub(r"\(.*?\)|\[.*?\]", "", t.title).lower())
        primary = t.artists[0].name if t.artists else t.artist_name.split(",")[0]
        clean_artist = re.sub(r"[^a-z0-9]", "", primary.lower())
        key = f"{clean_title}||{clean_artist}"
        if key not in seen:
            seen.add(key)
            out.append(t)
    return out


class JioSaavnClient:
    """Async httpx client with shared connection pool and TTL caching."""

    def __init__(self) -> None:
        self._client: httpx.AsyncClient | None = None

    async def start(self) -> None:
        if self._client is None:
            self._client = httpx.AsyncClient(
                base_url=get_settings().saavn_base,
                timeout=httpx.Timeout(8.0, connect=4.0),
                limits=httpx.Limits(max_connections=30, max_keepalive_connections=15),
            )

    async def close(self) -> None:
        if self._client is not None:
            await self._client.aclose()
            self._client = None

    async def _get_json(self, path: str, params: dict[str, Any] | None = None, ttl: int = 1800) -> dict[str, Any] | None:
        if self._client is None:
            await self.start()
        cache_key = f"saavn:{path}:{sorted((params or {}).items())}"
        cached = catalog_cache.get(cache_key)
        if cached is not None:
            return cached
        try:
            resp = await self._client.get(path, params=params)
            if resp.status_code != 200:
                return None
            data = resp.json()
            if isinstance(data, dict) and data.get("success"):
                catalog_cache.set(cache_key, data, ttl_seconds=ttl)
                return data
        except Exception as exc:
            print(f"[JioSaavn] GET {path} failed: {exc}")
        return None

    async def search_tracks(
        self,
        query: str,
        limit: int = 20,
        quality: str = "high",
        preferred_langs: list[str] | None = None,
    ) -> list[Track]:
        fetch_limit = min(40, max(limit * 2, 20))
        data = await self._get_json("/search/songs", {"query": query, "limit": fetch_limit}, ttl=900)
        raw_list = (data or {}).get("data", {}).get("results", []) if data else []
        if not isinstance(raw_list, list):
            return []
        raw_tracks = _dedup_tracks([normalize_track(r, quality) for r in raw_list if isinstance(r, dict)])
        # Strictly exclude karaoke / instrumental / ambient / nightcore / cover junk unless explicitly queried
        tracks = [t for t in raw_tracks if t.audio_url and not _is_noisy_track(t, query)]
        tracks.sort(key=lambda t: _score_track(t, query, preferred_langs), reverse=True)
        return tracks[:limit]

    async def get_song_suggestions(self, song_id: str, limit: int = 15, quality: str = "high") -> list[Track]:
        if not song_id:
            return []
        data = await self._get_json(f"/songs/{song_id}/suggestions", {"limit": limit}, ttl=1800)
        raw_list = (data or {}).get("data", []) if data else []
        if not isinstance(raw_list, list):
            return []
        raw_tracks = _dedup_tracks([normalize_track(r, quality) for r in raw_list if isinstance(r, dict)])
        return [t for t in raw_tracks if t.audio_url and not _is_noisy_track(t)][:limit]

    async def get_lyrics(self, song_id: str) -> dict[str, Any]:
        if not song_id:
            return {"lyrics": "", "lines": [], "has_lyrics": False}
        data = await self._get_json("/lyrics", {"id": song_id}, ttl=86400)
        raw = (data or {}).get("data")
        lyrics_text = ""
        if isinstance(raw, dict):
            lyrics_text = str(raw.get("lyrics") or "")
        if not lyrics_text:
            return {"lyrics": "", "lines": [], "has_lyrics": False}
        # Clean HTML <br> tags from JioSaavn lyrics
        cleaned = re.sub(r"<br\s*/?>", "\n", lyrics_text, flags=re.IGNORECASE)
        cleaned = html.unescape(re.sub(r"<[^>]+>", "", cleaned)).strip()
        lines = [ln.strip() for ln in cleaned.splitlines()]
        return {"lyrics": cleaned, "lines": lines, "has_lyrics": bool(cleaned)}

    async def search_artists(self, query: str, limit: int = 10) -> list[ArtistSummary]:
        data = await self._get_json("/search/artists", {"query": query, "limit": limit}, ttl=1800)
        raw_list = (data or {}).get("data", {}).get("results", []) if data else []
        if not isinstance(raw_list, list):
            return []
        artists = [normalize_artist(r) for r in raw_list if isinstance(r, dict) and r.get("id")]
        artists.sort(key=lambda a: _score_named_item(a.name, query, 15.0 if a.is_verified else 0.0), reverse=True)
        return artists[:limit]

    async def search_albums(self, query: str, limit: int = 10) -> list[AlbumSummary]:
        data = await self._get_json("/search/albums", {"query": query, "limit": limit}, ttl=1800)
        raw_list = (data or {}).get("data", {}).get("results", []) if data else []
        if not isinstance(raw_list, list):
            return []
        albums = [
            al for al in (normalize_album(r) for r in raw_list if isinstance(r, dict) and r.get("id"))
            if not _is_noisy_album(al, query)
        ]
        albums.sort(key=lambda al: _score_named_item(al.title, query), reverse=True)
        return albums[:limit]

    async def search_playlists(self, query: str, limit: int = 10) -> list[PlaylistSummary]:
        data = await self._get_json("/search/playlists", {"query": query, "limit": limit}, ttl=1800)
        raw_list = (data or {}).get("data", {}).get("results", []) if data else []
        if not isinstance(raw_list, list):
            return []
        playlists = [
            pl for pl in (normalize_playlist(r) for r in raw_list if isinstance(r, dict) and r.get("id"))
            if pl.song_count > 0
        ]
        playlists.sort(
            key=lambda pl: _score_named_item(pl.title, query, 10.0 if pl.song_count >= 5 else 0.0),
            reverse=True,
        )
        return playlists[:limit]

    async def get_artist(self, artist_id: str, quality: str = "high") -> ArtistDetail | None:
        data = await self._get_json(
            f"/artists/{artist_id}",
            {"songCount": 20, "albumCount": 10, "sortBy": "popularity"},
            ttl=3600,
        )
        raw = (data or {}).get("data")
        if not isinstance(raw, dict):
            return None
        top_tracks = [
            t for t in (normalize_track(s, quality) for s in (raw.get("topSongs") or []) if isinstance(s, dict))
            if t.audio_url and not _is_noisy_track(t)
        ]
        top_albums = [
            al for al in (normalize_album(a) for a in (raw.get("topAlbums") or []) if isinstance(a, dict))
            if not _is_noisy_album(al)
        ]
        return ArtistDetail(
            id=artist_id,
            name=_unescape(raw.get("name") or raw.get("title"), "Unknown Artist"),
            image=_best_image(raw.get("image")),
            role=str(raw.get("dominantType") or raw.get("role") or "Artist"),
            bio=_format_bio(raw.get("bio")),
            fan_count=_safe_int(raw.get("fanCount")),
            is_verified=bool(raw.get("isVerified", False)),
            source="jiosaavn",
            top_tracks=top_tracks,
            top_albums=top_albums,
        )

    async def get_album(self, album_id: str, quality: str = "high") -> AlbumDetail | None:
        data = await self._get_json("/albums", {"id": album_id}, ttl=3600)
        raw = (data or {}).get("data")
        if not isinstance(raw, dict):
            return None
        base = normalize_album(raw)
        tracks = [normalize_track(s, quality) for s in (raw.get("songs") or []) if isinstance(s, dict)]
        return AlbumDetail(
            **base.model_dump(),
            song_count=_safe_int(raw.get("songCount"), len(tracks)),
            tracks=tracks,
        )

    async def get_playlist(self, playlist_id: str, quality: str = "high") -> PlaylistDetail | None:
        data = await self._get_json("/playlists", {"id": playlist_id, "limit": 50}, ttl=1800)
        raw = (data or {}).get("data")
        if not isinstance(raw, dict):
            return None
        base = normalize_playlist(raw)
        tracks = [normalize_track(s, quality) for s in (raw.get("songs") or []) if isinstance(s, dict)]
        payload = base.model_dump(exclude={"song_count"})
        return PlaylistDetail(
            **payload,
            song_count=_safe_int(raw.get("songCount"), len(tracks)),
            fan_count=_safe_int(raw.get("fanCount")),
            tracks=tracks,
        )

    async def build_home_feed(
        self,
        genres: list[str],
        artists: list[str],
        languages: list[str] | None = None,
        seed_tracks: list[dict[str, str]] | None = None,
        quality: str = "high",
        mood: str | None = None,
    ) -> HomeFeed:
        year = datetime.datetime.now(datetime.timezone.utc).year
        effective_langs = infer_languages(languages or [], genres, artists)
        primary_lang = effective_langs[0] if effective_langs else ""
        lang_prefix = f"{primary_lang} " if primary_lang else ""

        if mood:
            mood_q = f"{lang_prefix}{mood}".strip()
            pl_tasks = [self.search_playlists(mood_q, limit=8)]
            default_artists = ["Billie Eilish", "The Weeknd", "Taylor Swift", "Dua Lipa"] if primary_lang == "english" else ["Arijit Singh", "The Weeknd", "Taylor Swift", "Diljit Dosanjh"]
            ar_tasks = [self.search_artists(name, limit=1) for name in (artists[:4] or default_artists)]
            tr_task = self.search_tracks(f"{mood_q} hits", limit=25, quality=quality, preferred_langs=effective_langs)
            al_task = self.search_albums(f"{lang_prefix}latest albums".strip(), limit=10)
            mix_specs: list[tuple[str, str, Any]] = [
                (f"mood_{mood}", f"{mood.title()} Mix", self.search_tracks(f"{mood_q} songs", limit=15, quality=quality, preferred_langs=effective_langs))
            ]
        else:
            playlist_queries = [f"{lang_prefix}{g} hits".strip() for g in genres[:2]] + [
                f"{lang_prefix}Top Hits {year}".strip(),
                f"{lang_prefix}Trending Now".strip(),
            ]
            trending_query = (
                f"{lang_prefix}{genres[0]} trending {year}".strip()
                if genres
                else f"{lang_prefix}trending songs {year}".strip()
            )
            release_query = (
                f"{lang_prefix}{genres[0]} albums".strip()
                if genres
                else f"{lang_prefix}latest albums".strip()
            )
            default_artists = ["Billie Eilish", "The Weeknd", "Taylor Swift", "Dua Lipa"] if primary_lang == "english" else ["Arijit Singh", "The Weeknd", "Taylor Swift", "Diljit Dosanjh"]
            artist_queries = artists[:4] if artists else default_artists

            pl_tasks = [self.search_playlists(q, limit=6) for q in playlist_queries[:3]]
            ar_tasks = [self.search_artists(name, limit=1) for name in artist_queries]
            tr_task = self.search_tracks(trending_query, limit=25, quality=quality, preferred_langs=effective_langs)
            al_task = self.search_albums(release_query, limit=10)

            mix_specs = []
            if seed_tracks:
                seed = seed_tracks[0]
                label = seed.get("artist") or seed.get("title") or "Your Recent Play"
                mix_specs.append(
                    (
                        f"radio_{seed['id']}",
                        f"Because you listened to {label}",
                        self.get_song_suggestions(seed["id"], limit=15, quality=quality),
                    )
                )

            mix_genres = genres[:2] if genres else (["Pop", "Indie"] if primary_lang == "english" else ["Pop", "Bollywood"])
            for g in mix_genres:
                g_lang = GENRE_LANG_HINTS.get(g.strip().lower())
                q_prefix = f"{g_lang} " if g_lang else lang_prefix
                mix_specs.append(
                    (
                        f"genre_{g.lower()}",
                        f"Because you like {g.title()}",
                        self.search_tracks(f"{q_prefix}{g} top hits".strip(), limit=15, quality=quality, preferred_langs=effective_langs),
                    )
                )

        results = await asyncio.gather(
            *pl_tasks,
            *ar_tasks,
            tr_task,
            al_task,
            *[spec[2] for spec in mix_specs],
            return_exceptions=True,
        )

        idx = 0
        raw_playlists: list[PlaylistSummary] = []
        for _ in pl_tasks:
            res = results[idx]
            idx += 1
            if isinstance(res, list):
                raw_playlists.extend(res)

        featured_artists: list[ArtistSummary] = []
        seen_artists: set[str] = set()
        for _ in ar_tasks:
            res = results[idx]
            idx += 1
            if isinstance(res, list) and res:
                a = res[0]
                if a.id and a.id not in seen_artists:
                    seen_artists.add(a.id)
                    featured_artists.append(a)

        raw_trending = results[idx] if isinstance(results[idx], list) else []
        idx += 1
        raw_albums = results[idx] if isinstance(results[idx], list) else []
        idx += 1

        trending_tracks = _filter_by_language(raw_trending, effective_langs, min_keep=8)
        new_releases = _filter_by_language(raw_albums, effective_langs, min_keep=4)

        mixes: list[HomeMix] = []
        for key, title, _ in mix_specs:
            res = results[idx]
            idx += 1
            if isinstance(res, list) and res:
                filtered = _filter_by_language(res, effective_langs, min_keep=5) if key.startswith("genre_") else res
                mixes.append(HomeMix(key=key, title=title, type="artist" if key.startswith("radio_") else "genre", tracks=filtered[:12]))

        dedup_playlists: list[PlaylistSummary] = []
        seen_pl: set[str] = set()
        for pl in raw_playlists:
            if not pl.id or pl.id in seen_pl or pl.song_count == 0:
                continue
            seen_pl.add(pl.id)
            dedup_playlists.append(pl)
        dedup_playlists = _filter_by_language(dedup_playlists, effective_langs, min_keep=4)
        dedup_playlists.sort(key=lambda p: (0 if p.song_count >= 5 else 1, -p.song_count))

        return HomeFeed(
            featured_artists=featured_artists[:10],
            featured_playlists=dedup_playlists[:12],
            trending_tracks=trending_tracks[:20],
            new_releases=new_releases[:10],
            mixes=mixes,
        )


saavn_client = JioSaavnClient()
