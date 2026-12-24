// Local stand-in for the platform's `sdk`. `local` is the test/dev side of it.
export { db } from './sdk-db.js';

export class EndpointError extends Error {
  constructor(description, parameters = {}) {
    super(description);
    this.parameters = parameters;
  }
}
export class InputFile {
  constructor(bytes, filename, { type } = {}) {
    Object.assign(this, { bytes, filename, type });
  }
}

export const local = {
  apiCalls: [],
  queue: [],
  onApiCall: () => ({ message_id: 1 }),
  fetch: async () => { throw new Error('No fetch handler'); },
  reset() {
    this.apiCalls.length = 0;
    this.queue.length = 0;
    cache.clear();
    kv.clear();
  },
};

export const api = new Proxy({}, {
  get: (_target, method) => async params => {
    local.apiCalls.push({ method, params });
    return local.onApiCall(method, params);
  },
});

export const fetch = (url, options) => local.fetch(url, options);

export const tasks = {
  async enqueue(name, input = {}) {
    if (local.queue.length >= 10) throw new Error('LIMIT_EXCEEDED');
    local.queue.push({ name, input: JSON.parse(JSON.stringify(input)) });
  },
};

function createStore() {
  const values = new Map();
  const read = key => {
    if (!/^[\w\-.:/]{1,128}$/.test(key)) throw new Error(`INVALID_REQUEST: ${key}`);
    const entry = values.get(key);
    return entry && entry.expiresAt > Date.now() ? entry : undefined;
  };
  const expiry = ttl => (ttl ? Date.now() + ttl * 1000 : Infinity);
  return {
    get: async key => read(key)?.value ?? null,
    getMany: async keys => keys.map(key => read(key)?.value ?? null),
    async compareAndSwap(key, expected, value, { ttl } = {}) {
      const current = read(key)?.value ?? null;
      if (JSON.stringify(current) !== JSON.stringify(expected)) return { ok: false, value: current };
      values.set(key, { value: JSON.parse(JSON.stringify(value)), expiresAt: expiry(ttl) });
      return { ok: true, value };
    },
    async set(key, value, { ttl } = {}) {
      read(key);
      values.set(key, { value, expiresAt: expiry(ttl) });
      return true;
    },
    async incr(key, delta = 1, { ttl } = {}) {
      const entry = read(key) ?? { value: 0, expiresAt: expiry(ttl) };
      entry.value += delta;
      values.set(key, entry);
      return entry.value;
    },
    clear: () => values.clear(),
  };
}
export const cache = createStore();
export const kv = createStore();
