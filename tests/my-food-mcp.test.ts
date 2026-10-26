import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createNutriLogMcp } from '../src/mcp/server';
import { LocalStore } from '../src/server/local-store';
import { EMPTY_NUTRIENTS, type Meal, type MealItemInput, type MyFood, type MyFoodInput } from '../src/domain';

const food: MyFoodInput = {
  name: 'プロテイン ココア味', aliases: ['いつものプロテイン'],
  per100g: { energyKcal: 400, proteinG: 75, fatG: 5, carbsG: 15, fiberG: null, saltG: null },
  portionGrams: 30, portionLabel: '1杯', sourceUrl: 'https://example.test/label', notes: 'ユーザー提示の1杯30gの表示を100gに換算。',
};
type FoodWithItem = MyFood & { mealItem: MealItemInput };
async function connect(store: LocalStore) {
  const server = createNutriLogMcp(store, 'https://example.test');
  const client = new Client({ name: 'my-food-test', version: '1' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport); await client.connect(clientTransport);
  return { client, close: async () => { await client.close(); await server.close(); } };
}
function saved(result: Awaited<ReturnType<Client['callTool']>>) {
  assert.notEqual(result.isError, true);
  const value = result.structuredContent as { status: string; food: MyFood; mealItem: MealItemInput };
  assert.equal(value.status, 'saved'); return value;
}
function failed(result: Awaited<ReturnType<Client['callTool']>>) {
  assert.equal(result.isError, true);
  assert.notEqual((result.structuredContent as Record<string, unknown> | undefined)?.status, 'saved');
}
async function search(client: Client, query?: string) {
  const result = await client.callTool({ name: 'search_my_foods', arguments: query === undefined ? {} : { query } });
  assert.notEqual(result.isError, true);
  return (result.structuredContent as { foods: FoodWithItem[] }).foods;
}

test('MCP saves a private food, searches its alias, and reuses its portion without changing the food', async () => {
  const store = new LocalStore(':memory:', 'owner'); const session = await connect(store);
  try {
    const requestId = randomUUID();
    const first = saved(await session.client.callTool({ name: 'save_my_food', arguments: { requestId, food } }));
    assert.deepEqual(saved(await session.client.callTool({ name: 'save_my_food', arguments: { requestId, food } })), first);
    assert.equal((await store.exportData()).meals.length, 0);
    assert.equal((await search(session.client)).length, 1);
    const [match] = await search(session.client, 'いつものプロテイン');
    assert.equal(match.id, first.food.id);
    assert.equal(match.mealItem.grams, 30);
    assert.equal(match.mealItem.foodId, 'custom');
    assert.deepEqual(match.mealItem.customFood?.per100g, food.per100g);
    const result = await session.client.callTool({ name: 'register_meal', arguments: { requestId: randomUUID(), meal: { date: '2026-10-26', slot: 'snack', title: 'いつものプロテイン1杯', notes: '', items: [match.mealItem] } } });
    assert.notEqual(result.isError, true);
    const meal = (result.structuredContent as { meal: Meal }).meal;
    assert.equal(meal.items[0].nutrients.energyKcal, 120);
    assert.equal(meal.items[0].nutrients.proteinG, 22.5);
    assert.equal(meal.items[0].nutrients.fiberG, null);
    assert.equal((await store.listMyFoods())[0].revision, 1);
    const updated = saved(await session.client.callTool({ name: 'save_my_food', arguments: { requestId: randomUUID(), foodId: first.food.id, revision: 1, food: { ...food, portionGrams: 40, per100g: { ...food.per100g, proteinG: 80 } } } }));
    assert.equal(updated.food.revision, 2);
    assert.equal(updated.mealItem.grams, 40);
    assert.deepEqual(await store.getMeal(meal.id), meal);
    assert.equal((await store.exportData()).meals.length, 1);
  } finally { await session.close(); store.close(); }
});

test('MCP food updates require current revision, preserve retry receipts, and isolate users', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mealweave-my-food-')); const path = join(dir, 'test.sqlite');
  const owner = new LocalStore(path, 'owner'); const other = new LocalStore(path, 'other');
  const session = await connect(owner); const foreign = await connect(other);
  try {
    const requestId = randomUUID();
    const first = saved(await session.client.callTool({ name: 'save_my_food', arguments: { requestId, food } }));
    assert.deepEqual(await search(foreign.client), []);
    const update = { requestId: randomUUID(), foodId: first.food.id, revision: 1, food: { ...food, portionGrams: 35 } };
    failed(await foreign.client.callTool({ name: 'save_my_food', arguments: update }));
    const changed = saved(await session.client.callTool({ name: 'save_my_food', arguments: update }));
    assert.equal(changed.food.revision, 2);
    assert.deepEqual(saved(await session.client.callTool({ name: 'save_my_food', arguments: update })), changed);
    failed(await session.client.callTool({ name: 'save_my_food', arguments: { ...update, requestId: randomUUID() } }));
    failed(await session.client.callTool({ name: 'save_my_food', arguments: { ...update, food: { ...food, portionGrams: 45 } } }));
    assert.deepEqual(saved(await session.client.callTool({ name: 'save_my_food', arguments: { requestId, food } })), first);
    const own = saved(await foreign.client.callTool({ name: 'save_my_food', arguments: { requestId, food } }));
    assert.notEqual(own.food.id, first.food.id);
    assert.equal((await search(session.client))[0].portionGrams, 35);
    assert.equal((await search(foreign.client))[0].portionGrams, 30);
  } finally { await session.close(); await foreign.close(); owner.close(); other.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('MCP preserves unknown nutrients, returns all ambiguous matches, and rejects incomplete food input', async () => {
  const store = new LocalStore(':memory:', 'owner'); const session = await connect(store);
  try {
    const unknown = saved(await session.client.callTool({ name: 'save_my_food', arguments: { requestId: randomUUID(), food: { ...food, per100g: EMPTY_NUTRIENTS } } }));
    assert.deepEqual(unknown.food.per100g, EMPTY_NUTRIENTS);
    assert.deepEqual(unknown.mealItem.customFood?.per100g, EMPTY_NUTRIENTS);
    saved(await session.client.callTool({ name: 'save_my_food', arguments: { requestId: randomUUID(), food: { ...food, name: 'プロテイン バニラ味' } } }));
    assert.equal((await search(session.client, 'いつものプロテイン')).length, 2);
    const invalidFoods = [
      { ...food, name: ' ' }, { ...food, portionGrams: 0 }, { ...food, portionGrams: null },
      { ...food, portionLabel: ' ' }, { ...food, aliases: [''] },
      { ...food, per100g: { ...food.per100g, proteinG: 101 } },
      { ...food, per100g: {} }, { ...food, sourceUrl: 'javascript:alert(1)' },
    ];
    for (const invalid of invalidFoods) failed(await session.client.callTool({ name: 'save_my_food', arguments: { requestId: randomUUID(), food: invalid } }));
    for (const args of [{ foodId: unknown.food.id }, { revision: 1 }]) failed(await session.client.callTool({ name: 'save_my_food', arguments: { ...args, requestId: randomUUID(), food } }));
    assert.equal((await search(session.client)).length, 2);
    assert.equal((await store.exportData()).meals.length, 0);
  } finally { await session.close(); store.close(); }
});

test('MCP expired food receipt reports failure without creating another saved food', async () => {
  let now = Date.parse('2026-10-26T00:00:00Z');
  const store = new LocalStore(':memory:', 'owner', () => now); const session = await connect(store);
  try {
    const args = { requestId: randomUUID(), food };
    saved(await session.client.callTool({ name: 'save_my_food', arguments: args }));
    now += 8 * 24 * 60 * 60 * 1000;
    const result = await session.client.callTool({ name: 'save_my_food', arguments: args });
    failed(result);
    assert.match(JSON.stringify(result.content), /7日/);
    assert.equal((await search(session.client)).length, 1);
    assert.equal((await store.exportData()).meals.length, 0);
    const instructions = session.client.getInstructions() ?? '';
    assert.match(instructions, /新しいUUIDで自動再実行しない/);
    assert.match(instructions, /基準を書き換えません/);
    const { tools } = await session.client.listTools();
    assert.equal(tools.find(tool => tool.name === 'search_my_foods')?.annotations?.readOnlyHint, true);
    assert.equal(tools.find(tool => tool.name === 'save_my_food')?.annotations?.readOnlyHint, false);
    assert.equal(tools.find(tool => tool.name === 'save_my_food')?.annotations?.idempotentHint, true);
    assert.equal(tools.find(tool => tool.name === 'save_my_food')?.annotations?.destructiveHint, true);
  } finally { await session.close(); store.close(); }
});
