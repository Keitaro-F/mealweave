import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createNutriLogMcp } from '../src/mcp/server';
import { LocalStore } from '../src/server/local-store';
import { EMPTY_NUTRIENTS, FOODS, type Food, type Meal, type MealInput, type MealItemInput, type MyFood, type Summary } from '../src/domain';

type ToolResult = Awaited<ReturnType<Client['callTool']>>;
type SearchResult = { foods: (Food & { mealItem: MealItemInput })[]; customMealItemTemplate: MealItemInput; note: string };
const meal = (items: MealItemInput[]): MealInput => ({ date: '2026-10-28', slot: 'breakfast', title: '朝食', notes: '', items });
const custom = (name: string, grams: number): MealItemInput => ({ foodId: 'custom', grams, quantityBasis: 'weighed', customFood: { name, per100g: { ...EMPTY_NUTRIENTS } } });

class ObservedStore extends LocalStore {
  writes = { create: 0, update: 0, draft: 0 };
  override async createMeal(...args: Parameters<LocalStore['createMeal']>) { this.writes.create++; return super.createMeal(...args); }
  override async updateMeal(...args: Parameters<LocalStore['updateMeal']>) { this.writes.update++; return super.updateMeal(...args); }
  override async createDraft(...args: Parameters<LocalStore['createDraft']>) { this.writes.draft++; return super.createDraft(...args); }
}
async function connect(store: LocalStore) {
  const server = createNutriLogMcp(store, 'https://example.test');
  const client = new Client({ name: 'food-input-regression', version: '1' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport); await client.connect(clientTransport);
  return { client, close: async () => { await client.close(); await server.close(); } };
}
function success<T>(result: ToolResult): T {
  assert.notEqual(result.isError, true, JSON.stringify(result.content));
  return result.structuredContent as T;
}
function errorText(result: ToolResult): string {
  assert.equal(result.isError, true);
  assert.notEqual((result.structuredContent as { status?: string } | undefined)?.status, 'saved');
  return JSON.stringify(result);
}
async function search(client: Client, query = '') {
  return success<SearchResult>(await client.callTool({ name: 'search_foods', arguments: { query } }));
}
function foodIdSchemas(value: unknown): Record<string, unknown>[] {
  if (!value || typeof value !== 'object') return [];
  if (Array.isArray(value)) return value.flatMap(foodIdSchemas);
  const object = value as Record<string, unknown>;
  const properties = object.properties as Record<string, unknown> | undefined;
  return [...(properties?.foodId ? [properties.foodId as Record<string, unknown>] : []), ...Object.values(object).flatMap(foodIdSchemas)];
}

test('MCP advertises only usable catalog/custom food IDs and supplies ready-to-use search templates', async () => {
  const store = new LocalStore(':memory:', 'owner'); const session = await connect(store);
  try {
    const { tools } = await session.client.listTools();
    for (const name of ['register_meal', 'update_meal', 'prepare_meal', 'prepare_correction']) {
      const tool = tools.find(candidate => candidate.name === name);
      assert.ok(tool);
      const schemas = foodIdSchemas(tool.inputSchema);
      assert.ok(schemas.length > 0, `${name} must advertise foodId`);
      const ids = schemas.flatMap(schema => Array.isArray(schema.enum) ? schema.enum : []);
      assert.deepEqual([...new Set(ids)].sort(), [...FOODS.map(food => food.id), 'custom'].sort());
      assert.match(JSON.stringify(schemas), /search_foods/);
      assert.match(JSON.stringify(schemas), /custom/);
    }
    const instructions = session.client.getInstructions() ?? '';
    assert.match(instructions, /foodId/);
    assert.match(instructions, /search_foods/);
    assert.match(instructions, /custom/);
    const result = await search(session.client);
    assert.equal(result.foods.length, FOODS.length);
    for (const food of result.foods) {
      assert.deepEqual(food.mealItem, { foodId: food.id, grams: food.portionGrams ?? 100, quantityBasis: 'estimated' });
    }
    const missing = await search(session.client, 'この名前はカタログに存在しません');
    assert.deepEqual(missing.foods, []);
    assert.match(missing.note, /custom/);
    assert.match(JSON.stringify(missing), /null/);
    assert.equal(missing.customMealItemTemplate.foodId, 'custom');
    assert.equal(missing.customMealItemTemplate.grams, 100);
    assert.equal(missing.customMealItemTemplate.quantityBasis, 'estimated');
    assert.deepEqual(missing.customMealItemTemplate.customFood?.per100g, EMPTY_NUTRIENTS);
    assert.equal((await store.exportData()).meals.length, 0);
  } finally { await session.close(); store.close(); }
});

test('MCP saves returned rice plus unknown custom breakfast foods once and preserves incomplete totals', async () => {
  const store = new LocalStore(':memory:', 'owner'); const session = await connect(store);
  try {
    const rice = (await search(session.client, '白米')).foods.find(food => food.id === 'mext-01088');
    assert.ok(rice);
    // The egg weight here is a synthetic test fixture, not an inferred weight for a user's egg.
    const input = meal([{ ...rice.mealItem, grams: 165, quantityBasis: 'weighed' }, custom('納豆', 45), custom('卵（テスト用50g）', 50), custom('しょうゆ', 5)]);
    const args = { requestId: randomUUID(), meal: input };
    const first = success<{ status: string; meal: Meal; summary: Summary }>(await session.client.callTool({ name: 'register_meal', arguments: args }));
    assert.equal(first.status, 'saved');
    assert.deepEqual(first.meal.items.map(item => item.grams), [165, 45, 50, 5]);
    for (const item of first.meal.items.slice(1)) assert.deepEqual(item.nutrients, EMPTY_NUTRIENTS);
    assert.deepEqual(first.summary, {
      totals: { energyKcal: 257.4, proteinG: 4.125, fatG: 0.495, carbsG: 61.215, fiberG: 2.475, saltG: 0 },
      knownCounts: { energyKcal: 1, proteinG: 1, fatG: 1, carbsG: 1, fiberG: 1, saltG: 1 }, itemCount: 4,
    });
    const retry = success(await session.client.callTool({ name: 'register_meal', arguments: args }));
    assert.deepEqual(retry, first);
    assert.equal((await store.exportData()).meals.length, 1);
    const day = success<{ meals: Meal[]; summary: Summary }>(await session.client.callTool({ name: 'get_day', arguments: { date: input.date } }));
    assert.equal(day.meals.length, 1); assert.deepEqual(day.summary, first.summary);
  } finally { await session.close(); store.close(); }
});

test('MCP rejects invented/catalog-mismatched IDs and saved-food UUIDs before any meal or draft write', async () => {
  const store = new ObservedStore(':memory:', 'owner'); const session = await connect(store);
  try {
    const savedFood = success<{ food: MyFood; mealItem: MealItemInput }>(await session.client.callTool({ name: 'save_my_food', arguments: {
      requestId: randomUUID(), food: { name: 'いつもの納豆', aliases: [], per100g: EMPTY_NUTRIENTS, portionGrams: 45, portionLabel: '1パック', notes: '栄養値は不明。' },
    } }));
    const invalid = [
      { item: { foodId: 'mext-04046', grams: 45, quantityBasis: 'weighed' }, value: 'mext-04046', field: 'foodId' },
      { item: { foodId: 'rice', grams: 165, quantityBasis: 'weighed' }, value: 'rice', field: 'foodId' },
      { item: { foodId: savedFood.food.id, grams: 45, quantityBasis: 'weighed' }, value: savedFood.food.id, field: 'foodId' },
      { item: { foodId: 'custom', grams: 45, quantityBasis: 'weighed' }, value: 'custom', field: 'customFood' },
      { item: { ...custom('上書きは禁止', 165), foodId: 'mext-01088' }, value: 'mext-01088', field: 'customFood' },
    ];
    for (const name of ['register_meal', 'update_meal', 'prepare_meal', 'prepare_correction']) {
      for (const invalidCase of invalid) {
        const args = { requestId: randomUUID(), mealId: randomUUID(), revision: 1, meal: meal([invalidCase.item as MealItemInput]) };
        const text = errorText(await session.client.callTool({ name, arguments: args }));
        assert.match(text, /INPUT_REJECTED_BEFORE_SAVE/);
        assert.ok(text.includes(invalidCase.value), `${name}: error must identify ${invalidCase.value}`);
        assert.ok(text.includes(invalidCase.field), `${name}: error must identify ${invalidCase.field}`);
        assert.match(text, /meal/); assert.match(text, /items/);
        assert.match(text, /custom/); assert.match(text, /search_foods/);
      }
    }
    assert.deepEqual(store.writes, { create: 0, update: 0, draft: 0 });
    assert.equal((await store.exportData()).meals.length, 0);
    // The returned snapshot, rather than the saved food's UUID, works across all paths.
    const input = meal([savedFood.mealItem]);
    const saved = success<{ meal: Meal }>(await session.client.callTool({ name: 'register_meal', arguments: { requestId: randomUUID(), meal: input } }));
    const updated = success<{ meal: Meal }>(await session.client.callTool({ name: 'update_meal', arguments: { requestId: randomUUID(), mealId: saved.meal.id, revision: 1, meal: { ...input, title: '訂正後の朝食' } } }));
    assert.equal(updated.meal.revision, 2);
    for (const name of ['prepare_meal', 'prepare_correction']) {
      const draft = success<{ status: string; draftId: string }>(await session.client.callTool({ name, arguments: { meal: input, mealId: saved.meal.id, revision: 2 } }));
      assert.equal(draft.status, 'awaiting_user_confirmation');
      assert.ok(await store.getDraft(draft.draftId));
    }
    assert.deepEqual(store.writes, { create: 1, update: 1, draft: 2 });
    assert.equal((await store.exportData()).meals.length, 1);
  } finally { await session.close(); store.close(); }
});

test('domain input rejection remains explicitly limited to the rejected attempt before storage', async () => {
  const store = new ObservedStore(':memory:', 'owner'); const session = await connect(store);
  try {
    const result = await session.client.callTool({ name: 'register_meal', arguments: { requestId: randomUUID(), meal: { ...meal([custom('納豆', 45)]), date: '2026-02-30' } } });
    errorText(result);
    const rejection = result.structuredContent as { status: string; code: string; writeAttempted: boolean; recovery: { scope: string } };
    assert.equal(rejection.status, 'rejected'); assert.equal(rejection.code, 'INVALID_MEAL_INPUT');
    assert.equal(rejection.writeAttempted, false); assert.equal(rejection.recovery.scope, 'this_attempt_only');
    assert.deepEqual(store.writes, { create: 0, update: 0, draft: 0 });
  } finally { await session.close(); store.close(); }
});

test('storage errors and lost responses after a write never claim input rejection or safe fresh-ID retry', async () => {
  for (const afterWrite of [false, true]) {
    const store = new LocalStore(':memory:', 'owner');
    const original = store.createMeal.bind(store);
    store.createMeal = async (...args) => {
      if (afterWrite) await original(...args);
      // Deliberately resembles an input error: classification must depend on where it arose.
      throw new Error('meal.items[0].foodId: custom search_foods — storage response unavailable');
    };
    const session = await connect(store);
    try {
      const requestId = randomUUID(); const input = meal([custom('納豆', 45)]);
      const result = await session.client.callTool({ name: 'register_meal', arguments: { requestId, meal: input } });
      const text = errorText(result);
      assert.doesNotMatch(text, /INPUT_REJECTED_BEFORE_SAVE|INVALID_MEAL_INPUT|"writeAttempted"\s*:\s*false|new_request_id/);
      assert.equal((await store.exportData()).meals.length, afterWrite ? 1 : 0);
      store.createMeal = original;
      const retry = success<{ status: string }>(await session.client.callTool({ name: 'register_meal', arguments: { requestId, meal: input } }));
      assert.equal(retry.status, 'saved'); assert.equal((await store.exportData()).meals.length, 1);
    } finally { await session.close(); store.close(); }
  }
});
