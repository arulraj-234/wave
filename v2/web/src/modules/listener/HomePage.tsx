import { useQuery } from '@tanstack/react-query';
import { Play } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiRequest, getToken } from '../../shared/api';
import { MediaCard } from '../../shared/components/MediaCard';
import { SpotlightCard } from '../../shared/components/Effects';
import { EmptyState, ErrorState, ShelfSkeleton } from '../../shared/components/StateViews';
import { TrackRow } from '../../shared/components/TrackRow';
import type { ArtistSummary, HomeFeed, Track, User } from '../../shared/types';
import { usePlayer } from '../player/PlayerContext';

const MOODS = [
  { id: '', label: 'All' },
  { id: 'chill', label: 'Chill' },
  { id: 'workout', label: 'Workout' },
  { id: 'late night', label: 'Late Night' },
  { id: 'focus', label: 'Focus' },
  { id: 'party', label: 'Party' },
  { id: 'acoustic', label: 'Acoustic' },
];

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

function getStoredFirstName(): string {
  try {
    const raw = localStorage.getItem('kepo_user');
    if (!raw) return '';
    const u = JSON.parse(raw) as Partial<User>;
    return u.first_name?.trim() || u.username?.trim() || '';
  } catch {
    return '';
  }
}

export function HomePage() {
  const navigate = useNavigate();
  const { currentTrack, isPlaying, likedIds, playTrack, toggleLike } = usePlayer();
  const [mood, setMood] = useState('');
  const loggedIn = Boolean(getToken());
  const firstName = getStoredFirstName();

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['home', mood],
    queryFn: () =>
      apiRequest<HomeFeed>(mood ? `/v2/catalog/home?mood=${encodeURIComponent(mood)}` : '/v2/catalog/home'),
  });

  const recentQuery = useQuery({
    queryKey: ['playback', 'recent'],
    queryFn: () => apiRequest<{ tracks: Track[] }>('/v2/playback/recent'),
    enabled: loggedIn,
  });

  const followingQuery = useQuery({
    queryKey: ['library', 'following'],
    queryFn: () => apiRequest<{ artists: ArtistSummary[] }>('/v2/library/following'),
    enabled: loggedIn,
  });

  const recentTracks = recentQuery.data?.tracks ?? [];

  // Merge followed artists + featured discovery artists without duplicates
  const artistsShelf = useMemo(() => {
    const merged: ArtistSummary[] = [];
    const seen = new Set<string>();
    for (const a of [...(followingQuery.data?.artists ?? []), ...(data?.featured_artists ?? [])]) {
      if (!a.id || seen.has(a.id)) continue;
      seen.add(a.id);
      merged.push(a);
    }
    return merged.slice(0, 12);
  }, [followingQuery.data?.artists, data?.featured_artists]);

  // 2x3 "Jump Back In" quick-pick items (recent tracks first, fallback to personalized mixes + playlists + trending)
  const quickPicks = useMemo(() => {
    const items: { key: string; title: string; subtitle: string; image: string; onClick: () => void }[] = [];
    const seen = new Set<string>();

    for (const t of recentTracks) {
      if (items.length >= 6) break;
      const k = `track:${t.id}`;
      if (seen.has(k)) continue;
      seen.add(k);
      items.push({
        key: k,
        title: t.title,
        subtitle: t.artist_name || 'Recent',
        image: t.cover_url,
        onClick: () => playTrack(t, recentTracks),
      });
    }

    if (items.length < 6 && data) {
      for (const m of data.mixes) {
        if (items.length >= 6 || !m.tracks.length) break;
        const k = `mix:${m.key}`;
        if (seen.has(k)) continue;
        seen.add(k);
        items.push({
          key: k,
          title: m.title,
          subtitle: `${m.tracks.length} tracks`,
          image: m.tracks[0].cover_url,
          onClick: () => playTrack(m.tracks[0], m.tracks),
        });
      }
      for (const pl of data.featured_playlists) {
        if (items.length >= 6) break;
        const k = `pl:${pl.id}`;
        if (seen.has(k)) continue;
        seen.add(k);
        items.push({
          key: k,
          title: pl.title,
          subtitle: 'Playlist',
          image: pl.cover_url,
          onClick: () => navigate(`/playlist/${pl.id}`),
        });
      }
      for (const t of data.trending_tracks) {
        if (items.length >= 6) break;
        const k = `track:${t.id}`;
        if (seen.has(k)) continue;
        seen.add(k);
        items.push({
          key: k,
          title: t.title,
          subtitle: t.artist_name || 'Track',
          image: t.cover_url,
          onClick: () => playTrack(t, data.trending_tracks),
        });
      }
    }
    return items;
  }, [recentTracks, data, navigate, playTrack]);

  if (isError) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl md:text-3xl font-black tracking-tight">{getGreeting()}</h1>
        <ErrorState message="Couldn't load your home feed." onRetry={() => refetch()} />
      </div>
    );
  }

  return (
    <div className="space-y-9 pb-8">
      {/* Greeting + Mood Filter Pills */}
      <header className="space-y-4 animate-blur-fade">
        <div className="flex items-end justify-between gap-4">
          <h1 className="text-2xl md:text-3xl font-black tracking-tight">
            {getGreeting()}
            {firstName ? `, ${firstName}` : ''}
          </h1>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
          {MOODS.map((m) => {
            const active = mood === m.id;
            return (
              <button
                key={m.id || 'all'}
                type="button"
                onClick={() => setMood(m.id)}
                style={
                  active
                    ? { backgroundColor: 'rgb(var(--kepo-accent))', color: '#0a0a0a' }
                    : undefined
                }
                className={`px-3.5 py-1.5 rounded-full text-xs font-semibold shrink-0 transition-colors cursor-pointer ${
                  active ? '' : 'bg-white/[0.06] text-brand-primary hover:bg-white/[0.12]'
                }`}
              >
                {m.label}
              </button>
            );
          })}
        </div>
      </header>

      {/* Jump Back In (2x3 Quick-Pick Grid) */}
      {quickPicks.length > 0 && !mood && (
        <section className="grid grid-cols-2 lg:grid-cols-3 gap-2.5">
          {quickPicks.map((item) => (
            <SpotlightCard
              key={item.key}
              onClick={item.onClick}
              className="group flex items-center gap-3 pr-3 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.06] text-left transition-colors cursor-pointer"
            >
              <img
                src={item.image}
                alt={item.title}
                loading="lazy"
                decoding="async"
                className="w-14 h-14 object-cover bg-white/[0.06] shrink-0"
              />
              <div className="relative z-10 min-w-0 flex-1">
                <p className="text-xs md:text-sm font-semibold truncate text-white">{item.title}</p>
                <p className="text-[10px] text-brand-muted truncate">{item.subtitle}</p>
              </div>
              <span
                style={{ backgroundColor: 'rgb(var(--kepo-accent))' }}
                className="relative z-10 hidden sm:flex w-8 h-8 rounded-full text-black items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity shrink-0 shadow-md"
              >
                <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
              </span>
            </SpotlightCard>
          ))}
        </section>
      )}

      {/* Personalized Mixes (Artist & Genre Mixes built from user choices) */}
      {data?.mixes.map((mix) => (
        <section key={mix.key} className="space-y-3">
          <div className="flex items-end justify-between gap-2">
            <h2 className="text-lg font-bold tracking-tight">{mix.title}</h2>
            <span className="text-[10px] uppercase tracking-widest text-brand-muted font-semibold">
              {mix.type === 'artist' ? 'Artist Mix' : mix.type === 'mood' ? 'Mood Mix' : 'Made For You'}
            </span>
          </div>
          <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
            {mix.tracks.map((track) => (
              <MediaCard
                key={`${mix.key}:${track.id}`}
                title={track.title}
                subtitle={track.artist_name}
                image={track.cover_url}
                onClick={() => playTrack(track, mix.tracks)}
              />
            ))}
          </div>
        </section>
      ))}

      {/* Artists */}
      <section className="space-y-3">
        <h2 className="text-lg font-bold tracking-tight">{loggedIn && followingQuery.data?.artists?.length ? 'Your Artists' : 'Artists'}</h2>
        {isLoading ? (
          <ShelfSkeleton round />
        ) : artistsShelf.length ? (
          <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
            {artistsShelf.map((artist) => (
              <MediaCard
                key={artist.id}
                title={artist.name}
                subtitle="Artist"
                image={artist.image}
                round
                onClick={() => navigate(`/artist/${artist.id}`)}
              />
            ))}
          </div>
        ) : (
          <EmptyState title="No artists available right now" description="Try searching for your favorite artists." />
        )}
      </section>

      {/* Trending Tracks */}
      <section className="space-y-3">
        <h2 className="text-lg font-bold tracking-tight">Trending Now</h2>
        {isLoading ? (
          <div className="space-y-2 animate-pulse">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-14 rounded-xl bg-white/[0.04]" />
            ))}
          </div>
        ) : data?.trending_tracks.length ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-1">
            {data.trending_tracks.slice(0, 10).map((track, idx) => (
              <TrackRow
                key={`${track.source}:${track.id}`}
                track={track}
                index={idx}
                isActive={currentTrack?.id === track.id && currentTrack?.source === track.source}
                isPlaying={isPlaying}
                isLiked={likedIds.has(`${track.source}:${track.id}`)}
                onPlay={() => playTrack(track, data.trending_tracks)}
                onToggleLike={() => toggleLike(track)}
              />
            ))}
          </div>
        ) : (
          <EmptyState title="No trending tracks right now" />
        )}
      </section>

      {/* Featured Playlists */}
      <section className="space-y-3">
        <h2 className="text-lg font-bold tracking-tight">
          {mood ? `${mood.charAt(0).toUpperCase() + mood.slice(1)} Playlists` : 'Featured Playlists'}
        </h2>
        {isLoading ? (
          <ShelfSkeleton />
        ) : data?.featured_playlists.length ? (
          <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
            {data.featured_playlists.map((pl) => (
              <MediaCard
                key={pl.id}
                title={pl.title}
                subtitle={pl.song_count ? `${pl.song_count} tracks` : 'Playlist'}
                image={pl.cover_url}
                onClick={() => navigate(`/playlist/${pl.id}`)}
              />
            ))}
          </div>
        ) : (
          <EmptyState title="No playlists loaded" description="Check back shortly or search for playlists." />
        )}
      </section>

      {/* New Releases */}
      {(!isLoading && data?.new_releases.length ? true : isLoading) && (
        <section className="space-y-3">
          <h2 className="text-lg font-bold tracking-tight">New Releases</h2>
          {isLoading ? (
            <ShelfSkeleton />
          ) : (
            <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
              {data!.new_releases.map((album) => (
                <MediaCard
                  key={album.id}
                  title={album.title}
                  subtitle={album.artist_name || album.year || 'Album'}
                  image={album.cover_url}
                  onClick={() => navigate(`/album/${album.id}`)}
                />
              ))}
            </div>
          )}
        </section>
      )}

      {/* Recently Played */}
      {recentTracks.length > 0 && !mood && (
        <section className="space-y-3">
          <h2 className="text-lg font-bold tracking-tight">Recently Played</h2>
          <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
            {recentTracks.slice(0, 12).map((track) => (
              <MediaCard
                key={`recent:${track.source}:${track.id}`}
                title={track.title}
                subtitle={track.artist_name}
                image={track.cover_url}
                onClick={() => playTrack(track, recentTracks)}
              />
            ))}
          </div>
        </section>
      )}

      {/* Kepo Originals — local artist uploads shown only when non-empty */}
      {Boolean(data?.originals.length) && !mood && (
        <section className="space-y-3">
          <h2 className="text-lg font-bold tracking-tight">Kepo Originals</h2>
          <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
            {data!.originals.map((track) => (
              <MediaCard
                key={track.id}
                title={track.title}
                subtitle={track.artist_name}
                image={track.cover_url}
                onClick={() => playTrack(track, data!.originals)}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
