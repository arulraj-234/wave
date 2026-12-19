import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { apiRequest, setAuthSession } from '../../shared/api';
import {
  consumeGoogleOAuthState,
  getGoogleRedirectUri,
  isDirectGoogleConfigured,
  startDirectGoogleOAuth,
} from '../../shared/googleAuth';
import { isOAuthConfigured, signInWithOAuth, supabase } from '../../shared/supabase';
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

function OAuthButtons({ onError }: { onError: (msg: string) => void }) {
  const [busy, setBusy] = useState(false);

  const handleGoogle = async () => {
    setBusy(true);
    onError('');
    try {
      if (isDirectGoogleConfigured) {
        startDirectGoogleOAuth();
        return;
      }
      await signInWithOAuth('google');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Google sign-in failed');
      setBusy(false);
    }
  };

  if (!isDirectGoogleConfigured && !isOAuthConfigured) return null;

  return (
    <div className="space-y-3">
      <button
        type="button"
        onClick={handleGoogle}
        disabled={busy}
        className="w-full py-2.5 px-4 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.1] text-sm font-semibold text-white flex items-center justify-center gap-2.5 transition-colors disabled:opacity-50"
      >
        <GoogleIcon />
        {busy ? 'Redirecting...' : 'Continue with Google'}
      </button>
      <div className="flex items-center gap-3 text-[10px] uppercase tracking-wider text-brand-muted">
        <span className="h-px flex-1 bg-white/[0.08]" />
        or
        <span className="h-px flex-1 bg-white/[0.08]" />
      </div>
    </div>
  );
}

export function AuthCallbackPage() {
  const navigate = useNavigate();
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const finish = async () => {
      const search = new URLSearchParams(window.location.search);
      const oauthErr = search.get('error');
      if (oauthErr) {
        if (active) setError(`Google sign-in cancelled (${oauthErr}).`);
        return;
      }

      const code = search.get('code');
      const returnedState = search.get('state');
      if (code) {
        if (!consumeGoogleOAuthState(returnedState)) {
          if (active) setError('Invalid OAuth state. Please try signing in again.');
          return;
        }
        try {
          const res = await apiRequest<{ token: string; user: User }>('/v2/auth/oauth/google', {
            method: 'POST',
            body: JSON.stringify({ code, redirect_uri: getGoogleRedirectUri() }),
          });
          setAuthSession(res.token, res.user);
          if (res.user.role === 'admin') navigate('/admin', { replace: true });
          else navigate(res.user.onboarding_completed ? '/' : '/onboarding', { replace: true });
        } catch (err) {
          if (active) setError(err instanceof Error ? err.message : 'Failed to finish Google sign-in');
        }
        return;
      }

      if (!supabase) {
        if (active) setError('OAuth is not configured.');
        return;
      }
      const { data, error: sessionErr } = await supabase.auth.getSession();
      if (sessionErr || !data.session?.access_token) {
        if (active) setError(sessionErr?.message || 'Sign-in did not return a session.');
        return;
      }
      try {
        const res = await apiRequest<{ token: string; user: User }>('/v2/auth/oauth/supabase', {
          method: 'POST',
          body: JSON.stringify({ access_token: data.session.access_token }),
        });
        setAuthSession(res.token, res.user);
        if (res.user.role === 'admin') navigate('/admin', { replace: true });
        else navigate(res.user.onboarding_completed ? '/' : '/onboarding', { replace: true });
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Failed to finish sign-in');
      }
    };
    finish();
    return () => {
      active = false;
    };
  }, [navigate]);

  return (
    <div className="min-h-screen ambient-bg flex items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-3xl bg-brand-surface/90 border border-white/[0.08] p-7 text-center space-y-3">
        <img src="/kepo-logo-light.png" alt="Kepo" className="h-9 w-auto mx-auto object-contain select-none" />
        {error ? (
          <>
            <p className="text-xs text-red-300">{error}</p>
            <Link to="/login" className="inline-block text-xs font-semibold text-white underline">
              Back to Sign In
            </Link>
          </>
        ) : (
          <p className="text-sm text-brand-muted">Completing sign-in...</p>
        )}
      </div>
    </div>
  );
}

const GENRES = ['Pop', 'Bollywood', 'Hip-Hop', 'Indie', 'Lo-Fi', 'Punjabi', 'R&B', 'Rock', 'EDM', 'K-Pop'];
const LANGUAGES = ['English', 'Hindi', 'Punjabi', 'Tamil', 'Telugu', 'Korean', 'Japanese', 'Spanish'];
const ARTISTS = ['Arijit Singh', 'The Weeknd', 'Taylor Swift', 'Diljit Dosanjh', 'Anuv Jain', 'Kendrick Lamar', 'Shreya Ghoshal', 'BTS'];

export function LoginPage() {
  const navigate = useNavigate();
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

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
      else navigate(res.user.onboarding_completed ? '/' : '/onboarding', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen ambient-bg relative flex items-center justify-center p-4">
      <div className="dot-grid-bg pointer-events-none fixed inset-0" />
      <div className="relative z-10 w-full max-w-sm rounded-3xl bg-brand-surface/90 border border-white/[0.08] p-7 space-y-5 animate-blur-fade">
        <div>
          <img src="/kepo-logo-light.png" alt="Kepo" className="h-11 w-auto object-contain select-none mb-2" />
          <p className="text-xs text-brand-muted mt-1">Sign in to sync likes, playlists, and recommendations.</p>
        </div>

        {error && <p className="text-xs text-red-300 bg-red-500/10 border border-red-500/20 rounded-xl px-3 py-2">{error}</p>}

        <OAuthButtons onError={setError} />

        <form onSubmit={onSubmit} className="space-y-3">
          <input
            type="text"
            required
            placeholder="Email or username"
            value={loginId}
            onChange={(e) => setLoginId(e.target.value)}
            className="w-full bg-white/[0.05] border border-white/[0.08] rounded-xl px-4 py-3 text-sm outline-none focus:border-white/25"
          />
          <input
            type="password"
            required
            placeholder="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full bg-white/[0.05] border border-white/[0.08] rounded-xl px-4 py-3 text-sm outline-none focus:border-white/25"
          />
          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 rounded-xl bg-white text-black text-sm font-bold hover:bg-white/90 disabled:opacity-50"
          >
            {loading ? 'Signing in...' : 'Sign In'}
          </button>
        </form>

        <p className="text-xs text-brand-muted text-center">
          No account? <Link to="/register" className="text-white font-semibold">Create one</Link> ·{' '}
          <Link to="/" className="text-brand-muted hover:text-white">Continue browsing</Link>
        </p>
      </div>
    </div>
  );
}

export function RegisterPage() {
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<{ token: string; user: User }>('/v2/auth/register', {
        method: 'POST',
        body: JSON.stringify({ username, email, password }),
      });
      setAuthSession(res.token, res.user);
      navigate('/onboarding', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen ambient-bg relative flex items-center justify-center p-4">
      <div className="dot-grid-bg pointer-events-none fixed inset-0" />
      <div className="relative z-10 w-full max-w-sm rounded-3xl bg-brand-surface/90 border border-white/[0.08] p-7 space-y-5 animate-blur-fade">
        <div>
          <img src="/kepo-logo-light.png" alt="Kepo" className="h-10 w-auto object-contain select-none mb-2" />
          <h1 className="text-xl font-bold tracking-tight">Create account</h1>
          <p className="text-xs text-brand-muted mt-1">Start listening in seconds.</p>
        </div>

        {error && <p className="text-xs text-red-300 bg-red-500/10 border border-red-500/20 rounded-xl px-3 py-2">{error}</p>}

        <OAuthButtons onError={setError} />

        <form onSubmit={onSubmit} className="space-y-3">
          <input
            type="text"
            required
            placeholder="Username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            className="w-full bg-white/[0.05] border border-white/[0.08] rounded-xl px-4 py-3 text-sm outline-none focus:border-white/25"
          />
          <input
            type="email"
            required
            placeholder="Email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full bg-white/[0.05] border border-white/[0.08] rounded-xl px-4 py-3 text-sm outline-none focus:border-white/25"
          />
          <input
            type="password"
            required
            minLength={6}
            placeholder="Password (min 6 chars)"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full bg-white/[0.05] border border-white/[0.08] rounded-xl px-4 py-3 text-sm outline-none focus:border-white/25"
          />
          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 rounded-xl bg-white text-black text-sm font-bold hover:bg-white/90 disabled:opacity-50"
          >
            {loading ? 'Creating...' : 'Create Account'}
          </button>
        </form>

        <p className="text-xs text-brand-muted text-center">
          Already have an account? <Link to="/login" className="text-white font-semibold">Sign in</Link>
        </p>
      </div>
    </div>
  );
}

export function OnboardingPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [genres, setGenres] = useState<string[]>([]);
  const [languages, setLanguages] = useState<string[]>([]);
  const [artists, setArtists] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const toggle = (list: string[], setList: (next: string[]) => void, value: string) => {
    setList(list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);
  };

  const submit = async () => {
    setSaving(true);
    try {
      await apiRequest('/v2/auth/onboarding', {
        method: 'POST',
        body: JSON.stringify({ genres, languages, artists }),
      });
      await qc.invalidateQueries({ queryKey: ['home'] });
    } catch {
      // Allow continuing even if skipped/offline
    } finally {
      setSaving(false);
      navigate('/', { replace: true });
    }
  };

  const chipClass = (active: boolean) =>
    `px-3.5 py-2 rounded-full text-xs font-semibold border transition-colors ${
      active
        ? 'bg-white text-black border-white'
        : 'bg-white/[0.04] text-brand-primary border-white/[0.1] hover:border-white/30'
    }`;

  return (
    <div className="min-h-screen ambient-bg relative flex items-center justify-center p-4">
      <div className="dot-grid-bg pointer-events-none fixed inset-0" />
      <div className="relative z-10 w-full max-w-xl rounded-3xl bg-brand-surface/90 border border-white/[0.08] p-7 space-y-6 animate-blur-fade">
        <div>
          <img src="/kepo-logo-light.png" alt="Kepo" className="h-9 w-auto object-contain select-none mb-2" />
          <h1 className="text-xl font-bold tracking-tight">Make it yours</h1>
          <p className="text-xs text-brand-muted mt-1">Pick a few genres, languages, and artists to personalize your Discover feed.</p>
        </div>

        <section className="space-y-2.5">
          <h2 className="text-xs font-bold uppercase tracking-wider text-brand-muted">Genres</h2>
          <div className="flex flex-wrap gap-2">
            {GENRES.map((g) => (
              <button key={g} type="button" onClick={() => toggle(genres, setGenres, g)} className={chipClass(genres.includes(g))}>
                {g}
              </button>
            ))}
          </div>
        </section>

        <section className="space-y-2.5">
          <h2 className="text-xs font-bold uppercase tracking-wider text-brand-muted">Languages</h2>
          <div className="flex flex-wrap gap-2">
            {LANGUAGES.map((l) => (
              <button key={l} type="button" onClick={() => toggle(languages, setLanguages, l)} className={chipClass(languages.includes(l))}>
                {l}
              </button>
            ))}
          </div>
        </section>

        <section className="space-y-2.5">
          <h2 className="text-xs font-bold uppercase tracking-wider text-brand-muted">Artists</h2>
          <div className="flex flex-wrap gap-2">
            {ARTISTS.map((a) => (
              <button key={a} type="button" onClick={() => toggle(artists, setArtists, a)} className={chipClass(artists.includes(a))}>
                {a}
              </button>
            ))}
          </div>
        </section>

        <div className="flex items-center justify-between pt-2">
          <button
            type="button"
            onClick={() => navigate('/', { replace: true })}
            className="text-xs font-semibold text-brand-muted hover:text-white"
          >
            Skip for now
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={saving}
            className="px-6 py-2.5 rounded-full bg-white text-black text-xs font-bold hover:bg-white/90 disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Start listening'}
          </button>
        </div>
      </div>
    </div>
  );
}
