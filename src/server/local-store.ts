import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { EMPTY_NUTRIENTS } from '../domain';
import type { AppState, DayMark, Meal, MealInput, Nutrients } from '../domain/types';
import { HttpError, type ExportData, type MealDraft, type Store } from './store';
import { goalsInput, mealInput, payloadHash, snapshot, validDate, validRequestId, validRevision } from './validation';

type Row = Record<string, unknown>;
export class LocalStore implements Store {
  private db: DatabaseSync;
  constructor(path: string, private userId: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS meals (user_id TEXT NOT NULL,id TEXT NOT NULL,date TEXT NOT NULL,data TEXT NOT NULL, PRIMARY KEY(user_id,id));
      CREATE TABLE IF NOT EXISTS goals (user_id TEXT PRIMARY KEY,data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS days (user_id TEXT NOT NULL,date TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('complete','skipped')),PRIMARY KEY(user_id,date));
      CREATE TABLE IF NOT EXISTS receipts (user_id TEXT NOT NULL,request_id TEXT NOT NULL,hash TEXT NOT NULL,result TEXT NOT NULL,PRIMARY KEY(user_id,request_id));
      CREATE TABLE IF NOT EXISTS drafts (user_id TEXT NOT NULL,id TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(user_id,id));`);
  }
  close() { this.db.close(); }
  async createDraft(input: MealInput, targetMealId?: string, revision?: number): Promise<MealDraft> {
    input = mealInput(input);
    return this.transaction(() => {
      if (targetMealId) {
        validRevision(revision);
        if (this.requireMeal(targetMealId).revision !== revision) throw new HttpError(409, '食事が更新されています。最新データを読み直してください。');
      } else if (revision !== undefined) throw new HttpError(400, '更新対象が必要です。');
      const now = Date.now();
      const draft: MealDraft = { id: randomUUID(), meal: input, ...(targetMealId ? { targetMealId, revision } : {}), createdAt: new Date(now).toISOString(), expiresAt: new Date(now + 86_400_000).toISOString() };
      this.db.prepare('INSERT INTO drafts VALUES(?,?,?)').run(this.userId, draft.id, JSON.stringify(draft)); return draft;
    });
  }
  async getDraft(id: string): Promise<MealDraft | null> {
    const row = this.db.prepare('SELECT data FROM drafts WHERE user_id=? AND id=?').get(this.userId, id) as Row | undefined;
    if (!row) return null;
    const draft = JSON.parse(row.data as string) as MealDraft;
    return Date.parse(draft.expiresAt) > Date.now() ? draft : null;
  }
  private transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try { const value = fn(); this.db.exec('COMMIT'); return value; } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  private receipt(requestId: string, hash: string): Meal | undefined {
    const row = this.db.prepare('SELECT hash,result FROM receipts WHERE user_id=? AND request_id=?').get(this.userId, requestId) as Row | undefined;
    if (!row) return;
    if (row.hash !== hash) throw new HttpError(409, '同じ requestId が異なる内容に使われています。');
    return JSON.parse(row.result as string);
  }
  private remember(requestId: string, hash: string, result: Meal) { this.db.prepare('INSERT INTO receipts VALUES(?,?,?,?)').run(this.userId, requestId, hash, JSON.stringify(result)); }
  async getMeal(id: string): Promise<Meal | null> {
    const row = this.db.prepare('SELECT data FROM meals WHERE user_id=? AND id=?').get(this.userId, id) as Row | undefined;
    return row ? JSON.parse(row.data as string) : null;
  }
  private requireMeal(id: string): Meal {
    const row = this.db.prepare('SELECT data FROM meals WHERE user_id=? AND id=?').get(this.userId, id) as Row | undefined;
    if (!row) throw new HttpError(404, '食事が見つかりません。');
    return JSON.parse(row.data as string);
  }
  private clearDay(date: string) { this.db.prepare('DELETE FROM days WHERE user_id=? AND date=?').run(this.userId, date); }
  async getState(date: string): Promise<AppState> {
    validDate(date);
    const data = await this.exportData();
    return { ...data, meals: data.meals.filter(m => m.date === date), storage: 'local' };
  }
  async exportData(): Promise<ExportData> {
    return this.transaction(() => {
      const meals = (this.db.prepare('SELECT data FROM meals WHERE user_id=? ORDER BY date, id').all(this.userId) as Row[]).map(row => JSON.parse(row.data as string) as Meal);
      const goalsRow = this.db.prepare('SELECT data FROM goals WHERE user_id=?').get(this.userId) as Row | undefined;
      const days = Object.fromEntries((this.db.prepare('SELECT date,status FROM days WHERE user_id=?').all(this.userId) as Row[]).map(row => [row.date, row.status])) as Record<string, DayMark>;
      return { meals, goals: goalsRow ? JSON.parse(goalsRow.data as string) : { ...EMPTY_NUTRIENTS }, days };
    });
  }
  async createMeal(input: MealInput, requestId: string): Promise<Meal> {
    input = mealInput(input); validRequestId(requestId);
    const hash = payloadHash({ operation: 'create', input });
    return this.transaction(() => {
      const existing = this.receipt(requestId, hash); if (existing) return existing;
      const meal = snapshot(input, requestId);
      this.db.prepare('INSERT INTO meals VALUES(?,?,?,?)').run(this.userId, meal.id, meal.date, JSON.stringify(meal));
      this.clearDay(meal.date); this.remember(requestId, hash, meal); return meal;
    });
  }
  async updateMeal(id: string, input: MealInput, revision: number, requestId: string): Promise<Meal> {
    input = mealInput(input); validRevision(revision); validRequestId(requestId);
    const hash = payloadHash({ operation: 'update', id, input, revision });
    return this.transaction(() => {
      const existing = this.receipt(requestId, hash); if (existing) return existing;
      const previous = this.requireMeal(id);
      if (previous.revision !== revision) throw new HttpError(409, '他の操作で更新されています。最新データを読み直してください。');
      const meal = snapshot(input, requestId, previous);
      this.db.prepare('UPDATE meals SET date=?,data=? WHERE user_id=? AND id=?').run(meal.date, JSON.stringify(meal), this.userId, id);
      this.clearDay(previous.date); this.clearDay(meal.date); this.remember(requestId, hash, meal); return meal;
    });
  }
  async deleteMeal(id: string, revision: number): Promise<void> {
    validRevision(revision);
    this.transaction(() => {
      const previous = this.requireMeal(id);
      if (previous.revision !== revision) throw new HttpError(409, '他の操作で更新されています。最新データを読み直してください。');
      this.db.prepare('DELETE FROM meals WHERE user_id=? AND id=?').run(this.userId, id); this.clearDay(previous.date);
    });
  }
  async setGoals(goals: Nutrients): Promise<Nutrients> {
    goals = goalsInput(goals);
    this.db.prepare('INSERT INTO goals VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET data=excluded.data').run(this.userId, JSON.stringify(goals)); return goals;
  }
  async setDay(date: string, status: DayMark | null): Promise<void> {
    validDate(date);
    if (status !== null && status !== 'complete' && status !== 'skipped') throw new HttpError(400, '日付の状態が正しくありません。');
    this.transaction(() => {
      if (status === 'skipped' && this.db.prepare('SELECT 1 FROM meals WHERE user_id=? AND date=? LIMIT 1').get(this.userId, date)) throw new HttpError(409, '食事がある日は未記録日にできません。');
      if (status === null) this.clearDay(date);
      else this.db.prepare('INSERT INTO days VALUES(?,?,?) ON CONFLICT(user_id,date) DO UPDATE SET status=excluded.status').run(this.userId, date, status);
    });
  }
}
