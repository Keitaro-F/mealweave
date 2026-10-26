import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { parsePasswordCallback, passwordCallbackRedirect, passwordRedirectUrl, PASSWORD_FLOW_KEY, startPasswordFlow, savePassword, savePasswordWithSession, validatePassword, type PasswordAuth } from '../src/client/password-flow';

const href = 'https://mealweave.example/auth/password#type=invite&access_token=access&refresh_token=refresh&token_type=bearer';
const user = { id: '11111111-1111-4111-8111-111111111111', email: 'owner@example.com' };
function memoryStorage() {
 const values = new Map<string, string>();
 return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
}
function fakeAuth(): PasswordAuth & { writes: number; exchanges: number } {
 return { writes: 0, exchanges: 0,
  async setSession() { this.exchanges++; return { data: { session: { user } }, error: null }; },
  async getUser() { return { data: { user }, error: null }; },
  async updateUser() { this.writes++; return { data: { user }, error: null }; },
 };
}

test('only invite/recovery fragments are accepted; token errors and query credentials cannot redirect or fall back', () => {
 assert.equal(parsePasswordCallback(href).kind, 'tokens');
 assert.equal(parsePasswordCallback(href.replace('invite', 'recovery')).kind, 'tokens');
 for (const url of [href.replace('invite', 'signup'), href.replace('&refresh_token=refresh', ''), `${href}&error_code=otp_expired`, `${href}&access_token=duplicate`, 'https://mealweave.example/auth/password?code=pkce-code', 'https://mealweave.example/?access_token=leaked&next=https://evil.test', 'https://mealweave.example/#error=access_denied&error_description=untrusted']) {
  assert.deepEqual(parsePasswordCallback(url), { kind: 'invalid' });
  assert.equal(passwordCallbackRedirect(url), '/auth/password#error=invalid_link');
 }
 const redirect = passwordCallbackRedirect(href.replace('/auth/password#', '/?next=https://evil.test#'))!;
 assert.ok(redirect.startsWith('/auth/password#'));
 assert.ok(!redirect.includes('evil.test'));
 assert.ok(!redirect.includes('?'));
 assert.equal(passwordCallbackRedirect('https://mealweave.example/?next=https://evil.test'), null);
 assert.equal(passwordRedirectUrl('https://mealweave.example/somewhere?next=https://evil.test'), 'https://mealweave.example/auth/password');
 assert.throws(() => passwordRedirectUrl('http://evil.test'));
 assert.throws(() => passwordRedirectUrl('https://name:password@mealweave.example'));
});

test('a valid link is server verified and a bounded marker resumes only that same user', async () => {
 const auth = fakeAuth(); const storage = memoryStorage(); const now = 1_000_000;
 const identity = await startPasswordFlow(auth, parsePasswordCallback(href), storage, now);
 assert.deepEqual(identity, { userId: user.id, email: user.email, flow: 'invite' });
 assert.equal(auth.exchanges, 1);
 const marker = storage.getItem(PASSWORD_FLOW_KEY)!;
 assert.ok(!marker.includes('access')); assert.ok(!marker.includes('refresh'));
 assert.deepEqual(await startPasswordFlow(auth, { kind: 'none' }, storage, now + 1000), identity);
 assert.equal(auth.exchanges, 1);
 await assert.rejects(startPasswordFlow(auth, { kind: 'none' }, storage, now + 31 * 60_000), /リンクが無効/);
 assert.equal(storage.getItem(PASSWORD_FLOW_KEY), null);
});

test('expired/invalid links never reuse an existing session; switched accounts cannot resume or change password', async () => {
 const auth = fakeAuth(); const storage = memoryStorage();
 const identity = await startPasswordFlow(auth, parsePasswordCallback(href), storage);
 await assert.rejects(startPasswordFlow(auth, { kind: 'invalid' }, storage), /リンクが無効/);
 assert.equal(storage.getItem(PASSWORD_FLOW_KEY), null);
 await assert.rejects(startPasswordFlow(auth, { kind: 'none' }, storage), /リンクが無効/);
 const rejected = fakeAuth(); rejected.setSession = async () => ({ data: { session: null }, error: new Error('invalid token') });
 await assert.rejects(startPasswordFlow(rejected, parsePasswordCallback(href), storage), /リンクが無効/);
 const switched = fakeAuth(); switched.getUser = async () => ({ data: { user: { id: 'different-user' } }, error: null });
 await assert.rejects(startPasswordFlow(switched, parsePasswordCallback(href), storage), /リンクが無効/);
 await assert.rejects(savePassword(switched, identity, 'a-new-password-1234', 'a-new-password-1234'), /ログイン状態が変わりました/);
 assert.equal(switched.writes, 0);
});

test('password validation and server rejection never report a successful update', async () => {
 const auth = fakeAuth(); const identity = { userId: user.id, flow: 'recovery' as const };
 assert.throws(() => validatePassword('short', 'short'));
 assert.throws(() => validatePassword('a-new-password-1234', 'different-password'));
 await assert.rejects(savePassword(auth, identity, 'short', 'short'));
 assert.equal(auth.writes, 0);
 await savePassword(auth, identity, 'a-new-password-1234', 'a-new-password-1234');
 assert.equal(auth.writes, 1);
 auth.updateUser = async () => ({ data: { user: null }, error: { code: 'weak_password', message: 'private server details' } });
 await assert.rejects(savePassword(auth, identity, 'a-new-password-1234', 'a-new-password-1234'), /推測されにくい/);
});

test('real supabase-js implicit invite flow verifies token and updates password through authenticated API', async () => {
 const token = [Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'), Buffer.from(JSON.stringify({ sub: user.id, exp: Math.floor(Date.now() / 1000) + 3600, aud: 'authenticated' })).toString('base64url'), 'test-signature'].join('.');
 const calls: { method: string; path: string; authorization: string | null; body?: unknown }[] = [];
 const client = createClient('https://test.supabase.co', 'sb_publishable_test', { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, flowType: 'implicit' }, global: { fetch: async (input, init) => {
  const request = new Request(input, init); const path = new URL(request.url).pathname;
  assert.equal(path, '/auth/v1/user');
  calls.push({ method: request.method, path, authorization: request.headers.get('authorization'), ...(request.method === 'PUT' ? { body: await request.json() } : {}) });
  return Response.json({ ...user, aud: 'authenticated', role: 'authenticated', created_at: new Date().toISOString(), app_metadata: {}, user_metadata: {} });
 } } });
 const callback = parsePasswordCallback(`https://mealweave.example/auth/password#type=invite&access_token=${token}&refresh_token=refresh&token_type=bearer`);
 const identity = await startPasswordFlow(client.auth, callback, memoryStorage());
 await savePassword(client.auth, identity, 'new-real-sdk-password', 'new-real-sdk-password');
 assert.equal(calls.filter(call => call.method === 'PUT').length, 1);
 assert.deepEqual(calls.find(call => call.method === 'PUT')?.body, { password: 'new-real-sdk-password', code_challenge: null, code_challenge_method: null });
 assert.ok(calls.length >= 3);
 assert.ok(calls.every(call => call.authorization === `Bearer ${token}`));
});

test('password operation rejects a switched session or failed snapshot before updating', async () => {
 const isolated = fakeAuth(); let created = 0;
 const createAuth = () => { created++; return isolated; };
 const identity = { userId: user.id, flow: 'invite' as const };
 const source = { async getSession() { return { data: { session: { user: { id: 'different-user' }, access_token: 'synthetic', refresh_token: 'synthetic' } }, error: null }; } };
 await assert.rejects(savePasswordWithSession(source, createAuth, identity, 'a-new-password-1234', 'a-new-password-1234'), /ログイン状態が変わりました/);
 assert.equal(created, 0);
 source.getSession = async () => ({ data: { session: { user, access_token: 'synthetic', refresh_token: 'synthetic' } }, error: null });
 isolated.setSession = async () => ({ data: { session: null }, error: new Error('private token details') });
 await assert.rejects(savePasswordWithSession(source, createAuth, identity, 'a-new-password-1234', 'a-new-password-1234'), /ログイン状態を確認できませんでした/);
 assert.equal(isolated.writes, 0);
});

test('real SDK password operation stays on verified user when shared session switches before update', async () => {
 const other = { id: '22222222-2222-4222-8222-222222222222', email: 'other@example.com' };
 const tokenFor = (id: string) => [Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'), Buffer.from(JSON.stringify({ sub: id, exp: Math.floor(Date.now() / 1000) + 3600, aud: 'authenticated' })).toString('base64url'), 'test-signature'].join('.');
 const initialToken = tokenFor(user.id); const otherToken = tokenFor(other.id);
 const writes: string[] = [];
 const makeClient = (storageKey: string) => createClient('https://test.supabase.co', 'sb_publishable_test', {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey },
  global: { fetch: async (input, init) => {
   const request = new Request(input, init);
   assert.equal(new URL(request.url).pathname, '/auth/v1/user');
   const authorization = request.headers.get('authorization');
   assert.ok(authorization === `Bearer ${initialToken}` || authorization === `Bearer ${otherToken}`);
   const current = authorization === `Bearer ${initialToken}` ? user : other;
   if (request.method === 'PUT') writes.push(current.id);
   return Response.json({ ...current, aud: 'authenticated', role: 'authenticated', created_at: new Date().toISOString(), app_metadata: {}, user_metadata: {} });
  } },
 });
 const shared = makeClient('password-race-shared');
 const isolated = makeClient('password-race-operation');
 await shared.auth.setSession({ access_token: initialToken, refresh_token: 'synthetic-initial-refresh' });
 const getVerifiedUser = isolated.auth.getUser.bind(isolated.auth);
 isolated.auth.getUser = async () => {
  const verified = await getVerifiedUser();
  // Model another tab signing in after A is verified, before password PUT.
  await shared.auth.setSession({ access_token: otherToken, refresh_token: 'synthetic-other-refresh' });
  return verified;
 };
 await savePasswordWithSession(shared.auth, () => isolated.auth, { userId: user.id, flow: 'invite' }, 'a-new-password-1234', 'a-new-password-1234');
 assert.deepEqual(writes, [user.id]);
 assert.equal((await shared.auth.getSession()).data.session?.user.id, other.id);
});
