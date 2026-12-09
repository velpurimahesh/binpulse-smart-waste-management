// BinPulse was built with a built-in key-value storage API (window.storage).
// Outside that environment it doesn't exist, so this shim provides the same
// interface using the browser's localStorage. Data stays in this browser only.
if (typeof window !== "undefined" && !window.storage) {
  const PREFIX = "binpulse:";
  window.storage = {
    async get(key) {
      const value = localStorage.getItem(PREFIX + key);
      if (value === null) throw new Error("Key not found");
      return { key, value };
    },
    async set(key, value) {
      localStorage.setItem(PREFIX + key, value);
      return { key, value };
    },
    async delete(key) {
      localStorage.removeItem(PREFIX + key);
      return { key, deleted: true };
    },
    async list(prefix = "") {
      const keys = Object.keys(localStorage)
        .filter((k) => k.startsWith(PREFIX + prefix))
        .map((k) => k.slice(PREFIX.length));
      return { keys, prefix };
    },
  };
}
