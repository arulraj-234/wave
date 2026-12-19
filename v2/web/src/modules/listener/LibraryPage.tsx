import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BarChart3, Plus } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { apiRequest, getToken } from '../../shared/api';
import { MediaCard } from '../../shared/components/MediaCard';
import { EmptyState, ErrorState } from '../../shared/components/StateViews';
import { TrackRow } from '../../shared/components/TrackRow';
import type { ArtistSummary, PlaylistSummary, Track } from '../../shared/types';
import { usePlayer } from '../player/PlayerContext';

export function LibraryPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { currentTrack, isPlaying, likedIds, playTrack, toggleLike } = usePlayer();
  const loggedIn = Boolean(getToken());

  const likesQuery = useQuery({
    queryKey: ['library', 'likes'],
    queryFn: () => apiRequest<{ tracks: Track[] }>('/v2/library/likes'),
    enabled: loggedIn,
  });

  const playlistsQuery = useQuery({
    queryKey: ['library', 'playlists'],
    queryFn: () => apiRequest<{ owned: PlaylistSummary[]; saved: PlaylistSummary[] }>('/v2/library/playlists'),
    enabled: loggedIn,
  });

  const followingQuery = useQuery({
    queryKey: ['library', 'following'],
    queryFn: () => apiRequest<{ artists: ArtistSummary[] }>('/v2/library/following'),
    enabled: loggedIn,
  });

  const createPlaylist = useMutation({
    mutationFn: (title: string) =>
      apiRequest('/v2/library/playlists', {
        method: 'POST',
        body: JSON.stringify({ title }),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['library', 'playlists'] }),
  });

  if (!loggedIn) {
    return (
      <EmptyState
        title="Sign in to save your library"
        description="Like tracks, create playlists, and follow artists across web and mobile."
        actionLabel="Sign in"
        onAction={() => navigate('/login')}
      />
    );
  }

  return (
    <div className="space-y-10 pb-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl md:text-3xl font-black tracking-tight">Library</h1>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => navigate('/stats')}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-white/[0.07] hover:bg-white/[0.12] text-white text-xs font-semibold transition-colors"
          >
            <BarChart3 className="w-4 h-4" />
            Stats
          </button>
          <button
            type="button"
            onClick={() => {
              const name = prompt('Playlist name');
              if (name?.trim()) createPlaylist.mutate(name.trim());
            }}
            style={{ backgroundColor: 'rgb(var(--kepo-accent))' }}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-black text-xs font-bold hover:opacity-90"
          >
            <Plus className="w-4 h-4" />
            New Playlist
          </button>
        </div>
      </div>

      {/* Your Playlists (0, 1, 2+ tracks always shown) */}
      <section className="space-y-3">
        <h2 className="text-lg font-bold">Your Playlists</h2>
        {playlistsQuery.isError ? (
          <ErrorState onRetry={() => playlistsQuery.refetch()} />
        ) : playlistsQuery.data?.owned.length ? (
          <div className="flex gap-3 overflow-x-auto no-scrollbar">
            {playlistsQuery.data.owned.map((pl) => (
              <MediaCard
                key={pl.id}
                title={pl.title}
                subtitle={`${pl.song_count} ${pl.song_count === 1 ? 'track' : 'tracks'}`}
                image={pl.cover_url}
                onClick={() => navigate(`/library/playlist/${pl.id}`)}
              />
            ))}
          </div>
        ) : (
          <EmptyState title="No playlists yet" description="Create your first playlist — even 1 or 2 tracks works." />
        )}
      </section>

      {/* Saved External Playlists */}
      {Boolean(playlistsQuery.data?.saved.length) && (
        <section className="space-y-3">
          <h2 className="text-lg font-bold">Saved Playlists</h2>
          <div className="flex gap-3 overflow-x-auto no-scrollbar">
            {playlistsQuery.data!.saved.map((pl) => (
              <MediaCard
                key={`${pl.source}:${pl.id}`}
                title={pl.title}
                subtitle={pl.song_count ? `${pl.song_count} tracks` : 'Saved'}
                image={pl.cover_url}
                onClick={() => navigate(`/playlist/${pl.id}`)}
              />
            ))}
          </div>
        </section>
      )}

      {/* Followed Artists */}
      <section className="space-y-3">
        <h2 className="text-lg font-bold">Following</h2>
        {followingQuery.data?.artists.length ? (
          <div className="flex gap-3 overflow-x-auto no-scrollbar">
            {followingQuery.data.artists.map((a) => (
              <MediaCard key={a.id} title={a.name} subtitle="Artist" image={a.image} round onClick={() => navigate(`/artist/${a.id}`)} />
            ))}
          </div>
        ) : (
          <EmptyState title="You aren't following any artists yet" description="Tap any artist from Home or Search to follow them." />
        )}
      </section>

      {/* Liked Tracks */}
      <section className="space-y-3">
        <h2 className="text-lg font-bold">Liked Tracks</h2>
        {likesQuery.isError ? (
          <ErrorState onRetry={() => likesQuery.refetch()} />
        ) : likesQuery.data?.tracks.length ? (
          <div className="space-y-1">
            {likesQuery.data.tracks.map((track, idx) => (
              <TrackRow
                key={`${track.source}:${track.id}`}
                track={track}
                index={idx}
                isActive={currentTrack?.id === track.id && currentTrack?.source === track.source}
                isPlaying={isPlaying}
                isLiked={likedIds.has(`${track.source}:${track.id}`)}
                onPlay={() => playTrack(track, likesQuery.data!.tracks)}
                onToggleLike={() => toggleLike(track)}
              />
            ))}
          </div>
        ) : (
          <EmptyState title="No liked tracks yet" description="Tap the heart icon on any track to save it here." />
        )}
      </section>
    </div>
  );
}
