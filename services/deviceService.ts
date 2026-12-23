import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import * as Device from "expo-device";
import type * as ExpoNotifications from "expo-notifications";
import { Platform } from "react-native";

import { ENDPOINTS } from "@/constants/endpoints";
import { ENV } from "@/constants/config";
import { getLanguage } from "@/i18n/language";
import { TEXT } from "@/constants/text";
import type { AuthUser } from "@/models/types";
import { fetchApi } from "./api";
import { getUserTokenHeader } from "./authService";
import { SessionExpiredError } from "./sessionExpiredError";
import { INSTALL_ID_STORAGE_KEY, loadInstallId } from "./appHeaders";
import { reportPermission } from './usageTelemetry';

const DEVICE_ID_STORAGE_KEY = INSTALL_ID_STORAGE_KEY;
const REGISTERED_DEVICE_OWNERS_STORAGE_KEY = "REGISTERED_DEVICE_OWNERS";
const PENDING_UNREGISTER_STORAGE_KEY = "PUSH_PENDING_UNREGISTER";
// "<staff id>:<device id>:<language>" last accepted by the gateway - what lets a launch
// skip telling it the language again.
const LANGUAGE_SYNCED_STORAGE_KEY = "PUSH_LANGUAGE_SYNCED";
const UNREGISTER_TIMEOUT_MS = 4000;
const DEVICE_REGISTER_API_KEY = ENV.deviceRegisterApiKey;

function isAndroidExpoGo() {
  return Platform.OS === "android" && (Constants.executionEnvironment === "storeClient" || Constants.appOwnership === "expo");
}

function canRequestRemotePushToken() {
  return Device.isDevice || Platform.OS === "android";
}

async function loadNotifications() {
  if (Platform.OS === "web" || isAndroidExpoGo()) {
    return null;
  }

  return import("expo-notifications") as Promise<typeof ExpoNotifications>;
}

function textValue(value: unknown) {
  if (typeof value === "string") {
    return value.trim();
  }
  if (typeof value === "number") {
    return String(value);
  }

  return "";
}

/** The install id (`X-Install-Id`) — one random id per install, shared with telemetry. */
function getDeviceId() {
  return loadInstallId();
}

function getDeviceName() {
  return (
    textValue(Constants.deviceName) ||
    textValue(Constants.expoConfig?.name) ||
    `${Platform.OS} device`
  );
}

function getAuthSubject(user: AuthUser) {
  return textValue(user.sub) || textValue(user.staffId) || textValue(user.email);
}

function getStaffIdCandidate(value: unknown) {
  const text = textValue(value);
  if (!text) {
    return "";
  }

  const staffId = text.includes("@") ? text.split("@")[0] : text;
  return staffId.length <= 10 ? staffId : "";
}

function getStaffId(user: AuthUser) {
  const fields = [
    "staffId",
    "staff_id",
    "STAFF_ID",
    "psu_id",
    "employee_id",
    "employeeId",
    "preferred_username",
    "username",
    "email",
    "mail",
  ];

  for (const field of fields) {
    const staffId = getStaffIdCandidate(user[field]);
    if (staffId) {
      return staffId;
    }
  }

  return "";
}

async function getRegisteredDeviceOwners() {
  const stored = await AsyncStorage.getItem(REGISTERED_DEVICE_OWNERS_STORAGE_KEY);
  if (!stored) {
    return [];
  }

  try {
    const parsed = JSON.parse(stored) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((owner): owner is string => typeof owner === "string" && Boolean(owner))
      : [];
  } catch {
    return [];
  }
}

async function rememberRegisteredDeviceOwner(ownerKey: string) {
  const owners = await getRegisteredDeviceOwners();
  if (owners.includes(ownerKey)) {
    return;
  }

  await AsyncStorage.setItem(
    REGISTERED_DEVICE_OWNERS_STORAGE_KEY,
    JSON.stringify([...owners, ownerKey]),
  );
}

const NO_TOKEN_OWNER_SUFFIX = "no-token";

function isNoTokenOwnerKeyOf(ownerKey: string, deviceId: string) {
  return ownerKey.endsWith(`:${deviceId}:${NO_TOKEN_OWNER_SUFFIX}`);
}

/**
 * Remember a token-less registration of this phone, forgetting every other
 * person's `:no-token` mark for it: the gateway row now belongs to this person,
 * so when the earlier one signs back in they must register again to claim it.
 */
async function rememberNoTokenRegistration(ownerKey: string, deviceId: string) {
  const owners = (await getRegisteredDeviceOwners()).filter(
    (owner) => owner === ownerKey || !isNoTokenOwnerKeyOf(owner, deviceId),
  );
  if (!owners.includes(ownerKey)) {
    owners.push(ownerKey);
  }

  await AsyncStorage.setItem(REGISTERED_DEVICE_OWNERS_STORAGE_KEY, JSON.stringify(owners));
}

/**
 * Forget every `:no-token` registration of this phone, whoever made it. Sign-out
 * deactivates the gateway row, and only a registration re-activates it, so the
 * next sign-in (same person or not) has to send one again.
 */
async function forgetNoTokenRegistrations(deviceId: string) {
  const owners = await getRegisteredDeviceOwners();
  const kept = owners.filter((owner) => !isNoTokenOwnerKeyOf(owner, deviceId));
  if (kept.length !== owners.length) {
    await AsyncStorage.setItem(REGISTERED_DEVICE_OWNERS_STORAGE_KEY, JSON.stringify(kept));
  }
}

async function getErrorMessage(response: Response) {
  try {
    const json = (await response.clone().json()) as { error?: { message?: string }; message?: string };
    return json.error?.message || json.message || `HTTP ${response.status}`;
  } catch {
    try {
      const text = await response.text();
      return text.trim() || `HTTP ${response.status}`;
    } catch {
      return `HTTP ${response.status}`;
    }
  }
}

async function requestPushPermission(Notifications: typeof ExpoNotifications) {
  const existing = await Notifications.getPermissionsAsync();
  if (existing.granted || existing.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL) {
    return true;
  }

  const requested = await Notifications.requestPermissionsAsync();
  if (requested.ios?.status !== Notifications.IosAuthorizationStatus.PROVISIONAL) reportPermission('notifications', requested);
  return requested.granted || requested.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL;
}

type PushRegistrationToken = {
  expoPushToken: string;
  fcmToken: string;
};

function emptyPushRegistrationToken(): PushRegistrationToken {
  return {
    expoPushToken: "",
    fcmToken: "",
  };
}

function getPushRegistrationTokenFromDeviceToken(token: ExpoNotifications.DevicePushToken): PushRegistrationToken {
  if (Platform.OS === "android") {
    return {
      expoPushToken: "",
      fcmToken: textValue(token.data),
    };
  }

  return emptyPushRegistrationToken();
}

async function getPushRegistrationToken(): Promise<PushRegistrationToken> {
  if (Platform.OS === "web") {
    return emptyPushRegistrationToken();
  }

  if (isAndroidExpoGo()) {
    if (process.env.NODE_ENV !== "production") {
      console.warn("[push] Expo Go does not support Android remote push notifications. Use a development build.");
    }

    return emptyPushRegistrationToken();
  }

  if (!canRequestRemotePushToken()) {
    if (process.env.NODE_ENV !== "production") {
      console.warn("[push] physical device is required for push notifications");
    }

    return emptyPushRegistrationToken();
  }

  try {
    const Notifications = await loadNotifications();
    if (!Notifications) {
      return emptyPushRegistrationToken();
    }

    if (!(await requestPushPermission(Notifications))) {
      if (process.env.NODE_ENV !== "production") {
        console.warn("[push] notification permission was not granted");
      }

      return emptyPushRegistrationToken();
    }

    if (Platform.OS === "android") {
      const token = await Notifications.getDevicePushTokenAsync();
      if (process.env.NODE_ENV !== "production") {
        console.log("[push] Android FCM token", textValue(token.data));
      }

      return getPushRegistrationTokenFromDeviceToken(token);
    }

    const projectId =
      Constants.expoConfig?.extra?.eas?.projectId ||
      Constants.easConfig?.projectId;
    if (!projectId) {
      if (process.env.NODE_ENV !== "production") {
        console.warn("[push] EAS projectId is required to get an Expo push token");
      }

      return emptyPushRegistrationToken();
    }

    const token = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
    return {
      expoPushToken: textValue(token.data),
      fcmToken: "",
    };
  } catch (error) {
    if (process.env.NODE_ENV !== "production") {
      console.warn("[push] unable to get push token", error);
    }

    return emptyPushRegistrationToken();
  }
}

// The gateway rejected the sign-in token (401 code `session`): the person must
// sign in again. Lives in its own module so absenceService can raise it too.
export { SessionExpiredError };

/** The gateway refused because this device belongs to another account (403 `DEVICE_ERR_OWNER`). */
export class DeviceOwnerMismatchError extends Error {
  constructor() {
    super(TEXT.DEVICE_OWNER_MISMATCH_RELOGIN);
    this.name = "DeviceOwnerMismatchError";
  }
}

type GatewayErrorBody = {
  code?: unknown;
  error?: { code?: unknown; details?: { code?: unknown } };
};

async function readErrorBody(response: Response): Promise<GatewayErrorBody | null> {
  try {
    return (await response.clone().json()) as GatewayErrorBody;
  } catch {
    return null;
  }
}

async function isSessionRejection(response: Response) {
  if (response.status !== 401) return false;
  const json = await readErrorBody(response);
  if (!json) return false;
  // Real gateway body: {data:null, error:{status:401, details:{code:'BROADCAST_ERR_SESSION'}}};
  // 'session' (top-level or error.code) is kept as a fallback.
  return (
    json.error?.details?.code === "BROADCAST_ERR_SESSION" ||
    json.code === "session" ||
    json.error?.code === "session"
  );
}

async function isOwnerMismatch(response: Response) {
  if (response.status !== 403) return false;
  const json = await readErrorBody(response);
  return json?.error?.details?.code === "DEVICE_ERR_OWNER";
}

async function registerDevice(
  user: AuthUser,
  staffId: string,
  deviceId: string,
  pushToken: PushRegistrationToken,
  pushEnabled?: boolean,
) {
  const deviceName = getDeviceName();
  const language = getLanguage();
  const payload = {
    // The language the app is set to: pushes to this phone are written in it.
    language,
    owner: staffId,
    staff_id: staffId,
    device_id: deviceId,
    // Only sent when the caller has something to say about the switch, so an
    // ordinary sign-in never flips it back on behind the user's back.
    ...(pushEnabled === undefined ? {} : { push_enabled: pushEnabled }),
    ...(pushToken.expoPushToken ? { expo_push_token: pushToken.expoPushToken } : {}),
    ...(pushToken.fcmToken ? { fcm_token: pushToken.fcmToken } : {}),
    device_name: deviceName,
    model_name: deviceName,
    os: Platform.OS,
    last_visited: new Date().toISOString(),
    auth_provider: "openid",
    auth_subject: getAuthSubject(user),
    auth_email: textValue(user.email),
    auth_display_name: textValue(user.displayName) || textValue(user.name) || textValue(user.fullName),
  };

  const response = await fetchApi(ENDPOINTS.pushRegisterDevice, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${DEVICE_REGISTER_API_KEY}`,
      "Content-Type": "application/json",
      ...(await getUserTokenHeader()),
    },
    body: JSON.stringify(payload),
  });

  if (await isSessionRejection(response)) {
    throw new SessionExpiredError();
  }

  if (await isOwnerMismatch(response)) {
    throw new DeviceOwnerMismatchError();
  }

  if (!response.ok) {
    throw new Error(`Unable to register device for push notification: ${await getErrorMessage(response)}`);
  }

  await AsyncStorage.setItem(LANGUAGE_SYNCED_STORAGE_KEY, `${staffId}:${deviceId}:${language}`);
}

function hasPushToken(pushToken: PushRegistrationToken) {
  return Boolean(pushToken.expoPushToken || pushToken.fcmToken);
}

/** Remembered-registration key: `<staff id>:<device id>:<token or "no-token">`. */
function getRegisteredOwnerKey(staffId: string, deviceId: string, pushToken: PushRegistrationToken) {
  return `${staffId}:${deviceId}:${pushToken.expoPushToken || pushToken.fcmToken || NO_TOKEN_OWNER_SUFFIX}`;
}

/**
 * Register a phone that has no push token so it still shows up in the device
 * list. The payload carries no token (registerDevice only adds one that exists),
 * so a token already stored on the gateway is never wiped. Success is remembered
 * under the `:no-token` owner key and never sent again; a failure throws before
 * anything is remembered, so the next launch tries again. Getting a token later
 * uses a different key and so registers with that token.
 */
async function registerWithoutPushTokenOnce(
  user: AuthUser,
  staffId: string,
  deviceId: string,
  pushToken: PushRegistrationToken,
) {
  const ownerKey = getRegisteredOwnerKey(staffId, deviceId, pushToken);
  if ((await getRegisteredDeviceOwners()).includes(ownerKey)) {
    return;
  }

  await registerDevice(user, staffId, deviceId, pushToken);
  await rememberNoTokenRegistration(ownerKey, deviceId);
}

async function registerLoggedInDeviceWithToken(user: AuthUser, pushToken: PushRegistrationToken) {
  const staffId = getStaffId(user);
  if (!staffId || !DEVICE_REGISTER_API_KEY) {
    if (process.env.NODE_ENV !== "production") {
      console.warn("[push] skip device registration", {
        hasStaffId: Boolean(staffId),
        hasApiKey: Boolean(DEVICE_REGISTER_API_KEY),
      });
    }

    return;
  }

  const deviceId = await getDeviceId();
  if (!hasPushToken(pushToken)) {
    // No token (permission denied, no Google Play Services, token request failed):
    // still let the gateway know this phone exists, but only once - see
    // registerWithoutPushTokenOnce.
    await registerWithoutPushTokenOnce(user, staffId, deviceId, pushToken);
    return;
  }

  await registerDevice(user, staffId, deviceId, pushToken);
}

export async function registerLoggedInDevice(user: AuthUser) {
  // The web build has no push capability — never register a device there.
  if (Platform.OS === "web") return;
  // Signing in re-addresses this device anyway, so a sign-out still waiting to
  // reach the gateway is moot.
  await AsyncStorage.removeItem(PENDING_UNREGISTER_STORAGE_KEY);
  const pushToken = await getPushRegistrationToken();
  await registerLoggedInDeviceWithToken(user, pushToken);
}

async function sendUnregister(deviceId: string): Promise<"ok" | "session" | "failed"> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UNREGISTER_TIMEOUT_MS);
  try {
    const response = await fetchApi(ENDPOINTS.pushUnregisterDevice, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${DEVICE_REGISTER_API_KEY}`,
        "Content-Type": "application/json",
        ...(await getUserTokenHeader()),
      },
      body: JSON.stringify({ device_id: deviceId }),
      signal: controller.signal,
    });
    if (response.ok) return "ok";
    // A rejected session will never succeed on retry (the token is gone or
    // expired), so tell the caller to drop it rather than queue it forever.
    return (await isSessionRejection(response)) ? "session" : "failed";
  } catch (error) {
    // No renewable session: a retry cannot succeed either.
    return error instanceof SessionExpiredError ? "session" : "failed";
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Stop this phone receiving the signed-out person's notifications.
 *
 * Never throws and never holds sign-out up for long: if the gateway cannot be
 * reached it is remembered and retried by `retryPendingUnregister`.
 */
export async function unregisterLoggedInDevice() {
  if (Platform.OS === "web" || !DEVICE_REGISTER_API_KEY) return;

  const deviceId = await AsyncStorage.getItem(DEVICE_ID_STORAGE_KEY);
  if (!deviceId) return;

  // The gateway row is about to be deactivated: whatever was remembered about
  // registering without a token is no longer true, even if the request fails.
  await forgetNoTokenRegistrations(deviceId).catch(() => {});

  if ((await sendUnregister(deviceId)) === "failed") {
    await AsyncStorage.setItem(PENDING_UNREGISTER_STORAGE_KEY, deviceId);
  }
}

/** A sign-out made offline, delivered the next time the app opens signed out. */
export async function retryPendingUnregister() {
  if (Platform.OS === "web" || !DEVICE_REGISTER_API_KEY) return;

  const deviceId = await AsyncStorage.getItem(PENDING_UNREGISTER_STORAGE_KEY);
  if (!deviceId) return;
  // Signed out there is no token, so the gateway may answer 401 (session):
  // drop the queued retry instead of repeating it on every launch.
  if ((await sendUnregister(deviceId)) !== "failed") {
    await AsyncStorage.removeItem(PENDING_UNREGISTER_STORAGE_KEY);
  }
}

/**
 * Tell the gateway whether this device still wants notifications.
 *
 * The Settings switch used to write a flag into the phone's own storage and
 * nothing else, so the server kept sending and turning it off changed nothing
 * a user could see. This is the half that was missing: the gateway skips a
 * device whose `push_enabled` is false when it resolves recipients.
 *
 * Deliberately not silent on failure — the caller decides what to tell the
 * user, and a switch that claims to be off while the server still has it on is
 * exactly the situation this exists to prevent.
 */
export async function setDevicePushEnabled(user: AuthUser, enabled: boolean) {
  if (Platform.OS === "web") return;

  const staffId = getStaffId(user);
  if (!staffId || !DEVICE_REGISTER_API_KEY) return;

  const deviceId = await getDeviceId();
  const pushToken = await getPushRegistrationToken();
  await registerDevice(user, staffId, deviceId, pushToken, enabled);
}

/**
 * Tell the gateway which language this phone's app is set to, so pushes to it are
 * written in that language.
 *
 * Registration already carries the language, so this only has to cover a change
 * made while signed in - and a launch where nothing changed costs nothing, because
 * the last language the gateway accepted is remembered. It sends no push token, so
 * it never opens a permission prompt, and a failure just leaves it to the next launch.
 */
export async function syncDeviceLanguage(user: AuthUser) {
  if (Platform.OS === "web" || !DEVICE_REGISTER_API_KEY) return;

  const staffId = getStaffId(user);
  const deviceId = await AsyncStorage.getItem(DEVICE_ID_STORAGE_KEY);
  // No id yet means this phone was never registered - registering will say it.
  if (!staffId || !deviceId) return;

  const synced = await AsyncStorage.getItem(LANGUAGE_SYNCED_STORAGE_KEY);
  if (synced === `${staffId}:${deviceId}:${getLanguage()}`) return;

  await registerDevice(user, staffId, deviceId, emptyPushRegistrationToken());
}

export async function registerLoggedInDeviceOnce(user: AuthUser) {
  if (Platform.OS === "web") return;
  const staffId = getStaffId(user);
  const deviceId = await getDeviceId();
  const pushToken = await getPushRegistrationToken();
  const registeredOwnerKey = getRegisteredOwnerKey(staffId, deviceId, pushToken);

  if (staffId && (await getRegisteredDeviceOwners()).includes(registeredOwnerKey)) {
    return;
  }

  if (!staffId || !DEVICE_REGISTER_API_KEY) {
    await registerLoggedInDevice(user);
    return;
  }

  await registerDevice(user, staffId, deviceId, pushToken);

  if (staffId) {
    if (hasPushToken(pushToken)) {
      await rememberRegisteredDeviceOwner(registeredOwnerKey);
    } else {
      await rememberNoTokenRegistration(registeredOwnerKey, deviceId);
    }
  }
}

export function subscribeToLoggedInDevicePushTokenChanges(user: AuthUser) {
  // No push tokens on web — nothing to subscribe to.
  if (Platform.OS === "web") return () => {};

  let subscription: { remove: () => void } | null = null;
  let isDisposed = false;

  void loadNotifications().then((Notifications) => {
    if (!Notifications || isDisposed) {
      return;
    }

    subscription = Notifications.addPushTokenListener((token) => {
      const pushToken = getPushRegistrationTokenFromDeviceToken(token);
      if (process.env.NODE_ENV !== "production" && pushToken.fcmToken) {
        console.log("[push] Android FCM token refreshed", pushToken.fcmToken);
      }

      void registerLoggedInDeviceWithToken(user, pushToken).catch((error) => {
        if (process.env.NODE_ENV !== "production") {
          console.warn("[push] device token refresh registration failed", error);
        }
      });
    });
  });

  return () => {
    isDisposed = true;
    subscription?.remove();
  };
}
