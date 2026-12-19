import { useQuery } from '@tanstack/react-query';
import { Clock, Play, Search as SearchIcon, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiRequest } from '../../shared/api';
import { MediaCard } from '../../shared/components/MediaCard';
import { SpotlightCard } from '../../shared/components/Effects';
import { EmptyState, ErrorState } from '../../shared/components/StateViews';
import { TrackRow } from '../../shared/components/TrackRow';
import type { SearchResults } from '../../shared/types';
import { usePlayer } from '../player/PlayerContext';

type SearchTab = 'all' | 'tracks' | 'artists' | 'albums' | 'playlists';

const TABS: { id: SearchTab; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'tracks', label: 'Tracks' },
  { id: 'artists', label: 'Artists' },
  { id: 'albums', label: 'Albums' },
  { id: 'playlists', label: 'Playlists' },
];

const BROWSE_CATEGORIES = [
  { label: 'Bollywood', query: 'bollywood hits', tint: 'rgba(244, 143, 139, 0.16)', border: 'rgba(244, 143, 139, 0.28)' },
  { label: 'Pop', query: 'top pop hits', tint: 'rgba(125, 211, 252, 0.15)', border: 'rgba(125, 211, 252, 0.28)' },
  { label: 'Indie', query: 'indian indie', tint: 'rgba(184, 233, 134, 0.15)', border: 'rgba(184, 233, 134, 0.28)' },
  { label: 'Hip-Hop', query: 'hip hop rap', tint: 'rgba(251, 191, 108, 0.15)', border: 'rgba(251, 191, 108, 0.28)' },
  { label: 'Lo-Fi & Chill', query: 'lofi chill beats', tint: 'rgba(196, 181, 253, 0.16)', border: 'rgba(196, 181, 253, 0.28)' },
  { label: 'Punjabi', query: 'punjabi hits', tint: 'rgba(94, 234, 212, 0.15)', border: 'rgba(94, 234, 212, 0.28)' },
  { label: 'K-Pop', query: 'k-pop hits', tint: 'rgba(251, 113, 133, 0.15)', border: 'rgba(251, 113, 133, 0.28)' },
  { label: 'Workout', query: 'workout energy', tint: 'rgba(253, 186, 116, 0.15)', border: 'rgba(253, 186, 116, 0.28)' },
];

const RECENT_KEY = 'kepo_recent_searches';

function readRecentSearches(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.slice(0, 8) : [];
  } catch {
    return [];
  }
}

export function SearchPage() {
  const navigate = useNavigate();
  const { currentTrack, isPlaying, likedIds, playTrack, toggleLike } = usePlayer();
  const [input, setInput] = useState('');
  const [debounced, setDebounced] = useState('');
  const [tab, setTab] = useState<SearchTab>('all');
  const [recentSearches, setRecentSearches] = useState<string[]>(() => readRecentSearches());

  useEffect(() => {
    const t = setTimeout(() => setDebounced(input.trim()), 280);
    return () => clearTimeout(t);
  }, [input]);

  // Save valid queries to recent searches
  useEffect(() => {
    if (debounced.length < 2) return;
    setRecentSearches((prev) => {
      const next = [debounced, ...prev.filter((q) => q.toLowerCase() !== debounced.toLowerCase())].slice(0, 8);
      try {
        localStorage.setItem(RECENT_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, [debounced]);

  const removeRecent = (q: string) => {
    setRecentSearches((prev) => {
      const next = prev.filter((item) => item !== q);
      localStorage.setItem(RECENT_KEY, JSON.stringify(next));
      return next;
    });
  };

  const clearRecent = () => {
    setRecentSearches([]);
    localStorage.removeItem(RECENT_KEY);
  };

  const { data, isFetching, isError, refetch } = useQuery({
    queryKey: ['search', debounced, tab],
    queryFn: () =>
      apiRequest<SearchResults>(`/v2/catalog/search?q=${encodeURIComponent(debounced)}&type=${tab}&limit=25`),
    enabled: debounced.length >= 2,
  });

  const tracks = data?.tracks ?? [];
  const artists = data?.artists ?? [];
  const albums = data?.albums ?? [];
  const playlists = data?.playlists ?? [];
  const topResult = data?.top_result;

  const hasAny = tracks.length > 0 || artists.length > 0 || albums.length > 0 || playlists.length > 0;

  return (
    <div className="space-y-6 pb-8">
      {/* Search Bar + Filter Tabs */}
      <div className="space-y-3">
        <div className="relative max-w-xl">
          <SearchIcon className="w-4 h-4 text-brand-muted absolute left-4 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="What do you want to listen to?"
            autoFocus
            className="w-full bg-white/[0.06] border border-white/[0.09] rounded-full py-3 pl-11 pr-10 text-sm outline-none focus:border-white/25 transition-colors"
          />
          {input && (
            <button
              type="button"
              onClick={() => setInput('')}
              className="absolute right-3.5 top-1/2 -translate-y-1/2 p-1 rounded-full text-brand-muted hover:text-white"
              aria-label="Clear search"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {debounced.length >= 2 && (
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
            {TABS.map((t) => {
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  style={
                    active
                      ? { backgroundColor: 'rgb(var(--kepo-accent))', color: '#0a0a0a' }
                      : undefined
                  }
                  className={`px-3.5 py-1.5 rounded-full text-xs font-semibold shrink-0 transition-colors ${
                    active ? '' : 'bg-white/[0.06] text-brand-primary hover:bg-white/[0.12]'
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Empty Query: Recent Searches + Browse Genres */}
      {debounced.length < 2 ? (
        <div className="space-y-8">
          {recentSearches.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold uppercase tracking-wider text-brand-muted">Recent Searches</h2>
                <button
                  type="button"
                  onClick={clearRecent}
                  className="text-xs text-brand-muted hover:text-white font-semibold"
                >
                  Clear all
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {recentSearches.map((q) => (
                  <div
                    key={q}
                    className="inline-flex items-center gap-1.5 pl-3 pr-1.5 py-1.5 rounded-full bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.07] text-xs font-medium"
                  >
                    <button
                      type="button"
                      onClick={() => setInput(q)}
                      className="inline-flex items-center gap-1.5 text-brand-primary hover:text-white"
                    >
                      <Clock className="w-3 h-3 text-brand-muted" />
                      {q}
                    </button>
                    <button
                      type="button"
                      onClick={() => removeRecent(q)}
                      className="p-0.5 rounded-full text-brand-muted hover:text-white"
                      aria-label={`Remove ${q}`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="space-y-3">
            <h2 className="text-lg font-bold tracking-tight">Browse Vibes &amp; Genres</h2>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {BROWSE_CATEGORIES.map((cat) => (
                <SpotlightCard
                  key={cat.label}
                  onClick={() => {
                    setTab('all');
                    setInput(cat.query);
                  }}
                  style={{ backgroundColor: cat.tint, borderColor: cat.border }}
                  className="h-24 rounded-2xl border p-4 text-left flex flex-col justify-between hover:scale-[1.01] transition-transform cursor-pointer"
                >
                  <span className="relative z-10 font-bold text-sm md:text-base text-white">{cat.label}</span>
                  <span className="relative z-10 font-mono text-[10px] uppercase tracking-wider text-white/60">Explore</span>
                </SpotlightCard>
              ))}
            </div>
          </section>
        </div>
      ) : isError ? (
        <ErrorState message="Search failed. Please try again." onRetry={() => refetch()} />
      ) : isFetching && !data ? (
        <div className="space-y-3 animate-pulse">
          <div className="h-36 rounded-2xl bg-white/[0.04]" />
          <div className="h-14 rounded-xl bg-white/[0.04]" />
          <div className="h-14 rounded-xl bg-white/[0.04]" />
        </div>
      ) : (
        <div className="space-y-8">
          {/* Spotify-style Top Result + Top 4 Songs */}
          {tab === 'all' && (topResult || tracks.length > 0) && (
            <section className="grid grid-cols-1 lg:grid-cols-5 gap-6">
              {topResult && (
                <div className="lg:col-span-2 space-y-3">
                  <h2 className="text-lg font-bold">Top Result</h2>
                  <div
                    onClick={() => {
                      if (topResult.kind === 'artist') navigate(`/artist/${topResult.item.id}`);
                      else if (topResult.kind === 'album') navigate(`/album/${topResult.item.id}`);
                      else playTrack(topResult.item, tracks);
                    }}
                    className="border-beam group relative p-5 rounded-2xl bg-brand-surface/90 hover:bg-white/[0.06] border border-white/[0.07] cursor-pointer transition-colors space-y-4 animate-blur-fade"
                  >
                    <img
                      src={topResult.kind === 'artist' ? topResult.item.image : topResult.item.cover_url}
                      alt={topResult.kind === 'artist' ? topResult.item.name : topResult.item.title}
                      className={`w-24 h-24 object-cover shadow-xl bg-white/[0.05] ${
                        topResult.kind === 'artist' ? 'rounded-full' : 'rounded-xl'
                      }`}
                    />
                    <div>
                      <h3 className="text-2xl font-black tracking-tight truncate text-white">
                        {topResult.kind === 'artist' ? topResult.item.name : topResult.item.title}
                      </h3>
                      <div className="flex items-center gap-2 mt-1.5">
                        <span className="px-2 py-0.5 rounded-full bg-white/[0.08] font-mono text-[10px] uppercase tracking-wider text-brand-primary">
                          {topResult.kind}
                        </span>
                        {topResult.kind !== 'artist' && (
                          <span className="text-xs text-brand-muted truncate">{topResult.item.artist_name}</span>
                        )}
                      </div>
                    </div>
                    {topResult.kind === 'track' && (
                      <span
                        style={{ backgroundColor: 'rgb(var(--kepo-accent))' }}
                        className="absolute bottom-5 right-5 w-11 h-11 rounded-full text-black flex items-center justify-center shadow-xl opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 transition-all"
                      >
                        <Play className="w-5 h-5 fill-current ml-0.5" />
                      </span>
                    )}
                  </div>
                </div>
              )}

              {tracks.length > 0 && (
                <div className={`${topResult ? 'lg:col-span-3' : 'lg:col-span-5'} space-y-3`}>
                  <h2 className="text-lg font-bold">Songs</h2>
                  <div className="space-y-1">
                    {tracks.slice(0, 4).map((track) => (
                      <TrackRow
                        key={track.id}
                        track={track}
                        isActive={currentTrack?.id === track.id}
                        isPlaying={isPlaying}
                        isLiked={likedIds.has(`${track.source}:${track.id}`)}
                        onPlay={() => playTrack(track, tracks)}
                        onToggleLike={() => toggleLike(track)}
                      />
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Tracks tab (or full list) */}
          {tab === 'tracks' && tracks.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-lg font-bold">Tracks</h2>
              {tracks.map((track, idx) => (
                <TrackRow
                  key={track.id}
                  track={track}
                  index={idx}
                  isActive={currentTrack?.id === track.id}
                  isPlaying={isPlaying}
                  isLiked={likedIds.has(`${track.source}:${track.id}`)}
                  onPlay={() => playTrack(track, tracks)}
                  onToggleLike={() => toggleLike(track)}
                />
              ))}
            </section>
          )}

          {artists.length > 0 && (tab === 'all' || tab === 'artists') && (
            <section className="space-y-3">
              <h2 className="text-lg font-bold">Artists</h2>
              <div className={tab === 'artists' ? 'grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-3' : 'flex gap-3 overflow-x-auto no-scrollbar'}>
                {artists.map((a) => (
                  <MediaCard key={a.id} title={a.name} subtitle="Artist" image={a.image} round onClick={() => navigate(`/artist/${a.id}`)} />
                ))}
              </div>
            </section>
          )}

          {albums.length > 0 && (tab === 'all' || tab === 'albums') && (
            <section className="space-y-3">
              <h2 className="text-lg font-bold">Albums</h2>
              <div className={tab === 'albums' ? 'grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-3' : 'flex gap-3 overflow-x-auto no-scrollbar'}>
                {albums.map((al) => (
                  <MediaCard
                    key={al.id}
                    title={al.title}
                    subtitle={al.artist_name || 'Album'}
                    image={al.cover_url}
                    onClick={() => navigate(`/album/${al.id}`)}
                  />
                ))}
              </div>
            </section>
          )}

          {playlists.length > 0 && (tab === 'all' || tab === 'playlists') && (
            <section className="space-y-3">
              <h2 className="text-lg font-bold">Playlists</h2>
              <div className={tab === 'playlists' ? 'grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-3' : 'flex gap-3 overflow-x-auto no-scrollbar'}>
                {playlists.map((pl) => (
                  <MediaCard
                    key={pl.id}
                    title={pl.title}
                    subtitle={pl.song_count ? `${pl.song_count} tracks` : 'Playlist'}
                    image={pl.cover_url}
                    onClick={() => navigate(`/playlist/${pl.id}`)}
                  />
                ))}
              </div>
            </section>
          )}

          {data && !hasAny && (
            <EmptyState title={`No results for "${debounced}"`} description="Try another song title, artist, or vibe." />
          )}
        </div>
      )}
    </div>
  );
}
