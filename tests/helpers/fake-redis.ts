// In-memory Redis with just the commands the session store (and the cache invalidation) uses.
// Use with: jest.mock('<path>/src/common/redis', () => require('<path>/tests/helpers/fake-redis'));
const data = new Map<string, string>();
// Pub/Sub messages sent, for assertions: [channel, message].
export const published: [string, string][] = [];

export const redis = {
  get: async (key: string) => data.get(key) ?? null,
  set: async (key: string, value: string) => void data.set(key, value),
  expire: async () => 1,
  del: async (keys: string[]) => keys.forEach((key) => data.delete(key)),
  publish: async (channel: string, message: string) => {
    published.push([channel, message]);
    return 0;
  },
};
