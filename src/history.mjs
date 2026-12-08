export const SESSION_KEY = "datapulse.session.v1";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function newId(cryptoImpl = globalThis.crypto) {
  if (cryptoImpl && typeof cryptoImpl.randomUUID === "function") return cryptoImpl.randomUUID();
  if (!cryptoImpl || typeof cryptoImpl.getRandomValues !== "function") throw new Error("Secure browser randomness is unavailable.");
  const bytes = cryptoImpl.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function getSessionId(storage, cryptoImpl = globalThis.crypto) {
  try {
    const existing = storage?.getItem(SESSION_KEY);
    if (typeof existing === "string" && UUID_RE.test(existing)) return { id: existing, persistent: true };
  } catch { /* Storage may be disabled; keep a session only in memory. */ }
  const id = newId(cryptoImpl);
  try {
    storage?.setItem(SESSION_KEY, id);
    return { id, persistent: Boolean(storage) };
  } catch { return { id, persistent: false }; }
}

export function createRunId(cryptoImpl = globalThis.crypto) {
  return newId(cryptoImpl);
}
