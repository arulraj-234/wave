import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  ChevronDown,
  Heart,
  ListMusic,
  ListPlus,
  Loader2,
  Mic2,
  Moon,
  Pause,
  Play,
  Radio,
  Repeat,
  Repeat1,
  Share2,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
} from 'lucide-react';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest, formatDuration, getToken } from '../../shared/api';
import type { PlaylistSummary } from '../../shared/types';
import { usePlayer } from './PlayerContext';

type PanelTab = 'lyrics' | 'queue';

export function NowPlayingModal() {
  const {
    currentTrack,
    isPlaying,
    currentTime,
    duration,
    volume,
    queue,
    queueIndex,
    likedIds,
    isNowPlayingOpen,
    shuffle,
    repeatMode,
    autoplay,
    sleepMinutesLeft,
    isBuffering,
    resolvedTrackId,
    audioQuality,
    setIsNowPlayingOpen,
    togglePlay,
    playNext,
    playPrev,
    playFromQueue,
    toggleShuffle,
    cycleRepeat,
    toggleAutoplay,
    setSleepTimer,
    seek,
    setVolume,
    toggleLike,
  } = usePlayer();

  const [tab, setTab] = useState<PanelTab>('lyrics');
  const [sleepMenuOpen, setSleepMenuOpen] = useState(false);
  const [playlistMenuOpen, setPlaylistMenuOpen] = useState(false);
  const [addedTo, setAddedTo] = useState<string | null>(null);
  const [sharedOk, setSharedOk] = useState(false);
  const [dragX, setDragX] = useState(0);
  const [dragY, setDragY] = useState(0);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const headerTouchYRef = useRef<number | null>(null);
  const qc = useQueryClient();
  const loggedIn = Boolean(getToken());

  const lyricsId =
    currentTrack?.source === 'jiosaavn'
      ? currentTrack.id
      : resolvedTrackId && !resolvedTrackId.startsWith('dz_')
        ? resolvedTrackId
        : '';

  const lyricsQuery = useQuery({
    queryKey: ['lyrics', lyricsId],
    queryFn: () =>
      apiRequest<{ lyrics: string; lines: string[]; has_lyrics: boolean }>(
        `/v2/catalog/tracks/${encodeURIComponent(lyricsId)}/lyrics`,
      ),
    enabled: Boolean(isNowPlayingOpen && lyricsId),
  });

  const playlistsQuery = useQuery({
    queryKey: ['library', 'playlists'],
    queryFn: () => apiRequest<{ owned: PlaylistSummary[]; saved: PlaylistSummary[] }>('/v2/library/playlists'),
    enabled: loggedIn && playlistMenuOpen,
  });

  const addMutation = useMutation({
    mutationFn: (playlistId: string) =>
      apiRequest(`/v2/library/playlists/${playlistId}/tracks`, {
        method: 'POST',
        body: JSON.stringify({
          source: currentTrack!.source,
          external_id: currentTrack!.id,
          snapshot: currentTrack,
        }),
      }),
    onSuccess: (_d, playlistId) => {
      setAddedTo(playlistId);
      qc.invalidateQueries({ queryKey: ['library', 'playlists'] });
      qc.invalidateQueries({ queryKey: ['playlist', 'local', playlistId] });
      setTimeout(() => {
        setAddedTo(null);
        setPlaylistMenuOpen(false);
      }, 650);
    },
  });

  if (!isNowPlayingOpen || !currentTrack) return null;
  const isLiked = likedIds.has(`${currentTrack.source}:${currentTrack.id}`);

  const handleShare = async () => {
    const text = `${currentTrack.title} — ${currentTrack.artist_name}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: currentTrack.title, text });
      } else {
        await navigator.clipboard.writeText(text);
      }
      setSharedOk(true);
      setTimeout(() => setSharedOk(false), 1200);
    } catch {
      // cancelled
    }
  };

  return (
    <div
      style={{
        background:
          'radial-gradient(ellipse 80% 50% at 50% 0%, rgba(var(--kepo-accent), 0.18), transparent 65%), #0a0a0a',
        paddingTop: 'calc(var(--safe-top) + 0.75rem)',
        paddingBottom: 'calc(var(--safe-bottom) + 1.25rem)',
        transform: dragY > 0 ? `translateY(${Math.min(dragY, 180)}px)` : undefined,
        transition: dragY === 0 ? 'transform 180ms ease-out' : 'none',
      }}
      className="fixed inset-0 z-50 flex flex-col overflow-y-auto px-5 md:px-10"
    >
      {/* Top Bar — drag down to minimize, perfectly centered title */}
      <header
        onTouchStart={(e) => {
          headerTouchYRef.current = e.touches[0].clientY;
        }}
        onTouchMove={(e) => {
          if (headerTouchYRef.current === null) return;
          const dy = e.touches[0].clientY - headerTouchYRef.current;
          if (dy > 0) setDragY(dy);
        }}
        onTouchEnd={() => {
          if (dragY > 85) {
            setIsNowPlayingOpen(false);
          }
          setDragY(0);
          headerTouchYRef.current = null;
        }}
        className="grid grid-cols-[1fr_auto_1fr] items-center max-w-5xl w-full mx-auto pb-4 gap-2"
      >
        <div className="flex justify-start">
          <button
            type="button"
            onClick={() => setIsNowPlayingOpen(false)}
            className="p-2 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-white transition-colors"
            aria-label="Minimize player"
          >
            <ChevronDown className="w-5 h-5" />
          </button>
        </div>

        <div className="text-center min-w-0 max-w-[52vw]">
          <p className="font-mono text-[10px] uppercase tracking-widest text-brand-muted">Now Playing</p>
          {currentTrack.album_name && (
            currentTrack.album_id ? (
              <Link
                to={`/album/${currentTrack.album_id}`}
                onClick={() => setIsNowPlayingOpen(false)}
                className="block text-xs font-semibold text-brand-primary truncate hover:underline"
              >
                {currentTrack.album_name}
              </Link>
            ) : (
              <p className="text-xs font-semibold text-brand-primary truncate">{currentTrack.album_name}</p>
            )
          )}
        </div>

        <div className="relative flex justify-end">
          <button
            type="button"
            onClick={() => setSleepMenuOpen((v) => !v)}
            style={sleepMinutesLeft ? { color: 'rgb(var(--kepo-accent))' } : undefined}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-xs font-semibold text-brand-primary"
            title="Sleep timer"
          >
            <Moon className="w-3.5 h-3.5" />
            {sleepMinutesLeft ? `${sleepMinutesLeft}m` : 'Timer'}
          </button>
          {sleepMenuOpen && (
            <div className="absolute right-0 top-10 z-50 w-36 rounded-xl bg-brand-surface border border-white/[0.1] shadow-2xl p-1.5 space-y-0.5">
              {[15, 30, 60].map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setSleepTimer(m);
                    setSleepMenuOpen(false);
                  }}
                  className="w-full text-left px-3 py-1.5 rounded-lg text-xs hover:bg-white/[0.08] text-brand-primary"
                >
                  {m} minutes
                </button>
              ))}
              {sleepMinutesLeft && (
                <button
                  type="button"
                  onClick={() => {
                    setSleepTimer(null);
                    setSleepMenuOpen(false);
                  }}
                  className="w-full text-left px-3 py-1.5 rounded-lg text-xs text-red-300 hover:bg-white/[0.08]"
                >
                  Turn off
                </button>
              )}
            </div>
          )}
        </div>
      </header>

      {/* Main Content: Art + Controls (Left) & Lyrics / Queue (Right) */}
      <div className="flex-1 max-w-5xl w-full mx-auto grid grid-cols-1 lg:grid-cols-2 gap-8 items-center py-2">
        {/* Left: Artwork (swipe left/right to skip track) + Controls */}
        <div className="flex flex-col items-center lg:items-start space-y-5 w-full max-w-md mx-auto">
          <div
            onTouchStart={(e) => {
              touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
            }}
            onTouchMove={(e) => {
              if (!touchStartRef.current) return;
              const dx = e.touches[0].clientX - touchStartRef.current.x;
              const dy = e.touches[0].clientY - touchStartRef.current.y;
              if (Math.abs(dx) > Math.abs(dy)) {
                setDragX(dx * 0.6);
              }
            }}
            onTouchEnd={() => {
              if (dragX < -55) void playNext();
              else if (dragX > 55) playPrev();
              setDragX(0);
              touchStartRef.current = null;
            }}
            style={{
              boxShadow: '0 25px 60px -15px rgba(var(--kepo-accent), 0.28)',
              transform: dragX ? `translateX(${dragX}px) rotate(${dragX * 0.025}deg)` : undefined,
              transition: dragX === 0 ? 'transform 200ms ease-out' : 'none',
            }}
            className="w-72 h-72 sm:w-80 sm:h-80 rounded-3xl overflow-hidden bg-white/[0.05] border border-white/[0.08] touch-pan-y select-none"
          >
            <img
              src={currentTrack.cover_url}
              alt={currentTrack.title}
              draggable={false}
              className="w-full h-full object-cover"
            />
          </div>

          <div className="w-full flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-xl sm:text-2xl font-black tracking-tight text-white truncate">
                {currentTrack.title}
              </h2>
              <div className="text-sm text-brand-muted truncate mt-0.5">
                {currentTrack.artists?.length ? (
                  currentTrack.artists.slice(0, 2).map((a, i) => (
                    <span key={`${a.id || a.name}-${i}`}>
                      {i > 0 && ', '}
                      {a.id && (a.source === 'jiosaavn' || a.source === 'deezer') ? (
                        <Link
                          to={`/artist/${a.id}`}
                          onClick={() => setIsNowPlayingOpen(false)}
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
                  currentTrack.artist_name
                )}
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {loggedIn && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setPlaylistMenuOpen((v) => !v)}
                    className="p-2 rounded-full text-brand-muted hover:text-white transition-colors"
                    aria-label="Add to playlist"
                    title="Add to playlist"
                  >
                    <ListPlus className="w-5 h-5" />
                  </button>
                  {playlistMenuOpen && (
                    <div className="absolute right-0 bottom-11 z-50 w-52 rounded-xl bg-brand-surface border border-white/[0.1] shadow-2xl p-1.5 space-y-0.5">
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
                            className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-left text-xs text-brand-primary hover:bg-white/[0.08]"
                          >
                            <span className="truncate">{pl.title}</span>
                            {addedTo === pl.id && <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
                          </button>
                        ))
                      ) : (
                        <p className="px-2.5 py-2 text-xs text-brand-muted">No playlists yet.</p>
                      )}
                    </div>
                  )}
                </div>
              )}
              <button
                type="button"
                onClick={handleShare}
                className="p-2 rounded-full text-brand-muted hover:text-white transition-colors"
                aria-label="Share track"
                title="Share"
              >
                {sharedOk ? <Check className="w-4 h-4 text-emerald-400" /> : <Share2 className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={() => toggleLike(currentTrack)}
                className={`p-2 rounded-full transition-colors ${
                  isLiked ? 'text-accent-like' : 'text-brand-muted hover:text-white'
                }`}
                aria-label={isLiked ? 'Unlike' : 'Like'}
              >
                <Heart className={`w-5 h-5 ${isLiked ? 'fill-current' : ''}`} />
              </button>
            </div>
          </div>

          {/* Scrubber */}
          <div className="w-full space-y-1.5">
            <input
              type="range"
              min={0}
              max={duration || 1}
              step={0.5}
              value={Math.min(currentTime, duration || 1)}
              onChange={(e) => seek(Number(e.target.value))}
              style={{ accentColor: 'rgb(var(--kepo-accent))' }}
              className="w-full h-1.5 cursor-pointer"
            />
            <div className="flex justify-between text-[11px] font-mono tabular-nums text-brand-muted">
              <span>{formatDuration(currentTime)}</span>
              <span>{formatDuration(duration)}</span>
            </div>
          </div>

          {/* Transport Controls */}
          <div className="w-full flex items-center justify-between">
            <button
              type="button"
              onClick={toggleShuffle}
              style={shuffle ? { color: 'rgb(var(--kepo-accent))' } : undefined}
              className={`p-2 rounded-full transition-colors ${shuffle ? '' : 'text-brand-muted hover:text-white'}`}
              title="Shuffle"
            >
              <Shuffle className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-5">
              <button type="button" onClick={playPrev} className="text-white hover:scale-105 transition-transform" aria-label="Previous">
                <SkipBack className="w-6 h-6 fill-current" />
              </button>
              <button
                type="button"
                onClick={togglePlay}
                style={{ backgroundColor: 'rgb(var(--kepo-accent))' }}
                className="w-14 h-14 rounded-full text-black flex items-center justify-center hover:scale-105 transition-transform shadow-xl"
                aria-label={isPlaying ? 'Pause' : 'Play'}
              >
                {isBuffering ? (
                  <Loader2 className="w-6 h-6 animate-spin" />
                ) : isPlaying ? (
                  <Pause className="w-6 h-6 fill-current" />
                ) : (
                  <Play className="w-6 h-6 fill-current ml-0.5" />
                )}
              </button>
              <button type="button" onClick={() => void playNext()} className="text-white hover:scale-105 transition-transform" aria-label="Next">
                <SkipForward className="w-6 h-6 fill-current" />
              </button>
            </div>

            <button
              type="button"
              onClick={cycleRepeat}
              style={repeatMode !== 'off' ? { color: 'rgb(var(--kepo-accent))' } : undefined}
              className={`p-2 rounded-full transition-colors ${
                repeatMode !== 'off' ? '' : 'text-brand-muted hover:text-white'
              }`}
              title={`Repeat: ${repeatMode}`}
            >
              {repeatMode === 'one' ? <Repeat1 className="w-4 h-4" /> : <Repeat className="w-4 h-4" />}
            </button>
          </div>

          {/* Volume + Autoplay Radio */}
          <div className="w-full flex items-center justify-between gap-4 pt-1">
            <button
              type="button"
              onClick={toggleAutoplay}
              style={autoplay ? { color: 'rgb(var(--kepo-accent))', borderColor: 'rgba(var(--kepo-accent), 0.35)' } : undefined}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-[11px] font-semibold transition-colors ${
                autoplay ? 'bg-white/[0.04]' : 'border-white/[0.1] text-brand-muted hover:text-white'
              }`}
            >
              <Radio className="w-3.5 h-3.5" />
              Autoplay Radio {autoplay ? 'On' : 'Off'}
            </button>

            <div className="flex items-center gap-2">
              {audioQuality && (
                <span className="px-2 py-0.5 rounded-full bg-white/[0.06] border border-white/[0.1] font-mono text-[10px] text-white/65 uppercase">
                  {audioQuality}
                </span>
              )}
              <div className="hidden sm:flex items-center gap-2">
                <Volume2 className="w-4 h-4 text-brand-muted" />
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={volume}
                  onChange={(e) => setVolume(Number(e.target.value))}
                  style={{ accentColor: 'rgb(var(--kepo-accent))' }}
                  className="w-24 h-1 cursor-pointer"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Right: Lyrics & Up Next Panel */}
        <div className="w-full h-80 lg:h-[28rem] rounded-3xl bg-white/[0.03] border border-white/[0.07] flex flex-col overflow-hidden">
          <div className="flex items-center gap-2 p-3 border-b border-white/[0.06]">
            <button
              type="button"
              onClick={() => setTab('lyrics')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                tab === 'lyrics' ? 'bg-white text-black' : 'text-brand-muted hover:text-white'
              }`}
            >
              <Mic2 className="w-3.5 h-3.5" /> Lyrics
            </button>
            <button
              type="button"
              onClick={() => setTab('queue')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                tab === 'queue' ? 'bg-white text-black' : 'text-brand-muted hover:text-white'
              }`}
            >
              <ListMusic className="w-3.5 h-3.5" /> Up Next ({queue.length})
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-5">
            {tab === 'lyrics' ? (
              lyricsQuery.isLoading ? (
                <p className="text-sm text-brand-muted">Loading lyrics...</p>
              ) : lyricsQuery.data?.has_lyrics ? (
                <div className="space-y-2.5 text-base md:text-lg font-medium leading-relaxed text-white/90 animate-blur-fade">
                  {lyricsQuery.data.lines.map((line, i) => (
                    <p key={i} className={line ? '' : 'h-3'}>
                      {line}
                    </p>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-brand-muted">No lyrics available for this track.</p>
              )
            ) : queue.length === 0 ? (
              <p className="text-sm text-brand-muted">Queue is empty.</p>
            ) : (
              <div className="space-y-1">
                {queue.map((t, idx) => {
                  const active = idx === queueIndex;
                  return (
                    <button
                      key={`${t.id}:${idx}`}
                      type="button"
                      onClick={() => playFromQueue(idx)}
                      style={active ? { backgroundColor: 'rgba(var(--kepo-accent), 0.1)' } : undefined}
                      className="w-full flex items-center gap-3 p-2 rounded-xl text-left hover:bg-white/[0.05] transition-colors"
                    >
                      <img src={t.cover_url} alt={t.title} className="w-10 h-10 rounded-lg object-cover shrink-0" />
                      <div className="min-w-0 flex-1">
                        <p
                          className="text-xs font-semibold truncate"
                          style={active ? { color: 'rgb(var(--kepo-accent))' } : undefined}
                        >
                          {t.title}
                        </p>
                        <p className="text-[11px] text-brand-muted truncate">{t.artist_name}</p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
