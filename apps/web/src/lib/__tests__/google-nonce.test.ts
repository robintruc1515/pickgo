import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { clampGisButtonWidth, generateGoogleNonce } from '../google-nonce';

describe('generateGoogleNonce', () => {
  it('generates a random rawNonce and matching SHA-256 hex hashedNonce', async () => {
    const first = await generateGoogleNonce();
    const second = await generateGoogleNonce();

    expect(first.rawNonce).toMatch(/^[0-9a-f]{64}$/);
    expect(first.hashedNonce).toMatch(/^[0-9a-f]{64}$/);
    expect(first.rawNonce).not.toBe(second.rawNonce);

    const expectedHash = createHash('sha256').update(first.rawNonce, 'utf8').digest('hex');
    expect(first.hashedNonce).toBe(expectedHash);
  });
});

describe('clampGisButtonWidth', () => {
  it('clamps container width cleanly into [240, 400]', () => {
    expect(clampGisButtonWidth(0)).toBe(316);
    expect(clampGisButtonWidth(-10)).toBe(316);
    expect(clampGisButtonWidth(180)).toBe(240);
    expect(clampGisButtonWidth(316.8)).toBe(316);
    expect(clampGisButtonWidth(520)).toBe(400);
  });
});
