import { mcpConfig } from '@/mcp/auth';
export function GET() {
  try {
    const config = mcpConfig();
    return Response.json({ resource: config.resource, authorization_servers: [config.issuer], scopes_supported: ['openid'], bearer_methods_supported: ['header'], resource_name: 'Fuelmetry' });
  } catch { return Response.json({ error: 'ChatGPT連携は未設定です。' }, { status: 503 }); }
}
