-- Wave v2 — Clean Supabase PostgreSQL Schema
-- Designed for FastAPI + asyncpg with Supabase Postgres best practices:
--   - UUID PKs via gen_random_uuid() (pgcrypto built-in on PG17)
--   - TIMESTAMPTZ everywhere
--   - External catalog references stored directly (no fake stub users for JioSaavn artists)
--   - JSONB snapshots for instant library/playlist rendering without upstream fan-out
--   - Explicit indexes on all foreign keys and hot query paths
--   - RLS enabled on all tables (backend uses direct Postgres / service role)

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ── Users & Preferences ───────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    legacy_user_id INTEGER UNIQUE,
    username TEXT NOT NULL UNIQUE CHECK (char_length(username) BETWEEN 3 AND 30),
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'listener' CHECK (role IN ('listener', 'artist', 'admin')),
    first_name TEXT NOT NULL DEFAULT '',
    last_name TEXT NOT NULL DEFAULT '',
    avatar_url TEXT NOT NULL DEFAULT '',
    streaming_quality TEXT NOT NULL DEFAULT 'high' CHECK (streaming_quality IN ('auto', 'low', 'medium', 'high')),
    onboarding_completed BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.user_preferences (
    id BIGSERIAL PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    pref_type TEXT NOT NULL CHECK (pref_type IN ('genre', 'language', 'artist')),
    pref_value TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, pref_type, pref_value)
);

CREATE INDEX IF NOT EXISTS idx_user_preferences_user_id ON public.user_preferences(user_id);

-- ── Library: External + Local References (No Fake Stub Users) ─────────────────
CREATE TABLE IF NOT EXISTS public.liked_tracks (
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    source TEXT NOT NULL CHECK (source IN ('jiosaavn', 'local')),
    external_id TEXT NOT NULL,
    snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, source, external_id)
);

CREATE INDEX IF NOT EXISTS idx_liked_tracks_user_created ON public.liked_tracks(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.saved_playlists (
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    source TEXT NOT NULL CHECK (source IN ('jiosaavn', 'local')),
    external_id TEXT NOT NULL,
    snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, source, external_id)
);

CREATE INDEX IF NOT EXISTS idx_saved_playlists_user_created ON public.saved_playlists(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.followed_artists (
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    source TEXT NOT NULL CHECK (source IN ('jiosaavn', 'local')),
    external_id TEXT NOT NULL,
    snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, source, external_id)
);

CREATE INDEX IF NOT EXISTS idx_followed_artists_user_created ON public.followed_artists(user_id, created_at DESC);

-- ── User-Owned Playlists (0, 1, 2+ tracks always allowed) ─────────────────────
CREATE TABLE IF NOT EXISTS public.playlists (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
    description TEXT NOT NULL DEFAULT '',
    cover_url TEXT NOT NULL DEFAULT '',
    is_public BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_playlists_user_id ON public.playlists(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.playlist_tracks (
    playlist_id UUID NOT NULL REFERENCES public.playlists(id) ON DELETE CASCADE,
    source TEXT NOT NULL CHECK (source IN ('jiosaavn', 'local')),
    external_id TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    added_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (playlist_id, source, external_id)
);

CREATE INDEX IF NOT EXISTS idx_playlist_tracks_order ON public.playlist_tracks(playlist_id, position, added_at);

-- ── Playback Telemetry & Recommendations ──────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.streams (
    id BIGSERIAL PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    source TEXT NOT NULL CHECK (source IN ('jiosaavn', 'local')),
    external_id TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    artist_names TEXT NOT NULL DEFAULT '',
    genre TEXT NOT NULL DEFAULT '',
    language TEXT NOT NULL DEFAULT '',
    cover_url TEXT NOT NULL DEFAULT '',
    listen_seconds INTEGER NOT NULL DEFAULT 0 CHECK (listen_seconds >= 0),
    duration_seconds INTEGER NOT NULL DEFAULT 0 CHECK (duration_seconds >= 0),
    snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    streamed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_streams_user_recent ON public.streams(user_id, streamed_at DESC);
CREATE INDEX IF NOT EXISTS idx_streams_track_recent ON public.streams(source, external_id, streamed_at DESC);

CREATE TABLE IF NOT EXISTS public.skips (
    id BIGSERIAL PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    source TEXT NOT NULL CHECK (source IN ('jiosaavn', 'local')),
    external_id TEXT NOT NULL,
    skipped_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_skips_user_recent ON public.skips(user_id, skipped_at DESC);

-- ── Wave Originals (Local Artist Uploads) ─────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.originals_tracks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    artist_user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    album_name TEXT NOT NULL DEFAULT '',
    genre TEXT NOT NULL DEFAULT '',
    language TEXT NOT NULL DEFAULT '',
    cover_url TEXT NOT NULL DEFAULT '',
    audio_url TEXT NOT NULL,
    duration_sec INTEGER NOT NULL DEFAULT 0 CHECK (duration_sec >= 0),
    explicit BOOLEAN NOT NULL DEFAULT FALSE,
    play_count BIGINT NOT NULL DEFAULT 0,
    is_published BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_originals_published ON public.originals_tracks(is_published, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_originals_artist ON public.originals_tracks(artist_user_id);

-- ── Persistent Home & Discovery Cache (Survives Deploys/Restarts) ─────────────
CREATE TABLE IF NOT EXISTS public.catalog_cache (
    cache_key TEXT PRIMARY KEY,
    payload JSONB NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_catalog_cache_expires ON public.catalog_cache(expires_at);

-- ── Row Level Security (Locked down by default; API connects via privileged DB/role) ──
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.liked_tracks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saved_playlists ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.followed_artists ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.playlists ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.playlist_tracks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.streams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.skips ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.originals_tracks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.catalog_cache ENABLE ROW LEVEL SECURITY;

-- Public read access for published Wave Originals (safe for client queries if ever used)
CREATE POLICY "originals_public_read"
    ON public.originals_tracks
    FOR SELECT
    TO anon, authenticated
    USING (is_published = TRUE);
