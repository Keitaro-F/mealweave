'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowDownToLine, ArrowLeft, ArrowRight, ArrowUpRight, Check, CheckCheck, ChevronDown, ChevronLeft, ChevronRight, CircleHelp, Coffee, Flame, Leaf, Loader2, Plus, Search, Settings2, ShieldCheck, Sparkles, Sprout, Sun, Sunset, Target, Trash2, Utensils, X } from 'lucide-react';
import { apiFetch } from '@/client/api';
import { chatgptEntryUrl } from '@/lib/chatgpt';
import { FOODS } from '@/domain/catalog';
import { MAX_GRAMS_PER_ITEM, MAX_NUTRIENT_PER100G, isValidDate, validateItemInputs, validateMealInput } from '@/domain/validation';
import { buildMealItems, EMPTY_NUTRIENTS, NUTRIENT_META, summarizeMeals, todayJst } from '@/domain/nutrition';
import type { AppState, Meal, MealInput, MealItemInput, MealSlot, NutrientKey, Nutrients } from '@/domain/types';

const SLOTS: { key: MealSlot; label: string; Icon: typeof Sun; time: string }[] = [
  { key: 'breakfast', label: '朝食', Icon: Coffee, time: 'GOOD MORNING' },
  { key: 'lunch', label: '昼食', Icon: Sun, time: 'MIDDAY BREAK' },
  { key: 'dinner', label: '夕食', Icon: Sunset, time: 'EVENING TABLE' },
  { key: 'snack', label: '間食', Icon: Leaf, time: 'A LITTLE SOMETHING' },
];
const fmt = (v: number | null, key: NutrientKey = 'energyKcal') => v === null ? '—' : v.toLocaleString('ja-JP', { maximumFractionDigits: key === 'energyKcal' ? 0 : 1 });
const labelDate = (date: string) => new Date(`${date}T12:00:00+09:00`).toLocaleDateString('ja-JP', { month: 'long', day: 'numeric', weekday: 'long' });
const shiftDate = (date: string, delta: number) => { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + delta); return d.toISOString().slice(0, 10); };
const errorMessage = (err: unknown) => err instanceof Error ? err.message : '処理できませんでした。もう一度お試しください。';

function Modal({ title, eyebrow, children, onClose, busy = false, wide = false }: { title: string; eyebrow?: string; children: ReactNode; onClose: () => void; busy?: boolean; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => { titleRef.current?.focus(); }, [title]);
  useEffect(() => { const el = ref.current; el?.showModal(); return () => { el?.close(); }; }, []);
  return <dialog ref={ref} className={`nl-dialog ${wide ? 'dialog-wide' : ''}`} aria-labelledby="dialog-title" onCancel={e => { e.preventDefault(); if (!busy) onClose(); }} onClick={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
    <div className="dialog-inner"><header className="dialog-header"><div>{eyebrow && <span className="eyebrow">{eyebrow}</span>}<h2 id="dialog-title" ref={titleRef} tabIndex={-1}>{title}</h2></div><button className="icon-button close-button" onClick={onClose} disabled={busy} aria-label="閉じる"><X size={20} /></button></header>{children}</div>
  </dialog>;
}

function NutrientValue({ value, nutrient, unit = true }: { value: number | null; nutrient: NutrientKey; unit?: boolean }) {
  return <>{fmt(value, nutrient)}{unit && <small>{nutrient === 'energyKcal' ? 'kcal' : 'g'}</small>}</>;
}

export default function NutriLogApp({ chatgptConfigured = false }: { chatgptConfigured?: boolean }) {
  const [date, setDate] = useState(todayJst);
  const chatgptUrl = chatgptEntryUrl(date);
  const [state, setState] = useState<AppState | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [mealDialog, setMealDialog] = useState<{ slot: MealSlot; meal?: Meal } | null>(null);
  const [goalsOpen, setGoalsOpen] = useState(false);
  const [markBusy, setMarkBusy] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const requestSequence = useRef(0);
  const currentDate = useRef(date);
  currentDate.current = date;

  async function refresh() {
    if (date !== currentDate.current) return;
    const seq = ++requestSequence.current;
    setLoading(true); setLoadError('');
    try { const result = await apiFetch<AppState>(`/api/state?date=${date}`); if (seq === requestSequence.current) setState(result); }
    catch (err) { if (seq === requestSequence.current) setLoadError(errorMessage(err)); }
    finally { if (seq === requestSequence.current) setLoading(false); }
  }
  useEffect(() => { const selected = new URLSearchParams(window.location.search).get('date'); if (isValidDate(selected)) setDate(selected); }, []);
  useEffect(() => { void refresh(); return () => { requestSequence.current += 1; }; }, [date]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!notice) return; const id = setTimeout(() => setNotice(''), 5000); return () => clearTimeout(id); }, [notice]);

  const dayMeals = state?.meals.filter(meal => meal.date === date) ?? [];
  const summary = summarizeMeals(dayMeals);
  const mark = state?.days[date];
  const hasMeals = dayMeals.length > 0;
  const knownEnergy = summary.knownCounts.energyKcal > 0;
  const energy = knownEnergy ? summary.totals.energyKcal : null;
  const energyGoal = state?.goals.energyKcal ?? null;
  const isPartial = summary.itemCount > 0 && NUTRIENT_META.some(meta => summary.knownCounts[meta.key] < summary.itemCount);
  const statusLabel = mark === 'skipped' ? '食事なし' : mark === 'complete' ? '記録完了' : hasMeals ? '記録中' : '未記録';

  async function setDay(status: 'complete' | 'skipped' | null) {
    if (markBusy) return; setMarkBusy(true); setActionError('');
    try { await apiFetch('/api/days', { method: 'PUT', body: JSON.stringify({ date, status }) }); await refresh(); setNotice(status === 'complete' ? 'この日の記録を完了しました' : status === 'skipped' ? 'この日は食事なしとして記録しました' : '日付の状態を取り消しました'); }
    catch (err) { setActionError(errorMessage(err)); } finally { setMarkBusy(false); }
  }
  async function downloadExport() {
    if (exportBusy) return; setExportBusy(true); setActionError('');
    try { const data = await apiFetch<unknown>('/api/export'); const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `mealweave-${todayJst()}.json`; a.click(); URL.revokeObjectURL(url); setNotice('記録を書き出しました'); }
    catch (err) { setActionError(errorMessage(err)); } finally { setExportBusy(false); }
  }

  return <div className="app-shell">
    <aside className="sidebar">
      <Link href="/" className="brand" aria-label="MealWeave ホーム"><span className="brand-symbol"><Sprout size={26} strokeWidth={1.8} /></span>MealWeave<span className="brand-dot">.</span></Link>
      <div className="sidebar-caption">YOUR DAILY NOURISHMENT</div>
      <nav className="side-nav" aria-label="メインナビゲーション"><a className="nav-item active" href="#daily-record"><Utensils size={19} /><span>食事の記録</span><span className="nav-active-dot" /></a><button className="nav-item" onClick={() => setGoalsOpen(true)} disabled={!state}><Target size={20} /><span>栄養の目標</span></button><Link className="nav-item" href="/connect"><Sparkles size={20} /><span>ChatGPTの使い方</span><ArrowUpRight size={14} className="nav-arrow" /></Link></nav>
      <div className="sidebar-note"><span className="sidebar-note-icon"><Leaf size={22} /></span><p>食べたものを、<br />自分を知るきっかけに。</p><small>完璧よりも、今日のひとつ。</small><div className="note-decoration" /></div>
      <div className="sidebar-bottom"><span className="avatar"><Sprout size={19} /></span><div><strong>あなたの食事ノート</strong><span><span className="save-dot" />{!state ? '保存先を確認中' : state.storage === 'supabase' ? 'クラウド保存' : 'ローカル保存'}</span></div><ShieldCheck size={17} /></div>
    </aside>

    <main className="main-content" id="daily-record">
      <header className="topbar"><div className="breadcrumb">マイノート <ChevronRight size={13} /><span>食事の記録</span></div><div className="topbar-right"><span className="storage-pill"><span className="save-dot" />{!state ? '保存先を確認中' : state.storage === 'supabase' ? 'クラウド保存' : 'ローカル保存'}</span><button className="icon-button export-button" title="記録を書き出す" aria-label="記録をJSONで書き出す" onClick={downloadExport} disabled={exportBusy || !state}>{exportBusy ? <Loader2 size={18} className="spin" /> : <ArrowDownToLine size={18} />}</button></div></header>
      <section className="page-heading"><div><div className="eyebrow"><span className="tiny-line" /> MY FOOD JOURNAL</div><h1>今日の食事を、<span>ていねいに。</span></h1><p>おいしく食べた、その記録から。</p></div><button className="button button-primary heading-add" aria-label="食事を手入力する" onClick={() => setMealDialog({ slot: 'breakfast' })} disabled={!state || loading}><Plus size={18} />食事を手入力する</button></section>
      {chatgptConfigured && <section className="chatgpt-entry" aria-label="ChatGPTから食事を記録"><div><a className="button button-primary" href={chatgptUrl} target="_blank" rel="noopener noreferrer"><Sparkles size={17} />ChatGPTで食事を入力<ArrowUpRight size={15} /></a><Link href="/connect">使い方を見る</Link></div><p>開いた入力欄に食事内容を続けて送信すると、記録に反映されます。</p></section>}

      <div className="date-toolbar"><div className="date-controls"><button className="icon-button" aria-label="前日" onClick={() => setDate(shiftDate(date, -1))}><ChevronLeft size={18} /></button><label className="date-picker"><span>{labelDate(date)}</span><ChevronDown size={15} /><input type="date" min="1900-01-01" max="2199-12-31" value={date} onChange={e => { if (e.target.value) setDate(e.target.value); }} aria-label="記録する日付" /></label><button className="icon-button" aria-label="翌日" onClick={() => setDate(shiftDate(date, 1))}><ChevronRight size={18} /></button>{date !== todayJst() && <button className="today-button" onClick={() => setDate(todayJst())}>今日</button>}</div><span className={`day-status ${mark === 'complete' ? 'complete' : ''}`}>{mark === 'complete' ? <CheckCheck size={14} /> : <span className="status-dot" />}{statusLabel}</span></div>

      {loadError && <div className="error-banner" role="alert"><span>記録を読み込めませんでした。{loadError}</span><button onClick={() => void refresh()}>再読み込み</button></div>}
      {actionError && <div className="error-banner" role="alert"><span>{actionError}</span><button onClick={() => setActionError('')} aria-label="エラーを閉じる"><X size={16} /></button></div>}
      {loading ? <div className="loading-state" role="status"><Loader2 size={24} className="spin" /><span>食事ノートを開いています…</span></div> : state && !loadError ? <>
        <section className="nutrition-grid" aria-label="この日の栄養サマリー">
          <div className="card energy-card"><div className="card-heading"><h2><Flame size={17} />エネルギー</h2><span className="mini-label">DAILY INTAKE</span></div><div className="energy-content"><div className={`energy-ring ${energy !== null ? 'has-energy' : ''}`} style={{ '--progress': energy !== null && energyGoal ? `${Math.min(100, energy / energyGoal * 100)}%` : '0%' } as React.CSSProperties}><div><Flame size={22} strokeWidth={1.7} /><strong>{fmt(energy)}</strong><span>kcal</span></div></div><div className="energy-side"><span className="muted-label">摂取エネルギー</span><p>{energy === null ? (hasMeals ? '栄養値はまだ不明です' : 'これから、はじめよう。') : mark === 'complete' ? '今日の記録がそろいました。' : '今日の記録が育っています。'}</p><div className="energy-goal"><span>目標</span><strong>{energyGoal === null ? '未設定' : <>{fmt(energyGoal)} <small>kcal</small></>}</strong><button className="icon-button" onClick={() => setGoalsOpen(true)} aria-label="エネルギー目標を設定"><Settings2 size={15} /></button></div><span className="subtle-note">{!hasMeals ? 'まだ食事が記録されていません' : isPartial ? '不明な栄養値を含む参考値です' : '記録した食品から算出した参考値'}</span></div></div></div>
          <div className="card balance-card"><div className="card-heading"><h2>三大栄養素</h2><span className="mini-label">PFC BALANCE</span></div><div className="pfc-grid">{(['proteinG', 'fatG', 'carbsG'] as NutrientKey[]).map(key => { const meta = NUTRIENT_META.find(m => m.key === key)!; const value = summary.knownCounts[key] > 0 ? summary.totals[key] : null; const goal = state.goals[key]; return <div className={`pfc-item nutrient-${key}`} key={key}><span className="nutrient-letter">{key === 'proteinG' ? 'P' : key === 'fatG' ? 'F' : 'C'}</span><span className="pfc-name">{meta.label}</span><strong><NutrientValue value={value} nutrient={key} /></strong><div className="nutrient-track"><div style={{ width: value !== null && goal ? `${Math.min(100, value / goal * 100)}%` : '0%' }} /></div><span className="pfc-goal">{goal === null ? '目標未設定' : `目標 ${fmt(goal, key)} g`}</span>{summary.knownCounts[key] < summary.itemCount && <span className="unknown-label">{summary.knownCounts[key] === 0 ? '不明' : '一部不明'}</span>}</div>; })}</div><div className="balance-footnote"><CircleHelp size={13} /><span>あなたの目標に合わせて、少しずつ。</span><button onClick={() => setGoalsOpen(true)}>目標を設定 <ArrowUpRight size={12} /></button></div></div>
        </section>

        <section className="secondary-nutrients" aria-label="その他の栄養素">{(['fiberG', 'saltG'] as NutrientKey[]).map(key => { const meta = NUTRIENT_META.find(m => m.key === key)!; return <div className="secondary-nutrient" key={key}><span className={`secondary-icon ${key}`}><Leaf size={17} /></span><div><span>{meta.label}</span><strong><NutrientValue value={summary.knownCounts[key] ? summary.totals[key] : null} nutrient={key} /></strong></div><small>{state.goals[key] === null ? (key === 'saltG' ? '上限未設定' : '目標未設定') : `${key === 'saltG' ? '上限' : '目標'} ${fmt(state.goals[key], key)} g`}{summary.knownCounts[key] < summary.itemCount && (summary.knownCounts[key] === 0 ? ' · 不明' : ' · 一部不明')}</small></div>; })}<div className="nutrition-note"><span className="dash-symbol">—</span><p>「—」は未記録・不明です。<br />0 g を意味しません。</p></div></section>

        <div className="journal-layout"><section className="meal-section"><div className="section-heading"><div><h2>食事の記録 <span>{dayMeals.length}</span></h2><p>今日の「いただきます」を、ここに。</p></div><span className="mini-label">MEAL TIMELINE</span></div><div className="meal-list">{SLOTS.map(({ key, label, Icon, time }) => { const meals = dayMeals.filter(m => m.slot === key); return <section className={`meal-slot ${meals.length ? 'slot-filled' : ''}`} key={key} aria-label={label}><div className="meal-slot-icon"><Icon size={20} strokeWidth={1.7} /></div><div className="meal-slot-main"><header className="meal-slot-header"><div><h3>{label}</h3><span>{time}</span></div><button className="meal-add" onClick={() => setMealDialog({ slot: key })} aria-label={`${label}を追加`}><Plus size={17} /><span>記録する</span></button></header>{meals.length === 0 ? <p className="meal-empty">{mark === 'skipped' ? '食事なし' : 'まだ記録がありません'}</p> : <div className="slot-meals">{meals.map(meal => { const mealSummary = summarizeMeals([meal]); const open = expanded === meal.id; return <article className="recorded-meal" key={meal.id}><button className="meal-summary-button" aria-expanded={open} onClick={() => setExpanded(open ? null : meal.id)}><div><strong>{meal.title}</strong><span>{meal.items.map(item => item.foodName).join('、')}</span></div><span className="meal-calories"><NutrientValue value={mealSummary.knownCounts.energyKcal ? mealSummary.totals.energyKcal : null} nutrient="energyKcal" /><ChevronDown size={15} className={open ? 'rotate' : ''} /></span></button>{open && <div className="meal-details">{meal.items.map((item, i) => <div className="detail-food" key={`${item.foodId}-${i}`}><div><strong>{item.foodName}</strong><span>{item.grams} g · {item.quantityBasis === 'weighed' ? '実測' : '推定'}</span></div><SourceLink source={item.source} /></div>)}{meal.notes && <p className="meal-notes">{meal.notes}</p>}<button className="text-button" onClick={() => setMealDialog({ slot: meal.slot, meal })}><Settings2 size={14} />内容を編集</button></div>}</article>; })}</div>}</div></section>; })}</div><div className="journal-footnote"><ShieldCheck size={14} /><span>記録はいつでも編集できます。自分のペースで続けましょう。</span></div></section>

          <aside className="journal-aside"><div className="connect-card"><span className="connect-label"><Sparkles size={14} /> A LITTLE HELP</span><div className="chat-illustration" aria-hidden="true"><div className="chat-leaf"><Sprout size={31} strokeWidth={1.5} /></div><span className="illustration-star star-one">✧</span><span className="illustration-star star-two">✧</span><div className="chat-bubble"><span /><span /><span /></div></div><h2>いつもの会話が、<br />食事の記録に。</h2><p>ChatGPT と相談しながら、<br />食材や分量を整理できます。</p><a className="button button-dark" href={chatgptConfigured ? chatgptUrl : "/connect"} target={chatgptConfigured ? "_blank" : undefined} rel={chatgptConfigured ? "noopener noreferrer" : undefined}>{chatgptConfigured ? "ChatGPTで食事を入力" : "ChatGPTの使い方"}<ArrowUpRight size={16} /></a><span className="connect-caption">ChatGPTで送信すると、そのまま記録。</span></div>
          <div className="card day-completion"><span className="completion-icon"><CheckCheck size={19} /></span><h3>{mark === 'complete' ? '今日の記録、おつかれさま。' : mark === 'skipped' ? 'この日は食事なし。' : '今日の記録はそろいましたか？'}</h3><p>{mark === 'complete' ? 'あとから追加・編集もできます。' : mark === 'skipped' ? '食事をとらなかった日として記録しています。' : '一日の区切りに、記録を完了できます。'}</p>{mark ? <button className="button button-outline" onClick={() => void setDay(null)} disabled={markBusy}>{markBusy && <Loader2 className="spin" size={15} />}{mark === 'skipped' ? '食事なしの状態を取り消す' : '記録を再開する'}</button> : <><button className="button button-outline" onClick={() => void setDay('complete')} disabled={markBusy || !hasMeals}>{markBusy ? <Loader2 className="spin" size={15} /> : <Check size={15} />}この日の記録を完了</button><button className="skip-button" onClick={() => void setDay('skipped')} disabled={markBusy || hasMeals} title={hasMeals ? '食事が記録されている日は食事なしにできません' : undefined}>この日は食事なし</button></>}</div>
          </aside>
        </div>
        <footer className="page-footer"><span className="footer-brand"><Sprout size={16} /> MealWeave</span><span>食べることを、もっと心地よく。</span><span className="footer-timezone">日付は日本時間（JST）</span></footer>
      </> : !loading && !state && <div className="empty-page"><Sprout size={32} /><h2>食事ノートを準備できませんでした</h2><button className="button button-primary" onClick={() => void refresh()}>もう一度開く</button></div>}
    </main>
    <nav className="mobile-nav" aria-label="モバイルナビゲーション"><a className="active" href="#daily-record"><Utensils size={20} /><span>記録</span></a><button onClick={() => setGoalsOpen(true)} disabled={!state}><Target size={20} /><span>目標</span></button><button className="mobile-add" aria-label="食事を記録する" onClick={() => setMealDialog({ slot: 'breakfast' })} disabled={!state || loading}><Plus size={24} /></button><a href={chatgptConfigured ? chatgptUrl : "/connect"} target={chatgptConfigured ? "_blank" : undefined} rel={chatgptConfigured ? "noopener noreferrer" : undefined} aria-label="ChatGPTで食事を入力"><Sparkles size={20} /><span>ChatGPT</span></a><button onClick={downloadExport} disabled={!state || exportBusy}><ArrowDownToLine size={20} /><span>書き出し</span></button></nav>
    {notice && <div className="toast" role="status"><Check size={17} />{notice}</div>}
    {mealDialog && state && <MealEditor date={date} slot={mealDialog.slot} meal={mealDialog.meal} onClose={() => setMealDialog(null)} onSaved={async (message) => { setMealDialog(null); setNotice(message); await refresh(); }} />}
    {goalsOpen && state && <GoalsEditor goals={state.goals} onClose={() => setGoalsOpen(false)} onSaved={async () => { setGoalsOpen(false); setNotice('栄養の目標を保存しました'); await refresh(); }} />}
  </div>;
}

function MealEditor({ date, slot, meal, onClose, onSaved }: { date: string; slot: MealSlot; meal?: Meal; onClose: () => void; onSaved: (message: string) => Promise<void> }) {
  const [draft, setDraft] = useState<MealInput>(() => meal ? { date: meal.date, slot: meal.slot, title: meal.title, items: meal.items.map(({ foodId, grams, quantityBasis, customFood }) => ({ foodId, grams, quantityBasis, ...(customFood ? { customFood } : {}) })), notes: meal.notes, sourceText: meal.sourceText } : { date, slot, title: '', items: [], notes: '' });
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('すべて');
  const [customOpen, setCustomOpen] = useState(false);
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const requestId = useRef('');
  const inFlight = useRef(false);
  const categories = ['すべて', ...Array.from(new Set(FOODS.map(food => food.category)))];
  const results = FOODS.filter(food => (category === 'すべて' || food.category === category) && [food.name, ...food.aliases].some(name => name.toLocaleLowerCase().includes(query.toLocaleLowerCase().trim())));
  const previewItems = preview ? validateItemInputs(draft.items).map(input => meal?.items.find(old => itemSignature(old) === itemSignature(input)) ?? buildMealItems([input])[0]) : [];
  const previewMeal = { ...draft, items: previewItems } as Meal;
  const summary = summarizeMeals([previewMeal]);
  const updateItem = (index: number, values: Partial<MealItemInput>) => setDraft(old => ({ ...old, items: old.items.map((item, i) => i === index ? { ...item, ...values } : item) }));
  function addFood(foodId: string) { const food = FOODS.find(f => f.id === foodId)!; setDraft(old => ({ ...old, items: [...old.items, { foodId, grams: food.portionGrams ?? 100, quantityBasis: 'estimated' }] })); setError(''); }
  function toPreview() {
    setError('');
    if (!draft.title.trim()) { setError('料理名・食事名を入力してください。'); return; }
    if (!draft.date) { setError('日付を選んでください。'); return; }
    if (!draft.items.length) { setError('食品をひとつ以上追加してください。'); return; }
    if (draft.items.some(item => !Number.isFinite(item.grams) || item.grams <= 0 || item.grams > MAX_GRAMS_PER_ITEM)) { setError('食品の重量を 0 より大きく、5,000 g 以下で入力してください。'); return; }
    try { validateMealInput(draft); } catch (err) { setError(errorMessage(err)); return; }
    setPreview(true);
  }
  async function save() {
    if (inFlight.current) return; inFlight.current = true; setBusy(true); setError('');
    if (!requestId.current) requestId.current = crypto.randomUUID();
    try { await apiFetch(meal ? `/api/meals/${meal.id}` : '/api/meals', { method: meal ? 'PATCH' : 'POST', body: JSON.stringify({ meal: { ...draft, title: draft.title.trim() }, ...(meal ? { revision: meal.revision } : {}), requestId: requestId.current }) }); await onSaved(meal ? '食事の記録を更新しました' : '食事を記録しました'); }
    catch (err) { setError(errorMessage(err)); } finally { inFlight.current = false; setBusy(false); }
  }
  async function deleteMeal() {
    if (!meal || inFlight.current) return; inFlight.current = true; setBusy(true); setError('');
    try { await apiFetch(`/api/meals/${meal.id}`, { method: 'DELETE', body: JSON.stringify({ revision: meal.revision }) }); await onSaved('食事の記録を削除しました'); }
    catch (err) { setError(errorMessage(err)); } finally { inFlight.current = false; setBusy(false); }
  }
  return <Modal title={deleteConfirm ? 'この記録を削除しますか？' : preview ? '保存前に、内容を確認' : meal ? '食事の記録を編集' : '食事を記録する'} eyebrow={deleteConfirm ? 'DELETE RECORD' : preview ? 'CHECK YOUR MEAL' : 'A NOTE FOR YOURSELF'} onClose={onClose} busy={busy} wide={!deleteConfirm}>
    {deleteConfirm ? <><div className="dialog-body"><p>「{meal?.title}」を削除します。この操作は取り消せません。</p>{error && <p className="form-error" role="alert">{error}</p>}</div><div className="dialog-actions"><button className="button button-outline" onClick={() => setDeleteConfirm(false)} disabled={busy}>戻る</button><button className="button button-danger" onClick={() => void deleteMeal()} disabled={busy}>{busy ? <Loader2 className="spin" size={16} /> : <Trash2 size={16} />}削除する</button></div></> : preview ? <>
      <div className="dialog-body preview-body"><div className="preview-header"><span className="preview-slot">{SLOTS.find(s => s.key === draft.slot)?.label}</span><span>{labelDate(draft.date)}</span></div><h3 className="preview-title">{draft.title}</h3><div className="preview-energy"><Flame size={20} /><strong><NutrientValue value={summary.knownCounts.energyKcal ? summary.totals.energyKcal : null} nutrient="energyKcal" /></strong><span>食品成分からの計算値</span></div><div className="preview-nutrients">{NUTRIENT_META.filter(m => m.key !== 'energyKcal').map(meta => <div key={meta.key}><span>{meta.label}</span><strong><NutrientValue value={summary.knownCounts[meta.key] ? summary.totals[meta.key] : null} nutrient={meta.key} /></strong>{summary.knownCounts[meta.key] < summary.itemCount && <small>{summary.knownCounts[meta.key] === 0 ? '不明' : '一部不明'}</small>}</div>)}</div><h4 className="form-section-title">食品・分量・出典</h4><div className="preview-foods">{previewItems.map((item, index) => <div className="preview-food" key={`${item.foodId}-${index}`}><div><strong>{item.foodName}</strong><span>{item.grams} g <span className={`basis-tag ${item.quantityBasis}`}>{item.quantityBasis === 'weighed' ? '実測' : '推定'}</span></span></div><SourceLink source={item.source} /></div>)}</div>{draft.notes && <div className="preview-notes"><span>メモ</span><p>{draft.notes}</p></div>}<p className="preview-disclaimer"><CircleHelp size={14} />栄養値は食品・調理状態や重量によって変わる参考値です。不明な値は「—」で表示します。</p>{error && <p className="form-error" role="alert">{error}</p>}</div><div className="dialog-actions"><button className="button button-outline" onClick={() => { setPreview(false); requestId.current = ''; }} disabled={busy}><ArrowLeft size={15} />編集に戻る</button><button className="button button-primary" onClick={() => void save()} disabled={busy}>{busy ? <Loader2 size={16} className="spin" /> : <Check size={16} />}{busy ? '保存しています…' : '確認して保存する'}</button></div>
    </> : <form noValidate onSubmit={e => { e.preventDefault(); toPreview(); }}><div className="dialog-body editor-body"><div className="form-row"><label className="field">日付<input type="date" min="1900-01-01" max="2199-12-31" value={draft.date} required onChange={e => setDraft({ ...draft, date: e.target.value })} /></label><label className="field">食事区分<select value={draft.slot} onChange={e => setDraft({ ...draft, slot: e.target.value as MealSlot })}>{SLOTS.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}</select></label></div><label className="field">料理名・食事名 <span className="required">必須</span><input value={draft.title} required maxLength={100} placeholder="例：鮭とごはんの朝ごはん" onChange={e => setDraft({ ...draft, title: e.target.value })} /></label><div className="food-picker"><h3 className="form-section-title">食品を追加 <span>{draft.items.length} 品</span></h3><label className="food-search"><Search size={17} /><input value={query} onChange={e => setQuery(e.target.value)} placeholder="食品名で検索（ごはん、卵など）" aria-label="食品を検索" />{query && <button type="button" className="icon-button" onClick={() => setQuery('')} aria-label="検索をクリア"><X size={15} /></button>}</label><div className="food-categories" aria-label="食品カテゴリ">{categories.map(c => <button type="button" aria-pressed={category === c} className={category === c ? 'selected' : ''} key={c} onClick={() => setCategory(c)}>{c}</button>)}</div><div className="food-results">{results.length ? results.map(food => <button className="food-result" type="button" key={food.id} onClick={() => addFood(food.id)}><span><strong>{food.name}</strong><small>{food.category} · 100 g あたり {fmt(food.per100g.energyKcal)} kcal</small></span><Plus size={17} /></button>) : <p className="no-results">該当する食品がありません。別の名前で検索してください。</p>}</div><button className="custom-food-toggle" type="button" onClick={() => setCustomOpen(!customOpen)}><Plus size={14} />食品表示から入力する<span>カタログにない食品</span></button>{customOpen && <FoodLabelEntry onAdd={item => { setDraft(old => ({ ...old, items: [...old.items, item] })); setCustomOpen(false); }} onClose={() => setCustomOpen(false)} />}</div><div className="selected-foods" aria-live="polite">{draft.items.length === 0 ? <p className="selection-empty"><Utensils size={18} />上の一覧から食品を追加しましょう。</p> : draft.items.map((item, index) => { const food = FOODS.find(f => f.id === item.foodId); const foodName = item.customFood?.name ?? food?.name ?? item.foodId; return <div className="selected-food" key={`${item.foodId}-${index}`}><div className="selected-food-top"><strong>{foodName}</strong><button type="button" className="icon-button" aria-label={`${foodName}を除く`} onClick={() => setDraft({ ...draft, items: draft.items.filter((_, i) => i !== index) })}><X size={15} /></button></div><div className="selected-food-fields"><label className="grams-input"><input aria-label={`${foodName}の重量（g）`} type="number" min="0.1" max={MAX_GRAMS_PER_ITEM} step="0.1" required value={Number.isNaN(item.grams) ? '' : item.grams} onChange={e => updateItem(index, { grams: e.target.value === '' ? NaN : Number(e.target.value) })} /><span>g</span></label><div className="basis-control" aria-label={`${foodName}の重量区分`}><button type="button" aria-pressed={item.quantityBasis === 'weighed'} className={item.quantityBasis === 'weighed' ? 'selected' : ''} onClick={() => updateItem(index, { quantityBasis: 'weighed' })}>実測</button><button type="button" aria-pressed={item.quantityBasis === 'estimated'} className={item.quantityBasis === 'estimated' ? 'selected' : ''} onClick={() => updateItem(index, { quantityBasis: 'estimated' })}>推定</button></div>{food?.portionGrams && <button type="button" className="portion-button" onClick={() => updateItem(index, { grams: food.portionGrams!, quantityBasis: 'estimated' })}>{food.portionLabel ?? '目安'} {food.portionGrams} g</button>}</div>{item.customFood && <CustomFoodFields item={item} onChange={values => updateItem(index, values)} />}</div>; })}</div><label className="field notes-field">メモ <span className="optional">任意</span><textarea rows={2} maxLength={2000} placeholder="おいしかったこと、気づいたことなど" value={draft.notes} onChange={e => setDraft({ ...draft, notes: e.target.value })} /></label>{error && <p className="form-error" role="alert">{error}</p>}</div><div className="dialog-actions">{meal ? <button type="button" className="delete-text" onClick={() => setDeleteConfirm(true)}><Trash2 size={15} />削除</button> : <span className="action-hint">保存前に確認できます</span>}<button className="button button-primary" type="submit">内容を確認する<ArrowRight size={16} /></button></div></form>}
  </Modal>;
}

/** Compare validated inputs in a fixed order; an unchanged item keeps its saved source values. */
function itemSignature(item: MealItemInput): string {
  const custom = item.customFood;
  return JSON.stringify([item.foodId, item.grams, item.quantityBasis, custom ? [custom.name, NUTRIENT_META.map(meta => custom.per100g[meta.key]), custom.sourceUrl ?? null] : null]);
}

function CustomFoodFields({ item, onChange }: { item: MealItemInput; onChange: (values: Partial<MealItemInput>) => void }) {
  const custom = item.customFood!;
  return <details className="custom-edit"><summary>食品表示の入力値を編集</summary><label className="field">食品名<input value={custom.name} maxLength={100} required onChange={e => onChange({ customFood: { ...custom, name: e.target.value } })} /></label><span className="custom-edit-caption">100 g あたりの栄養値・空欄は不明</span><div className="custom-nutrient-fields">{NUTRIENT_META.map(meta => <label key={meta.key}><span>{meta.label}</span><div><input type="number" min="0" max={MAX_NUTRIENT_PER100G[meta.key]} step="any" placeholder="不明" value={custom.per100g[meta.key] ?? ''} onChange={e => onChange({ customFood: { ...custom, per100g: { ...custom.per100g, [meta.key]: e.target.value === '' ? null : Number(e.target.value) } } })} aria-label={`100gあたりの${meta.label}を編集`} /><span>{meta.unit}</span></div></label>)}</div><label className="field">出典URL<input type="url" maxLength={2000} value={custom.sourceUrl ?? ''} onChange={e => { const next = { ...custom }; if (e.target.value) next.sourceUrl = e.target.value; else delete next.sourceUrl; onChange({ customFood: next }); }} placeholder="https://..." /></label></details>;
}

function SourceLink({ source }: { source: { name: string; url: string; version?: string } }) {
  const text = `${source.name}${source.version ? ` · ${source.version}` : ''}`;
  return source.url ? <a className="source-link" href={source.url} target="_blank" rel="noreferrer">{text}<ArrowUpRight size={11} /></a> : <span className="source-link source-unlinked">{text} · 出典URLなし</span>;
}

function FoodLabelEntry({ onAdd, onClose }: { onAdd: (item: MealItemInput) => void; onClose: () => void }) {
  const [name, setName] = useState('');
  const [grams, setGrams] = useState('100');
  const [basis, setBasis] = useState<'weighed' | 'estimated'>('estimated');
  const [url, setUrl] = useState('');
  const [values, setValues] = useState<Record<NutrientKey, string>>(() => Object.fromEntries(NUTRIENT_META.map(meta => [meta.key, ''])) as Record<NutrientKey, string>);
  const [error, setError] = useState('');
  function add() {
    const per100g = { ...EMPTY_NUTRIENTS };
    for (const meta of NUTRIENT_META) per100g[meta.key] = values[meta.key] === '' ? null : Number(values[meta.key]);
    const item: MealItemInput = { foodId: 'custom', grams: Number(grams), quantityBasis: basis, customFood: { name, per100g, ...(url.trim() ? { sourceUrl: url.trim() } : {}) } };
    try { const [checked] = validateItemInputs([item]); onAdd(checked); } catch (err) { setError(errorMessage(err)); }
  }
  return <div className="custom-label-form"><div className="custom-label-heading"><h4>食品表示から入力</h4><button type="button" className="icon-button" onClick={onClose} aria-label="食品表示の入力を閉じる"><X size={15} /></button></div><p>パッケージや公式情報の<strong>100 g あたり</strong>の値を入力します。空欄は不明として保存されます。</p><label className="field">食品名<input value={name} maxLength={100} placeholder="例：プロテイン（商品名）" onChange={e => setName(e.target.value)} /></label><div className="custom-nutrient-fields">{NUTRIENT_META.map(meta => <label key={meta.key}><span>{meta.label}</span><div><input type="number" min="0" max={MAX_NUTRIENT_PER100G[meta.key]} step="any" placeholder="不明" value={values[meta.key]} onChange={e => setValues({ ...values, [meta.key]: e.target.value })} aria-label={`100gあたりの${meta.label}`} /><span>{meta.unit}</span></div></label>)}</div><div className="form-row"><label className="field">食べた重量（可食部）<input type="number" min="0.1" max={MAX_GRAMS_PER_ITEM} step="0.1" value={grams} onChange={e => setGrams(e.target.value)} /></label><label className="field">重量の根拠<select value={basis} onChange={e => setBasis(e.target.value as 'weighed' | 'estimated')}><option value="estimated">推定</option><option value="weighed">実測</option></select></label></div><label className="field">出典URL <span className="optional">任意</span><input type="url" maxLength={2000} value={url} placeholder="https://..." onChange={e => setUrl(e.target.value)} /></label><p className="custom-source-note">「ユーザー入力」として、カタログの食品と区別して記録します。</p>{error && <p className="form-error" role="alert">{error}</p>}<button className="button button-outline" type="button" onClick={add}><Plus size={15} />この食品を追加する</button></div>;
}

function GoalsEditor({ goals, onClose, onSaved }: { goals: Nutrients; onClose: () => void; onSaved: () => Promise<void> }) {
  const [values, setValues] = useState<Record<NutrientKey, string>>(() => Object.fromEntries(NUTRIENT_META.map(meta => [meta.key, goals[meta.key] === null ? '' : String(goals[meta.key])])) as Record<NutrientKey, string>);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  async function save(e: React.FormEvent) {
    e.preventDefault(); if (inFlight.current) return; inFlight.current = true; setBusy(true); setError('');
    const next = { ...EMPTY_NUTRIENTS }; NUTRIENT_META.forEach(meta => { next[meta.key] = values[meta.key] === '' ? null : Number(values[meta.key]); });
    try { await apiFetch('/api/goals', { method: 'PUT', body: JSON.stringify(next) }); await onSaved(); }
    catch (err) { setError(errorMessage(err)); } finally { inFlight.current = false; setBusy(false); }
  }
  return <Modal title="あなたの栄養の目標" eyebrow="YOUR PERSONAL GOALS" onClose={onClose} busy={busy}><form onSubmit={save}><div className="dialog-body"><p className="goals-intro">自分で決めた目標値を入力できます。<br />空欄の項目は「未設定」として表示します。</p><div className="goals-fields">{NUTRIENT_META.map(meta => <label className="goal-field" key={meta.key}><span>{meta.label}{meta.key === 'saltG' && <small>一日の上限</small>}</span><div><input type="number" min="0" max={meta.key === 'energyKcal' ? 100000 : 10000} step="any" value={values[meta.key]} onChange={e => setValues({ ...values, [meta.key]: e.target.value })} placeholder="未設定" disabled={busy} /><span>{meta.unit}</span></div></label>)}</div><p className="preview-disclaimer"><CircleHelp size={15} />目標はいつでも変更できます。過去の日も、現在の目標と比較して表示します。</p>{error && <p className="form-error" role="alert">{error}</p>}</div><div className="dialog-actions"><button className="text-button" type="button" onClick={() => setValues(Object.fromEntries(NUTRIENT_META.map(meta => [meta.key, ''])) as Record<NutrientKey, string>)} disabled={busy}>すべて未設定にする</button><button className="button button-primary" disabled={busy}>{busy ? <Loader2 size={16} className="spin" /> : <Check size={16} />}保存する</button></div></form></Modal>;
}
