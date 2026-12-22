import { loadConfig } from './config.js';
import { buildRuntime } from './runtime.js';

async function main() {
  const config = loadConfig();
  const { app, store, tms, service } = await buildRuntime(config);

  // Optional webhook registration (best effort; polling remains the fallback).
  if (config.tmsApiKey && config.publicBaseUrl && tms.kind === 'competition') {
    try {
      await tms.registerWebhook(config.tmsApiKey, `${config.publicBaseUrl}/api/webhooks/tms`);
      console.log('[relayra] TMS webhook registered');
    } catch (e) {
      console.warn(`[relayra] webhook registration failed (polling fallback): ${(e as Error).message}`);
    }
  }

  // Reminder ticker: one reminder after REMINDER_AFTER_MINUTES without reply, then hand to ops.
  const reminderMs = Math.max(1, config.reminderAfterMinutes) * 60_000;
  const ticker = setInterval(async () => {
    try {
      const convs = await store.listConversations({});
      const now = Date.now();
      for (const conv of convs) {
        if (['RESOLVED', 'RTO_CONFIRMED', 'OPTED_OUT', 'CLOSED_POLITE', 'HUMAN_HANDOFF', 'UNRESPONSIVE'].includes(conv.state)) continue;
        if (conv.owner || conv.lastCustomerAt) continue;
        const msgs = await store.listMessages(conv.id);
        const reminderMsg = msgs.filter((m) => (m.meta as any)?.kind === 'reminder').pop();
        if (!reminderMsg && now - conv.createdAt >= reminderMs) {
          await service.sendReminder(conv.id);
        } else if (reminderMsg && now - reminderMsg.at >= reminderMs) {
          await service.sendReminder(conv.id); // second call hands off to ops
        }
      }
    } catch (e) {
      console.error('[relayra] reminder ticker error', e);
    }
  }, 60_000);
  ticker.unref();

  // Optional polling ingestion.
  if (config.pollNdrMinutes > 0 && config.tmsApiKey) {
    const poll = async () => {
      try {
        let page: number | null = 1;
        while (page) {
          const r = await tms.listNdr(config.tmsApiKey, { status: 'open', page, perPage: 50 });
          for (const ndr of r.data) await service.startFromNdrEvent(ndr, config.tmsApiKey);
          page = r.nextPage;
        }
      } catch (e) {
        console.error('[relayra] poll error', e);
      }
    };
    const iv = setInterval(poll, config.pollNdrMinutes * 60_000);
    iv.unref();
    void poll();
  }

  const server = app.listen(config.port, () => {
    console.log(`[relayra] listening on :${config.port} store=${store.kind} tms=${tms.kind} llm=${config.llmProvider} model=${config.nvidiaModel}`);
  });

  // Graceful shutdown: stop accepting requests, then release DB connections.
  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[relayra] ${signal} received; shutting down`);
    clearInterval(ticker);
    server.close();
    try { await store.close(); } catch { /* ignore */ }
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGBREAK', () => void shutdown('SIGBREAK')); // Windows Ctrl+Break
}

main().catch((e) => {
  console.error('[relayra] fatal', e);
  process.exit(1);
});
