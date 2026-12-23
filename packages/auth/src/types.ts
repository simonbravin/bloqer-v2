import type { DefaultSession } from "next-auth";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      /** ISO timestamp of User.passwordUpdatedAt at login; null if never set. */
      pwdAt?: string | null;
      /** Server-issued login instance, never an authentication credential. */
      loginInstance?: string;
      verifiedLoginAt?: number;
    } & DefaultSession["user"];
  }

  interface User {
    passwordUpdatedAt?: Date | null;
  }
}

/** JWT claim shape used in auth callbacks (avoid augmenting `next-auth/jwt` for tsc resolution). */
export type BloqerJwtToken = {
  id?: string;
  /** Unix seconds at login; used for absolute session max (not refreshed on idle). */
  authTime?: number;
  loginInstance?: string;
  verifiedLoginAt?: number;
  pwdAt?: string | null;
  name?: string | null;
  picture?: string | null;
};
