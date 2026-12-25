export type FeedbackType = 'bug' | 'feature';

export type FeedbackCategory =
  | 'tournaments'
  | 'clubs'
  | 'feed_chat'
  | 'profile_card'
  | 'media_r2'
  | 'performance'
  | 'other';

export type FeedbackStatus = 'new' | 'acknowledged' | 'in_progress' | 'resolved' | 'closed';

export type FeedbackPriority = 'low' | 'normal' | 'high' | 'urgent';

export interface FeedbackDeviceContext {
  page_path?: string;
  user_agent?: string;
  os?: string;
  is_pwa?: boolean;
  in_app_browser?: string | null;
  viewport?: string;
}

export interface AppFeedbackItem {
  id: string;
  user_id: string;
  club_id: string | null;
  type: FeedbackType;
  category: FeedbackCategory;
  title: string;
  description: string;
  screenshots: string[];
  device_context: FeedbackDeviceContext;
  status: FeedbackStatus;
  priority: FeedbackPriority;
  is_public_roadmap: boolean;
  upvote_count: number;
  admin_reply: string | null;
  admin_replied_by: string | null;
  admin_replied_at: string | null;
  created_at: string;
  updated_at: string;
  // Optional enriched fields for UI
  author_name?: string | null;
  author_avatar_url?: string | null;
  club_name?: string | null;
  viewer_upvoted?: boolean;
}

export const FEEDBACK_CATEGORIES: Array<{ id: FeedbackCategory; label: string }> = [
  { id: 'tournaments', label: 'Giải đấu' },
  { id: 'clubs', label: 'CLB' },
  { id: 'feed_chat', label: 'Tường nhà & Chat' },
  { id: 'profile_card', label: 'Hồ sơ & Thẻ VĐV' },
  { id: 'media_r2', label: 'Ảnh & Video' },
  { id: 'performance', label: 'Tốc độ / Mạng' },
  { id: 'other', label: 'Khác' },
];

export const FEEDBACK_CATEGORY_LABELS: Record<FeedbackCategory, string> = {
  tournaments: 'Giải đấu',
  clubs: 'CLB',
  feed_chat: 'Tường nhà & Chat',
  profile_card: 'Hồ sơ & Thẻ VĐV',
  media_r2: 'Ảnh & Video',
  performance: 'Tốc độ / Mạng',
  other: 'Khác',
};

export const FEEDBACK_STATUS_META: Record<
  FeedbackStatus,
  { label: string; emoji: string; badgeClass: string }
> = {
  new: {
    label: 'Mới gửi',
    emoji: '🆕',
    badgeClass: 'bg-amber-50 text-amber-900 border-[#C9A227]/50',
  },
  acknowledged: {
    label: 'Đã tiếp nhận',
    emoji: '👀',
    badgeClass: 'bg-sky-50 text-sky-900 border-sky-200',
  },
  in_progress: {
    label: 'Đang làm',
    emoji: '🛠️',
    badgeClass: 'bg-indigo-50 text-indigo-900 border-indigo-200',
  },
  resolved: {
    label: 'Đã ra mắt / Sửa xong',
    emoji: '✅',
    badgeClass: 'bg-[#ECFDF5] text-[#0F3D2E] border-[#0F3D2E]/25',
  },
  closed: {
    label: 'Đã đóng',
    emoji: '📁',
    badgeClass: 'bg-slate-100 text-slate-600 border-slate-200',
  },
};

export const FEEDBACK_PRIORITY_META: Record<
  FeedbackPriority,
  { label: string; badgeClass: string }
> = {
  low: { label: 'Thấp', badgeClass: 'bg-slate-100 text-slate-600 border-slate-200' },
  normal: { label: 'Bình thường', badgeClass: 'bg-emerald-50 text-[#0F3D2E] border-emerald-200' },
  high: { label: 'Cao', badgeClass: 'bg-amber-50 text-amber-900 border-[#C9A227]/60' },
  urgent: { label: 'Gấp', badgeClass: 'bg-rose-50 text-[#C81E3A] border-[#C81E3A]/40' },
};

export const ADMIN_REPLY_QUICK_CHIPS = [
  'Đã tiếp nhận, Admin sẽ kiểm tra ngay!',
  'Đã sửa xong ở bản cập nhật mới nhất, bạn tải lại app nhé!',
  'Ý tưởng rất hay, đã đưa vào kế hoạch nâng cấp!',
];

export function collectDeviceContext(fromPath?: string | null): FeedbackDeviceContext {
  if (typeof window === 'undefined') {
    return { page_path: fromPath || '/feedback' };
  }
  const ua = navigator.userAgent || '';
  let os = 'Khác';
  if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Mac OS X/i.test(ua)) os = 'macOS';
  else if (/Windows/i.test(ua)) os = 'Windows';

  let inAppBrowser: string | null = null;
  if (/Zalo/i.test(ua)) inAppBrowser = 'Zalo';
  else if (/FBAN|FBAV/i.test(ua)) inAppBrowser = 'Facebook';
  else if (/Line\//i.test(ua)) inAppBrowser = 'Line';
  else if (/Safari/i.test(ua) && !/Chrome|CriOS/i.test(ua)) inAppBrowser = 'Safari';
  else if (/Chrome|CriOS/i.test(ua)) inAppBrowser = 'Chrome';

  const isPwa =
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone);

  return {
    page_path: fromPath?.trim() || window.location.pathname || '/feedback',
    user_agent: ua.slice(0, 220),
    os,
    is_pwa: isPwa,
    in_app_browser: inAppBrowser,
    viewport: `${window.innerWidth}×${window.innerHeight}`,
  };
}

/**
 * Compress screenshot client-side to WebP (maxWidth 1440px, quality 0.85)
 * so text in bug screenshots remains crisp while keeping uploads fast on 4G.
 */
export async function compressFeedbackScreenshot(file: File): Promise<File> {
  if (typeof window === 'undefined' || !file.type.startsWith('image/')) {
    return file;
  }
  const MAX_WIDTH = 1440;
  const QUALITY = 0.85;

  return new Promise((resolve) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    img.onload = () => {
      try {
        const scale = img.width > MAX_WIDTH ? MAX_WIDTH / img.width : 1;
        const targetW = Math.max(1, Math.round(img.width * scale));
        const targetH = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          resolve(file);
          return;
        }
        ctx.drawImage(img, 0, 0, targetW, targetH);
        canvas.toBlob(
          (blob) => {
            URL.revokeObjectURL(objectUrl);
            if (!blob) {
              resolve(file);
              return;
            }
            const baseName = file.name.replace(/\.[^.]+$/, '') || 'screenshot';
            resolve(new File([blob], `${baseName}.webp`, { type: 'image/webp' }));
          },
          'image/webp',
          QUALITY,
        );
      } catch {
        URL.revokeObjectURL(objectUrl);
        resolve(file);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(file);
    };
    img.src = objectUrl;
  });
}
