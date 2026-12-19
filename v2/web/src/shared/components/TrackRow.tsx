import { Check, CornerDownRight, Heart, ListPlus, Music, Pause, Play, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest, formatDuration, getToken } from '../api';
import type { PlaylistSummary, Track } from '../types';
import { usePlayer } from '../../modules/player/PlayerContext';
import { EqualizerBars } from './EqualizerBars';

export function TrackRow({
  track,
  index,
  isActive,
  isPlaying,
  isLiked,
  onPlay,
  onToggleLike,
  onRemove,
}: {
  track: Track;
  index?: number;
  isActive: boolean;
  isPlaying: boolean;
  isLiked: boolean;
  onPlay: () => void;
  onToggleLike?: () => void;
  onRemove?: () => void;
}) {
  const { addToQueue, playNextInQueue } = usePlayer();
  const qc = useQueryClient();
  const [menuOpen, setMenuOpen] = useState(false);
  const [addedTo, setAddedTo] = useState<string | null>(null);
  const loggedIn = Boolean(getToken());

  const playlistsQuery = useQuery({
    queryKey: ['library', 'playlists'],
    queryFn: () => apiRequest<{ owned: PlaylistSummary[]; saved: PlaylistSummary[] }>('/v2/library/playlists'),
    enabled: loggedIn && menuOpen,
  });

  const addMutation = useMutation({
    mutationFn: (playlistId: string) =>
      apiRequest(`/v2/library/playlists/${playlistId}/tracks`, {
        method: 'POST',
        body: JSON.stringify({
          source: track.source,
          external_id: track.id,
          snapshot: track,
        }),
      }),
    onSuccess: (_data, playlistId) => {
      setAddedTo(playlistId);
      qc.invalidateQueries({ queryKey: ['library', 'playlists'] });
      qc.invalidateQueries({ queryKey: ['playlist', 'local', playlistId] });
      setTimeout(() => {
        setAddedTo(null);
        setMenuOpen(false);
      }, 650);
    },
  });

  return (
    <div
      onClick={onPlay}
      style={
        isActive
          ? {
              backgroundColor: 'rgba(var(--kepo-accent), 0.08)',
              borderColor: 'rgba(var(--kepo-accent), 0.22)',
            }
          : undefined
      }
      className={`group relative flex items-center gap-3 px-3 py-2.5 rounded-xl border cursor-pointer transition-colors ${
        isActive ? '' : 'border-transparent hover:bg-white/[0.04]'
      }`}
    >
      {typeof index === 'number' && (
        <span className="w-6 text-center text-xs text-brand-muted font-mono tabular-nums shrink-0 flex items-center justify-center">
          {isActive ? <EqualizerBars playing={isPlaying} /> : index + 1}
        </span>
      )}

      <div className="relative w-11 h-11 rounded-lg overflow-hidden bg-white/[0.05] shrink-0 flex items-center justify-center">
        {track.cover_url ? (
          <img
            src={track.cover_url}
            alt={track.title}
            loading="lazy"
            decoding="async"
            className="w-full h-full object-cover"
          />
        ) : (
          <Music className="w-4 h-4 text-brand-muted" />
        )}
        <span
          className={`absolute inset-0 bg-black/50 flex items-center justify-center transition-opacity ${
            isActive ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
          }`}
        >
          {isActive && isPlaying ? (
            <Pause className="w-4 h-4 text-white fill-current" />
          ) : (
            <Play className="w-4 h-4 text-white fill-current ml-0.5" />
          )}
        </span>
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className="text-sm font-semibold truncate"
            style={isActive ? { color: 'rgb(var(--kepo-accent))' } : undefined}
          >
            {track.title}
          </span>
          {track.explicit && (
            <span className="shrink-0 px-1 py-0.5 rounded bg-white/[0.08] font-mono text-[9px] leading-none text-brand-muted">
              E
            </span>
          )}
        </div>
        <div className="text-xs text-brand-muted truncate flex items-center gap-1">
          {track.artists && track.artists.length > 0 ? (
            track.artists.slice(0, 2).map((a, i) => (
              <span key={`${a.id || a.name}-${i}`} className="truncate">
                {i > 0 && ', '}
                {a.id && (a.source === 'jiosaavn' || a.source === 'deezer') ? (
                  <Link
                    to={`/artist/${a.id}`}
                    onClick={(e) => e.stopPropagation()}
                    className="hover:text-white hover:underline"
                  >
                    {a.name}
                  </Link>
                ) : (
                  a.name
                )}
              </span>
            ))
          ) : (
            <span>{track.artist_name}</span>
          )}
        </div>
      </div>

      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          playNextInQueue(track);
        }}
        className="hidden sm:inline-flex p-1.5 rounded-full text-brand-muted opacity-0 group-hover:opacity-100 hover:text-white transition-all"
        title="Play next"
        aria-label="Play next"
      >
        <CornerDownRight className="w-4 h-4" />
      </button>

      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          addToQueue(track);
        }}
        className="p-1.5 rounded-full text-brand-muted opacity-0 group-hover:opacity-100 hover:text-white transition-all"
        title="Add to queue"
        aria-label="Add to queue"
      >
        <Plus className="w-4 h-4" />
      </button>

      {loggedIn && (
        <div className="relative" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            className="p-1.5 rounded-full text-brand-muted opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-white transition-all"
            title="Add to playlist"
            aria-label="Add to playlist"
          >
            <ListPlus className="w-4 h-4" />
          </button>

          {menuOpen && (
            <div className="absolute right-0 top-9 z-50 w-52 rounded-xl bg-brand-surface border border-white/[0.1] shadow-2xl p-1.5 space-y-0.5">
              <p className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-brand-muted">
                Add to playlist
              </p>
              {playlistsQuery.isLoading ? (
                <p className="px-2.5 py-2 text-xs text-brand-muted">Loading...</p>
              ) : playlistsQuery.data?.owned.length ? (
                playlistsQuery.data.owned.map((pl) => (
                  <button
                    key={pl.id}
                    type="button"
                    onClick={() => addMutation.mutate(pl.id)}
                    className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-left text-xs text-brand-primary hover:bg-white/[0.08] transition-colors"
                  >
                    <span className="truncate">{pl.title}</span>
                    {addedTo === pl.id && <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
                  </button>
                ))
              ) : (
                <p className="px-2.5 py-2 text-xs text-brand-muted">
                  No playlists yet. Create one in Library.
                </p>
              )}
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                className="w-full px-2.5 py-1.5 rounded-lg text-[11px] text-brand-muted hover:text-white hover:bg-white/[0.05] text-center"
              >
                Close
              </button>
            </div>
          )}
        </div>
      )}

      {onToggleLike && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleLike();
          }}
          className={`p-2 rounded-full transition-colors ${
            isLiked ? 'text-accent-like' : 'text-brand-muted opacity-70 hover:opacity-100 hover:text-white'
          }`}
          aria-label={isLiked ? 'Remove like' : 'Like track'}
        >
          <Heart className={`w-4 h-4 ${isLiked ? 'fill-current' : ''}`} />
        </button>
      )}

      {onRemove && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          className="p-1.5 rounded-full text-brand-muted opacity-0 group-hover:opacity-100 hover:text-red-300 transition-all"
          title="Remove from playlist"
          aria-label="Remove from playlist"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      )}

      <span className="text-xs text-brand-muted font-mono tabular-nums w-10 text-right shrink-0">
        {formatDuration(track.duration_sec)}
      </span>
    </div>
  );
}
