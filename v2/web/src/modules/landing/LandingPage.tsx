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

function Logo3DStage() {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, mx: 50, my: 50 });
  const targetRef = useRef({ rx: 0, ry: 0, mx: 50, my: 50 });
  const hoveringRef = useRef(false);

  useEffect(() => {
    let raf = 0;
    const loop = (t: number) => {
      const sec = t * 0.001;
      if (!hoveringRef.current) {
        // Smooth figure-8 3D float when idle
        targetRef.current = {
          rx: Math.sin(sec * 0.9) * 8,
          ry: Math.cos(sec * 0.7) * 14,
          mx: 50 + Math.sin(sec * 0.7) * 20,
          my: 50 + Math.cos(sec * 0.9) * 15,
        };
      }
      setTilt((prev) => ({
        rx: prev.rx + (targetRef.current.rx - prev.rx) * 0.08,
        ry: prev.ry + (targetRef.current.ry - prev.ry) * 0.08,
        mx: prev.mx + (targetRef.current.mx - prev.mx) * 0.08,
        my: prev.my + (targetRef.current.my - prev.my) * 0.08,
      }));
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  const handleMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!stageRef.current) return;
    hoveringRef.current = true;
    const r = stageRef.current.getBoundingClientRect();
    const nx = (e.clientX - r.left) / r.width;
    const ny = (e.clientY - r.top) / r.height;
    targetRef.current = {
      rx: (0.5 - ny) * 24,
      ry: (nx - 0.5) * 32,
      mx: nx * 100,
      my: ny * 100,
    };
  };

  return (
    <div
      ref={stageRef}
      onMouseMove={handleMove}
      onMouseLeave={() => {
        hoveringRef.current = false;
      }}
      style={{ perspective: '900px' }}
      className="relative w-full max-w-md h-44 sm:h-52 flex items-center justify-center select-none"
    >
      {/* Subtle volumetric radial halo behind the 3D logo */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-full blur-3xl transition-opacity duration-500"
        style={{
          background: `radial-gradient(circle at ${tilt.mx}% ${tilt.my}%, rgba(255,255,255,0.16), transparent 62%)`,
        }}
      />

      {/* Layered 3D Extruded Kepo Logo */}
      <div
        style={{
          transform: `rotateX(${tilt.rx.toFixed(2)}deg) rotateY(${tilt.ry.toFixed(2)}deg)`,
          transformStyle: 'preserve-3d',
        }}
        className="relative flex items-center justify-center"
      >
        {/* Depth extrusion shadow layers */}
        {[1, 2, 3, 4, 5].map((layer) => (
          <img
            key={layer}
            src="/kepo-logo-light.png"
            alt=""
            aria-hidden="true"
            style={{
              transform: `translateZ(${-layer * 4}px)`,
              opacity: 0.16 - layer * 0.025,
              filter: 'brightness(0.45) blur(0.6px)',
            }}
            className="absolute h-20 sm:h-24 w-auto object-contain pointer-events-none"
          />
        ))}

        {/* Front crisp face */}
        <img
          src="/kepo-logo-light.png"
          alt="Kepo"
          style={{
            transform: 'translateZ(18px)',
            filter: 'drop-shadow(0 18px 32px rgba(0, 0, 0, 0.9))',
          }}
          className="relative h-20 sm:h-24 w-auto object-contain pointer-events-none"
        />
      </div>
    </div>
  );
}

export function LandingPage() {
  const navigate = useNavigate();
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

  return (
    <div className="min-h-screen bg-brand-dark text-brand-primary flex flex-col items-center justify-center p-5 relative overflow-hidden">
      <div className="w-full max-w-sm flex flex-col items-center space-y-6">
        <Logo3DStage />

        <div className="w-full space-y-4">
          {error && (
            <p className="text-xs text-red-300 bg-red-500/10 border border-red-500/20 rounded-xl px-3 py-2 text-center">
              {error}
            </p>
          )}

          {(isDirectGoogleConfigured || isOAuthConfigured) && (
            <button
              type="button"
              onClick={handleGoogle}
              className="w-full py-3 px-4 rounded-xl bg-white text-black hover:bg-white/90 text-sm font-bold flex items-center justify-center gap-2.5 transition-colors cursor-pointer"
            >
              <GoogleIcon />
              Continue with Google
            </button>
          )}

          <div className="flex items-center gap-3 text-[10px] uppercase tracking-widest text-brand-muted">
            <span className="h-px flex-1 bg-white/[0.08]" />
            or
            <span className="h-px flex-1 bg-white/[0.08]" />
          </div>

          <form onSubmit={onSubmit} className="space-y-2.5">
            <input
              type="text"
              required
              placeholder="Email or username"
              value={loginId}
              onChange={(e) => setLoginId(e.target.value)}
              className="w-full bg-white/[0.04] border border-white/[0.09] rounded-xl px-4 py-3 text-sm outline-none focus:border-white/30 transition-colors"
            />
            <input
              type="password"
              required
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full bg-white/[0.04] border border-white/[0.09] rounded-xl px-4 py-3 text-sm outline-none focus:border-white/30 transition-colors"
            />
            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 rounded-xl bg-white/[0.09] hover:bg-white/[0.15] border border-white/[0.1] text-white text-sm font-semibold transition-colors disabled:opacity-50 cursor-pointer"
            >
              {loading ? 'Signing in...' : 'Sign In'}
            </button>
          </form>

          <div className="flex items-center justify-between text-xs text-brand-muted pt-1">
            <Link to="/register" className="hover:text-white transition-colors">
              Create account
            </Link>
            <Link to="/discover" className="hover:text-white transition-colors">
              Continue as guest →
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
