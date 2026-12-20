/**
 * Ticket 011 - the guards on the review screen: typed count, idempotency key
 * stability across retries, a double tap, and the 60 s undo window.
 */
import type { BroadcastPreview } from '@/services/broadcastService';
import {
  buildConfirmation,
  createSendSession,
  needsConfirmDialog,
  parseTypedCount,
  previewUsable,
  typedCountMatches,
} from '@/utils/broadcast-confirm';
import { clearPendingUndo, getPendingUndo, setPendingUndo, undoSecondsLeft } from '@/utils/broadcast-undo';

function preview(over: Partial<BroadcastPreview> = {}): BroadcastPreview {
  return {
    recipients: 1200,
    devices: 1500,
    noDevice: 0,
    requiresTypedCount: true,
    rounds: [],
    confirm_token: 'tok',
    confirm_expires_at: '2026-12-21T10:10:00.000Z',
    warnings: [],
    ...over,
  };
}

describe('typed count gate', () => {
  it('opens only for exactly the counted number', () => {
    expect(typedCountMatches('1200', 1200)).toBe(true);
    expect(typedCountMatches(' 1,200 ', 1200)).toBe(true);
    expect(typedCountMatches('๑๒๐๐', 1200)).toBe(true);
  });

  it('stays closed for a wrong, empty or non-numeric entry', () => {
    expect(typedCountMatches('', 1200)).toBe(false);
    expect(typedCountMatches('1199', 1200)).toBe(false);
    expect(typedCountMatches('12000', 1200)).toBe(false);
    expect(typedCountMatches('1200abc', 1200)).toBe(false);
    expect(typedCountMatches('-1200', 1200)).toBe(false);
    expect(typedCountMatches('1e3', 1000)).toBe(false);
    expect(parseTypedCount('12.0')).toBeNull();
  });

  it('is asked for only when the preview says so (or a sensitive word needs acknowledging)', () => {
    expect(needsConfirmDialog(preview())).toBe(true);
    expect(needsConfirmDialog(preview({ requiresTypedCount: false }))).toBe(false);
    expect(
      needsConfirmDialog(preview({ requiresTypedCount: false, warnings: [{ code: 'SENSITIVE_TEXT', confirm: true }] })),
    ).toBe(true);
  });

  it('sends the typed count and the acknowledgement only when they were asked for', () => {
    expect(buildConfirmation(preview(), '1,200')).toEqual({ confirmToken: 'tok', typedCount: 1200 });
    expect(buildConfirmation(preview({ requiresTypedCount: false }), '5')).toEqual({ confirmToken: 'tok' });
    expect(
      buildConfirmation(preview({ requiresTypedCount: false, warnings: [{ code: 'SENSITIVE_TEXT', confirm: true }] }), ''),
    ).toEqual({ confirmToken: 'tok', confirmSensitive: true });
  });
});

describe('previewUsable', () => {
  const now = new Date('2026-12-21T10:00:00.000Z');
  it('accepts a token with time left and rejects a missing, tokenless or nearly expired one', () => {
    expect(previewUsable(preview(), now)).toBe(true);
    expect(previewUsable(null, now)).toBe(false);
    expect(previewUsable(preview({ confirm_token: '' }), now)).toBe(false);
    expect(previewUsable(preview({ confirm_expires_at: '2026-12-21T10:00:30.000Z' }), now)).toBe(false);
    expect(previewUsable(preview({ confirm_expires_at: 'junk' }), now)).toBe(false);
  });
});

describe('send session', () => {
  it('uses one Idempotency-Key for every retry of the same confirmation', async () => {
    let made = 0;
    const session = createSendSession(() => `key-${(made += 1)}`);
    const seen: string[] = [];

    await expect(
      session.run(async (key) => {
        seen.push(key);
        throw new Error('network down');
      }),
    ).rejects.toThrow('network down');
    await session.run(async (key) => {
      seen.push(key);
      return 'ok';
    });

    expect(seen).toEqual(['key-1', 'key-1']);
    expect(made).toBe(1);
  });

  it('gives a new screen a new key', () => {
    let made = 0;
    const next = () => `key-${(made += 1)}`;
    expect(createSendSession(next).key).not.toBe(createSendSession(next).key);
  });

  it('does not start a second send while the first is in flight (double tap)', async () => {
    const session = createSendSession(() => 'k');
    let release: () => void = () => {};
    const task = jest.fn(
      () =>
        new Promise<string>((resolve) => {
          release = () => resolve('done');
        }),
    );

    const first = session.run(task);
    const second = await session.run(task);
    expect(second).toEqual({ ran: false });
    expect(task).toHaveBeenCalledTimes(1);

    release();
    await expect(first).resolves.toEqual({ ran: true, value: 'done' });
    // ...and once it has finished, a retry may go (same key).
    await expect(session.run(async (key) => key)).resolves.toEqual({ ran: true, value: 'k' });
  });
});

describe('undo window', () => {
  afterEach(() => clearPendingUndo());

  it('is open for 60 s and closed after', () => {
    setPendingUndo(7, 60, 1_000_000);
    expect(getPendingUndo(1_000_000 + 59_000)?.campaignId).toBe(7);
    expect(undoSecondsLeft(1_000_000 + 59_000)).toBe(1);
    expect(undoSecondsLeft(1_000_000)).toBe(60);
    expect(getPendingUndo(1_000_000 + 60_000)).toBeNull();
    expect(undoSecondsLeft(1_000_000 + 61_000)).toBe(0);
  });

  it('is not opened for a campaign with no undo window', () => {
    setPendingUndo(8, 0, 1_000_000);
    expect(getPendingUndo(1_000_001)).toBeNull();
  });
});
