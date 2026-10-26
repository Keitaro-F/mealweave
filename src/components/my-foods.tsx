'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, Loader2, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { apiFetch } from '@/client/api';
import { myFoodToMealItem, validateMyFoodInput } from '@/domain';
import { NUTRIENT_META } from '@/domain/nutrition';
import { MAX_GRAMS_PER_ITEM } from '@/domain/validation';
import type { MealItemInput, MyFood, MyFoodInput, NutrientKey, Nutrients } from '@/domain/types';

const message = (error: unknown) => error instanceof Error ? error.message : '処理できませんでした。もう一度お試しください。';
const numberLabel = (value: number | null) => value === null ? '—' : value.toLocaleString('ja-JP', { maximumFractionDigits: 1 });
const foodMatches = (food: MyFood, query: string) => [food.name, ...food.aliases].some(value => value.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));

function useMyFoods() {
  const [foods, setFoods] = useState<MyFood[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const sequence = useRef(0);
  async function load() {
    const request = ++sequence.current;
    setLoading(true); setError('');
    try { const result = await apiFetch<{ foods: MyFood[] }>('/api/my-foods'); if (request === sequence.current) setFoods(result.foods); }
    catch (err) { if (request === sequence.current) setError(message(err)); }
    finally { if (request === sequence.current) setLoading(false); }
  }
  useEffect(() => { void load(); return () => { sequence.current += 1; }; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return { foods, setFoods, loading, error, load };
}

export function MyFoodPicker({ query, hidden, onAdd }: { query: string; hidden: boolean; onAdd: (item: MealItemInput) => void }) {
  const { foods, loading, error, load } = useMyFoods();
  const results = foods.filter(food => foodMatches(food, query));
  return <div hidden={hidden} className="my-food-picker">
    <div className="food-results">
      {loading ? <p className="no-results" role="status"><Loader2 size={15} className="spin" /> マイ食品を読み込んでいます…</p> : error ? <div className="my-food-load-error"><p role="alert">{error}</p><button type="button" className="text-button" onClick={() => void load()}>再読み込み</button></div> : results.length ? results.map(food => <button type="button" className="food-result" key={food.id} onClick={() => onAdd(myFoodToMealItem(food))}><span className="food-result-label"><strong>{food.name}</strong><small>{food.portionLabel}（{food.portionGrams} g） · {numberLabel(food.per100g.energyKcal === null ? null : food.per100g.energyKcal * food.portionGrams / 100)} kcal</small>{food.aliases.length > 0 && <small>{food.aliases.join('、')}</small>}</span><span className="food-result-add"><Plus size={16} aria-hidden="true" />追加</span></button>) : <p className="no-results">{foods.length ? '該当するマイ食品がありません。' : 'マイ食品はまだありません。上部の「マイ食品」から登録できます。'}</p>}
    </div>
    <p className="my-food-caption">登録した1回量を追加します。追加後に重量を変更できます。</p>
  </div>;
}

export function MyFoodsManager({ onBusyChange, onSaved }: { onBusyChange: (busy: boolean) => void; onSaved: (notice: string) => void }) {
  const { foods, setFoods, loading, error, load } = useMyFoods();
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<MyFood | null | undefined>(undefined);
  const [deleting, setDeleting] = useState<MyFood | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const inFlight = useRef(false);
  const request = useRef({ signature: '', id: '' });
  function changeBusy(next: boolean) { inFlight.current = next; setBusy(next); onBusyChange(next); }
  async function save(food: MyFoodInput) {
    if (inFlight.current) return;
    changeBusy(true); setActionError('');
    const signature = JSON.stringify({ id: editing?.id, revision: editing?.revision, food });
    if (request.current.signature !== signature) request.current = { signature, id: crypto.randomUUID() };
    try {
      const saved = await apiFetch<MyFood>(editing ? `/api/my-foods/${editing.id}` : '/api/my-foods', { method: editing ? 'PATCH' : 'POST', body: JSON.stringify({ food, ...(editing ? { revision: editing.revision } : {}), requestId: request.current.id }) });
      setFoods(old => editing ? old.map(item => item.id === saved.id ? saved : item) : [...old.filter(item => item.id !== saved.id), saved]);
      setEditing(undefined); request.current = { signature: '', id: '' }; const text = editing ? 'マイ食品を更新しました' : 'マイ食品を登録しました'; setNotice(text); onSaved(text);
    } catch (err) { setActionError(message(err)); } finally { changeBusy(false); }
  }
  async function remove() {
    if (!deleting || inFlight.current) return;
    changeBusy(true); setActionError('');
    try { await apiFetch(`/api/my-foods/${deleting.id}`, { method: 'DELETE', body: JSON.stringify({ revision: deleting.revision }) }); setFoods(old => old.filter(item => item.id !== deleting.id)); setDeleting(null); setNotice('マイ食品を削除しました'); onSaved('マイ食品を削除しました'); }
    catch (err) { setActionError(message(err)); } finally { changeBusy(false); }
  }
  if (deleting) return <><div className="dialog-body"><h3 className="my-food-subheading">このマイ食品を削除しますか？</h3><p>「{deleting.name}」を削除します。過去の食事記録は変わりません。</p>{actionError && <p className="form-error" role="alert">{actionError}</p>}</div><div className="dialog-actions"><button type="button" className="button button-outline" disabled={busy} onClick={() => { setDeleting(null); setActionError(''); }}>戻る</button><button type="button" className="button button-danger" disabled={busy} onClick={() => void remove()}>{busy ? <Loader2 size={16} className="spin" /> : <Trash2 size={16} />}削除する</button></div></>;
  if (editing !== undefined) return <MyFoodEditor food={editing} busy={busy} error={actionError} onBack={() => { setEditing(undefined); setActionError(''); }} onSave={save} />;
  const results = foods.filter(food => foodMatches(food, query));
  return <><div className="dialog-body my-food-manager"><p className="my-food-intro">よく食べる食品と1回量を保存できます。登録だけでは、その日の食事に追加されません。</p><div className="my-food-toolbar"><label className="food-search"><Search size={17} /><input aria-label="マイ食品を検索" placeholder="商品名・呼び名で検索" value={query} onChange={e => setQuery(e.target.value)} /></label><button type="button" className="button button-primary" onClick={() => { setEditing(null); setActionError(''); }}><Plus size={16} />登録</button></div>
    {notice && <p className="my-food-notice" role="status"><Check size={15} />{notice}</p>}
    {loading ? <p className="my-food-empty" role="status"><Loader2 className="spin" size={18} />読み込んでいます…</p> : error ? <div className="my-food-load-error"><p role="alert">{error}</p><button type="button" className="text-button" onClick={() => void load()}>再読み込み</button></div> : results.length ? <div className="my-food-list">{results.map(food => <article className="my-food-row" key={food.id}><div><h3>{food.name}</h3>{food.aliases.length > 0 && <p>{food.aliases.join('、')}</p>}<span>{food.portionLabel}（{food.portionGrams} g） · {numberLabel(food.per100g.energyKcal === null ? null : food.per100g.energyKcal * food.portionGrams / 100)} kcal</span></div><div className="my-food-row-actions"><button type="button" className="icon-button" aria-label={`${food.name}を編集`} onClick={() => { setEditing(food); setActionError(''); }}><Pencil size={16} /></button><button type="button" className="icon-button" aria-label={`${food.name}を削除`} onClick={() => { setDeleting(food); setActionError(''); }}><Trash2 size={16} /></button></div></article>)}</div> : <p className="my-food-empty">{foods.length ? '該当するマイ食品がありません。' : 'マイ食品はまだ登録されていません。'}</p>}
    <p className="my-food-caption">更新・削除しても、過去の食事に保存した食品の名前や栄養値は変わりません。</p></div></>;
}

function MyFoodEditor({ food, busy, error, onBack, onSave }: { food: MyFood | null; busy: boolean; error: string; onBack: () => void; onSave: (food: MyFoodInput) => Promise<void> }) {
  const [name, setName] = useState(food?.name ?? '');
  const [aliases, setAliases] = useState(food?.aliases.join('、') ?? '');
  const [grams, setGrams] = useState(String(food?.portionGrams ?? 30));
  const [portionLabel, setPortionLabel] = useState(food?.portionLabel ?? '1杯');
  const [sourceUrl, setSourceUrl] = useState(food?.sourceUrl ?? '');
  const [notes, setNotes] = useState(food?.notes ?? '');
  const [values, setValues] = useState<Record<NutrientKey, string>>(() => Object.fromEntries(NUTRIENT_META.map(meta => [meta.key, food?.per100g[meta.key] === null || !food ? '' : String(Number((food.per100g[meta.key]! * food.portionGrams / 100).toFixed(10)))])) as Record<NutrientKey, string>);
  const [inputError, setInputError] = useState('');
  function submit(e: React.FormEvent) {
    e.preventDefault(); if (busy) return; setInputError('');
    const portionGrams = Number(grams);
    if (!grams.trim() || !Number.isFinite(portionGrams) || portionGrams <= 0 || portionGrams > MAX_GRAMS_PER_ITEM) { setInputError('1回量を0より大きく、5,000 g 以下で入力してください。'); return; }
    const per100g = Object.fromEntries(NUTRIENT_META.map(meta => [meta.key, values[meta.key].trim() === '' ? null : Number(values[meta.key]) * 100 / portionGrams])) as Nutrients;
    try { const checked = validateMyFoodInput({ name, aliases: aliases.split(/[、,;；\n]/).map(value => value.trim()).filter(Boolean), per100g, portionGrams, portionLabel, ...(sourceUrl.trim() ? { sourceUrl: sourceUrl.trim() } : {}), notes }); void onSave(checked); }
    catch (err) { setInputError(message(err)); }
  }
  return <form noValidate onSubmit={submit}><div className="dialog-body my-food-editor"><h3 className="my-food-subheading">{food ? 'マイ食品を編集' : 'マイ食品を登録'}</h3><p className="my-food-intro">食品を登録しても、食事記録は増えません。食事の入力時に選んで追加できます。</p><fieldset disabled={busy}><label className="field">商品名・味 <span className="required">必須</span><input value={name} maxLength={100} placeholder="例：プロテイン チョコ味" onChange={e => setName(e.target.value)} /></label><label className="field">呼び名 <span className="optional">任意・「、」で区切る</span><input value={aliases} maxLength={1000} placeholder="例：いつものプロテイン、朝のプロテイン" onChange={e => setAliases(e.target.value)} /></label><div className="form-row"><label className="field">1回量（g）<input type="number" min="0.1" max={MAX_GRAMS_PER_ITEM} step="any" value={grams} onChange={e => setGrams(e.target.value)} /></label><label className="field">1回量の呼称<input value={portionLabel} maxLength={30} placeholder="例：1杯、1本" onChange={e => setPortionLabel(e.target.value)} /></label></div><h4 className="form-section-title">1回量あたりの栄養値</h4><p className="my-food-caption my-food-nutrient-note">上の1回量に含まれる値を入力します。空欄は不明として保存します。</p><div className="custom-nutrient-fields">{NUTRIENT_META.map(meta => <label key={meta.key}><span>{meta.label}</span><div><input type="number" min="0" step="any" inputMode="decimal" value={values[meta.key]} placeholder="不明" aria-label={`1回量あたりの${meta.label}`} onChange={e => setValues(old => ({ ...old, [meta.key]: e.target.value }))} /><span>{meta.unit}</span></div></label>)}</div><label className="field">出典URL <span className="optional">任意</span><input type="url" value={sourceUrl} maxLength={2000} placeholder="https://..." onChange={e => setSourceUrl(e.target.value)} /></label><label className="field">メモ <span className="optional">任意</span><textarea value={notes} maxLength={1000} rows={2} onChange={e => setNotes(e.target.value)} /></label></fieldset>{(inputError || error) && <p className="form-error" role="alert">{inputError || error}</p>}</div><div className="dialog-actions"><button type="button" className="button button-outline" onClick={onBack} disabled={busy}><ArrowLeft size={15} />一覧に戻る</button><button type="submit" className="button button-primary" disabled={busy}>{busy ? <Loader2 size={16} className="spin" /> : <Check size={16} />}{busy ? '保存しています…' : food ? '更新する' : '登録する'}</button></div></form>;
}
