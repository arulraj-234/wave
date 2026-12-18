const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID || '';
const STATE_KEY = 'kepo_google_oauth_state';

export const isDirectGoogleConfigured = Boolean(GOOGLE_CLIENT_ID);

export function getGoogleRedirectUri(): string {
  return `${window.location.origin}/auth/callback`;
}

export function startDirectGoogleOAuth(): void {
  if (!GOOGLE_CLIENT_ID) {
    throw new Error('Google Client ID is not configured.');
  }
  const state = crypto.randomUUID();
  sessionStorage.setItem(STATE_KEY, state);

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
  const expected = sessionStorage.getItem(STATE_KEY);
  sessionStorage.removeItem(STATE_KEY);
  return Boolean(expected && returnedState && expected === returnedState);
}
