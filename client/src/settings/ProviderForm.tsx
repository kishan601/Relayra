import { useState } from 'react';
import { api, type ProviderInput, type ProviderProfilePublic } from '../api.js';

const TYPE_DEFAULTS: Record<'nvidia' | 'lmstudio' | 'custom', string> = {
  nvidia: 'https://integrate.api.nvidia.com/v1',
  lmstudio: 'http://127.0.0.1:1234/v1',
  custom: 'https://',
};

/**
 * Create/edit a provider profile. Credentials are write-only: the stored key is
 * never loaded into the form, and is only replaced when the user types a new one.
 */
export default function ProviderForm({ initial, onSaved, onCancel }: {
  initial?: ProviderProfilePublic;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initial?.name || '');
  const [type, setType] = useState<'nvidia' | 'lmstudio' | 'custom'>(initial?.type || 'lmstudio');
  const [baseUrl, setBaseUrl] = useState(initial?.baseUrl || TYPE_DEFAULTS.lmstudio);
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState(initial?.model || '');
  const [fallbackModel, setFallbackModel] = useState(initial?.fallbackModel || '');
  const [enabled, setEnabled] = useState(initial?.enabled ?? true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const changeType = (t: 'nvidia' | 'lmstudio' | 'custom') => {
    setType(t);
    if (!baseUrl || Object.values(TYPE_DEFAULTS).includes(baseUrl)) setBaseUrl(TYPE_DEFAULTS[t]);
  };

  const submit = async () => {
    setError('');
    if (!name.trim() || !model.trim() || !baseUrl.trim()) { setError('Name, base URL and model are required.'); return; }
    const input: ProviderInput = {
      name: name.trim(), type, baseUrl: baseUrl.trim(), model: model.trim(), enabled,
      ...(fallbackModel.trim() ? { fallbackModel: fallbackModel.trim() } : {}),
      ...(apiKey ? { apiKey } : {}), // omit on edit = keep the stored credential
    };
    setSaving(true);
    try {
      if (initial) await api.providers.update(initial.id, input);
      else await api.providers.create(input);
      setApiKey(''); // never keep the credential in component state after save
      onSaved();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const field = 'w-full rounded-md border px-2.5 py-1.5 text-sm';
  return (
    <div className="rounded-xl border-2 border-emerald-200 bg-emerald-50/40 p-4">
      <h3 className="mb-3 font-semibold">{initial ? `Edit provider: ${initial.name}` : 'Add a provider profile'}</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs font-medium text-slate-600">Profile name
          <input className={field} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Local Testing" />
        </label>
        <label className="text-xs font-medium text-slate-600">Provider type
          <select className={field} value={type} onChange={(e) => changeType(e.target.value as any)}>
            <option value="lmstudio">LM Studio (local OpenAI-compatible)</option>
            <option value="nvidia">NVIDIA NIM</option>
            <option value="custom">Custom OpenAI-compatible API</option>
          </select>
        </label>
        <label className="text-xs font-medium text-slate-600 sm:col-span-2">Base URL
          <input className={`${field} font-mono`} value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="http://127.0.0.1:1234/v1" />
        </label>
        <label className="text-xs font-medium text-slate-600">API key
          <input className={field} type="password" autoComplete="new-password" value={apiKey} onChange={(e) => setApiKey(e.target.value)}
            placeholder={initial?.hasApiKey ? 'stored - leave blank to keep' : 'optional for LM Studio'} />
          {initial?.hasApiKey && <span className="mt-0.5 block text-[11px] font-normal text-slate-400">A credential is stored. Typing a value replaces it; leaving it blank preserves it.</span>}
        </label>
        <label className="text-xs font-medium text-slate-600">Model
          <input className={`${field} font-mono`} value={model} onChange={(e) => setModel(e.target.value)} placeholder="e.g. qwen/qwen3-vl-4b" />
          <span className="mt-0.5 block text-[11px] font-normal text-slate-400">Any identifier can be registered manually; discovered models can be selected after a connection test.</span>
        </label>
        <label className="text-xs font-medium text-slate-600">Fallback model (optional)
          <input className={`${field} font-mono`} value={fallbackModel} onChange={(e) => setFallbackModel(e.target.value)} />
        </label>
        <label className="mt-1 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          Enabled (disabled profiles cannot be activated)
        </label>
      </div>
      {error && <p className="mt-3 rounded-md bg-rose-100 px-2.5 py-1.5 text-sm text-rose-800">{error}</p>}
      <div className="mt-3 flex gap-2">
        <button disabled={saving} onClick={() => void submit()}
          className="rounded-md bg-emerald-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-800 disabled:opacity-50">
          {saving ? 'Saving…' : initial ? 'Save changes' : 'Create profile'}
        </button>
        <button onClick={onCancel} className="rounded-md border px-3 py-1.5 text-sm hover:bg-white">Cancel</button>
      </div>
    </div>
  );
}
