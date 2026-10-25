import { createHash, randomUUID } from 'node:crypto';
import { buildMealItems, validateDate, validateGoals, validateMealInput } from '../domain';
import type { Meal, MealInput, Nutrients } from '../domain/types';
import { HttpError } from './store';

export function validDate(value: unknown): string {
  try { return validateDate(value); } catch { throw new HttpError(400, '日付が正しくありません。'); }
}
export function validRequestId(value: unknown): string {
  if (typeof value !== 'string' || value.length < 8 || value.length > 128 || !/^[A-Za-z0-9_:-]+$/.test(value)) throw new HttpError(400, 'requestId が正しくありません。');
  return value;
}
export function validRevision(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) throw new HttpError(400, 'revision が正しくありません。');
  return value;
}
export function mealInput(value: unknown): MealInput {
  try { return validateMealInput(value); } catch { throw new HttpError(400, '食事の入力内容を確認してください。'); }
}
export function goalsInput(value: unknown): Nutrients {
  try { return validateGoals(value); } catch { throw new HttpError(400, '目標値の入力内容を確認してください。'); }
}
export function snapshot(input: MealInput, requestId: string, previous?: Meal): Meal {
  const now = new Date().toISOString();
  const items = input.items.map(item => previous?.items.find(old =>
    old.foodId === item.foodId && old.grams === item.grams && old.quantityBasis === item.quantityBasis &&
    payloadHash(old.customFood ?? null) === payloadHash(item.customFood ?? null)
  ) ?? buildMealItems([item])[0]);
  return { ...input, items, id: previous?.id ?? randomUUID(), createdAt: previous?.createdAt ?? now, updatedAt: now, revision: (previous?.revision ?? 0) + 1, requestId };
}
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, canonical(v)]));
  return value;
}
export function payloadHash(value: unknown): string { return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex'); }
