export type PhotoCategory =
  | 'opening'
  | 'matches'
  | 'finals'
  | 'awards'
  | 'sideline'
  | 'general';

export type AlbumSourceMode = 'hybrid_drive' | 'manual_r2';

export type AlbumSyncStatus =
  | 'idle'
  | 'scanning'
  | 'syncing_thumbs'
  | 'synced'
  | 'partial'
  | 'error';

export type PhotoSyncStatus = 'pending' | 'synced' | 'failed';

export interface DriveSubfolderMeta {
  id: string;
  name: string;
  category: PhotoCategory;
  photo_count: number;
}

export interface TournamentPhotoAlbumSummary {
  id: string;
  tournament_id: string;
  title: string;
  description: string | null;
  photographer_name: string | null;
  photographer_url: string | null;
  drive_folder_id: string | null;
  drive_folder_url: string | null;
  cover_photo_id: string | null;
  cover_thumbnail_url: string | null;
  source_mode: AlbumSourceMode;
  sync_status: AlbumSyncStatus;
  sync_error: string | null;
  last_scanned_at: string | null;
  last_synced_at: string | null;
  total_files_found: number;
  synced_count: number;
  failed_count: number;
  subfolders: DriveSubfolderMeta[];
  is_published: boolean;
  sort_order: number;
  created_at: string;
}

export interface TournamentPhotoItem {
  id: string;
  album_id: string;
  tournament_id: string;
  source_type: 'drive_hybrid' | 'manual_highlight';
  drive_file_id: string | null;
  drive_subfolder_id: string | null;
  drive_subfolder_name: string | null;
  category: PhotoCategory;
  file_name: string | null;
  caption: string | null;
  width: number | null;
  height: number | null;
  taken_at: string | null;
  drive_view_url: string | null;
  drive_download_url: string | null;
  r2_thumbnail_path: string | null;
  r2_thumbnail_url: string | null;
  sync_status: PhotoSyncStatus;
  sync_error: string | null;
  sync_attempts: number;
  is_featured: boolean;
  is_hidden: boolean;
  like_count: number;
  tag_count: number;
  created_at: string;
}

export interface TournamentPhotoTagItem {
  id: string;
  photo_id: string;
  tournament_id: string;
  tagged_user_id: string | null;
  tagged_player_id: string | null;
  tagged_display_name: string;
  tagged_by_user_id: string;
  created_at: string;
}

export interface RosterTagOption {
  playerId: string;
  profileId: string | null;
  displayName: string;
  teamName?: string | null;
  source: 'roster' | 'club';
}

export const PHOTO_CATEGORY_LABELS_VI: Record<PhotoCategory, string> = {
  opening: 'Khai mạc',
  matches: 'Thi đấu',
  finals: 'Bán kết & CK',
  awards: 'Trao giải',
  sideline: 'Hậu trường',
  general: 'Tổng hợp',
};
