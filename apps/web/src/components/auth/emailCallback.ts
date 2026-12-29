import type { AuthChangeEvent, Session } from '@supabase/supabase-js';
import { supabase, supabaseConfig } from '../../lib/supabase';

/** Link to the password page for an account an Admin has just created. */
export function passwordSetupLink(origin: string, tokenHash: string) {
  return `${origin}/reset-password#${new URLSearchParams({ type: 'recovery', token_hash: tokenHash })}`;
}

export function parseEmailCallback(url: URL) {
  const fragment = new URLSearchParams(url.hash.slice(1));
  const type = fragment.get('type');
  return {
    hash: fragment.get('token_hash'),
    accessToken: fragment.get('access_token'),
    hasRefreshToken: fragment.has('refresh_token'),
    type,
    errorCode: fragment.get('error_code') ?? url.searchParams.get('error_code'),
    failed: fragment.has('error') || url.searchParams.has('error'),
  };
}

// The provider consumes implicit callback fragments as part of initialization.
// Capture the initial URL before the React tree mounts or the SDK clears it.
const initialUrl = typeof window === 'undefined' ? null : new URL(window.location.href);
const incoming = initialUrl ? parseEmailCallback(initialUrl) : null;
const legacyType = initialUrl?.pathname === '/reset-password' && incoming?.type === 'recovery' ? 'recovery'
  : ['/login', '/verify-email'].includes(initialUrl?.pathname ?? '') && ['signup', 'email'].includes(incoming?.type ?? '') ? 'email' : null;
let legacyCallback: Promise<Session | null> | null = null;

if (!supabaseConfig.isMock && legacyType && incoming?.accessToken && incoming.hasRefreshToken && !incoming.failed) {
  const accessToken = incoming.accessToken;
  let unsubscribe: (() => void) | undefined;
  legacyCallback = new Promise<Session | null>(resolve => {
    const callbackEvent = legacyType === 'recovery' ? 'PASSWORD_RECOVERY' : 'SIGNED_IN';
    let timer: number;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event: AuthChangeEvent, session: Session | null) => {
      if (event === callbackEvent && session?.access_token === accessToken) resolve(session);
    });
    // The SDK can emit the callback in a task after initialize() resolves.
    // Leave the listener in place until the matching event or bounded timeout.
    const result = supabase.auth.initialize() as Promise<{ error: unknown }>;
    void result.then(({ error }) => {
      if (error) resolve(null);
      else timer = window.setTimeout(() => resolve(null), 1500);
    }, () => resolve(null));
    unsubscribe = () => {
      window.clearTimeout(timer);
      subscription.unsubscribe();
    };
  });
  void legacyCallback.then(() => unsubscribe?.());
}

export const hasLegacyConfirmation = legacyType === 'email' ||
  (initialUrl?.pathname === '/login' && incoming?.errorCode === 'otp_expired');

export async function redeemEmailLink(type: 'email' | 'recovery', tokenHash?: string): Promise<Session | null> {
  if (supabaseConfig.isMock) return null;
  if (tokenHash) {
    const { data, error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    if (error || !data.session || (type === 'email' && !data.user?.email_confirmed_at)) return null;
    return data.session;
  }
  if (legacyType !== type || incoming?.failed) return null;
  const callback = legacyCallback;
  legacyCallback = null;
  const session = await callback;
  return session && (type !== 'email' || session.user.email_confirmed_at) ? session : null;
}

export function clearEmailFragment() {
  if (window.location.hash) history.replaceState(history.state, '', window.location.pathname + window.location.search);
}

const pendingKey = 'visionguard:verification-pending';
export const resendDelay = 60_000;
export type PendingEmail = { email: string; retryAt: number };

export function savePendingEmail(value: PendingEmail | null) {
  try {
    if (value) sessionStorage.setItem(pendingKey, JSON.stringify(value));
    else sessionStorage.removeItem(pendingKey);
  } catch { /* Router state is sufficient for the current visit. */ }
}

export function getPendingEmail(): PendingEmail | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(pendingKey) ?? 'null');
    return typeof value?.email === 'string' && Number.isFinite(value.retryAt) ? value : null;
  } catch { return null; }
}
