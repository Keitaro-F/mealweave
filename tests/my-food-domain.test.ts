import assert from 'node:assert/strict';
import test from 'node:test';
import { buildMealItems, EMPTY_NUTRIENTS, myFoodToMealItem, validateDateRange, validateMyFoodInput } from '../src/domain';
import type { MyFoodInput } from '../src/domain';

const food: MyFoodInput = {
  name: 'プロテイン・チョコ', aliases: ['いつものプロテイン'], portionGrams: 30, portionLabel: '1杯', notes: '',
  per100g: { energyKcal: 400, proteinG: 75, fatG: 5, carbsG: 10, fiberG: null, saltG: 0 },
  sourceUrl: 'https://example.com/nutrition',
};

test('my food servings preserve label data, unknowns, explicit zero and do not mutate their definition', () => {
  const item = myFoodToMealItem(food, 0.5);
  const [calculated] = buildMealItems([item]);
  assert.equal(item.grams, 15);
  assert.equal(item.quantityBasis, 'estimated');
  assert.equal(calculated.nutrients.energyKcal, 60);
  assert.equal(calculated.nutrients.proteinG, 11.25);
  assert.equal(calculated.nutrients.fiberG, null);
  assert.equal(calculated.nutrients.saltG, 0);
  assert.equal(calculated.source.url, food.sourceUrl);
  item.customFood!.per100g.proteinG = 1;
  assert.equal(food.per100g.proteinG, 75);
});

test('my food definitions bound every field and normalize duplicate aliases', () => {
  const parsed = validateMyFoodInput({ ...food, aliases: [' いつもの ', 'いつもの', 'ＰＲＯＴＥＩＮ', 'protein', ''] });
  assert.deepEqual(parsed.aliases, ['いつもの', 'ＰＲＯＴＥＩＮ']);
  for (const patch of [
    { name: '' }, { name: 'a'.repeat(101) }, { aliases: 'protein' }, { aliases: Array(11).fill('a') },
    { aliases: ['a'.repeat(51)] }, { portionGrams: 0 }, { portionGrams: NaN }, { portionGrams: '30' },
    { portionLabel: '' }, { portionLabel: 'a'.repeat(31) }, { notes: 'a'.repeat(1001) },
    { sourceUrl: 'javascript:alert(1)' }, { sourceUrl: 'https://name:secret@example.com' },
    { per100g: { ...EMPTY_NUTRIENTS, proteinG: 101 } }, { per100g: { proteinG: 75 } },
  ]) assert.throws(() => validateMyFoodInput({ ...food, ...patch }));
  for (const multiplier of [0, -1, NaN, Infinity, 200]) assert.throws(() => myFoodToMealItem(food, multiplier));
  assert.deepEqual(validateMyFoodInput({ ...food, per100g: EMPTY_NUTRIENTS }).per100g, EMPTY_NUTRIENTS);
});

test('date ranges are inclusive, bounded and preserve valid leap days', () => {
  assert.deepEqual(validateDateRange('2024-01-01', '2024-12-31'), { start: '2024-01-01', end: '2024-12-31' });
  assert.doesNotThrow(() => validateDateRange('2026-10-26', '2026-10-26'));
  for (const [start, end] of [
    ['2024-01-01', '2025-01-01'], ['2026-10-26', '2026-10-25'], ['2026-02-29', '2026-03-01'],
    ['', '2026-10-26'], ['2026-10-26', ''], ['2026-01-01T00:00:00Z', '2026-01-02'],
  ]) assert.throws(() => validateDateRange(start, end));
});
