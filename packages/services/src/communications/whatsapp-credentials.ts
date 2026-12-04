import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export type WhatsAppKeyRing = { current: string; keys: Record<string, string> };
export type WhatsAppCredentialScope = { tenantId: string; companyId: string; id: string };
const aad = (scope: WhatsAppCredentialScope) => Buffer.from(JSON.stringify(["bloqer-whatsapp-v1", scope.tenantId, scope.companyId, scope.id]));
function key(ring: WhatsAppKeyRing, version: string) {
  const value = ring.keys[version];
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(version) || !value || !/^[a-f0-9]{64}$/i.test(value)) throw new Error("WhatsApp credential configuration unavailable");
  return Buffer.from(value, "hex");
}
export function encryptWhatsAppCredential(token: string, scope: WhatsAppCredentialScope, ring: WhatsAppKeyRing) {
  if (!token || token.length > 8192 || /[\s\u0000-\u001f\u007f]/.test(token)) throw new Error("Invalid WhatsApp credential");
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(ring, ring.current), nonce);
  cipher.setAAD(aad(scope));
  const bytes = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return { credentialKeyVersion: ring.current, accessTokenCiphertext: ["v1", nonce.toString("base64url"), cipher.getAuthTag().toString("base64url"), bytes.toString("base64url")].join(".") };
}
export function decryptWhatsAppCredential(row: WhatsAppCredentialScope & { credentialKeyVersion: string | null; accessTokenCiphertext: string | null }, ring: WhatsAppKeyRing): string {
  try {
    const parts = row.accessTokenCiphertext?.split(".");
    if (!row.credentialKeyVersion || !parts || parts.length !== 4 || parts[0] !== "v1" || parts.slice(1).some(x => !/^[A-Za-z0-9_-]+$/.test(x))) throw new Error();
    const nonce = Buffer.from(parts[1]!, "base64url"), tag = Buffer.from(parts[2]!, "base64url"), bytes = Buffer.from(parts[3]!, "base64url");
    if (nonce.length !== 12 || tag.length !== 16 || bytes.length > 8192) throw new Error();
    const cipher = createDecipheriv("aes-256-gcm", key(ring, row.credentialKeyVersion), nonce);
    cipher.setAAD(aad(row)); cipher.setAuthTag(tag);
    return Buffer.concat([cipher.update(bytes), cipher.final()]).toString("utf8");
  } catch { throw new Error("WhatsApp credential unavailable"); }
}
