import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildMealItems, EMPTY_NUTRIENTS, FOODS, FOOD_MICRONUTRIENTS_PER100G,
  FOOD_SOURCE_QUALIFIERS, isValidDate, NUTRIENT_META, summarizeMeals, todayJst,
  validateGoals, validateMealInput,
} from '../src/domain';
import type { MealInput, MealItem } from '../src/domain';

const mealInput = (patch: Partial<MealInput> = {}): MealInput => ({
  date: '2026-10-25', slot: 'lunch', title: '昼食', notes: '',
  items: [{ foodId: 'mext-01088', grams: 150, quantityBasis: 'weighed' }], ...patch,
});

test('150g cooked rice scales the published values without 4/9/4 energy substitution', () => {
  const [item] = buildMealItems(mealInput().items);
  assert.deepEqual(item.nutrients, { energyKcal: 234, proteinG: 3.75, fatG: 0.45, carbsG: 55.65, fiberG: 2.25, saltG: 0 });
  assert.equal(item.quantityBasis, 'weighed');
  assert.equal(item.source.version, '日本食品標準成分表（八訂）増補2023年');
  assert.match(item.source.url, /1_01088_7/);
});

test('fractional edible grams calculate consistently and estimated quantity is retained', () => {
  const [item] = buildMealItems([{ foodId: 'mext-13003', grams: 12.5, quantityBasis: 'estimated' }]);
  assert.equal(item.nutrients.energyKcal, 7.625);
  assert.equal(item.nutrients.proteinG, 0.4125);
  assert.equal(item.nutrients.saltG, 0.0125);
  assert.equal(item.quantityBasis, 'estimated');
});

test('custom food label values scale, preserve unknowns and show declared source provenance', () => {
  const [custom] = buildMealItems([{
    foodId: 'custom', grams: 40, quantityBasis: 'weighed',
    customFood: { name: ' プロテインバー ', per100g: { energyKcal: 400, proteinG: 25, fatG: 12, carbsG: 48, fiberG: null, saltG: 0.5 } },
  }]);
  assert.equal(custom.foodName, 'プロテインバー');
  assert.deepEqual(custom.nutrients, { energyKcal: 160, proteinG: 10, fatG: 4.8, carbsG: 19.2, fiberG: null, saltG: 0.2 });
  assert.equal(custom.source.name, 'ユーザー入力（食品表示など）');
  assert.equal(custom.source.url, '');
  const summary = summarizeMeals([{ items: [custom] }]);
  assert.equal(summary.totals.fiberG, null);
  assert.equal(summary.knownCounts.fiberG, 0);
  assert.equal(summary.knownCounts.energyKcal, 1);
});

test('custom foods require complete bounded nutrient shape and safe optional source URLs', () => {
  const custom = { foodId: 'custom', grams: 100, quantityBasis: 'estimated', customFood: { name: '食品表示', per100g: { ...EMPTY_NUTRIENTS } } };
  for (const sourceUrl of ['javascript:alert(1)', 'data:text/html,test', 'file:///etc/passwd', 'https://user:secret@example.com', 'https://example.com/a\nb', 'https:example.com', 'https://example.com\\path', '', 'not a URL']) {
    assert.throws(() => validateMealInput({ ...mealInput(), items: [{ ...custom, customFood: { ...custom.customFood, sourceUrl } }] }), /出典URL/);
  }
  for (const per100g of [{}, { ...EMPTY_NUTRIENTS, proteinG: -1 }, { ...EMPTY_NUTRIENTS, proteinG: 101 }, { ...EMPTY_NUTRIENTS, energyKcal: 1001 }, { ...EMPTY_NUTRIENTS, saltG: Infinity }, { ...EMPTY_NUTRIENTS, fatG: '12' }]) {
    assert.throws(() => validateMealInput({ ...mealInput(), items: [{ ...custom, customFood: { ...custom.customFood, per100g } }] }), /100gあたり/);
  }
  assert.throws(() => validateMealInput({ ...mealInput(), items: [{ ...custom, customFood: { ...custom.customFood, name: '  ' } }] }), /食品名/);
  assert.throws(() => validateMealInput({ ...mealInput(), items: [{ ...custom, customFood: undefined }] }), /食品表示/);
  assert.throws(() => validateMealInput({ ...mealInput(), items: [{ ...custom, foodId: 'mext-01088' }] }), /カタログ食品/);
  const parsed = validateMealInput({ ...mealInput(), items: [{ ...custom, customFood: { ...custom.customFood, sourceUrl: 'https://example.com/nutrition' } }] });
  assert.equal(buildMealItems(parsed.items)[0].source.url, 'https://example.com/nutrition');
});

test('meal snapshots preserve scaled micronutrients, source qualifiers and unknown trace values', () => {
  const [milk, tomato, carrot] = buildMealItems([
    { foodId: 'mext-13003', grams: 200, quantityBasis: 'weighed' },
    { foodId: 'mext-06182', grams: 50, quantityBasis: 'estimated' },
    { foodId: 'mext-06212', grams: 50, quantityBasis: 'weighed' },
  ]);
  assert.deepEqual(milk.extraNutrients?.calciumMg, { value: 220, unit: 'mg', sourcePer100gValue: '110' });
  assert.deepEqual(milk.extraNutrients?.seleniumUg, { value: 6, unit: 'µg', sourcePer100gValue: '3' });
  assert.deepEqual(tomato.extraNutrients?.iodineUg, { value: null, unit: 'µg', sourcePer100gValue: 'Tr' });
  assert.deepEqual(carrot.extraNutrients?.seleniumUg, { value: null, unit: 'µg', sourcePer100gValue: '-' });
  assert.equal(tomato.extraNutrients?.potassiumMg?.value, 105);
  assert.equal(FOOD_MICRONUTRIENTS_PER100G['mext-13003'].calciumMg, 110);
});

test('unknown, explicit zero and partial totals remain distinct with nutrient coverage', () => {
  const [rice] = buildMealItems(mealInput().items);
  const missing: MealItem = { ...rice, nutrients: { ...EMPTY_NUTRIENTS, proteinG: 2 } };
  const summary = summarizeMeals([{ items: [rice, missing] }]);
  assert.equal(summary.itemCount, 2);
  assert.equal(summary.totals.energyKcal, 234);
  assert.equal(summary.knownCounts.energyKcal, 1);
  assert.equal(summary.totals.proteinG, 5.75);
  assert.equal(summary.knownCounts.proteinG, 2);
  assert.equal(summary.totals.saltG, 0);
  assert.equal(summary.knownCounts.saltG, 1);
  const unknownOnly = summarizeMeals([{ items: [missing] }]);
  assert.equal(unknownOnly.totals.energyKcal, null);
  assert.equal(unknownOnly.knownCounts.energyKcal, 0);
  assert.deepEqual(summarizeMeals([]).totals, EMPTY_NUTRIENTS);
});

test('raw and roasted chicken are different source records, never automatic weight conversions', () => {
  const [raw, cooked] = buildMealItems([
    { foodId: 'mext-11220', grams: 100, quantityBasis: 'weighed' },
    { foodId: 'mext-11288', grams: 100, quantityBasis: 'weighed' },
  ]);
  assert.equal(raw.nutrients.energyKcal, 105);
  assert.equal(cooked.nutrients.energyKcal, 177);
  assert.equal(raw.nutrients.proteinG, 23.3);
  assert.equal(cooked.nutrients.proteinG, 38.8);
  assert.notEqual(raw.source.url, cooked.source.url);
  assert.match(raw.foodName, /生/);
  assert.match(cooked.foodName, /焼き/);
});

test('calendar validation rejects rollover, non-padded dates, timestamps and invalid centuries', () => {
  for (const date of ['2026-02-29', '2026-04-31', '2026-00-01', '2026-13-01', '2026-01-00', '2026-1-01', '26-01-01', '2026-10-25T00:00:00Z', '1900-02-29', '2100-02-29', '1899-12-31', '2200-01-01']) {
    assert.equal(isValidDate(date), false, date);
    assert.throws(() => validateMealInput(mealInput({ date })), /日付/);
  }
  for (const date of ['2000-02-29', '2024-02-29', '2026-10-25', '2199-12-31']) assert.equal(isValidDate(date), true, date);
});

test('Japan dates roll over at 15:00 UTC regardless of machine timezone', () => {
  assert.equal(todayJst(new Date('2026-10-24T14:59:59.999Z')), '2026-10-24');
  assert.equal(todayJst(new Date('2026-10-24T15:00:00.000Z')), '2026-10-25');
  assert.equal(todayJst(new Date('2026-12-31T15:00:00.000Z')), '2027-01-01');
});

test('quantity validation rejects negative, zero, non-finite, strings and oversized inputs', () => {
  for (const grams of [-1, 0, NaN, Infinity, -Infinity, 5000.01, '100', null, undefined]) {
    assert.throws(() => validateMealInput({ ...mealInput(), items: [{ foodId: 'mext-01088', grams, quantityBasis: 'weighed' }] }), /重量/);
  }
  assert.throws(() => buildMealItems([{ foodId: 'mext-01088', grams: -1, quantityBasis: 'weighed' }]), /重量/);
  assert.equal(validateMealInput(mealInput({ items: [{ foodId: 'mext-01088', grams: 5000, quantityBasis: 'estimated' }] })).items[0].grams, 5000);
});

test('unknown foods, invalid slots, quantity basis and unbounded batches cannot be saved', () => {
  assert.throws(() => validateMealInput(mealInput({ items: [{ foodId: 'invented-ai-food', grams: 100, quantityBasis: 'estimated' }] })), /存在しない/);
  assert.throws(() => buildMealItems([{ foodId: '__proto__', grams: 100, quantityBasis: 'weighed' }]), /存在しない/);
  assert.throws(() => validateMealInput({ ...mealInput(), slot: 'midnight' }), /食事区分/);
  assert.throws(() => validateMealInput({ ...mealInput(), items: [{ foodId: 'mext-01088', grams: 100, quantityBasis: 'ai' }] }), /重量の根拠/);
  assert.throws(() => validateMealInput(mealInput({ items: [] })), /食品は/);
  assert.throws(() => validateMealInput(mealInput({ items: Array.from({ length: 51 }, () => mealInput().items[0]) })), /食品は/);
});

test('external nutrient claims are ignored and mutable input is copied', () => {
  const input = { ...mealInput(), items: [{ ...mealInput().items[0], nutrients: { energyKcal: 1 } }] };
  const parsed = validateMealInput(input);
  const [calculated] = buildMealItems(parsed.items);
  assert.equal(calculated.nutrients.energyKcal, 234);
  input.items[0].grams = 1;
  assert.equal(parsed.items[0].grams, 150);
  assert.equal('nutrients' in parsed.items[0], false);
});

test('goals preserve unset and zero and reject omitted, string, negative and non-finite values', () => {
  assert.deepEqual(validateGoals(EMPTY_NUTRIENTS), EMPTY_NUTRIENTS);
  assert.equal(validateGoals({ ...EMPTY_NUTRIENTS, saltG: 0 }).saltG, 0);
  for (const energyKcal of [-1, Infinity, NaN, '2000', undefined, 100001]) {
    assert.throws(() => validateGoals({ ...EMPTY_NUTRIENTS, energyKcal }), /目標値/);
  }
  assert.throws(() => validateGoals({}), /目標値/);
  assert.equal(NUTRIENT_META.find((meta) => meta.key === 'saltG')?.goalType, 'limit');
});

test('catalog is bounded, sourced, uniquely identified and retains unavailable micronutrients', () => {
  assert.ok(FOODS.length >= 12 && FOODS.length <= 20);
  assert.equal(new Set(FOODS.map((food) => food.id)).size, FOODS.length);
  for (const food of FOODS) {
    assert.equal(new URL(food.source.url).hostname, 'fooddb.mext.go.jp');
    for (const value of Object.values(food.per100g)) assert.ok(value === null || Number.isFinite(value) && value >= 0);
  }
  assert.equal(FOOD_MICRONUTRIENTS_PER100G['mext-06212'].seleniumUg, null);
  assert.equal(FOOD_MICRONUTRIENTS_PER100G['mext-06182'].iodineUg, null);
  assert.equal(FOOD_SOURCE_QUALIFIERS['mext-06182'].iodineUg, 'Tr');
});
