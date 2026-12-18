import { createClient, type Provider } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || '';
const supabaseKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || '';

export const isOAuthConfigured = Boolean(supabaseUrl && supabaseKey);

export const supabase = isOAuthConfigured
  ? createClient(supabaseUrl, supabaseKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;

export async function signInWithOAuth(provider: Provider): Promise<void> {
  if (!supabase) {
    throw new Error('OAuth is not configured yet (set VITE_SUPABASE_URL & VITE_SUPABASE_PUBLISHABLE_KEY).');
  }
  const { error } = await supabase.auth.signInWithOAuth({
    provider,
    options: {
      redirectTo: `${window.location.origin}/auth/callback`,
    },
  });
  if (error) throw error;
}
