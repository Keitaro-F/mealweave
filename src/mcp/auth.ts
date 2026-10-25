import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import { HttpError } from '@/server/store';

const keySets = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

export function mcpConfig() {
  const appUrl = process.env.APP_URL?.replace(/\/$/, '');
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, '');
  const clientIds = (process.env.MCP_OAUTH_CLIENT_IDS || '').split(',').map(v => v.trim()).filter(Boolean);
  // Discovery must work before the first OAuth client can be registered.
  // An empty allowlist remains deny-all in token verification below.
  if (!appUrl || !supabaseUrl) throw new HttpError(503, 'ChatGPT連携は未設定です。クラウド接続後に利用できます。');
  for (const url of [appUrl, supabaseUrl]) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== '/') {
      throw new HttpError(503, 'ChatGPT連携のURL設定を確認してください。');
    }
  }
  return { appUrl, supabaseUrl, clientIds, resource: `${appUrl}/api/mcp`, issuer: `${supabaseUrl}/auth/v1` };
}

export function validateMcpClaims(payload: JWTPayload, config: ReturnType<typeof mcpConfig>) {
  if (!payload.sub || payload.role !== 'authenticated' || payload.resource !== config.resource ||
      typeof payload.client_id !== 'string' || !config.clientIds.includes(payload.client_id) ||
      typeof payload.scope !== 'string' || !payload.scope.split(' ').includes('openid')) {
    throw new HttpError(401, 'この連携のアクセストークンではありません。ChatGPTから接続し直してください。');
  }
}

export async function verifyMcpToken(request: Request): Promise<JWTPayload> {
  const config = mcpConfig();
  const token = request.headers.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) throw new HttpError(401, 'ChatGPTとの接続認証が必要です。');
  if (!config.clientIds.length) throw new HttpError(401, '許可された連携クライアントがありません。接続設定を完了してください。');
  const url = `${config.issuer}/.well-known/jwks.json`;
  if (!keySets.has(url)) keySets.set(url, createRemoteJWKSet(new URL(url)));
  try {
    const { payload } = await jwtVerify(token, keySets.get(url)!, {
      issuer: config.issuer, audience: 'authenticated', algorithms: ['ES256', 'RS256'],
      requiredClaims: ['sub', 'exp', 'iss', 'aud', 'client_id', 'resource', 'scope'],
    });
    validateMcpClaims(payload, config);
    return payload;
  } catch { throw new HttpError(401, '認証の有効期限が切れたか、接続権限がありません。接続し直してください。'); }
}
