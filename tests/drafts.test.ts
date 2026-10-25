import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FOODS, buildMealItems } from '../src/domain';
import type { MealInput, MealItem, Summary } from '../src/domain';
import { LocalStore } from '../src/server/local-store';
import type { MealDraft } from '../src/server/store';

type DraftPreview = MealDraft & { items: MealItem[]; summary: Summary; reviewHash: string };
const directory = mkdtempSync(join(tmpdir(), 'nutrilog-draft-route-test-'));
const databasePath = join(directory, 'drafts.sqlite');
const environment: Record<string, string | undefined> = {
  NODE_ENV: 'development',
  NUTRILOG_LOCAL_MODE: 'true',
  NUTRILOG_DB_PATH: databasePath,
  NEXT_PUBLIC_SUPABASE_URL: undefined,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: undefined,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: undefined,
};
const previousEnvironment = Object.fromEntries(Object.keys(environment).map(key => [key, process.env[key]]));
let route: typeof import('../src/app/api/drafts/[id]/route');
let fixtures: LocalStore;
let foreignFixtures: LocalStore;
let routeStore: LocalStore;

before(async () => {
  for (const [key, value] of Object.entries(environment)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  // Configure the temporary path before importing or initializing the route singleton.
  route = await import('../src/app/api/drafts/[id]/route');
  const { getRequestContext } = await import('../src/server/context');
  routeStore = (await getRequestContext(request(randomUUID()))).store as LocalStore;
  fixtures = new LocalStore(databasePath, 'local');
  foreignFixtures = new LocalStore(databasePath, 'another-user');
});

after(() => {
  fixtures?.close();
  foreignFixtures?.close();
  routeStore?.close();
  for (const [key, value] of Object.entries(previousEnvironment)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  rmSync(directory, { recursive: true, force: true });
});

function input(patch: Partial<MealInput> = {}): MealInput {
  return { date: '2026-10-25', slot: 'lunch', title: '確認する昼食', notes: '', items: [{ foodId: FOODS[0].id, grams: 150, quantityBasis: 'weighed' }], ...patch };
}

function request(id: string, body?: Record<string, unknown>): Request {
  return new Request(`http://localhost:3000/api/drafts/${id}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { host: 'localhost:3000', origin: 'http://localhost:3000', 'sec-fetch-site': 'same-origin', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

const context = (id: string) => ({ params: Promise.resolve({ id }) });
const get = (id: string) => route.GET(request(id), context(id));
const post = (id: string, body: Record<string, unknown>) => route.POST(request(id, body), context(id));

test('preview requires explicit matching confirmation and retries save only one meal', async () => {
  const initialCount = (await fixtures.exportData()).meals.length;
  const draft = await fixtures.createDraft(input());
  const response = await get(draft.id);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const preview = await response.json() as DraftPreview;
  assert.equal(preview.id, draft.id);
  assert.deepEqual(preview.meal, draft.meal);
  assert.deepEqual(preview.items, buildMealItems(draft.meal.items));
  assert.equal(preview.summary.totals.energyKcal, 234);
  assert.match(preview.reviewHash, /^[a-f0-9]{64}$/);
  assert.equal((await fixtures.exportData()).meals.length, initialCount);

  for (const body of [{ confirmed: false, reviewHash: preview.reviewHash }, { confirmed: true }, { confirmed: 'true', reviewHash: preview.reviewHash }]) {
    assert.equal((await post(draft.id, body)).status, 400);
    assert.equal((await fixtures.exportData()).meals.length, initialCount);
  }
  assert.equal((await post(draft.id, { confirmed: true, reviewHash: '0'.repeat(64) })).status, 409);
  assert.equal((await fixtures.exportData()).meals.length, initialCount);

  const confirmed = await post(draft.id, { confirmed: true, reviewHash: preview.reviewHash });
  assert.equal(confirmed.status, 200);
  const saved = await confirmed.json();
  assert.deepEqual(saved.items, preview.items);
  assert.equal(saved.requestId, `draft:${draft.id}`);
  assert.equal(saved.revision, 1);
  assert.deepEqual(await fixtures.getMeal(saved.id), saved);

  const retried = await post(draft.id, { confirmed: true, reviewHash: preview.reviewHash });
  assert.equal(retried.status, 200);
  assert.deepEqual(await retried.json(), saved);
  assert.equal((await fixtures.exportData()).meals.length, initialCount + 1);
});

test('correction preview and saved meal retain the original source snapshot after catalog changes', async () => {
  const original = await fixtures.createMeal(input({ title: '元の食事' }), 'draft-route-fixture-original');
  const changedInput = input({ title: '訂正した食事名', notes: 'メモだけ訂正' });
  const draft = await fixtures.createDraft(changedInput, original.id, original.revision);
  const sourceFood = FOODS.find(food => food.id === original.items[0].foodId)!;
  const originalEnergy = sourceFood.per100g.energyKcal;
  sourceFood.per100g.energyKcal = 999;
  try {
    // A freshly calculated item would now differ; corrections must use the stored snapshot.
    assert.notEqual(buildMealItems(changedInput.items)[0].nutrients.energyKcal, original.items[0].nutrients.energyKcal);
    const response = await get(draft.id);
    assert.equal(response.status, 200);
    const preview = await response.json() as DraftPreview;
    assert.deepEqual(preview.items, original.items);
    assert.equal(preview.summary.totals.energyKcal, 234);

    const confirmed = await post(draft.id, { confirmed: true, reviewHash: preview.reviewHash });
    assert.equal(confirmed.status, 200);
    const saved = await confirmed.json();
    assert.equal(saved.id, original.id);
    assert.equal(saved.revision, original.revision + 1);
    assert.equal(saved.createdAt, original.createdAt);
    assert.equal(saved.title, changedInput.title);
    assert.equal(saved.notes, changedInput.notes);
    assert.deepEqual(saved.items, preview.items);
    assert.deepEqual(saved.items[0].source, original.items[0].source);
    assert.deepEqual(saved.items[0].extraNutrients, original.items[0].extraNutrients);
    assert.deepEqual(await fixtures.getMeal(saved.id), saved);

    const retried = await post(draft.id, { confirmed: true, reviewHash: preview.reviewHash });
    assert.equal(retried.status, 200);
    assert.deepEqual(await retried.json(), saved);
  } finally {
    sourceFood.per100g.energyKcal = originalEnergy;
  }
});

test('a source change after preview invalidates confirmation instead of saving unreviewed values', async () => {
  const initialCount = (await fixtures.exportData()).meals.length;
  const draft = await fixtures.createDraft(input({ title: '新規の確認待ち' }));
  const preview = await (await get(draft.id)).json() as DraftPreview;
  const sourceFood = FOODS[0];
  const originalEnergy = sourceFood.per100g.energyKcal;
  sourceFood.per100g.energyKcal = 998;
  try {
    const rejected = await post(draft.id, { confirmed: true, reviewHash: preview.reviewHash });
    assert.equal(rejected.status, 409);
    assert.equal((await fixtures.exportData()).meals.length, initialCount);
    const refreshed = await (await get(draft.id)).json() as DraftPreview;
    assert.notEqual(refreshed.reviewHash, preview.reviewHash);
    assert.notEqual(refreshed.items[0].nutrients.energyKcal, preview.items[0].nutrients.energyKcal);
  } finally {
    sourceFood.per100g.energyKcal = originalEnergy;
  }
});

test('malformed, missing and foreign drafts are not disclosed or confirmed', async () => {
  const foreign = await foreignFixtures.createDraft(input({ title: '別ユーザーの非公開食品', notes: '秘密のメモ' }));
  const missingId = randomUUID();
  const missingResponse = await get(missingId);
  assert.equal(missingResponse.status, 404);
  const missingBody = await missingResponse.json();
  for (const id of ['invalid-id', missingId, foreign.id]) {
    const response = await get(id);
    assert.equal(response.status, 404);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = await response.json();
    assert.equal(typeof body.error, 'string');
    assert.equal('meal' in body, false);
    assert.equal(JSON.stringify(body).includes('秘密'), false);
    assert.equal(JSON.stringify(body).includes('非公開'), false);
    if (id === foreign.id) assert.deepEqual(body, missingBody);
    const rejected = await post(id, { confirmed: true, reviewHash: '0'.repeat(64) });
    assert.equal(rejected.status, 404);
  }
  assert.equal((await foreignFixtures.exportData()).meals.length, 0);
  assert.deepEqual(await foreignFixtures.getDraft(foreign.id), foreign);
});
