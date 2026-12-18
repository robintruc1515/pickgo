import type {
  ExternalRankingCategoryKey,
  ExternalRankingMetricType,
  ExternalRankingRegionScope,
  ExternalRankingSystemCode,
} from '@tournament-os/engine';

export interface ExternalRankingSourceRow {
  source_key: string;
  display_name: string;
  system_code: ExternalRankingSystemCode;
  region_scope: ExternalRankingRegionScope;
  metric_type: ExternalRankingMetricType;
  metric_label: string;
  source_url: string;
  sync_mode: 'auto' | 'manual_only';
  supported_categories: ExternalRankingCategoryKey[];
  methodology_vi: string;
  is_active: boolean;
  display_order: number;
  last_synced_at: string | null;
  last_status: 'never' | 'success' | 'partial' | 'failed';
  last_error: string | null;
  published_categories_count?: number;
  total_published_entries?: number;
  latest_as_of_date?: string | null;
}

export interface ExternalRankingSnapshotMeta {
  id: string;
  source_key: string;
  category_key: ExternalRankingCategoryKey;
  as_of_date: string;
  source_url: string;
  status: 'published' | 'superseded' | 'failed';
  entries_count: number;
  sync_trigger: 'cron' | 'manual_sync' | 'manual_import' | 'seed';
  synced_at: string;
  note: string | null;
}

export interface ExternalRankingEntryRow {
  id: string;
  snapshot_id: string;
  rank: number;
  prev_rank: number | null;
  rank_delta: number | null;
  is_new_entry: boolean;
  player_name: string;
  player_name_normalized: string;
  country_code: string;
  club_or_region: string | null;
  score_value: number;
  score_delta: number | null;
  profile_url: string | null;
  avatar_url: string | null;
  extra_meta: Record<string, unknown>;
}

export interface PublicExternalRankingPayload {
  source: ExternalRankingSourceRow | null;
  snapshot: ExternalRankingSnapshotMeta | null;
  total_entries: number;
  entries: ExternalRankingEntryRow[];
}

export interface CrossRankingItem {
  source_key: string;
  source_name: string;
  system_code: ExternalRankingSystemCode;
  region_scope: ExternalRankingRegionScope;
  metric_type: ExternalRankingMetricType;
  metric_label: string;
  category_key: ExternalRankingCategoryKey;
  as_of_date: string;
  source_url: string;
  rank: number;
  prev_rank: number | null;
  rank_delta: number | null;
  is_new_entry: boolean;
  player_name: string;
  country_code: string;
  club_or_region: string | null;
  score_value: number;
  score_delta: number | null;
  profile_url: string | null;
  avatar_url: string | null;
}

export interface SyncSourceResult {
  source_key: string;
  display_name: string;
  ok: boolean;
  category_key?: string;
  entries_count?: number;
  error?: string;
}
