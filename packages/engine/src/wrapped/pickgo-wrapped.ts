export interface PickGoWrappedStats {
  year: number;
  display_name: string;
  avatar_url: string | null;
  primary_club_name: string | null;
  skill_tier_code: string | null;
  skill_tier_name: string | null;
  matches_played: number;
  matches_won: number;
  win_rate: number;
  longest_win_streak: number;
  points_for: number;
  points_against: number;
  tournaments_played: number;
  podium_gold: number;
  podium_silver: number;
  podium_bronze: number;
  titles_count: number;
  featured_title_name: string | null;
  social_sessions_count: number;
  social_games_played: number;
  water_matches_played: number;
  water_matches_won: number;
  water_drinks_earned: number;
  most_active_month: number | null;
  most_active_month_matches: number;
  most_active_weekday: number | null; // 0=CN, 1=T2..6=T7
  most_active_slot: 'sang' | 'chieu' | 'toi' | null;
  top_partner: {
    name: string;
    matches: number;
    wins: number;
    win_rate: number;
  } | null;
  top_rival: {
    name: string;
    matches: number;
    my_wins: number;
    rival_wins: number;
  } | null;
  tagged_photos_count: number;
  photo_likes_received: number;
  hero_photo_url: string | null;
  top_tournament_name: string | null;
}

export type WrappedPersonaKey =
  | 'rookie_2027'
  | 'tournament_hunter'
  | 'victory_sniper'
  | 'water_boss'
  | 'dawn_warrior'
  | 'night_owl'
  | 'social_connector';

export interface WrappedPersonaResult {
  key: WrappedPersonaKey;
  title: string;
  badgeEmoji: string;
  subtitle: string;
  accentHex: string;
}

const WEEKDAY_LABELS_VI = [
  'Chủ nhật',
  'Thứ 2',
  'Thứ 3',
  'Thứ 4',
  'Thứ 5',
  'Thứ 6',
  'Thứ 7',
];

export function formatWrappedWeekdayVi(weekday: number | null): string {
  if (weekday === null || weekday < 0 || weekday > 6) return 'Cuối tuần';
  return WEEKDAY_LABELS_VI[weekday] ?? 'Cuối tuần';
}

export function formatWrappedTimeSlotVi(
  slot: PickGoWrappedStats['most_active_slot'],
): string {
  if (slot === 'sang') return 'Buổi sáng';
  if (slot === 'chieu') return 'Buổi chiều';
  if (slot === 'toi') return 'Buổi tối';
  return 'Cả ngày';
}

/**
 * Computes a 100% pure-Vietnamese Pickleball persona title for PickGo Wrapped.
 * Strictly zero English buzzwords.
 */
export function computeWrappedPersona(stats: PickGoWrappedStats): WrappedPersonaResult {
  const totalActivity =
    stats.matches_played + stats.social_sessions_count + stats.water_matches_played;

  if (totalActivity === 0 && stats.tournaments_played === 0) {
    return {
      key: 'rookie_2027',
      title: 'Tân Binh Sẵn Sàng 2027',
      badgeEmoji: '✨',
      subtitle: 'Khởi động nhẹ nhàng, năm mới bùng nổ trên mọi mặt sân PickGo!',
      accentHex: '#C9A227',
    };
  }

  if (stats.podium_gold >= 1 || stats.tournaments_played >= 3) {
    return {
      key: 'tournament_hunter',
      title: 'Thợ Săn Cúp Mùa Lễ',
      badgeEmoji: '🏆',
      subtitle:
        stats.podium_gold >= 1
          ? `Đã chạm tay vào ${stats.podium_gold} ngôi vô địch trong năm ${stats.year}!`
          : `Chinh chiến ${stats.tournaments_played} giải đấu không biết mệt mỏi.`,
      accentHex: '#C9A227',
    };
  }

  if (stats.matches_played >= 10 && stats.win_rate >= 65) {
    return {
      key: 'victory_sniper',
      title: 'Sát Thủ Bắt Lưới',
      badgeEmoji: '⚡',
      subtitle: `Tỷ lệ thắng ấn tượng ${Math.round(stats.win_rate)}% qua ${stats.matches_played} trận chính thức.`,
      accentHex: '#16A34A',
    };
  }

  if (stats.water_drinks_earned >= 8 || stats.water_matches_played >= 8) {
    return {
      key: 'water_boss',
      title: 'Ông Trùm Kèo Nước',
      badgeEmoji: '🥤',
      subtitle:
        stats.water_drinks_earned > 0
          ? `Bỏ túi ${stats.water_drinks_earned} ly nước sau ${stats.water_matches_played} kèo giao lưu.`
          : `Không kèo nước nào vắng bóng với ${stats.water_matches_played} trận.`,
      accentHex: '#0EA5E9',
    };
  }

  if (stats.most_active_slot === 'sang') {
    return {
      key: 'dawn_warrior',
      title: 'Chiến Binh Bình Minh',
      badgeEmoji: '🌅',
      subtitle: 'Sân vừa lên đèn sáng sớm đã thấy tiếng bóng chạm vợt quen thuộc.',
      accentHex: '#D97706',
    };
  }

  if (stats.most_active_slot === 'toi') {
    return {
      key: 'night_owl',
      title: 'Cú Đêm Sân Đèn',
      badgeEmoji: '🌙',
      subtitle: 'Càng về tối lên đèn càng cháy, đánh tới khi chủ sân tắt điện.',
      accentHex: '#6366F1',
    };
  }

  return {
    key: 'social_connector',
    title: 'Đầu Tàu Kết Nối Sân',
    badgeEmoji: '🤝',
    subtitle: 'Luôn có mặt giữ nhịp sôi động cho anh em trong CLB suốt cả năm.',
    accentHex: '#165B43',
  };
}

export function formatWrappedShareCaption(
  stats: PickGoWrappedStats,
  persona: WrappedPersonaResult,
  originUrl = 'https://pickgo.live',
): string {
  const safeOrigin = originUrl.replace(/\/+$/, '');
  const totalPodiums = stats.podium_gold + stats.podium_silver + stats.podium_bronze;

  if (
    stats.matches_played === 0 &&
    stats.social_sessions_count === 0 &&
    stats.water_matches_played === 0
  ) {
    return [
      `${persona.badgeEmoji} Tổng kết PickGo ${stats.year} của ${stats.display_name}`,
      `Danh hiệu: ${persona.title}`,
      'Năm mới hẹn anh em lên sân làm nóng vợt thật sung nhé! 🏓',
      `Xem lại tại: ${safeOrigin}/wrapped`,
    ].join('\n');
  }

  const lines: string[] = [
    `${persona.badgeEmoji} Tổng kết PickGo ${stats.year} — ${stats.display_name}`,
    `Danh hiệu năm: "${persona.title}"`,
  ];

  if (stats.matches_played > 0) {
    lines.push(
      `• ${stats.matches_played} trận chính thức (${stats.matches_won} thắng • ${Math.round(stats.win_rate)}%)`,
    );
  }
  if (totalPodiums > 0) {
    lines.push(
      `• Thành tích giải: ${stats.podium_gold} Vàng / ${stats.podium_silver} Bạc / ${stats.podium_bronze} Đồng`,
    );
  }
  if (stats.social_sessions_count > 0) {
    lines.push(`• ${stats.social_sessions_count} ca xé vé giao lưu cùng anh em`);
  }
  if (stats.water_matches_played > 0) {
    lines.push(
      `• ${stats.water_matches_played} kèo nước (nhận ${stats.water_drinks_earned} phần nước)`,
    );
  }
  if (stats.top_partner) {
    lines.push(
      `• Cạ cứng ăn ý nhất: ${stats.top_partner.name} (${stats.top_partner.matches} trận)`,
    );
  }

  lines.push(`👉 Mở thẻ nhìn lại ${stats.year} của bạn: ${safeOrigin}/wrapped`);
  return lines.join('\n');
}
