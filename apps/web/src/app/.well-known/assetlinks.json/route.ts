import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/**
 * Digital Asset Links endpoint required for Google Play Trusted Web Activity (TWA).
 * Supports multiple comma-separated SHA-256 fingerprints (Upload Key + Play App Signing Key).
 */
export async function GET() {
  const packageName = process.env.ANDROID_PACKAGE_NAME?.trim() || 'live.pickgo.app';
  const fingerprints = (process.env.ANDROID_SHA256_FINGERPRINTS || '')
    .split(',')
    .map((fp) => fp.trim())
    .filter(Boolean);

  const payload = [
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: packageName,
        sha256_cert_fingerprints: fingerprints,
      },
    },
  ];

  return NextResponse.json(payload, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  });
}
