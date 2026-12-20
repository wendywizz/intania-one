/**
 * The 60 second "ส่งแล้ว · เลิกทำ" window after a send-now (SPEC 5.1). Held in
 * memory: the review screen sets it, the list screen shows the undo bar.
 */
type PendingUndo = { campaignId: number; until: number };

let pending: PendingUndo | null = null;

export function setPendingUndo(campaignId: number, seconds: number, now: number = Date.now()) {
  pending = seconds > 0 ? { campaignId, until: now + seconds * 1000 } : null;
}

/** The undoable campaign, or null once its window has passed. */
export function getPendingUndo(now: number = Date.now()): PendingUndo | null {
  if (pending && pending.until <= now) pending = null;
  return pending;
}

/** Whole seconds left, rounded up, 0 when nothing can be undone. */
export function undoSecondsLeft(now: number = Date.now()): number {
  const live = getPendingUndo(now);
  return live ? Math.max(1, Math.ceil((live.until - now) / 1000)) : 0;
}

export function clearPendingUndo() {
  pending = null;
}
