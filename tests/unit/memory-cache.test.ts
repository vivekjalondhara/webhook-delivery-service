// ** Common **
import { createMemoryCache } from '@/common/memory-cache';

describe('memory cache (worker L1)', () => {
  afterEach(() => jest.useRealTimers());

  it('returns a value until its TTL runs out', () => {
    jest.useFakeTimers();
    const cache = createMemoryCache<string>(10);
    cache.set('a', 'x', 1000);
    expect(cache.get('a')).toBe('x');
    jest.advanceTimersByTime(1000);
    expect(cache.get('a')).toBeUndefined();
    expect(cache.size()).toBe(0); // an expired entry is dropped when read
  });

  it('evicts the least recently used entry past its size', () => {
    const cache = createMemoryCache<number>(2);
    cache.set('a', 1, 60_000);
    cache.set('b', 2, 60_000);
    cache.get('a'); // a is now more recent than b
    cache.set('c', 3, 60_000);
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')).toBe(1);
    expect(cache.get('c')).toBe(3);
  });

  it('keeps nothing with a TTL of 0 or less, and forgets on delete', () => {
    const cache = createMemoryCache<number>(2);
    cache.set('a', 1, 0);
    expect(cache.get('a')).toBeUndefined();
    cache.set('b', 2, 60_000);
    cache.delete('b');
    expect(cache.get('b')).toBeUndefined();
  });
});
