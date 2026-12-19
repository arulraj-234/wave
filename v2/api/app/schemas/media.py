from typing import Literal
from pydantic import BaseModel, Field

SourceType = Literal["jiosaavn", "deezer", "local"]


class ArtistRef(BaseModel):
    id: str = ""
    name: str
    image: str = ""
    source: SourceType = "jiosaavn"


class ArtistSummary(BaseModel):
    id: str
    name: str
    image: str = ""
    role: str = ""
    is_verified: bool = False
    source: SourceType = "jiosaavn"


class Track(BaseModel):
    id: str
    source: SourceType = "jiosaavn"
    title: str
    artist_name: str
    artists: list[ArtistRef] = Field(default_factory=list)
    album_id: str = ""
    album_name: str = ""
    cover_url: str = ""
    audio_url: str = ""
    duration_sec: int = 0
    language: str = ""
    year: str = ""
    explicit: bool = False
    has_lyrics: bool = False
    play_count: int = 0


class AlbumSummary(BaseModel):
    id: str
    source: SourceType = "jiosaavn"
    title: str
    artist_name: str = ""
    cover_url: str = ""
    year: str = ""
    language: str = ""


class AlbumDetail(AlbumSummary):
    song_count: int = 0
    tracks: list[Track] = Field(default_factory=list)


class PlaylistSummary(BaseModel):
    id: str
    source: SourceType = "jiosaavn"
    title: str
    description: str = ""
    cover_url: str = ""
    song_count: int = 0
    language: str = ""
    is_user_owned: bool = False


class PlaylistDetail(PlaylistSummary):
    fan_count: int = 0
    tracks: list[Track] = Field(default_factory=list)


class ArtistDetail(ArtistSummary):
    bio: str = ""
    fan_count: int = 0
    top_tracks: list[Track] = Field(default_factory=list)
    top_albums: list[AlbumSummary] = Field(default_factory=list)


class HomeMix(BaseModel):
    key: str
    title: str
    type: Literal["genre", "artist", "mood"] = "genre"
    tracks: list[Track] = Field(default_factory=list)


class HomeFeed(BaseModel):
    featured_artists: list[ArtistSummary] = Field(default_factory=list)
    featured_playlists: list[PlaylistSummary] = Field(default_factory=list)
    trending_tracks: list[Track] = Field(default_factory=list)
    new_releases: list[AlbumSummary] = Field(default_factory=list)
    mixes: list[HomeMix] = Field(default_factory=list)
    originals: list[Track] = Field(default_factory=list)
