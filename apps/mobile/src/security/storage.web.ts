/**
 * Browser build: used only to test the app on a computer. localStorage is NOT a secure
 * store; the web build is not a product target.
 */
export const storage = {
  get: async (key: string) => globalThis.localStorage?.getItem(key) ?? null,
  set: async (key: string, value: string) => globalThis.localStorage?.setItem(key, value),
  remove: async (key: string) => globalThis.localStorage?.removeItem(key),
};
