import test from 'node:test';
import assert from 'node:assert/strict';
import { mcpConfig, validateMcpClaims, verifyMcpToken } from '../src/mcp/auth';
import { HttpError } from '../src/server/store';
import { GET as getMetadata } from '../src/app/.well-known/oauth-protected-resource/api/mcp/route';
import { POST as postMcp } from '../src/app/api/mcp/route';

test('MCP tokens must identify this resource, registered client and authenticated user', () => {
  const config = { appUrl: 'https://nutrilog.example', supabaseUrl: 'https://project.supabase.co', clientIds: ['registered-client'], resource: 'https://nutrilog.example/api/mcp', issuer: 'https://project.supabase.co/auth/v1' };
  const claims = { sub: 'user-1', role: 'authenticated', resource: config.resource, client_id: 'registered-client', scope: 'openid' };
  assert.doesNotThrow(() => validateMcpClaims(claims, config));
  for (const replacement of [{ sub: undefined }, { role: 'service_role' }, { resource: 'https://other.example/api/mcp' }, { client_id: 'another-client' }, { scope: '' }, { resource: undefined }]) {
    assert.throws(() => validateMcpClaims({ ...claims, ...replacement }, config));
  }
});

test('MCP cannot enable itself on local or partially configured environments', () => {
  const old = { APP_URL: process.env.APP_URL, NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL, MCP_OAUTH_CLIENT_IDS: process.env.MCP_OAUTH_CLIENT_IDS };
  try {
    delete process.env.APP_URL; delete process.env.NEXT_PUBLIC_SUPABASE_URL; delete process.env.MCP_OAUTH_CLIENT_IDS;
    assert.throws(mcpConfig);
    process.env.APP_URL = 'http://localhost:3000'; process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.supabase.co'; process.env.MCP_OAUTH_CLIENT_IDS = 'registered-client';
    assert.throws(mcpConfig);
    process.env.APP_URL = 'https://nutrilog.example';
    assert.equal(mcpConfig().resource, 'https://nutrilog.example/api/mcp');
  } finally { for (const [key, value] of Object.entries(old)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } }
});

test('discovery and authentication challenge work before client registration while empty allowlist denies all tokens', async () => {
  const old = { APP_URL: process.env.APP_URL, NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, MCP_OAUTH_CLIENT_IDS: process.env.MCP_OAUTH_CLIENT_IDS };
  try {
    process.env.APP_URL = 'https://mealweave.example';
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test';
    delete process.env.MCP_OAUTH_CLIENT_IDS;
    const config = mcpConfig();
    assert.deepEqual(config.clientIds, []);
    const metadata = getMetadata();
    assert.equal(metadata.status, 200);
    assert.deepEqual(await metadata.json(), { resource: config.resource, authorization_servers: [config.issuer], scopes_supported: ['openid'], bearer_methods_supported: ['header'], resource_name: 'Fuelmetry' });
    const response = await postMcp(new Request(config.resource, { method: 'POST' }));
    assert.equal(response.status, 401);
    assert.equal(response.headers.get('www-authenticate'), 'Bearer resource_metadata="https://mealweave.example/.well-known/oauth-protected-resource/api/mcp", error="invalid_token"');
    const unauthorized = (error: unknown) => error instanceof HttpError && error.status === 401;
    for (const clientId of ['newly-registered-client', '', '*', undefined]) {
      assert.throws(() => validateMcpClaims({ sub: 'user-1', role: 'authenticated', resource: config.resource, client_id: clientId, scope: 'openid' }, config), unauthorized);
    }
    // No JWKS request is needed when no client could possibly be authorized.
    await assert.rejects(verifyMcpToken(new Request(config.resource, { headers: { Authorization: 'Bearer test-token' } })), unauthorized);
    process.env.MCP_OAUTH_CLIENT_IDS = ' ,  , ';
    assert.deepEqual(mcpConfig().clientIds, []);
  } finally { for (const [key, value] of Object.entries(old)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } }
});
