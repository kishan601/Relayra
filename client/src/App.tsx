import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, getOpsToken, setOpsToken, type ChatMessage, type ConversationSummary, type OperationRow, type TimelineRow } from './api.js';
import ProvidersSettings from './settings/ProvidersSettings.js';
import BrandSettings from './settings/BrandSettings.js';
import { TablePagination, useTablePagination } from './components/TablePagination.js';

const REASONS = ['', 'CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE', 'FUTURE_DELIVERY_REQUESTED', 'CUSTOMER_REFUSED', 'COD_NOT_READY'];
const STATES = ['', 'OPEN', 'COLLECTING', 'AWAITING_CONFIRMATION', 'RESOLVED', 'RTO_CONFIRMED', 'OPTED_OUT', 'CLOSED_POLITE', 'HUMAN_HANDOFF', 'UNRESPONSIVE'];
const LANGS = ['', 'en', 'hi', 'hinglish', 'ta'];

const STATE_STYLE: Record<string, string> = {
  OPEN: 'bg-sky-100 text-sky-800',
  COLLECTING: 'bg-indigo-100 text-indigo-800',
  AWAITING_CONFIRMATION: 'bg-amber-100 text-amber-800',
  RESOLVED: 'bg-emerald-100 text-emerald-800',
  RTO_CONFIRMED: 'bg-rose-100 text-rose-800',
  OPTED_OUT: 'bg-slate-200 text-slate-700',
  CLOSED_POLITE: 'bg-slate-200 text-slate-700',
  HUMAN_HANDOFF: 'bg-orange-100 text-orange-800',
  UNRESPONSIVE: 'bg-purple-100 text-purple-800',
};

const OP_STATUS_STYLE: Record<string, string> = {
  SUCCEEDED: 'bg-emerald-100 text-emerald-800',
  FAILED: 'bg-rose-100 text-rose-800',
  UNKNOWN: 'bg-amber-100 text-amber-800',
  RECONCILIATION_REQUIRED: 'bg-amber-100 text-amber-900',
  IN_PROGRESS: 'bg-sky-100 text-sky-800',
  PENDING: 'bg-slate-100 text-slate-700',
};

function fmtTimestamp(ts: number) {
  return new Date(ts).toLocaleString([], { dateStyle: 'medium', timeStyle: 'medium' });
}
function fmtPayload(payload: Record<string, unknown>) {
  const entries = Object.entries(payload || {});
  const shown = entries.slice(0, 2)
    .map(([k, v]) => `${k.replaceAll('_', ' ')}: ${typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v)}`)
    .join(' · ');
  return entries.length > 2 ? `${shown} · +${entries.length - 2} more` : shown;
}

function timeAgo(ts: number) {
  const s = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}
function fmtTime(ts: number) {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
function fmtDuration(sec: number | null) {
  if (sec == null) return '—';
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) return `${Math.round(sec / 60)}m`;
  return `${(sec / 3600).toFixed(1)}h`;
}

export default function App() {
  const chatParam = new URLSearchParams(window.location.search).get('chat');
  const [view, setView] = useState<'ops' | 'customer' | 'settings'>(chatParam ? 'customer' : 'ops');
  const [settingsTab, setSettingsTab] = useState<'providers' | 'brands'>('providers');
  const [operator, setOperator] = useState(() => localStorage.getItem('relayra-operator') || 'ops-rhea');
  const [opsToken, setOpsTokenState] = useState(() => getOpsToken());
  const [health, setHealth] = useState<any>(null);

  useEffect(() => { localStorage.setItem('relayra-operator', operator); }, [operator]);
  useEffect(() => { api.health().then(setHealth).catch(() => setHealth(null)); }, []);

  return (
    <div className="min-h-screen">
      <header className="bg-emerald-900 text-white shadow">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3 px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-400 text-lg font-black text-emerald-950">R</span>
            <div>
              <div className="text-lg font-bold leading-tight">Relayra</div>
              <div className="text-xs text-emerald-200">Every failed delivery deserves another chance.</div>
            </div>
          </div>
          <nav className="ml-4 flex gap-1">
            <button onClick={() => setView('ops')} className={`rounded-md px-3 py-1.5 text-sm font-medium ${view === 'ops' ? 'bg-white text-emerald-900' : 'text-emerald-100 hover:bg-emerald-800'}`}>Ops Console</button>
            <button onClick={() => setView('customer')} className={`rounded-md px-3 py-1.5 text-sm font-medium ${view === 'customer' ? 'bg-white text-emerald-900' : 'text-emerald-100 hover:bg-emerald-800'}`}>Customer Chat</button>
            <button onClick={() => setView('settings')} className={`rounded-md px-3 py-1.5 text-sm font-medium ${view === 'settings' ? 'bg-white text-emerald-900' : 'text-emerald-100 hover:bg-emerald-800'}`}>Settings</button>
          </nav>
          {view === 'settings' && (
            <div className="ml-2 flex gap-1 rounded-md bg-emerald-800 p-0.5 text-xs">
              <button onClick={() => setSettingsTab('providers')} className={`rounded px-2.5 py-1 font-medium ${settingsTab === 'providers' ? 'bg-white text-emerald-900' : 'text-emerald-100'}`}>AI Providers</button>
              <button onClick={() => setSettingsTab('brands')} className={`rounded px-2.5 py-1 font-medium ${settingsTab === 'brands' ? 'bg-white text-emerald-900' : 'text-emerald-100'}`}>Brands</button>
            </div>
          )}
          <div className="ml-auto flex min-w-0 flex-wrap items-center gap-3 text-xs">
            {health && (
              <span className="rounded-full bg-emerald-800 px-2.5 py-1">
                {health.tmsKind === 'simulator' ? 'TMS: simulator' : 'TMS: competition'} · store: {health.storeKind}
              </span>
            )}
            <label className="flex items-center gap-1.5">
              Operator
              <input value={operator} onChange={(e) => setOperator(e.target.value)}
                className="w-28 rounded-md border border-emerald-700 bg-emerald-950 px-2 py-1 text-white outline-none focus:border-emerald-300" />
            </label>
            <label className="flex items-center gap-1.5">
              Ops token
              <input value={opsToken} type="password" placeholder="(if configured)"
                onChange={(e) => { setOpsTokenState(e.target.value); setOpsToken(e.target.value.trim()); }}
                className="w-28 rounded-md border border-emerald-700 bg-emerald-950 px-2 py-1 text-white outline-none focus:border-emerald-300" />
            </label>
          </div>
        </div>
      </header>

      {view === 'ops' && <OpsConsole operator={operator} goCustomer={(id) => { setView('customer'); history.replaceState({}, '', `?chat=${id}`); }} />}
      {view === 'customer' && <CustomerChat initialId={chatParam || undefined} operator={operator} />}
      {view === 'settings' && (settingsTab === 'providers'
        ? <ProvidersSettings manualProviderManagementEnabled={Boolean(health?.features?.manualProviderManagement)} />
        : <BrandSettings />)}
    </div>
  );
}

function OpsConsole({ operator, goCustomer }: { operator: string; goCustomer: (id: string) => void }) {
  const [metrics, setMetrics] = useState<any>(null);
  const [convs, setConvs] = useState<ConversationSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [error, setError] = useState('');
  const [manualText, setManualText] = useState('');
  const [filters, setFilters] = useState({ reason: '', state: '', language: '', human: false, search: '' });
  const [busy, setBusy] = useState(false);
  const pagination = useTablePagination(convs, JSON.stringify(filters));

  // Guards against overlapping background polls (a slow DB request must not pile up more).
  const listInFlight = useRef(false);
  const detailSeq = useRef(0);

  const refreshList = useCallback(async () => {
    if (listInFlight.current) return; // dedupe: skip if the previous refresh is still running
    listInFlight.current = true;
    const qs = new URLSearchParams();
    if (filters.reason) qs.set('reason', filters.reason);
    if (filters.state) qs.set('state', filters.state);
    if (filters.language) qs.set('language', filters.language);
    if (filters.human) qs.set('human', 'true');
    try {
      const [m, l] = await Promise.all([api.metrics(), api.conversations(qs.toString() ? `?${qs}` : '')]);
      setMetrics(m);
      let rows = l.conversations;
      if (filters.search) {
        const s = filters.search.toLowerCase();
        rows = rows.filter((c) => c.awb.toLowerCase().includes(s) || c.brand.toLowerCase().includes(s));
      }
      setConvs(rows);
      setError('');
    } catch (e: any) { setError(e.message); }
    finally { listInFlight.current = false; }
  }, [filters]);

  const refreshDetail = useCallback(async (id: string) => {
    const seq = ++detailSeq.current;
    try {
      const d = await api.conversation(id);
      // Drop stale responses so switching conversations cannot render the previous one.
      if (seq === detailSeq.current) setDetail(d);
    } catch (e: any) { if (seq === detailSeq.current) setError(e.message); }
  }, []);

  useEffect(() => { void refreshList(); }, [refreshList]);
  useEffect(() => {
    if (!selectedId) return;
    void refreshDetail(selectedId);
  }, [selectedId, refreshDetail]);
  useEffect(() => {
    const iv = setInterval(() => { void refreshList(); if (selectedId) void refreshDetail(selectedId); }, 10000);
    return () => clearInterval(iv);
  }, [refreshList, refreshDetail, selectedId]);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await fn(); await refreshList(); if (selectedId) await refreshDetail(selectedId); }
    catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  };

  const cards = metrics ? [
    ['Total NDR cases', metrics.totalNdrCases],
    ['Customers contacted', metrics.customersContacted],
    ['Customers responded', metrics.customersResponded],
    ['Cases resolved', metrics.casesResolved],
    ['Shipments rescued', metrics.shipmentsRescued],
    ['Rescue %', `${metrics.rescuePct}%`],
    ['RTO confirmations', metrics.rtoConfirmations],
    ['Avg time to resolve', fmtDuration(metrics.avgTimeToResolveSec)],
    ['Human interventions', metrics.humanInterventions],
    ['TMS ops succeeded', metrics.operations?.succeeded ?? '—'],
    ['Ops needing reconciliation', metrics.operations?.reconciliationRequired ?? '—'],
    ['Est. LLM cost / rescued', metrics.costPerRescuedShipmentInr == null ? '—' : `₹${metrics.costPerRescuedShipmentInr}`],
  ] : [];

  return (
    <main className="mx-auto max-w-7xl px-4 py-5">
      <div className="mb-4 flex items-end justify-between">
        <div>
          <h1 className="text-2xl font-bold">NDR Operations Console</h1>
          <p className="text-sm text-slate-500">Live cases from the TMS. Click a case to inspect the conversation, timeline and write-backs — or take over.</p>
        </div>
        <button onClick={() => void refreshList()} className="rounded-md bg-emerald-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-800">Refresh</button>
      </div>

      {error && <div className="mb-3 rounded-md bg-rose-100 px-3 py-2 text-sm text-rose-800">{error}</div>}

      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {cards.map(([label, value]) => (
          <div key={label as string} className="rounded-xl bg-white p-3 shadow-sm">
            <div className="text-xs font-medium uppercase tracking-wide text-slate-400">{label}</div>
            <div className="mt-1 text-xl font-bold">{value ?? '—'}</div>
          </div>
        ))}
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl bg-white p-3 shadow-sm">
        <input value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })}
          placeholder="Search AWB or brand…" className="rounded-md border px-2.5 py-1.5 text-sm" />
        <select value={filters.reason} onChange={(e) => setFilters({ ...filters, reason: e.target.value })} className="rounded-md border px-2 py-1.5 text-sm">
          <option value="">All reasons</option>
          {REASONS.slice(1).map((r) => <option key={r} value={r}>{r.replaceAll('_', ' ')}</option>)}
        </select>
        <select value={filters.state} onChange={(e) => setFilters({ ...filters, state: e.target.value })} className="rounded-md border px-2 py-1.5 text-sm">
          <option value="">All conversation states</option>
          {STATES.slice(1).map((s) => <option key={s} value={s}>{s.replaceAll('_', ' ')}</option>)}
        </select>
        <select value={filters.language} onChange={(e) => setFilters({ ...filters, language: e.target.value })} className="rounded-md border px-2 py-1.5 text-sm">
          <option value="">All languages</option>
          {LANGS.slice(1).map((l) => <option key={l} value={l}>{l}</option>)}
        </select>
        <label className="flex items-center gap-1.5 text-sm">
          <input type="checkbox" checked={filters.human} onChange={(e) => setFilters({ ...filters, human: e.target.checked })} />
          Needs human
        </label>
        <span className="ml-auto text-xs text-slate-400">{convs.length} case(s)</span>
      </div>

      <div className="grid gap-4 lg:grid-cols-5 lg:grid-rows-[auto_minmax(0,1fr)]">
        <section className="flex min-w-0 flex-col overflow-hidden rounded-xl bg-white shadow-sm lg:col-span-3 lg:row-start-1">
          <div className="max-h-[460px] overflow-auto">
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead className="sticky top-0 z-10 border-b bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th className="whitespace-nowrap px-3 py-2">AWB</th><th className="whitespace-nowrap px-3 py-2">Brand</th><th className="whitespace-nowrap px-3 py-2">Reason</th>
                  <th className="whitespace-nowrap px-3 py-2">Shipment</th><th className="whitespace-nowrap px-3 py-2">Conversation</th><th className="whitespace-nowrap px-3 py-2">Lang</th>
                  <th className="whitespace-nowrap px-3 py-2">Intent</th><th className="whitespace-nowrap px-3 py-2">Owner</th><th className="whitespace-nowrap px-3 py-2">Updated</th>
                </tr>
              </thead>
              <tbody>
                {pagination.pageRows.map((c) => (
                  <tr key={c.id} onClick={() => setSelectedId(c.id)}
                    className={`cursor-pointer border-b hover:bg-emerald-50 ${selectedId === c.id ? 'bg-emerald-50' : ''}`}>
                    <td className="px-3 py-2 font-mono text-xs">{c.awb}</td>
                    <td className="px-3 py-2">{c.brand}</td>
                    <td className="px-3 py-2 text-xs">{c.reasonCode.replaceAll('_', ' ')}</td>
                    <td className="px-3 py-2 text-xs">{c.shipmentStatus || '—'}</td>
                    <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATE_STYLE[c.state] || 'bg-slate-100'}`}>{c.state.replaceAll('_', ' ')}</span></td>
                    <td className="px-3 py-2 text-xs uppercase">{c.language}</td>
                    <td className="px-3 py-2 text-xs">{c.lastInterpretation?.intent.replaceAll('_', ' ') || '—'}</td>
                    <td className="px-3 py-2 text-xs">{c.owner || '—'}</td>
                    <td className="px-3 py-2 text-xs text-slate-400">{timeAgo(c.updatedAt)}</td>
                  </tr>
                ))}
                {convs.length === 0 && (
                  <tr><td colSpan={9} className="px-3 py-8 text-center text-slate-400">
                    No cases yet. Use the Customer Chat tab to create a demo NDR, or poll the TMS.
                  </td></tr>
                )}
              </tbody>
            </table>
          </div>
          <TablePagination
            page={pagination.page}
            pageSize={pagination.pageSize}
            total={pagination.total}
            totalPages={pagination.totalPages}
            rangeStart={pagination.rangeStart}
            rangeEnd={pagination.rangeEnd}
            canPrevious={pagination.canPrevious}
            canNext={pagination.canNext}
            onPageChange={pagination.setPage}
            onPageSizeChange={pagination.setPageSize}
          />
        </section>

        <section className="min-w-0 rounded-xl bg-white p-4 shadow-sm lg:col-span-2 lg:row-span-2 lg:row-start-1 lg:min-h-0 lg:max-h-[740px] lg:overflow-y-auto">
          {!detail ? (
            <p className="text-sm text-slate-400">Select a case to see its conversation, validated pending action, TMS operations and timeline.</p>
          ) : (
            <ConversationDetail
              detail={detail} operator={operator} busy={busy}
              manualText={manualText} setManualText={setManualText}
              onTakeover={() => act(() => api.takeover(detail.conversation.id, operator))}
              onRelease={() => act(() => api.release(detail.conversation.id, operator))}
              onRemind={() => act(() => api.remind(detail.conversation.id))}
              onResolve={() => act(() => api.resolve(detail.conversation.id, operator))}
              onSendManual={() => { if (manualText.trim()) { const t = manualText; setManualText(''); void act(() => api.operatorSend(detail.conversation.id, operator, t)); } }}
              onOpenCustomer={() => goCustomer(detail.conversation.id)}
            />
          )}
        </section>

        <section className="min-w-0 rounded-xl bg-white p-4 shadow-sm lg:col-span-3 lg:row-start-2 lg:self-start">
          <h2 className="mb-2 font-semibold">Walkthrough (2 minutes)</h2>
          <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-600">
            <li>Open the <b>Customer Chat</b> tab, create a demo NDR (e.g. <i>Customer not reachable</i>, Hinglish), and send: <i>“Main ghar pe nahi tha, parso subah theek hai”</i>.</li>
            <li>Relayra summarises the validated re-attempt and asks for confirmation — nothing is written to the TMS yet.</li>
            <li>Reply <i>“Haan sahi hai”</i>: Relayra executes one idempotent TMS write, verifies it, and only then confirms to the customer.</li>
            <li>Back here, the case shows <b>Resolved</b>, the operation ledger entry, and the full timeline. Try STOP, a wrong pincode, or human takeover to see the safety paths.</li>
          </ol>
        </section>
      </div>
    </main>
  );
}

function ConversationDetail({ detail, operator, busy, manualText, setManualText, onTakeover, onRelease, onRemind, onResolve, onSendManual, onOpenCustomer }: any) {
  const conv = detail.conversation as ConversationSummary & { pending: any };
  const messages = detail.messages as ChatMessage[];
  const ops = detail.operations as OperationRow[];
  const tl = detail.timeline as TimelineRow[];
  const mine = conv.owner === operator;
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h3 className="font-mono text-sm font-bold">{conv.awb}</h3>
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATE_STYLE[conv.state] || 'bg-slate-100'}`}>{conv.state.replaceAll('_', ' ')}</span>
        <span className="text-xs text-slate-400">{conv.brand} · {conv.reasonCode.replaceAll('_', ' ')} · lang {conv.language.toUpperCase()}</span>
      </div>

      <div className="mb-3 flex flex-wrap gap-1.5">
        {!mine && <button disabled={busy} onClick={onTakeover} className="rounded-md bg-orange-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-orange-700">Take over{conv.owner ? ` (owned by ${conv.owner})` : ''}</button>}
        {mine && <button disabled={busy} onClick={onRelease} className="rounded-md bg-slate-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-700">Return to automation</button>}
        <button disabled={busy} onClick={onRemind} className="rounded-md border px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50">Send one reminder</button>
        <button disabled={busy} onClick={onResolve} className="rounded-md border px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50">Resolve manually</button>
        <button onClick={onOpenCustomer} className="rounded-md bg-emerald-700 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-800">Open customer chat ↗</button>
      </div>
      {conv.owner && !mine && <p className="mb-2 rounded-md bg-amber-50 px-2 py-1 text-xs text-amber-800">Owned by <b>{conv.owner}</b> — automation is paused.</p>}

      {conv.pending && (
        <div className="mb-3 rounded-md bg-indigo-50 px-3 py-2 text-xs text-indigo-900">
          <div className="font-semibold">Pending validated action: {String(conv.pending.type).replaceAll('_', ' ')}</div>
          <pre className="mt-1 overflow-x-auto whitespace-pre-wrap">{JSON.stringify(conv.pending, null, 1)}</pre>
        </div>
      )}

      <div className="mb-3 max-h-72 space-y-2 overflow-y-auto rounded-lg bg-slate-50 p-2">
        {messages.map((m, i) => (
          <div key={m.id || i} className={`flex ${m.role === 'customer' ? 'justify-start' : 'justify-end'}`}>
            <div className={`max-w-[85%] rounded-lg px-2.5 py-1.5 text-sm shadow-sm ${
              m.role === 'customer' ? 'bg-white' : m.role === 'operator' ? 'bg-amber-100' : 'bg-emerald-100'}`}>
              <div className="mb-0.5 text-[10px] font-medium uppercase text-slate-400">
                {m.role === 'customer' ? 'Customer' : m.role === 'operator' ? `Operator (${operator})` : 'Relayra agent'} · {fmtTime(m.at)}
              </div>
              <div className="whitespace-pre-wrap">{m.text}</div>
            </div>
          </div>
        ))}
        {messages.length === 0 && <p className="text-xs text-slate-400">No messages yet.</p>}
      </div>

      <div className="mb-3 flex gap-2">
        <input value={manualText} onChange={(e) => setManualText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') onSendManual(); }}
          placeholder={mine ? 'Message the customer as operator…' : 'Take over to message the customer…'}
          className="flex-1 rounded-md border px-2.5 py-1.5 text-sm" />
        <button disabled={busy} onClick={onSendManual} className="rounded-md bg-emerald-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-800">Send</button>
      </div>

      <div className="mb-3">
        <div className="mb-1 flex items-center gap-2">
          <h4 className="text-sm font-semibold">TMS operations (ledger)</h4>
          <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">{ops.length}</span>
        </div>
        {ops.length === 0 ? (
          <p className="rounded-lg border border-dashed border-slate-200 px-3 py-4 text-center text-xs text-slate-400">No TMS writes for this case.</p>
        ) : (
          <div className="max-h-[220px] overflow-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full min-w-[440px] text-left text-xs">
              <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="whitespace-nowrap px-2 py-1.5 font-medium">Time</th>
                  <th className="px-2 py-1.5 font-medium">Operation</th>
                  <th className="whitespace-nowrap px-2 py-1.5 font-medium">Status</th>
                  <th className="whitespace-nowrap px-2 py-1.5 text-right font-medium">Tries</th>
                  <th className="px-2 py-1.5 font-medium">Reference / detail</th>
                </tr>
              </thead>
              <tbody>
                {ops.map((o) => {
                  const payloadText = fmtPayload(o.payload);
                  const when = Number(o.createdAt);
                  const timeTitle = fmtTimestamp(when) + (o.updatedAt && o.updatedAt !== when ? ` · updated ${fmtTimestamp(o.updatedAt)}` : '');
                  return (
                    <tr key={o.id} className="border-b align-top last:border-b-0">
                      <td className="whitespace-nowrap px-2 py-1.5 text-slate-500" title={timeTitle}>{fmtTime(when)}</td>
                      <td className="px-2 py-1.5">
                        <div className="font-semibold text-slate-800">{o.type.replaceAll('_', ' ')}</div>
                        {payloadText && <div className="mt-0.5 line-clamp-2 break-words text-[11px] text-slate-500" title={JSON.stringify(o.payload)}>{payloadText}</div>}
                      </td>
                      <td className="whitespace-nowrap px-2 py-1.5">
                        <span className={`inline-block whitespace-nowrap rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${OP_STATUS_STYLE[o.status] || 'bg-slate-100 text-slate-700'}`}>{o.status.replaceAll('_', ' ')}</span>
                      </td>
                      <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono text-slate-600">{o.attempts}</td>
                      <td className="max-w-[150px] px-2 py-1.5">
                        <div className="truncate font-mono text-[10px] text-slate-400" title={o.idempotencyKey}>{o.idempotencyKey}</div>
                        {o.externalStatus && <div className="mt-0.5 text-[10px] text-slate-500" title={o.externalStatus}>TMS: {o.externalStatus.replaceAll('_', ' ')}</div>}
                        {o.lastError && <div className="mt-0.5 break-words text-[10px] text-rose-700" title={o.lastError}>{o.lastError}</div>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div>
        <div className="mb-1 flex items-center gap-2">
          <h4 className="text-sm font-semibold">Shipment timeline</h4>
          <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">{tl.length}</span>
        </div>
        {tl.length === 0 ? (
          <p className="rounded-lg border border-dashed border-slate-200 px-3 py-4 text-center text-xs text-slate-400">No timeline events.</p>
        ) : (
          <div className="max-h-[220px] overflow-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full min-w-[380px] text-left text-xs">
              <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="whitespace-nowrap px-2 py-1.5 font-medium">Time</th>
                  <th className="whitespace-nowrap px-2 py-1.5 font-medium">Event</th>
                  <th className="px-2 py-1.5 font-medium">Detail</th>
                </tr>
              </thead>
              <tbody>
                {tl.map((e) => (
                  <tr key={e.id} className="border-b align-top last:border-b-0">
                    <td className="whitespace-nowrap px-2 py-1.5 text-slate-500">{fmtTime(e.at)}</td>
                    <td className="whitespace-nowrap px-2 py-1.5 font-medium text-slate-700">{e.event.replaceAll('_', ' ')}</td>
                    <td className="max-w-[220px] break-words px-2 py-1.5 text-slate-500" title={e.detail}>{e.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

const QUICK_PHRASES = [
  'Main ghar pe nahi tha, parso subah theek hai',
  'I was travelling. Deliver day after tomorrow in the evening please',
  'हाँ चाहिए, परसों शाम में आ जाइए।',
  'ஆம் வேண்டும். நாளை மாலை வாருங்கள்.',
  'Address galat hai. Flat 302, Shanti Apartments, Sector 21, SBI ATM ke paas, pincode 411021',
  'Give me 20% discount and I will accept it',
  'STOP',
];

function CustomerChat({ initialId }: { initialId?: string; operator: string }) {
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [cid, setCid] = useState<string | undefined>(initialId);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [summary, setSummary] = useState<ConversationSummary | null>(null);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [demoReason, setDemoReason] = useState('CUSTOMER_NOT_REACHABLE');
  const [demoLang, setDemoLang] = useState('hinglish');
  // Credentials live only in component state for this page view - never in browser storage.
  const [tmsKey, setTmsKey] = useState('');
  const bottomRef = useRef<HTMLDivElement>(null);

  const loadList = useCallback(async () => {
    try { const l = await api.conversations(''); setConversations(l.conversations); } catch { /* ignore */ }
  }, []);
  const loadConv = useCallback(async (id: string) => {
    try {
      const d = await api.conversation(id);
      setMessages(d.messages);
      setSummary(d.conversation);
      setCid(id);
      history.replaceState({}, '', `?chat=${id}`);
    } catch (e: any) { setError(e.message); }
  }, []);

  useEffect(() => { void loadList(); if (initialId) void loadConv(initialId); }, [initialId, loadConv, loadList]);
  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages]);

  const createDemo = async () => {
    setError(''); setSending(true);
    try {

      const r = await api.sandboxNdr({ reason_code: demoReason, language: demoLang, customer_name: 'Demo Customer', tms_api_key: tmsKey || undefined });
      await loadList();
      await loadConv(r.conversation_id);
    } catch (e: any) { setError(e.message); }
    finally { setSending(false); }
  };

  const send = async (text: string) => {
    if (!cid || !text.trim() || sending) return;
    setSending(true); setError('');
    setMessages((m) => [...m, { role: 'customer', text, at: Date.now() }]);
    setInput('');
    try {
      const r = await api.sendCustomer(cid, text);
      setMessages((m) => [...m, ...r.messages]);
      const d = await api.conversation(cid).catch(() => null);
      if (d) { setSummary(d.conversation); setMessages(d.messages); }
    } catch (e: any) { setError(e.message); }
    finally { setSending(false); }
  };

  return (
    <main className="mx-auto max-w-3xl px-4 py-6">
      <div className="mb-4 rounded-xl bg-white p-4 shadow-sm">
        <h1 className="font-semibold">Customer chat (demo channel)</h1>
        <p className="mb-3 text-sm text-slate-500">
          A WhatsApp-style web chat for the pilot — the conversation itself runs on Relayra&apos;s backend agent.
          Create a demo NDR, then play the customer below. In competition/sandbox mode, paste your TMS key first.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <input value={tmsKey} onChange={(e) => setTmsKey(e.target.value)} placeholder="TMS API key (blank in simulator mode)"
            className="min-w-48 flex-1 rounded-md border px-2.5 py-1.5 font-mono text-xs" type="password" />
          <select value={demoReason} onChange={(e) => setDemoReason(e.target.value)} className="rounded-md border px-2 py-1.5 text-sm">
            {REASONS.slice(1).map((r) => <option key={r} value={r}>{r.replaceAll('_', ' ')}</option>)}
          </select>
          <select value={demoLang} onChange={(e) => setDemoLang(e.target.value)} className="rounded-md border px-2 py-1.5 text-sm">
            <option value="en">English</option><option value="hinglish">Hinglish</option>
            <option value="hi">Hindi</option><option value="ta">Tamil</option>
          </select>
          <button disabled={sending} onClick={() => void createDemo()} className="rounded-md bg-emerald-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-800">
            Create demo NDR &amp; open chat
          </button>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <label className="text-xs text-slate-500">Existing conversation:</label>
          <select value={cid || ''} onChange={(e) => { if (e.target.value) void loadConv(e.target.value); }} className="rounded-md border px-2 py-1.5 text-sm">
            <option value="">— pick a case —</option>
            {conversations.map((c) => <option key={c.id} value={c.id}>{c.awb} · {c.brand} · {c.state}</option>)}
          </select>
          <button onClick={() => void loadList()} className="text-xs text-emerald-700 underline">refresh list</button>
        </div>
        {error && <p className="mt-2 rounded-md bg-rose-100 px-2 py-1 text-xs text-rose-800">{error}</p>}
      </div>

      <div className="mx-auto max-w-md overflow-hidden rounded-2xl shadow-lg ring-1 ring-black/10">
        <div className="bg-[#075e54] px-4 py-3 text-white">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-400 font-black text-emerald-950">R</span>
            <div>
              <div className="text-sm font-semibold leading-tight">Relayra Deliveries</div>
              <div className="text-xs text-emerald-100">
                {summary ? `${summary.awb} · ${summary.state.replaceAll('_', ' ')}${summary.owner ? ` · ops (${summary.owner}) assisting` : ''}` : 'demo chat — not an official WhatsApp channel'}
              </div>
            </div>
          </div>
        </div>
        <div className="h-[420px] space-y-2 overflow-y-auto bg-[#e5ddd5] p-3">
          {messages.length === 0 && (
            <div className="mx-auto mt-10 max-w-[80%] rounded-lg bg-white/80 px-3 py-2 text-center text-xs text-slate-500 shadow-sm">
              {cid ? 'Waiting for messages…' : 'Create a demo NDR above to start a conversation.'}
            </div>
          )}
          {messages.map((m, i) => (
            <div key={m.id || i} className={`flex ${m.role === 'customer' ? 'justify-end' : 'justify-start'}`}>
              <div className={`max-w-[82%] rounded-lg px-2.5 py-1.5 shadow-sm ${m.role === 'customer' ? 'bg-[#dcf8c6]' : 'bg-white'}`}>
                {m.role === 'operator' && <div className="text-[10px] font-semibold text-orange-600">Ops team</div>}
                <div className="whitespace-pre-wrap text-[15px] leading-snug">{m.text}</div>
                <div className={`mt-0.5 text-right text-[10px] text-slate-400`}>{fmtTime(m.at)}{m.role === 'customer' ? ' ✓✓' : ''}</div>
              </div>
            </div>
          ))}
          {sending && <div className="text-xs text-slate-500">Relayra is replying…</div>}
          <div ref={bottomRef} />
        </div>
        <div className="bg-[#f0f0f0] px-3 py-2">
          <div className="mb-2 flex flex-wrap gap-1">
            {QUICK_PHRASES.map((p) => (
              <button key={p} disabled={!cid || sending} onClick={() => void send(p)}
                className="rounded-full bg-white px-2 py-1 text-[11px] text-emerald-800 shadow-sm ring-1 ring-black/5 hover:bg-emerald-50 disabled:opacity-40">
                {p.length > 42 ? `${p.slice(0, 42)}…` : p}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <input value={input} disabled={!cid} onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void send(input); }}
              placeholder={cid ? 'Type a message…' : 'Create a demo first'}
              className="flex-1 rounded-full bg-white px-4 py-2 text-sm outline-none" />
            <button disabled={!cid || sending || !input.trim()} onClick={() => void send(input)}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-[#128c7e] text-white disabled:opacity-40" aria-label="Send">
              ➤
            </button>
          </div>
        </div>
      </div>
      <p className="mt-3 text-center text-xs text-slate-400">Try: a wrong 5-digit pincode, “Give me 20% discount”, abusive text, or STOP — then check the Ops Console timeline.</p>
    </main>
  );
}
