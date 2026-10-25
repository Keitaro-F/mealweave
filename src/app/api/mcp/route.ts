import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { getRequestContext } from '@/server/context';
import { HttpError } from '@/server/store';
import { mcpConfig } from '@/mcp/auth';
import { createNutriLogMcp } from '@/mcp/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const config = mcpConfig();
    const origin = request.headers.get('Origin');
    if (origin && ![config.appUrl, 'https://chatgpt.com'].includes(origin)) return Response.json({ error: '許可されていないアクセス元です。' }, { status: 403 });
    const { store } = await getRequestContext(request, { allowOAuth: true });
    const server = createNutriLogMcp(store, config.appUrl);
    const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true, maxRequestBodySize: 64 * 1024 });
    await server.connect(transport);
    try {
      const response = await transport.handleRequest(request);
      const body = await response.arrayBuffer();
      return new Response(body.byteLength ? body : null, { status: response.status, headers: { ...Object.fromEntries(response.headers), 'Cache-Control': 'no-store' } });
    } finally { await server.close(); }
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 500;
    const headers = new Headers({ 'Cache-Control': 'no-store' });
    if (status === 401) {
      const { appUrl } = mcpConfig();
      headers.set('WWW-Authenticate', `Bearer resource_metadata="${appUrl}/.well-known/oauth-protected-resource/api/mcp", error="invalid_token"`);
    }
    return Response.json({ error: error instanceof HttpError ? error.message : '連携の処理に失敗しました。' }, { status, headers });
  }
}
export function GET() { return new Response(null, { status: 405, headers: { Allow: 'POST' } }); }
export function DELETE() { return new Response(null, { status: 405, headers: { Allow: 'POST' } }); }
