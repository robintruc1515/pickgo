export type CelebrationEventType =
  | 'CHAMPION_MOMENT'
  | 'TROPHY_AWARDED'
  | 'TITLE_UNLOCKED'
  | 'FRAME_UNLOCKED'
  | 'ACHIEVEMENT_APPROVED';

export type CelebrationRarity = 'COMMON' | 'RARE' | 'EPIC' | 'LEGENDARY' | 'MYTHIC';

export type CelebrationTournamentTier =
  | 'INTERNAL'
  | 'CLUB'
  | 'CITY'
  | 'NATIONAL'
  | 'INTERNATIONAL';

export type CelebrationTitleLevel = 'BRONZE' | 'SILVER' | 'GOLD' | 'DIAMOND';

export type CelebrationStatus = 'pending' | 'delivered' | 'acknowledged' | 'skipped' | 'failed';

export interface CelebrationPayload {
  title?: string;
  tournament_name?: string;
  placement?: number;
  tier_key?: string;
  asset_key?: string;
  asset_url?: string;
  icon_asset?: string | null;
  scope_type?: 'global' | 'club';
  club_name?: string | null;
  reason?: string | null;
  result?: string;
  event_date?: string;
  isPreview?: boolean;
}

export interface CelebrationEventRecord {
  id: string;
  player_id: string;
  user_id?: string | null;
  event_type: CelebrationEventType;
  reward_id?: string | null;
  source_type: string;
  source_id: string;
  rarity: CelebrationRarity;
  tournament_tier?: CelebrationTournamentTier | null;
  title_level?: CelebrationTitleLevel | null;
  payload: CelebrationPayload;
  idempotency_key: string;
  status: CelebrationStatus;
  created_at: string;
  delivered_at?: string | null;
  acknowledged_at?: string | null;
}

export interface CelebrationConfigSpec {
  enabled: boolean;
  rarity_durations: Record<CelebrationRarity, number>;
  event_priorities: Record<CelebrationEventType, number>;
}

export const DEFAULT_CELEBRATION_CONFIG: CelebrationConfigSpec = {
  enabled: true,
  rarity_durations: {
    COMMON: 2000,
    RARE: 3000,
    EPIC: 4000,
    LEGENDARY: 5000,
    MYTHIC: 8000,
  },
  event_priorities: {
    CHAMPION_MOMENT: 1,
    TROPHY_AWARDED: 2,
    TITLE_UNLOCKED: 3,
    FRAME_UNLOCKED: 4,
    ACHIEVEMENT_APPROVED: 5,
  },
};

export interface ResolvedCelebrationReward {
  eventId: string;
  eventType: CelebrationEventType;
  rarity: CelebrationRarity;
  durationMs: number;
  headline: string;
  subtitle: string;
  badgeLabel: string;
  assetUrl: string | null;
  iconAsset: string | null;
  tournamentTier: CelebrationTournamentTier | null;
  titleLevel: CelebrationTitleLevel | null;
  assetKey: string | null;
  isPreview: boolean;
}
