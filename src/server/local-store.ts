import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { EMPTY_NUTRIENTS, validateDateRange, validateMyFoodInput } from '../domain';
import type { AppState, DayMark, Meal, MealInput, MyFood, MyFoodInput, Nutrients } from '../domain/types';
import { EXPIRED_RECEIPT_MESSAGE, HttpError, storedMyFood, type ExportData, type MealDraft, type Store } from './store';
import { goalsInput, mealInput, payloadHash, snapshot, validDate, validRequestId, validRevision } from './validation';

type Row = Record<string, unknown>;
const DAY = 86_400_000;
const RETENTION = 7 * DAY;
export class LocalStore implements Store {
  private db: DatabaseSync;
  private lastCleanup = -Infinity;
  constructor(path: string, private userId: string, private now: () => number = Date.now) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS meals (user_id TEXT NOT NULL,id TEXT NOT NULL,date TEXT NOT NULL,data TEXT NOT NULL, PRIMARY KEY(user_id,id));
      CREATE TABLE IF NOT EXISTS goals (user_id TEXT PRIMARY KEY,data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS days (user_id TEXT NOT NULL,date TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('complete','skipped')),PRIMARY KEY(user_id,date));
      CREATE TABLE IF NOT EXISTS receipts (user_id TEXT NOT NULL,request_id TEXT NOT NULL,hash TEXT NOT NULL,result TEXT NOT NULL,PRIMARY KEY(user_id,request_id));
      CREATE TABLE IF NOT EXISTS drafts (user_id TEXT NOT NULL,id TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(user_id,id));
      CREATE TABLE IF NOT EXISTS my_foods (user_id TEXT NOT NULL,id TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(user_id,id));
      CREATE INDEX IF NOT EXISTS meals_user_date ON meals(user_id,date);`);
    // Keep old SQLite databases compatible with their NOT NULL result column.
    // JSON "null" is the compact tombstone; old receipts get a fresh grace period.
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const columns = this.db.prepare('PRAGMA table_info(receipts)').all() as Row[];
      if (!columns.some(column => column.name === 'created_at')) this.db.exec('ALTER TABLE receipts ADD COLUMN created_at INTEGER NOT NULL DEFAULT 0');
      this.db.prepare('UPDATE receipts SET created_at=? WHERE created_at=0').run(this.now());
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
    this.maintain();
  }
  close() { this.db.close(); }
  async createDraft(input: MealInput, targetMealId?: string, revision?: number): Promise<MealDraft> {
    input = mealInput(input);
    return this.transaction(() => {
      if (targetMealId) {
        validRevision(revision);
        if (this.requireMeal(targetMealId).revision !== revision) throw new HttpError(409, '食事が更新されています。最新データを読み直してください。');
      } else if (revision !== undefined) throw new HttpError(400, '更新対象が必要です。');
      const now = this.now();
      const draft: MealDraft = { id: randomUUID(), meal: input, ...(targetMealId ? { targetMealId, revision } : {}), createdAt: new Date(now).toISOString(), expiresAt: new Date(now + 86_400_000).toISOString() };
      this.db.prepare('INSERT INTO drafts VALUES(?,?,?)').run(this.userId, draft.id, JSON.stringify(draft)); return draft;
    });
  }
  async getDraft(id: string): Promise<MealDraft | null> {
    this.maintain();
    const row = this.db.prepare('SELECT data FROM drafts WHERE user_id=? AND id=?').get(this.userId, id) as Row | undefined;
    if (!row) return null;
    const draft = JSON.parse(row.data as string) as MealDraft;
    return Date.parse(draft.expiresAt) > this.now() ? draft : null;
  }
  private maintain() {
    const now = this.now();
    if (now - this.lastCleanup < DAY) return;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare("DELETE FROM drafts WHERE user_id=? AND julianday(json_extract(data,'$.expiresAt')) <= julianday(?,'unixepoch')").run(this.userId, (now - RETENTION) / 1000);
      this.db.prepare("UPDATE receipts SET result='null' WHERE user_id=? AND created_at<=? AND result<>'null'").run(this.userId, now - RETENTION);
      this.db.exec('COMMIT'); this.lastCleanup = now;
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  private transaction<T>(fn: () => T): T {
    this.maintain();
    this.db.exec('BEGIN IMMEDIATE');
    try { const value = fn(); this.db.exec('COMMIT'); return value; } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  private receipt<T extends Meal | MyFood>(requestId: string, hash: string): T | undefined {
    const row = this.db.prepare('SELECT hash,result,created_at FROM receipts WHERE user_id=? AND request_id=?').get(this.userId, requestId) as Row | undefined;
    if (!row) return;
    if (row.hash !== hash) throw new HttpError(409, '同じ requestId が異なる内容に使われています。');
    if (row.result === 'null' || Number(row.created_at) <= this.now() - RETENTION) throw new HttpError(409, EXPIRED_RECEIPT_MESSAGE);
    return JSON.parse(row.result as string) as T;
  }
  private remember(requestId: string, hash: string, result: Meal | MyFood) { this.db.prepare('INSERT INTO receipts(user_id,request_id,hash,result,created_at) VALUES(?,?,?,?,?)').run(this.userId, requestId, hash, JSON.stringify(result), this.now()); }
  async getMeal(id: string): Promise<Meal | null> {
    this.maintain();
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
    return this.getRange(date, date);
  }
  async getRange(start: string, end: string): Promise<AppState> {
    try { validateDateRange(start, end); } catch (error) { throw new HttpError(400, error instanceof Error ? error.message : '日付範囲が正しくありません。'); }
    return this.transaction(() => {
      const meals = (this.db.prepare('SELECT data FROM meals WHERE user_id=? AND date BETWEEN ? AND ? ORDER BY date,id').all(this.userId, start, end) as Row[]).map(row => JSON.parse(row.data as string) as Meal);
      const goalsRow = this.db.prepare('SELECT data FROM goals WHERE user_id=?').get(this.userId) as Row | undefined;
      const days = Object.fromEntries((this.db.prepare('SELECT date,status FROM days WHERE user_id=? AND date BETWEEN ? AND ?').all(this.userId, start, end) as Row[]).map(row => [row.date, row.status])) as Record<string, DayMark>;
      return { meals, goals: goalsRow ? JSON.parse(goalsRow.data as string) : { ...EMPTY_NUTRIENTS }, days, storage: 'local' };
    });
  }
  async exportData(): Promise<ExportData> {
    return this.transaction(() => {
      const meals = (this.db.prepare('SELECT data FROM meals WHERE user_id=? ORDER BY date, id').all(this.userId) as Row[]).map(row => JSON.parse(row.data as string) as Meal);
      const goalsRow = this.db.prepare('SELECT data FROM goals WHERE user_id=?').get(this.userId) as Row | undefined;
      const days = Object.fromEntries((this.db.prepare('SELECT date,status FROM days WHERE user_id=?').all(this.userId) as Row[]).map(row => [row.date, row.status])) as Record<string, DayMark>;
      const myFoods = this.readMyFoods();
      return { meals, goals: goalsRow ? JSON.parse(goalsRow.data as string) : { ...EMPTY_NUTRIENTS }, days, myFoods };
    });
  }
  async createMeal(input: MealInput, requestId: string): Promise<Meal> {
    input = mealInput(input); validRequestId(requestId);
    const hash = payloadHash({ operation: 'create', input });
    return this.transaction(() => {
      const existing = this.receipt<Meal>(requestId, hash); if (existing) return existing;
      const meal = snapshot(input, requestId);
      this.db.prepare('INSERT INTO meals VALUES(?,?,?,?)').run(this.userId, meal.id, meal.date, JSON.stringify(meal));
      this.clearDay(meal.date); this.remember(requestId, hash, meal); return meal;
    });
  }
  async updateMeal(id: string, input: MealInput, revision: number, requestId: string): Promise<Meal> {
    input = mealInput(input); validRevision(revision); validRequestId(requestId);
    const hash = payloadHash({ operation: 'update', id, input, revision });
    return this.transaction(() => {
      const existing = this.receipt<Meal>(requestId, hash); if (existing) return existing;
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
    this.maintain();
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
  private readMyFoods(): MyFood[] {
    return (this.db.prepare('SELECT data FROM my_foods WHERE user_id=? ORDER BY json_extract(data,\'$.name\'),id').all(this.userId) as Row[]).map(row => JSON.parse(row.data as string) as MyFood);
  }
  async listMyFoods(query = ''): Promise<MyFood[]> {
    this.maintain();
    const q = query.trim().toLocaleLowerCase('ja');
    if (q.length > 100) throw new HttpError(400, '検索語は100文字以内で入力してください。');
    return this.readMyFoods().map(storedMyFood).filter((food): food is MyFood => food !== null)
      .filter(food => !q || [food.name, ...food.aliases].some(name => name.toLocaleLowerCase('ja').includes(q)));
  }
  async saveMyFood(input: MyFoodInput, requestId: string, id?: string, revision?: number): Promise<MyFood> {
    try { input = validateMyFoodInput(input); } catch (error) { throw new HttpError(400, error instanceof Error ? error.message : 'マイ食品の入力を確認してください。'); }
    validRequestId(requestId);
    if (id) validRevision(revision); else if (revision !== undefined) throw new HttpError(400, '更新対象が必要です。');
    const hash = payloadHash({ operation: 'myfood_save', input, ...(id ? { id, revision } : {}) });
    return this.transaction(() => {
      const receipt = this.receipt<MyFood>(requestId, hash); if (receipt) return receipt;
      const row = id ? this.db.prepare('SELECT data FROM my_foods WHERE user_id=? AND id=?').get(this.userId, id) as Row | undefined : undefined;
      if (id && !row) throw new HttpError(404, 'マイ食品が見つかりません。');
      const previous = row ? JSON.parse(row.data as string) as MyFood : undefined;
      if (previous && previous.revision !== revision) throw new HttpError(409, 'マイ食品が更新されています。最新データを読み直してください。');
      const now = new Date(this.now()).toISOString();
      const food: MyFood = { ...input, id: previous?.id ?? randomUUID(), revision: (previous?.revision ?? 0) + 1, createdAt: previous?.createdAt ?? now, updatedAt: now };
      this.db.prepare('INSERT INTO my_foods(user_id,id,data) VALUES(?,?,?) ON CONFLICT(user_id,id) DO UPDATE SET data=excluded.data').run(this.userId, food.id, JSON.stringify(food));
      this.remember(requestId, hash, food); return food;
    });
  }
  async deleteMyFood(id: string, revision: number): Promise<void> {
    validRevision(revision);
    this.transaction(() => {
      const row = this.db.prepare('SELECT data FROM my_foods WHERE user_id=? AND id=?').get(this.userId, id) as Row | undefined;
      if (!row) throw new HttpError(404, 'マイ食品が見つかりません。');
      if ((JSON.parse(row.data as string) as MyFood).revision !== revision) throw new HttpError(409, 'マイ食品が更新されています。最新データを読み直してください。');
      this.db.prepare('DELETE FROM my_foods WHERE user_id=? AND id=?').run(this.userId, id);
    });
  }
}
