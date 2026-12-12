export function createDesktopPolicy() {
  const origins = new Set();
  return {
    add(value) {
      try {
        const url = new URL(value);
        if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.username || url.password) return false;
        origins.add(url.origin); return true;
      } catch { return false; }
    },
    allows(value) { try { return origins.has(new URL(value).origin); } catch { return false; } },
    external(value) {
      try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password; } catch { return false; }
    },
    reset() { origins.clear(); },
  };
}
