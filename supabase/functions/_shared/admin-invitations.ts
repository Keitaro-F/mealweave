// Shared by the Next.js proxy and the independently authenticated Edge Function.
// These are deployment policy values, never caller-provided metadata.
export const ADMIN_USER_ID = '5995ccc4-aad2-4b1e-b968-f2c6842810af';
export const INVITATION_REDIRECT_URL = 'https://mealweave-keitaro.vercel.app/auth/password';
export const INVITATION_FUNCTION_NAME = 'fuelmetry-admin-invitations';
export const INVITATION_PROJECT_URL = 'https://sskfaeoyoymavwgydxym.supabase.co';

export class InvitationError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export function bearerToken(request: Request): string {
  const token = request.headers.get('authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if (!token) throw new InvitationError(401, 'ログインしてください。');
  return token;
}

// Decoding is only allowed AFTER getUser has verified the exact token.
export function assertAdminClaims(token: string, verifiedUserId: string, anonymous = false): void {
  let claims: Record<string, unknown>;
  try {
    const parts = token.split('.');
    if (parts.length !== 3) throw new Error('Invalid token');
    const encoded = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const value: unknown = JSON.parse(atob(encoded.padEnd(Math.ceil(encoded.length / 4) * 4, '=')));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid claims');
    claims = value as Record<string, unknown>;
  } catch { throw new InvitationError(401, 'ログインし直してください。'); }
  const audience = claims.aud === 'authenticated' || (Array.isArray(claims.aud) && claims.aud.length === 1 && claims.aud[0] === 'authenticated');
  if (verifiedUserId !== ADMIN_USER_ID || claims.sub !== verifiedUserId || !audience ||
      claims.role !== 'authenticated' || 'client_id' in claims || anonymous || claims.is_anonymous === true) {
    throw new InvitationError(403, 'この操作は管理者だけが利用できます。');
  }
}

export function invitationEmail(value: unknown): string {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 1 || !Object.hasOwn(value, 'email')) {
    throw new InvitationError(400, 'メールアドレスだけを指定してください。');
  }
  const raw = (value as Record<string, unknown>).email;
  if (typeof raw !== 'string') throw new InvitationError(400, 'メールアドレスを確認してください。');
  const email = raw.trim().toLowerCase();
  const local = email.split('@')[0];
  if (email.length > 254 || local.length > 64 || local.startsWith('.') || local.endsWith('.') || local.includes('..') ||
      !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i.test(email)) {
    throw new InvitationError(400, 'メールアドレスを確認してください。');
  }
  return email;
}

export type InvitationUser = { id: string; email: string | null; invitedAt: string | null; emailConfirmedAt: string | null; lastSignInAt: string | null };
export type AuthUser = { id: string; email?: string; invited_at?: string; email_confirmed_at?: string; last_sign_in_at?: string; is_anonymous?: boolean };
type AuthFailure = { status?: number; code?: string };
export type InvitationAdmin = {
  listUsers: (page: number, perPage: number) => Promise<{ users: AuthUser[]; error: AuthFailure | null }>;
  invite: (email: string, redirectTo: string) => Promise<{ error: AuthFailure | null }>;
};
export type InvitationDependencies = {
  getUser: (token: string) => Promise<{ user: AuthUser | null; error: unknown }>;
  createAdmin: () => InvitationAdmin;
};

export async function readInvitationBody(request: Request): Promise<unknown> {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) throw new InvitationError(400, 'JSON形式で送信してください。');
  if (Number(request.headers.get('content-length')) > 2_048) throw new InvitationError(413, '入力が大きすぎます。');
  const reader = request.body?.getReader();
  if (!reader) throw new InvitationError(400, 'メールアドレスを指定してください。');
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > 2_048) { await reader.cancel(); throw new InvitationError(413, '入力が大きすぎます。'); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder().decode(bytes)); }
  catch { throw new InvitationError(400, 'JSONの入力内容を確認してください。'); }
}

function authFailure(error: AuthFailure): InvitationError {
  if (error.code === 'email_exists' || error.code === 'user_already_exists') return new InvitationError(409, 'このメールアドレスは登録済みです。招待メールは再送していません。');
  if (error.status === 429 || error.code === 'over_email_send_rate_limit') return new InvitationError(429, 'メール送信の上限に達しました。時間をおいて確認してください。');
  if (error.code === 'email_address_invalid' || error.code === 'validation_failed') return new InvitationError(400, 'メールアドレスを確認してください。');
  return new InvitationError(502, '招待処理を完了できませんでした。ユーザー一覧と受信メールを確認してから操作してください。');
}

async function allUsers(admin: InvitationAdmin): Promise<AuthUser[]> {
  const users: AuthUser[] = [];
  // Bound work, but never send when the existing-user check is incomplete.
  for (let page = 1; page <= 100; page++) {
    const result = await admin.listUsers(page, 100);
    if (result.error) throw authFailure(result.error);
    users.push(...result.users);
    if (result.users.length < 100) return users;
  }
  throw new InvitationError(503, 'ユーザー一覧が多いため確認を完了できませんでした。');
}

export function createInvitationHandler(dependencies: InvitationDependencies): (request: Request) => Promise<Response> {
  // Best effort only: isolates do not share memory. No automatic retry is used.
  const pendingEmails = new Set<string>();
  return async (request) => {
    const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
    try {
      if (!['GET', 'POST'].includes(request.method)) return Response.json({ error: 'この操作は利用できません。' }, { status: 405, headers: { ...headers, Allow: 'GET, POST' } });
      const token = bearerToken(request);
      const { user, error } = await dependencies.getUser(token);
      if (error || !user) throw new InvitationError(401, 'ログインし直してください。');
      assertAdminClaims(token, user.id, user.is_anonymous === true);
      // Never initialize privileged access for an unauthenticated/non-owner caller.
      const admin = dependencies.createAdmin();
      if (request.method === 'GET') {
        const users: InvitationUser[] = (await allUsers(admin)).map(user => ({
          id: user.id, email: user.email ?? null, invitedAt: user.invited_at ?? null,
          emailConfirmedAt: user.email_confirmed_at ?? null, lastSignInAt: user.last_sign_in_at ?? null,
        }));
        return Response.json({ users }, { headers });
      }
      const email = invitationEmail(await readInvitationBody(request));
      if (pendingEmails.has(email)) throw new InvitationError(409, 'このメールアドレスへの招待を処理中です。結果を確認してください。');
      pendingEmails.add(email);
      try {
        const users = await allUsers(admin);
        if (users.some(user => user.email?.trim().toLowerCase() === email)) throw new InvitationError(409, 'このメールアドレスは登録済みです。招待メールは再送していません。');
        const result = await admin.invite(email, INVITATION_REDIRECT_URL);
        if (result.error) throw authFailure(result.error);
        return Response.json({ email, message: '招待メールを送信しました。相手がメールのリンクからパスワードを設定すると利用できます。' }, { headers });
      } finally { pendingEmails.delete(email); }
    } catch (error) {
      const failure = error instanceof InvitationError ? error : new InvitationError(503, '送信結果を確認できませんでした。ユーザー一覧と受信メールを確認してから操作してください。');
      return Response.json({ error: failure.message }, { status: failure.status, headers });
    }
  };
}
