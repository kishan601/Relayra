import { useCallback, useEffect, useState } from 'react';
import { api, type ProviderListResponse, type ProviderProfilePublic } from '../api.js';
import ProviderCard from './ProviderCard.js';
import ProviderForm from './ProviderForm.js';

/**
 * Settings → AI Providers. All state comes from the authenticated provider API
 * (Postgres-backed); no configuration is stored in the browser and credentials
 * are never sent to the client.
 */
export default function ProvidersSettings({ manualProviderManagementEnabled }: { manualProviderManagementEnabled: boolean }) {
  const controlsDisabled = !manualProviderManagementEnabled;
  const [data, setData] = useState<ProviderListResponse | null>(null);
  const [error, setError] = useState<{ status?: number; message: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<ProviderProfilePublic | 'new' | null>(null);
  const [reloadNote, setReloadNote] = useState('');
  const [tipHover, setTipHover] = useState(false);
  const [tipPinned, setTipPinned] = useState(false);
  const tipVisible = tipHover || tipPinned;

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
    if (error.status === 503) {
      return 'Manual configuration is intentionally operator-only on this deployment. OPS_API_TOKEN is not configured in the backend, so AI provider management is disabled — this is not an application failure. Evaluator endpoints and other application functionality remain available. To enable provider management, set OPS_API_TOKEN in the backend .env, restart the backend, and enter the same token in the header Ops token field.';
    }
    if (error.status === 401) {
      return 'Incorrect or missing Ops token. Enter the matching OPS_API_TOKEN in the header Ops token field (top right) and press Refresh.';
    }
    return error.message;
  })();

  return (
    <main className="mx-auto max-w-5xl px-4 py-5">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold">Settings</h1>
            <button
              type="button"
              aria-label="About AI Provider management"
              aria-expanded={tipVisible}
              aria-controls="settings-ops-tip"
              onMouseEnter={() => setTipHover(true)}
              onMouseLeave={() => setTipHover(false)}
              onFocus={() => setTipHover(true)}
              onBlur={() => setTipHover(false)}
              onClick={() => setTipPinned((v) => !v)}
              onKeyDown={(e) => { if (e.key === 'Escape') { setTipPinned(false); setTipHover(false); } }}
              className="flex h-5 w-5 items-center justify-center rounded-full border border-slate-300 bg-white text-[11px] font-semibold text-slate-600 hover:border-emerald-500 hover:text-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >?</button>
          </div>
          <p className="text-sm text-slate-500">AI Providers — configure, test and switch the inference provider and model. Changes apply without a backend restart.</p>
          {tipVisible && (
            <p id="settings-ops-tip" role="note" className="mt-2 max-w-xl rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
              Manual configuration required. AI Provider management requires an operator-configured Ops token. This feature is intentionally not enabled on the public evaluation deployment.
            </p>
          )}
        </div>
        <div className="flex gap-2">
          <button onClick={() => void load()} className="rounded-md border bg-white px-3 py-1.5 text-sm font-medium hover:bg-slate-50">Refresh</button>
          <button disabled={controlsDisabled} onClick={() => setEditing('new')} className="rounded-md bg-emerald-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-emerald-700">Add provider</button>
        </div>
      </div>

      {controlsDisabled && (
        <div className="mb-4 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-3 text-sm text-emerald-900">
          <p><b>Manual setup required:</b> {guidance || 'Manual AI Provider management is disabled on this server (OPS_API_TOKEN was not configured at startup). Default AI automation and evaluator endpoints remain available.'}</p>
          <ol className="mt-2 list-decimal space-y-0.5 pl-5 text-xs">
            <li>Clone the Relayra repository.</li>
            <li>Set <code>OPS_API_TOKEN</code> in the backend&apos;s local <code>.env</code>.</li>
            <li>Restart the backend so the startup capability gate enables management.</li>
            <li>Enter the same token in the frontend <b>Ops token</b> field.</li>
            <li>Configure and test an AI provider (NVIDIA NIM or LM Studio).</li>
            <li>Activate the provider to start AI automation.</li>
          </ol>
        </div>
      )}
      {error && !(controlsDisabled && error.status === 503) && (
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
                disabled={controlsDisabled}
                className="ml-auto rounded-md border px-2.5 py-1 text-xs font-medium hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-white"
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
                controlsDisabled={controlsDisabled}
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
