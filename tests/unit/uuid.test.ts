import { uuidv7 } from '@/utils/uuid';

describe('uuidv7', () => {
  it('is a valid version 7 UUID', () => {
    expect(uuidv7()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('starts with the current time in ms, so ids sort by creation time', () => {
    const before = Date.now();
    const id = uuidv7();
    const ms = parseInt(id.replace(/-/g, '').slice(0, 12), 16);
    expect(ms).toBeGreaterThanOrEqual(before);
    expect(ms).toBeLessThanOrEqual(Date.now());
  });

  it('is unique', () => {
    expect(new Set(Array.from({ length: 1000 }, uuidv7)).size).toBe(1000);
  });
});
