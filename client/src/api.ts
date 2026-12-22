export interface ConversationSummary {
  id: string; awb: string; brand: string; reasonCode: string; language: string;
  state: string; shipmentStatus: string | null; paymentMode: string | null;
  owner: string | null; reminderSent: boolean; createdAt: number; updatedAt: number;
  lastInterpretation: { intent: string; confidence: number } | null;
}

export interface ChatMessage { id?: string; role: 'customer' | 'agent' | 'operator'; text: string; at: number }
export interface OperationRow {
  id: string; type: string; status: string; attempts: number; idempotencyKey: string;
  payload: Record<string, unknown>; lastError: string | null; createdAt: number;
}
export interface TimelineRow { id: string; event: string; detail: string; at: number }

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
  if (!res.ok) throw new Error((data as any).error || `HTTP ${res.status}`);
  return data as T;
}

export const api = {
  health: () => req<{ ok: boolean; storeKind: string; tmsKind: string }>('/api/health'),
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
};
