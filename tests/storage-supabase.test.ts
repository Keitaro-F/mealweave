import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { EMPTY_NUTRIENTS, FOODS, validateMyFoodInput, type MyFood } from '../src/domain';
import { SupabaseStore } from '../src/server/supabase-store';
import { EXPIRED_RECEIPT_MESSAGE, HttpError } from '../src/server/store';
import { payloadHash } from '../src/server/validation';

function storeWithFetch(handler: (url: URL, options: RequestInit) => Promise<Response> | Response) {
  const client = createClient('https://storage-test.supabase.co', 'sb_publishable_test', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (input, options) => Promise.resolve(handler(new URL(typeof input === 'string' ? input : input instanceof URL ? input : input.url), options ?? {})) },
  });
  return new SupabaseStore(client, 'owner');
}
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
const meal = { date: '2026-10-26', slot: 'breakfast' as const, title: '朝食', notes: '', items: [{ foodId: FOODS[0].id, grams: 150, quantityBasis: 'weighed' as const }] };
const input = validateMyFoodInput({ name: 'プロテイン', aliases: ['いつもの'], per100g: { ...EMPTY_NUTRIENTS, energyKcal: 390 }, portionGrams: 30, portionLabel: '1杯', notes: '' });

test('Supabase day/range calls a bounded RPC without fetching export or other data', async () => {
  const requests: unknown[] = [];
  const store = storeWithFetch((url, options) => {
    assert.equal(url.pathname, '/rest/v1/rpc/nutrilog_get_range');
    requests.push(JSON.parse(options.body as string));
    return json({ meals: [], days: {}, goals: null });
  });
  assert.deepEqual(await store.getState('2026-10-26'), { meals: [], days: {}, goals: EMPTY_NUTRIENTS, storage: 'supabase' });
  await store.getRange('2026-10-01', '2026-10-31');
  await assert.rejects(store.getRange('2026-01-01', '2027-01-02'), (error: unknown) => error instanceof HttpError && error.status === 400);
  assert.deepEqual(requests, [{ start_date: '2026-10-26', end_date: '2026-10-26' }, { start_date: '2026-10-01', end_date: '2026-10-31' }]);
});

test('Supabase favorites remain owner-scoped and match declared aliases', async () => {
  const food: MyFood = { ...input, id: '11111111-1111-4111-8111-111111111111', revision: 1, createdAt: '2026-10-26T00:00:00Z', updatedAt: '2026-10-26T00:00:00Z' };
  const store = storeWithFetch(url => {
    assert.equal(url.pathname, '/rest/v1/nutrilog_my_foods');
    assert.equal(url.searchParams.get('user_id'), 'eq.owner');
    return json([{ data: food }]);
  });
  assert.deepEqual(await store.listMyFoods('いつもの'), [food]);
  assert.deepEqual(await store.listMyFoods('別の商品'), []);
});

test('Supabase searches beyond 1000 rows and skips one malformed favorite', async () => {
  const records = Array.from({ length: 1001 }, (_, index) => ({ data: {
    ...input, id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    name: `食品${String(index).padStart(4, '0')}`, aliases: index === 1000 ? ['最後の食品'] : [], revision: 1,
    createdAt: '2026-10-26T00:00:00Z', updatedAt: '2026-10-26T00:00:00Z',
  } }));
  records.splice(500, 0, { data: { ...records[0].data, name: '破損した食品', sourceUrl: 'https://[' } } as typeof records[number]);
  for (const apiCap of [1000, 300]) {
    const offsets: number[] = [];
    const store = storeWithFetch((url, options) => {
      assert.equal(url.pathname, '/rest/v1/nutrilog_my_foods'); assert.equal(url.searchParams.get('user_id'), 'eq.owner');
      const offset = Number(url.searchParams.get('offset') ?? 0); offsets.push(offset);
      const limit = Math.min(Number(url.searchParams.get('limit')), apiCap);
      const page = records.slice(offset, offset + limit);
      if (offset === 0) assert.match(new Headers(options.headers).get('Prefer') ?? '', /count=exact/);
      return new Response(JSON.stringify(page), { status: 206, headers: {
        'Content-Type': 'application/json', 'Content-Range': `${offset}-${offset + page.length - 1}/${records.length}`,
      } });
    });
    const result = await store.listMyFoods('最後の食品');
    assert.equal(result.length, 1); assert.equal(result[0].name, '食品1000');
    assert.deepEqual(offsets, apiCap === 1000 ? [0, 1000] : [0, 300, 600, 900]);
  }
});

test('Supabase expired meal/my-food retries stop before reading or rewriting deleted records', async () => {
  const cases = [
    { hash: payloadHash({ operation: 'update', id: 'deleted-meal', input: meal, revision: 1 }), run: (store: SupabaseStore) => store.updateMeal('deleted-meal', meal, 1, 'expired-request') },
    { hash: payloadHash({ operation: 'myfood_save', input }), run: (store: SupabaseStore) => store.saveMyFood(input, 'expired-request') },
  ];
  for (const item of cases) {
    for (const result of [null, { id: 'old-copy' }]) {
      let calls = 0;
      const store = storeWithFetch(url => {
        calls += 1;
        assert.equal(url.pathname, '/rest/v1/nutrilog_receipts');
        assert.equal(url.searchParams.get('user_id'), 'eq.owner');
        assert.equal(url.searchParams.get('request_id'), 'eq.expired-request');
        return json({ payload_hash: item.hash, result, created_at: new Date(Date.now() - 8 * 86_400_000).toISOString() });
      });
      await assert.rejects(item.run(store), (error: unknown) => error instanceof HttpError && error.status === 409 && error.message === EXPIRED_RECEIPT_MESSAGE);
      assert.equal(calls, 1);
    }
  }
});

test('Supabase maps an expired create receipt to a clear conflict, never a saved result', async () => {
  const store = storeWithFetch((url, options) => {
    assert.equal(url.pathname, '/rest/v1/rpc/nutrilog_mutate');
    assert.equal(JSON.parse(options.body as string).operation, 'create');
    return json({ message: 'RESULT_EXPIRED: operation already processed; check history', code: 'P0001' }, 400);
  });
  await assert.rejects(store.createMeal(meal, 'expired-create'), (error: unknown) => error instanceof HttpError && error.status === 409 && error.message === EXPIRED_RECEIPT_MESSAGE);
});
