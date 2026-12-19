import { ArrowRight, Disc3, Headphones, Play, Sparkles, Volume2, VolumeX } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

function AudioReactiveStage({ soundOn, onToggleSound }: { soundOn: boolean; onToggleSound: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const oscStopRef = useRef<(() => void) | null>(null);

  // Optional real Web Audio API ambient chord pulse driving the visualizer
  useEffect(() => {
    if (!soundOn) {
      oscStopRef.current?.();
      oscStopRef.current = null;
      analyserRef.current = null;
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = audioCtxRef.current || new AudioCtx();
    audioCtxRef.current = ctx;
    if (ctx.state === 'suspended') void ctx.resume();

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 128;
    analyserRef.current = analyser;

    const master = ctx.createGain();
    master.gain.value = 0.08;
    master.connect(analyser);
    analyser.connect(ctx.destination);

    // Warm A-minor 9th ambient chord + rhythmic sub pulse
    const freqs = [110, 164.81, 220, 261.63, 329.63];
    const oscs = freqs.map((f, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.value = f;
      g.gain.value = i === 0 ? 0.45 : 0.14;
      osc.connect(g);
      g.connect(master);
      osc.start();
      return { osc, g };
    });

    const pulseId = window.setInterval(() => {
      const now = ctx.currentTime;
      master.gain.cancelScheduledValues(now);
      master.gain.setValueAtTime(0.03, now);
      master.gain.exponentialRampToValueAtTime(0.11, now + 0.12);
      master.gain.exponentialRampToValueAtTime(0.035, now + 0.65);
    }, 700);

    oscStopRef.current = () => {
      window.clearInterval(pulseId);
      oscs.forEach(({ osc }) => {
        try {
          osc.stop();
          osc.disconnect();
        } catch {
          // ignore
        }
      });
      master.disconnect();
    };

    return () => {
      oscStopRef.current?.();
      oscStopRef.current = null;
    };
  }, [soundOn]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    const bins = new Uint8Array(64);

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    window.addEventListener('resize', resize);

    const draw = (t: number) => {
      const rect = canvas.getBoundingClientRect();
      const w = rect.width;
      const h = rect.height;
      const sec = t * 0.001;

      ctx.clearRect(0, 0, w, h);

      let hasLiveAudio = false;
      if (analyserRef.current) {
        analyserRef.current.getByteFrequencyData(bins);
        hasLiveAudio = true;
      }

      // 1. Background harmonic wave lines (amber + crisp white)
      for (let layer = 0; layer < 2; layer++) {
        ctx.beginPath();
        const ampBase = layer === 0 ? 18 : 11;
        const speed = layer === 0 ? 1.8 : -1.3;
        ctx.strokeStyle = layer === 0 ? 'rgba(245, 158, 11, 0.45)' : 'rgba(244, 244, 245, 0.18)';
        ctx.lineWidth = layer === 0 ? 2 : 1.25;

        for (let x = 0; x <= w; x += 6) {
          const norm = x / w;
          const env = Math.sin(norm * Math.PI);
          const audioBoost = hasLiveAudio ? (bins[Math.floor(norm * 32)] || 0) / 255 : 0;
          const y =
            h * 0.56 +
            Math.sin(norm * 8 + sec * speed) * (ampBase + audioBoost * 24) * env +
            Math.cos(norm * 15 - sec * 2.2) * (ampBase * 0.45) * env;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }

      // 2. Symmetrical frequency spectrum bars
      const barCount = 44;
      const gap = w / (barCount + 4);
      const barW = Math.max(2.5, Math.min(5, gap * 0.45));

      for (let i = 0; i < barCount; i++) {
        const distFromCenter = Math.abs(i - (barCount - 1) / 2) / ((barCount - 1) / 2);
        const envelope = Math.pow(1 - distFromCenter, 1.35);

        let energy = 0;
        if (hasLiveAudio) {
          const idx = Math.floor((i / barCount) * 40);
          energy = (bins[idx] || 0) / 255;
        } else {
          // Smooth organic beat simulation when muted
          const beat = Math.pow(Math.abs(Math.sin(sec * 2.1)), 3);
          const wave = 0.35 + 0.65 * Math.abs(Math.sin(sec * 3.1 + i * 0.38));
          energy = (0.28 + 0.52 * beat) * wave;
        }

        const barH = Math.max(6, energy * envelope * (h * 0.46));
        const x = (i + 2) * gap - barW / 2;
        const y = h * 0.56 - barH / 2;

        const alpha = 0.25 + energy * 0.65;
        ctx.fillStyle = i % 3 === 0 ? `rgba(244, 244, 245, ${alpha * 0.85})` : `rgba(245, 158, 11, ${alpha})`;
        ctx.beginPath();
        ctx.roundRect(x, y, barW, barH, 999);
        ctx.fill();
      }

      raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
    };
  }, []);

  return (
    <div className="border-beam relative w-full max-w-3xl mx-auto h-56 sm:h-72 rounded-3xl bg-brand-surface/90 border border-white/[0.08] overflow-hidden flex flex-col items-center justify-center">
      <div className="dot-grid-bg pointer-events-none absolute inset-0 opacity-60" />
      <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" />

      {/* Center Raw Kepo Mark Overlay */}
      <div className="relative z-10 flex flex-col items-center gap-3 pointer-events-none">
        <div className="px-5 py-2.5 rounded-2xl bg-brand-dark/75 backdrop-blur-md border border-white/[0.1] shadow-2xl">
          <img src="/kepo-logo-light.png" alt="Kepo" className="h-10 sm:h-12 w-auto object-contain select-none" />
        </div>
        <span className="font-mono text-[10px] uppercase tracking-[0.22em] text-brand-muted">
          {soundOn ? 'Live Audio Reactive Pulse' : 'Raw Sound · Zero Clutter'}
        </span>
      </div>

      {/* Sound Reactive Toggle */}
      <button
        type="button"
        onClick={onToggleSound}
        className="absolute bottom-3.5 right-3.5 z-20 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-brand-dark/80 hover:bg-brand-dark border border-white/[0.12] text-[11px] font-semibold text-brand-primary transition-colors cursor-pointer"
      >
        {soundOn ? <Volume2 className="w-3.5 h-3.5 text-brand-accent" /> : <VolumeX className="w-3.5 h-3.5 text-brand-muted" />}
        {soundOn ? 'Mute Pulse' : 'Hear Beat'}
      </button>
    </div>
  );
}

export function LandingPage() {
  const navigate = useNavigate();
  const [soundOn, setSoundOn] = useState(false);

  return (
    <div className="min-h-screen bg-brand-dark text-brand-primary relative overflow-hidden">
      {/* Subtle 60-30-10 Amber radial top atmosphere */}
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-[420px]"
        style={{
          background: 'radial-gradient(ellipse 65% 260px at 50% -20px, rgba(245, 158, 11, 0.14), transparent 72%)',
        }}
      />

      <header className="relative z-10 max-w-5xl mx-auto px-5 py-5 flex items-center justify-between">
        <Link to="/" className="inline-flex items-center gap-2">
          <img src="/kepo-logo-light.png" alt="Kepo" className="h-8 w-auto object-contain select-none" />
        </Link>
        <div className="flex items-center gap-3">
          <Link to="/discover" className="text-xs sm:text-sm font-semibold text-brand-muted hover:text-white transition-colors">
            Explore
          </Link>
          <Link
            to="/login"
            className="px-4 py-2 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-xs sm:text-sm font-semibold text-white transition-colors"
          >
            Sign In
          </Link>
        </div>
      </header>

      <main className="relative z-10 max-w-5xl mx-auto px-5 pt-6 pb-16 space-y-12">
        {/* Hero Copy */}
        <section className="text-center space-y-5 max-w-2xl mx-auto animate-blur-fade">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/10 border border-amber-500/25 font-mono text-[11px] text-amber-400">
            <Sparkles className="w-3 h-3" /> Fast · Free · Ad-Free
          </span>
          <h1 className="text-4xl sm:text-6xl font-black tracking-tight text-white leading-[1.05]">
            Music stripped to what matters.
          </h1>
          <p className="text-sm sm:text-base text-brand-muted max-w-lg mx-auto">
            Instant global discovery, clean lyrics, smart radio, and 320kbps streams—built to feel effortless on web and Android.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => navigate('/discover')}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-amber-500 hover:bg-amber-400 text-black text-sm font-bold transition-colors cursor-pointer shadow-lg shadow-amber-500/20"
            >
              <Play className="w-4 h-4 fill-current" /> Start Listening
            </button>
            <Link
              to="/login"
              className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-white/[0.07] hover:bg-white/[0.12] border border-white/[0.1] text-white text-sm font-semibold transition-colors"
            >
              Sign in with Google <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        </section>

        {/* Animated Audio-Reactive Stage */}
        <section>
          <AudioReactiveStage soundOn={soundOn} onToggleSound={() => setSoundOn((v) => !v)} />
        </section>

        {/* 3 Clean Feature Pillars */}
        <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="p-5 rounded-2xl bg-brand-surface border border-white/[0.07] space-y-2">
            <Headphones className="w-5 h-5 text-amber-400" />
            <h2 className="text-base font-bold text-white">Global + Indian Catalog</h2>
            <p className="text-xs text-brand-muted leading-relaxed">
              Clean global charts &amp; artist pages mapped lazily to high-bitrate streams with shared caching.
            </p>
          </div>
          <div className="p-5 rounded-2xl bg-brand-surface border border-white/[0.07] space-y-2">
            <Disc3 className="w-5 h-5 text-amber-400" />
            <h2 className="text-base font-bold text-white">Gapless Queue &amp; Radio</h2>
            <p className="text-xs text-brand-muted leading-relaxed">
              Next tracks pre-resolve in the background, with Autoplay Radio, Lyrics, and lockscreen controls.
            </p>
          </div>
          <div className="p-5 rounded-2xl bg-brand-surface border border-white/[0.07] space-y-2">
            <Sparkles className="w-5 h-5 text-amber-400" />
            <h2 className="text-base font-bold text-white">Built for Speed</h2>
            <p className="text-xs text-brand-muted leading-relaxed">
              Lightweight 115 kB bundle, instant repeat loads, and a stripped-down Kepo Android player.
            </p>
          </div>
        </section>
      </main>
    </div>
  );
}
