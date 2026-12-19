import { Heart, ListMusic, Pause, Play, SkipBack, SkipForward, Trash2, Volume2, X } from 'lucide-react';
import { formatDuration } from '../../shared/api';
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
    togglePlay,
    playNext,
    playPrev,
    playFromQueue,
    removeFromQueue,
    toggleQueue,
    seek,
    setVolume,
    toggleLike,
  } = usePlayer();

  if (!currentTrack) return null;
  const isLiked = likedIds.has(`${currentTrack.source}:${currentTrack.id}`);

  return (
    <>
      {isQueueOpen && (
        <aside className="fixed bottom-20 right-0 md:right-4 z-50 w-full md:w-80 max-h-[60vh] flex flex-col rounded-t-2xl md:rounded-2xl bg-brand-surface/98 backdrop-blur-xl border border-white/[0.1] shadow-2xl overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.06]">
            <div>
              <h3 className="text-sm font-bold text-white">Up Next</h3>
              <p className="text-[11px] text-brand-muted">{queue.length} tracks in queue</p>
            </div>
            <button
              type="button"
              onClick={toggleQueue}
              className="p-1.5 rounded-full text-brand-muted hover:text-white hover:bg-white/[0.08]"
              aria-label="Close queue"
            >
              <X className="w-4 h-4" />
            </button>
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
                    className={`group flex items-center gap-2.5 px-2.5 py-2 rounded-xl cursor-pointer transition-colors ${
                      active ? 'bg-white/[0.1]' : 'hover:bg-white/[0.05]'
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
                      <p className={`text-xs font-semibold truncate ${active ? 'text-white' : 'text-brand-primary'}`}>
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

      <footer className="fixed bottom-0 inset-x-0 z-40 h-20 bg-brand-dark/95 backdrop-blur-xl border-t border-white/[0.08] px-4 md:px-6 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0 w-1/3">
          <img
            src={currentTrack.cover_url}
            alt={currentTrack.title}
            className="w-12 h-12 rounded-lg object-cover bg-white/[0.06] shrink-0"
          />
          <div className="min-w-0">
            <p className="text-sm font-semibold truncate text-white">{currentTrack.title}</p>
            <p className="text-xs text-brand-muted truncate">{currentTrack.artist_name}</p>
          </div>
          <button
            type="button"
            onClick={() => toggleLike(currentTrack)}
            className={`hidden sm:flex p-1.5 rounded-full ${isLiked ? 'text-white' : 'text-brand-muted hover:text-white'}`}
            aria-label={isLiked ? 'Unlike' : 'Like'}
          >
            <Heart className={`w-4 h-4 ${isLiked ? 'fill-current' : ''}`} />
          </button>
        </div>

        <div className="flex flex-col items-center gap-1.5 flex-1 max-w-md">
          <div className="flex items-center gap-4">
            <button type="button" onClick={playPrev} className="text-brand-muted hover:text-white transition-colors" aria-label="Previous">
              <SkipBack className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={togglePlay}
              className="w-9 h-9 rounded-full bg-white text-black flex items-center justify-center hover:scale-105 transition-transform"
              aria-label={isPlaying ? 'Pause' : 'Play'}
            >
              {isPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current ml-0.5" />}
            </button>
            <button type="button" onClick={playNext} className="text-brand-muted hover:text-white transition-colors" aria-label="Next">
              <SkipForward className="w-5 h-5" />
            </button>
          </div>
          <div className="w-full hidden sm:flex items-center gap-2 text-[11px] text-brand-muted font-mono tabular-nums">
            <span>{formatDuration(currentTime)}</span>
            <input
              type="range"
              min={0}
              max={duration || 1}
              step={0.5}
              value={Math.min(currentTime, duration || 1)}
              onChange={(e) => seek(Number(e.target.value))}
              className="flex-1 accent-white h-1 cursor-pointer"
            />
            <span>{formatDuration(duration)}</span>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 w-auto md:w-1/3">
          <button
            type="button"
            onClick={toggleQueue}
            className={`p-2 rounded-full transition-colors ${
              isQueueOpen ? 'bg-white/[0.12] text-white' : 'text-brand-muted hover:text-white'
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
              className="w-24 accent-white h-1 cursor-pointer"
            />
          </div>
        </div>
      </footer>
    </>
  );
}
