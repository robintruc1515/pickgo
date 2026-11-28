import { ImageResponse } from 'next/og';
import type { NextRequest } from 'next/server';

export const runtime = 'edge';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const title = searchParams.get('title') || 'TournamentOS Pickleball';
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
          background: 'linear-gradient(135deg, #064e3b 0%, #047857 55%, #065f46 100%)',
          color: '#ffffff',
          fontFamily: 'sans-serif',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
          <div
            style={{
              background: '#22c55e',
              color: '#052e16',
              padding: '10px 22px',
              borderRadius: '999px',
              fontSize: '26px',
              fontWeight: 700,
            }}
          >
            {club}
          </div>
          <div style={{ fontSize: '24px', color: '#a7f3d0', fontWeight: 600 }}>
            TournamentOS
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
          <div style={{ fontSize: '64px', fontWeight: 800, lineHeight: 1.15 }}>
            {title.slice(0, 60)}
          </div>
          <div style={{ fontSize: '32px', color: '#d1fae5', fontWeight: 500 }}>
            {subtitle}
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '24px', color: '#6ee7b7' }}>
          <span>Bốc thăm • Xếp lịch • Tỷ số Real-time • BXH Tự động</span>
          <span>Pickleball Vietnam</span>
        </div>
      </div>
    ),
    { width: 1200, height: 630 },
  );
}
