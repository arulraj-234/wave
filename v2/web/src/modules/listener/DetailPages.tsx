import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, BadgeCheck, Bookmark, Check, Pencil, Play, Trash2, UserPlus } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { apiRequest, getToken } from '../../shared/api';
import { MediaCard } from '../../shared/components/MediaCard';
import { EmptyState, ErrorState } from '../../shared/components/StateViews';
import { TrackRow } from '../../shared/components/TrackRow';
import type { AlbumDetail, ArtistDetail, ArtistSummary, PlaylistDetail, PlaylistSummary, Track } from '../../shared/types';
import { usePlayer } from '../player/PlayerContext';

export function ArtistDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { currentTrack, isPlaying, likedIds, playTrack, toggleLike } = usePlayer();
  const loggedIn = Boolean(getToken());

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['artist', id],
    queryFn: () => apiRequest<ArtistDetail>(`/v2/catalog/artists/${id}`),
    enabled: Boolean(id),
  });

  const followingQuery = useQuery({
    queryKey: ['library', 'following'],
    queryFn: () => apiRequest<{ artists: ArtistSummary[] }>('/v2/library/following'),
    enabled: loggedIn,
  });

  const isFollowing = Boolean(
    id && followingQuery.data?.artists.some((a) => a.id === id),
  );

  const followMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ following: boolean }>('/v2/library/following/toggle', {
        method: 'POST',
        body: JSON.stringify({
          source: data!.source || 'jiosaavn',
          external_id: data!.id,
          snapshot: {
            name: data!.name,
            image: data!.image,
            source: data!.source || 'jiosaavn',
          },
        }),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['library', 'following'] }),
  });

  if (isLoading) return <p className="text-sm text-brand-muted">Loading artist...</p>;
  if (isError || !data) return <ErrorState message="Couldn't load this artist." onRetry={() => refetch()} />;

  return (
    <div className="space-y-8 pb-28">
      <button onClick={() => navigate(-1)} className="inline-flex items-center gap-1.5 text-xs text-brand-muted hover:text-white">
        <ArrowLeft className="w-4 h-4" /> Back
      </button>

      <div className="flex flex-col sm:flex-row items-center sm:items-end gap-6">
        {data.image ? (
          <img src={data.image} alt={data.name} className="w-36 h-36 md:w-44 md:h-44 rounded-full object-cover shadow-2xl" />
        ) : (
          <div className="w-36 h-36 md:w-44 md:h-44 rounded-full bg-white/[0.06] border border-white/[0.1] flex items-center justify-center text-4xl font-black text-white/60 shadow-2xl">
            {data.name.slice(0, 1).toUpperCase()}
          </div>
        )}
        <div className="text-center sm:text-left min-w-0">
          <div className="inline-flex items-center gap-1.5 text-xs uppercase tracking-widest text-brand-muted font-semibold">
            {data.is_verified && <BadgeCheck className="w-4 h-4 text-sky-400" />}
            <span>{data.is_verified ? 'Verified Artist' : (data.role || 'Artist')}</span>
          </div>
          <h1 className="text-3xl md:text-5xl font-black tracking-tight mt-1">{data.name}</h1>
          {data.fan_count > 0 && (
            <p className="text-xs text-brand-muted mt-2">{data.fan_count.toLocaleString()} listeners</p>
          )}
          {data.bio && (
            <p className="text-xs text-brand-muted/90 mt-2 max-w-2xl line-clamp-3 leading-relaxed whitespace-pre-line">
              {data.bio}
            </p>
          )}
          <div className="mt-4 flex items-center justify-center sm:justify-start gap-2.5">
            {data.top_tracks.length > 0 && (
              <button
                onClick={() => playTrack(data.top_tracks[0], data.top_tracks)}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-white text-black text-xs font-bold hover:bg-white/90"
              >
                <Play className="w-4 h-4 fill-current" /> Play
              </button>
            )}
            <button
              onClick={() => (loggedIn ? followMutation.mutate() : navigate('/login'))}
              disabled={followMutation.isPending}
              className={`inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full text-xs font-bold border transition-colors ${
                isFollowing
                  ? 'bg-white/[0.12] border-white/25 text-white hover:bg-white/[0.18]'
                  : 'bg-transparent border-white/20 text-brand-primary hover:border-white/40 hover:text-white'
              }`}
            >
              {isFollowing ? <Check className="w-4 h-4" /> : <UserPlus className="w-4 h-4" />}
              {isFollowing ? 'Following' : 'Follow'}
            </button>
          </div>
        </div>
      </div>

      <section className="space-y-2">
        <h2 className="text-lg font-bold">Top Tracks</h2>
        {data.top_tracks.length ? (
          data.top_tracks.map((track, idx) => (
            <TrackRow
              key={track.id}
              track={track}
              index={idx}
              isActive={currentTrack?.id === track.id}
              isPlaying={isPlaying}
              isLiked={likedIds.has(`${track.source}:${track.id}`)}
              onPlay={() => playTrack(track, data.top_tracks)}
              onToggleLike={() => toggleLike(track)}
            />
          ))
        ) : (
          <EmptyState title="No top tracks returned for this artist" />
        )}
      </section>

      {data.top_albums.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-bold">Albums</h2>
          <div className="flex gap-3 overflow-x-auto no-scrollbar">
            {data.top_albums.map((al) => (
              <MediaCard key={al.id} title={al.title} subtitle={al.year || 'Album'} image={al.cover_url} onClick={() => navigate(`/album/${al.id}`)} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

export function AlbumDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { currentTrack, isPlaying, likedIds, playTrack, toggleLike } = usePlayer();

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['album', id],
    queryFn: () => apiRequest<AlbumDetail>(`/v2/catalog/albums/${id}`),
    enabled: Boolean(id),
  });

  if (isLoading) return <p className="text-sm text-brand-muted">Loading album...</p>;
  if (isError || !data) return <ErrorState message="Couldn't load this album." onRetry={() => refetch()} />;

  return (
    <div className="space-y-8 pb-28">
      <button onClick={() => navigate(-1)} className="inline-flex items-center gap-1.5 text-xs text-brand-muted hover:text-white">
        <ArrowLeft className="w-4 h-4" /> Back
      </button>

      <div className="flex flex-col sm:flex-row items-center sm:items-end gap-6">
        <img src={data.cover_url} alt={data.title} className="w-40 h-40 rounded-2xl object-cover shadow-2xl" />
        <div className="text-center sm:text-left">
          <p className="text-xs uppercase tracking-widest text-brand-muted font-semibold">Album</p>
          <h1 className="text-3xl md:text-4xl font-black tracking-tight mt-1">{data.title}</h1>
          <p className="text-sm text-brand-muted mt-1">{data.artist_name} {data.year ? `· ${data.year}` : ''}</p>
          {data.tracks.length > 0 && (
            <button
              onClick={() => playTrack(data.tracks[0], data.tracks)}
              className="mt-4 inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-white text-black text-xs font-bold"
            >
              <Play className="w-4 h-4 fill-current" /> Play Album
            </button>
          )}
        </div>
      </div>

      {data.tracks.length ? (
        <div className="space-y-1">
          {data.tracks.map((track, idx) => (
            <TrackRow
              key={track.id}
              track={track}
              index={idx}
              isActive={currentTrack?.id === track.id}
              isPlaying={isPlaying}
              isLiked={likedIds.has(`${track.source}:${track.id}`)}
              onPlay={() => playTrack(track, data.tracks)}
              onToggleLike={() => toggleLike(track)}
            />
          ))}
        </div>
      ) : (
        <EmptyState title="No tracks available in this album" actionLabel="Retry" onAction={() => refetch()} />
      )}
    </div>
  );
}

export function PlaylistDetailPage({ isLocal = false }: { isLocal?: boolean }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { currentTrack, isPlaying, likedIds, playTrack, toggleLike } = usePlayer();
  const loggedIn = Boolean(getToken());

  const endpoint = isLocal ? `/v2/library/playlists/${id}` : `/v2/catalog/playlists/${id}`;
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['playlist', isLocal ? 'local' : 'catalog', id],
    queryFn: () => apiRequest<PlaylistDetail>(endpoint),
    enabled: Boolean(id),
  });

  const savedQuery = useQuery({
    queryKey: ['library', 'playlists'],
    queryFn: () => apiRequest<{ owned: PlaylistSummary[]; saved: PlaylistSummary[] }>('/v2/library/playlists'),
    enabled: loggedIn && !isLocal,
  });

  const isSaved = Boolean(id && savedQuery.data?.saved.some((p) => p.id === id));

  const saveMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ saved: boolean }>('/v2/library/playlists/saved/toggle', {
        method: 'POST',
        body: JSON.stringify({
          source: data!.source || 'jiosaavn',
          external_id: data!.id,
          snapshot: {
            id: data!.id,
            source: data!.source || 'jiosaavn',
            title: data!.title,
            cover_url: data!.cover_url,
            song_count: data!.song_count,
          },
        }),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['library', 'playlists'] }),
  });

  const renameMutation = useMutation({
    mutationFn: (title: string) =>
      apiRequest(`/v2/library/playlists/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ title }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['playlist', 'local', id] });
      qc.invalidateQueries({ queryKey: ['library', 'playlists'] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => apiRequest(`/v2/library/playlists/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['library', 'playlists'] });
      navigate('/library', { replace: true });
    },
  });

  const removeTrackMutation = useMutation({
    mutationFn: (track: Track) =>
      apiRequest(`/v2/library/playlists/${id}/tracks?source=${encodeURIComponent(track.source)}&external_id=${encodeURIComponent(track.id)}`, {
        method: 'DELETE',
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['playlist', 'local', id] });
      qc.invalidateQueries({ queryKey: ['library', 'playlists'] });
    },
  });

  if (isLoading) return <p className="text-sm text-brand-muted">Loading playlist...</p>;
  if (isError || !data) return <ErrorState message="Couldn't load this playlist." onRetry={() => refetch()} />;

  return (
    <div className="space-y-8 pb-8">
      <button onClick={() => navigate(-1)} className="inline-flex items-center gap-1.5 text-xs text-brand-muted hover:text-white">
        <ArrowLeft className="w-4 h-4" /> Back
      </button>

      <div className="flex flex-col sm:flex-row items-center sm:items-end gap-6">
        {data.cover_url && (
          <img src={data.cover_url} alt={data.title} className="w-40 h-40 rounded-2xl object-cover shadow-2xl" />
        )}
        <div className="text-center sm:text-left">
          <p className="text-xs uppercase tracking-widest text-brand-muted font-semibold">
            {isLocal ? 'Your Playlist' : 'Playlist'}
          </p>
          <h1 className="text-3xl md:text-4xl font-black tracking-tight mt-1">{data.title}</h1>
          {data.description && <p className="text-sm text-brand-muted mt-1 max-w-lg">{data.description}</p>}
          <p className="text-xs text-brand-muted mt-1 font-mono">
            {data.tracks.length} {data.tracks.length === 1 ? 'track' : 'tracks'}
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center sm:justify-start gap-2.5">
            {data.tracks.length > 0 && (
              <button
                onClick={() => playTrack(data.tracks[0], data.tracks)}
                style={{ backgroundColor: 'rgb(var(--kepo-accent))' }}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full text-black text-xs font-bold hover:opacity-90"
              >
                <Play className="w-4 h-4 fill-current" /> Play
              </button>
            )}
            {!isLocal && (
              <button
                type="button"
                onClick={() => (loggedIn ? saveMutation.mutate() : navigate('/login'))}
                disabled={saveMutation.isPending}
                className={`inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full text-xs font-bold border transition-colors ${
                  isSaved
                    ? 'bg-white/[0.12] border-white/25 text-white'
                    : 'border-white/20 text-brand-primary hover:border-white/40 hover:text-white'
                }`}
              >
                <Bookmark className={`w-3.5 h-3.5 ${isSaved ? 'fill-current' : ''}`} />
                {isSaved ? 'Saved' : 'Save'}
              </button>
            )}
            {isLocal && data.is_user_owned && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    const next = prompt('Rename playlist:', data.title);
                    if (next?.trim() && next.trim() !== data.title) {
                      renameMutation.mutate(next.trim());
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full text-xs font-bold border border-white/20 text-brand-primary hover:border-white/40 hover:text-white"
                >
                  <Pencil className="w-3.5 h-3.5" /> Rename
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (confirm(`Delete "${data.title}"?`)) {
                      deleteMutation.mutate();
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full text-xs font-bold border border-red-500/30 text-red-300 hover:bg-red-500/10"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Delete
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {data.tracks.length ? (
        <div className="space-y-1">
          {data.tracks.map((track, idx) => (
            <TrackRow
              key={`${track.source}:${track.id}`}
              track={track}
              index={idx}
              isActive={currentTrack?.id === track.id && currentTrack?.source === track.source}
              isPlaying={isPlaying}
              isLiked={likedIds.has(`${track.source}:${track.id}`)}
              onPlay={() => playTrack(track, data.tracks)}
              onToggleLike={() => toggleLike(track)}
              onRemove={isLocal && data.is_user_owned ? () => removeTrackMutation.mutate(track) : undefined}
            />
          ))}
        </div>
      ) : (
        <EmptyState
          title={isLocal ? 'This playlist is empty' : "Couldn't load tracks"}
          description={isLocal ? 'Search for tracks to start building your playlist.' : 'The upstream playlist returned no playable tracks right now.'}
          actionLabel={isLocal ? 'Search tracks' : 'Retry'}
          onAction={() => (isLocal ? navigate('/search') : refetch())}
        />
      )}
    </div>
  );
}
