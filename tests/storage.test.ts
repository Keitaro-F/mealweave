import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FOODS, EMPTY_NUTRIENTS } from '../src/domain';
import type { MealInput } from '../src/domain';
import { LocalStore } from '../src/server/local-store';
import { DatabaseSync } from 'node:sqlite';
import { HttpError } from '../src/server/store';

const input: MealInput = { date: '2026-10-25', slot: 'lunch', title: 'お昼ごはん', notes: '', items: [{ foodId: FOODS[0].id, grams: 150, quantityBasis: 'weighed' }] };
const conflict = (e: unknown) => e instanceof HttpError && e.status === 409;

test('idempotency is scoped to owner and immutable even after edits/deletion', async () => {
 const dir = mkdtempSync(join(tmpdir(), 'nutrilog-test-')); const path = join(dir, 'test.sqlite');
 const a = new LocalStore(path, 'a'); const b = new LocalStore(path, 'b');
 try {
  const first = await a.createMeal(input, 'request-001');
  assert.deepEqual(await a.createMeal(input, 'request-001'), first);
  await assert.rejects(a.createMeal({ ...input, title: '別の内容' }, 'request-001'), conflict);
  const second = await b.createMeal(input, 'request-001'); assert.notEqual(first.id, second.id);
  assert.equal(await b.getMeal(first.id), null);
  assert.deepEqual(await a.getMeal(first.id), first);
  await assert.rejects(b.updateMeal(first.id, input, 1, 'request-002'), (e: unknown) => e instanceof HttpError && e.status === 404);
  const updated = await a.updateMeal(first.id, { ...input, notes: '修正' }, 1, 'request-003');
  assert.equal(updated.revision, 2); assert.deepEqual(updated.items, first.items);
  assert.deepEqual(await a.updateMeal(first.id, { ...input, notes: '修正' }, 1, 'request-003'), updated);
  await assert.rejects(a.updateMeal(first.id, input, 1, 'request-004'), conflict);
  await assert.rejects(a.deleteMeal(first.id, 1), conflict);
  await a.deleteMeal(first.id, 2);
  assert.deepEqual(await a.createMeal(input, 'request-001'), first);
  assert.deepEqual(await a.updateMeal(first.id, { ...input, notes: '修正' }, 1, 'request-003'), updated);
  assert.equal((await a.exportData()).meals.length, 0); assert.equal((await b.exportData()).meals.length, 1);
 } finally { a.close(); b.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('day completion is invalidated on each affected date and skipped cannot hide meals', async () => {
 const store = new LocalStore(':memory:', 'a');
 try {
  await store.setDay(input.date, 'skipped');
  const meal = await store.createMeal(input, 'request-101');
  assert.equal((await store.getState(input.date)).days[input.date], undefined);
  await assert.rejects(store.setDay(input.date, 'skipped'), conflict);
  await store.setDay(input.date, 'complete'); await store.setDay('2026-10-26', 'skipped');
  const updated = await store.updateMeal(meal.id, { ...input, date: '2026-10-26' }, 1, 'request-102');
  assert.deepEqual((await store.exportData()).days, {});
  await store.setDay(updated.date, 'complete'); await store.deleteMeal(updated.id, 2);
  assert.deepEqual((await store.exportData()).days, {});
 } finally { store.close(); }
});

test('data and null nutrient values survive reopen; drafts are private and revision bound', async () => {
 const dir = mkdtempSync(join(tmpdir(), 'nutrilog-test-')); const path = join(dir, 'test.sqlite');
 let store = new LocalStore(path, 'a'); let other: LocalStore | undefined;
 try {
  const nullable = FOODS.find(food => Object.values(food.per100g).some(value => value === null));
  const mealInput = nullable ? { ...input, items: [{ ...input.items[0], foodId: nullable.id }] } : input;
  const meal = await store.createMeal(mealInput, 'request-201');
  const goals = { ...EMPTY_NUTRIENTS, energyKcal: 2000 }; await store.setGoals(goals);
  const draft = await store.createDraft(input, meal.id, 1);
  assert.equal(Date.parse(draft.expiresAt) - Date.parse(draft.createdAt), 86_400_000);
  assert.equal((await store.exportData()).meals.length, 1);
  other = new LocalStore(path, 'b');
  assert.equal(await other.getDraft(draft.id), null);
  await assert.rejects(other.createDraft(input, meal.id, 1), (e: unknown) => e instanceof HttpError && e.status === 404);
  await assert.rejects(store.createDraft(input, meal.id, 2), conflict);
  store.close(); store = new LocalStore(path, 'a');
  assert.deepEqual((await store.getState(input.date)).meals[0], meal);
  assert.deepEqual((await store.exportData()).goals, goals);
  assert.deepEqual(await store.getDraft(draft.id), draft);
  if (nullable) assert.ok(Object.values(meal.items[0].nutrients).includes(null));
  assert.deepEqual(await other.exportData(), { meals: [], goals: EMPTY_NUTRIENTS, days: {}, myFoods: [] });
 } finally { store.close(); other?.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('concurrent writers with the same revision cannot both win', async () => {
 const dir = mkdtempSync(join(tmpdir(), 'nutrilog-test-')); const path = join(dir, 'test.sqlite');
 const a = new LocalStore(path, 'same-user'); const b = new LocalStore(path, 'same-user');
 try {
  const meal = await a.createMeal(input, 'request-301');
  const results = await Promise.allSettled([a.updateMeal(meal.id, { ...input, notes: 'a' }, 1, 'request-302'), b.updateMeal(meal.id, { ...input, notes: 'b' }, 1, 'request-303')]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(results.filter(r => r.status === 'rejected' && conflict(r.reason)).length, 1);
 } finally { a.close(); b.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('draft confirmation request IDs cannot recreate deleted meals; expired drafts are unavailable', async () => {
 const dir = mkdtempSync(join(tmpdir(), 'nutrilog-test-')); const path = join(dir, 'test.sqlite');
 const store = new LocalStore(path, 'a');
 try {
  const draft = await store.createDraft(input);
  const requestId = `draft:${draft.id}`;
  const saved = await store.createMeal(draft.meal, requestId);
  const edit = await store.updateMeal(saved.id, { ...input, notes: '後から更新' }, 1, 'request-401');
  assert.deepEqual(await store.createMeal(draft.meal, requestId), saved);
  await store.deleteMeal(saved.id, edit.revision);
  assert.deepEqual(await store.createMeal(draft.meal, requestId), saved);
  assert.equal((await store.exportData()).meals.length, 0);
  const db = new DatabaseSync(path);
  db.prepare("UPDATE drafts SET data=json_set(data,'$.expiresAt',?) WHERE user_id=? AND id=?").run('2000-01-01T00:00:00.000Z', 'a', draft.id);
  db.close();
  assert.equal(await store.getDraft(draft.id), null);
 } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('custom label edits replace nutrition snapshots without confusing equal-weight custom foods', async () => {
 const store = new LocalStore(':memory:', 'a');
 try {
  const customInput: MealInput = { ...input, items: [
   { foodId: 'custom', grams: 100, quantityBasis: 'weighed', customFood: { name: '食品A', per100g: { ...EMPTY_NUTRIENTS, energyKcal: 100 } } },
   { foodId: 'custom', grams: 100, quantityBasis: 'weighed', customFood: { name: '食品B', per100g: { ...EMPTY_NUTRIENTS, energyKcal: 200 } } },
  ] };
  const meal = await store.createMeal(customInput, 'request-501');
  const unchanged = await store.updateMeal(meal.id, { ...customInput, notes: 'メモだけ更新' }, 1, 'request-502');
  assert.deepEqual(unchanged.items.map(i => i.nutrients.energyKcal), [100, 200]);
  const corrected: MealInput = { ...customInput, items: [
   { ...customInput.items[0], customFood: { name: '食品Aの訂正', per100g: { ...EMPTY_NUTRIENTS, energyKcal: 300 } } }, customInput.items[1],
  ] };
  const updated = await store.updateMeal(meal.id, corrected, 2, 'request-503');
  assert.deepEqual(updated.items.map(i => i.nutrients.energyKcal), [300, 200]);
  assert.equal(updated.items[0].foodName, '食品Aの訂正');
  assert.equal(updated.items[0].nutrients.proteinG, null);
 } finally { store.close(); }
});
