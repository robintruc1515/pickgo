import { describe, expect, it } from 'vitest';
import { formatAuditActionVN, formatEntityTypeVN } from '../src/lib/audit-log-labels';

describe('audit-log-labels Vietnamese localization', () => {
  it('translates all required core audit actions in both underscore and spaced forms', () => {
    expect(formatAuditActionVN('update_match_score')).toBe('Cập nhật tỷ số trận đấu');
    expect(formatAuditActionVN('update match score')).toBe('Cập nhật tỷ số trận đấu');
    expect(formatAuditActionVN('submit_match_score')).toBe('Cập nhật tỷ số trận đấu');
    expect(formatAuditActionVN('knockout_override_progression')).toBe('Điều chỉnh nhánh loại trực tiếp');
    expect(formatAuditActionVN('knockout override progression')).toBe('Điều chỉnh nhánh loại trực tiếp');
    expect(formatAuditActionVN('finalize_event_standings')).toBe('Chốt tổng kết bảng xếp hạng');
    expect(formatAuditActionVN('finalize event standings')).toBe('Chốt tổng kết bảng xếp hạng');
    expect(formatAuditActionVN('tournament_auto_completed_on_standings_finalize')).toBe(
      'Tự động chuyển giải sang Hoàn thành khi chốt BXH',
    );
    expect(formatAuditActionVN('tournament auto completed on standings finalize')).toBe(
      'Tự động chuyển giải sang Hoàn thành khi chốt BXH',
    );
    expect(formatAuditActionVN('reset_match_score')).toBe('Xóa điểm / Đặt lại trận chưa đấu');
    expect(formatAuditActionVN('confirm_player_draft')).toBe('Duyệt điểm nháp của VĐV');
    expect(formatAuditActionVN('batch_approve_player_draft')).toBe('Duyệt điểm nháp của VĐV');
    expect(formatAuditActionVN('reject_player_draft')).toBe('Báo sai điểm nháp của VĐV');
    expect(formatAuditActionVN('tournament_charter_updated')).toBe('Cập nhật thể lệ giải đấu');
    expect(formatAuditActionVN('tournament_venue_schedule_updated')).toBe(
      'Cập nhật thời gian & sân thi đấu',
    );
    expect(formatAuditActionVN('tournament_logo_updated')).toBe('Cập nhật logo giải đấu');
    expect(formatAuditActionVN('tournament_score_mode_updated')).toBe(
      'Đổi quyền nhập điểm của VĐV',
    );
  });

  it('translates all production audit_logs action keys cleanly without leaving raw underscores', () => {
    const productionActions = [
      'batch_approve_player_draft',
      'bulk_add_club_members_to_event',
      'bulk_add_ghost_players',
      'cancel_join_club_request',
      'club_logo_updated',
      'club_member_remove',
      'club_recognition_created',
      'club_social_title_awarded',
      'complete_water_match',
      'create_water_match',
      'create_water_rematch',
      'event_scoring_rules_updated',
      'execute_live_partner_draw',
      'external_achievement_submitted',
      'external_achievement_verified',
      'finalize_event_standings',
      'invite_tournament_organizer_by_phone',
      'knockout_override_progression',
      'lock_tournament_registration',
      'manage_tournament_organizer',
      'member_approve',
      'membership_approved',
      'merge_ghost_player',
      'open_live_draw_lobby',
      'prestige_frame_equipped',
      'publish_live_draw_teams',
      'remove_event_team',
      'reopen_tournament_registration',
      'request_join_club',
      'reset_match_score',
      'restore_blacklist_pair',
      'set_initial_hidden_skill_tier',
      'set_member_role',
      'settle_water_match_treat',
      'sync_player_skill_tier',
      'title_nominated',
      'title_revoked',
      'tournament_auto_completed_on_standings_finalize',
      'tournament_logo_updated',
      'tournament_player_claim_approved',
      'tournament_player_claim_link_claimed',
      'tournament_player_claim_link_created',
      'tournament_score_mode_updated',
      'tournament_venue_schedule_updated',
      'update_club_join_policy',
      'update_club_settings',
      'update_match_score',
      'update_tournament_status',
      'waive_blacklist_pair',
      'water_match_deleted',
    ];

    for (const action of productionActions) {
      const label = formatAuditActionVN(action);
      expect(label).not.toContain('_');
      expect(label).not.toBe(action);
    }
  });

  it('translates all entity types to Vietnamese cleanly', () => {
    expect(formatEntityTypeVN('match')).toBe('Trận đấu');
    expect(formatEntityTypeVN('event')).toBe('Nội dung');
    expect(formatEntityTypeVN('tournament')).toBe('Giải đấu');
    expect(formatEntityTypeVN('club')).toBe('CLB');
    expect(formatEntityTypeVN('player')).toBe('VĐV / Hồ sơ');
    expect(formatEntityTypeVN('profile')).toBe('VĐV / Hồ sơ');
    expect(formatEntityTypeVN('tournament_staff')).toBe('Nhân sự BTC');

    const productionEntityTypes = [
      'category',
      'club',
      'club_members',
      'club_pair_blacklists',
      'club_recognition',
      'clubs',
      'draws',
      'event',
      'external_achievement',
      'match',
      'player',
      'player_active_frame',
      'players',
      'profile',
      'team',
      'title_award',
      'tournament',
      'tournament_staff',
      'tournament_staff_invites',
      'water_match',
      'water_matches',
    ];

    for (const entityType of productionEntityTypes) {
      const label = formatEntityTypeVN(entityType);
      expect(label).not.toContain('_');
      expect(label).not.toBe(entityType);
    }
  });

  it('normalizes unknown actions gracefully without truncation', () => {
    expect(formatAuditActionVN('custom_long_audit_event_name')).toBe(
      'Custom long audit event name',
    );
    expect(formatEntityTypeVN('custom_entity')).toBe('Custom entity');
  });
});
