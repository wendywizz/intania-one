/**
 * The last guard before a mass send (review screen, ticket 011): the typed
 * recipient count, what the server needs back from the confirmation, and the
 * Idempotency-Key that makes a retry replay one send instead of making two.
 */
import type { BroadcastPreview, CampaignConfirmation } from '@/services/broadcastService';
import { randomId } from '@/services/appHeaders';

/** A preview token lives 10 minutes; ask again when less than this is left. */
const TOKEN_MARGIN_MS = 60_000;

/** The number typed in the confirm box; null unless it is only digits (Thai digits and commas allowed). */
export function parseTypedCount(raw: string): number | null {
  const text = raw
    .trim()
    .replace(/[,\s]/g, '')
    .replace(/[\u0E50-\u0E59]/g, (d) => String(d.charCodeAt(0) - 0x0e50));
  if (!/^\d{1,9}$/.test(text)) return null;
  return Number(text);
}

/** True only when what was typed is exactly the number the server counted. */
export function typedCountMatches(raw: string, expected: number): boolean {
  return parseTypedCount(raw) === expected;
}

/** The warning the sender has to acknowledge (message mentions password / OTP / transfer). */
export function needsSensitiveAck(preview: Pick<BroadcastPreview, 'warnings'>): boolean {
  return preview.warnings.some((w) => w.confirm === true);
}

/** Whether pressing send must open the confirm dialog first. */
export function needsConfirmDialog(preview: Pick<BroadcastPreview, 'warnings' | 'requiresTypedCount'>): boolean {
  return preview.requiresTypedCount || needsSensitiveAck(preview);
}

/** The confirmation create takes back: the token, plus the typed count / acknowledgement when asked for. */
export function buildConfirmation(preview: BroadcastPreview, typed: string): CampaignConfirmation {
  const confirmation: CampaignConfirmation = { confirmToken: preview.confirm_token };
  if (preview.requiresTypedCount) confirmation.typedCount = parseTypedCount(typed) ?? undefined;
  if (needsSensitiveAck(preview)) confirmation.confirmSensitive = true;
  return confirmation;
}

/** False when there is no usable preview: missing, no token, or its token is (nearly) expired. */
export function previewUsable(preview: BroadcastPreview | null | undefined, now: Date): boolean {
  if (!preview || !preview.confirm_token) return false;
  const expires = Date.parse(preview.confirm_expires_at);
  return Number.isFinite(expires) ? expires - now.getTime() > TOKEN_MARGIN_MS : false;
}

export type SendRun<T> = { ran: true; value: T } | { ran: false };

/**
 * One confirmation of one review screen. `key` is made once and is the key of
 * every attempt, so retrying after a lost answer replays the first request.
 * `run` refuses to start while an attempt is still in flight (a double tap).
 */
export function createSendSession(newKey: () => string = randomId) {
  const key = newKey();
  let busy = false;
  return {
    key,
    get busy() {
      return busy;
    },
    async run<T>(task: (key: string) => Promise<T>): Promise<SendRun<T>> {
      if (busy) return { ran: false };
      busy = true;
      try {
        return { ran: true, value: await task(key) };
      } finally {
        busy = false;
      }
    },
  };
}
