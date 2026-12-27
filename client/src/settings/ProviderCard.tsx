import { useState } from 'react';
import { api, type ProviderDiagnostics, type ProviderProfilePublic } from '../api.js';

const TYPE_LABEL: Record<string, string> = { nvidia: 'NVIDIA NIM', lmstudio: 'LM Studio', custom: 'Custom API' };

export default function ProviderCard({ profile, isActive, activeModel, onChanged, onEdit, controlsDisabled = false }: {
  profile: ProviderProfilePublic;
  isActive: boolean;
  activeModel: string | null;
  onChanged: () => void;
  onEdit: () => void;
  controlsDisabled?: boolean;
}) {
  const [diag, setDiag] = useState<ProviderDiagnostics | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [modelChoice, setModelChoice] = useState(isActive ? activeModel || profile.model : profile.model);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label); setError('');
    try { await fn(); } catch (e: any) { setError(e.message); } finally { setBusy(null); }
  };

  const test = () => run('test', async () => {
    const d = await api.providers.test(profile.id);
    setDiag(d); setModels(d.models);
  });
  const activate = () => run('activate', async () => {
    await api.providers.activate(profile.id, modelChoice !== profile.model ? modelChoice : undefined);
    onChanged();
  });
  const toggle = () => run('toggle', async () => {
    await api.providers.update(profile.id, {
      name: profile.name, type: profile.type, baseUrl: profile.baseUrl, model: profile.model,
      fallbackModel: profile.fallbackModel || undefined, enabled: !profile.enabled,
    });
    onChanged();
  });
  const remove = () => {
    if (!window.confirm(`Delete provider profile "${profile.name}"?`)) return;
    void run('delete', async () => { await api.providers.remove(profile.id); onChanged(); });
  };

  const chip = (text: string, good: boolean | null) =>
    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${good === null ? 'bg-slate-100 text-slate-600' : good ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>{text}</span>;

  return (
    <div className={`rounded-xl bg-white p-4 shadow-sm ring-1 ${isActive ? 'ring-2 ring-emerald-500' : 'ring-black/5'}`}>
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="truncate font-semibold">{profile.name}</h3>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">{TYPE_LABEL[profile.type] || profile.type}</span>
            {isActive && <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-xs font-bold text-white">ACTIVE</span>}
            {!profile.enabled && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">DISABLED</span>}
            {profile.hasApiKey && <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700">credential stored</span>}
          </div>
          <div className="mt-1 truncate font-mono text-xs text-slate-500">{profile.baseUrl}</div>
          <div className="mt-0.5 text-xs text-slate-500">
            model <span className="font-mono">{isActive && activeModel ? activeModel : profile.model}</span>
            {profile.fallbackModel ? <> · fallback <span className="font-mono">{profile.fallbackModel}</span></> : null}
            {' · '}capabilities: JSON {profile.capabilities.structuredJson ? '✓' : '–'}, tools {profile.capabilities.tools ? '✓' : '–'}, streaming {profile.capabilities.streaming ? '✓' : '–'}
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button disabled={controlsDisabled || !!busy} onClick={test} className="rounded-md border px-2.5 py-1 text-xs font-medium hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40">{busy === 'test' ? 'Testing…' : 'Test connection'}</button>
          <button disabled={controlsDisabled || !!busy || !profile.enabled} onClick={activate} className="rounded-md bg-emerald-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-40">{busy === 'activate' ? 'Activating…' : isActive ? 'Re-activate' : 'Activate'}</button>
          <button disabled={controlsDisabled || !!busy} onClick={onEdit} className="rounded-md border px-2.5 py-1 text-xs font-medium hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40">Edit</button>
          <button disabled={controlsDisabled || !!busy} onClick={toggle} className="rounded-md border px-2.5 py-1 text-xs font-medium hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40">{profile.enabled ? 'Disable' : 'Enable'}</button>
          <button disabled={controlsDisabled || !!busy} onClick={remove} className="rounded-md border border-rose-200 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-40">Delete</button>
        </div>
      </div>

      {(models.length > 0 || diag) && (
        <div className="mt-3 rounded-lg bg-slate-50 p-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-slate-600">Diagnostics</span>
            {diag && <>
              {chip(`reachable: ${diag.reachable}`, diag.reachable)}
              {chip(`inference: ${diag.inferenceOk}`, diag.inferenceOk)}
              {chip(`${diag.latencyMs} ms`, null)}
              {diag.modelAvailable !== null && chip(`model available: ${diag.modelAvailable}`, diag.modelAvailable)}
            </>}
          </div>
          {models.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
              <span className="text-slate-500">Discovered models:</span>
              <select disabled={controlsDisabled} value={modelChoice} onChange={(e) => setModelChoice(e.target.value)} className="rounded-md border px-2 py-1 font-mono text-xs disabled:cursor-not-allowed disabled:opacity-40">
                {models.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
              <span className="text-slate-400">(select, then Activate to switch model)</span>
            </div>
          )}
          {diag?.error && <div className="mt-2 rounded-md bg-rose-100 px-2 py-1 text-xs text-rose-800">{diag.errorClass ? `[${diag.errorClass}] ` : ''}{diag.error}</div>}
        </div>
      )}
      {error && <p className="mt-2 rounded-md bg-rose-100 px-2.5 py-1.5 text-sm text-rose-800">{error}</p>}
    </div>
  );
}
