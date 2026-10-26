import { getRequestContext } from './context';
import { HttpError } from './store';
import {
  assertAdminClaims, bearerToken, invitationEmail, InvitationError, readInvitationBody,
  INVITATION_FUNCTION_NAME, INVITATION_PROJECT_URL,
} from '../../supabase/functions/_shared/admin-invitations';

function configuration() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, '');
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  return url === INVITATION_PROJECT_URL && key ? { key } : null;
}

async function adminToken(request: Request): Promise<string> {
  const context = await getRequestContext(request);
  if (context.mode !== 'supabase') throw new HttpError(403, '管理者機能はクラウド版でのみ利用できます。');
  try {
    const token = bearerToken(request);
    assertAdminClaims(token, context.userId);
    return token;
  } catch (error) {
    if (error instanceof InvitationError) throw new HttpError(error.status, error.message);
    throw error;
  }
}

export async function adminAccess(request: Request): Promise<{ isAdmin: boolean; configured: boolean }> {
  const configured = Boolean(configuration());
  try { await adminToken(request); return { isAdmin: true, configured }; }
  catch (error) {
    if (error instanceof HttpError && error.status === 403) return { isAdmin: false, configured };
    throw error;
  }
}

export async function proxyAdminInvitations(request: Request): Promise<unknown> {
  const token = await adminToken(request);
  const config = configuration();
  if (!config) throw new HttpError(503, '管理者機能の接続設定を確認してください。');
  let body: string | undefined;
  if (request.method === 'POST') {
    try { body = JSON.stringify({ email: invitationEmail(await readInvitationBody(request)) }); }
    catch (error) {
      if (error instanceof InvitationError) throw new HttpError(error.status, error.message);
      throw error;
    }
  }
  let response: Response;
  try {
    response = await fetch(`${INVITATION_PROJECT_URL}/functions/v1/${INVITATION_FUNCTION_NAME}`, {
      method: request.method, headers: { Authorization: `Bearer ${token}`, apikey: config.key, 'Content-Type': 'application/json' },
      body, signal: AbortSignal.timeout(15_000), cache: 'no-store', redirect: 'error',
    });
  } catch { throw new HttpError(503, '送信結果を確認できませんでした。ユーザー一覧と受信メールを確認してから操作してください。'); }
  let result: unknown;
  try { result = await response.json(); }
  catch { throw new HttpError(502, '管理者機能からの応答を確認できませんでした。'); }
  if (!response.ok) {
    const status = [400, 401, 403, 409, 413, 429, 502, 503].includes(response.status) ? response.status : 502;
    const message = result && typeof result === 'object' && 'error' in result && typeof result.error === 'string'
      ? result.error : '管理者機能を利用できませんでした。';
    throw new HttpError(status, message);
  }
  return result;
}
