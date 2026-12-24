// ============================================================================
// Zalo Post Formatters (Zero PII — clean Vietnamese emoji templates)
// ============================================================================
import { BRAND_NAME } from '../brand.js';

export interface ZaloRegistrationPostInput {
  eventName: string;
  clubName?: string | null;
  dateText: string;
  location?: string | null;
  formatOrFee?: string | null;
  registeredCount?: number | null;
  maxSlots?: number | null;
  registerUrl: string;
}

export interface ZaloDrawResultPostInput {
  tournamentName: string;
  categoryName?: string | null;
  groups: Array<{
    groupName: string;
    teams: Array<{ name: string; isFixedPair?: boolean }>;
  }>;
  liveUrl: string;
}

export interface ZaloLiveCallPostInput {
  tournamentName: string;
  liveMatches: Array<{
    courtName: string;
    team1: string;
    team2: string;
    scoreText?: string | null;
  }>;
  upNextMatches: Array<{
    courtName?: string | null;
    team1: string;
    team2: string;
  }>;
  liveUrl: string;
}

export interface ZaloRecapAndFeePostInput {
  title: string;
  highlights?: string[];
  podium?: Array<{ rank: number; teamName: string }>;
  feeSummary?: string | null;
  unpaidMembers?: Array<{ name: string; amountDue: number }>;
  paymentUrl?: string | null;
}

export interface ZaloMemoryAlbumPostInput {
  clubName: string;
  albumTitle: string;
  seasonLabel?: string | null;
  totalPhotos: number;
  photographerName?: string | null;
  taggedNames?: string[] | null;
  shareUrl: string;
  photoId?: string | null;
}

function safe(val: string | null | undefined, fallback = ''): string {
  return typeof val === 'string' && val.trim() ? val.trim() : fallback;
}

const CANONICAL_SHARE_ORIGIN = 'https://pickgo.live';

export function normalizeShareUrl(rawUrl: string | null | undefined): string {
  const trimmed = safe(rawUrl);
  if (!trimmed) return '';
  if (trimmed.startsWith('/')) {
    return `${CANONICAL_SHARE_ORIGIN}${trimmed}`;
  }
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (host === 'vercel.app' || host.endsWith('.vercel.app')) {
      return `${CANONICAL_SHARE_ORIGIN}${parsed.pathname}${parsed.search}${parsed.hash}`;
    }
    return trimmed;
  } catch {
    return trimmed;
  }
}

function formatVnd(amount: number): string {
  return `${Math.round(amount).toLocaleString('vi-VN')}đ`;
}

/**
 * 1. Bản tin mở đăng ký giải hoặc buổi sinh hoạt CLB (không chứa PII).
 */
export function formatZaloRegistrationPost(data: ZaloRegistrationPostInput): string {
  const lines: string[] = [
    `🎾 MỜI ĐĂNG KÝ: ${safe(data.eventName, 'Giải Pickleball').toUpperCase()}`,
  ];

  if (safe(data.clubName)) {
    lines.push(`🏆 CLB: ${safe(data.clubName)}`);
  }
  lines.push(`📅 Thời gian: ${safe(data.dateText, 'Đang cập nhật')}`);
  if (safe(data.location)) {
    lines.push(`📍 Địa điểm: ${safe(data.location)}`);
  }
  if (safe(data.formatOrFee)) {
    lines.push(`📋 Thể thức / Phí: ${safe(data.formatOrFee)}`);
  }
  if (typeof data.registeredCount === 'number') {
    const cap = typeof data.maxSlots === 'number' && data.maxSlots > 0 ? `/${data.maxSlots}` : '';
    lines.push(`👥 Đã đăng ký: ${data.registeredCount}${cap} suất`);
  }

  const normalizedUrl = normalizeShareUrl(data.registerUrl);
  if (normalizedUrl) {
    lines.push('', `👉 Đăng ký ngay tại đây:`, normalizedUrl);
  }
  return lines.join('\n');
}

/**
 * 2. Bản tin công bố kết quả bốc thăm.
 */
export function formatZaloDrawResultPost(data: ZaloDrawResultPostInput): string {
  const lines: string[] = [
    `🎲 KẾT QUẢ BỐC THĂM: ${safe(data.tournamentName, 'Giải Pickleball').toUpperCase()}`,
  ];

  if (safe(data.categoryName)) {
    lines.push(`🏅 Nội dung: ${safe(data.categoryName)}`);
  }

  for (const grp of data.groups) {
    lines.push('', `📌 ${safe(grp.groupName, 'Bảng đấu')}:`);
    grp.teams.forEach((t, idx) => {
      const tag = t.isFixedPair ? ' [Cặp cố định]' : '';
      lines.push(`  ${idx + 1}. ${safe(t.name, 'Đội')}${tag}`);
    });
  }

  const normalizedLiveUrl = normalizeShareUrl(data.liveUrl);
  if (normalizedLiveUrl) {
    lines.push('', `📺 Xem lịch thi đấu & BXH trực tiếp:`, normalizedLiveUrl);
  }
  return lines.join('\n');
}

/**
 * 3. Bản tin gọi sân & tiến độ nhanh.
 */
export function formatZaloLiveCallPost(data: ZaloLiveCallPostInput): string {
  const lines: string[] = [
    `📣 GỌI SÂN TRỰC TIẾP: ${safe(data.tournamentName, 'Giải Pickleball').toUpperCase()}`,
  ];

  if (data.liveMatches.length > 0) {
    lines.push('', '🔥 ĐANG THI ĐẤU:');
    for (const m of data.liveMatches) {
      const score = safe(m.scoreText) ? ` (${safe(m.scoreText)})` : '';
      lines.push(`  • ${safe(m.courtName, 'Sân')}: ${safe(m.team1, 'Đội 1')} vs ${safe(m.team2, 'Đội 2')}${score}`);
    }
  }

  if (data.upNextMatches.length > 0) {
    lines.push('', '⏳ CHUẨN BỊ RA SÂN:');
    for (const m of data.upNextMatches) {
      const court = safe(m.courtName) ? `${safe(m.courtName)} — ` : '';
      lines.push(`  • ${court}${safe(m.team1, 'Đội 1')} vs ${safe(m.team2, 'Đội 2')}`);
    }
  }

  const normalizedLiveUrl = normalizeShareUrl(data.liveUrl);
  if (normalizedLiveUrl) {
    lines.push('', `📺 Theo dõi tỷ số Real-time:`, normalizedLiveUrl);
  }
  return lines.join('\n');
}

/**
 * 4. Bản tin tổng kết giải / chia tiền Gala / đóng quỹ (không chứa SĐT/email).
 */
export function formatZaloRecapAndFeePost(data: ZaloRecapAndFeePostInput): string {
  const lines: string[] = [
    `🏆 TỔNG KẾT & QUỸ: ${safe(data.title, 'Giải Pickleball').toUpperCase()}`,
  ];

  if (data.podium && data.podium.length > 0) {
    lines.push('', '🥇 VINH DANH CHUNG CUỘC:');
    for (const p of data.podium) {
      const medal = p.rank === 1 ? '🥇' : p.rank === 2 ? '🥈' : p.rank === 3 ? '🥉' : `#${p.rank}`;
      lines.push(`  ${medal} Hạng ${p.rank}: ${safe(p.teamName, 'Đội')}`);
    }
  }

  if (data.highlights && data.highlights.length > 0) {
    lines.push('');
    for (const h of data.highlights) {
      if (safe(h)) lines.push(`• ${safe(h)}`);
    }
  }

  if (safe(data.feeSummary)) {
    lines.push('', `💰 Mức đóng phí (đã làm tròn 1.000đ): ${safe(data.feeSummary)}`);
  }

  if (data.unpaidMembers && data.unpaidMembers.length > 0) {
    lines.push('', '⏳ Thành viên chưa hoàn tất đóng phí:');
    for (const m of data.unpaidMembers) {
      lines.push(`  - ${safe(m.name, 'Thành viên')}: ${formatVnd(m.amountDue)}`);
    }
  }

  const normalizedPaymentUrl = normalizeShareUrl(data.paymentUrl);
  if (normalizedPaymentUrl) {
    lines.push('', `💳 Mở QR chuyển khoản / Quỹ CLB:`, normalizedPaymentUrl);
  }

  lines.push('', `— ${BRAND_NAME}`);

  return lines.join('\n');
}

/**
 * 5. Bản tin chia sẻ Album / Ảnh Bảo tàng Kỷ niệm qua Zalo (Zero PII).
 */
export function formatZaloMemoryAlbumPost(data: ZaloMemoryAlbumPostInput): string {
  const clubName = safe(data.clubName, 'CLB Pickleball');
  const albumTitle = safe(data.albumTitle, 'Album Kỷ Niệm');
  const season = safe(data.seasonLabel);
  const titleLine = season ? `${albumTitle} (${season})` : albumTitle;

  const lines: string[] = [
    `📸 BẢO TÀNG KỶ NIỆM — ${clubName.toUpperCase()}`,
    `🖼️ Album: ${titleLine}`,
    `✨ Tổng cộng: ${Math.max(0, Math.floor(Number(data.totalPhotos) || 0))} khoảnh khắc đẹp`,
  ];

  const photographer = safe(data.photographerName);
  if (photographer) {
    lines.push(`📷 Nhiếp ảnh: ${photographer}`);
  }

  const cleanTags = Array.from(
    new Set(
      (data.taggedNames ?? [])
        .map((n) => safe(n))
        .filter((n) => n.length > 0 && !/@|\b0\d{8,10}\b/.test(n)),
    ),
  );
  if (cleanTags.length > 0) {
    const head = cleanTags.slice(0, 5).join(', ');
    const extra = cleanTags.length > 5 ? ` +${cleanTags.length - 5} người khác` : '';
    lines.push(`🏷️ Góp mặt: ${head}${extra}`);
  }

  let finalUrl = normalizeShareUrl(data.shareUrl);
  const photoId = safe(data.photoId);
  if (finalUrl && photoId) {
    try {
      const parsed = new URL(finalUrl);
      parsed.searchParams.set('photo', photoId);
      finalUrl = parsed.toString();
    } catch {
      const sep = finalUrl.includes('?') ? '&' : '?';
      finalUrl = `${finalUrl}${sep}photo=${encodeURIComponent(photoId)}`;
    }
  }

  lines.push(
    '',
    '💾 Ảnh được lưu vĩnh viễn trên Bảo tàng PickGo, không lo Zalo xóa hạn.',
  );

  if (finalUrl) {
    lines.push(`👉 Xem & tải ảnh nét tại đây:`, finalUrl);
  }

  lines.push('', `— ${BRAND_NAME}`);
  return lines.join('\n');
}
