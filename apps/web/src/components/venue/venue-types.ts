import type {
  RatingPresetBand,
  SkillTierNumber,
  SocialCourtStatus,
  SocialDivisionMode,
  SocialEntryCheckinStatus,
  SocialMatchingMode,
  SocialRatingSource,
  SocialRatingSystem,
  SocialRotationRule,
} from '@tournament-os/engine';

export type CourtSurfaceType = 'indoor' | 'outdoor_covered' | 'outdoor_open';
export type VenuePaymentMethod = 'cash' | 'bank_transfer' | 'unspecified';

export interface ClubCourtRow {
  id: string;
  club_id: string;
  court_number: number;
  name: string;
  surface_type: CourtSurfaceType;
  status: SocialCourtStatus;
  min_skill_tier: SkillTierNumber;
  max_skill_tier: SkillTierNumber;
  min_rating?: number | null;
  max_rating?: number | null;
  rating_band_label?: string | null;
  hourly_rate: number;
  notes: string | null;
  is_active: boolean;
  sort_order: number;
  override_label?: string | null;
}

export interface CourtTierOverrideEntry {
  min_tier?: SkillTierNumber;
  max_tier?: SkillTierNumber;
  min_rating?: number | null;
  max_rating?: number | null;
  label?: string;
}

export interface SocialSessionRow {
  id: string;
  club_id: string;
  title: string;
  session_date: string;
  start_time: string;
  end_time: string;
  max_players: number;
  member_fee: number;
  guest_fee: number;
  allow_public_dropin: boolean;
  public_slug: string;
  matching_mode: SocialMatchingMode;
  rotation_rule: SocialRotationRule;
  target_score: number;
  division_mode?: SocialDivisionMode;
  rating_system?: SocialRatingSystem;
  rating_tolerance?: number;
  rating_max_spread?: number;
  status: 'draft' | 'open' | 'in_progress' | 'completed' | 'cancelled';
  active_court_ids: string[];
  court_tier_overrides: Record<string, CourtTierOverrideEntry>;
  created_by?: string;
}

export interface SocialSessionEntryRow {
  id: string;
  session_id: string;
  club_id: string;
  player_id: string | null;
  user_id: string | null;
  display_name: string;
  gender: 'male' | 'female' | 'other' | null;
  is_guest: boolean;
  skill_tier: SkillTierNumber;
  rating_value?: number | null;
  rating_source?: SocialRatingSource;
  checkin_status: SocialEntryCheckinStatus;
  payment_status: 'unpaid' | 'pending_review' | 'paid' | 'waived';
  payment_method?: VenuePaymentMethod;
  payment_note?: string | null;
  paid_at?: string | null;
  paid_recorded_by?: string | null;
  fee_amount: number;
  games_played: number;
  consecutive_wins: number;
  queue_joined_at: string;
  last_match_ended_at: string | null;
  checked_in_at: string | null;
  source_channel?: 'app' | 'public_link' | 'staff_counter' | 'zalo_poll';
  zalo_display_name?: string | null;
  voted_option_labels?: string[];
  is_flexible_tier?: boolean;
}

export interface SocialCourtMatchRow {
  id: string;
  session_id: string;
  club_id: string;
  court_id: string;
  round_number: number;
  team_a_entry_ids: string[];
  team_b_entry_ids: string[];
  score_a: number | null;
  score_b: number | null;
  winner_side: 'a' | 'b' | null;
  status: 'calling' | 'playing' | 'completed' | 'cancelled';
  started_at: string;
  ended_at: string | null;
}

export interface ClubMemberOption {
  user_id: string;
  player_id: string | null;
  display_name: string;
  gender: string | null;
  skill_tier: SkillTierNumber;
  pvna_rating?: number | null;
  pvna_verified?: boolean;
  dupr_rating?: number | null;
}

export type { RatingPresetBand, SocialDivisionMode, SocialRatingSystem, SocialRatingSource };

export interface PaymentChannelInfo {
  channel_type: string;
  bank_name?: string | null;
  decoded_bank_bin?: string | null;
  decoded_account_no?: string | null;
  account_name?: string | null;
  qr_image_url?: string | null;
}

export const SURFACE_LABELS: Record<CourtSurfaceType, string> = {
  indoor: 'Trong nhà',
  outdoor_covered: 'Mái che',
  outdoor_open: 'Ngoài trời',
};

export const COURT_STATUS_META: Record<
  SocialCourtStatus,
  { label: string; badgeClass: string; borderClass: string }
> = {
  available: {
    label: 'Trống',
    badgeClass: 'bg-emerald-100 text-[#0F3D2E] border-emerald-200',
    borderClass: 'border-emerald-200',
  },
  occupied: {
    label: 'Đang đấu',
    badgeClass: 'bg-amber-100 text-[#854D0E] border-[#C9A227]/60',
    borderClass: 'border-[#C9A227]',
  },
  reserved_private: {
    label: 'Khách thuê',
    badgeClass: 'bg-sky-100 text-sky-900 border-sky-200',
    borderClass: 'border-sky-200',
  },
  maintenance: {
    label: 'Bảo trì',
    badgeClass: 'bg-rose-50 text-[#C81E3A] border-[#C81E3A]/30',
    borderClass: 'border-rose-200 bg-slate-50/70',
  },
};

export function formatVnd(amount: number | null | undefined): string {
  return `${Math.round(Number(amount ?? 0)).toLocaleString('vi-VN')}đ`;
}

export function buildVietQrUrl(
  channel: PaymentChannelInfo | null | undefined,
  amount: number,
  addInfo: string,
): string | null {
  if (!channel) return null;
  if (channel.decoded_bank_bin && channel.decoded_account_no) {
    return `https://img.vietqr.io/image/${channel.decoded_bank_bin}-${channel.decoded_account_no}-compact2.png?amount=${Math.max(0, Math.round(amount))}&addInfo=${encodeURIComponent(addInfo)}`;
  }
  return channel.qr_image_url ?? null;
}
