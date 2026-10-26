import type { MealItemInput, MyFoodInput } from './types';
import { validateItemInputs } from './validation';

function text(value: unknown, max: number, label: string, fallback?: string): string {
  if (value === undefined && fallback !== undefined) return fallback;
  if (typeof value !== 'string' || value.length > max) throw new Error(`${label}は${max}文字以内で入力してください。`);
  return value.trim();
}

/** My foods belong to their owner; a meal keeps a separate nutrition snapshot. */
export function validateMyFoodInput(value: unknown): MyFoodInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('マイ食品の入力形式が正しくありません。');
  const input = value as Record<string, unknown>;
  const item = validateItemInputs([{
    foodId: 'custom', grams: input.portionGrams, quantityBasis: 'estimated',
    customFood: { name: input.name, per100g: input.per100g, ...(input.sourceUrl !== undefined ? { sourceUrl: input.sourceUrl } : {}) },
  }])[0];
  const aliases = input.aliases ?? [];
  if (!Array.isArray(aliases) || aliases.length > 10) throw new Error('呼び名は10件以内で入力してください。');
  const cleanAliases = aliases.map(alias => text(alias, 50, '呼び名')).filter(Boolean);
  const seen = new Set<string>();
  const uniqueAliases = cleanAliases.filter(alias => {
    const key = alias.normalize('NFKC').toLocaleLowerCase('ja');
    if (seen.has(key)) return false;
    seen.add(key); return true;
  });
  const portionLabel = text(input.portionLabel, 30, '分量の呼び名', '1食');
  if (!portionLabel) throw new Error('分量の呼び名（1杯、1パックなど）を入力してください。');
  return {
    ...item.customFood!, aliases: uniqueAliases, portionGrams: item.grams, portionLabel,
    notes: text(input.notes, 1000, 'メモ', ''),
  };
}

/** The default serving is a declared amount, not evidence of weighing this meal. */
export function myFoodToMealItem(food: MyFoodInput, multiplier = 1): MealItemInput {
  const saved = validateMyFoodInput(food);
  if (!Number.isFinite(multiplier) || multiplier <= 0) throw new Error('分量の倍率は0より大きい数値を指定してください。');
  return validateItemInputs([{
    foodId: 'custom', grams: saved.portionGrams * multiplier, quantityBasis: 'estimated',
    customFood: { name: saved.name, per100g: { ...saved.per100g }, ...(saved.sourceUrl ? { sourceUrl: saved.sourceUrl } : {}) },
  }])[0];
}
