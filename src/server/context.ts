import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { resolve } from 'node:path';
import { HttpError, type Store } from './store';
import { SupabaseStore } from './supabase-store';

export type RequestContext = { store: Store; userId: string; mode: 'local' | 'supabase'; client?: SupabaseClient };
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
let localStore: Store | undefined;

export function assertLocalRequest(request: Request): void {
  if (process.env.NODE_ENV === 'production' || process.env.NUTRILOG_LOCAL_MODE !== 'true') throw new HttpError(503, '認証サービスが設定されていません。');
  const url = new URL(request.url);
  const host = request.headers.get('host');
  let originHost = url.host;
  if (!LOOPBACK.has(url.hostname)) throw new HttpError(403, 'ローカルモードは localhost でのみ利用できます。');
  if (host) {
    let hostUrl: URL;
    try { hostUrl = new URL(`${url.protocol}//${host}`); }
    catch { throw new HttpError(403, 'ローカルモードは localhost でのみ利用できます。'); }
    // Next may normalize a 127.0.0.1 URL to localhost internally. Accept only
    // loopback aliases on the same port, and bind Origin to the browser's Host.
    if (!LOOPBACK.has(hostUrl.hostname) || hostUrl.port !== url.port || hostUrl.username || hostUrl.password || hostUrl.pathname !== '/' || hostUrl.search || hostUrl.hash || !/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)) throw new HttpError(403, 'ローカルモードは localhost でのみ利用できます。');
    originHost = hostUrl.host;
  }
  const origin = request.headers.get('origin');
  if (origin && origin !== `${url.protocol}//${originHost}`) throw new HttpError(403, 'アクセス元が許可されていません。');
  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite && !['same-origin', 'none'].includes(fetchSite)) throw new HttpError(403, 'アクセス元が許可されていません。');
}

export async function getRequestContext(request: Request, options: { allowOAuth?: boolean } = {}): Promise<RequestContext> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (url && key) {
    const match = request.headers.get('authorization')?.match(/^Bearer ([^\s]+)$/i);
    if (!match) throw new HttpError(401, 'ログインしてください。');
    const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }, global: { headers: { Authorization: `Bearer ${match[1]}` } } });
    if (options.allowOAuth) {
      const { verifyMcpToken } = await import('../mcp/auth');
      const claims = await verifyMcpToken(request);
      if (!claims.sub) throw new HttpError(401, 'ログインし直してください。');
      return { store: new SupabaseStore(client, claims.sub), userId: claims.sub, mode: 'supabase' };
    }
    const { data, error } = await client.auth.getUser(match[1]);
    if (error || !data.user) throw new HttpError(401, 'ログインし直してください。');
    let claims: Record<string, unknown>;
    try { claims = JSON.parse(Buffer.from(match[1].split('.')[1], 'base64url').toString('utf8')); }
    catch { throw new HttpError(401, 'ログインし直してください。'); }
    // Supabase JWT audiences may serialize as a string or a string array.
    // Accept the equivalent singleton form without allowing other audiences.
    const webAudience = claims.aud === 'authenticated' || (Array.isArray(claims.aud) && claims.aud.length === 1 && claims.aud[0] === 'authenticated');
    if (claims.client_id || !webAudience) throw new HttpError(403, 'Web画面で確認して保存してください。');
    return { store: new SupabaseStore(client, data.user.id), userId: data.user.id, mode: 'supabase', client };
  }
  // Partial cloud configuration must never silently select the local account.
  if (url || key) throw new HttpError(503, '認証サービスの設定が不完全です。');
  assertLocalRequest(request);
  if (!localStore) {
    const { LocalStore } = await import('./local-store');
    localStore = new LocalStore(resolve(/* turbopackIgnore: true */ process.cwd(), process.env.NUTRILOG_DB_PATH || 'data/nutrilog.sqlite'), 'local');
  }
  return { store: localStore, userId: 'local', mode: 'local' };
}
