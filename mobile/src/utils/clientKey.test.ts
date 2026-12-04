import { newClientKey } from "./clientKey";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("newClientKey", () => {
  it("makes a v4-shaped key without Web Crypto, a different one each call", () => {
    const saved = (globalThis as { crypto?: unknown }).crypto;
    Object.defineProperty(globalThis, "crypto", { value: undefined, configurable: true, writable: true });
    try {
      const a = newClientKey();
      expect(a).toMatch(UUID);
      expect(newClientKey()).not.toBe(a);
    } finally {
      Object.defineProperty(globalThis, "crypto", { value: saved, configurable: true, writable: true });
    }
  });

  it("uses crypto.randomUUID when the runtime has it", () => {
    const saved = (globalThis as { crypto?: unknown }).crypto;
    const randomUUID = jest.fn(() => "3f2b8c1e-9d4a-4c6b-8e2f-1a2b3c4d5e6f");
    Object.defineProperty(globalThis, "crypto", { value: { randomUUID }, configurable: true, writable: true });
    try {
      expect(newClientKey()).toBe("3f2b8c1e-9d4a-4c6b-8e2f-1a2b3c4d5e6f");
    } finally {
      Object.defineProperty(globalThis, "crypto", { value: saved, configurable: true, writable: true });
    }
  });
});
