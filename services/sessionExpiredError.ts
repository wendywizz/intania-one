import { TEXT } from "@/constants/text";

/**
 * The person's sign-in can no longer be used (the gateway rejected the SSO
 * token, or there is none to send and no refresh token to get one): they must
 * sign in again. Screens catch it to take them to login instead of leaving them
 * on an error toast.
 */
export class SessionExpiredError extends Error {
  constructor() {
    super(TEXT.SESSION_EXPIRED_RELOGIN);
    this.name = "SessionExpiredError";
  }
}
