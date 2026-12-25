import type { TmsProvider } from '../tms/client.js';
import type { ConversationService } from './conversations.js';

/**
 * One polling pass over all pages of open NDR events. Deduplication is durable
 * (`ingested_ndr_events`) and shared with webhook ingestion via
 * `startFromNdrEvent`. A transient TMS error is thrown to the caller so the
 * interval can retry cleanly; already-ingested pages are not reprocessed.
 */
export async function runPollOnce(tms: TmsProvider, service: ConversationService, key: string): Promise<{ seen: number; created: number; duplicates: number }> {
  let seen = 0, created = 0, duplicates = 0;
  let page: number | null = 1;
  let guard = 0;
  while (page) {
    if (++guard > 500) break; // safety bound matching admin/poll
    const r = await tms.listNdr(key, { status: 'open', page, perPage: 50 });
    for (const ndr of r.data) {
      seen += 1;
      const res = await service.startFromNdrEvent(ndr, key);
      if (res.created) created += 1; else duplicates += 1;
    }
    page = r.nextPage;
  }
  return { seen, created, duplicates };
}
