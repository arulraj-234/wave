import asyncio
from typing import Any
import httpx
from app.core.cache import catalog_cache
from app.schemas.media import (
    AlbumDetail,
    AlbumSummary,
    ArtistDetail,
    ArtistRef,
    ArtistSummary,
    PlaylistDetail,
    PlaylistSummary,
    Track,
)

DEEZER_BASE = "https://api.deezer.com"
PREFIX = "dz_"


def is_deezer_id(item_id: str) -> bool:
    return str(item_id).startswith(PREFIX)


def strip_prefix(item_id: str) -> str:
    s = str(item_id)
    return s[len(PREFIX):] if s.startswith(PREFIX) else s


def _track_from_dz(raw: dict[str, Any]) -> Track:
    tid = f"{PREFIX}{raw.get('id', '')}"
    artist_raw = raw.get("artist") if isinstance(raw.get("artist"), dict) else {}
    album_raw = raw.get("album") if isinstance(raw.get("album"), dict) else {}

    artist_id = f"{PREFIX}{artist_raw.get('id', '')}" if artist_raw.get("id") else ""
    artist_name = str(artist_raw.get("name") or "Unknown Artist")
    artist_img = str(artist_raw.get("picture_big") or artist_raw.get("picture_medium") or artist_raw.get("picture") or "")

    cover = str(
        album_raw.get("cover_xl")
        or album_raw.get("cover_big")
        or album_raw.get("cover_medium")
        or artist_img
        or ""
    )

    return Track(
        id=tid,
        source="deezer",
        title=str(raw.get("title_short") or raw.get("title") or "Unknown Title"),
        artist_name=artist_name,
        artists=[ArtistRef(id=artist_id, name=artist_name, image=artist_img, source="deezer")] if artist_name else [],
        album_id=f"{PREFIX}{album_raw.get('id', '')}" if album_raw.get("id") else "",
        album_name=str(album_raw.get("title") or ""),
        cover_url=cover,
        audio_url="",  # Resolved lazily via /v2/catalog/resolve -> JioSaavn 320kbps
        duration_sec=int(raw.get("duration") or 0),
        explicit=bool(raw.get("explicit_lyrics", False)),
        play_count=int(raw.get("rank") or 0),
    )


def _artist_from_dz(raw: dict[str, Any]) -> ArtistSummary:
    return ArtistSummary(
        id=f"{PREFIX}{raw.get('id', '')}",
        name=str(raw.get("name") or "Unknown Artist"),
        image=str(raw.get("picture_xl") or raw.get("picture_big") or raw.get("picture_medium") or ""),
        role="Artist",
        is_verified=True,
        source="deezer",
    )


def _album_from_dz(raw: dict[str, Any]) -> AlbumSummary:
    artist_raw = raw.get("artist") if isinstance(raw.get("artist"), dict) else {}
    return AlbumSummary(
        id=f"{PREFIX}{raw.get('id', '')}",
        source="deezer",
        title=str(raw.get("title") or "Unknown Album"),
        artist_name=str(artist_raw.get("name") or ""),
        cover_url=str(raw.get("cover_xl") or raw.get("cover_big") or raw.get("cover_medium") or ""),
        year=str(raw.get("release_date") or "")[:4],
    )


def _playlist_from_dz(raw: dict[str, Any]) -> PlaylistSummary:
    return PlaylistSummary(
        id=f"{PREFIX}{raw.get('id', '')}",
        source="deezer",
        title=str(raw.get("title") or "Untitled Playlist"),
        description="",
        cover_url=str(raw.get("picture_xl") or raw.get("picture_big") or raw.get("picture_medium") or ""),
        song_count=int(raw.get("nb_tracks") or 0),
        is_user_owned=False,
    )


class DeezerClient:
    """Async httpx client for Deezer's free public API (global charts, search, artists, albums, playlists)."""

    def __init__(self) -> None:
        self._client: httpx.AsyncClient | None = None

    async def start(self) -> None:
        if self._client is None:
            self._client = httpx.AsyncClient(
                base_url=DEEZER_BASE,
                timeout=httpx.Timeout(6.0, connect=3.0),
                limits=httpx.Limits(max_connections=25, max_keepalive_connections=10),
            )

    async def close(self) -> None:
        if self._client is not None:
            await self._client.aclose()
            self._client = None

    async def _get(self, path: str, params: dict[str, Any] | None = None, ttl: int = 1800) -> dict[str, Any] | None:
        if self._client is None:
            await self.start()
        cache_key = f"dz:{path}:{sorted((params or {}).items())}"
        cached = catalog_cache.get(cache_key)
        if cached is not None:
            return cached
        try:
            resp = await self._client.get(path, params=params)
            if resp.status_code != 200:
                return None
            data = resp.json()
            if isinstance(data, dict) and "error" not in data:
                catalog_cache.set(cache_key, data, ttl_seconds=ttl)
                return data
        except Exception as exc:
            print(f"[Deezer] GET {path} failed: {exc}")
        return None

    async def get_artist_top_tracks(self, dz_id: str, limit: int = 12) -> list[Track]:
        raw_id = strip_prefix(dz_id)
        data = await self._get(f"/artist/{raw_id}/top", {"limit": limit}, ttl=1800)
        raw = (data or {}).get("data") or []
        return [_track_from_dz(t) for t in raw if isinstance(t, dict) and t.get("id")]

    async def get_artist_albums(self, dz_id: str, limit: int = 8) -> list[AlbumSummary]:
        raw_id = strip_prefix(dz_id)
        data = await self._get(f"/artist/{raw_id}/albums", {"limit": limit}, ttl=3600)
        raw = (data or {}).get("data") or []
        return [_album_from_dz(a) for a in raw if isinstance(a, dict) and a.get("id")]

    async def get_global_chart(self) -> dict[str, Any]:
        data = await self._get("/chart/0", {"limit": 30}, ttl=1800) or {}
        tracks = [_track_from_dz(t) for t in (data.get("tracks", {}).get("data") or []) if isinstance(t, dict) and t.get("id")]
        artists = [_artist_from_dz(a) for a in (data.get("artists", {}).get("data") or []) if isinstance(a, dict) and a.get("id")]
        albums = [_album_from_dz(al) for al in (data.get("albums", {}).get("data") or []) if isinstance(al, dict) and al.get("id")]
        playlists = [
            pl for pl in (_playlist_from_dz(p) for p in (data.get("playlists", {}).get("data") or []) if isinstance(p, dict) and p.get("id"))
            if pl.song_count > 0
        ]
        # Guard against geo-blocked Deezer responses that return empty tracks/albums + obscure artists
        if not tracks and not albums:
            return {"tracks": [], "artists": [], "albums": [], "playlists": playlists}
        # Keep seasonal holiday items from dominating the entire chart
        def _cap_seasonal(items: list[Any], title_attr: str, cap: int = 1) -> list[Any]:
            primary, seasonal = [], []
            for it in items:
                txt = str(getattr(it, title_attr, "") or "").lower()
                if any(k in txt for k in ("christmas", "xmas", "holiday", "jingle", "santa")):
                    seasonal.append(it)
                else:
                    primary.append(it)
            return primary + seasonal[:cap]

        tracks = _cap_seasonal(tracks, "title", cap=2)
        playlists = _cap_seasonal(playlists, "title", cap=1)
        # Prefer recent albums first in New Releases
        albums.sort(key=lambda a: int(a.year) if str(a.year).isdigit() else 0, reverse=True)
        return {
            "tracks": tracks,
            "artists": artists,
            "albums": albums,
            "playlists": playlists,
        }

    async def search_tracks(self, query: str, limit: int = 20) -> list[Track]:
        data = await self._get("/search/track", {"q": query, "limit": limit}, ttl=900)
        raw = (data or {}).get("data") or []
        return [_track_from_dz(t) for t in raw if isinstance(t, dict) and t.get("id")]

    async def search_artists(self, query: str, limit: int = 10) -> list[ArtistSummary]:
        data = await self._get("/search/artist", {"q": query, "limit": limit}, ttl=1800)
        raw = (data or {}).get("data") or []
        return [_artist_from_dz(a) for a in raw if isinstance(a, dict) and a.get("id")]

    async def search_albums(self, query: str, limit: int = 10) -> list[AlbumSummary]:
        data = await self._get("/search/album", {"q": query, "limit": limit}, ttl=1800)
        raw = (data or {}).get("data") or []
        return [_album_from_dz(al) for al in raw if isinstance(al, dict) and al.get("id")]

    async def search_playlists(self, query: str, limit: int = 10) -> list[PlaylistSummary]:
        data = await self._get("/search/playlist", {"q": query, "limit": limit}, ttl=1800)
        raw = (data or {}).get("data") or []
        return [pl for pl in (_playlist_from_dz(p) for p in raw if isinstance(p, dict) and p.get("id")) if pl.song_count > 0]

    async def get_artist(self, dz_id: str) -> ArtistDetail | None:
        raw_id = strip_prefix(dz_id)
        info, top, albums = await asyncio.gather(
            self._get(f"/artist/{raw_id}", ttl=3600),
            self._get(f"/artist/{raw_id}/top", {"limit": 20}, ttl=1800),
            self._get(f"/artist/{raw_id}/albums", {"limit": 10}, ttl=3600),
        )
        if not info or not info.get("id"):
            return None
        base = _artist_from_dz(info)
        top_tracks = [_track_from_dz(t) for t in ((top or {}).get("data") or []) if isinstance(t, dict) and t.get("id")]
        top_albums = [_album_from_dz(a) for a in ((albums or {}).get("data") or []) if isinstance(a, dict) and a.get("id")]
        return ArtistDetail(
            **base.model_dump(),
            bio="",
            fan_count=int(info.get("nb_fan") or 0),
            top_tracks=top_tracks,
            top_albums=top_albums,
        )

    async def get_album(self, dz_id: str) -> AlbumDetail | None:
        raw_id = strip_prefix(dz_id)
        info = await self._get(f"/album/{raw_id}", ttl=3600)
        if not info or not info.get("id"):
            return None
        base = _album_from_dz(info)
        album_cover = base.cover_url
        tracks_raw = (info.get("tracks") or {}).get("data") or []
        tracks = []
        for t in tracks_raw:
            if not isinstance(t, dict) or not t.get("id"):
                continue
            tr = _track_from_dz(t)
            if not tr.cover_url:
                tr.cover_url = album_cover
            tr.album_id = base.id
            tr.album_name = base.title
            tracks.append(tr)
        return AlbumDetail(
            **base.model_dump(),
            song_count=int(info.get("nb_tracks") or len(tracks)),
            tracks=tracks,
        )

    async def get_playlist(self, dz_id: str) -> PlaylistDetail | None:
        raw_id = strip_prefix(dz_id)
        info = await self._get(f"/playlist/{raw_id}", ttl=1800)
        if not info or not info.get("id"):
            return None
        base = _playlist_from_dz(info)
        tracks_raw = (info.get("tracks") or {}).get("data") or []
        tracks = [_track_from_dz(t) for t in tracks_raw if isinstance(t, dict) and t.get("id")]
        payload = base.model_dump(exclude={"song_count"})
        return PlaylistDetail(
            **payload,
            song_count=int(info.get("nb_tracks") or len(tracks)),
            fan_count=int(info.get("fans") or 0),
            tracks=tracks,
        )


deezer_client = DeezerClient()
