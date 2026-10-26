import test from 'node:test';
import assert from 'node:assert/strict';
import { assertLocalRequest, getRequestContext } from '../src/server/context';
import { readJson, respond } from '../src/server/http';
import { HttpError } from '../src/server/store';
import { GET } from '../src/app/api/state/route';
import { createNutriLogMcp } from '../src/mcp/server';
import { LocalStore } from '../src/server/local-store';
import { FOODS } from '../src/domain';
import type { MealInput } from '../src/domain';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';

function withEnv(values: Record<string, string | undefined>, fn: () => Promise<void> | void) {
 const previous = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]));
 for (const [key, value] of Object.entries(values)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
 return Promise.resolve().then(fn).finally(() => { for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } });
}
const forbidden = (error: unknown) => error instanceof HttpError && error.status === 403;

test('local mode is explicit, loopback only, origin checked, and disabled in production', async () => {
 await withEnv({ NODE_ENV: 'development', NUTRILOG_LOCAL_MODE: 'true' }, () => {
  assert.doesNotThrow(() => assertLocalRequest(new Request('http://localhost:3000/api/state')));
  assert.doesNotThrow(() => assertLocalRequest(new Request('http://localhost:3000/api/state', { headers: { host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000', 'sec-fetch-site': 'same-origin' } })));
  assert.doesNotThrow(() => assertLocalRequest(new Request('http://localhost:3000/api/state', { headers: { host: '[::1]:3000', origin: 'http://[::1]:3000' } })));
  assert.throws(() => assertLocalRequest(new Request('http://localhost:3000/api/state', { headers: { host: '127.0.0.1:4000', origin: 'http://127.0.0.1:4000' } })), forbidden);
  assert.throws(() => assertLocalRequest(new Request('http://localhost:3000/api/state', { headers: { host: '127.0.0.1:3000', origin: 'http://localhost:3000' } })), forbidden);
  assert.throws(() => assertLocalRequest(new Request('http://evil.test/api/state', { headers: { 'x-forwarded-host': 'localhost' } })), forbidden);
  assert.throws(() => assertLocalRequest(new Request('http://localhost:3000/api/state', { headers: { origin: 'https://evil.test' } })), forbidden);
  assert.throws(() => assertLocalRequest(new Request('http://localhost:3000/api/state', { headers: { host: 'evil.test' } })), forbidden);
  assert.throws(() => assertLocalRequest(new Request('http://localhost:3000/api/state', { headers: { 'sec-fetch-site': 'cross-site' } })), forbidden);
 });
 await withEnv({ NODE_ENV: 'production', NUTRILOG_LOCAL_MODE: 'true' }, () => assert.throws(() => assertLocalRequest(new Request('http://localhost:3000')), (e: unknown) => e instanceof HttpError && e.status === 503));
 await withEnv({ NODE_ENV: 'development', NUTRILOG_LOCAL_MODE: undefined }, () => assert.throws(() => assertLocalRequest(new Request('http://localhost:3000'))));
});

test('REST fails closed without configured auth and partial cloud config never falls back', async () => {
 await withEnv({ NEXT_PUBLIC_SUPABASE_URL: undefined, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: undefined, NEXT_PUBLIC_SUPABASE_ANON_KEY: undefined, NUTRILOG_LOCAL_MODE: undefined }, async () => {
  const response = await GET(new Request('http://localhost:3000/api/state?date=2026-10-25'));
  assert.equal(response.status, 503); assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(typeof (await response.json()).error, 'string');
 });
 await withEnv({ NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: undefined, NEXT_PUBLIC_SUPABASE_ANON_KEY: undefined, NUTRILOG_LOCAL_MODE: 'true' }, async () => {
  await assert.rejects(getRequestContext(new Request('http://localhost:3000/api/state')), (e: unknown) => e instanceof HttpError && e.status === 503);
 });
 await withEnv({ NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'public-key' }, async () => {
  await assert.rejects(getRequestContext(new Request('http://localhost:3000/api/state')), (e: unknown) => e instanceof HttpError && e.status === 401);
 });
});

test('JSON body parser enforces content type, valid object, and actual streamed size', async () => {
 const request = (body: string, contentType = 'application/json') => new Request('http://localhost/api/meals', { method: 'POST', headers: { 'content-type': contentType }, body });
 assert.deepEqual(await readJson(request('{"ok":true}')), { ok: true });
 for (const req of [request('{}', 'text/plain'), request('['), request('[]'), request('null')]) await assert.rejects(readJson(req), (e: unknown) => e instanceof HttpError && e.status === 400);
 await assert.rejects(readJson(request(JSON.stringify({ text: 'x'.repeat(100_001) }))), (e: unknown) => e instanceof HttpError && e.status === 413);
 const response = await respond(async () => { throw new Error('secret connection string'); });
 assert.equal(response.status, 500); assert.ok(!JSON.stringify(await response.json()).includes('secret'));
});

test('MCP stateless transport lists direct-save and draft tools while drafts remain private and uncommitted', async () => {
 const dir = mkdtempSync(join(tmpdir(), 'nutrilog-mcp-test-')); const path = join(dir, 'test.sqlite');
 const store = new LocalStore(path, 'owner-a'); const other = new LocalStore(path, 'owner-b');
 const meal: MealInput = { date: '2026-10-25', slot: 'lunch', title: '昼食', notes: '', items: [{ foodId: FOODS[0].id, grams: 100, quantityBasis: 'weighed' }] };
 async function rpc(method: string, params?: Record<string, unknown>) {
  const server = createNutriLogMcp(store, 'https://nutrilog.example');
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true, maxRequestBodySize: 64 * 1024 });
  await server.connect(transport);
  try {
   const response = await transport.handleRequest(new Request('https://nutrilog.example/api/mcp', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-03-26' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, ...(params ? { params } : {}) }),
   }));
   assert.equal(response.status, 200);
   return await response.json();
  } finally { await server.close(); }
 }
 try {
  const initialization = await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert.equal(initialization.result.serverInfo.name, 'Fuelmetry');
  const listing = await rpc('tools/list');
  assert.deepEqual(listing.result.tools.map((tool: { name: string }) => tool.name).sort(), ['get_day', 'prepare_correction', 'prepare_meal', 'register_meal', 'save_my_food', 'search_foods', 'search_my_foods', 'update_meal']);
  const prepared = await rpc('tools/call', { name: 'prepare_meal', arguments: { meal } });
  assert.ok(!prepared.result.isError);
  const draft = prepared.result.structuredContent;
  assert.equal(draft.status, 'awaiting_user_confirmation');
  assert.equal(draft.reviewUrl, `https://nutrilog.example/review/${draft.draftId}`);
  assert.deepEqual((await store.getDraft(draft.draftId))?.meal, meal);
  assert.equal((await store.exportData()).meals.length, 0);
  const foreign = await other.createMeal(meal, 'foreign-request-001');
  const denied = await rpc('tools/call', { name: 'prepare_correction', arguments: { mealId: foreign.id, revision: foreign.revision, meal } });
  assert.equal(denied.result.isError, true);
  assert.equal((await store.exportData()).meals.length, 0);
  assert.deepEqual((await other.exportData()).meals, [foreign]);
  const missing = await rpc('tools/call', { name: 'create_meal', arguments: { meal } });
  assert.ok(missing.error || missing.result?.isError);
 } finally { store.close(); other.close(); rmSync(dir, { recursive: true, force: true }); }
});
