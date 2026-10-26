import type { SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { EMPTY_NUTRIENTS, validateDateRange, validateMyFoodInput } from '../domain';
import type { AppState, DayMark, Meal, MealInput, MyFood, MyFoodInput, Nutrients } from '../domain/types';
import { EXPIRED_RECEIPT_MESSAGE, HttpError, storedMyFood, type ExportData, type MealDraft, type Store } from './store';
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
    if (error.message.startsWith('RESULT_EXPIRED:')) throw new HttpError(409, EXPIRED_RECEIPT_MESSAGE);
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
    return { meals: data.meals ?? [], goals: data.goals ?? { ...EMPTY_NUTRIENTS }, days: data.days ?? {}, myFoods: data.myFoods ?? [] };
  }
  async getState(date: string): Promise<AppState> {
    return this.getRange(date, date);
  }
  async getRange(start: string, end: string): Promise<AppState> {
    try { validateDateRange(start, end); } catch (error) { throw new HttpError(400, error instanceof Error ? error.message : '日付範囲が正しくありません。'); }
    const { data, error } = await this.client.rpc('nutrilog_get_range', { start_date: start, end_date: end });
    if (error) this.fail(error);
    return { meals: data.meals ?? [], goals: data.goals ?? { ...EMPTY_NUTRIENTS }, days: data.days ?? {}, storage: 'supabase' };
  }
  private async getReceipt<T extends Meal | MyFood>(requestId: string, hash: string): Promise<T | undefined> {
    const { data, error } = await this.client.from('nutrilog_receipts').select('payload_hash,result,created_at').eq('user_id', this.userId).eq('request_id', requestId).maybeSingle();
    if (error) this.fail(error);
    if (!data) return undefined;
    if (data.payload_hash !== hash) throw new HttpError(409, '同じ requestId が異なる内容に使われています。');
    if (!data.result || Date.parse(data.created_at) <= Date.now() - 7 * 86_400_000) throw new HttpError(409, EXPIRED_RECEIPT_MESSAGE);
    return data.result as T;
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
    const receipt = await this.getReceipt<Meal>(requestId, hash);
    if (receipt) return receipt;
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
  async listMyFoods(query = ''): Promise<MyFood[]> {
    const q = query.trim().toLocaleLowerCase('ja');
    if (q.length > 100) throw new HttpError(400, '検索語は100文字以内で入力してください。');
    const foods: MyFood[] = [];
    let offset = 0; let total: number | null = null;
    const pageSize = 1000;
    while (true) {
      const { data, error, count } = await this.client.from('nutrilog_my_foods')
        .select('data', { count: offset === 0 ? 'exact' : undefined })
        .eq('user_id', this.userId).order('name').order('id').range(offset, offset + pageSize - 1);
      if (error) this.fail(error);
      if (offset === 0) total = count;
      const rows = data ?? [];
      for (const row of rows) {
        const food = storedMyFood(row.data);
        if (food && (!q || [food.name, ...food.aliases].some(name => name.toLocaleLowerCase('ja').includes(q)))) foods.push(food);
      }
      offset += rows.length;
      if (rows.length === 0 || (total !== null ? offset >= total : rows.length < pageSize)) break;
    }
    return foods;
  }
  async saveMyFood(input: MyFoodInput, requestId: string, id?: string, revision?: number): Promise<MyFood> {
    try { input = validateMyFoodInput(input); } catch (error) { throw new HttpError(400, error instanceof Error ? error.message : 'マイ食品の入力を確認してください。'); }
    validRequestId(requestId);
    if (id) validRevision(revision); else if (revision !== undefined) throw new HttpError(400, '更新対象が必要です。');
    const hash = payloadHash({ operation: 'myfood_save', input, ...(id ? { id, revision } : {}) });
    const receipt = await this.getReceipt<MyFood>(requestId, hash); if (receipt) return receipt;
    let previous: MyFood | undefined;
    if (id) {
      const { data, error } = await this.client.from('nutrilog_my_foods').select('data').eq('user_id', this.userId).eq('id', id).maybeSingle();
      if (error) this.fail(error);
      if (!data) throw new HttpError(404, 'マイ食品が見つかりません。');
      previous = data.data as MyFood;
    }
    const now = new Date().toISOString();
    const food: MyFood = { ...input, id: previous?.id ?? randomUUID(), revision: id ? revision! + 1 : 1, createdAt: previous?.createdAt ?? now, updatedAt: now };
    return await this.mutate('myfood_save', { food, ...(id ? { id, revision } : {}) }, requestId, hash) as MyFood;
  }
  async deleteMyFood(id: string, revision: number): Promise<void> {
    validRevision(revision); await this.mutate('myfood_delete', { id, revision });
  }
}
