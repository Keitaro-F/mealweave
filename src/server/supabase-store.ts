import type { SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { EMPTY_NUTRIENTS } from '../domain';
import type { AppState, DayMark, Meal, MealInput, Nutrients } from '../domain/types';
import { HttpError, type ExportData, type MealDraft, type Store } from './store';
import { goalsInput, mealInput, payloadHash, snapshot, validDate, validRequestId, validRevision } from './validation';

export class SupabaseStore implements Store {
  constructor(private client: SupabaseClient, private userId: string) {}
  async getMeal(id: string): Promise<Meal | null> {
    const { data, error } = await this.client.from('nutrilog_meals').select('data').eq('user_id', this.userId).eq('id', id).maybeSingle();
    if (error) this.fail(error);
    return data ? data.data as Meal : null;
  }
  async createDraft(input: MealInput, targetMealId?: string, revision?: number): Promise<MealDraft> {
    input = mealInput(input);
    if (targetMealId) validRevision(revision);
    else if (revision !== undefined) throw new HttpError(400, '更新対象が必要です。');
    const now = Date.now();
    const draft: MealDraft = { id: randomUUID(), meal: input, ...(targetMealId ? { targetMealId, revision } : {}), createdAt: new Date(now).toISOString(), expiresAt: new Date(now + 86_400_000).toISOString() };
    return await this.mutate('draft', { draft }) as MealDraft;
  }
  async getDraft(id: string): Promise<MealDraft | null> {
    const { data, error } = await this.client.from('nutrilog_drafts').select('data').eq('user_id', this.userId).eq('id', id).maybeSingle();
    if (error) this.fail(error);
    const draft = data?.data as MealDraft | undefined;
    return draft && Date.parse(draft.expiresAt) > Date.now() ? draft : null;
  }
  private fail(error: { message: string; code?: string }): never {
    const status = error.message.startsWith('CONFLICT:') ? 409 : error.message.startsWith('NOT_FOUND:') ? 404 : error.code === '42501' ? 403 : 500;
    throw new HttpError(status, status === 409 ? '更新が競合しました。最新データを読み直してください。' : status === 404 ? '食事が見つかりません。' : 'データを保存・取得できませんでした。');
  }
  private async mutate(operation: string, payload: unknown, requestId: string | null = null, hash: string | null = null): Promise<unknown> {
    const { data, error } = await this.client.rpc('nutrilog_mutate', { operation, payload, request_key: requestId, payload_hash: hash });
    if (error) this.fail(error); return data;
  }
  async exportData(): Promise<ExportData> {
    const { data, error } = await this.client.rpc('nutrilog_export');
    if (error) this.fail(error);
    return { meals: data.meals ?? [], goals: data.goals ?? { ...EMPTY_NUTRIENTS }, days: data.days ?? {} };
  }
  async getState(date: string): Promise<AppState> {
    validDate(date); const data = await this.exportData();
    return { ...data, meals: data.meals.filter(meal => meal.date === date), storage: 'supabase' };
  }
  async createMeal(input: MealInput, requestId: string): Promise<Meal> {
    input = mealInput(input); validRequestId(requestId);
    const hash = payloadHash({ operation: 'create', input });
    return await this.mutate('create', { meal: snapshot(input, requestId) }, requestId, hash) as Meal;
  }
  async updateMeal(id: string, input: MealInput, revision: number, requestId: string): Promise<Meal> {
    input = mealInput(input); validRevision(revision); validRequestId(requestId);
    const hash = payloadHash({ operation: 'update', id, input, revision });
    // Receipts remain readable after a meal has been deleted, so retried writes
    // return their original result without depending on its current revision.
    const receipt = await this.client.from('nutrilog_receipts').select('payload_hash,result').eq('user_id', this.userId).eq('request_id', requestId).maybeSingle();
    if (receipt.error) this.fail(receipt.error);
    if (receipt.data) {
      if (receipt.data.payload_hash !== hash) throw new HttpError(409, '同じ requestId が異なる内容に使われています。');
      return receipt.data.result as Meal;
    }
    const { data, error } = await this.client.from('nutrilog_meals').select('data').eq('user_id', this.userId).eq('id', id).maybeSingle();
    if (error) this.fail(error);
    if (!data) throw new HttpError(404, '食事が見つかりません。');
    const meal = snapshot(input, requestId, data.data as Meal);
    meal.revision = revision + 1;
    return await this.mutate('update', { id, revision, meal }, requestId, hash) as Meal;
  }
  async deleteMeal(id: string, revision: number): Promise<void> { validRevision(revision); await this.mutate('delete', { id, revision }); }
  async setGoals(goals: Nutrients): Promise<Nutrients> { goals = goalsInput(goals); await this.mutate('goals', { goals }); return goals; }
  async setDay(date: string, status: DayMark | null): Promise<void> {
    validDate(date);
    if (status !== null && status !== 'complete' && status !== 'skipped') throw new HttpError(400, '日付の状態が正しくありません。');
    await this.mutate('day', { date, status });
  }
}
