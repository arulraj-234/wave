import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { apiRequest, getToken } from '../../shared/api';
import { extractCoverAccent } from '../../shared/color';
import type { Track } from '../../shared/types';

interface PlayerContextValue {
  currentTrack: Track | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  queue: Track[];
  queueIndex: number;
  likedIds: Set<string>;
  isQueueOpen: boolean;
  playTrack: (track: Track, list?: Track[]) => void;
  addToQueue: (track: Track) => void;
  removeFromQueue: (index: number) => void;
  playFromQueue: (index: number) => void;
  toggleQueue: () => void;
  togglePlay: () => void;
  playNext: () => void;
  playPrev: () => void;
  seek: (seconds: number) => void;
  setVolume: (v: number) => void;
  toggleLike: (track: Track) => Promise<void>;
}

const PlayerContext = createContext<PlayerContextValue | null>(null);

export function PlayerProvider({ children }: { children: React.ReactNode }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [currentTrack, setCurrentTrack] = useState<Track | null>(null);
  const [queue, setQueue] = useState<Track[]>([]);
  const [queueIndex, setQueueIndex] = useState(-1);
  const [isQueueOpen, setIsQueueOpen] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolumeState] = useState(() => {
    const saved = localStorage.getItem('kepo_volume');
    return saved ? Math.min(1, Math.max(0, Number(saved))) : 0.8;
  });
  const [likedIds, setLikedIds] = useState<Set<string>>(new Set());

  const trackKey = (t: Track) => `${t.source}:${t.id}`;

  useEffect(() => {
    if (!audioRef.current) {
      audioRef.current = new Audio();
      audioRef.current.preload = 'metadata';
    }
    const audio = audioRef.current;
    audio.volume = volume;

    const onTime = () => setCurrentTime(audio.currentTime || 0);
    const onMeta = () => setDuration(audio.duration || 0);
    const onPlay = () => setIsPlaying(true);
    const onPause = () => setIsPlaying(false);

    audio.addEventListener('timeupdate', onTime);
    audio.addEventListener('loadedmetadata', onMeta);
    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    return () => {
      audio.removeEventListener('timeupdate', onTime);
      audio.removeEventListener('loadedmetadata', onMeta);
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
    };
  }, []);

  // Update subtle --kepo-accent CSS variable from active track cover art
  useEffect(() => {
    if (!currentTrack) return;
    let cancelled = false;
    extractCoverAccent(currentTrack.cover_url, `${currentTrack.id}:${currentTrack.title}`).then((rgb) => {
      if (!cancelled) {
        document.documentElement.style.setProperty('--kepo-accent', rgb);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [currentTrack]);

  // Load liked IDs when logged in
  useEffect(() => {
    if (!getToken()) return;
    apiRequest<{ tracks: Track[] }>('/v2/library/likes')
      .then((res) => setLikedIds(new Set(res.tracks.map(trackKey))))
      .catch(() => {});
  }, []);

  const recordStream = useCallback((track: Track) => {
    if (!getToken()) return;
    apiRequest('/v2/playback/stream', {
      method: 'POST',
      body: JSON.stringify({
        source: track.source,
        external_id: track.id,
        title: track.title,
        artist_names: track.artist_name,
        genre: '',
        language: track.language || '',
        cover_url: track.cover_url,
        listen_seconds: 0,
        duration_seconds: track.duration_sec || 0,
        snapshot: track,
      }),
    }).catch(() => {});
  }, []);

  const playTrack = useCallback(
    (track: Track, list?: Track[]) => {
      if (!track.audio_url || !audioRef.current) return;
      const audio = audioRef.current;

      if (list && list.length > 0) {
        setQueue(list);
        const idx = list.findIndex((t) => t.id === track.id && t.source === track.source);
        setQueueIndex(idx >= 0 ? idx : 0);
      } else {
        setQueue([track]);
        setQueueIndex(0);
      }

      setCurrentTrack(track);
      audio.src = track.audio_url;
      audio.play().catch(() => setIsPlaying(false));
      recordStream(track);
    },
    [recordStream],
  );

  const addToQueue = useCallback((track: Track) => {
    setQueue((prev) => {
      if (prev.length === 0) {
        return [track];
      }
      return [...prev, track];
    });
  }, []);

  const removeFromQueue = useCallback((index: number) => {
    setQueue((prev) => prev.filter((_, i) => i !== index));
    setQueueIndex((prevIdx) => (index < prevIdx ? prevIdx - 1 : prevIdx));
  }, []);

  const playFromQueue = useCallback(
    (index: number) => {
      const target = queue[index];
      if (!target || !target.audio_url || !audioRef.current) return;
      setQueueIndex(index);
      setCurrentTrack(target);
      audioRef.current.src = target.audio_url;
      audioRef.current.play().catch(() => setIsPlaying(false));
      recordStream(target);
    },
    [queue, recordStream],
  );

  const toggleQueue = useCallback(() => setIsQueueOpen((v) => !v), []);

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !currentTrack) return;
    if (audio.paused) audio.play().catch(() => {});
    else audio.pause();
  }, [currentTrack]);

  const playNext = useCallback(() => {
    if (queue.length === 0) return;
    const nextIdx = (queueIndex + 1) % queue.length;
    setQueueIndex(nextIdx);
    playTrack(queue[nextIdx]);
  }, [queue, queueIndex, playTrack]);

  const playPrev = useCallback(() => {
    if (queue.length === 0) return;
    const audio = audioRef.current;
    if (audio && audio.currentTime > 3) {
      audio.currentTime = 0;
      return;
    }
    const prevIdx = (queueIndex - 1 + queue.length) % queue.length;
    setQueueIndex(prevIdx);
    playTrack(queue[prevIdx]);
  }, [queue, queueIndex, playTrack]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.onended = playNext;
  }, [playNext]);

  const seek = useCallback((seconds: number) => {
    if (!audioRef.current) return;
    audioRef.current.currentTime = seconds;
    setCurrentTime(seconds);
  }, []);

  const setVolume = useCallback((v: number) => {
    const clamped = Math.min(1, Math.max(0, v));
    setVolumeState(clamped);
    localStorage.setItem('kepo_volume', String(clamped));
    if (audioRef.current) audioRef.current.volume = clamped;
  }, []);

  const toggleLike = useCallback(async (track: Track) => {
    if (!getToken()) return;
    const key = trackKey(track);
    const wasLiked = likedIds.has(key);
    setLikedIds((prev) => {
      const next = new Set(prev);
      if (wasLiked) next.delete(key);
      else next.add(key);
      return next;
    });
    try {
      const res = await apiRequest<{ liked: boolean }>('/v2/library/likes/toggle', {
        method: 'POST',
        body: JSON.stringify({ source: track.source, external_id: track.id, snapshot: track }),
      });
      setLikedIds((prev) => {
        const next = new Set(prev);
        if (res.liked) next.add(key);
        else next.delete(key);
        return next;
      });
    } catch {
      setLikedIds((prev) => {
        const next = new Set(prev);
        if (wasLiked) next.add(key);
        else next.delete(key);
        return next;
      });
    }
  }, [likedIds]);

  return (
    <PlayerContext.Provider
      value={{
        currentTrack,
        isPlaying,
        currentTime,
        duration,
        volume,
        queue,
        queueIndex,
        likedIds,
        isQueueOpen,
        playTrack,
        addToQueue,
        removeFromQueue,
        playFromQueue,
        toggleQueue,
        togglePlay,
        playNext,
        playPrev,
        seek,
        setVolume,
        toggleLike,
      }}
    >
      {children}
    </PlayerContext.Provider>
  );
}

export function usePlayer() {
  const ctx = useContext(PlayerContext);
  if (!ctx) throw new Error('usePlayer must be used inside PlayerProvider');
  return ctx;
}
