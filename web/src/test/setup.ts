import "@testing-library/jest-dom/vitest";

/**
 * jsdom provides `localStorage`, but vitest's jsdom environment copies it onto the
 * global as a plain empty object rather than the real `Storage`, so `clear()` and
 * friends are missing. The session module keeps the vendor's token there, so the
 * tests need a working one.
 *
 * This installs an in-memory `Storage` only when the environment's is unusable. It
 * is test scaffolding: it does not make a broken browser work, and the product code
 * still guards against storage being unavailable (`src/api/session.ts`).
 */
function isUsableStorage(value: unknown): value is Storage {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as Storage).getItem === "function" &&
    typeof (value as Storage).clear === "function"
  );
}

if (!isUsableStorage(window.localStorage)) {
  const items = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: (key) => items.get(key) ?? null,
    key: (index) => Array.from(items.keys())[index] ?? null,
    removeItem: (key) => void items.delete(key),
    setItem: (key, value) => void items.set(key, String(value)),
  };
  Object.defineProperty(window, "localStorage", { value: storage, configurable: true });
}
