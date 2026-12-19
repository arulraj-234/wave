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


def _unescape(value: Any, default: str = "") -> str:
    if value is None:
        return default
    return html.unescape(str(value))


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


NOISE_TERMS = ("8d audio", "slowed", "reverb", "karaoke", "ringtone", "sped up", "instrumental", "mashup")


def _clean_text(s: str) -> str:
    return re.sub(r"[^a-z0-9\s]", " ", s.lower()).strip()


def _score_track(track: Track, query: str) -> float:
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

    # Demote noisy edits unless user explicitly searched for them
    raw_lower = track.title.lower()
    for term in NOISE_TERMS:
        if term in raw_lower and term not in query.lower():
            score -= 60.0
            break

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

    async def search_tracks(self, query: str, limit: int = 20, quality: str = "high") -> list[Track]:
        fetch_limit = min(40, max(limit * 2, 20))
        data = await self._get_json("/search/songs", {"query": query, "limit": fetch_limit}, ttl=900)
        raw_list = (data or {}).get("data", {}).get("results", []) if data else []
        if not isinstance(raw_list, list):
            return []
        tracks = _dedup_tracks([normalize_track(r, quality) for r in raw_list if isinstance(r, dict)])
        tracks.sort(key=lambda t: _score_track(t, query), reverse=True)
        return tracks[:limit]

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
        albums = [normalize_album(r) for r in raw_list if isinstance(r, dict) and r.get("id")]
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
        top_tracks = [normalize_track(s, quality) for s in (raw.get("topSongs") or []) if isinstance(s, dict)]
        top_albums = [normalize_album(a) for a in (raw.get("topAlbums") or []) if isinstance(a, dict)]
        return ArtistDetail(
            id=artist_id,
            name=_unescape(raw.get("name") or raw.get("title"), "Unknown Artist"),
            image=_best_image(raw.get("image")),
            bio=_unescape(raw.get("bio")),
            fan_count=_safe_int(raw.get("fanCount")),
            is_verified=bool(raw.get("isVerified", False)),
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
        quality: str = "high",
    ) -> HomeFeed:
        year = datetime.datetime.now(datetime.timezone.utc).year

        playlist_queries = [f"{g} hits" for g in genres[:2]] + [f"Top Hits {year}", "Trending Now", "Chill Vibes"]
        trending_query = f"{genres[0]} trending {year}" if genres else f"trending songs {year}"
        release_query = f"{genres[0]} albums" if genres else "latest albums"
        artist_queries = artists[:4] if artists else ["Arijit Singh", "The Weeknd", "Taylor Swift", "Diljit Dosanjh"]

        # Fan out cleanly in parallel (far smaller and faster than v1)
        pl_tasks = [self.search_playlists(q, limit=6) for q in playlist_queries[:3]]
        ar_tasks = [self.search_artists(name, limit=1) for name in artist_queries]
        tr_task = self.search_tracks(trending_query, limit=25, quality=quality)
        al_task = self.search_albums(release_query, limit=10)
        mix_genres = genres[:2] if genres else ["Pop", "Bollywood"]
        mix_tasks = [self.search_tracks(f"{g} top hits", limit=15, quality=quality) for g in mix_genres]

        results = await asyncio.gather(
            *pl_tasks,
            *ar_tasks,
            tr_task,
            al_task,
            *mix_tasks,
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

        trending_tracks = results[idx] if isinstance(results[idx], list) else []
        idx += 1
        new_releases = results[idx] if isinstance(results[idx], list) else []
        idx += 1

        mixes: list[HomeMix] = []
        for g in mix_genres:
            res = results[idx]
            idx += 1
            if isinstance(res, list) and res:
                mixes.append(HomeMix(key=f"genre_{g.lower()}", title=f"Because you like {g.title()}", type="genre", tracks=res[:12]))

        # Smart playlist filtering:
        # Strictly drop broken 0-song stubs on Home discovery; prefer >=5 track playlists first
        # (so real 1-2 song EPs/playlists still survive if needed and remain in search/library).
        dedup_playlists: list[PlaylistSummary] = []
        seen_pl: set[str] = set()
        for pl in raw_playlists:
            if not pl.id or pl.id in seen_pl or pl.song_count == 0:
                continue
            seen_pl.add(pl.id)
            dedup_playlists.append(pl)
        dedup_playlists.sort(key=lambda p: (0 if p.song_count >= 5 else 1, -p.song_count))

        return HomeFeed(
            featured_artists=featured_artists[:10],
            featured_playlists=dedup_playlists[:12],
            trending_tracks=trending_tracks[:20],
            new_releases=new_releases[:10],
            mixes=mixes,
        )


saavn_client = JioSaavnClient()
