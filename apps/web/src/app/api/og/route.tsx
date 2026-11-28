import { ImageResponse } from 'next/og';
import type { NextRequest } from 'next/server';
import { BRAND_NAME } from '@/lib/brand';

export const runtime = 'edge';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const title = searchParams.get('title') || `${BRAND_NAME} Pickleball`;
  const club = searchParams.get('club') || 'CLB Pickleball';
  const subtitle = searchParams.get('subtitle') || 'Live Scoreboard & Lịch thi đấu';

  return new ImageResponse(
    (
      <div
        style={{
          width: '1200px',
          height: '630px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: '64px',
          background: 'linear-gradient(135deg, #0052CC 0%, #0068FF 55%, #0091FF 100%)',
          color: '#ffffff',
          fontFamily: 'sans-serif',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
          <div
            style={{
              background: '#A3E635',
              color: '#0F172A',
              padding: '10px 22px',
              borderRadius: '999px',
              fontSize: '26px',
              fontWeight: 700,
            }}
          >
            {club}
          </div>
          <div style={{ fontSize: '26px', color: '#DBEAFE', fontWeight: 700 }}>
            {BRAND_NAME}
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
          <div style={{ fontSize: '64px', fontWeight: 800, lineHeight: 1.15 }}>
            {title.slice(0, 60)}
          </div>
          <div style={{ fontSize: '32px', color: '#E0F2FE', fontWeight: 500 }}>
            {subtitle}
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '24px', color: '#BAE6FD' }}>
          <span>Chat nhóm • Lịch sân • Bốc thăm • Tỷ số Real-time</span>
          <span>{BRAND_NAME} Vietnam</span>
        </div>
      </div>
    ),
    { width: 1200, height: 630 },
  );
}
