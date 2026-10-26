import type { AppState, DayMark, Meal, MealInput, MyFood, MyFoodInput, Nutrients } from '../domain/types';
import { validateMyFoodInput } from '../domain';

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); this.name = 'HttpError'; }
}

export const EXPIRED_RECEIPT_MESSAGE = 'この操作は処理済みですが、結果の保存期間（7日）が終了しました。履歴を確認してください。同じ操作を再登録しないでください。';
/** Skip a malformed stored favorite without failing every other search result. */
export function storedMyFood(value: unknown): MyFood | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(row.id)
    || typeof row.revision !== 'number' || !Number.isSafeInteger(row.revision) || row.revision < 1
    || typeof row.createdAt !== 'string' || !Number.isFinite(Date.parse(row.createdAt))
    || typeof row.updatedAt !== 'string' || !Number.isFinite(Date.parse(row.updatedAt))) return null;
  try { return { ...validateMyFoodInput(row), id: row.id, revision: row.revision, createdAt: row.createdAt, updatedAt: row.updatedAt }; }
  catch { return null; }
}
export type ExportData = { meals: Meal[]; goals: Nutrients; days: Record<string, DayMark>; myFoods: MyFood[] };
export type MealDraft = { id: string; meal: MealInput; targetMealId?: string; revision?: number; createdAt: string; expiresAt: string };
export interface Store {
  getMeal(id: string): Promise<Meal | null>;
  createDraft(input: MealInput, targetMealId?: string, revision?: number): Promise<MealDraft>;
  getDraft(id: string): Promise<MealDraft | null>;
  getState(date: string): Promise<AppState>;
  getRange(start: string, end: string): Promise<AppState>;
  listMyFoods(query?: string): Promise<MyFood[]>;
  saveMyFood(input: MyFoodInput, requestId: string, id?: string, revision?: number): Promise<MyFood>;
  deleteMyFood(id: string, revision: number): Promise<void>;
  createMeal(input: MealInput, requestId: string): Promise<Meal>;
  updateMeal(id: string, input: MealInput, revision: number, requestId: string): Promise<Meal>;
  deleteMeal(id: string, revision: number): Promise<void>;
  setGoals(goals: Nutrients): Promise<Nutrients>;
  setDay(date: string, status: DayMark | null): Promise<void>;
  exportData(): Promise<ExportData>;
}
