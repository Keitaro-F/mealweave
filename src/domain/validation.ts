import { FOODS } from './catalog';
import type { CustomFood, MealInput, MealItemInput, MealSlot, NutrientKey, Nutrients } from './types';

const NUTRIENT_KEYS: NutrientKey[] = ['energyKcal', 'proteinG', 'fatG', 'carbsG', 'fiberG', 'saltG'];
const FOOD_IDS = new Set(FOODS.map((food) => food.id));
const SLOTS: MealSlot[] = ['breakfast', 'lunch', 'dinner', 'snack'];
export const MAX_ITEMS_PER_MEAL = 50;
export const MAX_GRAMS_PER_ITEM = 5000;
export const MAX_NUTRIENT_PER100G: Record<NutrientKey, number> = {
  energyKcal: 1000, proteinG: 100, fatG: 100, carbsG: 100, fiberG: 100, saltG: 100,
};
export const CUSTOM_FOOD_SOURCE_NAME = 'ユーザー入力（食品表示など）';

function record(value: unknown, message: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(message);
  return value as Record<string, unknown>;
}

/** A calendar date in Japan, without UTC conversion or JavaScript date rollover. */
export function isValidDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (year < 1900 || year > 2199 || month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const lengths = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= lengths[month - 1];
}

export function validateDate(value: unknown): string {
  if (!isValidDate(value)) throw new Error('日付は1900〜2199年の有効な日付（YYYY-MM-DD）を指定してください。');
  return value;
}

/** Inclusive range, limited to one year so normal views cannot fetch all history. */
export function validateDateRange(startValue: unknown, endValue: unknown): { start: string; end: string } {
  const start = validateDate(startValue);
  const end = validateDate(endValue);
  const days = (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000 + 1;
  if (days < 1 || days > 366) throw new Error('取得期間は開始日から終了日までの1〜366日で指定してください。');
  return { start, end };
}

function boundedText(value: unknown, max: number, label: string, fallback?: string): string {
  if (value === undefined && fallback !== undefined) return fallback;
  if (typeof value !== 'string' || value.length > max) throw new Error(`${label}は${max}文字以内で入力してください。`);
  return value.trim();
}

function validateCustomFood(value: unknown): CustomFood {
  const input = record(value, '食品表示の入力形式が正しくありません。');
  const name = boundedText(input.name, 100, '食品名');
  if (!name) throw new Error('食品名を入力してください。');
  const amounts = record(input.per100g, '100gあたりの栄養値を指定してください。');
  const per100g = {} as Nutrients;
  for (const key of NUTRIENT_KEYS) {
    const amount = amounts[key];
    const max = MAX_NUTRIENT_PER100G[key];
    if (amount !== null && (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0 || amount > max)) {
      throw new Error(`100gあたりの ${key} は不明（null）または0〜${max}の数値で指定してください。`);
    }
    per100g[key] = amount as number | null;
  }
  const custom: CustomFood = { name, per100g };
  if (input.sourceUrl !== undefined) {
    const sourceUrl = boundedText(input.sourceUrl, 2000, '出典URL');
    let url: URL;
    try { url = new URL(sourceUrl); } catch { throw new Error('出典URLはhttpまたはhttpsの有効なURLを入力してください。'); }
    if (!/^https?:\/\//i.test(sourceUrl) || !['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password || /[\\\u0000-\u0020\u007f]/.test(sourceUrl)) {
      throw new Error('出典URLは認証情報を含まないhttpまたはhttpsの有効なURLを入力してください。');
    }
    custom.sourceUrl = url.href;
  }
  return custom;
}

export function validateItemInputs(value: unknown): MealItemInput[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_ITEMS_PER_MEAL) {
    throw new Error(`食品は1〜${MAX_ITEMS_PER_MEAL}件で指定してください。`);
  }
  return value.map((input) => {
    const item = record(input, '食品の形式が正しくありません。');
    if (typeof item.foodId !== 'string' || (item.foodId !== 'custom' && !FOOD_IDS.has(item.foodId))) throw new Error('食品カタログに存在しない食品です。');
    if (item.foodId !== 'custom' && item.customFood !== undefined) throw new Error('カタログ食品にユーザー入力の栄養値は指定できません。');
    if (typeof item.grams !== 'number' || !Number.isFinite(item.grams) || item.grams <= 0 || item.grams > MAX_GRAMS_PER_ITEM) {
      throw new Error(`食品の可食部の重量は0gより大きく${MAX_GRAMS_PER_ITEM}g以下で入力してください。`);
    }
    if (item.quantityBasis !== 'weighed' && item.quantityBasis !== 'estimated') {
      throw new Error('重量の根拠は実測または推定を指定してください。');
    }
    const result: MealItemInput = { foodId: item.foodId, grams: item.grams, quantityBasis: item.quantityBasis };
    if (item.foodId === 'custom') result.customFood = validateCustomFood(item.customFood);
    return result;
  });
}

export function validateMealInput(value: unknown): MealInput {
  const input = record(value, '食事データの形式が正しくありません。');
  if (!SLOTS.includes(input.slot as MealSlot)) throw new Error('食事区分が正しくありません。');
  const meal: MealInput = {
    date: validateDate(input.date),
    slot: input.slot as MealSlot,
    title: boundedText(input.title, 100, '食事名', ''),
    items: validateItemInputs(input.items),
    notes: boundedText(input.notes, 2000, 'メモ', ''),
  };
  if (input.sourceText !== undefined) meal.sourceText = boundedText(input.sourceText, 10000, '元の入力');
  return meal;
}

/** Bounds protect storage and charts; they are not dietary recommendations. */
export function validateGoals(value: unknown): Nutrients {
  const input = record(value, '目標値の形式が正しくありません。');
  const goals = {} as Nutrients;
  for (const key of NUTRIENT_KEYS) {
    const amount = input[key];
    const max = key === 'energyKcal' ? 100000 : 10000;
    if (amount !== null && (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0 || amount > max)) {
      throw new Error(`目標値 ${key} は未設定（null）または0〜${max}の数値で指定してください。`);
    }
    goals[key] = amount as number | null;
  }
  return goals;
}
