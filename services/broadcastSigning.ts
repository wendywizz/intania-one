/**
 * HMAC signing for the ส่งประกาศ writes (ticket 013, scooba SPEC §6, option A).
 *
 * The app asks `POST /api/broadcast/session` (with X-Install-Id) for a signing
 * key that belongs to this sender on this install and lives 12 h. Every write
 * then carries
 *
 *   X-App-Id: scooba-broadcast
 *   X-Challenge: <fresh single-use challenge from GET /api/broadcast/challenge>
 *   X-Signature: hex(HMAC-SHA256(key bytes, canonical string))
 *
 * The canonical string must stay byte-for-byte identical to
 * scooba-service `src/utils/signed-request.js` canonicalString():
 *
 *   METHOD \n path \n canonical-query \n challenge \n sha256-hex(raw body)
 *
 * where the body is the exact UTF-8 bytes sent (empty body -> sha256 of "").
 *
 * Rules: the key lives in SecureStore (+ memory) only - never AsyncStorage,
 * never logged, never in telemetry. A signing problem never blocks a send: the
 * server is log-only until `apps.secure` is switched on, so we report the
 * problem (without the key) and send the request unsigned.
 *
 * expo-crypto has digest() but no HMAC, so HMAC (RFC 2104) is built here on
 * top of it - no new dependency, still OTA-able.
 */
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { ENDPOINTS } from '@/constants/endpoints';
import { fetchWithTimeout } from '@/services/api';
import { loadInstallId } from '@/services/appHeaders';
import { getUserTokenHeader } from '@/services/authService';
import { reportError } from '@/services/errorReporting';

export const BROADCAST_APP_ID = 'scooba-broadcast';

const SESSION_STORAGE_KEY = 'BROADCAST_SESSION_KEY';
/** Renew a key this close to its end so a send never races the expiry. */
const RENEW_MARGIN_MS = 5 * 60 * 1000;
const KEY_RE = /^[0-9a-f]{64}$/i;
const CHALLENGE_RE = /^[0-9a-f]{16,128}$/i;

// SecureStore has no web implementation: off-device the key lives in memory only.
const secureStoreSupported = Platform.OS !== 'web';

type StoredSession = { key: string; expiresAt: number; installId: string };

// ---- bytes / hex / UTF-8 ----

function utf8(text: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    let code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        i++;
      }
    }
    if (code < 0x80) out.push(code);
    else if (code < 0x800) out.push(0xc0 | (code >> 6), 0x80 | (code & 63));
    else if (code < 0x10000) {
      // A lone surrogate becomes U+FFFD, as fetch() does when it encodes a string body.
      if (code >= 0xd800 && code <= 0xdfff) code = 0xfffd;
      out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
    } else out.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 63), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
  }
  return Uint8Array.from(out);
}

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0');
  return out;
}

function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

async function sha256(data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, data as Parameters<typeof Crypto.digest>[1]));
}

const BLOCK = 64;

/** HMAC-SHA256 (RFC 2104) over expo-crypto's SHA-256. */
export async function hmacSha256(key: Uint8Array, message: Uint8Array): Promise<Uint8Array> {
  const k = new Uint8Array(BLOCK);
  k.set(key.length > BLOCK ? await sha256(key) : key);
  const ipad = new Uint8Array(BLOCK);
  const opad = new Uint8Array(BLOCK);
  for (let i = 0; i < BLOCK; i++) {
    ipad[i] = k[i] ^ 0x36;
    opad[i] = k[i] ^ 0x5c;
  }
  return sha256(concat(opad, await sha256(concat(ipad, message))));
}

// ---- canonical string (mirror of signed-request.js) ----

/** PHP rawurlencode(): encodeURIComponent plus !'()* . */
function rawurlencode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function decodeQueryPart(part: string): string {
  const spaced = part.replace(/\+/g, ' ');
  try {
    return decodeURIComponent(spaced);
  } catch {
    return spaced;
  }
}

/** Pairs sorted by name then value, like the server. An empty query is ''. */
function canonicalQuery(query: string): string {
  if (!query) return '';
  const pairs: [string, string][] = [];
  for (const piece of query.split('&')) {
    if (!piece) continue;
    const eq = piece.indexOf('=');
    pairs.push(eq < 0 ? [decodeQueryPart(piece), ''] : [decodeQueryPart(piece.slice(0, eq)), decodeQueryPart(piece.slice(eq + 1))]);
  }
  if (pairs.length === 0) return '';
  pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  return pairs.map(([k, v]) => `${rawurlencode(k)}=${rawurlencode(v)}`).join('&');
}

/** Splits an absolute URL into the path and raw query the server sees (no URL class: RN's is partial). */
function pathAndQuery(url: string): { path: string; query: string } {
  const noHash = url.split('#')[0];
  const noOrigin = noHash.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?]*/i, '');
  const q = noOrigin.indexOf('?');
  const path = q < 0 ? noOrigin : noOrigin.slice(0, q);
  return { path: path || '/', query: q < 0 ? '' : noOrigin.slice(q + 1) };
}

/** The exact string both sides sign. `body` is the string that goes on the wire ('' for none). */
export async function canonicalString(method: string, url: string, challenge: string, body: string): Promise<string> {
  const { path, query } = pathAndQuery(url);
  const bodyHash = toHex(await sha256(utf8(body ?? '')));
  return [method.toUpperCase(), path, canonicalQuery(query), challenge, bodyHash].join('\n');
}

/** hex(HMAC-SHA256(key bytes, canonical string)). `keyHex` is the 64-hex session key. */
export async function signRequest(
  keyHex: string,
  method: string,
  url: string,
  challenge: string,
  body: string,
): Promise<string> {
  const canonical = await canonicalString(method, url, challenge, body);
  return toHex(await hmacSha256(fromHex(keyHex), utf8(canonical)));
}

// ---- session key: memory + SecureStore ----

let memory: StoredSession | null = null;
let inflight: Promise<StoredSession | null> | null = null;
let pendingClear: Promise<void> | null = null;
let generation = 0;

async function readStored(): Promise<StoredSession | null> {
  if (!secureStoreSupported) return null;
  try {
    const raw = await SecureStore.getItemAsync(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredSession>;
    if (typeof parsed.key !== 'string' || !KEY_RE.test(parsed.key)) return null;
    if (typeof parsed.expiresAt !== 'number' || typeof parsed.installId !== 'string') return null;
    return { key: parsed.key, expiresAt: parsed.expiresAt, installId: parsed.installId };
  } catch {
    return null;
  }
}

async function writeStored(session: StoredSession): Promise<void> {
  if (!secureStoreSupported) return;
  try {
    await SecureStore.setItemAsync(SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Memory still holds it for this run; the next launch simply asks again.
  }
}

function usable(session: StoredSession | null, installId: string): session is StoredSession {
  return !!session && session.installId === installId && session.expiresAt - Date.now() > RENEW_MARGIN_MS;
}

/**
 * Forget the signing key (sign-out, or the server said it is no longer good).
 * The in-memory copy goes at once; the SecureStore delete is awaited by the
 * next getSessionKey so a new sign-in can never pick the old person's key up.
 */
export function clearBroadcastSession(): Promise<void> {
  generation++;
  memory = null;
  inflight = null;
  const deleting = (async () => {
    try {
      if (secureStoreSupported) await SecureStore.deleteItemAsync(SESSION_STORAGE_KEY);
    } catch {
      // Nothing else reads it once memory is empty and the next sign-in overwrites it.
    }
  })();
  pendingClear = deleting.finally(() => {
    if (pendingClear === tracked) pendingClear = null;
  });
  const tracked = pendingClear;
  return deleting;
}

/** Report a signing problem WITHOUT any key/challenge/signature material. */
function reportSigningProblem(stage: string, error: unknown) {
  const status = (error as { status?: unknown } | null)?.status;
  reportError(new Error(`broadcast signing: ${stage}${typeof status === 'number' ? ` (${status})` : ''}`), {
    source: 'other',
  });
}

async function requestSession(installId: string): Promise<StoredSession | null> {
  const response = await fetchWithTimeout(ENDPOINTS.broadcastSession, {
    method: 'POST',
    headers: { ...(await getUserTokenHeader()), 'X-Install-Id': installId },
  });
  if (!response.ok) {
    const error = new Error('session request refused') as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  const body = JSON.parse(await response.text()) as { session_key?: unknown; expires_at?: unknown };
  if (typeof body.session_key !== 'string' || !KEY_RE.test(body.session_key)) {
    throw new Error('session answer has no usable key');
  }
  const parsed = typeof body.expires_at === 'string' ? Date.parse(body.expires_at) : NaN;
  // The server's 12 h is the contract; if it says nothing readable, plan for less.
  const expiresAt = Number.isFinite(parsed) ? parsed : Date.now() + 60 * 60 * 1000;
  return { key: body.session_key.toLowerCase(), expiresAt, installId };
}

/** The current signing key, asking the server when there is none / it is about to end. */
async function getSessionKey(installId: string): Promise<string> {
  if (pendingClear) await pendingClear;
  if (usable(memory, installId)) return memory.key;

  if (!inflight) {
    const started = generation;
    const task = (async () => {
      const stored = await readStored();
      if (usable(stored, installId)) {
        if (started === generation) memory = stored;
        return stored;
      }
      const fresh = await requestSession(installId);
      if (fresh && started === generation) {
        memory = fresh;
        await writeStored(fresh);
      }
      return fresh;
    })();
    inflight = task;
    const release = () => {
      if (inflight === task) inflight = null;
    };
    task.then(release, release);
  }
  const session = await inflight;
  if (!session) throw new Error('no session key');
  return session.key;
}

async function fetchChallenge(installId: string): Promise<string> {
  const response = await fetchWithTimeout(ENDPOINTS.broadcastChallenge, {
    method: 'GET',
    headers: { ...(await getUserTokenHeader()), 'X-Install-Id': installId },
  });
  if (!response.ok) {
    const error = new Error('challenge request refused') as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  const body = JSON.parse(await response.text()) as { challenge?: unknown };
  if (typeof body.challenge !== 'string' || !CHALLENGE_RE.test(body.challenge)) {
    throw new Error('challenge answer is not usable');
  }
  return body.challenge;
}

/**
 * The three signing headers for one write attempt, or {} when they cannot be
 * made (fail open - see the file note). A challenge is single-use, so this is
 * called again - and asks for a new one - on EVERY attempt, retries included.
 */
export async function signingHeaders(method: string, url: string, body: string): Promise<Record<string, string>> {
  let stage = 'install id';
  try {
    const installId = await loadInstallId();
    stage = 'session key';
    const key = await getSessionKey(installId);
    stage = 'challenge';
    const challenge = await fetchChallenge(installId);
    stage = 'signature';
    const signature = await signRequest(key, method, url, challenge, body);
    return {
      'X-App-Id': BROADCAST_APP_ID,
      'X-Challenge': challenge,
      'X-Signature': signature,
      'X-Install-Id': installId,
    };
  } catch (error) {
    reportSigningProblem(stage, error);
    return {};
  }
}

export function __resetBroadcastSigningForTests() {
  generation++;
  memory = null;
  inflight = null;
  pendingClear = null;
}
