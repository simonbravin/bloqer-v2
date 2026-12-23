import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Profile } from "next-auth";
import { hasVerifiedGoogleEmail, withGoogleEmailVerification } from "./google-email-verification";

describe("Google ownership proof before account linking", () => {
  it("accepts explicit verified email claims", () => {
    assert.equal(hasVerifiedGoogleEmail({ email_verified: true }), true);
  });

  it("rejects unverified email claims", () => {
    assert.equal(hasVerifiedGoogleEmail({ email_verified: false }), false);
  });

  it("rejects missing profiles and missing claims", () => {
    assert.equal(hasVerifiedGoogleEmail(undefined), false);
    assert.equal(hasVerifiedGoogleEmail(null), false);
    assert.equal(hasVerifiedGoogleEmail({}), false);
  });

  it("does not coerce untrusted truthy values into ownership proof", () => {
    assert.equal(hasVerifiedGoogleEmail({ email_verified: "true" }), false);
    assert.equal(hasVerifiedGoogleEmail({ email_verified: 1 }), false);
  });
});

function loginAttempt(email = "personal@example.com", signedInAs?: string) {
  const account = { type: "oidc", provider: "google", providerAccountId: "google-id" } as const;
  const profile = { email, email_verified: true };
  const user = { id: "personal", email };
  const links: string[] = [];
  let activations = 0;
  const config = withGoogleEmailVerification({
    providers: [],
    adapter: {
      createUser: async (data) => data,
      getUser: async (id) => ({ id, email: id + "@example.com", emailVerified: null }),
      linkAccount: async (link) => { links.push(link.userId); },
    },
    callbacks: {
      signIn: async () => { activations++; return true; },
      jwt: async ({ token }) => token,
    },
  }, async () => signedInAs ? { email: signedInAs } : null);
  return {
    create: async (userEmail = email) => config.adapter!.createUser!({ ...user, email: userEmail, emailVerified: null }),
    signIn: (userEmail = email, claims: Profile = profile) =>
      config.callbacks!.signIn!({ user: { ...user, email: userEmail }, account, profile: claims }),
    link: async (userId: string) => config.adapter!.linkAccount!({ ...account, userId }),
    issue: (userEmail: string) => config.callbacks!.jwt!({
      account, profile, user: { ...user, email: userEmail }, token: { email: userEmail }, trigger: "signIn",
    }),
    links, activations: () => activations,
  };
}

describe("Google sign-in and account ownership", () => {
  it("stores verification on the first Google registration only for the proven address in this request", async () => {
    const attempt = loginAttempt(" Personal@Example.com ");
    await assert.rejects(attempt.create(), /Google account/);
    assert.equal(await attempt.signIn(), true);
    await assert.rejects(attempt.create("work@example.com"), /Google account/);
    await assert.rejects(loginAttempt().create(), /Google account/);
    const created = await attempt.create();
    assert.equal(created.email, "personal@example.com");
    assert.ok(created.emailVerified instanceof Date);
  });

  it("stops a different existing session before account activation and allows same-account reauthentication", async () => {
    const switched = loginAttempt("personal@example.com", "work@example.com");
    assert.equal(await switched.signIn(), "/login?error=PreviousSession");
    assert.equal(switched.activations(), 0);
    const same = loginAttempt("personal@example.com", " Personal@Example.com ");
    assert.equal(await same.signIn(), true);
    assert.equal(same.activations(), 1);
  });

  it("stops a previously mislinked account before updating the other user", async () => {
    const attempt = loginAttempt();
    assert.equal(await attempt.signIn("work@example.com"), "/login?error=GoogleAccountMismatch");
    assert.equal(attempt.activations(), 0);
  });

  it("requires an email from the verified profile, even for an existing user", async () => {
    const attempt = loginAttempt();
    for (const claims of [{ email_verified: true }, { email: " ", email_verified: true },
      { email: "personal@example.com", email_verified: false }]) {
      assert.equal(await attempt.signIn(undefined, claims), false);
    }
    assert.equal(attempt.activations(), 0);
  });

  it("prevents linking a new Google account to a different signed-in user", async () => {
    const attempt = loginAttempt();
    assert.equal(await attempt.signIn(), true);
    await assert.rejects(attempt.link("work"), /Google account/);
    assert.deepEqual(attempt.links, []);
  });

  it("does not link or issue a Google session without successful verification in this request", async () => {
    const attempt = loginAttempt();
    await assert.rejects(attempt.link("personal"), /Google account/);
    assert.equal(await attempt.issue("personal@example.com"), null);
    assert.deepEqual(attempt.links, []);
  });

  it("preserves credentials and normal session refresh callbacks", async () => {
    const config = withGoogleEmailVerification({
      providers: [],
      adapter: {},
      callbacks: {
        signIn: async () => false,
        jwt: async () => null,
      },
    }, async () => { throw new Error("Only Google sign-in needs to read the previous session"); });
    const user = { id: "personal", email: "personal@example.com" };
    const account = { provider: "credentials", type: "credentials", providerAccountId: user.id } as const;
    assert.equal(await config.callbacks!.signIn!({ account, user }), false);
    assert.equal(await config.callbacks!.jwt!({ account: null, user, token: {} }), null);
  });

  it("keeps simultaneous logins isolated and accepts case and whitespace differences", async () => {
    const first = loginAttempt(" Personal@Example.com ");
    const second = loginAttempt("work@example.com");
    assert.equal(await first.signIn("personal@example.com"), true);
    assert.equal(await second.signIn(), true);
    await Promise.all([first.link("personal"), second.link("work")]);
    assert.deepEqual(first.links, ["personal"]);
    assert.deepEqual(second.links, ["work"]);
    assert.ok(await first.issue("personal@example.com"));
  });

  it("refuses to issue a session if the final user differs from the checked profile", async () => {
    const attempt = loginAttempt();
    assert.equal(await attempt.signIn(), true);
    assert.equal(await attempt.issue("work@example.com"), null);
  });
});
