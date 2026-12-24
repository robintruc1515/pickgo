import { ImageResponse } from 'next/og';
import type { NextRequest } from 'next/server';
import sharp from 'sharp';
import { BRAND_NAME } from '@/lib/brand';
import { loadPublicSharedMemoryAlbum } from '@/lib/memories/public-share-loader';

export const runtime = 'nodejs';

async function loadBeVietnamFont(): Promise<ArrayBuffer | null> {
  try {
    // Request CSS without a modern Chrome UA so Google Fonts returns TTF/OTF (Satori does not support wOF2)
    const cssRes = await fetch(
      'https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:wght@700&display=swap',
      {
        headers: {
          'User-Agent': 'curl/8.0.0',
        },
        signal: AbortSignal.timeout(2500),
      },
    );
    if (!cssRes.ok) return null;
    const cssText = await cssRes.text();
    const fontUrlMatch = cssText.match(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+\.(?:ttf|otf))\)/i);
    if (!fontUrlMatch?.[1]) return null;
    const fontRes = await fetch(fontUrlMatch[1], { signal: AbortSignal.timeout(2500) });
    if (!fontRes.ok) return null;
    const buf = await fontRes.arrayBuffer();
    // Guard against wOF2 signature (0x774F4632)
    const sig = new Uint8Array(buf.slice(0, 4));
    if (sig[0] === 0x77 && sig[1] === 0x4f && sig[2] === 0x46 && sig[3] === 0x32) {
      return null;
    }
    return buf;
  } catch {
    return null;
  }
}

async function fetchAsDataUri(
  url: string | null | undefined,
  width: number,
  height: number,
): Promise<string | null> {
  if (!url) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    const jpegBuf = await sharp(buf)
      .rotate()
      .resize(width, height, { fit: 'cover', position: 'centre' })
      .jpeg({ quality: 84 })
      .toBuffer();
    return `data:image/jpeg;base64,${jpegBuf.toString('base64')}`;
  } catch {
    return null;
  }
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ token: string }> },
) {
  const { token } = await context.params;
  const photoId = req.nextUrl.searchParams.get('photo');

  const [payload, fontBuffer] = await Promise.all([
    loadPublicSharedMemoryAlbum(token, photoId),
    loadBeVietnamFont(),
  ]);

  const fonts = fontBuffer
    ? [{ name: 'Be Vietnam Pro', data: fontBuffer, style: 'normal' as const, weight: 700 as const }]
    : undefined;
  const fontFamily = fontBuffer ? '"Be Vietnam Pro", sans-serif' : 'sans-serif';

  const headers = {
    'Cache-Control': 'public, max-age=3600, s-maxage=86400',
  };

  if (!payload) {
    return new ImageResponse(
      (
        <div
          style={{
            width: '1200px',
            height: '630px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            alignItems: 'center',
            background: 'linear-gradient(135deg, #0F3D2E 0%, #165B43 100%)',
            color: '#FFFFFF',
            fontFamily,
            padding: '48px',
          }}
        >
          <div style={{ fontSize: '42px', fontWeight: 800, color: '#C9A227', display: 'flex' }}>
            {`${BRAND_NAME} • Bảo tàng Kỷ niệm`}
          </div>
          <div style={{ fontSize: '26px', marginTop: '16px', color: '#E2E8F0' }}>
            Liên kết chia sẻ đã tắt hoặc không tồn tại
          </div>
        </div>
      ),
      { width: 1200, height: 630, fonts, headers },
    );
  }

  const targetPhoto = photoId
    ? payload.photos.find((p) => p.id === photoId) ?? payload.photos[0] ?? null
    : null;

  // Mode 1: Single photo deep-link (?photo=<id>)
  if (photoId && targetPhoto) {
    const [photoUri, logoUri] = await Promise.all([
      fetchAsDataUri(targetPhoto.display_url, 1200, 510),
      fetchAsDataUri(payload.club.logo_url, 96, 96),
    ]);

    return new ImageResponse(
      (
        <div
          style={{
            width: '1200px',
            height: '630px',
            display: 'flex',
            flexDirection: 'column',
            background: '#0F3D2E',
            fontFamily,
          }}
        >
          <div
            style={{
              width: '1200px',
              height: '510px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: '#09261C',
              overflow: 'hidden',
            }}
          >
            {photoUri ? (
              <img
                src={photoUri}
                alt={payload.album.title}
                width={1200}
                height={510}
                style={{ width: '1200px', height: '510px', objectFit: 'cover' }}
              />
            ) : (
              <div style={{ color: '#C9A227', fontSize: '36px', fontWeight: 800 }}>
                {payload.album.title}
              </div>
            )}
          </div>

          <div
            style={{
              height: '120px',
              width: '1200px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '0 40px',
              background: 'linear-gradient(90deg, #0F3D2E 0%, #165B43 100%)',
              borderTop: '4px solid #C9A227',
              color: '#FFFFFF',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '18px' }}>
              {logoUri ? (
                <img
                  src={logoUri}
                  alt={payload.club.name}
                  width={68}
                  height={68}
                  style={{ borderRadius: '16px', objectFit: 'cover', border: '2px solid #C9A227' }}
                />
              ) : (
                <div
                  style={{
                    width: '68px',
                    height: '68px',
                    borderRadius: '16px',
                    background: '#C9A227',
                    color: '#0F3D2E',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '28px',
                    fontWeight: 800,
                  }}
                >
                  {payload.club.name.slice(0, 2).toUpperCase()}
                </div>
              )}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <div style={{ fontSize: '28px', fontWeight: 800, color: '#FFFFFF' }}>
                  {payload.album.title.slice(0, 48)}
                </div>
                <div style={{ fontSize: '20px', color: '#FDE68A', fontWeight: 600 }}>
                  {payload.club.name}
                </div>
              </div>
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                background: 'rgba(201,162,39,0.2)',
                border: '2px solid #C9A227',
                borderRadius: '999px',
                padding: '10px 22px',
                fontSize: '20px',
                fontWeight: 800,
                color: '#FDE68A',
              }}
            >
              {`Verified • ${BRAND_NAME}`}
            </div>
          </div>
        </div>
      ),
      { width: 1200, height: 630, fonts, headers },
    );
  }

  // Mode 2: Album collage (up to 4 photos on right + Nordic Pine info card on left)
  const samplePhotos = payload.photos.slice(0, 4);
  const [logoUri, ...photoUris] = await Promise.all([
    fetchAsDataUri(payload.club.logo_url, 112, 112),
    ...samplePhotos.map((p) => fetchAsDataUri(p.display_url, 560, 440)),
  ]);
  const validUris = photoUris.filter((u): u is string => Boolean(u));

  return new ImageResponse(
    (
      <div
        style={{
          width: '1200px',
          height: '630px',
          display: 'flex',
          background: 'linear-gradient(135deg, #0F3D2E 0%, #165B43 100%)',
          fontFamily,
          padding: '28px',
          gap: '28px',
        }}
      >
        {/* Left Info Block */}
        <div
          style={{
            width: '490px',
            height: '574px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            padding: '20px 12px',
            color: '#FFFFFF',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
            {logoUri ? (
              <img
                src={logoUri}
                alt={payload.club.name}
                width={76}
                height={76}
                style={{ borderRadius: '18px', objectFit: 'cover', border: '2px solid #C9A227' }}
              />
            ) : (
              <div
                style={{
                  width: '76px',
                  height: '76px',
                  borderRadius: '18px',
                  background: '#C9A227',
                  color: '#0F3D2E',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '30px',
                  fontWeight: 800,
                }}
              >
                {payload.club.name.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <div style={{ fontSize: '18px', fontWeight: 700, color: '#FDE68A' }}>
                BẢO TÀNG KỶ NIỆM
              </div>
              <div style={{ fontSize: '26px', fontWeight: 800, color: '#FFFFFF' }}>
                {payload.club.name.slice(0, 28)}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div style={{ fontSize: '44px', fontWeight: 800, lineHeight: 1.18, color: '#FFFFFF' }}>
              {payload.album.title.slice(0, 56)}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
              <div
                style={{
                  background: '#C9A227',
                  color: '#0F3D2E',
                  borderRadius: '999px',
                  padding: '8px 18px',
                  fontSize: '20px',
                  fontWeight: 800,
                }}
              >
                {`${payload.total_photos} ảnh`}
              </div>
              {payload.album.season_label ? (
                <div
                  style={{
                    background: 'rgba(255,255,255,0.14)',
                    color: '#FFFFFF',
                    borderRadius: '999px',
                    padding: '8px 18px',
                    fontSize: '20px',
                    fontWeight: 700,
                  }}
                >
                  {payload.album.season_label.slice(0, 22)}
                </div>
              ) : null}
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            {payload.album.photographer_name ? (
              <div style={{ fontSize: '20px', color: '#D1FAE5', fontWeight: 700, display: 'flex' }}>
                {`Nhiếp ảnh: ${payload.album.photographer_name.slice(0, 32)}`}
              </div>
            ) : null}
            <div style={{ fontSize: '18px', color: '#A7F3D0', display: 'flex' }}>
              {`Lưu trữ vĩnh viễn trên ${BRAND_NAME}`}
            </div>
          </div>
        </div>

        {/* Right 4-Photo Collage Grid */}
        <div
          style={{
            width: '626px',
            height: '574px',
            display: 'flex',
            flexWrap: 'wrap',
            gap: '12px',
            background: 'rgba(255,255,255,0.08)',
            border: '3px solid #C9A227',
            borderRadius: '28px',
            padding: '12px',
          }}
        >
          {validUris.length === 0 ? (
            <div
              style={{
                width: '100%',
                height: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#FDE68A',
                fontSize: '28px',
                fontWeight: 700,
              }}
            >
              {payload.album.title}
            </div>
          ) : validUris.length === 1 ? (
            <img
              src={validUris[0]!}
              alt={payload.album.title}
              width={596}
              height={544}
              style={{ width: '596px', height: '544px', borderRadius: '18px', objectFit: 'cover' }}
            />
          ) : (
            validUris.slice(0, 4).map((uri, idx) => (
              <img
                key={idx}
                src={uri}
                alt={`${payload.album.title} ${idx + 1}`}
                width={292}
                height={validUris.length <= 2 ? 544 : 266}
                style={{
                  width: '292px',
                  height: validUris.length <= 2 ? '544px' : '266px',
                  borderRadius: '16px',
                  objectFit: 'cover',
                }}
              />
            ))
          )}
        </div>
      </div>
    ),
    { width: 1200, height: 630, fonts, headers },
  );
}
