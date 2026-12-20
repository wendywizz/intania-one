/**
 * ส่งประกาศ (broadcast) - client for scooba-service /api/broadcast/*.
 *
 * Every call carries `X-User-Token` (getUserTokenHeader; never logged) and
 * writes also carry an `Idempotency-Key`. Failures are mapped to the SPEC §9
 * wording by status, not by whatever the body says, so a 403 can never show up
 * as "เซิร์ฟเวอร์ขัดข้อง".
 */
import { TEXT } from '@/constants/text';
import { ENDPOINTS } from '@/constants/endpoints';
import { fetchWithTimeout } from '@/services/api';
import { randomId } from '@/services/appHeaders';
import { getUserTokenHeader } from '@/services/authService';
import { thaiOnly } from '@/utils/thai-message';

export type BroadcastMe = {
  canBroadcast: boolean;
  canSendAll: boolean;
  moduleActive: boolean;
  dailyLimit: number;
  usedToday: number;
  hmacRequired: boolean;
};

export type CampaignTab = 'scheduled' | 'sent';
export type CampaignStatus = 'scheduled' | 'sending' | 'sent' | 'cancelled' | 'failed';
export type AudienceType = 'all_devices' | 'department' | 'individuals';

export type CampaignOccurrence = {
  seq: number;
  scheduled_at: string;
  status: string;
  sent_count: number;
};

export type Campaign = {
  id: number;
  title: string;
  body: string;
  link: string | null;
  status: CampaignStatus;
  status_reason: string | null;
  send_mode: 'now' | 'scheduled';
  audience_type: AudienceType;
  scheduled_at: string;
  created_at: string;
  recipients: number;
  sent_count: number;
  can_cancel: boolean;
  occurrences: CampaignOccurrence[];
};

export type CampaignPage = { items: Campaign[]; nextCursor: string | null };

/** Why a broadcast call failed - the screen picks its layout from this. */
export type BroadcastErrorKind =
  | 'session'
  | 'forbidden'
  | 'disabled'
  | 'rate_limited'
  | 'refused'
  | 'server';

export class BroadcastError extends Error {
  readonly kind: BroadcastErrorKind;
  readonly status: number;

  constructor(kind: BroadcastErrorKind, message: string, status: number) {
    super(message);
    this.name = 'BroadcastError';
    this.kind = kind;
    this.status = status;
  }
}

export function broadcastErrorKind(error: unknown): BroadcastErrorKind | null {
  return error instanceof BroadcastError ? error.kind : null;
}

function parse(text: string): unknown {
  try {
    return text ? JSON.parse(text) : undefined;
  } catch {
    return undefined;
  }
}

/** The Thai sentence a business 4xx carries (`{error:'..'}`, `{message}` or `{error:{message}}`). */
function refusalText(body: unknown): string {
  if (!body || typeof body !== 'object') return '';
  const b = body as { message?: unknown; error?: unknown };
  const inner = b.error && typeof b.error === 'object' ? (b.error as { message?: unknown }).message : undefined;
  return thaiOnly(typeof b.error === 'string' ? b.error : undefined) || thaiOnly(b.message) || thaiOnly(inner);
}

function failure(status: number, body: unknown): BroadcastError {
  if (status === 401) return new BroadcastError('session', TEXT.SESSION_EXPIRED_RELOGIN, status);
  if (status === 403) return new BroadcastError('forbidden', TEXT.BROADCAST_ERROR_FORBIDDEN, status);
  if (status === 429) return new BroadcastError('rate_limited', TEXT.BROADCAST_ERROR_RATE_LIMITED, status);
  if (status === 503) {
    const name = (body as { error?: { name?: unknown } } | undefined)?.error?.name;
    if (name === 'ModuleDisabled') {
      return new BroadcastError('disabled', TEXT.BROADCAST_ERROR_DISABLED, status);
    }
  }
  if (status >= 400 && status < 500) {
    const text = refusalText(body);
    if (text) return new BroadcastError('refused', text, status);
  }
  return new BroadcastError('server', TEXT.BROADCAST_ERROR_SERVER, status);
}

async function call<T>(url: string, method: 'GET' | 'POST', payload?: unknown): Promise<T> {
  // A session that cannot be renewed rejects here with SessionExpiredError,
  // which the caller already treats as "sign in again".
  const headers: Record<string, string> = { ...(await getUserTokenHeader()) };
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
    headers['Idempotency-Key'] = randomId();
  }

  const response = await fetchWithTimeout(url, {
    method,
    headers,
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  const body = parse(await response.text());
  if (!response.ok) throw failure(response.status, body);
  if (body === undefined) throw new BroadcastError('server', TEXT.BROADCAST_ERROR_SERVER, response.status);
  return body as T;
}

/** Whether the caller may send, and what is left of today's allowance. */
export async function getBroadcastMe(): Promise<BroadcastMe> {
  return call<BroadcastMe>(ENDPOINTS.broadcastMe, 'GET');
}

/** One page of the caller's own campaigns; pass `nextCursor` back for the next. */
export async function listCampaigns(tab: CampaignTab, cursor?: string | null): Promise<CampaignPage> {
  const query = `tab=${tab}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
  const page = await call<Partial<CampaignPage>>(`${ENDPOINTS.broadcastCampaigns}?${query}`, 'GET');
  return { items: Array.isArray(page.items) ? page.items : [], nextCursor: page.nextCursor ?? null };
}

export async function getCampaign(id: number): Promise<Campaign> {
  return call<Campaign>(`${ENDPOINTS.broadcastCampaigns}/${id}`, 'GET');
}

export async function cancelCampaign(id: number): Promise<Campaign> {
  return call<Campaign>(`${ENDPOINTS.broadcastCampaigns}/${id}/cancel`, 'POST', {});
}

// ---- /me cache: one answer per signed-in person, refreshed on focus ----

let cachedMe: { staffId: string; me: BroadcastMe } | null = null;

/** The last /me answer for this person, or null. Never calls the network. */
export function peekBroadcastMe(staffId: string): BroadcastMe | null {
  return cachedMe && cachedMe.staffId === staffId ? cachedMe.me : null;
}

/**
 * Asks /me and remembers the answer. Resolves null when the call fails for any
 * reason: the home card then simply stays hidden, with no error shown.
 */
export async function refreshBroadcastMe(staffId: string): Promise<BroadcastMe | null> {
  if (!staffId) return null;
  try {
    const me = await getBroadcastMe();
    cachedMe = { staffId, me };
    return me;
  } catch {
    if (cachedMe?.staffId === staffId) cachedMe = null;
    return null;
  }
}

export function clearBroadcastMe() {
  cachedMe = null;
}
