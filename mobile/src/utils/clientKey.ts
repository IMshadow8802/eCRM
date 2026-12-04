/**
 * A v4-shaped UUID naming one opened form, so a save retried after a lost answer is
 * recognised by the server instead of saved twice. Hermes has no Web Crypto and the app
 * adds no native module for this; uniqueness, not secrecy, is all an idempotency key needs.
 */
export function newClientKey(): string {
  const native = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto?.randomUUID;
  if (native) return native.call((globalThis as { crypto?: object }).crypto);
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    return (c === "x" ? r : (r % 4) + 8).toString(16);
  });
}
