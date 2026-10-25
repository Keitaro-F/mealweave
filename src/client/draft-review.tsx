'use client';
import { useEffect, useState } from 'react';
import { Check, ExternalLink, Leaf } from 'lucide-react';
import { apiFetch } from './api';
import { NUTRIENT_META } from '@/domain/nutrition';
import type { Meal, MealItem, Summary } from '@/domain/types';
import type { MealDraft } from '@/server/store';

type Preview = MealDraft & { items: MealItem[]; summary: Summary; reviewHash: string };
const slots = { breakfast: '朝食', lunch: '昼食', dinner: '夕食', snack: '間食' };
export function DraftReview({ id }: { id: string }) {
  const [draft, setDraft] = useState<Preview | null>(null);
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false); const [saved, setSaved] = useState(false);
  useEffect(() => { let active = true; apiFetch<Preview>(`/api/drafts/${id}`).then(value => { if (active) setDraft(value); }).catch(e => { if (active) setError(e.message); }); return () => { active = false; }; }, [id]);
  async function save() {
    if (!draft || busy || saved) return; setBusy(true); setError('');
    try { await apiFetch<Meal>(`/api/drafts/${id}`, { method: 'POST', body: JSON.stringify({ confirmed: true, reviewHash: draft.reviewHash }) }); setSaved(true); }
    catch (e) { setError(e instanceof Error ? e.message : '保存できませんでした。'); }
    finally { setBusy(false); }
  }
  return <main className="support-shell"><div className="support-brand"><Leaf size={22} />MealWeave<span>REVIEW YOUR MEAL</span></div><a className="support-back" href="/">← 食事の記録へ</a>
    <section className="support-card"><span className="support-eyebrow">FROM CHATGPT</span><h1>{saved ? '食事を保存しました。' : '保存する前に、ひと確認。'}</h1>
    {error && <p className="support-error" role="alert">{error}</p>}
    {!draft && !error && <p role="status">下書きを読み込んでいます…</p>}
    {draft && <><span className="support-badge">{draft.meal.date} · {slots[draft.meal.slot]} · {draft.targetMealId ? '訂正' : '新しい記録'}</span><h2 style={{ marginTop: 20 }}>{draft.meal.title}</h2>
    {!saved && <p>ChatGPTが整理した内容です。食品・調理状態・分量をご確認ください。保存するまでは食事履歴に反映されません。</p>}
    <div className="support-data"><table className="support-table"><thead><tr><th>食品</th><th>分量</th><th>根拠</th></tr></thead><tbody>{draft.items.map((item, i) => <tr key={i}><td>{item.foodName}</td><td>{item.grams} g<br /><small>{item.quantityBasis === 'estimated' ? '推定量' : '計量済み'}</small></td><td>{item.source.url ? <a href={item.source.url} target="_blank" rel="noopener noreferrer">{item.source.name}<ExternalLink size={11} /></a> : item.source.name}</td></tr>)}</tbody></table></div>
    <div className="support-stats">{NUTRIENT_META.map(({ key, label, unit }) => <div className="support-stat" key={key}>{label}<strong>{draft.summary.totals[key] === null ? '—' : draft.summary.totals[key]!.toLocaleString('ja-JP', { maximumFractionDigits: 1 })}<small>{unit}</small></strong>{draft.summary.knownCounts[key] < draft.summary.itemCount && <small>一部またはすべて不明</small>}</div>)}</div>
    <small>成分表は標準値です。食品や分量が推定の場合、計算結果にも誤差が含まれます。「—」は不明を表します。</small>
    {draft.meal.notes && <p className="support-note">メモ：{draft.meal.notes}</p>}{draft.meal.sourceText && <details><summary>元の入力を見る</summary><p className="support-note">{draft.meal.sourceText}</p></details>}
    {saved ? <div className="support-actions"><a className="support-primary" href={`/?date=${draft.meal.date}`}><Check size={16} />記録を見る</a></div> : <><div className="support-actions"><button className="support-primary" onClick={save} disabled={busy}>{busy ? '保存中…' : draft.targetMealId ? '内容を確認して訂正する' : '内容を確認して保存する'}<Check size={16} /></button><a className="support-secondary" href="/">保存せず戻る</a></div><small>修正が必要な場合はChatGPTに伝え、下書きを作り直してください。下書きは24時間有効です。</small></>}
    </>}
    </section></main>;
}
