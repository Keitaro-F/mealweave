import { FOODS, FOOD_MICRONUTRIENTS_PER100G, FOOD_SOURCE_QUALIFIERS } from './catalog';
import { CUSTOM_FOOD_SOURCE_NAME, validateItemInputs } from './validation';
import type { ExtraNutrientKey, Meal, MealItem, MealItemInput, NutrientKey, Nutrients, Summary } from './types';

export const NUTRIENT_META: { key: NutrientKey; label: string; unit: string; color: string; goalType: 'target' | 'limit' }[] = [
  { key: 'energyKcal', label: 'エネルギー', unit: 'kcal', color: '#d87942', goalType: 'target' },
  { key: 'proteinG', label: 'たんぱく質', unit: 'g', color: '#bd5b64', goalType: 'target' },
  { key: 'fatG', label: '脂質', unit: 'g', color: '#c2994c', goalType: 'target' },
  { key: 'carbsG', label: '炭水化物', unit: 'g', color: '#8d8cbd', goalType: 'target' },
  { key: 'fiberG', label: '食物繊維', unit: 'g', color: '#799357', goalType: 'target' },
  { key: 'saltG', label: '食塩相当量', unit: 'g', color: '#749aaa', goalType: 'limit' },
];

export const EMPTY_NUTRIENTS: Nutrients = Object.freeze({ energyKcal: null, proteinG: null, fatG: null, carbsG: null, fiberG: null, saltG: null });
const FOOD_BY_ID = new Map(FOODS.map((food) => [food.id, food]));
const round = (value: number) => Math.round(value * 1_000_000) / 1_000_000;

/** Store source values scaled by edible grams; presentation controls visible precision. */
export function buildMealItems(inputs: MealItemInput[]): MealItem[] {
  return validateItemInputs(inputs).map((input) => {
    const food = input.foodId === 'custom' ? {
      id: 'custom',
      name: input.customFood!.name,
      per100g: input.customFood!.per100g,
      source: { name: CUSTOM_FOOD_SOURCE_NAME, url: input.customFood!.sourceUrl ?? '' },
    } : FOOD_BY_ID.get(input.foodId)!;
    const nutrients = { ...EMPTY_NUTRIENTS };
    for (const { key } of NUTRIENT_META) {
      const value = food.per100g[key];
      nutrients[key] = value === null ? null : round(value * input.grams / 100);
    }
    const extraNutrients: NonNullable<MealItem['extraNutrients']> = {};
    const extraValues = FOOD_MICRONUTRIENTS_PER100G[food.id];
    if (extraValues) {
      for (const key of Object.keys(extraValues) as ExtraNutrientKey[]) {
        const value = extraValues[key];
        extraNutrients[key] = {
          value: value === null ? null : round(value * input.grams / 100),
          unit: key.endsWith('Ug') ? 'µg' : 'mg',
          sourcePer100gValue: FOOD_SOURCE_QUALIFIERS[food.id]?.[key] ?? (value === null ? '-' : String(value)),
        };
      }
    }
    return { ...input, foodName: food.name, nutrients, source: { ...food.source }, extraNutrients };
  });
}

/** A partial total sums known values. knownCounts reveals incomplete coverage. */
export function summarizeMeals(meals: Pick<Meal, 'items'>[]): Summary {
  const totals = { ...EMPTY_NUTRIENTS };
  const knownCounts = Object.fromEntries(NUTRIENT_META.map(({ key }) => [key, 0])) as Record<NutrientKey, number>;
  let itemCount = 0;
  for (const meal of meals) {
    for (const item of meal.items) {
      itemCount += 1;
      for (const { key } of NUTRIENT_META) {
        const value = item.nutrients[key];
        if (value !== null && Number.isFinite(value)) {
          totals[key] = round((totals[key] ?? 0) + value);
          knownCounts[key] += 1;
        }
      }
    }
  }
  return { totals, knownCounts, itemCount };
}

export function todayJst(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)!.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}
