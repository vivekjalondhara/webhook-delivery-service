// ** Core **
import { randomBytes } from 'node:crypto';

// UUIDv7 (RFC 9562): first 48 bits are Unix time in ms, the rest random. New ids land at the end of
// the primary-key B-tree instead of a random page, so big tables (deliveries, attempts) insert faster.
// Postgres 16 has no uuidv7(), so ids are made here; the migrations' gen_random_uuid() only covers raw inserts.
export const uuidv7 = (): string => {
  const bytes = randomBytes(16);
  bytes.writeUIntBE(Date.now(), 0, 6);
  bytes[6] = (bytes[6] & 0x0f) | 0x70; // version 7
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC variant
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};
