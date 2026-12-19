import { useState } from 'react';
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

export function LandingPage() {
  const navigate = useNavigate();
  const [loginOpen, setLoginOpen] = useState(false);
  const [hoveredNav, setHoveredNav] = useState<string | null>(null);
  const [recordAngle, setRecordAngle] = useState(0);
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  // Real vinyl records spin clockwise (+deg). Every hover advances +30deg forward.
  const handleNavEnter = (label: string) => {
    if (hoveredNav !== label) {
      setHoveredNav(label);
      setRecordAngle((a) => a + 30);
    }
  };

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
      if (res.user.role === 'admin') navigate('/admin', { replace: true });
      else navigate(res.user.onboarding_completed ? '/discover' : '/onboarding', { replace: true });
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
    <div className="min-h-screen bg-[#0a0a0c] text-[#f4f4f2] relative overflow-hidden flex flex-col justify-between select-none">
      {/* Subtle architectural dark grid + crimson center glow + vignette */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(255,255,255,0.03) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.03) 1px, transparent 1px)',
          backgroundSize: '64px 64px',
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(circle at 50% 48%, rgba(217,32,39,0.16) 0%, rgba(217,32,39,0.04) 28%, rgba(10,10,12,0) 60%), radial-gradient(circle at 50% 50%, transparent 45%, rgba(0,0,0,0.75) 100%)',
        }}
      />

      {/* Dark Vinyl Record centerpiece that rotates smoothly as you hover different buttons */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 flex items-center justify-center"
      >
        <div
          className="relative rounded-full flex items-center justify-center transition-transform duration-700 ease-out"
          style={{
            width: 'min(78vw, 560px)',
            height: 'min(78vw, 560px)',
            transform: `rotate(${recordAngle}deg) scale(${hoveredNav ? 1.03 : 1})`,
            background: [
              // Diagonal vinyl light sheen
              'conic-gradient(from 35deg, transparent 0deg, rgba(255,255,255,0.08) 28deg, transparent 62deg, transparent 180deg, rgba(255,255,255,0.07) 210deg, transparent 245deg)',
              // Fine pressed vinyl grooves
              'repeating-radial-gradient(circle at center, #0e0e11 0px, #0e0e11 2px, #17171b 3px, #0b0b0e 4px)',
            ].join(', '),
            boxShadow: hoveredNav
              ? '0 0 0 1px rgba(255,255,255,0.14), 0 0 90px rgba(217,32,39,0.22), 0 28px 80px rgba(0,0,0,0.85)'
              : '0 0 0 1px rgba(255,255,255,0.08), 0 0 55px rgba(217,32,39,0.12), 0 24px 70px rgba(0,0,0,0.8)',
          }}
        >
          {/* Lead-in / run-out groove accent rings */}
          <div
            className="absolute rounded-full border border-white/[0.08]"
            style={{ width: '92%', height: '92%' }}
          />
          <div
            className="absolute rounded-full border border-white/[0.06]"
            style={{ width: '68%', height: '68%' }}
          />

          {/* Tiny groove markers around the record edge so rotation reads clearly */}
          {[0, 90, 180, 270].map((deg) => (
            <span
              key={deg}
              className="absolute w-1 h-3 bg-[#d92027]/70"
              style={{
                top: '50%',
                left: '50%',
                transform: `translate(-50%, -50%) rotate(${deg}deg) translateY(calc(min(78vw, 560px) * -0.44))`,
              }}
            />
          ))}

          {/* Matte dark + crimson center vinyl label */}
          <div
            className="absolute rounded-full bg-[#111113] border border-[#d92027]/55 flex items-center justify-center"
            style={{
              width: 'min(34vw, 220px)',
              height: 'min(34vw, 220px)',
              boxShadow: 'inset 0 0 36px rgba(217,32,39,0.22), 0 0 24px rgba(0,0,0,0.75)',
            }}
          >
            <div className="absolute inset-3 rounded-full border border-dashed border-white/15" />
            <span className="absolute top-5 font-mono text-[8px] tracking-[0.28em] text-white/45 uppercase">
              SIDE A · 33 RPM
            </span>
            <img
              src="/kepo-mark-light.png"
              alt=""
              className="relative w-20 sm:w-28 h-auto object-contain opacity-95 drop-shadow-[0_0_22px_rgba(217,32,39,0.45)]"
            />
            <span className="absolute bottom-5 font-mono text-[8px] tracking-[0.28em] text-[#ff3b3f]/80 uppercase">
              KEPO
            </span>
          </div>
        </div>
      </div>

      {/* Top Editorial Utility Bar */}
      <header className="relative z-20 px-5 sm:px-8 py-5 flex items-start justify-between">
        <div className="flex items-center gap-6">
          <img src="/kepo-logo-light.png" alt="Kepo" className="h-9 sm:h-11 w-auto object-contain" />
          <p className="hidden sm:block font-mono text-[10px] leading-tight uppercase tracking-wider text-white/45">
            Raw sound.
            <br />
            Zero clutter.
          </p>
        </div>

        <div className="flex items-center gap-5">
          <Link
            to="/discover"
            className="font-mono text-[11px] uppercase tracking-wider text-white/60 hover:text-white transition-colors"
          >
            Browse
          </Link>
          <button
            type="button"
            onMouseEnter={() => handleNavEnter('TUNE IN')}
            onMouseLeave={() => setHoveredNav(null)}
            onClick={() => setLoginOpen(true)}
            className="px-3.5 py-1.5 border border-white/80 text-[11px] font-mono uppercase tracking-wider text-white hover:bg-[#d92027] hover:border-[#d92027] transition-colors cursor-pointer"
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
            onMouseEnter={() => handleNavEnter(item.label)}
            onMouseLeave={() => setHoveredNav(null)}
            onClick={item.action}
            className="group py-2.5 font-mono text-xs sm:text-sm tracking-[0.2em] text-white/75 hover:text-[#ff3b3f] transition-colors cursor-pointer"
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
          <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-white leading-[1.03]">
            <span className="font-mono font-normal text-xl sm:text-3xl text-[#ff3b3f] align-middle mr-2">
              ①
            </span>
            Drop the needle on everything.
          </h1>
          <div className="mt-3 flex items-center gap-3">
            <div className="flex items-end gap-[3px] h-3.5" aria-hidden="true">
              <span className="w-[2px] h-2 bg-[#d92027] eq-bar" />
              <span className="w-[2px] h-3.5 bg-[#ff3b3f] eq-bar" style={{ animationDelay: '0.15s' }} />
              <span className="w-[2px] h-2.5 bg-[#d92027] eq-bar" style={{ animationDelay: '0.3s' }} />
              <span className="w-[2px] h-3 bg-white/70 eq-bar" style={{ animationDelay: '0.45s' }} />
            </div>
            <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-white/45">
              Stream instant · No noise
            </span>
          </div>
        </div>

        {/* Minimal LED Hardware Widget -> opens Login */}
        <button
          type="button"
          onMouseEnter={() => handleNavEnter('TUNE IN')}
          onMouseLeave={() => setHoveredNav(null)}
          onClick={() => setLoginOpen(true)}
          className="shrink-0 w-28 sm:w-32 bg-[#141416] border border-white/20 p-2 hover:border-[#d92027] transition-colors cursor-pointer text-left"
        >
          <div className="border border-[#d92027]/50 bg-[#09090b] px-2 py-2 flex flex-col items-center gap-1.5">
            <span className="font-mono text-[9px] tracking-[0.16em] text-[#ff3b3f] uppercase text-center leading-tight">
              TUNE IN
              <br />
              SIGN IN
            </span>
            <span className="w-1.5 h-5 bg-[#ff3b3f] shadow-[0_0_10px_#ff3b3f]" />
          </div>
        </button>
      </footer>

      {/* Stark Dark Tilted Editorial Login Modal (underline-only inputs, zero rounded SaaS boxes) */}
      {loginOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div
            style={{ transform: 'rotate(-0.6deg)' }}
            className="w-full max-w-md bg-[#111113] text-white border border-white/15 p-7 sm:p-9 shadow-2xl relative"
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
