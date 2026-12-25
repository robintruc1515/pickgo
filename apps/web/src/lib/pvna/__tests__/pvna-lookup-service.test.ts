import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  extractPvnaCodeFromInput,
  hashLookupKey,
  maskVnPhone,
  normalizeVnPhone,
} from '../pvna-lookup-service';

describe('pvna-lookup-service helpers', () => {
  it('normalizes Vietnamese phone numbers across +84, 84, dots, spaces, and 9-digit formats', () => {
    expect(normalizeVnPhone('+84 905 123 456')).toBe('0905123456');
    expect(normalizeVnPhone('84905.123.456')).toBe('0905123456');
    expect(normalizeVnPhone('0905-123-456')).toBe('0905123456');
    expect(normalizeVnPhone('905123456')).toBe('0905123456');
    expect(normalizeVnPhone('123')).toBeNull();
    expect(normalizeVnPhone('')).toBeNull();
  });

  it('masks Vietnamese phone numbers without leaking raw digits (Zero PII)', () => {
    const masked = maskVnPhone('0905123456');
    expect(masked).toBe('0905***456');
    expect(masked).not.toContain('123');
  });

  it('produces deterministic HMAC-SHA256 hashes that never contain raw phone', () => {
    const h1 = hashLookupKey('phone_hash', '0905123456');
    const h2 = hashLookupKey('phone_hash', '0905123456');
    const h3 = hashLookupKey('phone_hash', '0905123457');
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
    expect(h1).toHaveLength(64);
    expect(h1).not.toContain('0905123456');
  });

  it('extracts PVNA codes safely from raw codes and allowlisted pvna.vn URLs only', () => {
    expect(extractPvnaCodeFromInput('TPB0KO42')).toEqual({
      code: 'TPB0KO42',
      profileUrl: null,
    });
    expect(
      extractPvnaCodeFromInput('https://pvna.vn/players?search=TPB0KO42'),
    ).toEqual({
      code: 'TPB0KO42',
      profileUrl: 'https://pvna.vn/players?search=TPB0KO42',
    });
    // SSRF guard: non-pvna domains must be rejected
    expect(extractPvnaCodeFromInput('https://evil.example.com/players?search=TPB0KO42')).toEqual({
      code: null,
      profileUrl: null,
    });
  });
});
