const UNIT_MS = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 } as const;

// "500ms", "10s", "2m", "1h" -> milliseconds. Throws on anything else.
export const parseDuration = (text: string): number => {
  const match = /^(\d+)(ms|s|m|h)$/.exec(text.trim());
  if (!match) throw new Error(`Invalid duration "${text}": use a number with ms, s, m or h, like 30s`);
  return Number(match[1]) * UNIT_MS[match[2] as keyof typeof UNIT_MS];
};

// "10s,30s,2m" -> [10000, 30000, 120000]
export const parseDurationList = (text: string): number[] => text.split(',').map(parseDuration);
