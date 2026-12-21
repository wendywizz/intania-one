/**
 * ส่งประกาศ (broadcast) - client for scooba-service /api/broadcast/*.
 *
 * Every call carries `X-User-Token` (getUserTokenHeader; never logged) and
 * writes also carry an `Idempotency-Key`. Failures are mapped to the SPEC §9
 * wording by status, not by whatever the body says, so a 403 can never show up
 * as "เซิร์ฟเวอร์ขัดข้อง".
 *
 * The three writes (create campaign, cancel, test) are also HMAC-signed
 * (services/broadcastSigning.ts, ticket 013): every ATTEMPT gets its own
 * single-use challenge and signature, while the Idempotency-Key is fixed per call.
 */
import { TEXT } from '@/constants/text';
import { ENDPOINTS } from '@/constants/endpoints';
import { fetchWithTimeout } from '@/services/api';
import { randomId } from '@/services/appHeaders';
import { getUserTokenHeader } from '@/services/authService';
import { clearBroadcastSession, signingHeaders } from '@/services/broadcastSigning';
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
  /** Detail only. */
  total_devices?: number;
  failed_count?: number;
  status_reason?: string | null;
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
  /** Detail only: who it went to (ids), the devices reached and the repeat setting. */
  audience?: { dept_ids?: string[]; owners?: string[] } | null;
  total_devices?: number;
  failed_count?: number;
  repeat_mode?: 'none' | 'interval' | 'times';
  /** Set by the cancel answer. */
  cancelled_rounds?: number;
  already?: boolean;
};

/** A work group the sender may address (`GET /departments`). */
export type BroadcastDepartment = { dept_id: string; name: string; people: number };

/** A person found by `GET /people?q=`; `hasDevice` false means the push cannot reach them (D8). */
export type BroadcastPerson = { owner: string; name: string; dept_name: string; hasDevice: boolean };

export type CampaignRepeat = { mode: 'interval'; every_hours: number; count: number };

/** The body of /preview and /campaigns (create adds confirm_token, typed_count, confirm_sensitive). */
export type CampaignRequest = {
  title: string;
  body: string;
  link?: string;
  audience_type: AudienceType;
  audience: { dept_ids?: string[]; owners?: string[] };
  send_mode: 'now' | 'scheduled';
  scheduled_at?: string;
  repeat?: CampaignRepeat;
};

export type PreviewWarning = { code: string; n?: number; confirm?: boolean; message?: string };

/** `POST /preview`: counted recipients plus the token create must carry back. */
export type BroadcastPreview = {
  recipients: number;
  devices: number;
  noDevice: number;
  requiresTypedCount: boolean;
  rounds: { seq: number; scheduled_at: string }[];
  confirm_token: string;
  confirm_expires_at: string;
  warnings: PreviewWarning[];
};

/** What `POST /campaigns` answers: the new campaign and, for "send now", the undo window. */
export type CreatedCampaign = {
  id: number;
  status: CampaignStatus;
  send_mode: 'now' | 'scheduled';
  scheduled_at: string;
  undo_seconds: number;
  undo_until: string | null;
  rounds: { seq: number; scheduled_at: string; status: string }[];
  recipients: number;
};

/** What the sender confirmed on the review screen; sent along with the request. */
export type CampaignConfirmation = {
  confirmToken: string;
  /** The recipient count the sender typed (required by the server when the preview said so). */
  typedCount?: number;
  /** The sender acknowledged the "password/OTP" warning. */
  confirmSensitive?: boolean;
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

async function call<T>(
  url: string,
  method: 'GET' | 'POST',
  payload?: unknown,
  /** A write's key; the caller passes one it keeps when a retry must replay the first attempt. */
  idempotencyKey?: string,
  /** HMAC-sign this request (create / cancel / test only). */
  sign = false,
): Promise<T> {
  const serialized = payload === undefined ? undefined : JSON.stringify(payload);
  // One key for the whole call: the signing retry below replays the first attempt.
  const key = method === 'POST' ? idempotencyKey ?? randomId() : undefined;

  const attempt = async () => {
    // A session that cannot be renewed rejects here with SessionExpiredError,
    // which the caller already treats as "sign in again".
    const headers: Record<string, string> = { ...(await getUserTokenHeader()) };
    if (key) {
      headers['Content-Type'] = 'application/json';
      headers['Idempotency-Key'] = key;
    }
    // Fresh challenge + signature per attempt; {} (unsigned) if signing is impossible.
    const signed = sign ? await signingHeaders(method, url, serialized ?? '') : {};
    Object.assign(headers, signed);
    const response = await fetchWithTimeout(url, { method, headers, body: serialized });
    return { response, wasSigned: 'X-Signature' in signed };
  };

  let { response, wasSigned } = await attempt();
  if (response.status === 401 && wasSigned) {
    // Either the signing key was dropped (expired / revoked) or the login really
    // ended. Forget the key and try once more: a new key is fetched, and a real
    // sign-in problem comes straight back as 401 again.
    await clearBroadcastSession();
    ({ response } = await attempt());
  }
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
  return call<Campaign>(`${ENDPOINTS.broadcastCampaigns}/${id}/cancel`, 'POST', {}, undefined, true);
}

/** Work groups with their head counts, for the department picker. */
export async function getDepartments(): Promise<BroadcastDepartment[]> {
  const list = await call<unknown>(ENDPOINTS.broadcastDepartments, 'GET');
  return Array.isArray(list) ? (list as BroadcastDepartment[]) : [];
}

/** People matching `q` (the server wants at least 2 characters and returns at most 20). */
export async function searchPeople(q: string): Promise<BroadcastPerson[]> {
  const list = await call<unknown>(`${ENDPOINTS.broadcastPeople}?q=${encodeURIComponent(q)}`, 'GET');
  return Array.isArray(list) ? (list as BroadcastPerson[]) : [];
}

/** Counts the recipients and checks every rule; saves nothing (SPEC 5.1). */
export async function previewCampaign(request: CampaignRequest): Promise<BroadcastPreview> {
  const preview = await call<Partial<BroadcastPreview>>(ENDPOINTS.broadcastPreview, 'POST', request);
  return {
    recipients: preview.recipients ?? 0,
    devices: preview.devices ?? 0,
    noDevice: preview.noDevice ?? 0,
    requiresTypedCount: !!preview.requiresTypedCount,
    rounds: Array.isArray(preview.rounds) ? preview.rounds : [],
    confirm_token: preview.confirm_token ?? '',
    confirm_expires_at: preview.confirm_expires_at ?? '',
    warnings: Array.isArray(preview.warnings) ? preview.warnings : [],
  };
}

/**
 * Creates the campaign. `idempotencyKey` must be the SAME on every retry of one
 * confirmation, so a request that got through but whose answer was lost is
 * replayed by the server instead of sent twice.
 */
export async function createCampaign(
  request: CampaignRequest,
  confirmation: CampaignConfirmation,
  idempotencyKey: string,
): Promise<CreatedCampaign> {
  const body = {
    ...request,
    confirm_token: confirmation.confirmToken,
    ...(confirmation.typedCount === undefined ? {} : { typed_count: confirmation.typedCount }),
    ...(confirmation.confirmSensitive ? { confirm_sensitive: true } : {}),
  };
  return call<CreatedCampaign>(ENDPOINTS.broadcastCampaigns, 'POST', body, idempotencyKey, true);
}

/** Sends the title/body to the caller's own devices only (no quota, no undo). Resolves the device count. */
export async function sendTestBroadcast(
  content: { title: string; body: string; link?: string },
  idempotencyKey?: string,
): Promise<{ devices: number }> {
  const answer = await call<{ devices?: unknown }>(ENDPOINTS.broadcastTest, 'POST', content, idempotencyKey, true);
  return { devices: typeof answer.devices === 'number' ? answer.devices : 0 };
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
  // The signing key belongs to the person who signed in (SPEC §6): drop it with them.
  void clearBroadcastSession();
}
