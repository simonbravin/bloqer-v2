import type { NextAuthConfig } from "next-auth";
import type { Adapter } from "next-auth/adapters";

/** Email-based account linking requires explicit ownership proof from Google. */
export function hasVerifiedGoogleEmail(profile: unknown): boolean {
  return typeof profile === "object"
    && profile !== null
    && "email_verified" in profile
    && profile.email_verified === true;
}

function normalized(email: unknown): string {
  return typeof email === "string" ? email.trim().toLowerCase() : "";
}

/** Create once per Auth.js request. Never share verified identity across callbacks from different requests. */
export function withGoogleEmailVerification(
  config: NextAuthConfig & { adapter: Adapter },
  currentLogin: () => Promise<{ email?: string | null } | null>,
): NextAuthConfig {
  let verifiedEmail: string | undefined;
  const { adapter, callbacks } = config;
  return {
    ...config,
    callbacks: {
      ...callbacks,
      async signIn(params) {
        if (params.account?.provider !== "google") return callbacks?.signIn?.(params) ?? true;

        // Auth.js may supply the existing linked DB user instead of the Google user here.
        const email = normalized(params.profile?.email);
        if (!email || !hasVerifiedGoogleEmail(params.profile)) return false;
        if (normalized(params.user.email) !== email) return "/login?error=GoogleAccountMismatch";

        // Auth.js resolves the incoming session again *after* signIn. Do not
        // activate an invited user or replace a credentials stub before this check.
        const previous = await currentLogin();
        if (previous && normalized(previous.email) !== email) return "/login?error=PreviousSession";

        const result = await (callbacks?.signIn?.(params) ?? true);
        if (result === true) verifiedEmail = email;
        return result;
      },
      async jwt(params) {
        // Auth.js resolves the final user again after signIn.
        if (params.account?.provider === "google") {
          if (!verifiedEmail || normalized(params.user?.email) !== verifiedEmail) return null;
        }
        return callbacks?.jwt ? callbacks.jwt(params) : params.token;
      },
    },
    adapter: {
      ...adapter,
      async createUser(user) {
        // Auth.js passes emailVerified: null for OAuth, even after a verified Google sign-in.
        if (!verifiedEmail || normalized(user.email) !== verifiedEmail) {
          throw new Error("Google account does not match the registration email");
        }
        return adapter.createUser!({ ...user, email: verifiedEmail, emailVerified: new Date() });
      },
      async linkAccount(account) {
        // For a new Google identity Auth.js can choose the current session's user as the target.
        if (account.provider === "google") {
          const target = await adapter.getUser!(account.userId);
          if (!verifiedEmail || normalized(target?.email) !== verifiedEmail) {
            throw new Error("Google account does not match the target user");
          }
        }
        await adapter.linkAccount!(account);
      },
    },
  };
}
