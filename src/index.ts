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
  const { runReminderTick } = await import('./services/reminders.js');
  const reminderMs = Math.max(1, config.reminderAfterMinutes) * 60_000;
  const ticker = setInterval(async () => {
    try { await runReminderTick(store, service, reminderMs); }
    catch (e) { console.error('[relayra] reminder ticker error', e); }
  }, 60_000);
  ticker.unref();

  // Optional polling ingestion (webhook fallback). Disabled by default; enable with
  // POLL_NDR_MINUTES>0 and TMS_API_KEY. Deduplication is shared with the webhook path.
  const pollKey = config.tmsApiKey || (tms.kind === 'simulator' ? 'simulator' : '');
  if (config.pollNdrMinutes > 0 && pollKey) {
    const { runPollOnce } = await import('./services/ingestion.js');
    const poll = async () => {
      try { await runPollOnce(tms, service, pollKey); }
      catch (e) { console.error('[relayra] poll error (will retry next interval)', e); }
    };
    const iv = setInterval(poll, config.pollNdrMinutes * 60_000);
    iv.unref();
    void poll();
  }

  const server = app.listen(config.port, () => {
    // Report the ACTUAL bound port (correct even when PORT=0), never a guessed/default one.
    const addr = server.address();
    const actualPort = typeof addr === 'object' && addr ? addr.port : config.port;
    const environment = process.env.NODE_ENV || 'development';
    console.log('Relayra server ready');
    console.log(`Environment: ${environment}`);
    console.log(`Store: ${store.kind}`);
    console.log(`Listening: http://localhost:${actualPort}`);
    console.log(`[relayra] tms=${tms.kind} llm=${config.llmProvider} model=${config.nvidiaModel} manualProviderManagement=${config.opsApiToken ? 'enabled' : 'disabled'} (requested port ${config.port})`);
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
