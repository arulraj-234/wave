import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { apiRequest, setAuthSession } from '../../shared/api';
import { isDirectGoogleConfigured, startDirectGoogleOAuth } from '../../shared/googleAuth';
import { isOAuthConfigured, signInWithOAuth } from '../../shared/supabase';
import type { User } from '../../shared/types';

function GoogleIcon() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
      <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
    </svg>
  );
}

/**
 * Interactive 3D-like Chrome Rig + Spinning Vinyl Spindle + Crimson/Chrome Kepo Emblem
 * Inspired by dark-pop editorial + industrial chrome aesthetics, adapted to a music-rig motif.
 */
function ChromeMusicRigStage({ hoveredNav }: { hoveredNav: string | null }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pointerRef = useRef({ x: 0.5, y: 0.5, active: false });
  const kImgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    const img = new Image();
    img.src = '/kepo-mark-dark.png';
    img.onload = () => {
      kImgRef.current = img;
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    let smoothX = 0.5;
    let smoothY = 0.5;

    // Subtle dark embers / dust particles
    const specks = Array.from({ length: 28 }, (_, i) => ({
      x: (i * 0.137) % 1,
      y: (i * 0.293) % 1,
      r: 0.8 + (i % 3) * 0.7,
      vy: 0.00018 + (i % 4) * 0.00009,
      red: i % 5 === 0,
    }));

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    const onMove = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      pointerRef.current = {
        x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
        y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
        active: true,
      };
    };
    window.addEventListener('mousemove', onMove);

    const draw = (t: number) => {
      const rect = canvas.getBoundingClientRect();
      const w = rect.width;
      const h = rect.height;
      const sec = t * 0.001;

      if (!pointerRef.current.active) {
        pointerRef.current.x = 0.5 + Math.sin(sec * 0.6) * 0.08;
        pointerRef.current.y = 0.45 + Math.cos(sec * 0.5) * 0.05;
      }
      smoothX += (pointerRef.current.x - smoothX) * 0.07;
      smoothY += (pointerRef.current.y - smoothY) * 0.07;

      const cx = w * 0.5 + (smoothX - 0.5) * 55;
      const cy = h * 0.54 + (smoothY - 0.5) * 28;

      ctx.clearRect(0, 0, w, h);

      // 1. Subtle paper/concrete grain flecks & crimson embers
      for (const s of specks) {
        s.y -= s.vy;
        if (s.y < 0) s.y = 1;
        ctx.fillStyle = s.red ? 'rgba(217, 32, 39, 0.42)' : 'rgba(18, 18, 18, 0.14)';
        ctx.beginPath();
        ctx.arc(s.x * w, s.y * h, s.r, 0, Math.PI * 2);
        ctx.fill();
      }

      // 2. Top chrome gantry mount + coiled cable (left) + suspension wire (center)
      const gantryW = Math.min(260, w * 0.58);
      const gantryH = 38;
      const gx = w * 0.5 - gantryW / 2;
      const gy = 0;

      const chromeGrad = ctx.createLinearGradient(gx, 0, gx + gantryW, gantryH);
      chromeGrad.addColorStop(0, '#2a2a2c');
      chromeGrad.addColorStop(0.25, '#f2f2f2');
      chromeGrad.addColorStop(0.5, '#8c8c90');
      chromeGrad.addColorStop(0.75, '#ffffff');
      chromeGrad.addColorStop(1, '#3a3a3d');

      ctx.fillStyle = chromeGrad;
      ctx.beginPath();
      ctx.roundRect(gx, gy - 6, gantryW, gantryH + 6, [0, 0, 14, 14]);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.35)';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Gantry bolts
      for (const bx of [gx + gantryW * 0.28, gx + gantryW * 0.72]) {
        ctx.beginPath();
        ctx.arc(bx, 18, 9, 0, Math.PI * 2);
        ctx.fillStyle = '#18181a';
        ctx.fill();
        ctx.strokeStyle = '#d4d4d8';
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      // Coiled chrome spring cable on the left
      const cableTopX = gx + gantryW * 0.2;
      const cableBotX = cx - 22;
      const cableBotY = cy - 78;
      ctx.strokeStyle = '#3f3f46';
      ctx.lineWidth = 2.2;
      for (let i = 0; i < 16; i++) {
        const p = i / 15;
        const rx = cableTopX + (cableBotX - cableTopX) * p + Math.sin(p * Math.PI) * -14;
        const ry = 36 + (cableBotY - 36) * p;
        ctx.beginPath();
        ctx.ellipse(rx, ry, 10, 4.5, 0.15, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Center tension wire
      ctx.beginPath();
      ctx.moveTo(w * 0.5, 36);
      ctx.lineTo(cx, cy - 86);
      ctx.strokeStyle = 'rgba(20, 20, 22, 0.55)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // 3. Articulated Chrome Spindle / Clamp Head
      const headGrad = ctx.createLinearGradient(cx - 28, cy - 90, cx + 28, cy - 40);
      headGrad.addColorStop(0, '#f4f4f5');
      headGrad.addColorStop(0.5, '#6b6b70');
      headGrad.addColorStop(1, '#e4e4e7');
      ctx.fillStyle = headGrad;
      ctx.beginPath();
      ctx.roundRect(cx - 18, cy - 92, 36, 44, 6);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.4)';
      ctx.stroke();

      // 4. Outer vinyl/chrome concentric sound rings (tilt with mouse for 3D depth)
      const tiltScaleY = 0.92 + (smoothY - 0.5) * 0.14;
      const ringRadius = Math.min(138, w * 0.25);

      ctx.save();
      ctx.translate(cx, cy + 16);
      ctx.scale(1, tiltScaleY);

      // Grooved dark vinyl disc
      const vinylGrad = ctx.createRadialGradient(0, 0, 12, 0, 0, ringRadius);
      vinylGrad.addColorStop(0, '#18181b');
      vinylGrad.addColorStop(0.55, '#09090b');
      vinylGrad.addColorStop(0.88, '#1f1f23');
      vinylGrad.addColorStop(1, '#09090b');
      ctx.fillStyle = vinylGrad;
      ctx.beginPath();
      ctx.arc(0, 0, ringRadius, 0, Math.PI * 2);
      ctx.fill();

      // Specular chrome rim
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Spinning grooves
      ctx.rotate(sec * (hoveredNav ? 1.4 : 0.45));
      for (let r = 36; r < ringRadius - 8; r += 12) {
        ctx.beginPath();
        ctx.arc(0, 0, r, 0.2, Math.PI * 1.4);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      ctx.restore();

      // 5. Center 3D Crimson-Chrome 'K' Mark
      const kSize = Math.min(132, w * 0.24);
      ctx.save();
      ctx.translate(cx, cy + 16);
      ctx.rotate(Math.sin(sec * 0.9) * 0.05 + (smoothX - 0.5) * 0.14);

      // Crimson glow behind K
      const glow = ctx.createRadialGradient(0, 0, 4, 0, 0, kSize * 0.72);
      glow.addColorStop(0, 'rgba(217, 32, 39, 0.85)');
      glow.addColorStop(0.55, 'rgba(217, 32, 39, 0.25)');
      glow.addColorStop(1, 'rgba(217, 32, 39, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, 0, kSize * 0.72, 0, Math.PI * 2);
      ctx.fill();

      if (kImgRef.current) {
        // Extruded dark chrome shadow
        ctx.globalAlpha = 0.55;
        ctx.drawImage(kImgRef.current, -kSize * 0.48 + 4, -kSize * 0.48 + 6, kSize * 0.96, kSize * 0.96);
        // Crisp white-tinted front K
        ctx.globalAlpha = 1;
        ctx.filter = 'invert(1) drop-shadow(0 0 12px rgba(217, 32, 39, 0.8))';
        ctx.drawImage(kImgRef.current, -kSize * 0.48, -kSize * 0.48, kSize * 0.96, kSize * 0.96);
        ctx.filter = 'none';
      }
      ctx.restore();

      // 6. Articulated left/right chrome clamp arms gripping the disc
      for (const dir of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(cx + dir * 14, cy - 52);
        ctx.quadraticCurveTo(cx + dir * (ringRadius + 24), cy - 30, cx + dir * (ringRadius + 6), cy + 54);
        ctx.strokeStyle = '#d4d4d8';
        ctx.lineWidth = 5;
        ctx.lineCap = 'round';
        ctx.stroke();

        ctx.strokeStyle = '#27272a';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }

      raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      window.removeEventListener('mousemove', onMove);
    };
  }, [hoveredNav]);

  return <canvas ref={canvasRef} className="absolute inset-0 w-full h-full pointer-events-none" />;
}

export function LandingPage() {
  const navigate = useNavigate();
  const [loginOpen, setLoginOpen] = useState(false);
  const [hoveredNav, setHoveredNav] = useState<string | null>(null);
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleGoogle = async () => {
    setError('');
    try {
      if (isDirectGoogleConfigured) {
        startDirectGoogleOAuth();
        return;
      }
      await signInWithOAuth('google');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in failed');
    }
  };

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<{ token: string; user: User }>('/v2/auth/login', {
        method: 'POST',
        body: JSON.stringify({ login_id: loginId, password }),
      });
      setAuthSession(res.token, res.user);
      navigate(res.user.onboarding_completed ? '/discover' : '/onboarding', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  };

  const navItems = [
    { label: 'DISCOVER', action: () => navigate('/discover') },
    { label: 'SEARCH', action: () => navigate('/search') },
    { label: 'SIGN IN', action: () => setLoginOpen(true) },
    { label: 'REGISTER', action: () => navigate('/register') },
  ];

  return (
    <div
      style={{
        backgroundColor: '#e4e4e2',
        backgroundImage:
          'radial-gradient(rgba(0,0,0,0.04) 1px, transparent 0), radial-gradient(circle at 50% 45%, #efefef 0%, #d9d9d6 100%)',
        backgroundSize: '18px 18px, 100% 100%',
      }}
      className="min-h-screen text-[#121213] relative overflow-hidden flex flex-col justify-between select-none"
    >
      {/* Interactive Chrome Music Rig Stage */}
      <ChromeMusicRigStage hoveredNav={hoveredNav} />

      {/* Top Editorial Utility Bar */}
      <header className="relative z-20 px-5 sm:px-8 py-5 flex items-start justify-between">
        <div className="flex items-center gap-6">
          <img src="/kepo-logo-dark.png" alt="Kepo" className="h-9 sm:h-11 w-auto object-contain" />
          <p className="hidden sm:block font-mono text-[10px] leading-tight uppercase tracking-wider text-black/60">
            Raw sound.
            <br />
            Zero clutter.
          </p>
        </div>

        <div className="flex items-center gap-4">
          <Link to="/discover" className="font-mono text-[11px] uppercase tracking-wider text-black/70 hover:text-black">
            Browse
          </Link>
          <button
            type="button"
            onClick={() => setLoginOpen(true)}
            className="px-3.5 py-1.5 border border-black text-[11px] font-mono uppercase tracking-wider text-black hover:bg-black hover:text-white transition-colors cursor-pointer"
          >
            TUNE IN
          </button>
        </div>
      </header>

      {/* Center 4-Column Horizontal Monospace Nav Band */}
      <nav className="relative z-20 px-6 sm:px-14 grid grid-cols-2 sm:grid-cols-4 gap-4 items-center text-center">
        {navItems.map((item) => (
          <button
            key={item.label}
            type="button"
            onMouseEnter={() => setHoveredNav(item.label)}
            onMouseLeave={() => setHoveredNav(null)}
            onClick={item.action}
            className="group py-2 font-mono text-xs sm:text-sm tracking-[0.18em] text-black/80 hover:text-[#d92027] transition-colors cursor-pointer"
          >
            <span className="relative inline-block">
              {item.label}
              <span className="block h-[1px] w-0 group-hover:w-full bg-[#d92027] transition-all duration-300" />
            </span>
          </button>
        ))}
      </nav>

      {/* Bottom Editorial Anchor + Hardware Login Trigger */}
      <footer className="relative z-20 px-5 sm:px-8 pb-6 flex items-end justify-between gap-4">
        <div className="max-w-xs sm:max-w-md">
          <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-black leading-[1.02]">
            <span className="font-mono font-normal text-xl sm:text-3xl align-middle mr-2">①</span>
            Drop the needle on everything.
          </h1>
        </div>

        {/* Arcade/Studio LED Hardware Widget -> opens Login */}
        <button
          type="button"
          onClick={() => setLoginOpen(true)}
          className="shrink-0 w-28 sm:w-32 bg-[#141416] border-2 border-[#3f3f46] p-2 shadow-2xl hover:border-[#d92027] transition-colors cursor-pointer text-left"
        >
          <div className="border border-[#d92027]/60 bg-[#09090b] px-2 py-2 flex flex-col items-center gap-1">
            <span className="font-mono text-[9px] tracking-[0.16em] text-[#ff3b3f] uppercase text-center leading-tight">
              TUNE IN
              <br />
              SIGN IN
            </span>
            <span className="w-1.5 h-5 bg-[#ff3b3f] shadow-[0_0_8px_#ff3b3f]" />
          </div>
        </button>
      </footer>

      {/* Stark Dark Tilted Editorial Login Modal (underline-only inputs, zero rounded SaaS boxes) */}
      {loginOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div
            style={{ transform: 'rotate(-0.8deg)' }}
            className="w-full max-w-md bg-[#121214] text-white border border-white/15 p-7 sm:p-9 shadow-2xl relative"
          >
            <div className="flex items-start justify-between mb-6">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-white/50">
                  / KEPO — ACCESS /
                </p>
                <h2 className="text-2xl font-bold tracking-tight mt-1">Sign In</h2>
              </div>
              <button
                type="button"
                onClick={() => setLoginOpen(false)}
                className="px-2.5 py-1 border border-white/25 font-mono text-[10px] uppercase tracking-wider text-white/80 hover:bg-white hover:text-black transition-colors cursor-pointer"
              >
                ↩ BACK
              </button>
            </div>

            {error && (
              <p className="mb-4 font-mono text-xs text-[#ff5c60] border-l-2 border-[#d92027] pl-3 py-1">
                {error}
              </p>
            )}

            {(isDirectGoogleConfigured || isOAuthConfigured) && (
              <button
                type="button"
                onClick={handleGoogle}
                className="w-full py-2.5 px-4 border border-white/25 bg-white text-black hover:bg-white/90 font-mono text-xs uppercase tracking-wider font-bold flex items-center justify-center gap-2.5 transition-colors cursor-pointer mb-5"
              >
                <GoogleIcon />
                Continue with Google
              </button>
            )}

            <form onSubmit={onSubmit} className="space-y-5">
              <div>
                <label className="block font-mono text-[10px] uppercase tracking-widest text-white/50 mb-1">
                  EMAIL / USERNAME
                </label>
                <input
                  type="text"
                  required
                  value={loginId}
                  onChange={(e) => setLoginId(e.target.value)}
                  className="w-full bg-transparent border-b border-white/25 focus:border-[#d92027] py-2 text-sm text-white outline-none transition-colors"
                />
              </div>

              <div>
                <label className="block font-mono text-[10px] uppercase tracking-widest text-white/50 mb-1">
                  PASSWORD
                </label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full bg-transparent border-b border-white/25 focus:border-[#d92027] py-2 text-sm text-white outline-none transition-colors"
                />
              </div>

              <div className="pt-2 flex items-center justify-between gap-3">
                <button
                  type="submit"
                  disabled={loading}
                  className="px-6 py-2.5 border border-white text-xs font-mono uppercase tracking-widest text-white hover:bg-[#d92027] hover:border-[#d92027] transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {loading ? 'SIGNING IN...' : 'ENTER →'}
                </button>
                <Link
                  to="/register"
                  className="font-mono text-[11px] uppercase tracking-wider text-white/60 hover:text-white"
                >
                  Create account
                </Link>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
