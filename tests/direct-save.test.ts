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
import { FOODS, EMPTY_NUTRIENTS, type Meal, type MealInput } from '../src/domain';

const meal: MealInput = { date: '2026-10-26', slot: 'lunch', title: '昼食', notes: '', items: [{ foodId: FOODS[0].id, grams: 150, quantityBasis: 'weighed' }] };
async function connect(store: LocalStore) {
  const server = createNutriLogMcp(store, 'https://example.test');
  const client = new Client({ name: 'direct-save-test', version: '1' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return { client, close: async () => { await client.close(); await server.close(); } };
}
function saved(result: Awaited<ReturnType<Client['callTool']>>) {
  assert.notEqual(result.isError, true);
  const value = result.structuredContent as { status: string; recordUrl: string; meal: Meal };
  assert.equal(value.status, 'saved');
  assert.equal(value.recordUrl, `https://example.test/?date=${value.meal.date}`);
  return value.meal;
}
function failed(result: Awaited<ReturnType<Client['callTool']>>) {
  assert.equal(result.isError, true);
  assert.notEqual((result.structuredContent as Record<string, unknown> | undefined)?.status, 'saved');
}

test('MCP direct registration persists immediately, retries once, and permits distinct identical meals', async () => {
  const store = new LocalStore(':memory:', 'owner'); const session = await connect(store);
  try {
    const requestId = randomUUID();
    const first = saved(await session.client.callTool({ name: 'register_meal', arguments: { requestId, meal } }));
    assert.deepEqual(await store.getMeal(first.id), first);
    assert.deepEqual(saved(await session.client.callTool({ name: 'register_meal', arguments: { requestId, meal } })), first);
    failed(await session.client.callTool({ name: 'register_meal', arguments: { requestId, meal: { ...meal, title: '別の内容' } } }));
    assert.equal((await store.exportData()).meals.length, 1);
    const second = saved(await session.client.callTool({ name: 'register_meal', arguments: { requestId: randomUUID(), meal } }));
    assert.notEqual(second.id, first.id);
    assert.equal((await store.exportData()).meals.length, 2);
  } finally { await session.close(); store.close(); }
});

test('MCP correction detects conflicts, scopes ownership, and keeps immutable retry receipts', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mealweave-direct-')); const path = join(dir, 'test.sqlite');
  const store = new LocalStore(path, 'owner'); const other = new LocalStore(path, 'other');
  const session = await connect(store); const foreignSession = await connect(other);
  try {
    const createId = randomUUID();
    const original = saved(await session.client.callTool({ name: 'register_meal', arguments: { requestId: createId, meal } }));
    const args = { mealId: original.id, revision: original.revision, requestId: randomUUID(), meal: { ...meal, notes: '訂正' } };
    failed(await foreignSession.client.callTool({ name: 'update_meal', arguments: args }));
    assert.equal(await other.getMeal(original.id), null);
    const updated = saved(await session.client.callTool({ name: 'update_meal', arguments: args }));
    assert.equal(updated.id, original.id); assert.equal(updated.revision, 2);
    assert.deepEqual(saved(await session.client.callTool({ name: 'update_meal', arguments: args })), updated);
    failed(await session.client.callTool({ name: 'update_meal', arguments: { ...args, requestId: randomUUID() } }));
    failed(await session.client.callTool({ name: 'update_meal', arguments: { ...args, meal: { ...meal, notes: '別の訂正' } } }));
    await store.deleteMeal(updated.id, updated.revision);
    assert.deepEqual(saved(await session.client.callTool({ name: 'update_meal', arguments: args })), updated);
    assert.deepEqual(saved(await session.client.callTool({ name: 'register_meal', arguments: { requestId: createId, meal } })), original);
    assert.equal((await store.exportData()).meals.length, 0);
    const own = saved(await foreignSession.client.callTool({ name: 'register_meal', arguments: { requestId: createId, meal } }));
    assert.notEqual(own.id, original.id);
  } finally { await session.close(); await foreignSession.close(); store.close(); other.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('MCP schema rejects malformed writes, preserves unknown nutrition, and retains optional drafts', async () => {
  const store = new LocalStore(':memory:', 'owner'); const session = await connect(store);
  try {
    const { tools } = await session.client.listTools();
    assert.equal(tools.length, 6);
    assert.equal(tools.find(t => t.name === 'register_meal')?.annotations?.readOnlyHint, false);
    assert.equal(tools.find(t => t.name === 'register_meal')?.annotations?.idempotentHint, true);
    assert.equal(tools.find(t => t.name === 'update_meal')?.annotations?.destructiveHint, true);
    for (const args of [{ meal }, { requestId: 'bad-id', meal }, { requestId: randomUUID(), meal: { ...meal, date: '2026-02-30' } }, { requestId: randomUUID(), meal: { ...meal, items: [{ ...meal.items[0], grams: -1 }] } }, { requestId: randomUUID(), meal: { ...meal, items: [{ ...meal.items[0], foodId: 'invented' }] } }]) {
      failed(await session.client.callTool({ name: 'register_meal', arguments: args }));
    }
    assert.equal((await store.exportData()).meals.length, 0);
    const draft = await session.client.callTool({ name: 'prepare_meal', arguments: { meal } });
    assert.equal((draft.structuredContent as Record<string, unknown>)?.status, 'awaiting_user_confirmation');
    assert.match(String((draft.structuredContent as Record<string, unknown>)?.reviewUrl), /^https:\/\/example.test\/review\//);
    assert.equal((await store.exportData()).meals.length, 0);
    const custom = saved(await session.client.callTool({ name: 'register_meal', arguments: { requestId: randomUUID(), meal: { ...meal, items: [{ foodId: 'custom', grams: 100, quantityBasis: 'estimated', customFood: { name: '栄養値が不明な食品', per100g: EMPTY_NUTRIENTS } }] } } }));
    assert.deepEqual(custom.items[0].nutrients, EMPTY_NUTRIENTS);
    const correctionDraft = await session.client.callTool({ name: 'prepare_correction', arguments: { mealId: custom.id, revision: custom.revision, meal } });
    assert.equal((correctionDraft.structuredContent as Record<string, unknown>)?.status, 'awaiting_user_confirmation');
    assert.deepEqual(await store.getMeal(custom.id), custom);
  } finally { await session.close(); store.close(); }
});
