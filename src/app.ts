import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import type { AppConfig } from './config.js';
import type { Store } from './store/store.js';
import type { TmsProvider } from './tms/client.js';
import { TmsError } from './tms/client.js';
import { AppError, ConversationService } from './services/conversations.js';
import { listBrandConfigs } from './config/brands.js';
import type { ProviderService } from './llm/provider-store.js';
import { ProviderError } from './llm/provider-store.js';
import type { ProviderRouter } from './llm/router.js';
import type { BrandConfigService } from './services/brand-config.js';
import { BrandConfigError } from './services/brand-config.js';
import type { Conversation } from './types.js';

function publicConversation(c: Conversation, cache?: { status: string; paymentMode: string } | null) {
  return {
    id: c.id, awb: c.awb, brand: c.brand, reasonCode: c.reasonCode, language: c.language,
    state: c.state, pending: c.pending, lastInterpretation: c.lastInterpretation,
    owner: c.owner, reminderSent: c.reminderSent, shipmentStatus: cache?.status || null,
    paymentMode: cache?.paymentMode || null,
    createdAt: c.createdAt, updatedAt: c.updatedAt, lastCustomerAt: c.lastCustomerAt,
    resolvedAt: c.resolvedAt, invalidPinAttempts: c.invalidPinAttempts,
  };
}

export function createApp(deps: {
  config: AppConfig; store: Store; tms: TmsProvider; service: ConversationService;
  providers?: ProviderService; router?: ProviderRouter; brands?: BrandConfigService;
}) {
  const { config, store, tms, service, providers, router, brands } = deps;
  const app = express();
  // CORS: allow-list when CORS_ORIGIN is set (production), otherwise open (pilot default).
  app.use(cors(config.corsOrigin ? { origin: config.corsOrigin.split(',').map((s) => s.trim()) } : undefined));
  app.use(express.json({ limit: '1mb' }));

  // minimal structured request log (never bodies/keys)
  app.use((req, res, next) => {
    const t0 = Date.now();
    res.on('finish', () => {
      console.log(`[relayra] ${req.method} ${req.path} ${res.statusCode} ${Date.now() - t0}ms`);
    });
    next();
  });

  const fail = (res: Response, err: unknown) => {
    // Malformed JSON body (body-parser) is a client error, not a server error.
    const anyErr = err as any;
    if (anyErr?.type === 'entity.parse.failed' || (err instanceof SyntaxError && anyErr?.status === 400)) {
      return res.status(400).json({ error: 'Invalid JSON body' });
    }
    if (err instanceof AppError) return res.status(err.status).json({ error: err.message });
    if (err instanceof TmsError) {
      const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 502;
      if (status === 401) return res.status(401).json({ error: 'Invalid TMS API key' });
      if (status === 404) return res.status(404).json({ error: 'Not found in TMS' });
      if (status === 422) return res.status(422).json({ error: err.message });
      return res.status(502).json({ error: 'TMS unavailable', detail: err.message });
    }
    if (err instanceof BrandConfigError) return res.status(err.status).json({ error: err.message });
    if (err instanceof z.ZodError) return res.status(400).json({ error: 'Validation failed', details: err.issues });
    // Errors that carry an HTTP status (e.g. ProviderError) map directly.
    if (typeof anyErr?.status === 'number' && anyErr.status >= 400 && anyErr.status < 600) {
      return res.status(anyErr.status).json({ error: err instanceof Error ? err.message : 'Error' });
    }
    // Database connectivity failures are transient infrastructure errors -> 503 (retryable),
    // never an unhandled 500 stack trace.
    const dbErrCodes = ['ENOTFOUND', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', '57P01', '08006', '08001'];
    const msg = err instanceof Error ? err.message : '';
    if (dbErrCodes.includes(anyErr?.code) || /timeout exceeded when trying to connect|Connection terminated|database system is/i.test(msg)) {
      return res.status(503).json({ error: 'Database temporarily unavailable', retryable: true });
    }
    console.error('[relayra] unhandled', err);
    return res.status(500).json({ error: 'Internal error' });
  };
  const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) =>
    (req: Request, res: Response, next: NextFunction) => { fn(req, res).catch(next); };

  app.get('/api/health', wrap(async (_req, res) => {
    res.json({
      ok: true, storeKind: store.kind, tmsKind: tms.kind, llmProvider: config.llmProvider,
      aiProvider: router ? await router.describe() : null,
      features: { manualProviderManagement: Boolean(config.opsApiToken) },
      ts: Date.now(),
    });
  }));

  // Optional shared-token protection for ops/admin APIs. The competition
  // evaluator endpoints (/api/eval) are intentionally exempt.
  const requireOps = (req: Request, res: Response, next: NextFunction) => {
    if (!config.opsApiToken) return next();
    const token = req.header('x-ops-token') || '';
    if (token !== config.opsApiToken) return res.status(401).json({ error: 'Ops token required' });
    next();
  };
  app.use(['/api/conversations', '/api/shipments', '/api/metrics', '/api/brands', '/api/admin'], requireOps);

  /* ---------- Competition evaluator contract (exact endpoints) ---------- */
  if (config.enableEvalApi) {
    const startSchema = z.object({ awb: z.string().min(1), tms_api_key: z.string().min(1) });
    app.post('/api/eval/conversations', wrap(async (req, res) => {
      const body = startSchema.parse(req.body);
      const { conv } = await service.createOrResume(body.awb, body.tms_api_key);
      const msgs = await store.listMessages(conv.id);
      res.json({ conversation_id: conv.id, messages: msgs.map((m) => ({ text: m.text })) });
    }));

    const msgSchema = z.object({ text: z.string() });
    app.post('/api/eval/conversations/:id/messages', wrap(async (req, res) => {
      const body = msgSchema.parse(req.body);
      const replies = await service.processMessage(req.params.id, body.text);
      res.json({ messages: replies.map((text) => ({ text })) });
    }));
  }

  /* ---------- Ops console + customer chat API ---------- */
  app.get('/api/conversations', wrap(async (req, res) => {
    const q = req.query as Record<string, string | undefined>;
    const convs = await service.listWithCache({
      reason: q.reason, state: q.state, brand: q.brand, language: q.language,
      human: q.human === 'true',
    });
    res.json({ conversations: convs.map((c) => publicConversation(c.conv, c.cache || null)), total: convs.length });
  }));

  app.get('/api/shipments', wrap(async (req, res) => {
    const q = req.query as Record<string, string | undefined>;
    const caches = await store.listShipmentCaches();
    const convs = await store.listConversations({});
    const byAwb = new Map<string, Conversation>();
    for (const c of convs) if (!byAwb.has(c.awb) || c.updatedAt > byAwb.get(c.awb)!.updatedAt) byAwb.set(c.awb, c);
    let rows = caches.map((cache) => {
      const conv = byAwb.get(cache.awb);
      return {
        awb: cache.awb, brand: cache.brand, reasonCode: cache.reasonCode, status: cache.status,
        paymentMode: cache.paymentMode, language: conv?.language || cache.language,
        conversationId: conv?.id || null, conversationState: conv?.state || null,
        owner: conv?.owner || null, updatedAt: cache.updatedAt,
      };
    });
    if (q.status) rows = rows.filter((r) => r.status === q.status);
    if (q.reason) rows = rows.filter((r) => r.reasonCode === q.reason);
    if (q.brand) rows = rows.filter((r) => r.brand.toLowerCase().includes(q.brand!.toLowerCase()));
    if (q.language) rows = rows.filter((r) => r.language === q.language);
    if (q.state) rows = rows.filter((r) => r.conversationState === q.state);
    if (q.human === 'true') rows = rows.filter((r) => !!r.owner);
    res.json({ shipments: rows, total: rows.length });
  }));

  app.get('/api/shipments/:awb/timeline', wrap(async (req, res) => {
    const q = req.query as Record<string, string | undefined>;
    const limit = q.limit ? Number(q.limit) : undefined;
    if (limit !== undefined && !Number.isInteger(limit)) return res.status(400).json({ error: 'limit must be an integer' });
    const events = await store.getShipmentTimeline(req.params.awb, {
      tmsKeyHash: q.tmsKeyHash || undefined,
      limit,
    });
    res.json({ awb: req.params.awb, events, total: events.length });
  }));

  app.get('/api/conversations/:id', wrap(async (req, res) => {
    const conv = await service.getConversation(req.params.id);
    const [msgs, ops, tl, cache] = await Promise.all([
      store.listMessages(conv.id), store.listOperations(conv.id), store.listTimeline(conv.id), store.getShipmentCache(conv.awb),
    ]);
    res.json({
      conversation: publicConversation(conv, cache),
      messages: msgs.map((m) => ({ id: m.id, role: m.role, text: m.text, at: m.at })),
      operations: ops,
      timeline: tl.map((e) => ({ id: e.id, event: e.event, detail: e.detail, at: e.at })),
    });
  }));

  const operatorSchema = z.object({ operator: z.string().min(1) });
  app.post('/api/conversations/:id/takeover', wrap(async (req, res) => {
    const { operator } = operatorSchema.parse(req.body);
    const conv = await service.takeover(req.params.id, operator);
    res.json({ conversation: publicConversation(conv) });
  }));
  app.post('/api/conversations/:id/release', wrap(async (req, res) => {
    const { operator } = operatorSchema.parse(req.body);
    const conv = await service.release(req.params.id, operator);
    res.json({ conversation: publicConversation(conv) });
  }));
  app.post('/api/conversations/:id/resolve', wrap(async (req, res) => {
    const { operator } = operatorSchema.parse(req.body || { operator: 'ops' });
    const conv = await service.resolveManually(req.params.id, operator);
    res.json({ conversation: publicConversation(conv) });
  }));

  const sendSchema = z.object({ text: z.string().min(1), operator: z.string().optional() });
  app.post('/api/conversations/:id/messages', wrap(async (req, res) => {
    const body = sendSchema.parse(req.body);
    if (body.operator) {
      const m = await service.operatorMessage(req.params.id, body.operator, body.text);
      return res.json({ messages: [{ id: m.id, role: m.role, text: m.text, at: m.at }] });
    }
    const replies = await service.processMessage(req.params.id, body.text);
    const msgs = replies.map((text) => ({ role: 'agent' as const, text, at: Date.now() }));
    res.json({ messages: msgs });
  }));

  app.post('/api/conversations/:id/remind', wrap(async (req, res) => {
    const out = await service.sendReminder(req.params.id);
    res.json(out);
  }));

  app.get('/api/metrics', wrap(async (req, res) => {
    const q = req.query as Record<string, string | undefined>;
    const from = q.from ? Number(q.from) : undefined;
    const to = q.to ? Number(q.to) : undefined;
    if ((from !== undefined && !Number.isFinite(from)) || (to !== undefined && !Number.isFinite(to))) {
      return res.status(400).json({ error: 'from/to must be epoch milliseconds' });
    }
    res.json(await service.metrics({ from, to }));
  }));

  app.get('/api/brands', (_req, res) => {
    res.json({ brands: listBrandConfigs() });
  });

  /* ---------- AI provider management (P14-A) ----------
   * Fail closed: these endpoints are unavailable unless OPS_API_TOKEN is set,
   * and always require it. The evaluator endpoints are unaffected.
   */
  const requireOpsStrict = (req: Request, res: Response, next: NextFunction) => {
    if (!config.opsApiToken) {
      return res.status(503).json({ error: 'OPS_API_TOKEN is not configured; AI provider management is disabled' });
    }
    if ((req.header('x-ops-token') || '') !== config.opsApiToken) {
      return res.status(401).json({ error: 'Ops token required' });
    }
    next();
  };
  app.use('/api/admin/ai-providers', requireOpsStrict);
  app.use('/api/admin/brands', requireOpsStrict);
  app.get('/api/admin/brands', wrap(async (_req, res) => {
    if (!brands) throw new ProviderError(503, 'Brand configuration service unavailable');
    res.json({ brands: await brands.list() });
  }));
  app.post('/api/admin/brands', wrap(async (req, res) => {
    if (!brands) throw new ProviderError(503, 'Brand configuration service unavailable');
    res.status(201).json(await brands.create(req.body));
  }));
  app.put('/api/admin/brands/:name', wrap(async (req, res) => {
    if (!brands) throw new ProviderError(503, 'Brand configuration service unavailable');
    res.json(await brands.update(req.params.name, req.body));
  }));
  app.post('/api/admin/brands/:name/enable', wrap(async (req, res) => {
    if (!brands) throw new ProviderError(503, 'Brand configuration service unavailable');
    const enabled = z.object({ enabled: z.boolean() }).parse(req.body).enabled;
    res.json(await brands.setEnabled(req.params.name, enabled));
  }));
  app.delete('/api/admin/brands/:name', wrap(async (req, res) => {
    if (!brands) throw new ProviderError(503, 'Brand configuration service unavailable');
    await brands.remove(req.params.name);
    res.json({ ok: true });
  }));
  const ensureProviderMgmt = () => {
    if (!providers || !router) throw new ProviderError(503, 'AI provider management is unavailable when LLM_PROVIDER is deterministic');
    return { providers, router };
  };

  app.get('/api/admin/ai-providers', wrap(async (_req, res) => {
    const { providers: svc } = ensureProviderMgmt();
    res.json(await svc.list());
  }));
  app.post('/api/admin/ai-providers', wrap(async (req, res) => {
    const { providers: svc } = ensureProviderMgmt();
    res.status(201).json(await svc.create(req.body));
  }));
  app.post('/api/admin/ai-providers/reload', wrap(async (_req, res) => {
    const { router: r } = ensureProviderMgmt();
    r.invalidate();
    res.json({ ok: true, note: 'local cache cleared; all instances refresh within AI_PROVIDER_CACHE_TTL_MS' });
  }));
  app.put('/api/admin/ai-providers/:id', wrap(async (req, res) => {
    const { providers: svc } = ensureProviderMgmt();
    res.json(await svc.update(req.params.id, req.body));
  }));
  app.delete('/api/admin/ai-providers/:id', wrap(async (req, res) => {
    const { providers: svc } = ensureProviderMgmt();
    await svc.remove(req.params.id);
    res.json({ ok: true });
  }));
  app.post('/api/admin/ai-providers/:id/test', wrap(async (req, res) => {
    const { providers: svc } = ensureProviderMgmt();
    res.json(await svc.test(req.params.id));
  }));
  const activateSchema = z.object({ model: z.string().min(1).optional() }).optional();
  app.post('/api/admin/ai-providers/:id/activate', wrap(async (req, res) => {
    const { providers: svc, router: r } = ensureProviderMgmt();
    const body = activateSchema.parse(req.body || {});
    const out = await svc.activate(req.params.id, body?.model);
    r.invalidate();
    res.json({ ...out, note: 'all instances adopt the new provider within AI_PROVIDER_CACHE_TTL_MS' });
  }));

  /* ---------- Ingestion: webhook + polling + sandbox seed ---------- */
  app.post('/api/webhooks/tms', wrap(async (req, res) => {
    const body = (req.body || {}) as any;
    const ndr = body.ndr || body.data || body;
    if (!ndr.awb || !ndr.reason_code) return res.status(400).json({ error: 'Invalid webhook payload' });
    const key = (req.header('x-tms-key') || config.tmsApiKey || 'simulator');
    const r = await service.startFromNdrEvent(ndr, key);
    res.json({ ok: true, conversation_id: r.conversation.id, duplicate: r.duplicate });
  }));

  const pollSchema = z.object({ tms_api_key: z.string().optional() }).optional();
  app.post('/api/admin/poll', wrap(async (req, res) => {
    const body = pollSchema.parse(req.body || {});
    const key = body?.tms_api_key || config.tmsApiKey;
    if (!key && tms.kind === 'competition') return res.status(400).json({ error: 'tms_api_key required' });
    let created = 0; let seen = 0;
    let page: number | null = 1;
    while (page) {
      const r = await tms.listNdr(key, { status: 'open', page, perPage: 50 });
      for (const ndr of r.data) {
        seen += 1;
        const r = await service.startFromNdrEvent(ndr, key);
        if (r.created) created += 1;
      }
      page = r.nextPage;
      if (page && page > 500) break; // safety bound
    }
    res.json({ ok: true, seen, created });
  }));

  const sandboxSchema = z.object({
    reason_code: z.enum(['CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE', 'FUTURE_DELIVERY_REQUESTED', 'CUSTOMER_REFUSED', 'COD_NOT_READY']),
    language: z.string().optional(),
    customer_name: z.string().optional(),
    tms_api_key: z.string().optional(),
  });
  app.post('/api/admin/sandbox-ndr', wrap(async (req, res) => {
    const body = sandboxSchema.parse(req.body);
    const key = body.tms_api_key || config.tmsApiKey || 'simulator';
    const ndr = await tms.createSandboxNdr(key, {
      reason_code: body.reason_code, language: body.language, customer_name: body.customer_name,
    });
    const r = await service.startFromNdrEvent(ndr, key);
    res.json({ ndr, conversation_id: r.conversation.id });
  }));

  // JSON 404 for unknown API routes (instead of Express' HTML default).
  app.use('/api', (req, res) => res.status(404).json({ error: `Not found: ${req.method} ${req.originalUrl}` }));

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => fail(res, err));

  // Serve built client in production when present (Docker image builds it).
  const clientDist = resolve(process.cwd(), 'client', 'dist');
  if (existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      res.sendFile(resolve(clientDist, 'index.html'));
    });
  }

  return app;
}
