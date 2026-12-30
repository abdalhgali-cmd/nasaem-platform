// Encrypted at rest: AES-256-GCM with the key in the environment (32 bytes,
// base64 or hex). `owner` is bound to the value, so a sealed value copied to
// another customer's row does not open.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export function readKey(text) {
  const value = String(text || "").trim();
  const key = /^[0-9a-f]{64}$/i.test(value) ? Buffer.from(value, "hex") : Buffer.from(value, "base64");
  return key.length === 32 ? key : null;
}
export function seal(data, key, owner) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(owner));
  const body = Buffer.concat([cipher.update(JSON.stringify(data), "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), body.toString("base64url")].join(".");
}
/** null when the key, the owner or the value is not the right one. */
export function unseal(text, key, owner) {
  try {
    const [version, iv, tag, body] = String(text).split(".");
    if (version !== "v1") return null;
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url")).setAAD(Buffer.from(owner)).setAuthTag(Buffer.from(tag, "base64url"));
    return JSON.parse(Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]).toString("utf8"));
  } catch { return null; }
}
