import type {
  ExternalRankingCategoryKey,
  ExternalRankingMetricType,
  ExternalRankingRegionScope,
  ExternalRankingSystemCode,
  VnRegionCode,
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
  target_top_n?: number;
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

export interface InternationalHighlights {
  best_world_rank: number | null;
  best_world_source: string | null;
  best_world_category?: string | null;
  best_asia_rank: number | null;
  best_asia_source: string | null;
  international_name?: string | null;
}

export interface MergedIdentityPair {
  primary_id: string;
  duplicate_id: string;
  canonical_name: string;
  international_name: string | null;
  confidence: 'exact' | 'high';
  reason: string;
  avatar_source: string | null;
  reassigned_entries: number;
}

export interface AmbiguousIdentitySuggestion {
  candidate_id: string;
  candidate_name: string;
  candidate_country: string;
  reason: string;
  options: Array<{
    id: string;
    canonical_name: string;
    vn_province_code: string | null;
    avatar_url: string | null;
  }>;
}

export interface IdentitySyncResponse {
  ok: boolean;
  error?: string;
  merged_pairs: MergedIdentityPair[];
  ambiguous_suggestions: AmbiguousIdentitySuggestion[];
  fixed_non_vn_geo_count: number;
  aliases_enriched_count: number;
}

export interface ExternalRankingEntryRow {
  id: string;
  snapshot_id: string;
  pro_player_id?: string | null;
  canonical_name?: string | null;
  international_name?: string | null;
  international_highlights?: InternationalHighlights | null;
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
  local_rank?: number | null;
  vn_province_code?: string | null;
  vn_region_code?: VnRegionCode | null;
  vn_province_name?: string | null;
  vn_region_name?: string | null;
  extra_meta: Record<string, unknown>;
}

export interface PublicExternalRankingPayload {
  source: ExternalRankingSourceRow | null;
  snapshot: ExternalRankingSnapshotMeta | null;
  target_top_n?: number;
  total_entries_count?: number;
  filtered_total_count?: number;
  total_entries: number;
  international_count?: number;
  entries: ExternalRankingEntryRow[];
}

export interface VnProvinceSummaryItem {
  code: string;
  name: string;
  region_code: VnRegionCode;
  region_name: string;
  aliases: string[];
  player_count: number;
  top_player_name: string | null;
  top_player_rank: number | null;
}

export interface VnRankingGeoSummary {
  source_key: string;
  category_key: string;
  total_entries: number;
  regions: {
    north: number;
    central: number;
    south: number;
    unassigned: number;
  };
  provinces: VnProvinceSummaryItem[];
}

export interface ExternalRankingCoverageRow {
  source_key: string;
  display_name: string;
  region_scope: ExternalRankingRegionScope;
  metric_type: ExternalRankingMetricType;
  is_active: boolean;
  category_key: ExternalRankingCategoryKey;
  target_top_n: number;
  published_entries_count: number;
  avatars_filled_count: number;
  geo_tagged_count?: number;
  missing_to_target: number;
  as_of_date: string | null;
  synced_at: string | null;
  last_status: 'never' | 'success' | 'partial' | 'failed';
  last_error: string | null;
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
  pro_player_id?: string | null;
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
  categories_synced?: number;
  total_categories?: number;
  manual_required?: boolean;
  status_mode?: 'synced' | 'manual_assisted' | 'error';
  status_badge?: string;
  parser_used?: 'json_api' | 'html_dom' | 'jina_reader_ai' | 'manual_only';
  final_url?: string;
  http_status?: number;
  category_results?: Array<{
    category_key: string;
    entries_count: number;
    ok: boolean;
    error?: string;
  }>;
  error?: string;
}

export type ExternalAvatarSource =
  | 'ppa_official'
  | 'dupr_official'
  | 'pvna_official'
  | 'sportix_official'
  | 'profile_og'
  | 'admin_upload'
  | 'admin_url'
  | 'ppa_directory'
  | 'wikipedia'
  | 'web_ai_discovery'
  | 'news_og';

export type ExternalAvatarDiscoveryStatus =
  | 'pending'
  | 'found'
  | 'not_found'
  | 'verified'
  | 'manual';

export interface AvatarCandidateItem {
  url: string;
  source: ExternalAvatarSource;
  page_url?: string | null;
  score: number;
  rejected?: boolean;
}

export interface ExternalProPlayerAdminRow {
  id: string;
  canonical_name: string;
  name_normalized: string;
  aliases: string[];
  country_code: string;
  avatar_url: string | null;
  avatar_storage_path: string | null;
  avatar_source: ExternalAvatarSource | null;
  avatar_locked: boolean;
  avatar_updated_at: string | null;
  avatar_candidates?: AvatarCandidateItem[];
  avatar_discovery_status?: ExternalAvatarDiscoveryStatus;
  avatar_last_attempt_at?: string | null;
  avatar_attempt_count?: number;
  avatar_next_retry_at?: string | null;
  vn_province_code?: string | null;
  vn_region_code?: VnRegionCode | null;
  location_locked?: boolean;
  profile_links: Record<string, string>;
  best_rank: number | null;
  appearances_count: number;
  region_scopes: ExternalRankingRegionScope[] | null;
  top_source_name: string | null;
  top_club_or_region: string | null;
}

export interface AdminProPlayersPage {
  total: number;
  missing_count: number;
  with_avatar_count: number;
  items: ExternalProPlayerAdminRow[];
}

export interface AvatarSyncBatchItem {
  pro_player_id: string;
  canonical_name: string;
  status: 'updated' | 'not_found' | 'skipped' | 'failed';
  avatar_url?: string | null;
  avatar_source?: ExternalAvatarSource | null;
  reason?: string;
}

export interface AvatarSyncResult {
  processed: number;
  updated: number;
  not_found?: number;
  skipped: number;
  failed: number;
  total_candidates?: number;
  remaining_missing_count: number;
  has_more: boolean;
  next_cursor_offset: number;
  items?: AvatarSyncBatchItem[];
  details: Array<{
    pro_player_id: string;
    canonical_name: string;
    status: 'updated' | 'not_found' | 'skipped' | 'failed';
    reason?: string;
    avatar_url?: string;
    avatar_source?: ExternalAvatarSource | null;
  }>;
}
