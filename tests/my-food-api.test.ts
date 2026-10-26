import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { GET as getFoods, POST as createFood } from '../src/app/api/my-foods/route';
import { PATCH as updateFood, DELETE as deleteFood } from '../src/app/api/my-foods/[id]/route';
import { GET as getState } from '../src/app/api/state/route';
import { POST as createMeal } from '../src/app/api/meals/route';
import { getRequestContext } from '../src/server/context';
import { LocalStore } from '../src/server/local-store';
import { EMPTY_NUTRIENTS, myFoodToMealItem } from '../src/domain';

test('Web my foods and bounded date queries work through authenticated API boundaries', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mealweave-my-food-api-'));
  const env = {
    NODE_ENV: 'development', NUTRILOG_LOCAL_MODE: 'true', NUTRILOG_DB_PATH: join(dir, 'test.sqlite'),
    NEXT_PUBLIC_SUPABASE_URL: undefined, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: undefined, NEXT_PUBLIC_SUPABASE_ANON_KEY: undefined,
  };
  const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  for (const [key, value] of Object.entries(env)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  const req = (path: string, method = 'GET', body?: unknown) => new Request(`http://localhost:3000/api/${path}`, {
    method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });
  let store: LocalStore | undefined;
  try {
    store = (await getRequestContext(req('my-foods'))).store as LocalStore;
    const food = { name: '商品A・チョコ', aliases: ['いつものプロテイン'], portionGrams: 30, portionLabel: '1杯', notes: '', per100g: { ...EMPTY_NUTRIENTS, energyKcal: 400, proteinG: 75 } };
    const requestId = randomUUID();
    const createdResponse = await createFood(req('my-foods', 'POST', { food, requestId }));
    assert.equal(createdResponse.status, 200);
    assert.equal(createdResponse.headers.get('cache-control'), 'no-store');
    const created = await createdResponse.json();
    assert.equal(created.name, food.name);
    assert.equal((await (await createFood(req('my-foods', 'POST', { food, requestId }))).json()).id, created.id);
    assert.deepEqual((await (await getFoods(req('my-foods?query=いつもの'))).json()).foods, [created]);
    assert.equal((await (await getState(req('state?date=2026-10-26'))).json()).meals.length, 0);
    assert.equal((await createFood(req('my-foods', 'POST', { food: { ...food, portionGrams: 0 }, requestId: randomUUID() }))).status, 400);

    const context = { params: Promise.resolve({ id: created.id }) };
    const update = await updateFood(req(`my-foods/${created.id}`, 'PATCH', { food: { ...food, portionGrams: 40 }, revision: 1, requestId: randomUUID() }), context);
    assert.equal(update.status, 200);
    const updated = await update.json();
    assert.equal(updated.revision, 2);
    assert.equal(updated.portionGrams, 40);
    assert.equal((await updateFood(req(`my-foods/${created.id}`, 'PATCH', { food, revision: 1, requestId: randomUUID() }), context)).status, 409);

    for (const date of ['2026-10-24', '2026-10-25', '2026-10-26', '2026-10-27']) {
      const saved = await createMeal(req('meals', 'POST', { meal: { date, slot: 'breakfast', title: '朝食', notes: '', items: [myFoodToMealItem(updated)] }, requestId: randomUUID() }));
      assert.equal(saved.status, 200);
    }
    const day = await (await getState(req('state?date=2026-10-26'))).json();
    assert.deepEqual(day.meals.map((meal: { date: string }) => meal.date), ['2026-10-26']);
    const range = await (await getState(req('state?start=2026-10-25&end=2026-10-26'))).json();
    assert.deepEqual(range.meals.map((meal: { date: string }) => meal.date), ['2026-10-25', '2026-10-26']);
    for (const query of ['', 'start=2026-10-25', 'start=2026-10-26&end=2026-10-25', 'start=2025-01-01&end=2026-12-31', 'date=2026-10-26&start=2026-10-25&end=2026-10-26']) {
      assert.equal((await getState(req(`state?${query}`))).status, 400);
    }
    assert.equal((await deleteFood(req(`my-foods/${created.id}`, 'DELETE', { revision: 1 }), context)).status, 409);
    assert.equal((await deleteFood(req(`my-foods/${created.id}`, 'DELETE', { revision: 2 }), context)).status, 200);
    assert.deepEqual((await (await getFoods(req('my-foods'))).json()).foods, []);
    assert.equal((await (await getState(req('state?date=2026-10-26'))).json()).meals[0].items[0].grams, 40);
    assert.equal((await updateFood(req('my-foods/invalid', 'PATCH', { food, revision: 1, requestId: randomUUID() }), { params: Promise.resolve({ id: 'invalid' }) })).status, 400);

    process.env.NUTRILOG_LOCAL_MODE = 'false';
    assert.equal((await getFoods(req('my-foods'))).status, 503);
    assert.equal((await createFood(req('my-foods', 'POST', { food, requestId: randomUUID() }))).status, 503);
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'public-key';
    assert.equal((await getFoods(req('my-foods'))).status, 401);
    assert.equal((await createFood(req('my-foods', 'POST', { food, requestId: randomUUID() }))).status, 401);
  } finally {
    store?.close();
    for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    rmSync(dir, { recursive: true, force: true });
  }
});
