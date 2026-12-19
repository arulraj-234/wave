const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID || '';
const STATE_KEY = 'kepo_google_oauth_state';

export const isDirectGoogleConfigured = Boolean(GOOGLE_CLIENT_ID);

export function isEmbeddedAndroidWebView(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isCapacitorNative = Boolean(
    (window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.()
  );
  return isCapacitorNative || (/Android/i.test(ua) && /;\s*wv\)/i.test(ua));
}

export function getGoogleRedirectUri(): string {
  return `${window.location.origin}/auth/callback`;
}

export function startDirectGoogleOAuth(): void {
  if (!GOOGLE_CLIENT_ID) {
    throw new Error('Google Client ID is not configured.');
  }
  if (isEmbeddedAndroidWebView()) {
    throw new Error(
      'Google blocks sign-in inside embedded Android apps. Sign in with your email/password here instead.'
    );
  }
  const state = crypto.randomUUID();
  // Persist in localStorage so state survives full-page redirects reliably
  localStorage.setItem(STATE_KEY, state);

  const params = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    redirect_uri: getGoogleRedirectUri(),
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account',
  });

  window.location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
}

export function consumeGoogleOAuthState(returnedState: string | null): boolean {
  const expected = localStorage.getItem(STATE_KEY) || sessionStorage.getItem(STATE_KEY);
  localStorage.removeItem(STATE_KEY);
  sessionStorage.removeItem(STATE_KEY);
  return Boolean(expected && returnedState && expected === returnedState);
}
