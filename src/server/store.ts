import type { AppState, DayMark, Meal, MealInput, Nutrients } from '../domain/types';

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); this.name = 'HttpError'; }
}

export type ExportData = { meals: Meal[]; goals: Nutrients; days: Record<string, DayMark> };
export type MealDraft = { id: string; meal: MealInput; targetMealId?: string; revision?: number; createdAt: string; expiresAt: string };
export interface Store {
  getMeal(id: string): Promise<Meal | null>;
  createDraft(input: MealInput, targetMealId?: string, revision?: number): Promise<MealDraft>;
  getDraft(id: string): Promise<MealDraft | null>;
  getState(date: string): Promise<AppState>;
  createMeal(input: MealInput, requestId: string): Promise<Meal>;
  updateMeal(id: string, input: MealInput, revision: number, requestId: string): Promise<Meal>;
  deleteMeal(id: string, revision: number): Promise<void>;
  setGoals(goals: Nutrients): Promise<Nutrients>;
  setDay(date: string, status: DayMark | null): Promise<void>;
  exportData(): Promise<ExportData>;
}
