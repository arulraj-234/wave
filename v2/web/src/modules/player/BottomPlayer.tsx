import {
  Heart,
  ListMusic,
  Loader2,
  Maximize2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { useRef } from 'react';
import { Link } from 'react-router-dom';
import { formatDuration } from '../../shared/api';
import { NowPlayingModal } from './NowPlayingModal';
import { usePlayer } from './PlayerContext';

export function BottomPlayer() {
  const {
    currentTrack,
    isPlaying,
    currentTime,
    duration,
    volume,
    queue,
    queueIndex,
    likedIds,
    isQueueOpen,
    shuffle,
    repeatMode,
    playbackError,
    isBuffering,
    togglePlay,
    playNext,
    playPrev,
    playFromQueue,
    removeFromQueue,
    clearQueue,
    toggleQueue,
    setIsNowPlayingOpen,
    toggleShuffle,
    cycleRepeat,
    seek,
    setVolume,
    toggleLike,
  } = usePlayer();

  const swipeStartX = useRef<number | null>(null);

  if (!currentTrack) return null;
  const isLiked = likedIds.has(`${currentTrack.source}:${currentTrack.id}`);
  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const primaryArtist = currentTrack.artists?.[0];

  return (
    <>
      <NowPlayingModal />

      {playbackError && (
        <div
          style={{ bottom: 'calc(var(--safe-bottom) + 8.95rem)' }}
          className="fixed md:!bottom-22 left-1/2 -translate-x-1/2 z-50 px-3.5 py-2 rounded-full bg-[#1a1112]/95 border border-[#d92027]/60 text-[11px] font-medium text-[#ff8a8e] shadow-xl whitespace-nowrap max-w-[92vw] truncate"
        >
          {playbackError}
        </div>
      )}

      {isQueueOpen && (
        <aside className="fixed bottom-36 md:bottom-22 left-2 right-2 md:left-auto md:right-4 z-50 md:w-80 max-h-[55vh] flex flex-col rounded-2xl bg-brand-surface/98 backdrop-blur-xl border border-white/[0.1] shadow-2xl overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.06]">
            <div>
              <h3 className="text-sm font-bold text-white">Up Next</h3>
              <p className="text-[11px] text-brand-muted font-mono">{queue.length} tracks</p>
            </div>
            <div className="flex items-center gap-1">
              {queue.length > 1 && (
                <button
                  type="button"
                  onClick={clearQueue}
                  className="px-2 py-1 rounded-lg text-[11px] font-semibold text-brand-muted hover:text-white hover:bg-white/[0.08]"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                onClick={toggleQueue}
                className="p-1.5 rounded-full text-brand-muted hover:text-white hover:bg-white/[0.08]"
                aria-label="Close queue"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {queue.length === 0 ? (
              <p className="text-xs text-brand-muted text-center py-8">Your queue is empty.</p>
            ) : (
              queue.map((t, idx) => {
                const active = idx === queueIndex;
                return (
                  <div
                    key={`${t.source}:${t.id}:${idx}`}
                    onClick={() => playFromQueue(idx)}
                    style={active ? { backgroundColor: 'rgba(var(--kepo-accent), 0.10)' } : undefined}
                    className={`group flex items-center gap-2.5 px-2.5 py-2 rounded-xl cursor-pointer transition-colors ${
                      active ? '' : 'hover:bg-white/[0.05]'
                    }`}
                  >
                    <img
                      src={t.cover_url}
                      alt={t.title}
                      loading="lazy"
                      decoding="async"
                      className="w-9 h-9 rounded-lg object-cover bg-white/[0.05] shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <p
                        className="text-xs font-semibold truncate"
                        style={active ? { color: 'rgb(var(--kepo-accent))' } : undefined}
                      >
                        {t.title}
                      </p>
                      <p className="text-[11px] text-brand-muted truncate">{t.artist_name}</p>
                    </div>
                    {!active && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          removeFromQueue(idx);
                        }}
                        className="p-1 text-brand-muted opacity-0 group-hover:opacity-100 hover:text-red-300"
                        aria-label="Remove from queue"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </aside>
      )}

      <footer
        onTouchStart={(e) => {
          swipeStartX.current = e.touches[0].clientX;
        }}
        onTouchEnd={(e) => {
          if (swipeStartX.current === null) return;
          const dx = e.changedTouches[0].clientX - swipeStartX.current;
          if (dx < -55) void playNext();
          else if (dx > 55) playPrev();
          swipeStartX.current = null;
        }}
        style={{
          bottom: 'calc(var(--safe-bottom) + 4.45rem)',
          borderColor: 'rgba(var(--kepo-accent), 0.22)',
          boxShadow: '0 10px 35px -10px rgba(var(--kepo-accent), 0.18)',
        }}
        className="fixed left-3 right-3 md:!bottom-0 md:left-0 md:right-0 z-40 h-16 md:h-20 rounded-2xl md:rounded-none bg-brand-surface/95 md:bg-brand-dark/95 backdrop-blur-xl border md:border-0 md:border-t px-3 md:px-6 flex items-center justify-between gap-3 md:gap-4 overflow-hidden transition-[border-color,box-shadow] duration-500"
      >
        {/* Mobile bottom hairline progress indicator */}
        <div className="md:hidden absolute bottom-0 inset-x-0 h-[2px] bg-white/[0.08]">
          <div
            className="h-full transition-[width] duration-200"
            style={{ width: `${progressPct}%`, backgroundColor: 'rgb(var(--kepo-accent))' }}
          />
        </div>

        {/* Left: Cover + Title (click to expand Now Playing, artist name navigates directly) */}
        <div className="flex items-center gap-3 min-w-0 flex-1 md:flex-none md:w-1/3">
          <div className="flex items-center gap-3 min-w-0 text-left group">
            <img
              src={currentTrack.cover_url}
              alt={currentTrack.title}
              onClick={() => setIsNowPlayingOpen(true)}
              className="w-10 h-10 md:w-12 md:h-12 rounded-lg object-cover bg-white/[0.06] shrink-0 group-hover:brightness-90 transition cursor-pointer"
            />
            <div className="min-w-0">
              <button
                type="button"
                onClick={() => setIsNowPlayingOpen(true)}
                className="block max-w-full text-left text-xs md:text-sm font-semibold truncate text-white hover:underline cursor-pointer"
              >
                {currentTrack.title}
              </button>
              {primaryArtist?.id && (primaryArtist.source === 'jiosaavn' || primaryArtist.source === 'deezer') ? (
                <Link
                  to={`/artist/${primaryArtist.id}`}
                  onClick={(e) => e.stopPropagation()}
                  className="block max-w-full text-[11px] md:text-xs text-brand-muted truncate hover:text-white hover:underline"
                >
                  {currentTrack.artist_name}
                </Link>
              ) : (
                <p
                  onClick={() => setIsNowPlayingOpen(true)}
                  className="text-[11px] md:text-xs text-brand-muted truncate cursor-pointer"
                >
                  {currentTrack.artist_name}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => toggleLike(currentTrack)}
            className={`hidden sm:flex p-1.5 rounded-full transition-colors ${
              isLiked ? 'text-accent-like' : 'text-brand-muted hover:text-white'
            }`}
            aria-label={isLiked ? 'Unlike' : 'Like'}
          >
            <Heart className={`w-4 h-4 ${isLiked ? 'fill-current' : ''}`} />
          </button>
        </div>

        {/* Center: Controls + Scrubber */}
        <div className="flex flex-col items-center gap-1.5 md:flex-1 md:max-w-md shrink-0">
          <div className="flex items-center gap-2.5 md:gap-4">
            <button
              type="button"
              onClick={toggleShuffle}
              style={shuffle ? { color: 'rgb(var(--kepo-accent))' } : undefined}
              className={`hidden md:inline-flex transition-colors ${shuffle ? '' : 'text-brand-muted hover:text-white'}`}
              title="Shuffle"
            >
              <Shuffle className="w-4 h-4" />
            </button>
            <button type="button" onClick={playPrev} className="hidden sm:inline-flex text-brand-muted hover:text-white transition-colors" aria-label="Previous">
              <SkipBack className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={togglePlay}
              style={{ backgroundColor: 'rgb(var(--kepo-accent))' }}
              className="w-9 h-9 rounded-full text-black flex items-center justify-center hover:scale-105 transition-all"
              aria-label={isPlaying ? 'Pause' : 'Play'}
            >
              {isBuffering ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : isPlaying ? (
                <Pause className="w-4 h-4 fill-current" />
              ) : (
                <Play className="w-4 h-4 fill-current ml-0.5" />
              )}
            </button>
            <button type="button" onClick={() => void playNext()} className="text-brand-muted hover:text-white transition-colors p-1" aria-label="Next">
              <SkipForward className="w-4 h-4 md:w-5 md:h-5" />
            </button>
            <button
              type="button"
              onClick={cycleRepeat}
              style={repeatMode !== 'off' ? { color: 'rgb(var(--kepo-accent))' } : undefined}
              className={`hidden md:inline-flex transition-colors ${
                repeatMode !== 'off' ? '' : 'text-brand-muted hover:text-white'
              }`}
              title={`Repeat: ${repeatMode}`}
            >
              {repeatMode === 'one' ? <Repeat1 className="w-4 h-4" /> : <Repeat className="w-4 h-4" />}
            </button>
          </div>
          <div className="w-full hidden md:flex items-center gap-2 text-[11px] text-brand-muted font-mono tabular-nums">
            <span>{formatDuration(currentTime)}</span>
            <input
              type="range"
              min={0}
              max={duration || 1}
              step={0.5}
              value={Math.min(currentTime, duration || 1)}
              onChange={(e) => seek(Number(e.target.value))}
              style={{ accentColor: 'rgb(var(--kepo-accent))' }}
              className="flex-1 h-1 cursor-pointer"
            />
            <span>{formatDuration(duration)}</span>
          </div>
        </div>

        {/* Right: Queue + Volume + Expand */}
        <div className="flex items-center justify-end gap-1 md:gap-2 w-auto md:w-1/3">
          <button
            type="button"
            onClick={toggleQueue}
            style={isQueueOpen ? { color: 'rgb(var(--kepo-accent))' } : undefined}
            className={`p-2 rounded-full transition-colors ${
              isQueueOpen ? 'bg-white/[0.1]' : 'text-brand-muted hover:text-white'
            }`}
            aria-label="Toggle queue"
          >
            <ListMusic className="w-4 h-4" />
          </button>
          <div className="hidden md:flex items-center gap-2">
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
          <button
            type="button"
            onClick={() => setIsNowPlayingOpen(true)}
            className="hidden md:inline-flex p-2 rounded-full text-brand-muted hover:text-white transition-colors"
            title="Now Playing & Lyrics"
            aria-label="Expand player"
          >
            <Maximize2 className="w-4 h-4" />
          </button>
        </div>
      </footer>
    </>
  );
}
