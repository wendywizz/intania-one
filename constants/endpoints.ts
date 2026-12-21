import { ENV } from './config';
import API_DOMAINS from './apiDomains';

const EXPO_OS = process.env.EXPO_OS ?? '';

export { API_DOMAINS };

export const AUTH_REDIRECT_DOMAINS = {
  development: 'http://localhost:8081',
  native: ENV.authNativeRedirectDomain,
};

export const OPENID_BASE_URL = 'https://psusso.psu.ac.th';
export const STAFF_NEWS_FEED_URL =
  'https://www.eng.psu.ac.th/index.php?option=com_content&view=category&id=15&format=feed&type=rss';
export const LOCAL_URL_BASE = 'http://localhost';

const APP_MODE = ENV.appMode;

/**
 * `EXPO_PUBLIC_API_BASE_URL` is not a setting to hand-edit into `.env` — it
 * exists only as a hook `scripts/start-android.js` fills in at launch (ADB
 * reverse / Genymotion / `10.0.2.2`, detected fresh each run, which nothing
 * static in this file could know ahead of time). Reading it here is what lets
 * that script's answer reach the app; leaving a value for it checked into
 * `.env` is what previously made "development" mode ignore
 * `API_DOMAINS.development` and silently keep hitting whatever host someone
 * had typed in last.
 */
export const DEVELOPMENT_API_BASE_URL =
  ENV.apiBaseUrl ||
  (EXPO_OS === 'android' ? 'http://10.0.2.2:1337' : API_DOMAINS.development);

/**
 * Which scooba-service this build talks to. One gateway for the whole app: the
 * per-module development/production split lives on the gateway itself
 * (scooba-service config/module-modes.js), because what differs per module is
 * the upstream system and its database, which only the gateway can reach.
 *
 * `EXPO_PUBLIC_MODE` decides production vs. development first, full stop —
 * `EXPO_PUBLIC_API_BASE_URL` only ever gets a say inside the development
 * branch (see `DEVELOPMENT_API_BASE_URL` above). A "production" build can
 * never be redirected by a leftover local override.
 */
export const API_BASE_URL =
  APP_MODE === 'production' ? API_DOMAINS.production : DEVELOPMENT_API_BASE_URL;
export const AUTH_REDIRECT_DOMAIN =
  ENV.authRedirectDomain ||
  (EXPO_OS === 'web' ? AUTH_REDIRECT_DOMAINS.development : AUTH_REDIRECT_DOMAINS.native);
export const AUTH_REDIRECT_PATH = EXPO_OS === 'web' ? '/oauth/callback' : 'oauth/callback';
export const PHOTO_BASE_URL = 'https://apis.eng.psu.ac.th/personnel/v1/photo/';
export const OPENID_DISCOVERY_URL = `${OPENID_BASE_URL}/application/o/coe-mobile-app/.well-known/openid-configuration`;
export const OPENID_AUTHORIZE_URL = `${OPENID_BASE_URL}/application/o/authorize/`;
export const OPENID_TOKEN_URL = `${OPENID_BASE_URL}/application/o/token/`;
export const OPENID_USERINFO_URL = `${OPENID_BASE_URL}/application/o/userinfo/`;

// Microsoft Entra ID (mail module) — a wholly separate identity provider from
// PSU SSO above. Standard v2.0 endpoints, scoped to PSU's own tenant so only
// @psu.ac.th accounts can complete the flow. See constants/mailAuth.ts.
export const GRAPH_API_BASE_URL = 'https://graph.microsoft.com/v1.0';
export const ENTRA_AUTHORIZE_URL = `https://login.microsoftonline.com/${ENV.graphTenantId}/oauth2/v2.0/authorize`;
export const ENTRA_TOKEN_URL = `https://login.microsoftonline.com/${ENV.graphTenantId}/oauth2/v2.0/token`;

/**
 * Full URLs, grouped by the module that owns them. Every group hangs off the
 * same gateway — which upstream and database a module reaches behind it is the
 * gateway's decision, not this file's.
 */
export const ENDPOINTS = {
  // --- core ----------------------------------------------------------------
  scooba: API_BASE_URL,
  health: `${API_BASE_URL}/api/health`,
  /** App-side telemetry batches (scooba-insight T9/T10, privacy §1.8). */
  telemetryEvents: `${API_BASE_URL}/api/telemetry/events`,
  staffNewsFeed: `${API_BASE_URL}/api/news`,
  staffInfo: `${API_BASE_URL}/api/staff-info`,
  pushRegisterDevice: `${API_BASE_URL}/api/push/register-device`,
  pushUnregisterDevice: `${API_BASE_URL}/api/push/unregister-device`,
  photoBase: PHOTO_BASE_URL,

  // --- absence -------------------------------------------------------------
  absence: `${API_BASE_URL}/api/absence`,

  // --- timestamp -----------------------------------------------------------
  timestamp: `${API_BASE_URL}/api/timestamp`,

  // --- meeting -------------------------------------------------------------
  meeting: `${API_BASE_URL}/api/meeting`,
  meetingTopics: `${API_BASE_URL}/api/meeting/topics`,
  meetingPdf: `${API_BASE_URL}/api/meeting/pdf`,

  // --- repair-computer -----------------------------------------------------
  repairComputer: `${API_BASE_URL}/api/repair-computer`,

  // --- person-search -------------------------------------------------------
  person: `${API_BASE_URL}/api/person`,

  // --- my-profile ----------------------------------------------------------
  // The signed-in person's own record. Separate from `person` above, which
  // reads anybody's. The read is here too, even though the gateway resolves it
  // through person-search: the gateway gates a module by its path prefix, so
  // reading through /api/person would leave this screen working after somebody
  // switched the module off.
  myProfile: `${API_BASE_URL}/api/my-profile`,
  myProfileUpdateInfo: `${API_BASE_URL}/api/my-profile/update-info`,
  myProfileUploadPhoto: `${API_BASE_URL}/api/my-profile/upload-photo`,

  // --- examinar ------------------------------------------------------------
  examinar: `${API_BASE_URL}/api/examinar`,
  examinarDetail: `${API_BASE_URL}/api/examinar/detail`,
  examinarRounds: `${API_BASE_URL}/api/examinar/rounds`,

  // --- mail ------------------------------------------------------------------
  // No mail traffic actually runs through the gateway (OAuth and Inbox reads
  // go straight to Microsoft — see services/mailAuthService.ts and
  // services/mailService.ts). This is a reachability ping only, so the app can
  // find out 'scooba-psu-mail' is switched off before it ever calls Microsoft.
  mailStatus: `${API_BASE_URL}/api/mail/status`,

  // --- comp-ot (เวรห้องคอมพิวเตอร์, dept 209 only) --------------------------
  compOt: `${API_BASE_URL}/api/comp-ot`,
  compOtStamp: `${API_BASE_URL}/api/comp-ot/stamp`,
  compOtSwaps: `${API_BASE_URL}/api/comp-ot/swaps`,
  compOtSwapCandidates: `${API_BASE_URL}/api/comp-ot/swaps/candidates`,
  compOtSwapRespond: `${API_BASE_URL}/api/comp-ot/swaps/respond`,
  compOtSwapCancel: `${API_BASE_URL}/api/comp-ot/swaps/cancel`,
  // ส่งประกาศ (broadcast) - scooba-service /api/broadcast/*
  broadcastMe: `${API_BASE_URL}/api/broadcast/me`,
  broadcastCampaigns: `${API_BASE_URL}/api/broadcast/campaigns`,
  broadcastDepartments: `${API_BASE_URL}/api/broadcast/departments`,
  broadcastPeople: `${API_BASE_URL}/api/broadcast/people`,
  broadcastPreview: `${API_BASE_URL}/api/broadcast/preview`,
  broadcastTest: `${API_BASE_URL}/api/broadcast/test`,
  // HMAC option A (013): the per-install signing key and the single-use challenge.
  broadcastSession: `${API_BASE_URL}/api/broadcast/session`,
  broadcastChallenge: `${API_BASE_URL}/api/broadcast/challenge`,

  // --- executive-calendar --------------------------------------------------
  // A Strapi content type, so this one is a base plus a path joined at call
  // time rather than a full URL.
  scooba_dev: API_BASE_URL,
  execCalendar: '/api/exec-calendars',

  // --- booking-room --------------------------------------------------------
  bookingRoomRooms: `${API_BASE_URL}/api/booking-room/rooms`,
  bookingRoomSchedule: `${API_BASE_URL}/api/booking-room/schedule`,
  bookingRoomMyBookings: `${API_BASE_URL}/api/booking-room/my-bookings`,
  bookingRoomMyBookingDetail: `${API_BASE_URL}/api/booking-room/my-bookings/detail`,
  bookingRoomMyBookingDelete: `${API_BASE_URL}/api/booking-room/my-bookings/delete`,
  bookingRoomMyBookingSlotDelete: `${API_BASE_URL}/api/booking-room/my-bookings/delete-slot`,
  bookingRoomBookOptions: `${API_BASE_URL}/api/booking-room/book/options`,
  bookingRoomBookCheckDate: `${API_BASE_URL}/api/booking-room/book/check-date`,
  bookingRoomBookRooms: `${API_BASE_URL}/api/booking-room/book/rooms`,
  bookingRoomBookCreate: `${API_BASE_URL}/api/booking-room/book/create`,
  bookingRoomTermOptions: `${API_BASE_URL}/api/booking-room/book/term-options`,
  bookingRoomTermRooms: `${API_BASE_URL}/api/booking-room/book/term-rooms`,
  bookingRoomTermCreate: `${API_BASE_URL}/api/booking-room/book/term-create`,
  bookingRoomPeriodOptions: `${API_BASE_URL}/api/booking-room/book/period-options`,
  bookingRoomPeriodDays: `${API_BASE_URL}/api/booking-room/book/period-days`,
  bookingRoomPeriodRooms: `${API_BASE_URL}/api/booking-room/book/period-rooms`,
  bookingRoomPeriodCreate: `${API_BASE_URL}/api/booking-room/book/period-create`,

  // --- meeting-room ----------------------------------------------------------
  meetingRoomOptions: `${API_BASE_URL}/api/meeting-room/options`,
  meetingRoomAvailability: `${API_BASE_URL}/api/meeting-room/availability`,
  meetingRoomWeek: `${API_BASE_URL}/api/meeting-room/week`,
  meetingRoomCreate: `${API_BASE_URL}/api/meeting-room/create`,
  meetingRoomList: `${API_BASE_URL}/api/meeting-room/list`,
  meetingRoomDetail: `${API_BASE_URL}/api/meeting-room/detail`,
  meetingRoomCancel: `${API_BASE_URL}/api/meeting-room/cancel`,

  // --- notice-repair -------------------------------------------------------
  noticeRepair: `${API_BASE_URL}/api/notice-repair`,
  noticeRepairRoleCheck: `${API_BASE_URL}/api/role/check`,
  noticeRepairApproveNew: `${API_BASE_URL}/api/repair/approve_new`,
  noticeRepairAdminPending: `${API_BASE_URL}/api/repair/admin_pending`,
  noticeRepairAdminList: `${API_BASE_URL}/api/repair/admin_list`,
  noticeRepairAdminFinished: `${API_BASE_URL}/api/repair/admin_finished`,
  noticeRepairSupplyMaterial: `${API_BASE_URL}/api/repair/supply_material`,
  noticeRepairDeptSupply: `${API_BASE_URL}/api/repair/dept_supply_response`,
  noticeRepairRefWorkCategories: `${API_BASE_URL}/api/notice-repair/work_categories`,
  noticeRepairRefBuildings: `${API_BASE_URL}/api/notice-repair/buildings`,
  noticeRepairAdminAccept: `${API_BASE_URL}/api/repair/accept`,
  noticeRepairAdminReject: `${API_BASE_URL}/api/repair/reject`,
  noticeRepairAdminUpdate: `${API_BASE_URL}/api/repair/update`,
  noticeRepairCanRepair: `${API_BASE_URL}/api/repair/can_repair`,
  noticeRepairNotRepair: `${API_BASE_URL}/api/repair/not_repair`,
  noticeRepairInformerCurrent: `${API_BASE_URL}/api/repair/informer_current`,
  noticeRepairInformerFinished: `${API_BASE_URL}/api/repair/informer_finished`,
  noticeRepairHeaderPending: `${API_BASE_URL}/api/repair/header_pending`,
  noticeRepairHeaderEstimate: `${API_BASE_URL}/api/repair/header_estimate`,
  noticeRepairHeaderProgress: `${API_BASE_URL}/api/repair/header_progress`,
  noticeRepairHeaderNote: `${API_BASE_URL}/api/repair/header_note`,
  noticeRepairExaminePending: `${API_BASE_URL}/api/repair/examine_pending`,
  noticeRepairNotRepairAck: `${API_BASE_URL}/api/repair/not_repair_ack`,
  noticeRepairHeaderRepairing: `${API_BASE_URL}/api/repair/header_repairing`,
  noticeRepairHeaderFinished: `${API_BASE_URL}/api/repair/header_finished`,
  noticeRepairDetail: `${API_BASE_URL}/api/repair/detail`,
  noticeRepairHeaderDetail: `${API_BASE_URL}/api/repair/header_detail`,
  noticeRepairFullDetail: `${API_BASE_URL}/api/repair/full_detail`,
  noticeRepairApprove: `${API_BASE_URL}/api/repair/approve`,
  noticeRepairCancel: `${API_BASE_URL}/api/repair/cancel`,
  noticeRepairNotAgree: `${API_BASE_URL}/api/repair/not_agree`,
  noticeRepairRequisition: `${API_BASE_URL}/api/repair/requisition`,
  noticeRepairRequisitionRequesters: `${API_BASE_URL}/api/repair/requisition_requesters`,
  noticeRepairRequisitionSave: `${API_BASE_URL}/api/repair/requisition_save`,
};

export const METRO_PROXY_ENDPOINTS = {
  routes: {
    staffNewsFeed: '/api/staff-news-feed',
    absenceInit: '/api/absence/init',
    absenceHistory: '/api/absence/history',
    meetingList: '/api/meeting/list',
    repairComputerPrivilege: '/api/repair-computer/privilege',
    openIdToken: '/api/openid/token',
    openIdUserInfo: '/api/openid/userinfo',
  },
  absence: {
    leave: '/personnel/apis/absence/leave/',
    business: '/personnel/apis/absence/business/',
    birth: '/personnel/apis/absence/birth/',
    relax: '/personnel/apis/absence/relax/',
    hajj: '/personnel/apis/absence/hajj/',
    history: '/personnel/apis/absence/history',
  },
  meeting: {
    list: '/meetingv2/api/index.php/meeting/list',
  },
  repairComputer: {
    privilege: '/repairComputer/api/privilege',
  },
};
