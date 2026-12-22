import { useCallback, useEffect, useState } from 'react';
import { api, type ProviderListResponse, type ProviderProfilePublic } from '../api.js';
import ProviderCard from './ProviderCard.js';
import ProviderForm from './ProviderForm.js';

/**
 * Settings → AI Providers. All state comes from the authenticated provider API
 * (Postgres-backed); no configuration is stored in the browser and credentials
 * are never sent to the client.
 */
export default function ProvidersSettings() {
  const [data, setData] = useState<ProviderListResponse | null>(null);
  const [error, setError] = useState<{ status?: number; message: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<ProviderProfilePublic | 'new' | null>(null);
  const [reloadNote, setReloadNote] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api.providers.list());
      setError(null);
    } catch (e: any) {
      setData(null);
      setError({ status: e.status, message: e.message });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const guidance = (() => {
    if (!error) return '';
    if (error.status === 503) return 'Provider management is disabled on this server: set OPS_API_TOKEN in the backend environment.';
    if (error.status === 401) return 'Enter the ops token in the header (top right) and press Refresh.';
    return error.message;
  })();

  return (
    <main className="mx-auto max-w-5xl px-4 py-5">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold">Settings</h1>
          <p className="text-sm text-slate-500">AI Providers — configure, test and switch the inference provider and model. Changes apply without a backend restart.</p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => void load()} className="rounded-md border bg-white px-3 py-1.5 text-sm font-medium hover:bg-slate-50">Refresh</button>
          <button onClick={() => setEditing('new')} className="rounded-md bg-emerald-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-800">Add provider</button>
        </div>
      </div>

      {error && (
        <div className="mb-4 rounded-md bg-rose-100 px-3 py-2 text-sm text-rose-800">
          <b>{error.status ? `HTTP ${error.status}` : 'Error'}:</b> {guidance}
        </div>
      )}

      {loading && !data && <p className="text-sm text-slate-400">Loading providers…</p>}

      {data && (
        <>
          <section className="mb-4 rounded-xl bg-white p-4 shadow-sm">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-400">Active inference</h2>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              {data.activeProfile ? (
                <>
                  <span className="text-lg font-bold">{data.activeProfile.name}</span>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium">{data.activeProfile.type}</span>
                  <span className="font-mono text-sm text-slate-600">{data.active.model || data.activeProfile.model}</span>
                </>
              ) : (
                <span className="text-slate-600">Environment default (NVIDIA NIM from backend configuration)</span>
              )}
              <button
                onClick={() => void (async () => {
                  try { const r = await api.providers.reload(); setReloadNote(r.note); } catch (e: any) { setError({ status: e.status, message: e.message }); }
                })()}
                className="ml-auto rounded-md border px-2.5 py-1 text-xs font-medium hover:bg-slate-50"
              >Reload provider cache</button>
            </div>
            {reloadNote && <p className="mt-1 text-xs text-slate-400">{reloadNote}</p>}
            <p className="mt-1 text-xs text-slate-400">Manual switching only — no automatic failover. Every instance re-reads this setting from the database (≤5 s).</p>
          </section>

          {editing && (
            <div className="mb-4">
              <ProviderForm
                initial={editing === 'new' ? undefined : editing}
                onSaved={() => { setEditing(null); void load(); }}
                onCancel={() => setEditing(null)}
              />
            </div>
          )}

          <section className="space-y-3">
            {data.profiles.map((p) => (
              <ProviderCard
                key={p.id}
                profile={p}
                isActive={data.active.profileId === p.id}
                activeModel={data.active.model}
                onChanged={() => void load()}
                onEdit={() => setEditing(p)}
              />
            ))}
            {data.profiles.length === 0 && (
              <p className="rounded-xl bg-white p-6 text-center text-sm text-slate-400 shadow-sm">No provider profiles yet. Add LM Studio or NVIDIA NIM to get started.</p>
            )}
          </section>
        </>
      )}
    </main>
  );
}
