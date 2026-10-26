export const PASSWORD_PATH = '/auth/password';
export const PASSWORD_FLOW_KEY = 'mealweave-password-flow';
const FLOW_LIFETIME = 30 * 60 * 1000;
const INVALID_LINK = 'リンクが無効か、有効期限が切れています。新しいメールのリンクを開いてください。';

type Flow = 'invite' | 'recovery';
export type PasswordCallback = { kind: 'none' } | { kind: 'invalid' } | { kind: 'tokens'; flow: Flow; access_token: string; refresh_token: string };
export type PasswordIdentity = { userId: string; email?: string; flow: Flow };
type User = { id: string; email?: string };
export type PasswordAuth = {
  setSession(tokens: { access_token: string; refresh_token: string }): Promise<{ data: { session: { user: User } | null }; error: unknown }>;
  getUser(): Promise<{ data: { user: User | null }; error: unknown }>;
  updateUser(attributes: { password: string }): Promise<{ data: { user: User | null }; error: unknown }>;
};
type PasswordSessionSource = {
  getSession(): Promise<{ data: { session: { user: User; access_token: string; refresh_token: string } | null }; error: unknown }>;
};
type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Only the standard Supabase invite/recovery fragment is accepted. */
export function parsePasswordCallback(href: string): PasswordCallback {
  const url = new URL(href);
  const hash = new URLSearchParams(url.hash.slice(1));
  if (['error', 'error_code', 'error_description', 'code', 'token_hash', 'access_token', 'refresh_token'].some(key => url.searchParams.has(key)) || ['error', 'error_code', 'error_description'].some(key => hash.has(key))) return { kind: 'invalid' };
  const hasAuth = ['type', 'access_token', 'refresh_token', 'token_type'].some(key => hash.has(key));
  if (!hasAuth) return { kind: 'none' };
  const flow = hash.get('type');
  const access_token = hash.get('access_token'); const refresh_token = hash.get('refresh_token');
  if ((flow !== 'invite' && flow !== 'recovery') || !access_token || !refresh_token || access_token.length > 16_384 || refresh_token.length > 4096 || ['type', 'access_token', 'refresh_token'].some(key => hash.getAll(key).length !== 1) || (hash.has('token_type') && hash.get('token_type')?.toLowerCase() !== 'bearer')) return { kind: 'invalid' };
  return { kind: 'tokens', flow, access_token, refresh_token };
}

export function passwordCallbackRedirect(href: string): string | null {
  const callback = parsePasswordCallback(href);
  if (callback.kind === 'none') return null;
  if (callback.kind === 'invalid') return `${PASSWORD_PATH}#error=invalid_link`;
  const fragment = new URLSearchParams({ type: callback.flow, access_token: callback.access_token, refresh_token: callback.refresh_token, token_type: 'bearer' });
  return `${PASSWORD_PATH}#${fragment}`;
}

/** The caller supplies window.location.origin; no next/redirect query is used. */
export function passwordRedirectUrl(origin: string): string {
  const url = new URL(origin);
  if (url.username || url.password || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) throw new Error('接続先のURLを確認してください。');
  return new URL(PASSWORD_PATH, url.origin).href;
}

export function clearPasswordFlow(storage?: Storage) {
  try { storage?.removeItem(PASSWORD_FLOW_KEY); } catch { /* Storage can be disabled. */ }
}
function readFlow(storage: Storage | undefined, now: number): (PasswordIdentity & { expiresAt: number }) | null {
  try {
    const value = JSON.parse(storage?.getItem(PASSWORD_FLOW_KEY) ?? 'null');
    if (value && typeof value.userId === 'string' && ['invite', 'recovery'].includes(value.flow) && typeof value.expiresAt === 'number' && value.expiresAt > now && value.expiresAt <= now + FLOW_LIFETIME) return value;
  } catch { /* A malformed UI marker never grants a session. */ }
  return null;
}

/** The marker only restores this form after refresh; Supabase verifies identity. */
export async function startPasswordFlow(auth: PasswordAuth, callback: PasswordCallback, storage?: Storage, now = Date.now()): Promise<PasswordIdentity> {
  if (callback.kind === 'invalid') { clearPasswordFlow(storage); throw new Error(INVALID_LINK); }
  let expected: PasswordIdentity;
  if (callback.kind === 'tokens') {
    clearPasswordFlow(storage);
    const result = await auth.setSession({ access_token: callback.access_token, refresh_token: callback.refresh_token });
    if (result.error || !result.data.session?.user) throw new Error(INVALID_LINK);
    expected = { userId: result.data.session.user.id, flow: callback.flow };
  } else {
    const previous = readFlow(storage, now);
    if (!previous) { clearPasswordFlow(storage); throw new Error(INVALID_LINK); }
    expected = previous;
  }
  const { data, error } = await auth.getUser();
  if (error || !data.user || data.user.id !== expected.userId) { clearPasswordFlow(storage); throw new Error(INVALID_LINK); }
  const identity: PasswordIdentity = { userId: data.user.id, email: data.user.email, flow: expected.flow };
  if (callback.kind === 'tokens') {
    try { storage?.setItem(PASSWORD_FLOW_KEY, JSON.stringify({ userId: identity.userId, flow: identity.flow, expiresAt: now + FLOW_LIFETIME })); } catch { /* Current form still works without storage. */ }
  }
  return identity;
}

export function validatePassword(password: string, confirmation: string): void {
  if (password.length < 12 || password.length > 128) throw new Error('パスワードは12〜128文字で入力してください。');
  if (password !== confirmation) throw new Error('確認用のパスワードが一致しません。');
}

export async function savePassword(auth: PasswordAuth, identity: PasswordIdentity, password: string, confirmation: string): Promise<void> {
  validatePassword(password, confirmation);
  // Another tab may have switched accounts since the form was opened.
  const current = await auth.getUser();
  if (current.error || current.data.user?.id !== identity.userId) throw new Error('ログイン状態が変わりました。メールのリンクを開き直してください。');
  const result = await auth.updateUser({ password });
  if (result.error || !result.data.user || result.data.user.id !== identity.userId) {
    const code = (result.error as { code?: string } | null)?.code;
    if (code === 'weak_password') throw new Error('このパスワードは利用できません。推測されにくい別のパスワードを入力してください。');
    if (code === 'same_password') throw new Error('現在と異なるパスワードを入力してください。');
    throw new Error('パスワードを設定できませんでした。リンクの有効期限や接続を確認してください。');
  }
}

/** Bind verification and update to one operation's session, never shared storage. */
export async function savePasswordWithSession(source: PasswordSessionSource, createAuth: () => PasswordAuth, identity: PasswordIdentity, password: string, confirmation: string): Promise<void> {
  validatePassword(password, confirmation);
  const current = await source.getSession();
  const session = current.data.session;
  if (current.error || !session || session.user.id !== identity.userId) throw new Error('ログイン状態が変わりました。メールのリンクを開き直してください。');
  // Copy credentials before any further await. The operation client must have
  // persistence, automatic refresh, and URL session detection disabled.
  const tokens = { access_token: session.access_token, refresh_token: session.refresh_token };
  const auth = createAuth();
  const result = await auth.setSession(tokens);
  if (result.error || result.data.session?.user.id !== identity.userId) throw new Error('ログイン状態を確認できませんでした。メールのリンクを開き直してください。');
  await savePassword(auth, identity, password, confirmation);
}
