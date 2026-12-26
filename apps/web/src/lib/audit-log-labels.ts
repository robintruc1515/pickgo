/**
 * Centralized Vietnamese label formatters for `audit_logs` actions and entity types.
 * Handles both underscore_case and space-separated variants consistently.
 */

function normalizeAuditKey(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw.trim().toLowerCase().replace(/[\s-]+/g, '_').replace(/_+/g, '_');
}

function formatFallbackVietnameseLabel(raw: string | null | undefined): string {
  const spaced = (raw ?? '').trim().replace(/_/g, ' ').replace(/\s+/g, ' ');
  if (!spaced) return 'Thao tác hệ thống';
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

const AUDIT_ACTION_LABELS_VI: Record<string, string> = {
  // Match scoring & brackets
  team_sub_match_lineup_updated: 'Chọn / cập nhật danh sách VĐV ra sân',
  team_sub_match_substitution: 'Thay người trong trận đồng đội',
  update_match_score: 'Cập nhật tỷ số trận đấu',
  submit_match_score: 'Cập nhật tỷ số trận đấu',
  reset_match_score: 'Xóa điểm / Đặt lại trận chưa đấu',
  knockout_override_progression: 'Điều chỉnh nhánh loại trực tiếp',
  finalize_event_standings: 'Chốt tổng kết bảng xếp hạng',
  tournament_auto_completed_on_standings_finalize:
    'Tự động chuyển giải sang Hoàn thành khi chốt BXH',

  // Player draft approval
  confirm_player_draft: 'Duyệt điểm nháp của VĐV',
  confirm_draft_score: 'Duyệt điểm nháp của VĐV',
  batch_approve_player_draft: 'Duyệt điểm nháp của VĐV',
  reject_player_draft: 'Báo sai điểm nháp của VĐV',
  reject_draft_score: 'Báo sai điểm nháp của VĐV',

  // Tournament settings & charter
  tournament_charter_updated: 'Cập nhật thể lệ giải đấu',
  update_tournament_payment_settings: 'Cập nhật STK & mã QR lệ phí giải',
  tournament_venue_schedule_updated: 'Cập nhật thời gian & sân thi đấu',
  update_tournament_venue_schedule: 'Cập nhật thời gian & sân thi đấu',
  tournament_logo_updated: 'Cập nhật logo giải đấu',
  tournament_score_mode_updated: 'Đổi quyền nhập điểm của VĐV',
  event_scoring_rules_updated: 'Cập nhật luật thi đấu nội dung',
  update_tournament_status: 'Cập nhật trạng thái giải đấu',
  lock_tournament_registration: 'Khóa đăng ký giải đấu',
  reopen_tournament_registration: 'Mở lại đăng ký giải đấu',

  // Tournament organizers, teams, draw & player claims
  manage_tournament_organizer: 'Cập nhật nhân sự Ban Tổ Chức',
  tournament_name_updated: 'Đổi tên giải đấu',
  tournament_photo_album_created: 'Tạo album ảnh giải đấu',
  tournament_photo_album_synced: 'Đồng bộ album ảnh giải đấu',
  tournament_photo_album_deleted: 'Xóa album ảnh giải đấu',
  memory_album_drive_scan: 'Quét & đồng bộ ảnh Google Drive vào Bảo tàng CLB',
  memory_album_deleted: 'Xóa album Bảo tàng CLB',
  memory_album_curated_from_tournament: 'Đưa album ảnh giải đấu vào Bảo tàng CLB',
  memory_album_removed_from_vault: 'Gỡ album giải đấu khỏi Bảo tàng CLB',
  invite_tournament_organizer_by_phone: 'Mời thành viên BTC qua SĐT',
  bulk_add_club_members_to_event: 'Thêm thành viên CLB vào nội dung',
  bulk_add_ghost_players: 'Thêm nhanh VĐV chưa có tài khoản',
  approve_registration: 'Duyệt đơn đăng ký thi đấu',
  create_guest_partner_ghost_player: 'Tạo hồ sơ Ghost cho đồng đội khách',
  remove_event_team: 'Gỡ đội khỏi nội dung thi đấu',
  update_team_fee_status: 'Cập nhật trạng thái & ghi chú lệ phí đội',
  open_live_draw_lobby: 'Mở phòng bốc thăm trực tiếp',
  execute_live_partner_draw: 'Quay bốc thăm ghép cặp trực tiếp',
  publish_live_draw_teams: 'Công bố danh sách đội sau bốc thăm',
  tournament_player_claim_link_created: 'Tạo link liên kết tên VĐV',
  tournament_player_claim_link_claimed: 'VĐV xác nhận liên kết tên thi đấu',
  tournament_player_claim_approved: 'Duyệt liên kết tên VĐV',

  // Club management
  club_logo_updated: 'Cập nhật logo CLB',
  update_club_settings: 'Cập nhật cài đặt CLB',
  update_club_location: 'Cập nhật định vị CLB',
  club_location_updated: 'Cập nhật định vị sân CLB',
  update_club_join_policy: 'Đổi chính sách duyệt thành viên CLB',
  request_join_club: 'Gửi yêu cầu gia nhập CLB',
  cancel_join_club_request: 'Hủy yêu cầu gia nhập CLB',
  member_approve: 'Duyệt thành viên vào CLB',
  membership_approved: 'Duyệt thành viên vào CLB',
  club_member_remove: 'Xóa thành viên khỏi CLB',
  set_member_role: 'Đổi vai trò thành viên CLB',
  club_recognition_created: 'Ghi nhận vinh danh CLB',
  club_social_title_awarded: 'Trao danh hiệu giao lưu CLB',
  title_nominated: 'Đề cử danh hiệu CLB',
  title_revoked: 'Thu hồi danh hiệu',

  // Player profile, rank & external achievements
  prestige_frame_equipped: 'Đổi khung đại diện uy tín',
  set_initial_hidden_skill_tier: 'Chọn bậc vợt khởi đầu',
  sync_player_skill_tier: 'Đồng bộ bậc vợt VĐV',
  external_achievement_submitted: 'Gửi thành tích giải ngoài',
  external_achievement_verified: 'Xác minh thành tích giải ngoài',

  // Water matches & blacklist
  create_water_match: 'Tạo kèo giao lưu',
  create_water_rematch: 'Tạo trận tái đấu kèo giao lưu',
  complete_water_match: 'Hoàn tất kèo giao lưu',
  settle_water_match_treat: 'Xác nhận thanh toán kèo nước',
  create_water_match_drink_order: 'Đặt nước Kèo Nước từ quầy CLB',
  water_match_auto_settled_by_canteen: 'Quầy giao nước & tự động chốt sổ Kèo Nước',
  water_match_deleted: 'Xóa kèo giao lưu',
  waive_blacklist_pair: 'Bỏ qua cảnh báo cặp tránh bốc thăm',
  restore_blacklist_pair: 'Khôi phục cặp tránh bốc thăm',

  // Platform Super Admin
  platform_suspend_user: 'Khóa tài khoản',
  platform_unsuspend_user: 'Mở khóa tài khoản',
  platform_grant_admin: 'Cấp quyền quản trị hệ thống',
  platform_revoke_admin: 'Thu hồi quyền quản trị hệ thống',
  merge_ghost_player: 'Gộp hồ sơ VĐV chưa liên kết',
  super_admin_link_ghost_player: 'Liên kết hồ sơ Ghost vào tài khoản (Super Admin)',
  auto_delete_empty_club: 'Tự động lưu trữ CLB 0 thành viên',
  super_admin_archive_club: 'Lưu trữ / xóa mềm CLB (Super Admin)',
  super_admin_restore_club: 'Khôi phục CLB đã lưu trữ (Super Admin)',
  super_admin_update_plan_config: 'Cập nhật cấu hình gói chuẩn CLB',
  super_admin_update_club_entitlement: 'Cập nhật gói & quyền tính năng CLB',
  club_venue_owner_mode_updated: 'Cập nhật chế độ CLB Chủ sân',
  club_venue_division_settings_updated: 'Cập nhật chế độ phân sân CLB (Bậc Vợt / Hệ Điểm)',
  club_court_upserted: 'Thêm / sửa sân vật lý của CLB',
  club_court_status_changed: 'Đổi trạng thái sân CLB',
  social_session_created: 'Mở ca Xé vé Social',
  social_session_updated: 'Cập nhật cài đặt ca Xé vé Social',
  social_entry_payment_confirmed: 'Xác nhận thu vé ca Xé vé',
  social_court_match_assigned: 'Gọi lượt đấu Xé vé lên sân',
  sync_social_entries_from_zalo: 'Nhập & đồng bộ danh sách từ Bình chọn Zalo',
  claim_social_zalo_entry: 'Thành viên tự nhận suất từ Bình chọn Zalo',
  club_canteen_item_upserted: 'Cập nhật món quầy nước CLB',
  club_canteen_menu_seeded: 'Khởi tạo 8 món mẫu quầy nước CLB',
  social_drink_order_updated: 'Cập nhật trạng thái đơn nước',
  social_combined_bill_settled: 'Chốt thu gộp vé xé & tiền nước',
  import_club_battle_schedule: 'Nhập nhanh lịch Giao lưu 2 CLB (AI / Excel)',
  super_admin_transfer_tournament_to_club: 'Super Admin chuyển giải đấu vào CLB',
  super_admin_hard_delete_tournament: 'Xóa vĩnh viễn giải đấu rác (Super Admin)',
  super_admin_archive_tournament: 'Lưu trữ / ẩn giải đấu (Super Admin)',
  super_admin_restore_tournament: 'Khôi phục giải đấu đã lưu trữ (Super Admin)',
  auto_archive_expired_tournament: 'Tự động lưu trữ giải đấu quá hạn',
  auto_purge_expired_tournament: 'Tự động xóa vĩnh viễn giải quá hạn',
  publish_external_ranking: 'Công bố Bảng xếp hạng Pickleball',
  upsert_external_pro_player_avatar: 'Cập nhật ảnh đại diện / bí danh VĐV chuyên nghiệp',
  super_admin_resync_tournament_stats: 'Đồng bộ lại thành tích & danh hiệu VĐV của giải',
  super_admin_upsert_draw_preset: 'Cập nhật kịch bản chia bảng (Super Admin)',
  super_admin_disable_draw_preset: 'Tắt kịch bản chia bảng (Super Admin)',
  super_admin_ceremony_pause: 'Tạm dừng Lễ bốc thăm 10 phút',
  super_admin_ceremony_resume: 'Tiếp tục Lễ bốc thăm 10 phút',
  super_admin_ceremony_trigger_spin_now: 'Quay đội hiện tại ngay (Lễ 10 phút)',
  super_admin_ceremony_next_team_now: 'Chuyển sang đội tiếp theo (Lễ 10 phút)',
  super_admin_ceremony_reveal_all_now: 'Mở hết toàn bộ bảng đấu (Lễ 10 phút)',
  delete_guest_player: 'Xóa vĩnh viễn hồ sơ khách (Ghost)',
  archive_guest_player: 'Gỡ hồ sơ khách khỏi danh bạ CLB',
  rename_ghost_player: 'Sửa tên VĐV Ghost',
  super_admin_merge_duplicate_phone_profile: 'Gộp hồ sơ trùng SĐT (Super Admin)',
};

const ENTITY_TYPE_LABELS_VI: Record<string, string> = {
  match: 'Trận đấu',
  team_sub_match: 'Trận con đồng đội',
  event: 'Nội dung',
  category: 'Nội dung',
  tournament: 'Giải đấu',
  tournament_photo_album: 'Album ảnh giải',
  memory_album: 'Album Bảo tàng',
  club: 'CLB',
  clubs: 'CLB',
  club_members: 'Thành viên CLB',
  club_pair_blacklists: 'Cặp tránh bốc thăm',
  club_recognition: 'Vinh danh CLB',
  player: 'VĐV / Hồ sơ',
  players: 'VĐV / Hồ sơ',
  profile: 'VĐV / Hồ sơ',
  player_active_frame: 'Khung đại diện',
  team: 'Đội thi đấu',
  draws: 'Bốc thăm',
  external_achievement: 'Thành tích ngoài',
  title_award: 'Danh hiệu',
  tournament_staff: 'Nhân sự BTC',
  tournament_staff_invites: 'Lời mời BTC',
  external_ranking_snapshot: 'Bảng xếp hạng VN & Thế giới',
  external_pro_player: 'VĐV chuyên nghiệp (BXH)',
  water_match: 'Kèo giao lưu',
  water_matches: 'Kèo giao lưu',
  registration: 'Đăng ký giải',
  registrations: 'Đăng ký giải',
  standings_snapshot: 'Bảng xếp hạng',
  standings_snapshots: 'Bảng xếp hạng',
  user: 'Tài khoản',
  users: 'Tài khoản',
};

export function formatAuditActionVN(action: string | null | undefined): string {
  const key = normalizeAuditKey(action);
  if (!key) return 'Thao tác hệ thống';
  return AUDIT_ACTION_LABELS_VI[key] ?? formatFallbackVietnameseLabel(action);
}

export function formatEntityTypeVN(entityType: string | null | undefined): string {
  const key = normalizeAuditKey(entityType);
  if (!key) return 'Hệ thống';
  return ENTITY_TYPE_LABELS_VI[key] ?? formatFallbackVietnameseLabel(entityType);
}
