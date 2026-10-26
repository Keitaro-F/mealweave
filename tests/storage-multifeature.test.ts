import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { EMPTY_NUTRIENTS, FOODS, type MealInput, type MyFoodInput } from '../src/domain';
import { LocalStore } from '../src/server/local-store';
import { EXPIRED_RECEIPT_MESSAGE, HttpError } from '../src/server/store';

const DAY = 86_400_000;
const initialTime = Date.parse('2026-10-26T00:00:00Z');
const foodInput: MyFoodInput = { name: 'プロテインA', aliases: ['いつものプロテイン', '一杯'], per100g: { ...EMPTY_NUTRIENTS, energyKcal: 390, proteinG: 75 }, portionGrams: 30, portionLabel: '1杯', sourceUrl: 'https://example.com/label', notes: '粉末の重量。水は別。' };
const mealInput: MealInput = { date: '2026-10-26', slot: 'breakfast', title: '朝食', items: [{ foodId: FOODS[0].id, grams: 150, quantityBasis: 'weighed' }], notes: '' };
const status = (expected: number) => (error: unknown) => error instanceof HttpError && error.status === expected;
const expired = (error: unknown) => error instanceof HttpError && error.status === 409 && error.message === EXPIRED_RECEIPT_MESSAGE;

test('my foods isolate owners, alias search, revision changes, and immutable meal snapshots', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mealweave-foods-')); const path = join(dir, 'test.sqlite');
  const a = new LocalStore(path, 'a'); const b = new LocalStore(path, 'b');
  try {
    const food = await a.saveMyFood(foodInput, 'food-create-001');
    assert.deepEqual(await a.saveMyFood(foodInput, 'food-create-001'), food);
    assert.deepEqual(await a.listMyFoods('いつもの'), [food]);
    assert.deepEqual(await b.listMyFoods(), []);
    const other = await b.saveMyFood(foodInput, 'food-create-001');
    assert.notEqual(other.id, food.id);
    await assert.rejects(b.saveMyFood(foodInput, 'foreign-update', food.id, 1), status(404));
    await assert.rejects(b.deleteMyFood(food.id, 1), status(404));
    await assert.rejects(a.saveMyFood({ ...foodInput, name: '違う商品' }, 'food-create-001'), status(409));
    const meal = await a.createMeal({ ...mealInput, items: [{ foodId: 'custom', grams: food.portionGrams, quantityBasis: 'weighed', customFood: { name: food.name, per100g: food.per100g, sourceUrl: food.sourceUrl } }] }, 'meal-with-food');
    const changed = { ...foodInput, portionGrams: 35, per100g: { ...foodInput.per100g, energyKcal: 400 } };
    const revised = await a.saveMyFood(changed, 'food-update-001', food.id, 1);
    assert.equal(revised.revision, 2); assert.equal(revised.createdAt, food.createdAt);
    assert.deepEqual(await a.saveMyFood(changed, 'food-update-001', food.id, 1), revised);
    await assert.rejects(a.saveMyFood(changed, 'food-update-stale', food.id, 1), status(409));
    await assert.rejects(a.deleteMyFood(food.id, 1), status(409));
    assert.deepEqual(await a.getMeal(meal.id), meal);
    assert.deepEqual((await a.exportData()).myFoods, [revised]);
    await a.deleteMyFood(food.id, 2);
    assert.deepEqual(await a.listMyFoods(), []);
    assert.deepEqual(await a.getMeal(meal.id), meal);
    assert.deepEqual(await a.saveMyFood(foodInput, 'food-create-001'), food);
    assert.deepEqual(await a.listMyFoods(), []);
  } finally { a.close(); b.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('day and bounded range reads return only their meals and marks without export', async () => {
  const store = new LocalStore(':memory:', 'owner');
  try {
    const first = await store.createMeal({ ...mealInput, date: '2026-10-25' }, 'range-first');
    const second = await store.createMeal(mealInput, 'range-second');
    await store.createMeal({ ...mealInput, date: '2020-01-01' }, 'range-outside');
    await store.setDay('2026-10-25', 'complete'); await store.setDay('2026-10-27', 'skipped'); await store.setDay('2020-01-01', 'complete');
    const goals = { ...EMPTY_NUTRIENTS, energyKcal: 2000 }; await store.setGoals(goals);
    store.exportData = async () => { throw new Error('range reads must never export'); };
    assert.deepEqual(await store.getState('2026-10-26'), { meals: [second], goals, days: {}, storage: 'local' });
    assert.deepEqual(await store.getRange('2026-10-25', '2026-10-27'), { meals: [first, second], goals, days: { '2026-10-25': 'complete', '2026-10-27': 'skipped' }, storage: 'local' });
    await assert.rejects(store.getRange('2026-10-27', '2026-10-25'), status(400));
    await assert.rejects(store.getRange('2026-01-01', '2027-01-02'), status(400));
    await assert.rejects(store.getRange('2026-02-30', '2026-03-01'), status(400));
    assert.deepEqual((await store.getRange('2026-01-01', '2027-01-01')).meals, [first, second]);
  } finally { store.close(); }
});

test('seven-day receipt expiry preserves tombstones and never revives deleted food or meals', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mealweave-retention-')); const path = join(dir, 'test.sqlite'); let now = initialTime;
  const store = new LocalStore(path, 'a', () => now); const inspect = new DatabaseSync(path);
  try {
    const meal = await store.createMeal(mealInput, 'retained-create');
    const food = await store.saveMyFood(foodInput, 'retained-food');
    const draft = await store.createDraft(mealInput);
    await store.deleteMeal(meal.id, 1); await store.deleteMyFood(food.id, 1);
    now += 7 * DAY - 1;
    assert.deepEqual(await store.createMeal(mealInput, 'retained-create'), meal);
    now += 1;
    await assert.rejects(store.createMeal(mealInput, 'retained-create'), expired);
    await assert.rejects(store.createMeal({ ...mealInput, title: '別の内容' }, 'retained-create'), status(409));
    await assert.rejects(store.saveMyFood(foodInput, 'retained-food'), expired);
    assert.equal(await store.getMeal(meal.id), null); assert.deepEqual(await store.listMyFoods(), []);
    // Physical cleanup runs daily; reopening also performs maintenance immediately.
    const reopened = new LocalStore(path, 'a', () => now); reopened.close();
    const receipt = inspect.prepare('SELECT result,hash,created_at FROM receipts WHERE user_id=? AND request_id=?').get('a', 'retained-create');
    assert.equal(receipt?.result, 'null'); assert.equal(receipt?.created_at, initialTime); assert.equal(typeof receipt?.hash, 'string');
    assert.equal(await store.getDraft(draft.id), null);
    assert.equal(inspect.prepare('SELECT count(*) AS n FROM drafts').get()?.n, 1);
    now = initialTime + 8 * DAY;
    const cleaned = new LocalStore(path, 'a', () => now); cleaned.close();
    assert.equal(inspect.prepare('SELECT count(*) AS n FROM drafts').get()?.n, 0);
    assert.equal((await store.exportData()).meals.length, 0);
  } finally { inspect.close(); store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('receipt retention starts at each successful operation, not meal creation', async () => {
  let now = initialTime; const store = new LocalStore(':memory:', 'a', () => now);
  try {
    const meal = await store.createMeal(mealInput, 'old-create');
    now += 6 * DAY;
    const updatedInput = { ...mealInput, notes: '後日の訂正' };
    const updated = await store.updateMeal(meal.id, updatedInput, 1, 'recent-update');
    now = initialTime + 8 * DAY;
    await assert.rejects(store.createMeal(mealInput, 'old-create'), expired);
    assert.deepEqual(await store.updateMeal(meal.id, updatedInput, 1, 'recent-update'), updated);
    now = initialTime + 13 * DAY;
    await assert.rejects(store.updateMeal(meal.id, updatedInput, 1, 'recent-update'), expired);
    assert.deepEqual(await store.getMeal(meal.id), updated);
  } finally { store.close(); }
});

test('legacy SQLite receipt migration backfills conservatively and supports NOT NULL results', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mealweave-legacy-')); const path = join(dir, 'test.sqlite'); let now = initialTime;
  const db = new DatabaseSync(path);
  db.exec('CREATE TABLE receipts(user_id TEXT NOT NULL,request_id TEXT NOT NULL,hash TEXT NOT NULL,result TEXT NOT NULL,PRIMARY KEY(user_id,request_id))');
  db.prepare('INSERT INTO receipts VALUES(?,?,?,?)').run('a', 'legacy-request', 'hash', '{}'); db.close();
  const initial = new LocalStore(path, 'a', () => now); initial.close();
  const inspect = new DatabaseSync(path);
  try {
    assert.equal(inspect.prepare('SELECT created_at FROM receipts').get()?.created_at, initialTime);
    now += 7 * DAY;
    const migrated = new LocalStore(path, 'a', () => now); migrated.close();
    assert.equal(inspect.prepare('SELECT result FROM receipts').get()?.result, 'null');
    assert.equal(inspect.prepare('SELECT count(*) AS n FROM receipts').get()?.n, 1);
  } finally { inspect.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('one malformed local favorite does not prevent finding the valid one', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mealweave-malformed-food-')); const path = join(dir, 'test.sqlite');
  const store = new LocalStore(path, 'a'); const db = new DatabaseSync(path);
  try {
    const food = await store.saveMyFood(foodInput, 'valid-food-request');
    db.prepare('INSERT INTO my_foods VALUES(?,?,?)').run('a', '11111111-1111-4111-8111-111111111111', JSON.stringify({ ...food, id: '11111111-1111-4111-8111-111111111111', sourceUrl: 'https://[' }));
    assert.deepEqual(await store.listMyFoods('いつもの'), [food]);
  } finally { db.close(); store.close(); rmSync(dir, { recursive: true, force: true }); }
});
