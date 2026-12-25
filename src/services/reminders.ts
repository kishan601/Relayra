import type { Store } from '../store/store.js';
import type { ConversationService } from './conversations.js';

const SKIP_STATES = new Set(['RESOLVED', 'RTO_CONFIRMED', 'OPTED_OUT', 'CLOSED_POLITE', 'HUMAN_HANDOFF', 'UNRESPONSIVE']);

/**
 * One evaluation of the reminder policy. Called on a fixed interval by the runtime
 * and directly by tests. At most one reminder is sent per conversation; a second
 * interval after that reminder hands the case to ops. Opted-out, resolved,
 * human-owned and already-replied conversations are skipped.
 */
export async function runReminderTick(
  store: Store, service: ConversationService, reminderMs: number, now = Date.now(),
): Promise<{ sent: number; handedOff: number }> {
  let sent = 0, handedOff = 0;
  const convs = await store.listConversations({});
  for (const conv of convs) {
    if (SKIP_STATES.has(conv.state)) continue;
    if (conv.owner || conv.lastCustomerAt) continue;
    const msgs = await store.listMessages(conv.id);
    const reminderMsg = msgs.filter((m) => (m.meta as any)?.kind === 'reminder').pop();
    if (!reminderMsg && now - conv.createdAt >= reminderMs) {
      const r = await service.sendReminder(conv.id);
      if (r.sent) sent++;
    } else if (reminderMsg && now - reminderMsg.at >= reminderMs) {
      const r = await service.sendReminder(conv.id);
      if (r.handedOff) handedOff++;
    }
  }
  return { sent, handedOff };
}
