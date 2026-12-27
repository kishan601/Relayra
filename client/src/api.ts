export interface ConversationSummary {
  id: string; awb: string; brand: string; reasonCode: string; language: string;
  state: string; shipmentStatus: string | null; paymentMode: string | null;
  owner: string | null; reminderSent: boolean; createdAt: number; updatedAt: number;
  lastInterpretation: { intent: string; confidence: number } | null;
}

export interface ChatMessage { id?: string; role: 'customer' | 'agent' | 'operator'; text: string; at: number }
export interface OperationRow {
  id: string; type: string; status: string; attempts: number; idempotencyKey: string;
  payload: Record<string, unknown>; lastError: string | null; externalStatus: string | null;
  createdAt: number; updatedAt: number;
}
export interface TimelineRow { id: string; event: string; detail: string; at: number }

export interface ProviderProfilePublic {
  id: string; name: string; type: 'nvidia' | 'lmstudio' | 'custom'; baseUrl: string;
  model: string; fallbackModel: string | null; enabled: boolean; hasApiKey: boolean;
  capabilities: { structuredJson: boolean; tools: boolean; streaming: boolean };
  createdAt: number; updatedAt: number;
}
export interface ProviderActive { profileId: string | null; model: string | null; updatedAt: number }
export interface ProviderListResponse { profiles: ProviderProfilePublic[]; active: ProviderActive; activeProfile: ProviderProfilePublic | null }
export interface ProviderDiagnostics {
  profileId: string; reachable: boolean; authenticated: boolean | null; models: string[];
  modelAvailable: boolean | null; inferenceOk: boolean; latencyMs: number;
  errorClass: string | null; error: string | null;
}
export interface BrandRecordPublic {
  name: string; tone: 'polite' | 'friendly' | 'formal';
  languages: string[]; allowedActions: string[]; enabled: boolean;
  createdAt: number; updatedAt: number;
}
export interface BrandInput {
  name: string; tone: 'polite' | 'friendly' | 'formal';
  languages: string[]; allowedActions: string[]; enabled?: boolean;
}

export interface ProviderInput {
  name: string; type: 'nvidia' | 'lmstudio' | 'custom'; baseUrl: string;
  apiKey?: string; model: string; fallbackModel?: string; enabled?: boolean;
}

export function getOpsToken(): string {
  return localStorage.getItem('relayra-ops-token') || '';
}
export function setOpsToken(token: string): void {
  localStorage.setItem('relayra-ops-token', token);
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getOpsToken();
  const res = await fetch(path, {
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { 'x-ops-token': token } : {}),
      ...(init?.headers || {}),
    },
    ...init,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error((data as any).error || `HTTP ${res.status}`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return data as T;
}

export const api = {
  health: () => req<{ ok: boolean; storeKind: string; tmsKind: string; features?: { manualProviderManagement?: boolean } }>('/api/health'),
  metrics: () => req<any>('/api/metrics'),
  conversations: (qs: string) =>
    req<{ conversations: ConversationSummary[]; total: number }>(`/api/conversations${qs}`),
  conversation: (id: string) =>
    req<{ conversation: ConversationSummary; messages: ChatMessage[]; operations: OperationRow[]; timeline: TimelineRow[] }>(
      `/api/conversations/${id}`,
    ),
  sendCustomer: (id: string, text: string) =>
    req<{ messages: ChatMessage[] }>(`/api/conversations/${id}/messages`, {
      method: 'POST', body: JSON.stringify({ text }),
    }),
  takeover: (id: string, operator: string) =>
    req(`/api/conversations/${id}/takeover`, { method: 'POST', body: JSON.stringify({ operator }) }),
  release: (id: string, operator: string) =>
    req(`/api/conversations/${id}/release`, { method: 'POST', body: JSON.stringify({ operator }) }),
  operatorSend: (id: string, operator: string, text: string) =>
    req(`/api/conversations/${id}/messages`, { method: 'POST', body: JSON.stringify({ operator, text }) }),
  resolve: (id: string, operator: string) =>
    req(`/api/conversations/${id}/resolve`, { method: 'POST', body: JSON.stringify({ operator }) }),
  remind: (id: string) => req(`/api/conversations/${id}/remind`, { method: 'POST', body: '{}' }),
  sandboxNdr: (body: { reason_code: string; language?: string; customer_name?: string; tms_api_key?: string }) =>
    req<{ ndr: any; conversation_id: string }>('/api/admin/sandbox-ndr', {
      method: 'POST', body: JSON.stringify(body),
    }),
  poll: (tms_api_key?: string) =>
    req('/api/admin/poll', { method: 'POST', body: JSON.stringify({ tms_api_key }) }),

  // AI provider management (requires OPS_API_TOKEN; the header carries it)
  providers: {
    list: () => req<ProviderListResponse>('/api/admin/ai-providers'),
    create: (input: ProviderInput) =>
      req<ProviderProfilePublic>('/api/admin/ai-providers', { method: 'POST', body: JSON.stringify(input) }),
    update: (id: string, input: ProviderInput) =>
      req<ProviderProfilePublic>(`/api/admin/ai-providers/${id}`, { method: 'PUT', body: JSON.stringify(input) }),
    remove: (id: string) => req<{ ok: boolean }>(`/api/admin/ai-providers/${id}`, { method: 'DELETE' }),
    test: (id: string) => req<ProviderDiagnostics>(`/api/admin/ai-providers/${id}/test`, { method: 'POST', body: '{}' }),
    activate: (id: string, model?: string) =>
      req<{ active: ProviderActive; note: string }>(`/api/admin/ai-providers/${id}/activate`, {
        method: 'POST', body: JSON.stringify(model ? { model } : {}),
      }),
    reload: () => req<{ ok: boolean; note: string }>('/api/admin/ai-providers/reload', { method: 'POST', body: '{}' }),
  },

  // Persistent brand configuration (G11; requires OPS_API_TOKEN)
  brands: {
    list: () => req<{ brands: BrandRecordPublic[] }>('/api/admin/brands'),
    create: (input: BrandInput) => req<BrandRecordPublic>('/api/admin/brands', { method: 'POST', body: JSON.stringify(input) }),
    update: (name: string, input: BrandInput) => req<BrandRecordPublic>(`/api/admin/brands/${encodeURIComponent(name)}`, { method: 'PUT', body: JSON.stringify(input) }),
    setEnabled: (name: string, enabled: boolean) =>
      req<BrandRecordPublic>(`/api/admin/brands/${encodeURIComponent(name)}/enable`, { method: 'POST', body: JSON.stringify({ enabled }) }),
    remove: (name: string) => req<{ ok: boolean }>(`/api/admin/brands/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  },
};
