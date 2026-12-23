export const EMAIL_CHANGE_COOKIE = "bloqer_email_change";
export const EMAIL_CHANGE_PATH = "/confirmar-cambio-email";
export const emailChangeCookieOptions = {
  path: EMAIL_CHANGE_PATH, httpOnly: true, secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const, maxAge: 3600,
};
