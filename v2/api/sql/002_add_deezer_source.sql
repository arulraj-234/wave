-- Allow 'deezer' as a catalog source alongside 'jiosaavn' and 'local'
ALTER TABLE public.liked_tracks DROP CONSTRAINT IF EXISTS liked_tracks_source_check;
ALTER TABLE public.liked_tracks ADD CONSTRAINT liked_tracks_source_check CHECK (source IN ('jiosaavn', 'deezer', 'local'));

ALTER TABLE public.saved_playlists DROP CONSTRAINT IF EXISTS saved_playlists_source_check;
ALTER TABLE public.saved_playlists ADD CONSTRAINT saved_playlists_source_check CHECK (source IN ('jiosaavn', 'deezer', 'local'));

ALTER TABLE public.followed_artists DROP CONSTRAINT IF EXISTS followed_artists_source_check;
ALTER TABLE public.followed_artists ADD CONSTRAINT followed_artists_source_check CHECK (source IN ('jiosaavn', 'deezer', 'local'));

ALTER TABLE public.playlist_tracks DROP CONSTRAINT IF EXISTS playlist_tracks_source_check;
ALTER TABLE public.playlist_tracks ADD CONSTRAINT playlist_tracks_source_check CHECK (source IN ('jiosaavn', 'deezer', 'local'));

ALTER TABLE public.streams DROP CONSTRAINT IF EXISTS streams_source_check;
ALTER TABLE public.streams ADD CONSTRAINT streams_source_check CHECK (source IN ('jiosaavn', 'deezer', 'local'));

ALTER TABLE public.skips DROP CONSTRAINT IF EXISTS skips_source_check;
ALTER TABLE public.skips ADD CONSTRAINT skips_source_check CHECK (source IN ('jiosaavn', 'deezer', 'local'));
