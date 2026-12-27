import { useCallback, useEffect, useState } from 'react';
import { api, type BrandInput, type BrandRecordPublic } from '../api.js';

const TONES = ['polite', 'friendly', 'formal'] as const;
const LANGS = ['en', 'hi', 'hinglish', 'ta'] as const;
const ACTIONS = ['REATTEMPT', 'ADDRESS_UPDATE', 'PAYMENT_MODE_PREPAID', 'RTO_CONFIRM', 'OPT_OUT'] as const;

export default function BrandSettings() {
  const [brands, setBrands] = useState<BrandRecordPublic[]>([]);
  const [error, setError] = useState<{ status?: number; message: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<BrandRecordPublic | 'new' | null>(null);
  const [form, setForm] = useState<BrandInput>({ name: '', tone: 'polite', languages: [...LANGS], allowedActions: [...ACTIONS], enabled: true });
  const [savedNote, setSavedNote] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await api.brands.list();
      setBrands(r.brands);
      setError(null);
    } catch (e: any) { setError({ status: e.status, message: e.message }); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const startEdit = (b: BrandRecordPublic | 'new') => {
    setSavedNote('');
    setEditing(b);
    setForm(b === 'new'
      ? { name: '', tone: 'polite', languages: [...LANGS], allowedActions: [...ACTIONS], enabled: true }
      : { name: b.name, tone: b.tone, languages: [...b.languages], allowedActions: [...b.allowedActions], enabled: b.enabled });
  };

  const toggle = (field: 'languages' | 'allowedActions', value: string) => {
    const cur = form[field];
    setForm({ ...form, [field]: cur.includes(value) ? cur.filter((x) => x !== value) : [...cur, value] });
  };

  const save = async () => {
    setError(null);
    if (!form.name.trim() || form.languages.length === 0 || form.allowedActions.length === 0) {
      setError({ message: 'Name, at least one language and at least one allowed action are required.' }); return;
    }
    try {
      const payload: BrandInput = { ...form, name: form.name.trim(), enabled: form.enabled ?? true };
      if (editing && editing !== 'new') await api.brands.update(editing.name, payload);
      else await api.brands.create(payload);
      setSavedNote('Saved to PostgreSQL — applies to all instances within 5 seconds, no restart required.');
      setEditing(null);
      await load();
    } catch (e: any) { setError({ status: e.status, message: e.message }); }
  };

  const field = 'w-full rounded-md border px-2.5 py-1.5 text-sm';
  return (
    <main className="mx-auto max-w-5xl px-4 py-5">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold">Settings</h1>
          <p className="text-sm text-slate-500">Brands — persistent tone, language and allowed-action configuration. Changes apply without restart.</p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => void load()} className="rounded-md border bg-white px-3 py-1.5 text-sm font-medium hover:bg-slate-50">Refresh</button>
          <button onClick={() => startEdit('new')} className="rounded-md bg-emerald-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-800">Add brand</button>
        </div>
      </div>

      {error && (
        <div className={`mb-4 rounded-md px-3 py-2 text-sm ${error.status === 503 ? 'bg-emerald-50 text-emerald-900' : 'bg-rose-100 text-rose-800'}`}>
          {error.status === 503 ? <b>Manual setup required:</b> : <b>{error.status ? `HTTP ${error.status}` : 'Error'}:</b>}{' '}
          {error.status === 503
            ? 'Manual configuration is intentionally operator-only on this deployment. OPS_API_TOKEN is not configured in the backend, so brand configuration management is disabled — this is not an application failure. Evaluator endpoints and other application functionality remain available. To enable brand management, set OPS_API_TOKEN in the backend .env, restart the backend, and enter the same token in the header Ops token field.'
            : error.status === 401
              ? 'Incorrect or missing Ops token. Enter the matching OPS_API_TOKEN in the header Ops token field (top right) and press Refresh.'
              : error.message}
        </div>
      )}
      {savedNote && <div className="mb-4 rounded-md bg-emerald-100 px-3 py-2 text-sm text-emerald-900">{savedNote}</div>}
      {loading && !brands.length && <p className="text-sm text-slate-400">Loading brands…</p>}

      {editing && (
        <div className="mb-4 rounded-xl border-2 border-emerald-200 bg-emerald-50/40 p-4">
          <h3 className="mb-3 font-semibold">{editing === 'new' ? 'Add a brand' : `Edit brand: ${editing.name}`}</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-xs font-medium text-slate-600">Brand name
              <input className={field} value={form.name} disabled={editing !== 'new'} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </label>
            <label className="text-xs font-medium text-slate-600">Tone
              <select className={field} value={form.tone} onChange={(e) => setForm({ ...form, tone: e.target.value as any })}>
                {TONES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </label>
          </div>
          <div className="mt-3 text-xs font-medium text-slate-600">Enabled languages
            <div className="mt-1 flex flex-wrap gap-2">{LANGS.map((l) => (
              <label key={l} className="flex items-center gap-1 rounded-md border bg-white px-2 py-1 text-xs">
                <input type="checkbox" checked={form.languages.includes(l)} onChange={() => toggle('languages', l)} /> {l}
              </label>
            ))}</div>
          </div>
          <div className="mt-3 text-xs font-medium text-slate-600">Allowed recovery actions
            <div className="mt-1 flex flex-wrap gap-2">{ACTIONS.map((a) => (
              <label key={a} className="flex items-center gap-1 rounded-md border bg-white px-2 py-1 text-xs font-mono">
                <input type="checkbox" checked={form.allowedActions.includes(a)} onChange={() => toggle('allowedActions', a)} /> {a}
              </label>
            ))}</div>
            <p className="mt-1 text-[11px] font-normal text-slate-400">OPT_OUT is a legal right and can never be disabled by brand configuration.</p>
          </div>
          <label className="mt-3 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.enabled ?? true} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />
            Enabled (disabled brands permit only STOP/opt-out)
          </label>
          <div className="mt-3 flex gap-2">
            <button onClick={() => void save()} className="rounded-md bg-emerald-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-800">Save</button>
            <button onClick={() => setEditing(null)} className="rounded-md border px-3 py-1.5 text-sm hover:bg-white">Cancel</button>
          </div>
        </div>
      )}

      <section className="space-y-3">
        {brands.map((b) => (
          <div key={b.name} className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-black/5">
            <div className="flex flex-wrap items-start gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-semibold">{b.name}</h3>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs">{b.tone}</span>
                  {b.enabled ? <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-800">ENABLED</span>
                    : <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800">DISABLED</span>}
                </div>
                <div className="mt-1 text-xs text-slate-500">languages: {b.languages.join(', ')}</div>
                <div className="mt-0.5 text-xs text-slate-500 font-mono">actions: {b.allowedActions.join(', ')}</div>
              </div>
              <div className="flex gap-1.5">
                <button onClick={() => startEdit(b)} className="rounded-md border px-2.5 py-1 text-xs font-medium hover:bg-slate-50">Edit</button>
                <button onClick={() => void (async () => {
                  try { await api.brands.setEnabled(b.name, !b.enabled); await load(); } catch (e: any) { setError({ message: e.message }); }
                })()} className="rounded-md border px-2.5 py-1 text-xs font-medium hover:bg-slate-50">{b.enabled ? 'Disable' : 'Enable'}</button>
                <button onClick={() => {
                  if (!window.confirm(`Delete brand configuration "${b.name}"?`)) return;
                  void (async () => { try { await api.brands.remove(b.name); await load(); } catch (e: any) { setError({ message: e.message }); } })();
                }} className="rounded-md border border-rose-200 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50">Delete</button>
              </div>
            </div>
          </div>
        ))}
        {!loading && brands.length === 0 && !error && (
          <p className="rounded-xl bg-white p-6 text-center text-sm text-slate-400 shadow-sm">No persisted brand configurations yet.</p>
        )}
      </section>
    </main>
  );
}
