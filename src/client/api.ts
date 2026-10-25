'use client';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let client: SupabaseClient | null | undefined;
export function browserSupabase(): SupabaseClient | null {
  if (client !== undefined) return client;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  // Invitation/recovery fragments are consumed deliberately on /auth/password.
  // Do not let an unrelated page silently accept credentials from its URL.
  client = url && key ? createClient(url, key, { auth: { flowType: 'implicit', detectSessionInUrl: false } }) : null;
  return client;
}

export async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  if (!path.startsWith('/api/') || path.includes('://')) throw new Error('不正なリクエスト先です。');
  const headers = new Headers(options.headers);
  if (options.body) headers.set('Content-Type', 'application/json');
  const supabase = browserSupabase();
  if (supabase) {
    const { data, error } = await supabase.auth.getSession();
    if (error) throw new Error('ログイン状態を確認できません。もう一度ログインしてください。');
    if (data.session) headers.set('Authorization', `Bearer ${data.session.access_token}`);
  }
  let response: Response;
  try { response = await fetch(path, { ...options, headers, cache: 'no-store' }); }
  catch { throw new Error('通信できませんでした。接続を確認して、もう一度お試しください。'); }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `処理に失敗しました（${response.status}）。`);
  return body as T;
}
