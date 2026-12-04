import { createHmac } from "node:crypto";

// These values are public, synthetic and used exclusively by the loopback pilot.
export const mailbox = "comprobantes@correo-demo.example.invalid";
export const apiKey = "re_browser_fixture_only";
const signingKey = Buffer.from("bloqer-browser-intake-email-svix-fixture", "utf8");
export const signingSecret = "whsec_" + signingKey.toString("base64");
export const cdn = "originales.correo-demo.example.invalid";

export function signedDelivery(emailId, attachmentId, fileName) {
  const now = new Date();
  const timestamp = String(Math.floor(now.getTime() / 1000));
  const id = "msg_" + emailId;
  const body = JSON.stringify({ type: "email.received", created_at: now.toISOString(),
    data: { email_id: emailId, message_id: "<" + emailId + "@correo-demo.example.invalid>", created_at: now.toISOString(),
      from: "proveedor@example.invalid", to: [mailbox], cc: [], bcc: [], subject: "Comprobante de la demo",
      attachments: [{ id: attachmentId, filename: fileName, content_type: "application/pdf", content_disposition: "attachment", content_id: null }] } });
  const signature = createHmac("sha256", signingKey).update(id + "." + timestamp + "." + body).digest("base64");
  return { data: Buffer.from(body), headers: { "Content-Type": "application/json", "svix-id": id, "svix-timestamp": timestamp,
    "svix-signature": "v1," + signature } };
}
