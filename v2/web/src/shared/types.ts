export type SourceType = 'jiosaavn' | 'deezer' | 'local';

export interface ArtistRef {
  id: string;
  name: string;
  image: string;
  source: SourceType;
}

export interface ArtistSummary {
  id: string;
  name: string;
  image: string;
  role?: string;
  is_verified?: boolean;
  source: SourceType;
}

export interface Track {
  id: string;
  source: SourceType;
  title: string;
  artist_name: string;
  artists: ArtistRef[];
  album_id?: string;
  album_name?: string;
  cover_url: string;
  audio_url: string;
  duration_sec: number;
  language?: string;
  year?: string;
  explicit?: boolean;
  has_lyrics?: boolean;
  play_count?: number;
}

export interface AlbumSummary {
  id: string;
  source: SourceType;
  title: string;
  artist_name: string;
  cover_url: string;
  year?: string;
  language?: string;
}

export interface AlbumDetail extends AlbumSummary {
  song_count: number;
  tracks: Track[];
}

export interface PlaylistSummary {
  id: string;
  source: SourceType;
  title: string;
  description?: string;
  cover_url: string;
  song_count: number;
  language?: string;
  is_user_owned: boolean;
}

export interface PlaylistDetail extends PlaylistSummary {
  fan_count?: number;
  tracks: Track[];
}

export interface ArtistDetail extends ArtistSummary {
  bio?: string;
  fan_count: number;
  top_tracks: Track[];
  top_albums: AlbumSummary[];
}

export interface HomeMix {
  key: string;
  title: string;
  type: 'genre' | 'artist' | 'mood';
  tracks: Track[];
}

export interface HomeFeed {
  featured_artists: ArtistSummary[];
  featured_playlists: PlaylistSummary[];
  trending_tracks: Track[];
  new_releases: AlbumSummary[];
  mixes: HomeMix[];
  originals: Track[];
}

export interface User {
  id: string;
  username: string;
  email: string;
  role: 'listener' | 'artist' | 'admin';
  first_name: string;
  last_name: string;
  avatar_url: string;
  streaming_quality: string;
  onboarding_completed: boolean;
}

export type TopResult =
  | { kind: 'artist'; item: ArtistSummary }
  | { kind: 'track'; item: Track }
  | { kind: 'album'; item: AlbumSummary };

export interface SearchResults {
  top_result?: TopResult | null;
  tracks?: Track[];
  artists?: ArtistSummary[];
  albums?: AlbumSummary[];
  playlists?: PlaylistSummary[];
}
