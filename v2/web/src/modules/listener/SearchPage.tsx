import { useQuery } from '@tanstack/react-query';
import { Search as SearchIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiRequest } from '../../shared/api';
import { MediaCard } from '../../shared/components/MediaCard';
import { EmptyState, ErrorState } from '../../shared/components/StateViews';
import { TrackRow } from '../../shared/components/TrackRow';
import type { SearchResults } from '../../shared/types';
import { usePlayer } from '../player/PlayerContext';

export function SearchPage() {
  const navigate = useNavigate();
  const { currentTrack, isPlaying, likedIds, playTrack, toggleLike } = usePlayer();
  const [input, setInput] = useState('');
  const [debounced, setDebounced] = useState('');

  useEffect(() => {
    const t = setTimeout(() => setDebounced(input.trim()), 300);
    return () => clearTimeout(t);
  }, [input]);

  const { data, isFetching, isError, refetch } = useQuery({
    queryKey: ['search', debounced],
    queryFn: () => apiRequest<SearchResults>(`/v2/catalog/search?q=${encodeURIComponent(debounced)}&type=all`),
    enabled: debounced.length >= 2,
  });

  return (
    <div className="space-y-8 pb-28">
      <div className="relative max-w-xl">
        <SearchIcon className="w-4 h-4 text-brand-muted absolute left-4 top-1/2 -translate-y-1/2" />
        <input
          type="search"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Search songs, artists, albums, playlists..."
          autoFocus
          className="w-full bg-white/[0.06] border border-white/[0.08] rounded-full py-3 pl-11 pr-5 text-sm outline-none focus:border-white/25 transition-colors"
        />
      </div>

      {debounced.length < 2 ? (
        <EmptyState title="Search Kepo" description="Type at least 2 characters to search tracks, artists, albums, and playlists." />
      ) : isError ? (
        <ErrorState message="Search failed. Please try again." onRetry={() => refetch()} />
      ) : isFetching && !data ? (
        <p className="text-sm text-brand-muted">Searching...</p>
      ) : (
        <div className="space-y-8">
          {data?.tracks?.length ? (
            <section className="space-y-2">
              <h2 className="text-lg font-bold">Tracks</h2>
              {data.tracks.map((track) => (
                <TrackRow
                  key={track.id}
                  track={track}
                  isActive={currentTrack?.id === track.id}
                  isPlaying={isPlaying}
                  isLiked={likedIds.has(`${track.source}:${track.id}`)}
                  onPlay={() => playTrack(track, data.tracks)}
                  onToggleLike={() => toggleLike(track)}
                />
              ))}
            </section>
          ) : null}

          {data?.artists?.length ? (
            <section className="space-y-3">
              <h2 className="text-lg font-bold">Artists</h2>
              <div className="flex gap-3 overflow-x-auto no-scrollbar">
                {data.artists.map((a) => (
                  <MediaCard key={a.id} title={a.name} subtitle="Artist" image={a.image} round onClick={() => navigate(`/artist/${a.id}`)} />
                ))}
              </div>
            </section>
          ) : null}

          {data?.playlists?.length ? (
            <section className="space-y-3">
              <h2 className="text-lg font-bold">Playlists</h2>
              <div className="flex gap-3 overflow-x-auto no-scrollbar">
                {data.playlists.map((pl) => (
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
          ) : null}

          {data?.albums?.length ? (
            <section className="space-y-3">
              <h2 className="text-lg font-bold">Albums</h2>
              <div className="flex gap-3 overflow-x-auto no-scrollbar">
                {data.albums.map((al) => (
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
          ) : null}

          {data && !data.tracks?.length && !data.artists?.length && !data.albums?.length && !data.playlists?.length && (
            <EmptyState title={`No results for "${debounced}"`} description="Try another song title or artist name." />
          )}
        </div>
      )}
    </div>
  );
}
