// ============================================================================
// Supabase Database Types (mirrors SQL schema)
// Regenerate with: npx supabase gen types typescript --local > database.types.ts
// ============================================================================

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  public: {
    Tables: {
      club_membership_permissions: {
        Row: {
          id: string;
          membership_id: string;
          club_id: string;
          permission_key: 'create_achievement_on_behalf' | 'verify_achievement' | 'configure_award_catalog' | 'approve_recognition' | 'confirm_award_grant';
          granted_by: string | null;
          granted_at: string;
          revoked_by: string | null;
          revoked_at: string | null;
        };
        Insert: {
          id?: string;
          membership_id: string;
          club_id: string;
          permission_key: 'create_achievement_on_behalf' | 'verify_achievement' | 'configure_award_catalog' | 'approve_recognition' | 'confirm_award_grant';
          granted_by?: string | null;
          granted_at?: string;
          revoked_by?: string | null;
          revoked_at?: string | null;
        };
        Update: {
          revoked_by?: string | null;
          revoked_at?: string | null;
        };
        Relationships: [];
      };
      player_skill_badges: {
        Row: {
          id: string;
          player_id: string | null;
          profile_id: string | null;
          club_id: string | null;
          tier_code: string;
          tier_name: string;
          tier_order: number;
          updated_at: string;
        };
        Insert: {
          id?: string;
          player_id?: string | null;
          profile_id?: string | null;
          club_id?: string | null;
          tier_code: string;
          tier_name: string;
          tier_order: number;
          updated_at?: string;
        };
        Update: {
          tier_code?: string;
          tier_name?: string;
          tier_order?: number;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'player_skill_badges_player_id_fkey';
            columns: ['player_id'];
            isOneToOne: true;
            referencedRelation: 'players';
            referencedColumns: ['id'];
          },
        ];
      };
      club_top_tier_honors: {
        Row: {
          id: string;
          club_id: string;
          player_id: string;
          profile_id: string | null;
          top_rank: number;
          title_label: string;
          tier_code: string;
          tier_name: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          club_id: string;
          player_id: string;
          profile_id?: string | null;
          top_rank: number;
          title_label: string;
          tier_code: string;
          tier_name: string;
          updated_at?: string;
        };
        Update: {
          top_rank?: number;
          title_label?: string;
          tier_code?: string;
          tier_name?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'club_top_tier_honors_player_id_fkey';
            columns: ['player_id'];
            isOneToOne: false;
            referencedRelation: 'players';
            referencedColumns: ['id'];
          },
        ];
      };
      skill_promotion_notifications: {
        Row: {
          id: string;
          user_id: string;
          club_id: string | null;
          notification_type: string;
          new_tier_code: string;
          new_tier_name: string;
          top_rank: number | null;
          title_label: string | null;
          celebrated_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          club_id?: string | null;
          notification_type: string;
          new_tier_code: string;
          new_tier_name: string;
          top_rank?: number | null;
          title_label?: string | null;
          celebrated_at?: string | null;
          created_at?: string;
        };
        Update: {
          celebrated_at?: string | null;
        };
        Relationships: [];
      };
      external_achievements: {
        Row: {
          id: string;
          player_id: string;
          event_name: string;
          organizer: string | null;
          event_date: string;
          discipline: string | null;
          result: string;
          placement: number | null;
          source_url: string | null;
          submitted_by: string;
          created_via: 'self' | 'admin';
          verification_status: 'pending' | 'needs_info' | 'verified' | 'rejected';
          verified_by: string | null;
          verified_at: string | null;
          verification_note: string | null;
          policy_version: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          player_id: string;
          event_name: string;
          organizer?: string | null;
          event_date: string;
          discipline?: string | null;
          result: string;
          placement?: number | null;
          source_url?: string | null;
          submitted_by: string;
          created_via?: 'self' | 'admin';
          verification_status?: 'pending' | 'needs_info' | 'verified' | 'rejected';
        };
        Update: {
          event_name?: string;
          organizer?: string | null;
          event_date?: string;
          discipline?: string | null;
          result?: string;
          placement?: number | null;
          source_url?: string | null;
          verification_status?: 'pending' | 'needs_info' | 'verified' | 'rejected';
          verification_note?: string | null;
        };
        Relationships: [];
      };
      achievement_evidence: {
        Row: {
          id: string;
          achievement_id: string;
          storage_bucket: string;
          storage_path: string;
          evidence_type: 'trophy_photo' | 'certificate' | 'result_sheet' | 'external_link';
          visibility: 'private' | 'club_only' | 'public';
          uploaded_by: string;
          metadata: Json;
          created_at: string;
        };
        Insert: {
          id?: string;
          achievement_id: string;
          storage_bucket?: string;
          storage_path: string;
          evidence_type?: 'trophy_photo' | 'certificate' | 'result_sheet' | 'external_link';
          visibility?: 'private' | 'club_only' | 'public';
          uploaded_by: string;
          metadata?: Json;
        };
        Update: {
          visibility?: 'private' | 'club_only' | 'public';
        };
        Relationships: [];
      };
      club_award_catalog: {
        Row: {
          id: string;
          club_id: string;
          award_type: 'trophy' | 'medal' | 'special_title';
          name: string;
          description: string | null;
          image_asset: string | null;
          criteria: string | null;
          active: boolean;
          visibility: 'club_only' | 'public';
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          club_id: string;
          award_type: 'trophy' | 'medal' | 'special_title';
          name: string;
          description?: string | null;
          image_asset?: string | null;
          criteria?: string | null;
          active?: boolean;
          visibility?: 'club_only' | 'public';
          created_by?: string | null;
        };
        Update: {
          award_type?: 'trophy' | 'medal' | 'special_title';
          name?: string;
          description?: string | null;
          image_asset?: string | null;
          criteria?: string | null;
          active?: boolean;
          visibility?: 'club_only' | 'public';
        };
        Relationships: [];
      };
      club_recognitions: {
        Row: {
          id: string;
          club_id: string;
          achievement_id: string;
          player_id: string;
          recognition_reason: string | null;
          status: 'pending' | 'approved' | 'revoked';
          approved_by: string | null;
          approved_at: string | null;
          awarded_at: string | null;
          created_by: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          club_id: string;
          achievement_id: string;
          player_id: string;
          recognition_reason?: string | null;
          status?: 'pending' | 'approved' | 'revoked';
          created_by: string;
        };
        Update: {
          status?: 'pending' | 'approved' | 'revoked';
          recognition_reason?: string | null;
        };
        Relationships: [];
      };
      club_award_grants: {
        Row: {
          id: string;
          recognition_id: string;
          catalog_award_id: string;
          club_id: string;
          player_id: string;
          granted_by: string | null;
          granted_at: string | null;
          grant_status: 'planned' | 'granted' | 'revoked';
          visibility: 'inherit' | 'public' | 'club_only' | 'private';
          note: string | null;
          evidence_ref: string | null;
          revoked_by: string | null;
          revoked_at: string | null;
          revoke_reason: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          recognition_id: string;
          catalog_award_id: string;
          club_id: string;
          player_id: string;
          grant_status?: 'planned' | 'granted' | 'revoked';
          note?: string | null;
          evidence_ref?: string | null;
        };
        Update: {
          grant_status?: 'planned' | 'granted' | 'revoked';
          note?: string | null;
          evidence_ref?: string | null;
        };
        Relationships: [];
      };
      avatar_frame_definitions: {
        Row: {
          id: string;
          key: string;
          name: string;
          description: string | null;
          rarity: 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary' | 'mythic';
          theme_style: string;
          css_ring_class: string;
          badge_icon: string | null;
          active: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          key: string;
          name: string;
          description?: string | null;
          rarity: 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary' | 'mythic';
          theme_style?: string;
          css_ring_class: string;
          badge_icon?: string | null;
          active?: boolean;
        };
        Update: {
          name?: string;
          description?: string | null;
          css_ring_class?: string;
          active?: boolean;
        };
        Relationships: [];
      };
      title_definitions: {
        Row: {
          id: string;
          key: string;
          club_id: string | null;
          scope_type: 'global' | 'club';
          name: string;
          description: string | null;
          category: 'champion' | 'tournament' | 'performance' | 'milestone' | 'social_club' | 'legacy';
          rarity: 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary' | 'mythic';
          progression_type: 'progressive' | 'unique' | 'seasonal_permanent' | 'legacy';
          unlock_mode: 'automatic' | 'manual' | 'hybrid';
          icon_asset: string | null;
          reward_frame_id: string | null;
          dual_control_required: boolean;
          active: boolean;
          definition_version: number;
          legacy_club_badge_id: string | null;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          key: string;
          club_id?: string | null;
          scope_type: 'global' | 'club';
          name: string;
          description?: string | null;
          category: 'champion' | 'tournament' | 'performance' | 'milestone' | 'social_club' | 'legacy';
          rarity: 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary' | 'mythic';
          progression_type?: 'progressive' | 'unique' | 'seasonal_permanent' | 'legacy';
          unlock_mode?: 'automatic' | 'manual' | 'hybrid';
          icon_asset?: string | null;
          reward_frame_id?: string | null;
          dual_control_required?: boolean;
          active?: boolean;
          created_by?: string | null;
        };
        Update: {
          name?: string;
          description?: string | null;
          rarity?: 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary' | 'mythic';
          icon_asset?: string | null;
          reward_frame_id?: string | null;
          active?: boolean;
        };
        Relationships: [];
      };
      title_levels: {
        Row: {
          id: string;
          title_definition_id: string;
          level_key: string;
          level_order: number;
          threshold_config: Json;
          rarity_override: 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary' | 'mythic' | null;
        };
        Insert: {
          id?: string;
          title_definition_id: string;
          level_key: string;
          level_order: number;
          threshold_config?: Json;
          rarity_override?: 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary' | 'mythic' | null;
        };
        Update: {
          threshold_config?: Json;
          rarity_override?: 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary' | 'mythic' | null;
        };
        Relationships: [];
      };
      title_rule_versions: {
        Row: {
          id: string;
          title_definition_id: string;
          version: number;
          rule_json: Json;
          effective_from: string;
          effective_to: string | null;
          created_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          title_definition_id: string;
          version?: number;
          rule_json: Json;
          effective_from?: string;
          effective_to?: string | null;
          created_by?: string | null;
        };
        Update: {
          effective_to?: string | null;
        };
        Relationships: [];
      };
      title_awards: {
        Row: {
          id: string;
          player_id: string;
          title_definition_id: string;
          title_level_id: string | null;
          scope_type: 'global' | 'club';
          club_id: string | null;
          status: 'pending' | 'needs_evidence' | 'approved' | 'rejected' | 'revoked' | 'superseded';
          visibility: 'inherit' | 'public' | 'club_only' | 'private';
          reason: string | null;
          awarded_at: string | null;
          source_event_id: string | null;
          evidence_ref: string | null;
          idempotency_key: string | null;
          awarded_by: string | null;
          approved_by: string | null;
          membership_snapshot: Json | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          player_id: string;
          title_definition_id: string;
          title_level_id?: string | null;
          scope_type: 'global' | 'club';
          club_id?: string | null;
          status?: 'pending' | 'needs_evidence' | 'approved' | 'rejected' | 'revoked' | 'superseded';
          visibility?: 'inherit' | 'public' | 'club_only' | 'private';
          reason?: string | null;
          idempotency_key?: string | null;
        };
        Update: {
          status?: 'pending' | 'needs_evidence' | 'approved' | 'rejected' | 'revoked' | 'superseded';
          visibility?: 'inherit' | 'public' | 'club_only' | 'private';
        };
        Relationships: [];
      };
      title_award_history: {
        Row: {
          id: string;
          title_award_id: string;
          action: 'nominated' | 'approved' | 'rejected' | 'needs_evidence' | 'revoked' | 'superseded' | 'upgraded';
          previous_state: string | null;
          new_state: string;
          reason: string | null;
          actor_id: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          title_award_id: string;
          action: 'nominated' | 'approved' | 'rejected' | 'needs_evidence' | 'revoked' | 'superseded' | 'upgraded';
          previous_state?: string | null;
          new_state: string;
          reason?: string | null;
          actor_id?: string | null;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      title_evidence_links: {
        Row: {
          id: string;
          title_award_id: string;
          storage_bucket: string;
          evidence_ref: string;
          evidence_type: string;
          visibility: 'private' | 'club_only' | 'public';
          uploaded_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          title_award_id: string;
          storage_bucket?: string;
          evidence_ref: string;
          evidence_type?: string;
          visibility?: 'private' | 'club_only' | 'public';
          uploaded_by?: string | null;
        };
        Update: {
          visibility?: 'private' | 'club_only' | 'public';
        };
        Relationships: [];
      };
      title_progress: {
        Row: {
          id: string;
          player_id: string;
          title_definition_id: string;
          current_value: number;
          target_value: number;
          projection_version: number;
          updated_at: string;
        };
        Insert: {
          id?: string;
          player_id: string;
          title_definition_id: string;
          current_value?: number;
          target_value?: number;
          projection_version?: number;
        };
        Update: {
          current_value?: number;
          target_value?: number;
          updated_at?: string;
        };
        Relationships: [];
      };
      title_notifications: {
        Row: {
          id: string;
          player_id: string;
          title_award_id: string;
          channel: string;
          delivered_at: string;
          celebrated_at: string | null;
        };
        Insert: {
          id?: string;
          player_id: string;
          title_award_id: string;
          channel?: string;
          celebrated_at?: string | null;
        };
        Update: {
          celebrated_at?: string | null;
        };
        Relationships: [];
      };
      title_club_links: {
        Row: {
          id: string;
          title_award_id: string;
          club_id: string;
          club_recognition_id: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          title_award_id: string;
          club_id: string;
          club_recognition_id?: string | null;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      player_unlocked_frames: {
        Row: {
          id: string;
          player_id: string;
          frame_id: string;
          source_award_id: string | null;
          unlocked_at: string;
        };
        Insert: {
          id?: string;
          player_id: string;
          frame_id: string;
          source_award_id?: string | null;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      user_friendships: {
        Row: {
          id: string;
          user_a_id: string;
          user_b_id: string;
          requester_id: string;
          status: 'pending' | 'accepted' | 'declined' | 'blocked';
          blocked_by: string | null;
          responded_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_a_id: string;
          user_b_id: string;
          requester_id: string;
          status?: 'pending' | 'accepted' | 'declined' | 'blocked';
        };
        Update: {
          status?: 'pending' | 'accepted' | 'declined' | 'blocked';
          blocked_by?: string | null;
        };
        Relationships: [];
      };
      dm_threads: {
        Row: {
          id: string;
          user_a_id: string;
          user_b_id: string;
          status: 'active' | 'request' | 'declined' | 'blocked';
          initiated_by: string;
          last_message_at: string | null;
          last_message_preview: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_a_id: string;
          user_b_id: string;
          status?: 'active' | 'request' | 'declined' | 'blocked';
          initiated_by: string;
        };
        Update: {
          status?: 'active' | 'request' | 'declined' | 'blocked';
          last_message_at?: string | null;
          last_message_preview?: string | null;
        };
        Relationships: [];
      };
      dm_messages: {
        Row: {
          id: string;
          thread_id: string;
          sender_id: string;
          content: string;
          is_read: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          thread_id: string;
          sender_id: string;
          content: string;
          is_read?: boolean;
        };
        Update: {
          is_read?: boolean;
        };
        Relationships: [];
      };
      tournament_tiers: {
        Row: {
          tier_key: string;
          tier_level: number;
          name: string;
          scope_label: string;
          weight: number;
          requires_global: boolean;
          description: string | null;
        };
        Insert: Record<string, never>;
        Update: Record<string, never>;
        Relationships: [];
      };
      prestige_asset_definitions: {
        Row: {
          asset_key: string;
          asset_kind: 'avatar_frame' | 'trophy_cup' | 'medal_shield';
          name: string;
          description: string | null;
          rarity: 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary' | 'mythic';
          asset_url: string;
          css_fallback_ring: string | null;
          dimensions: string;
          alt_text: string;
          asset_version: number;
          checksum: string | null;
          active: boolean;
          created_at: string;
        };
        Insert: Record<string, never>;
        Update: Record<string, never>;
        Relationships: [];
      };
      title_frame_mappings: {
        Row: {
          id: string;
          title_definition_id: string;
          asset_key: string;
          created_at: string;
        };
        Insert: {
          title_definition_id: string;
          asset_key: string;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      player_asset_ownership: {
        Row: {
          id: string;
          player_id: string;
          asset_key: string;
          source_title_award_id: string | null;
          status: 'active' | 'revoked';
          idempotency_key: string | null;
          granted_at: string;
          revoked_at: string | null;
        };
        Insert: {
          player_id: string;
          asset_key: string;
          source_title_award_id?: string | null;
          idempotency_key?: string | null;
        };
        Update: {
          status?: 'active' | 'revoked';
        };
        Relationships: [];
      };
      player_active_frame: {
        Row: {
          user_id: string;
          asset_key: string;
          equipped_at: string;
        };
        Insert: {
          user_id: string;
          asset_key: string;
        };
        Update: {
          asset_key?: string;
        };
        Relationships: [];
      };
      trophy_awards: {
        Row: {
          id: string;
          tournament_id: string;
          club_id: string | null;
          player_id: string;
          tier_key: string;
          placement: number;
          asset_key: string;
          visibility: 'inherit' | 'public' | 'club_only' | 'private';
          status: 'granted' | 'revoked';
          idempotency_key: string | null;
          awarded_by: string | null;
          awarded_at: string;
        };
        Insert: {
          tournament_id: string;
          club_id?: string | null;
          player_id: string;
          tier_key?: string;
          placement: number;
          asset_key: string;
          visibility?: 'inherit' | 'public' | 'club_only' | 'private';
        };
        Update: {
          visibility?: 'inherit' | 'public' | 'club_only' | 'private';
          status?: 'granted' | 'revoked';
        };
        Relationships: [];
      };
      celebration_config: {
        Row: {
          id: string;
          enabled: boolean;
          rarity_durations: Json;
          event_priorities: Json;
          updated_by: string | null;
          updated_at: string;
        };
        Insert: {
          id?: string;
          enabled?: boolean;
          rarity_durations?: Json;
          event_priorities?: Json;
        };
        Update: {
          enabled?: boolean;
          rarity_durations?: Json;
          event_priorities?: Json;
        };
        Relationships: [];
      };
      user_celebration_preferences: {
        Row: {
          user_id: string;
          muted: boolean;
          volume: number;
          reduced_motion: boolean;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          muted?: boolean;
          volume?: number;
          reduced_motion?: boolean;
        };
        Update: {
          muted?: boolean;
          volume?: number;
          reduced_motion?: boolean;
        };
        Relationships: [];
      };
      celebration_events: {
        Row: {
          id: string;
          player_id: string;
          user_id: string | null;
          event_type: 'CHAMPION_MOMENT' | 'TROPHY_AWARDED' | 'TITLE_UNLOCKED' | 'FRAME_UNLOCKED' | 'ACHIEVEMENT_APPROVED';
          reward_id: string | null;
          source_type: string;
          source_id: string;
          rarity: 'COMMON' | 'RARE' | 'EPIC' | 'LEGENDARY' | 'MYTHIC';
          tournament_tier: 'INTERNAL' | 'CLUB' | 'CITY' | 'NATIONAL' | 'INTERNATIONAL' | null;
          title_level: 'BRONZE' | 'SILVER' | 'GOLD' | 'DIAMOND' | null;
          payload: Json;
          idempotency_key: string;
          status: 'pending' | 'delivered' | 'acknowledged' | 'skipped' | 'failed';
          retry_count: number;
          last_error: string | null;
          created_at: string;
          delivered_at: string | null;
          acknowledged_at: string | null;
        };
        Insert: {
          player_id: string;
          event_type: 'CHAMPION_MOMENT' | 'TROPHY_AWARDED' | 'TITLE_UNLOCKED' | 'FRAME_UNLOCKED' | 'ACHIEVEMENT_APPROVED';
          source_type: string;
          source_id: string;
          idempotency_key: string;
        };
        Update: {
          status?: 'pending' | 'delivered' | 'acknowledged' | 'skipped' | 'failed';
        };
        Relationships: [];
      };
      profile_private_contacts: {
        Row: {
          user_id: string;
          phone_number: string | null;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          phone_number?: string | null;
          updated_at?: string;
        };
        Update: {
          user_id?: string;
          phone_number?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      profiles: {
        Row: {
          id: string;
          name: string;
          display_name: string | null;
          full_name: string | null;
          bio: string | null;
          cover_url: string | null;
          dominant_hand: 'right' | 'left' | null;
          play_style: string | null;
          onboarding_completed_at: string | null;
          gender: Database['public']['Enums']['gender_type'] | null;
          phone: string | null;
          avatar_url: string | null;
          equipped_frame_id: string | null;
          featured_title_award_id: string | null;
          trophy_cabinet_visibility: 'public' | 'club_only' | 'private';
          is_platform_admin: boolean;
          is_suspended: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          name?: string;
          display_name?: string | null;
          full_name?: string | null;
          bio?: string | null;
          cover_url?: string | null;
          dominant_hand?: 'right' | 'left' | null;
          play_style?: string | null;
          onboarding_completed_at?: string | null;
          gender?: Database['public']['Enums']['gender_type'] | null;
          phone?: string | null;
          avatar_url?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          name?: string;
          display_name?: string | null;
          full_name?: string | null;
          bio?: string | null;
          cover_url?: string | null;
          dominant_hand?: 'right' | 'left' | null;
          play_style?: string | null;
          onboarding_completed_at?: string | null;
          gender?: Database['public']['Enums']['gender_type'] | null;
          phone?: string | null;
          avatar_url?: string | null;
        };
        Relationships: [];
      };
      clubs: {
        Row: {
          id: string;
          name: string;
          slug: string;
          logo_url: string | null;
          cover_url: string | null;
          motto: string | null;
          hero_featured_tournament_id: string | null;
          description: string | null;
          chat_wallpaper_url: string | null;
          invite_code: string | null;
          invite_link_enabled: boolean;
          require_member_approval: boolean;
          is_recruiting: boolean;
          location_label: string | null;
          region_city: string | null;
          region_district: string | null;
          home_venue_id: string | null;
          home_venue_name: string | null;
          home_maps_url: string | null;
          lat: number | null;
          lng: number | null;
          location_source: string;
          recruiting_note: string | null;
          region: string | null;
          timezone: string;
          currency: string;
          status: string;
          join_policy: string;
          require_dual_approval: boolean;
          finance_transparency_mode: string;
          founded_at: string | null;
          archived_at: string | null;
          permissions: Json;
          created_by: string;
          created_at: string;
          updated_at: string;
          edited_at: string | null;
          deleted_at: string | null;
          deleted_by: string | null;
        };
        Insert: {
          id?: string;
          name: string;
          slug: string;
          logo_url?: string | null;
          cover_url?: string | null;
          motto?: string | null;
          hero_featured_tournament_id?: string | null;
          description?: string | null;
          chat_wallpaper_url?: string | null;
          invite_code?: string | null;
          invite_link_enabled?: boolean;
          require_member_approval?: boolean;
          is_recruiting?: boolean;
          location_label?: string | null;
          region_city?: string | null;
          region_district?: string | null;
          home_venue_id?: string | null;
          home_venue_name?: string | null;
          home_maps_url?: string | null;
          lat?: number | null;
          lng?: number | null;
          location_source?: string;
          recruiting_note?: string | null;
          permissions?: Json;
          created_by: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          name?: string;
          slug?: string;
          logo_url?: string | null;
          cover_url?: string | null;
          motto?: string | null;
          hero_featured_tournament_id?: string | null;
          description?: string | null;
          chat_wallpaper_url?: string | null;
          invite_code?: string | null;
          invite_link_enabled?: boolean;
          require_member_approval?: boolean;
          is_recruiting?: boolean;
          location_label?: string | null;
          region_city?: string | null;
          region_district?: string | null;
          home_venue_id?: string | null;
          home_venue_name?: string | null;
          home_maps_url?: string | null;
          lat?: number | null;
          lng?: number | null;
          location_source?: string;
          recruiting_note?: string | null;
          permissions?: Json;
        };
        Relationships: [];
      };
      club_members: {
        Row: {
          id: string;
          club_id: string;
          user_id: string;
          role: Database['public']['Enums']['club_role'];
          functional_role: string;
          status: string;
          invited_by: string | null;
          approved_by: string | null;
          blocked_by: string | null;
          blocked_reason: string | null;
          left_at: string | null;
          join_note: string | null;
          board_title: string | null;
          joined_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          club_id: string;
          user_id: string;
          role?: Database['public']['Enums']['club_role'];
          functional_role?: string;
          status?: string;
          invited_by?: string | null;
          approved_by?: string | null;
          blocked_by?: string | null;
          blocked_reason?: string | null;
          joined_at?: string;
          updated_at?: string;
        };
        Update: {
          role?: Database['public']['Enums']['club_role'];
          functional_role?: string;
          status?: string;
          approved_by?: string | null;
          blocked_by?: string | null;
          blocked_reason?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      club_membership_roles: {
        Row: {
          id: string;
          membership_id: string;
          club_id: string;
          role_key: string;
          granted_by: string | null;
          granted_at: string;
          revoked_by: string | null;
          revoked_at: string | null;
        };
        Insert: {
          id?: string;
          membership_id: string;
          club_id: string;
          role_key: string;
          granted_by?: string | null;
          granted_at?: string;
          revoked_by?: string | null;
          revoked_at?: string | null;
        };
        Update: {
          revoked_by?: string | null;
          revoked_at?: string | null;
        };
        Relationships: [];
      };
      club_invitations: {
        Row: {
          id: string;
          club_id: string;
          token_hash: string;
          invited_by: string | null;
          expires_at: string | null;
          max_uses: number | null;
          used_count: number;
          status: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          club_id: string;
          token_hash: string;
          invited_by?: string | null;
          expires_at?: string | null;
          max_uses?: number | null;
          used_count?: number;
          status?: string;
          created_at?: string;
        };
        Update: {
          used_count?: number;
          status?: string;
        };
        Relationships: [];
      };
      club_admin_notifications: {
        Row: {
          id: string;
          club_id: string;
          recipient_user_id: string;
          type: string;
          title: string;
          body: string | null;
          entity_type: string | null;
          entity_id: string | null;
          is_read: boolean;
          read_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          club_id: string;
          recipient_user_id: string;
          type: string;
          title: string;
          body?: string | null;
          entity_type?: string | null;
          entity_id?: string | null;
          is_read?: boolean;
          read_at?: string | null;
          created_at?: string;
        };
        Update: {
          is_read?: boolean;
          read_at?: string | null;
        };
        Relationships: [];
      };
      push_subscriptions: {
        Row: {
          id: string;
          user_id: string;
          endpoint: string;
          p256dh: string;
          auth: string;
          user_agent: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          endpoint: string;
          p256dh: string;
          auth: string;
          user_agent?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          endpoint?: string;
          p256dh?: string;
          auth?: string;
          user_agent?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      activity_attendance: {
        Row: {
          id: string;
          club_id: string;
          activity_id: string;
          membership_id: string | null;
          player_id: string;
          user_id: string | null;
          status: string;
          source: string;
          checked_in_at: string;
          checked_in_by: string | null;
          qr_token_nonce: string | null;
          verified_at: string | null;
          version: number;
          correction_reason: string | null;
        };
        Insert: {
          id?: string;
          club_id: string;
          activity_id: string;
          membership_id?: string | null;
          player_id: string;
          user_id?: string | null;
          status?: string;
          source?: string;
          checked_in_at?: string;
          checked_in_by?: string | null;
          qr_token_nonce?: string | null;
          verified_at?: string | null;
          version?: number;
          correction_reason?: string | null;
        };
        Update: {
          status?: string;
          verified_at?: string | null;
          version?: number;
          correction_reason?: string | null;
        };
        Relationships: [];
      };
      club_event_outbox: {
        Row: {
          event_id: string;
          event_type: string;
          event_version: number;
          occurred_at: string;
          club_id: string;
          aggregate_type: string;
          aggregate_id: string;
          actor_id: string | null;
          source_system: string;
          idempotency_key: string;
          payload: Json;
          status: string;
          retry_count: number;
          last_error: string | null;
          processed_at: string | null;
          created_at: string;
        };
        Insert: {
          event_id?: string;
          event_type: string;
          event_version?: number;
          occurred_at?: string;
          club_id: string;
          aggregate_type: string;
          aggregate_id: string;
          actor_id?: string | null;
          source_system?: string;
          idempotency_key: string;
          payload?: Json;
          status?: string;
        };
        Update: {
          status?: string;
          retry_count?: number;
          last_error?: string | null;
          processed_at?: string | null;
        };
        Relationships: [];
      };
      club_processed_events: {
        Row: {
          event_id: string;
          subscriber_name: string;
          processed_at: string;
        };
        Insert: {
          event_id: string;
          subscriber_name: string;
          processed_at?: string;
        };
        Update: never;
        Relationships: [];
      };
      club_finance_categories: {
        Row: {
          id: string;
          club_id: string;
          name: string;
          code: string;
          direction: string;
          is_active: boolean;
          sort_order: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          club_id: string;
          name: string;
          code: string;
          direction: string;
          is_active?: boolean;
          sort_order?: number;
        };
        Update: {
          name?: string;
          is_active?: boolean;
          sort_order?: number;
        };
        Relationships: [];
      };
      club_dues: {
        Row: {
          id: string;
          club_id: string;
          membership_id: string | null;
          player_id: string | null;
          period_label: string | null;
          source_type: string;
          activity_id: string | null;
          tournament_id: string | null;
          registration_id: string | null;
          amount_due: number;
          amount_paid: number;
          currency: string;
          due_at: string | null;
          status: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          club_id: string;
          membership_id?: string | null;
          player_id?: string | null;
          period_label?: string | null;
          source_type?: string;
          activity_id?: string | null;
          tournament_id?: string | null;
          registration_id?: string | null;
          amount_due: number;
          amount_paid?: number;
          currency?: string;
          due_at?: string | null;
          status?: string;
        };
        Update: {
          amount_paid?: number;
          status?: string;
        };
        Relationships: [];
      };
      club_finance_transactions: {
        Row: {
          id: string;
          club_id: string;
          direction: string;
          status: string;
          amount: number;
          currency: string;
          category_id: string | null;
          payment_channel_id: string | null;
          payment_method: string | null;
          reference_code: string | null;
          proof_storage_path: string | null;
          member_id: string | null;
          due_id: string | null;
          tournament_id: string | null;
          activity_id: string | null;
          reversal_of_transaction_id: string | null;
          created_by: string;
          submitted_at: string | null;
          approved_by: string | null;
          approved_at: string | null;
          posted_at: string | null;
          reason: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          club_id: string;
          direction: string;
          status?: string;
          amount: number;
          currency?: string;
          category_id?: string | null;
          payment_channel_id?: string | null;
          payment_method?: string | null;
          reference_code?: string | null;
          proof_storage_path?: string | null;
          member_id?: string | null;
          due_id?: string | null;
          tournament_id?: string | null;
          activity_id?: string | null;
          reversal_of_transaction_id?: string | null;
          created_by: string;
          reason?: string | null;
        };
        Update: {
          status?: string;
          approved_by?: string | null;
          approved_at?: string | null;
          posted_at?: string | null;
        };
        Relationships: [];
      };
      club_finance_ledger_entries: {
        Row: {
          id: string;
          club_id: string;
          transaction_id: string;
          account_key: string;
          direction: string;
          amount: number;
          currency: string;
          posted_at: string;
          created_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      club_tournament_links: {
        Row: {
          id: string;
          club_id: string;
          tournament_id: string;
          relation_type: string;
          linked_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          club_id: string;
          tournament_id: string;
          relation_type: string;
          linked_by?: string | null;
          created_at?: string;
        };
        Update: {
          relation_type?: string;
        };
        Relationships: [];
      };
      tournaments: {
        Row: {
          id: string;
          club_id: string | null;
          organizer_type: 'independent' | 'club';
          organizer_name: string | null;
          is_public: boolean;
          name: string;
          slug: string;
          status: Database['public']['Enums']['tournament_status'];
          start_date: string;
          end_date: string | null;
          start_time: string | null;
          location: string;
          venue_name: string | null;
          venue_address: string | null;
          venue_id: string | null;
          venue_maps_url: string | null;
          venue_changed_at: string | null;
          previous_location: string | null;
          venue_change_note: string | null;
          court_count: number;
          template_type: string | null;
          meta: Json;
          logo_url: string | null;
          player_score_mode: 'director_only' | 'player_submit_confirm';
          charter_text: string | null;
          charter_updated_at: string | null;
          payment_enabled: boolean;
          payment_bank_name: string | null;
          payment_bank_bin: string | null;
          payment_account_number: string | null;
          payment_account_holder: string | null;
          payment_fee_amount: number | null;
          payment_memo_template: string | null;
          payment_qr_url: string | null;
          payment_note: string | null;
          payment_updated_at: string | null;
          created_by: string;
          created_at: string;
          updated_at: string;
          edited_at: string | null;
          deleted_at: string | null;
          deleted_by: string | null;
        };
        Insert: {
          id?: string;
          club_id?: string | null;
          organizer_type?: 'independent' | 'club';
          organizer_name?: string | null;
          is_public?: boolean;
          name: string;
          slug: string;
          status?: Database['public']['Enums']['tournament_status'];
          start_date: string;
          end_date?: string | null;
          start_time?: string | null;
          location?: string;
          venue_name?: string | null;
          venue_address?: string | null;
          venue_id?: string | null;
          venue_maps_url?: string | null;
          venue_changed_at?: string | null;
          previous_location?: string | null;
          venue_change_note?: string | null;
          court_count?: number;
          template_type?: string | null;
          meta?: Json;
          logo_url?: string | null;
          player_score_mode?: 'director_only' | 'player_submit_confirm';
          charter_text?: string | null;
          charter_updated_at?: string | null;
          payment_enabled?: boolean;
          payment_bank_name?: string | null;
          payment_bank_bin?: string | null;
          payment_account_number?: string | null;
          payment_account_holder?: string | null;
          payment_fee_amount?: number | null;
          payment_memo_template?: string | null;
          payment_qr_url?: string | null;
          payment_note?: string | null;
          payment_updated_at?: string | null;
          created_by: string;
        };
        Update: {
          club_id?: string | null;
          organizer_type?: 'independent' | 'club';
          organizer_name?: string | null;
          is_public?: boolean;
          name?: string;
          slug?: string;
          status?: Database['public']['Enums']['tournament_status'];
          start_date?: string;
          end_date?: string | null;
          start_time?: string | null;
          location?: string;
          venue_name?: string | null;
          venue_address?: string | null;
          venue_id?: string | null;
          venue_maps_url?: string | null;
          venue_changed_at?: string | null;
          previous_location?: string | null;
          venue_change_note?: string | null;
          court_count?: number;
          template_type?: string | null;
          meta?: Json;
          logo_url?: string | null;
          player_score_mode?: 'director_only' | 'player_submit_confirm';
          charter_text?: string | null;
          charter_updated_at?: string | null;
          payment_enabled?: boolean;
          payment_bank_name?: string | null;
          payment_bank_bin?: string | null;
          payment_account_number?: string | null;
          payment_account_holder?: string | null;
          payment_fee_amount?: number | null;
          payment_memo_template?: string | null;
          payment_qr_url?: string | null;
          payment_note?: string | null;
          payment_updated_at?: string | null;
        };
        Relationships: [];
      };
      categories: {
        Row: {
          id: string;
          tournament_id: string;
          name: string;
          type: Database['public']['Enums']['category_type'];
          format: Database['public']['Enums']['tournament_format'];
          team_size: number;
          team_battle_config: Json | null;
          club_battle_config: Json | null;
          rotation_config: Json | null;
          ranking_rules: Json | null;
          scoring_rules: Json;
          draw_rules: Json;
          group_count: number;
          advancing_per_group: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          tournament_id: string;
          name: string;
          type: Database['public']['Enums']['category_type'];
          format?: Database['public']['Enums']['tournament_format'];
          team_size?: number;
          team_battle_config?: Json | null;
          club_battle_config?: Json | null;
          rotation_config?: Json | null;
          ranking_rules?: Json | null;
          scoring_rules?: Json;
          draw_rules?: Json;
          group_count?: number;
          advancing_per_group?: number;
        };
        Update: {
          name?: string;
          type?: Database['public']['Enums']['category_type'];
          format?: Database['public']['Enums']['tournament_format'];
          team_size?: number;
          team_battle_config?: Json | null;
          club_battle_config?: Json | null;
          rotation_config?: Json | null;
          ranking_rules?: Json | null;
          scoring_rules?: Json;
          draw_rules?: Json;
          group_count?: number;
          advancing_per_group?: number;
        };
        Relationships: [];
      };
      club_battle_rosters: {
        Row: {
          id: string;
          event_id: string;
          tournament_id: string;
          team_id: string;
          roster_players: Json;
          lineup_slots: Json;
          slot_assignments: Json;
          lineup_locked: boolean;
          updated_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          event_id: string;
          tournament_id: string;
          team_id: string;
          roster_players?: Json;
          lineup_slots?: Json;
          slot_assignments?: Json;
          lineup_locked?: boolean;
          updated_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          roster_players?: Json;
          lineup_slots?: Json;
          slot_assignments?: Json;
          lineup_locked?: boolean;
          updated_by?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      club_pair_blacklists: {
        Row: {
          id: string;
          club_id: string;
          series_key: string;
          player_a_id: string;
          player_b_id: string;
          source_tournament_id: string | null;
          source_category_id: string | null;
          source_season_label: string;
          source_season_order: number;
          source_rank: number;
          status: string;
          waived_by: string | null;
          waived_at: string | null;
          waive_reason: string | null;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          club_id: string;
          series_key: string;
          player_a_id: string;
          player_b_id: string;
          source_tournament_id?: string | null;
          source_category_id?: string | null;
          source_season_label: string;
          source_season_order?: number;
          source_rank: number;
          status?: string;
          waived_by?: string | null;
          waived_at?: string | null;
          waive_reason?: string | null;
          created_by?: string | null;
        };
        Update: {
          status?: string;
          waived_by?: string | null;
          waived_at?: string | null;
          waive_reason?: string | null;
        };
        Relationships: [];
      };
      draws: {
        Row: {
          id: string;
          club_id: string | null;
          tournament_id: string;
          category_id: string;
          version_number: number;
          rng_seed: string;
          locked_entries_snapshot: Json;
          result_snapshot: Json;
          blacklist_snapshot: Json;
          waived_pair_ids: string[];
          relaxed_season_orders: number[];
          relaxed_pairs: Json;
          reason: string | null;
          created_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          club_id?: string | null;
          tournament_id: string;
          category_id: string;
          version_number?: number;
          rng_seed: string;
          locked_entries_snapshot?: Json;
          result_snapshot?: Json;
          blacklist_snapshot?: Json;
          waived_pair_ids?: string[];
          relaxed_season_orders?: number[];
          relaxed_pairs?: Json;
          reason?: string | null;
          created_by?: string | null;
        };
        Update: {
          reason?: string | null;
        };
        Relationships: [];
      };
      courts: {
        Row: {
          id: string;
          tournament_id: string;
          name: string;
          display_order: number;
          is_active: boolean;
          status: string;
          show_on_live_when_maintenance: boolean;
          maintenance_note: string | null;
          livestream_url: string | null;
          livestream_platform: string | null;
          draft_score_a: number | null;
          draft_score_b: number | null;
          draft_sets: Json | null;
          draft_note: string | null;
          draft_updated_at: string | null;
          queue_priority: number | null;
          promotion_reason: string | null;
          promoted_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tournament_id: string;
          name: string;
          display_order?: number;
          is_active?: boolean;
          status?: string;
          show_on_live_when_maintenance?: boolean;
          maintenance_note?: string | null;
          livestream_url?: string | null;
          livestream_platform?: string | null;
          draft_score_a?: number | null;
          draft_score_b?: number | null;
          draft_sets?: Json | null;
          draft_note?: string | null;
          draft_updated_at?: string | null;
          queue_priority?: number | null;
          promotion_reason?: string | null;
          promoted_at?: string | null;
        };
        Update: {
          name?: string;
          display_order?: number;
          is_active?: boolean;
          status?: string;
          show_on_live_when_maintenance?: boolean;
          maintenance_note?: string | null;
          livestream_url?: string | null;
          livestream_platform?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      teams: {
        Row: {
          id: string;
          category_id: string;
          tournament_id: string;
          seed: number | null;
          name: string;
          dress_code_note: string | null;
          captain_player_id: string | null;
          withdrawn: boolean;
          is_fixed_pair: boolean;
          captain_lineup_token: string | null;
          captain_user_id: string | null;
          lineup_submitted_at: string | null;
          lineup_locked_at: string | null;
          lineup_raw_text: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          category_id: string;
          tournament_id: string;
          seed?: number | null;
          name?: string;
          dress_code_note?: string | null;
          captain_player_id?: string | null;
          withdrawn?: boolean;
          is_fixed_pair?: boolean;
          captain_lineup_token?: string | null;
          captain_user_id?: string | null;
          lineup_submitted_at?: string | null;
          lineup_locked_at?: string | null;
          lineup_raw_text?: string | null;
        };
        Update: {
          seed?: number | null;
          name?: string;
          dress_code_note?: string | null;
          captain_player_id?: string | null;
          withdrawn?: boolean;
          is_fixed_pair?: boolean;
          captain_lineup_token?: string | null;
          captain_user_id?: string | null;
          lineup_submitted_at?: string | null;
          lineup_locked_at?: string | null;
          lineup_raw_text?: string | null;
        };
        Relationships: [];
      };
      team_players: {
        Row: {
          team_id: string;
          player_id: string;
        };
        Insert: {
          team_id: string;
          player_id: string;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      groups: {
        Row: {
          id: string;
          category_id: string;
          name: string;
          display_order: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          category_id: string;
          name: string;
          display_order?: number;
        };
        Update: {
          name?: string;
          display_order?: number;
        };
        Relationships: [];
      };
      group_teams: {
        Row: {
          group_id: string;
          team_id: string;
        };
        Insert: {
          group_id: string;
          team_id: string;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      matches: {
        Row: {
          id: string;
          category_id: string;
          tournament_id: string;
          group_id: string | null;
          bracket_round: number | null;
          bracket_position: number | null;
          round: number;
          match_index: number;
          team1_id: string | null;
          team2_id: string | null;
          team_a_player_ids: string[] | null;
          team_b_player_ids: string[] | null;
          team_a_slot_labels: string[] | null;
          team_b_slot_labels: string[] | null;
          court_label: string | null;
          winner_id: string | null;
          loser_id: string | null;
          status: Database['public']['Enums']['match_status'];
          court_id: string | null;
          scheduled_time: string | null;
          started_at: string | null;
          completed_at: string | null;
          walkover: boolean;
          walkover_winner_id: string | null;
          feeder_match1_id: string | null;
          feeder_match2_id: string | null;
          feeder_match1_slot: Database['public']['Enums']['feeder_slot'];
          feeder_match2_slot: Database['public']['Enums']['feeder_slot'];
          live_court_state: Json | null;
          lineup_state: Json | null;
          standings_points_a: number | null;
          standings_points_b: number | null;
          resolved_by_dreambreaker: boolean;
          resolution_note: string | null;
          bracket_meta: Json | null;
          version: number;
          is_confirmed: boolean;
          confirmed_at: string | null;
          confirmed_by_user_id: string | null;
          submitted_by_user_id: string | null;
          submitted_by_side: string | null;
          submitted_at: string | null;
          rejection_reason: string | null;
          livestream_url: string | null;
          livestream_platform: string | null;
          draft_score_a: number | null;
          draft_score_b: number | null;
          draft_sets: Json | null;
          draft_note: string | null;
          draft_updated_at: string | null;
          queue_priority: number | null;
          promotion_reason: string | null;
          promoted_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          category_id: string;
          tournament_id: string;
          group_id?: string | null;
          bracket_round?: number | null;
          bracket_position?: number | null;
          round?: number;
          match_index?: number;
          team1_id?: string | null;
          team2_id?: string | null;
          team_a_player_ids?: string[] | null;
          team_b_player_ids?: string[] | null;
          team_a_slot_labels?: string[] | null;
          team_b_slot_labels?: string[] | null;
          court_label?: string | null;
          winner_id?: string | null;
          loser_id?: string | null;
          status?: Database['public']['Enums']['match_status'];
          court_id?: string | null;
          scheduled_time?: string | null;
          started_at?: string | null;
          completed_at?: string | null;
          walkover?: boolean;
          walkover_winner_id?: string | null;
          feeder_match1_id?: string | null;
          feeder_match2_id?: string | null;
          feeder_match1_slot?: Database['public']['Enums']['feeder_slot'];
          feeder_match2_slot?: Database['public']['Enums']['feeder_slot'];
          live_court_state?: Json | null;
          lineup_state?: Json | null;
          standings_points_a?: number | null;
          standings_points_b?: number | null;
          resolved_by_dreambreaker?: boolean;
          resolution_note?: string | null;
          bracket_meta?: Json | null;
          draft_score_a?: number | null;
          draft_score_b?: number | null;
          draft_sets?: Json | null;
          draft_note?: string | null;
          draft_updated_at?: string | null;
          queue_priority?: number | null;
          promotion_reason?: string | null;
          promoted_at?: string | null;
        };
        Update: {
          group_id?: string | null;
          round?: number;
          match_index?: number;
          team1_id?: string | null;
          team2_id?: string | null;
          team_a_player_ids?: string[] | null;
          team_b_player_ids?: string[] | null;
          team_a_slot_labels?: string[] | null;
          team_b_slot_labels?: string[] | null;
          court_label?: string | null;
          winner_id?: string | null;
          loser_id?: string | null;
          status?: Database['public']['Enums']['match_status'];
          court_id?: string | null;
          scheduled_time?: string | null;
          started_at?: string | null;
          completed_at?: string | null;
          walkover?: boolean;
          walkover_winner_id?: string | null;
          live_court_state?: Json | null;
          lineup_state?: Json | null;
          standings_points_a?: number | null;
          standings_points_b?: number | null;
          resolved_by_dreambreaker?: boolean;
          resolution_note?: string | null;
          bracket_meta?: Json | null;
          livestream_url?: string | null;
          livestream_platform?: string | null;
          draft_score_a?: number | null;
          draft_score_b?: number | null;
          draft_sets?: Json | null;
          draft_note?: string | null;
          draft_updated_at?: string | null;
          queue_priority?: number | null;
          promotion_reason?: string | null;
          promoted_at?: string | null;
        };
        Relationships: [];
      };
      game_scores: {
        Row: {
          id: string;
          match_id: string;
          game_number: number;
          team1_score: number;
          team2_score: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          match_id: string;
          game_number: number;
          team1_score?: number;
          team2_score?: number;
        };
        Update: {
          team1_score?: number;
          team2_score?: number;
        };
        Relationships: [];
      };
      registrations: {
        Row: {
          id: string;
          tournament_id: string;
          category_id: string | null;
          user_id: string | null;
          player_id: string | null;
          partner_player_id: string | null;
          blacklist_review_flag: string;
          pair_mode: string;
          fee_payment_scope: string;
          squad_payload: Json | null;
          partner_disputed_at: string | null;
          partner_dispute_reason: string | null;
          merged_into_registration_id: string | null;
          player_name: string;
          phone: string | null;
          gender: Database['public']['Enums']['gender_type'] | null;
          partner_name: string | null;
          partner_phone: string | null;
          partner_is_guest: boolean;
          preferred_partner_name: string | null;
          preferred_partner_gender: string | null;
          preferred_partner_phone: string | null;
          preferred_partner_skill_level: string | null;
          bill_image_url: string | null;
          status: Database['public']['Enums']['registration_status'];
          team_id: string | null;
          notes: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tournament_id: string;
          category_id?: string | null;
          user_id?: string | null;
          player_id?: string | null;
          partner_player_id?: string | null;
          blacklist_review_flag?: string;
          pair_mode?: string;
          fee_payment_scope?: string;
          squad_payload?: Json | null;
          team_id?: string | null;
          player_name: string;
          phone?: string | null;
          gender?: Database['public']['Enums']['gender_type'] | null;
          partner_name?: string | null;
          partner_phone?: string | null;
          partner_is_guest?: boolean;
          preferred_partner_name?: string | null;
          preferred_partner_gender?: string | null;
          preferred_partner_phone?: string | null;
          preferred_partner_skill_level?: string | null;
          bill_image_url?: string | null;
          status?: Database['public']['Enums']['registration_status'];
          notes?: string | null;
        };
        Update: {
          category_id?: string | null;
          user_id?: string | null;
          player_id?: string | null;
          partner_player_id?: string | null;
          blacklist_review_flag?: string;
          pair_mode?: string;
          fee_payment_scope?: string;
          squad_payload?: Json | null;
          team_id?: string | null;
          player_name?: string;
          phone?: string | null;
          gender?: Database['public']['Enums']['gender_type'] | null;
          partner_name?: string | null;
          partner_phone?: string | null;
          partner_is_guest?: boolean;
          preferred_partner_name?: string | null;
          preferred_partner_gender?: string | null;
          preferred_partner_phone?: string | null;
          preferred_partner_skill_level?: string | null;
          bill_image_url?: string | null;
          status?: Database['public']['Enums']['registration_status'];
          notes?: string | null;
        };
        Relationships: [];
      };
      referee_tokens: {
        Row: {
          id: string;
          tournament_id: string;
          token: string;
          pin: string;
          label: string;
          court_id: string | null;
          is_active: boolean;
          expires_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tournament_id: string;
          token?: string;
          pin?: string;
          label?: string;
          court_id?: string | null;
          is_active?: boolean;
          expires_at?: string | null;
        };
        Update: {
          label?: string;
          court_id?: string | null;
          is_active?: boolean;
          expires_at?: string | null;
        };
        Relationships: [];
      };
      referee_court_assignments: {
        Row: {
          id: string;
          tournament_id: string;
          referee_session_id: string;
          court_id: string;
          assigned_at: string;
          assigned_by: string | null;
        };
        Insert: {
          id?: string;
          tournament_id: string;
          referee_session_id: string;
          court_id: string;
          assigned_at?: string;
          assigned_by?: string | null;
        };
        Update: {
          court_id?: string;
        };
        Relationships: [];
      };
      idempotency_keys: {
        Row: {
          key: string;
          match_id: string;
          created_at: string;
        };
        Insert: {
          key: string;
          match_id: string;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      players: {
        Row: {
          id: string;
          club_id: string;
          profile_id: string | null;
          name: string;
          gender: Database['public']['Enums']['gender_type'] | null;
          phone: string | null;
          dupr_rating: number | null;
          skill_tier: string | null;
          pvna_rating: number | null;
          notes: string | null;
          is_archived: boolean;
          archived_at: string | null;
          archived_reason: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          club_id: string;
          profile_id?: string | null;
          name: string;
          gender?: Database['public']['Enums']['gender_type'] | null;
          phone?: string | null;
          dupr_rating?: number | null;
          skill_tier?: string | null;
          pvna_rating?: number | null;
          notes?: string | null;
          is_archived?: boolean;
          archived_at?: string | null;
          archived_reason?: string | null;
        };
        Update: {
          name?: string;
          gender?: Database['public']['Enums']['gender_type'] | null;
          phone?: string | null;
          dupr_rating?: number | null;
          skill_tier?: string | null;
          pvna_rating?: number | null;
          notes?: string | null;
          is_archived?: boolean;
          archived_at?: string | null;
          archived_reason?: string | null;
        };
        Relationships: [];
      };
      team_roster: {
        Row: {
          id: string;
          team_id: string;
          player_id: string | null;
          profile_id: string | null;
          player_name: string;
          gender: Database['public']['Enums']['gender_type'] | null;
          role: string;
          is_active: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          team_id: string;
          player_id?: string | null;
          profile_id?: string | null;
          player_name: string;
          gender?: Database['public']['Enums']['gender_type'] | null;
          role?: string;
          is_active?: boolean;
        };
        Update: {
          is_active?: boolean;
          player_name?: string;
          role?: string;
        };
        Relationships: [];
      };
      team_sub_matches: {
        Row: {
          id: string;
          parent_match_id: string;
          event_id: string;
          tournament_id: string;
          club_id: string | null;
          slot_order: number;
          sub_code: string;
          sub_label: string;
          category_type: string;
          is_tiebreaker: boolean;
          team_a_player_ids: string[];
          team_b_player_ids: string[];
          court_id: string | null;
          scheduled_at: string | null;
          calling_started_at: string | null;
          status: string;
          score_a: number;
          score_b: number;
          winner_side: string | null;
          live_state: Json | null;
          substitution_logs: Json;
          version: number;
          confirmed_by: string | null;
          confirmed_at: string | null;
          cancelled_reason: string | null;
          cancelled_by: string | null;
          cancelled_at: string | null;
          schedule_slot_code: string | null;
          draft_score_a: number | null;
          draft_score_b: number | null;
          draft_note: string | null;
          draft_updated_at: string | null;
          queue_priority: number | null;
          promotion_reason: string | null;
          promoted_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          parent_match_id: string;
          event_id: string;
          tournament_id: string;
          club_id?: string | null;
          slot_order: number;
          sub_code: string;
          sub_label: string;
          category_type: string;
          is_tiebreaker?: boolean;
          team_a_player_ids?: string[];
          team_b_player_ids?: string[];
          court_id?: string | null;
          scheduled_at?: string | null;
          calling_started_at?: string | null;
          status?: string;
          score_a?: number;
          score_b?: number;
          winner_side?: string | null;
          live_state?: Json | null;
          substitution_logs?: Json;
          version?: number;
          confirmed_by?: string | null;
          confirmed_at?: string | null;
          cancelled_reason?: string | null;
          cancelled_by?: string | null;
          cancelled_at?: string | null;
        };
        Update: {
          court_id?: string | null;
          scheduled_at?: string | null;
          calling_started_at?: string | null;
          status?: string;
          score_a?: number;
          score_b?: number;
          winner_side?: string | null;
          live_state?: Json | null;
          substitution_logs?: Json;
          version?: number;
          team_a_player_ids?: string[];
          team_b_player_ids?: string[];
          cancelled_reason?: string | null;
          cancelled_by?: string | null;
          cancelled_at?: string | null;
        };
        Relationships: [];
      };
      team_battle_legs: {
        Row: {
          id: string;
          tournament_id: string;
          category_id: string | null;
          leg_number: number;
          leg_label: string;
          target_cumulative: number;
          team1_score: number;
          team2_score: number;
          team1_players: string;
          team2_players: string;
          status: string;
          completed_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tournament_id: string;
          category_id?: string | null;
          leg_number: number;
          leg_label: string;
          target_cumulative: number;
          team1_score?: number;
          team2_score?: number;
          team1_players?: string;
          team2_players?: string;
          status?: string;
        };
        Update: {
          team1_score?: number;
          team2_score?: number;
          team1_players?: string;
          team2_players?: string;
          status?: string;
          completed_at?: string | null;
        };
        Relationships: [];
      };
      kings_court_rounds: {
        Row: {
          id: string;
          tournament_id: string;
          category_id: string | null;
          round_number: number;
          court_number: number;
          is_king_court: boolean;
          team1_id: string | null;
          team2_id: string | null;
          team1_score: number;
          team2_score: number;
          winner_id: string | null;
          streak_count: number;
          bonus_points: number;
          status: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          tournament_id: string;
          category_id?: string | null;
          round_number: number;
          court_number: number;
          is_king_court?: boolean;
          team1_id?: string | null;
          team2_id?: string | null;
          team1_score?: number;
          team2_score?: number;
          winner_id?: string | null;
          streak_count?: number;
          bonus_points?: number;
          status?: string;
        };
        Update: {
          team1_score?: number;
          team2_score?: number;
          winner_id?: string | null;
          streak_count?: number;
          bonus_points?: number;
          status?: string;
        };
        Relationships: [];
      };
      match_substitutions: {
        Row: {
          id: string;
          tournament_id: string;
          match_id: string | null;
          team_id: string;
          out_player_id: string | null;
          in_player_id: string | null;
          out_player_name: string;
          in_player_name: string;
          scope: string;
          reason: string | null;
          substituted_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tournament_id: string;
          match_id?: string | null;
          team_id: string;
          out_player_id?: string | null;
          in_player_id?: string | null;
          out_player_name: string;
          in_player_name: string;
          scope?: string;
          reason?: string | null;
          substituted_by?: string | null;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      audit_logs: {
        Row: {
          id: string;
          club_id: string | null;
          tournament_id: string | null;
          actor_id: string | null;
          action: string;
          entity_type: string;
          entity_id: string | null;
          details: Json;
          created_at: string;
        };
        Insert: {
          id?: string;
          club_id?: string | null;
          tournament_id?: string | null;
          actor_id?: string | null;
          action: string;
          entity_type: string;
          entity_id?: string | null;
          details?: Json;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      financial_ledger: {
        Row: {
          id: string;
          club_id: string | null;
          tournament_id: string;
          type: 'income' | 'expense';
          category: string;
          is_in_kind: boolean;
          amount: number;
          description: string;
          sponsor_name: string | null;
          created_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          club_id?: string | null;
          tournament_id: string;
          type: 'income' | 'expense';
          category?: string;
          is_in_kind?: boolean;
          amount: number;
          description: string;
          sponsor_name?: string | null;
          created_by?: string | null;
        };
        Update: {
          amount?: number;
          description?: string;
          is_in_kind?: boolean;
        };
        Relationships: [];
      };
      gala_cost_splits: {
        Row: {
          id: string;
          club_id: string | null;
          tournament_id: string;
          title: string;
          total_bill: number;
          surplus_to_club_fund: number;
          bank_bin: string;
          bank_account: string;
          account_name: string;
          member_name: string;
          tier_percent: number;
          amount_due: number;
          amount_paid: number;
          status: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          club_id?: string | null;
          tournament_id: string;
          title?: string;
          total_bill: number;
          surplus_to_club_fund?: number;
          bank_bin?: string;
          bank_account?: string;
          account_name?: string;
          member_name: string;
          tier_percent?: number;
          amount_due?: number;
          amount_paid?: number;
        };
        Update: {
          amount_paid?: number;
        };
        Relationships: [];
      };
      tournament_sponsors: {
        Row: {
          id: string;
          tournament_id: string;
          name: string;
          tier: string;
          logo_url: string | null;
          website_url: string | null;
          display_order: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          tournament_id: string;
          name: string;
          tier?: string;
          logo_url?: string | null;
          website_url?: string | null;
          display_order?: number;
        };
        Update: {
          name?: string;
          tier?: string;
          logo_url?: string | null;
          website_url?: string | null;
        };
        Relationships: [];
      };
      champion_votes: {
        Row: {
          id: string;
          tournament_id: string;
          team_id: string;
          voter_name: string;
          voter_phone: string | null;
          voter_fingerprint: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          tournament_id: string;
          team_id: string;
          voter_name: string;
          voter_phone?: string | null;
          voter_fingerprint: string;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      super_admins: {
        Row: {
          user_id: string;
          created_at: string;
        };
        Insert: {
          user_id: string;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      club_subscriptions: {
        Row: {
          id: string;
          club_id: string;
          plan: string;
          status: string;
          expires_at: string | null;
          activated_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          club_id: string;
          plan?: string;
          status?: string;
          expires_at?: string | null;
          activated_by?: string | null;
        };
        Update: {
          plan?: string;
          status?: string;
          expires_at?: string | null;
        };
        Relationships: [];
      };
      tournament_passes: {
        Row: {
          id: string;
          tournament_id: string;
          club_id: string;
          is_active: boolean;
          activated_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tournament_id: string;
          club_id: string;
          is_active?: boolean;
          activated_by?: string | null;
        };
        Update: {
          is_active?: boolean;
        };
        Relationships: [];
      };
      club_live_rooms: {
        Row: {
          id: string;
          club_id: string;
          host_user_id: string;
          co_scorer_user_id: string | null;
          title: string;
          external_tournament_name: string | null;
          stream_source_type: string;
          stream_url: string;
          status: string;
          scoreboard_enabled: boolean;
          scoreboard_state: Json;
          viewer_peak_count: number;
          started_at: string;
          ended_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          club_id: string;
          host_user_id: string;
          co_scorer_user_id?: string | null;
          title: string;
          external_tournament_name?: string | null;
          stream_source_type?: string;
          stream_url: string;
          status?: string;
          scoreboard_enabled?: boolean;
          scoreboard_state?: Json;
          viewer_peak_count?: number;
        };
        Update: {
          co_scorer_user_id?: string | null;
          title?: string;
          external_tournament_name?: string | null;
          stream_source_type?: string;
          stream_url?: string;
          status?: string;
          scoreboard_enabled?: boolean;
          scoreboard_state?: Json;
          viewer_peak_count?: number;
          ended_at?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      club_live_room_messages: {
        Row: {
          id: string;
          room_id: string;
          club_id: string;
          sender_user_id: string;
          content: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          room_id: string;
          club_id: string;
          sender_user_id: string;
          content: string;
        };
        Update: {
          content?: string;
        };
        Relationships: [];
      };
      club_posts: {
        Row: {
          id: string;
          club_id: string;
          author_user_id: string;
          tournament_id: string | null;
          post_type: string;
          title: string | null;
          content: string;
          metadata: Json;
          is_pinned: boolean;
          is_public: boolean;
          visibility: string;
          activity_id: string | null;
          location_label: string | null;
          venue_id: string | null;
          checkin_venue_name: string | null;
          checkin_area: string | null;
          feeling_tag: string | null;
          share_count: number;
          created_at: string;
          updated_at: string;
          edited_at: string | null;
          deleted_at: string | null;
        };
        Insert: {
          id?: string;
          club_id: string;
          author_user_id: string;
          tournament_id?: string | null;
          activity_id?: string | null;
          post_type?: string;
          title?: string | null;
          content: string;
          metadata?: Json;
          is_pinned?: boolean;
          is_public?: boolean;
          visibility?: string;
          location_label?: string | null;
          venue_id?: string | null;
          checkin_venue_name?: string | null;
          checkin_area?: string | null;
          feeling_tag?: string | null;
        };
        Update: {
          title?: string | null;
          content?: string;
          is_pinned?: boolean;
          is_public?: boolean;
          visibility?: string;
          location_label?: string | null;
          venue_id?: string | null;
          checkin_venue_name?: string | null;
          checkin_area?: string | null;
          feeling_tag?: string | null;
          share_count?: number;
          edited_at?: string | null;
          deleted_at?: string | null;
        };
        Relationships: [];
      };
      club_chat_channels: {
        Row: {
          id: string;
          club_id: string;
          tournament_id: string | null;
          name: string;
          channel_type: string;
          is_readonly_for_members: boolean;
          is_archived: boolean;
          avatar_url: string | null;
          last_message_at: string | null;
          last_message_preview: string | null;
          is_pinned_default: boolean;
          created_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          club_id: string;
          tournament_id?: string | null;
          name: string;
          channel_type?: string;
          is_readonly_for_members?: boolean;
          is_archived?: boolean;
          avatar_url?: string | null;
          is_pinned_default?: boolean;
          created_by?: string | null;
        };
        Update: {
          name?: string;
          is_archived?: boolean;
          avatar_url?: string | null;
          last_message_at?: string | null;
          last_message_preview?: string | null;
          is_pinned_default?: boolean;
        };
        Relationships: [];
      };
      club_chat_messages: {
        Row: {
          id: string;
          channel_id: string;
          club_id: string;
          sender_user_id: string;
          reply_to_message_id: string | null;
          message_type: string;
          content: string | null;
          media_path: string | null;
          metadata: Json;
          card_payload: Json | null;
          poll_id: string | null;
          is_recalled: boolean;
          recalled_at: string | null;
          created_at: string;
          deleted_at: string | null;
        };
        Insert: {
          id?: string;
          channel_id: string;
          club_id: string;
          sender_user_id: string;
          reply_to_message_id?: string | null;
          message_type?: string;
          content?: string | null;
          media_path?: string | null;
          metadata?: Json;
          card_payload?: Json | null;
          poll_id?: string | null;
          is_recalled?: boolean;
          recalled_at?: string | null;
        };
        Update: {
          content?: string | null;
          deleted_at?: string | null;
          is_recalled?: boolean;
          recalled_at?: string | null;
        };
        Relationships: [];
      };
      club_activities: {
        Row: {
          id: string;
          club_id: string;
          activity_type: string;
          title: string;
          description: string | null;
          venue_name: string | null;
          start_at: string;
          end_at: string | null;
          max_participants: number | null;
          estimated_fee: number | null;
          status: string;
          attendance_locked_at: string | null;
          created_by: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          club_id: string;
          activity_type?: string;
          title: string;
          description?: string | null;
          venue_name?: string | null;
          start_at: string;
          end_at?: string | null;
          max_participants?: number | null;
          estimated_fee?: number | null;
          status?: string;
          created_by: string;
        };
        Update: {
          status?: string;
          title?: string;
        };
        Relationships: [];
      };
      memory_albums: {
        Row: {
          id: string;
          club_id: string;
          tournament_id: string | null;
          season_label: string | null;
          title: string;
          description: string | null;
          event_date: string | null;
          cover_photo_path: string | null;
          is_public: boolean;
          created_by: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          club_id: string;
          tournament_id?: string | null;
          season_label?: string | null;
          title: string;
          description?: string | null;
          event_date?: string | null;
          cover_photo_path?: string | null;
          is_public?: boolean;
          created_by: string;
        };
        Update: {
          title?: string;
          description?: string | null;
        };
        Relationships: [];
      };
      memory_photos: {
        Row: {
          id: string;
          album_id: string;
          club_id: string;
          uploaded_by: string;
          storage_path: string;
          caption: string | null;
          category: string | null;
          taken_at: string | null;
          is_pinned_hero: boolean;
          created_at: string;
          updated_at: string;
          edited_at: string | null;
        };
        Insert: {
          id?: string;
          album_id: string;
          club_id: string;
          uploaded_by: string;
          storage_path: string;
          caption?: string | null;
          category?: string | null;
          taken_at?: string | null;
          is_pinned_hero?: boolean;
          edited_at?: string | null;
        };
        Update: {
          album_id?: string;
          caption?: string | null;
          category?: string | null;
          taken_at?: string | null;
          is_pinned_hero?: boolean;
          edited_at?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      club_activity_rsvps: {
        Row: {
          activity_id: string;
          player_id: string;
          user_id: string | null;
          status: string;
          note: string | null;
          updated_at: string;
        };
        Insert: {
          activity_id: string;
          player_id: string;
          user_id?: string | null;
          status: string;
          note?: string | null;
          updated_at?: string;
        };
        Update: {
          status?: string;
          note?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      memory_photo_tags: {
        Row: {
          photo_id: string;
          player_id: string;
          tagged_by: string | null;
          created_at: string;
        };
        Insert: {
          photo_id: string;
          player_id: string;
          tagged_by?: string | null;
        };
        Update: {
          tagged_by?: string | null;
        };
        Relationships: [];
      };
      club_badges: {
        Row: {
          id: string;
          club_id: string;
          code: string;
          name: string;
          icon: string;
          description: string | null;
          badge_group: string;
          rarity: string;
          points_reward: number;
          is_system: boolean;
          criteria: Json;
        };
        Insert: {
          id?: string;
          club_id: string;
          code: string;
          name: string;
          icon: string;
          description?: string | null;
          badge_group?: string;
          rarity?: string;
          points_reward?: number;
          is_system?: boolean;
          criteria?: Json;
        };
        Update: {
          name?: string;
          icon?: string;
          description?: string | null;
          badge_group?: string;
          rarity?: string;
          points_reward?: number;
          is_system?: boolean;
          criteria?: Json;
        };
        Relationships: [];
      };
      player_badges: {
        Row: {
          id: string;
          club_id: string;
          player_id: string;
          badge_id: string;
          tournament_id: string | null;
          category_id: string | null;
          source_type: string;
          idempotency_key: string | null;
          note: string | null;
          awarded_by: string | null;
          awarded_at: string;
        };
        Insert: {
          id?: string;
          club_id: string;
          player_id: string;
          badge_id: string;
          tournament_id?: string | null;
          category_id?: string | null;
          source_type?: string;
          idempotency_key?: string | null;
          note?: string | null;
          awarded_by?: string | null;
        };
        Update: {
          note?: string | null;
        };
        Relationships: [];
      };
      club_polls: {
        Row: {
          id: string;
          club_id: string;
          post_id: string | null;
          channel_id: string | null;
          created_by: string;
          question: string;
          is_anonymous: boolean;
          allow_multiple_choices: boolean;
          allow_add_options: boolean;
          hide_results_before_vote: boolean;
          closes_at: string | null;
          closed_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          club_id: string;
          post_id?: string | null;
          channel_id?: string | null;
          created_by: string;
          question: string;
          is_anonymous?: boolean;
          allow_multiple_choices?: boolean;
          allow_add_options?: boolean;
          hide_results_before_vote?: boolean;
          closes_at?: string | null;
        };
        Update: {
          post_id?: string | null;
          closed_at?: string | null;
        };
        Relationships: [];
      };
      club_poll_choices: {
        Row: {
          id: string;
          poll_id: string;
          label: string;
          created_by: string | null;
          sort_order: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          poll_id: string;
          label: string;
          created_by?: string | null;
          sort_order?: number;
        };
        Update: {
          label?: string;
        };
        Relationships: [];
      };
      club_poll_ballots: {
        Row: {
          id: string;
          poll_id: string;
          choice_id: string;
          user_id: string;
          is_active: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          poll_id: string;
          choice_id: string;
          user_id: string;
          is_active?: boolean;
        };
        Update: {
          is_active?: boolean;
        };
        Relationships: [];
      };
      club_chat_message_media: {
        Row: {
          id: string;
          message_id: string;
          channel_id: string;
          club_id: string;
          storage_path: string;
          sort_order: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          message_id: string;
          channel_id: string;
          club_id: string;
          storage_path: string;
          sort_order?: number;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      club_chat_message_reactions: {
        Row: {
          message_id: string;
          user_id: string;
          emoji: string;
          created_at: string;
        };
        Insert: {
          message_id: string;
          user_id: string;
          emoji: string;
        };
        Update: {
          emoji?: string;
        };
        Relationships: [];
      };
      club_chat_pins: {
        Row: {
          id: string;
          channel_id: string;
          club_id: string;
          message_id: string | null;
          poll_id: string | null;
          pinned_by: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          channel_id: string;
          club_id: string;
          message_id?: string | null;
          poll_id?: string | null;
          pinned_by: string;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      club_mentions: {
        Row: {
          id: string;
          club_id: string;
          source_type: string;
          source_id: string;
          mentioned_user_id: string | null;
          is_mention_all: boolean;
          created_by: string;
          is_read: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          club_id: string;
          source_type: string;
          source_id: string;
          mentioned_user_id?: string | null;
          is_mention_all?: boolean;
          created_by: string;
          is_read?: boolean;
        };
        Update: {
          is_read?: boolean;
        };
        Relationships: [];
      };
      club_chat_read_states: {
        Row: {
          channel_id: string;
          user_id: string;
          club_id: string;
          last_read_at: string;
          is_muted: boolean;
          is_pinned: boolean;
          updated_at: string;
        };
        Insert: {
          channel_id: string;
          user_id: string;
          club_id: string;
          last_read_at?: string;
          is_muted?: boolean;
          is_pinned?: boolean;
          updated_at?: string;
        };
        Update: {
          last_read_at?: string;
          is_muted?: boolean;
          is_pinned?: boolean;
          updated_at?: string;
        };
        Relationships: [];
      };
      club_post_media: {
        Row: {
          id: string;
          post_id: string;
          club_id: string | null;
          storage_path: string;
          media_type: string;
          thumbnail_path: string | null;
          duration_sec: number | null;
          aspect_ratio: number | null;
          sort_order: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          post_id: string;
          club_id?: string | null;
          storage_path: string;
          media_type?: string;
          thumbnail_path?: string | null;
          duration_sec?: number | null;
          aspect_ratio?: number | null;
          sort_order?: number;
        };
        Update: {
          sort_order?: number;
        };
        Relationships: [];
      };
      club_post_reactions: {
        Row: {
          post_id: string;
          user_id: string;
          emoji: string;
          created_at: string;
        };
        Insert: {
          post_id: string;
          user_id: string;
          emoji: string;
        };
        Update: {
          emoji?: string;
        };
        Relationships: [];
      };
      club_post_comments: {
        Row: {
          id: string;
          post_id: string;
          user_id: string;
          parent_comment_id: string | null;
          content: string;
          created_at: string;
          deleted_at: string | null;
        };
        Insert: {
          id?: string;
          post_id: string;
          user_id: string;
          parent_comment_id?: string | null;
          content: string;
        };
        Update: {
          content?: string;
          deleted_at?: string | null;
        };
        Relationships: [];
      };
      club_post_media_tags: {
        Row: {
          id: string;
          media_id: string;
          club_id: string;
          tagged_user_id: string | null;
          tagged_player_id: string | null;
          pos_x: number;
          pos_y: number;
          tagged_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          media_id: string;
          club_id: string;
          tagged_user_id?: string | null;
          tagged_player_id?: string | null;
          pos_x: number;
          pos_y: number;
          tagged_by?: string | null;
        };
        Update: {
          pos_x?: number;
          pos_y?: number;
        };
        Relationships: [];
      };
      club_post_bookmarks: {
        Row: {
          post_id: string;
          user_id: string;
          created_at: string;
        };
        Insert: {
          post_id: string;
          user_id: string;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      tournament_invitations: {
        Row: {
          id: string;
          club_id: string;
          tournament_id: string;
          post_id: string | null;
          inviter_user_id: string;
          invitee_user_id: string;
          event_name: string | null;
          message: string | null;
          status: string;
          created_at: string;
          responded_at: string | null;
        };
        Insert: {
          id?: string;
          club_id: string;
          tournament_id: string;
          post_id?: string | null;
          inviter_user_id: string;
          invitee_user_id: string;
          event_name?: string | null;
          message?: string | null;
          status?: string;
        };
        Update: {
          status?: string;
          responded_at?: string | null;
        };
        Relationships: [];
      };
      club_stories: {
        Row: {
          id: string;
          club_id: string;
          author_user_id: string;
          media_path: string;
          thumbnail_path: string | null;
          media_type: string;
          duration_sec: number;
          caption: string | null;
          visibility: string;
          stickers: Json;
          is_highlight: boolean;
          highlight_title: string | null;
          expires_at: string;
          created_at: string;
          updated_at: string;
          edited_at: string | null;
          deleted_at: string | null;
        };
        Insert: {
          id?: string;
          club_id: string;
          author_user_id: string;
          media_path: string;
          thumbnail_path?: string | null;
          media_type?: string;
          duration_sec?: number;
          caption?: string | null;
          visibility?: string;
          stickers?: Json;
          is_highlight?: boolean;
          highlight_title?: string | null;
          expires_at?: string;
        };
        Update: {
          caption?: string | null;
          stickers?: Json;
          is_highlight?: boolean;
          highlight_title?: string | null;
          edited_at?: string | null;
          updated_at?: string;
          deleted_at?: string | null;
        };
        Relationships: [];
      };
      club_story_views: {
        Row: {
          story_id: string;
          viewer_user_id: string;
          viewed_at: string;
        };
        Insert: {
          story_id: string;
          viewer_user_id: string;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      club_story_reactions: {
        Row: {
          id: string;
          story_id: string;
          user_id: string;
          emoji: string;
          reply_text: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          story_id: string;
          user_id: string;
          emoji: string;
          reply_text?: string | null;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      club_payment_channels: {
        Row: {
          id: string;
          club_id: string;
          channel_type: string;
          label: string;
          decoded_bank_bin: string | null;
          decoded_account_no: string | null;
          account_holder_name: string | null;
          momo_group_link: string | null;
          original_qr_storage_path: string | null;
          is_default: boolean;
          is_active: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          club_id: string;
          channel_type: string;
          label: string;
          decoded_bank_bin?: string | null;
          decoded_account_no?: string | null;
          account_holder_name?: string | null;
          momo_group_link?: string | null;
          original_qr_storage_path?: string | null;
          is_default?: boolean;
          is_active?: boolean;
        };
        Update: {
          label?: string;
          is_active?: boolean;
        };
        Relationships: [];
      };
      club_fund_ledger: {
        Row: {
          id: string;
          club_id: string;
          payment_channel_id: string | null;
          player_id: string | null;
          tournament_id: string | null;
          direction: 'income' | 'expense';
          entry_category: string;
          title: string;
          amount: number;
          transaction_ref: string | null;
          proof_storage_path: string | null;
          occurred_at: string;
          recorded_by: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          club_id: string;
          payment_channel_id?: string | null;
          player_id?: string | null;
          tournament_id?: string | null;
          direction: 'income' | 'expense';
          entry_category: string;
          title: string;
          amount: number;
          transaction_ref?: string | null;
          proof_storage_path?: string | null;
          occurred_at?: string;
          recorded_by: string;
        };
        Update: {
          title?: string;
          amount?: number;
        };
        Relationships: [];
      };
      club_fund_reconciliations: {
        Row: {
          id: string;
          club_id: string;
          ledger_balance: number;
          actual_momo_balance: number;
          difference_amount: number;
          note: string | null;
          reconciled_by: string;
          reconciled_at: string;
        };
        Insert: {
          id?: string;
          club_id: string;
          ledger_balance: number;
          actual_momo_balance: number;
          note?: string | null;
          reconciled_by: string;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      tournament_staff: {
        Row: {
          id: string;
          tournament_id: string;
          user_id: string;
          role: string;
          assigned_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tournament_id: string;
          user_id: string;
          role: string;
          assigned_by?: string | null;
        };
        Update: {
          role?: string;
        };
        Relationships: [];
      };
      club_trophies: {
        Row: {
          id: string;
          club_id: string;
          tournament_id: string;
          category_id: string;
          team_id: string | null;
          placement: number;
          team_name: string;
          player_ids: string[];
          season_label: string | null;
          is_banner_pinned: boolean;
          awarded_at: string;
        };
        Insert: {
          id?: string;
          club_id: string;
          tournament_id: string;
          category_id: string;
          team_id?: string | null;
          placement: number;
          team_name: string;
          player_ids?: string[];
          season_label?: string | null;
          is_banner_pinned?: boolean;
        };
        Update: {
          team_name?: string;
          player_ids?: string[];
          season_label?: string | null;
          is_banner_pinned?: boolean;
        };
        Relationships: [];
      };
      club_point_ledger: {
        Row: {
          id: string;
          club_id: string;
          user_id: string;
          action_type: string;
          points: number;
          idempotency_key: string;
          metadata: Json;
          created_at: string;
        };
        Insert: {
          id?: string;
          club_id: string;
          user_id: string;
          action_type: string;
          points: number;
          idempotency_key: string;
          metadata?: Json;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      club_member_gamification: {
        Row: {
          club_id: string;
          user_id: string;
          total_points: number;
          current_level: number;
          streak_weeks: number;
          updated_at: string;
        };
        Insert: {
          club_id: string;
          user_id: string;
          total_points?: number;
          current_level?: number;
          streak_weeks?: number;
        };
        Update: {
          total_points?: number;
          current_level?: number;
          streak_weeks?: number;
          updated_at?: string;
        };
        Relationships: [];
      };
      club_attribution_events: {
        Row: {
          id: string;
          source_system: string;
          source_event_id: string;
          club_id: string | null;
          tournament_id: string | null;
          activity_id: string | null;
          user_id: string | null;
          player_id: string | null;
          points_awarded: number;
          wins_delta: number;
          matches_delta: number;
          attendance_delta: number;
          occurred_at: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          source_system: string;
          source_event_id: string;
          club_id?: string | null;
          tournament_id?: string | null;
          activity_id?: string | null;
          user_id?: string | null;
          player_id?: string | null;
          points_awarded?: number;
          wins_delta?: number;
          matches_delta?: number;
          attendance_delta?: number;
          occurred_at?: string;
        };
        Update: {
          points_awarded?: number;
        };
        Relationships: [];
      };
      club_leaderboard_periods: {
        Row: {
          id: string;
          club_id: string;
          period_type: 'monthly' | 'season' | 'all_time';
          period_key: string;
          label: string;
          starts_at: string | null;
          ends_at: string | null;
          is_active: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          club_id: string;
          period_type: 'monthly' | 'season' | 'all_time';
          period_key: string;
          label: string;
          starts_at?: string | null;
          ends_at?: string | null;
          is_active?: boolean;
        };
        Update: {
          label?: string;
          is_active?: boolean;
        };
        Relationships: [];
      };
      club_leaderboard_entries: {
        Row: {
          id: string;
          club_id: string;
          period_id: string;
          user_id: string | null;
          player_id: string | null;
          display_name: string;
          rank_position: number;
          club_points: number;
          attendance_count: number;
          matches_played: number;
          matches_won: number;
          updated_at: string;
        };
        Insert: {
          id?: string;
          club_id: string;
          period_id: string;
          user_id?: string | null;
          player_id?: string | null;
          display_name: string;
          rank_position?: number;
          club_points?: number;
          attendance_count?: number;
          matches_played?: number;
          matches_won?: number;
        };
        Update: {
          rank_position?: number;
          club_points?: number;
          attendance_count?: number;
          matches_played?: number;
          matches_won?: number;
        };
        Relationships: [];
      };
      club_membership_history: {
        Row: {
          id: string;
          club_id: string;
          user_id: string;
          membership_id: string | null;
          episode: number;
          event_type: string;
          role: string;
          functional_role: string;
          joined_at: string;
          left_at: string | null;
          reason: string | null;
          revoked_roles_snapshot: Json;
          created_at: string;
        };
        Insert: {
          id?: string;
          club_id: string;
          user_id: string;
          role: string;
          functional_role?: string;
          joined_at: string;
          left_at?: string | null;
          reason?: string | null;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      match_score_revisions: {
        Row: {
          id: string;
          match_id: string;
          tournament_id: string;
          version: number;
          previous_scores: Json;
          new_scores: Json;
          previous_winner_id: string | null;
          new_winner_id: string | null;
          reason: string;
          revised_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          match_id: string;
          tournament_id: string;
          version: number;
          previous_scores?: Json;
          new_scores?: Json;
          previous_winner_id?: string | null;
          new_winner_id?: string | null;
          reason: string;
          revised_by?: string | null;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      rank_seasons: {
        Row: {
          id: string;
          code: string;
          name: string;
          start_at: string;
          end_at: string;
          timezone: string;
          status: string;
          config_version: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          code: string;
          name: string;
          start_at: string;
          end_at: string;
          timezone?: string;
          status?: string;
          config_version?: number;
        };
        Update: {
          status?: string;
        };
        Relationships: [];
      };
      rank_definitions: {
        Row: {
          id: string;
          config_version: number;
          branch: string;
          level_number: number;
          tier_name: string;
          division: string;
          min_xp: number;
        };
        Insert: {
          id?: string;
          config_version?: number;
          branch: string;
          level_number: number;
          tier_name: string;
          division: string;
          min_xp: number;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      member_ranks: {
        Row: {
          id: string;
          profile_id: string;
          club_id: string | null;
          season_id: string | null;
          scope: string;
          branch: string;
          total_xp: number;
          current_level: number;
          updated_at: string;
        };
        Insert: {
          id?: string;
          profile_id: string;
          club_id?: string | null;
          season_id?: string | null;
          scope: string;
          branch: string;
          total_xp?: number;
          current_level?: number;
        };
        Update: {
          total_xp?: number;
          current_level?: number;
          updated_at?: string;
        };
        Relationships: [];
      };
      rank_xp_ledger: {
        Row: {
          id: string;
          profile_id: string;
          club_id: string | null;
          season_id: string | null;
          branch: string;
          xp_delta: number;
          event_id: string | null;
          idempotency_key: string;
          metadata: Json;
          created_at: string;
        };
        Insert: {
          id?: string;
          profile_id: string;
          club_id?: string | null;
          season_id?: string | null;
          branch: string;
          xp_delta: number;
          event_id?: string | null;
          idempotency_key: string;
          metadata?: Json;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      rank_event_outbox: {
        Row: {
          id: string;
          event_type: string;
          aggregate_type: string;
          aggregate_id: string;
          club_id: string | null;
          tournament_id: string | null;
          payload: Json;
          status: string;
          retry_count: number;
          last_error: string | null;
          idempotency_key: string;
          created_at: string;
          processed_at: string | null;
        };
        Insert: {
          id?: string;
          event_type: string;
          aggregate_type: string;
          aggregate_id: string;
          club_id?: string | null;
          tournament_id?: string | null;
          payload?: Json;
          status?: string;
          idempotency_key: string;
        };
        Update: {
          status?: string;
          retry_count?: number;
          last_error?: string | null;
          processed_at?: string | null;
        };
        Relationships: [];
      };
      rank_processed_events: {
        Row: {
          event_id: string;
          subscriber_name: string;
          processed_at: string;
        };
        Insert: {
          event_id: string;
          subscriber_name: string;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      achievement_rules: {
        Row: {
          id: string;
          club_id: string;
          badge_id: string;
          rule_type: string;
          threshold: number;
          is_active: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          club_id: string;
          badge_id: string;
          rule_type: string;
          threshold?: number;
          is_active?: boolean;
        };
        Update: {
          is_active?: boolean;
        };
        Relationships: [];
      };
      achievement_progress: {
        Row: {
          id: string;
          club_id: string;
          player_id: string;
          badge_id: string;
          current_value: number;
          target_value: number;
          updated_at: string;
        };
        Insert: {
          id?: string;
          club_id: string;
          player_id: string;
          badge_id: string;
          current_value?: number;
          target_value?: number;
        };
        Update: {
          current_value?: number;
          target_value?: number;
        };
        Relationships: [];
      };
      member_titles: {
        Row: {
          id: string;
          club_id: string;
          profile_id: string;
          title_text: string;
          source_badge_id: string | null;
          is_equipped: boolean;
          granted_at: string;
        };
        Insert: {
          id?: string;
          club_id: string;
          profile_id: string;
          title_text: string;
          source_badge_id?: string | null;
          is_equipped?: boolean;
        };
        Update: {
          is_equipped?: boolean;
        };
        Relationships: [];
      };
      hall_records: {
        Row: {
          id: string;
          club_id: string;
          record_key: string;
          title: string;
          holder_name: string;
          holder_player_id: string | null;
          metric_value: string;
          tournament_id: string | null;
          recorded_at: string;
        };
        Insert: {
          id?: string;
          club_id: string;
          record_key: string;
          title: string;
          holder_name: string;
          holder_player_id?: string | null;
          metric_value: string;
          tournament_id?: string | null;
        };
        Update: {
          holder_name?: string;
          metric_value?: string;
        };
        Relationships: [];
      };
      hall_nominations: {
        Row: {
          id: string;
          club_id: string;
          nominee_player_id: string;
          nominated_by: string;
          title: string;
          reason: string;
          status: string;
          reviewed_by: string | null;
          reviewed_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          club_id: string;
          nominee_player_id: string;
          nominated_by: string;
          title: string;
          reason: string;
          status?: string;
        };
        Update: {
          status?: string;
          reviewed_by?: string | null;
          reviewed_at?: string | null;
        };
        Relationships: [];
      };
      player_ratings: {
        Row: {
          player_id: string;
          profile_id: string | null;
          club_id: string;
          season_mmr: number;
          career_mmr: number;
          matches_counted: number;
          is_shadow_mode: boolean;
          updated_at: string;
        };
        Insert: {
          player_id: string;
          profile_id?: string | null;
          club_id: string;
          season_mmr?: number;
          career_mmr?: number;
          matches_counted?: number;
          is_shadow_mode?: boolean;
        };
        Update: {
          season_mmr?: number;
          career_mmr?: number;
          matches_counted?: number;
          is_shadow_mode?: boolean;
        };
        Relationships: [];
      };
      rivalry_pair_stats: {
        Row: {
          id: string;
          club_id: string;
          player_a_id: string;
          player_b_id: string;
          matches_played: number;
          wins_a: number;
          wins_b: number;
          last_match_at: string | null;
        };
        Insert: {
          id?: string;
          club_id: string;
          player_a_id: string;
          player_b_id: string;
          matches_played?: number;
          wins_a?: number;
          wins_b?: number;
          last_match_at?: string | null;
        };
        Update: {
          matches_played?: number;
          wins_a?: number;
          wins_b?: number;
          last_match_at?: string | null;
        };
        Relationships: [];
      };
      partnership_stats: {
        Row: {
          id: string;
          club_id: string;
          player_a_id: string;
          player_b_id: string;
          matches_together: number;
          wins_together: number;
          last_match_at: string | null;
        };
        Insert: {
          id?: string;
          club_id: string;
          player_a_id: string;
          player_b_id: string;
          matches_together?: number;
          wins_together?: number;
          last_match_at?: string | null;
        };
        Update: {
          matches_together?: number;
          wins_together?: number;
          last_match_at?: string | null;
        };
        Relationships: [];
      };
      legacy_entries: {
        Row: {
          id: string;
          profile_id: string;
          club_id: string | null;
          entry_type: string;
          title: string;
          subtitle: string | null;
          occurred_at: string;
          metadata: Json;
          created_at: string;
        };
        Insert: {
          id?: string;
          profile_id: string;
          club_id?: string | null;
          entry_type: string;
          title: string;
          subtitle?: string | null;
          occurred_at?: string;
          metadata?: Json;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      player_cards: {
        Row: {
          profile_id: string;
          variant: string;
          privacy_level: string;
          featured_title: string | null;
          share_slug: string | null;
          updated_at: string;
        };
        Insert: {
          profile_id: string;
          variant?: string;
          privacy_level?: string;
          featured_title?: string | null;
          share_slug?: string | null;
        };
        Update: {
          variant?: string;
          privacy_level?: string;
          featured_title?: string | null;
          share_slug?: string | null;
        };
        Relationships: [];
      };
      rank_pass_seasons: {
        Row: {
          id: string;
          code: string;
          name: string;
          max_level: number;
          start_at: string;
          end_at: string;
          timezone: string;
          status: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          code: string;
          name: string;
          max_level?: number;
          start_at: string;
          end_at: string;
          timezone?: string;
          status?: string;
        };
        Update: {
          status?: string;
        };
        Relationships: [];
      };
      rank_pass_progress: {
        Row: {
          pass_season_id: string;
          profile_id: string;
          pass_xp: number;
          current_level: number;
          claimed_levels: number[];
          updated_at: string;
        };
        Insert: {
          pass_season_id: string;
          profile_id: string;
          pass_xp?: number;
          current_level?: number;
          claimed_levels?: number[];
        };
        Update: {
          pass_xp?: number;
          current_level?: number;
          claimed_levels?: number[];
        };
        Relationships: [];
      };
      club_challenges: {
        Row: {
          id: string;
          club_id: string;
          title: string;
          description: string | null;
          metric_type: string;
          target_value: number;
          current_value: number;
          reward_pass_xp: number;
          start_at: string;
          end_at: string;
          status: string;
          created_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          club_id: string;
          title: string;
          description?: string | null;
          metric_type?: string;
          target_value?: number;
          current_value?: number;
          reward_pass_xp?: number;
          status?: string;
          created_by?: string | null;
        };
        Update: {
          current_value?: number;
          status?: string;
        };
        Relationships: [];
      };
      standings_snapshots: {
        Row: {
          id: string;
          tournament_id: string;
          category_id: string;
          version: number;
          standings_rows: Json;
          finalized_by: string | null;
          finalized_at: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          tournament_id: string;
          category_id: string;
          version?: number;
          standings_rows?: Json;
          finalized_by?: string | null;
          finalized_at?: string;
        };
        Update: {
          standings_rows?: Json;
          finalized_by?: string | null;
          finalized_at?: string;
        };
        Relationships: [];
      };
      news_sources: {
        Row: {
          id: string;
          name: string;
          region_scope: 'danang' | 'vietnam' | 'international';
          source_type: 'rss' | 'google_news_rss' | 'youtube_rss' | 'pickgo_internal' | 'manual';
          feed_url: string;
          keyword_filter: string[];
          trust_level: 'auto_publish' | 'require_review';
          is_active: boolean;
          last_fetched_at: string | null;
          last_error: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          region_scope: 'danang' | 'vietnam' | 'international';
          source_type: 'rss' | 'google_news_rss' | 'youtube_rss' | 'pickgo_internal' | 'manual';
          feed_url: string;
          keyword_filter?: string[];
          trust_level?: 'auto_publish' | 'require_review';
          is_active?: boolean;
          last_fetched_at?: string | null;
          last_error?: string | null;
          created_at?: string;
        };
        Update: {
          name?: string;
          region_scope?: 'danang' | 'vietnam' | 'international';
          source_type?: 'rss' | 'google_news_rss' | 'youtube_rss' | 'pickgo_internal' | 'manual';
          feed_url?: string;
          keyword_filter?: string[];
          trust_level?: 'auto_publish' | 'require_review';
          is_active?: boolean;
          last_fetched_at?: string | null;
          last_error?: string | null;
        };
        Relationships: [];
      };
      news_items: {
        Row: {
          id: string;
          source_id: string | null;
          source_name: string;
          source_url: string;
          dedupe_hash: string;
          region_scope: 'danang' | 'vietnam' | 'international';
          category: 'hot' | 'tournament' | 'registration' | 'tips';
          title: string;
          summary_bullets: Json;
          event_meta: Json;
          thumbnail_url: string | null;
          hot_score: number;
          is_breaking: boolean;
          status: 'pending' | 'published' | 'rejected';
          published_at: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          source_id?: string | null;
          source_name: string;
          source_url: string;
          dedupe_hash: string;
          region_scope: 'danang' | 'vietnam' | 'international';
          category?: 'hot' | 'tournament' | 'registration' | 'tips';
          title: string;
          summary_bullets?: Json;
          event_meta?: Json;
          thumbnail_url?: string | null;
          hot_score?: number;
          is_breaking?: boolean;
          status?: 'pending' | 'published' | 'rejected';
          published_at?: string;
          created_at?: string;
        };
        Update: {
          source_id?: string | null;
          source_name?: string;
          source_url?: string;
          dedupe_hash?: string;
          region_scope?: 'danang' | 'vietnam' | 'international';
          category?: 'hot' | 'tournament' | 'registration' | 'tips';
          title?: string;
          summary_bullets?: Json;
          event_meta?: Json;
          thumbnail_url?: string | null;
          hot_score?: number;
          is_breaking?: boolean;
          status?: 'pending' | 'published' | 'rejected';
          published_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'news_items_source_id_fkey';
            columns: ['source_id'];
            isOneToOne: false;
            referencedRelation: 'news_sources';
            referencedColumns: ['id'];
          },
        ];
      };
      pickleball_venues: {
        Row: {
          id: string;
          name: string;
          address: string | null;
          district: string | null;
          city: string;
          lat: number | null;
          lng: number | null;
          courts_count: number | null;
          is_verified: boolean;
          usage_count: number;
          created_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          address?: string | null;
          district?: string | null;
          city?: string;
          lat?: number | null;
          lng?: number | null;
          courts_count?: number | null;
          is_verified?: boolean;
          usage_count?: number;
          created_by?: string | null;
          created_at?: string;
        };
        Update: {
          name?: string;
          address?: string | null;
          district?: string | null;
          city?: string;
          lat?: number | null;
          lng?: number | null;
          courts_count?: number | null;
          is_verified?: boolean;
          usage_count?: number;
        };
        Relationships: [];
      };
      club_post_user_tags: {
        Row: {
          id: string;
          post_id: string;
          tagged_user_id: string;
          tagged_by_user_id: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          post_id: string;
          tagged_user_id: string;
          tagged_by_user_id: string;
          created_at?: string;
        };
        Update: Record<string, never>;
        Relationships: [
          {
            foreignKeyName: 'club_post_user_tags_post_id_fkey';
            columns: ['post_id'];
            isOneToOne: false;
            referencedRelation: 'club_posts';
            referencedColumns: ['id'];
          },
        ];
      };
    };
    Views: {
      v_public_players: {
        Row: {
          id: string;
          club_id: string;
          profile_id: string | null;
          name: string;
          gender: Database['public']['Enums']['gender_type'] | null;
          skill_tier: string | null;
          pvna_rating: number | null;
          dupr_rating: number | null;
          created_at: string;
        };
        Relationships: [];
      };
      v_player_career_stats: {
        Row: {
          player_id: string;
          club_id: string;
          player_name: string;
          gender: Database['public']['Enums']['gender_type'] | null;
          tournaments_played: number;
          matches_played: number;
          matches_won: number;
          win_rate: number;
          total_points_for: number;
          total_points_against: number;
          point_diff: number;
        };
        Relationships: [];
      };
      v_club_member_profiles: {
        Row: {
          club_id: string;
          user_id: string;
          role: Database['public']['Enums']['club_role'];
          joined_at: string;
          display_name: string;
          full_name: string | null;
          avatar_url: string | null;
          cover_url: string | null;
          bio: string | null;
          gender: Database['public']['Enums']['gender_type'] | null;
          dominant_hand: 'right' | 'left' | null;
          play_style: string | null;
        };
        Relationships: [];
      };
    };
    Enums: {
      gender_type: 'male' | 'female' | 'other';
      club_role: 'owner' | 'admin' | 'member';
      tournament_status: 'draft' | 'registration' | 'in_progress' | 'completed' | 'cancelled';
      category_type: 'mens_singles' | 'womens_singles' | 'mens_doubles' | 'womens_doubles' | 'mixed_doubles';
      tournament_format: 'round_robin' | 'knockout' | 'round_robin_knockout' | 'kings_court' | 'club_dual_meet' | 'team_round_robin' | 'random_partner_8';
      match_status: 'pending' | 'scheduled' | 'in_progress' | 'completed' | 'walkover' | 'cancelled' | 'calling' | 'submitted';
      registration_status: 'pending' | 'approved' | 'rejected';
      feeder_slot: 'winner' | 'loser';
    };
    Functions: {
      get_event_blacklist_public: {
        Args: { p_category_id: string };
        Returns: Json;
      };
      get_event_partner_directory: {
        Args: { p_category_id: string };
        Returns: Json;
      };
      bulk_add_club_ghost_players: {
        Args: {
          p_club_id: string;
          p_items: Json;
        };
        Returns: Json;
      };
      get_club_blacklist_series_summary: {
        Args: { p_club_id: string };
        Returns: Json;
      };
      partner_dispute_registration: {
        Args: {
          p_registration_id: string;
          p_reason?: string | null;
        };
        Returns: Json;
      };
      approve_registration: {
        Args: {
          p_registration_id: string;
          p_existing_partner_player_id?: string | null;
          p_existing_partner_user_id?: string | null;
        };
        Returns: Json;
      };
      register_event_entry_with_blacklist_check: {
        Args: {
          p_tournament_id: string;
          p_category_id: string;
          p_player_name: string;
          p_player_id?: string | null;
          p_self_gender?: string | null;
          p_phone?: string | null;
          p_partner_player_id?: string | null;
          p_partner_name?: string | null;
          p_partner_phone?: string | null;
          p_pair_mode?: string;
          p_fee_payment_scope?: string;
          p_blacklist_review_flag?: string;
          p_bill_image_url?: string | null;
          p_notes?: string | null;
          p_allow_gender_override?: boolean;
          p_gender_override_reason?: string | null;
          p_partner_is_guest?: boolean;
          p_preferred_partner_name?: string | null;
          p_preferred_partner_gender?: string | null;
          p_preferred_partner_phone?: string | null;
          p_preferred_partner_skill_level?: string | null;
        };
        Returns: Json;
      };
      check_pair_blacklist_for_event: {
        Args: {
          p_category_id: string;
          p_player_a_id: string;
          p_player_b_id: string;
        };
        Returns: Json;
      };
      sync_season_top_blacklist: {
        Args: {
          p_tournament_id: string;
          p_series_key?: string | null;
          p_top_n?: number;
        };
        Returns: Json;
      };
      set_blacklist_pair_status: {
        Args: {
          p_blacklist_id: string;
          p_status: string;
          p_reason: string;
        };
        Returns: Json;
      };
      commit_constrained_partner_draw: {
        Args: {
          p_category_id: string;
          p_rng_seed: string;
          p_locked_entries_snapshot: Json;
          p_result_snapshot: Json;
          p_blacklist_snapshot?: Json;
          p_waived_pair_ids?: string[];
          p_relaxed_season_orders?: number[];
          p_relaxed_pairs?: Json;
          p_reason?: string | null;
        };
        Returns: Json;
      };
      has_club_permission: {
        Args: {
          p_club_id: string;
          p_permission: string;
        };
        Returns: boolean;
      };
      submit_external_achievement: {
        Args: {
          p_player_id: string;
          p_event_name: string;
          p_event_date: string;
          p_result: string;
          p_organizer?: string | null;
          p_discipline?: string | null;
          p_placement?: number | null;
          p_source_url?: string | null;
          p_club_id?: string | null;
          p_created_via?: string;
        };
        Returns: string;
      };
      verify_external_achievement: {
        Args: {
          p_achievement_id: string;
          p_club_id: string;
          p_status: string;
          p_note?: string | null;
        };
        Returns: Json;
      };
      reset_match_score: {
        Args: {
          p_match_id: string;
          p_expected_version: number;
          p_reason: string;
        };
        Returns: Json;
      };
      update_tournament_logo: {
        Args: {
          p_tournament_id: string;
          p_logo_url?: string | null;
        };
        Returns: Json;
      };
      update_tournament_player_score_mode: {
        Args: {
          p_tournament_id: string;
          p_mode: 'director_only' | 'player_submit_confirm';
        };
        Returns: Json;
      };
      update_tournament_venue_schedule: {
        Args: {
          p_tournament_id: string;
          p_start_date: string;
          p_start_time?: string | null;
          p_venue_name?: string | null;
          p_venue_address?: string | null;
        };
        Returns: Json;
      };
      update_tournament_charter: {
        Args: {
          p_tournament_id: string;
          p_charter_text: string | null;
        };
        Returns: Json;
      };
      get_tournament_club_default_payment_channel: {
        Args: {
          p_tournament_id: string;
        };
        Returns: Json;
      };
      update_tournament_payment_settings: {
        Args: {
          p_tournament_id: string;
          p_payment_enabled: boolean;
          p_payment_bank_name?: string | null;
          p_payment_bank_bin?: string | null;
          p_payment_account_number?: string | null;
          p_payment_account_holder?: string | null;
          p_payment_fee_amount?: number | null;
          p_payment_memo_template?: string | null;
          p_payment_qr_url?: string | null;
          p_payment_note?: string | null;
        };
        Returns: Json;
      };
      get_tournament_claim_candidates: {
        Args: {
          p_tournament_id: string;
        };
        Returns: Json;
      };
      request_tournament_player_claim: {
        Args: {
          p_tournament_id: string;
          p_team_id: string;
          p_target_roster_id?: string | null;
          p_target_player_id?: string | null;
        };
        Returns: Json;
      };
      review_tournament_player_claim: {
        Args: {
          p_claim_id: string;
          p_decision: 'approved' | 'rejected';
          p_reject_reason?: string | null;
        };
        Returns: Json;
      };
      cancel_tournament_player_claim: {
        Args: {
          p_claim_id: string;
        };
        Returns: Json;
      };
      create_tournament_player_claim_link: {
        Args: {
          p_tournament_id: string;
          p_team_id: string;
          p_roster_id?: string | null;
          p_player_id?: string | null;
        };
        Returns: Json;
      };
      get_public_player_claim_link_preview: {
        Args: {
          p_token: string;
        };
        Returns: Json;
      };
      accept_tournament_player_claim_link: {
        Args: {
          p_token: string;
        };
        Returns: Json;
      };
      revoke_tournament_player_claim_link: {
        Args: {
          p_link_id: string;
        };
        Returns: Json;
      };
      sync_match_live_score: {
        Args: {
          p_match_id: string;
          p_sets: Json;
          p_live_court_state: Json;
          p_expected_version: number;
          p_referee_token?: string | null;
          p_referee_pin?: string | null;
        };
        Returns: Json;
      };
      create_club_recognition: {
        Args: {
          p_club_id: string;
          p_achievement_id: string;
          p_catalog_award_id: string;
          p_reason?: string | null;
          p_grant_immediately?: boolean;
        };
        Returns: Json;
      };
      confirm_award_grant: {
        Args: {
          p_grant_id: string;
          p_note?: string | null;
          p_evidence_ref?: string | null;
        };
        Returns: Json;
      };
      revoke_award_grant: {
        Args: {
          p_grant_id: string;
          p_reason: string;
        };
        Returns: Json;
      };
      nominate_club_title: {
        Args: {
          p_club_id: string;
          p_player_id: string;
          p_title_definition_id: string;
          p_reason?: string | null;
          p_evidence_ref?: string | null;
          p_grant_immediately?: boolean;
        };
        Returns: Json;
      };
      verify_title_award: {
        Args: {
          p_award_id: string;
          p_status: 'approved' | 'rejected' | 'needs_evidence';
          p_reason?: string | null;
        };
        Returns: Json;
      };
      revoke_title_award: {
        Args: {
          p_award_id: string;
          p_reason: string;
        };
        Returns: Json;
      };
      equip_avatar_frame: {
        Args: {
          p_frame_id?: string | null;
        };
        Returns: Json;
      };
      set_featured_title: {
        Args: {
          p_award_id?: string | null;
        };
        Returns: Json;
      };
      mark_title_celebrated: {
        Args: {
          p_notification_id: string;
        };
        Returns: boolean;
      };
      get_uncelebrated_honors: {
        Args: Record<string, never>;
        Returns: Json;
      };
      mark_honor_celebrated: {
        Args: {
          p_notification_id: string;
        };
        Returns: boolean;
      };
      update_trophy_privacy: {
        Args: {
          p_cabinet_visibility?: 'public' | 'club_only' | 'private' | null;
          p_item_type?: 'title_award' | 'club_award_grant' | null;
          p_item_id?: string | null;
          p_item_visibility?: 'inherit' | 'public' | 'club_only' | 'private' | null;
        };
        Returns: Json;
      };
      get_visitor_trophy_cabinet: {
        Args: {
          p_target_user_id: string;
        };
        Returns: Json;
      };
      set_initial_hidden_skill_tier: {
        Args: {
          p_tier_code: string;
        };
        Returns: Json;
      };
      get_player_personal_form_stats: {
        Args: {
          p_player_id: string;
          p_club_id?: string | null;
          p_time_scope?: string;
        };
        Returns: Json;
      };
      get_club_legends_podiums: {
        Args: {
          p_club_id: string;
        };
        Returns: Array<{
          player_id: string;
          user_id: string | null;
          podium_seasons_count: number;
          gold_count: number;
          silver_count: number;
          bronze_count: number;
        }>;
      };
      get_player_water_form_stats: {
        Args: {
          p_player_id: string;
          p_club_id?: string | null;
          p_time_scope?: string;
        };
        Returns: Json;
      };
      get_viewer_h2h_with_player: {
        Args: {
          p_target_user_id: string;
          p_mode?: string;
        };
        Returns: Json;
      };
      get_tournament_organizers: {
        Args: {
          p_tournament_id: string;
        };
        Returns: Json;
      };
      manage_tournament_organizer: {
        Args: {
          p_tournament_id: string;
          p_action: string;
          p_user_id?: string | null;
          p_role?: string;
          p_staff_id?: string | null;
        };
        Returns: Json;
      };
      submit_player_draft_score: {
        Args: {
          p_match_id: string;
          p_scores: Json;
          p_winner_id: string;
        };
        Returns: Json;
      };
      review_player_draft_score: {
        Args: {
          p_match_id: string;
          p_decision: string;
          p_rejection_reason?: string | null;
        };
        Returns: Json;
      };
      batch_approve_submitted_matches: {
        Args: {
          p_tournament_id: string;
          p_event_id?: string | null;
        };
        Returns: Json;
      };
      finalize_event_standings_summary: {
        Args: {
          p_tournament_id: string;
          p_event_id: string;
          p_standings_rows: Json;
        };
        Returns: Json;
      };
      invite_tournament_organizer_by_phone: {
        Args: {
          p_tournament_id: string;
          p_phone: string;
          p_role?: string;
          p_invitee_name?: string | null;
        };
        Returns: Json;
      };
      get_tournament_btc_invites: {
        Args: {
          p_tournament_id: string;
        };
        Returns: Json;
      };
      revoke_tournament_btc_invite: {
        Args: {
          p_invite_id: string;
        };
        Returns: Json;
      };
      get_public_btc_invite_preview: {
        Args: {
          p_invite_token: string;
        };
        Returns: Json;
      };
      accept_tournament_btc_invite: {
        Args: {
          p_invite_token: string;
        };
        Returns: Json;
      };
      generate_balanced_pairs_for_club: {
        Args: {
          p_club_id: string;
          p_player_ids: string[];
        };
        Returns: Array<{
          pair_index: number;
          player_a_id: string;
          player_a_name: string;
          tier_a_code: string;
          tier_a_name: string;
          player_b_id: string;
          player_b_name: string;
          tier_b_code: string;
          tier_b_name: string;
        }>;
      };
      get_friendship_status: {
        Args: {
          p_other_user_id: string;
        };
        Returns: Json;
      };
      send_friend_request: {
        Args: {
          p_target_user_id: string;
        };
        Returns: Json;
      };
      respond_friend_request: {
        Args: {
          p_target_user_id: string;
          p_accept: boolean;
        };
        Returns: Json;
      };
      cancel_or_unfriend: {
        Args: {
          p_target_user_id: string;
        };
        Returns: Json;
      };
      block_or_unblock_user: {
        Args: {
          p_target_user_id: string;
          p_block: boolean;
        };
        Returns: Json;
      };
      get_or_create_dm_thread: {
        Args: {
          p_other_user_id: string;
        };
        Returns: string;
      };
      send_dm_message: {
        Args: {
          p_thread_id: string;
          p_content: string;
        };
        Returns: string;
      };
      respond_dm_request: {
        Args: {
          p_thread_id: string;
          p_accept: boolean;
        };
        Returns: Json;
      };
      mark_dm_thread_read: {
        Args: {
          p_thread_id: string;
        };
        Returns: undefined;
      };
      get_player_h2h_summary: {
        Args: {
          p_target_user_id: string;
        };
        Returns: Json;
      };
      equip_prestige_frame: {
        Args: {
          p_asset_key?: string | null;
        };
        Returns: Json;
      };
      verify_tournament_tier: {
        Args: {
          p_tournament_id: string;
          p_tier_key: string;
        };
        Returns: Json;
      };
      grant_trophy_award: {
        Args: {
          p_tournament_id: string;
          p_player_id: string;
          p_placement: number;
          p_asset_key?: string | null;
        };
        Returns: Json;
      };
      acknowledge_celebration_event: {
        Args: {
          p_event_id: string;
          p_status?: 'delivered' | 'acknowledged' | 'skipped';
        };
        Returns: boolean;
      };
      update_user_celebration_preferences: {
        Args: {
          p_muted?: boolean | null;
          p_volume?: number | null;
          p_reduced_motion?: boolean | null;
        };
        Returns: Json;
      };
      update_celebration_config: {
        Args: {
          p_enabled?: boolean | null;
          p_rarity_durations?: Json | null;
          p_event_priorities?: Json | null;
        };
        Returns: Json;
      };
      retry_failed_celebration_event: {
        Args: {
          p_event_id: string;
        };
        Returns: boolean;
      };
      update_club_logo: {
        Args: {
          p_club_id: string;
          p_logo_url?: string | null;
        };
        Returns: Json;
      };
      find_ghost_players_by_phone: {
        Args: {
          p_phone: string;
        };
        Returns: {
          id: string;
          club_id: string;
          name: string;
          club_name: string;
        }[];
      };
      get_tournament_registrant_private_contacts: {
        Args: {
          p_tournament_id: string;
        };
        Returns: {
          user_id: string;
          phone_number: string | null;
        }[];
      };
      get_club_member_private_contacts: {
        Args: {
          p_club_id: string;
        };
        Returns: {
          user_id: string;
          phone_number: string | null;
        }[];
      };
      leave_club: {
        Args: {
          p_club_id: string;
          p_reason?: string | null;
        };
        Returns: Json;
      };
      rebuild_club_leaderboard: {
        Args: {
          p_club_id: string;
          p_period_type?: string;
        };
        Returns: Json;
      };
      is_tournament_manager: {
        Args: {
          p_tournament_id: string;
        };
        Returns: boolean;
      };
      can_view_tournament: {
        Args: {
          p_tournament_id: string;
        };
        Returns: boolean;
      };
      submit_match_score: {
        Args: {
          p_idempotency_key: string;
          p_match_id: string;
          p_scores: Json;
          p_winner_id?: string;
          p_status?: Database['public']['Enums']['match_status'];
          p_expected_version?: number;
          p_referee_token?: string | null;
          p_referee_pin?: string | null;
          p_reason?: string | null;
        };
        Returns: Json;
      };
      verify_referee_token: {
        Args: {
          p_token: string;
          p_pin: string;
        };
        Returns: Json;
      };
      apply_walkover: {
        Args: {
          p_team_id: string;
          p_default_score?: Json;
        };
        Returns: Json;
      };
      get_tournament_summary: {
        Args: {
          p_tournament_id: string;
        };
        Returns: Json;
      };
      hot_swap_team_player: {
        Args: {
          p_tournament_id: string;
          p_team_id: string;
          p_out_player_name: string;
          p_in_player_name: string;
          p_scope?: string;
          p_match_id?: string | null;
          p_out_player_id?: string | null;
          p_in_player_id?: string | null;
          p_reason?: string | null;
        };
        Returns: Json;
      };
      override_match_rules: {
        Args: {
          p_match_id: string;
          p_note: string;
        };
        Returns: Json;
      };
      claim_ghost_player_profile: {
        Args: {
          p_club_id: string;
          p_player_id: string;
        };
        Returns: Json;
      };
      request_ghost_player_claim_review: {
        Args: {
          p_club_id: string;
          p_player_id: string;
        };
        Returns: Json;
      };
      get_club_poll_summary: {
        Args: {
          p_poll_id: string;
        };
        Returns: Json;
      };
      cast_club_poll_vote: {
        Args: {
          p_poll_id: string;
          p_choice_ids: string[];
        };
        Returns: Json;
      };
      recall_club_chat_message: {
        Args: {
          p_message_id: string;
        };
        Returns: Json;
      };
      club_has_permission: {
        Args: {
          p_club_id: string;
          p_perm_key: string;
        };
        Returns: boolean;
      };
      get_club_invite_preview: {
        Args: {
          p_invite_code: string;
        };
        Returns: Json;
      };
      join_club_by_invite_code: {
        Args: {
          p_invite_code: string;
        };
        Returns: Json;
      };
      approve_or_reject_member: {
        Args: {
          p_club_id: string;
          p_user_id: string;
          p_action: string;
        };
        Returns: Json;
      };
      set_club_member_role: {
        Args: {
          p_club_id: string;
          p_target_user_id: string;
          p_new_role: Database['public']['Enums']['club_role'];
        };
        Returns: Json;
      };
      transfer_club_ownership: {
        Args: {
          p_club_id: string;
          p_new_owner_id: string;
        };
        Returns: Json;
      };
      block_or_unblock_member: {
        Args: {
          p_club_id: string;
          p_target_user_id: string;
          p_block: boolean;
          p_reason?: string | null;
        };
        Returns: Json;
      };
      block_or_unblock_club_member: {
        Args: {
          p_club_id: string;
          p_target_user_id: string;
          p_action: string;
          p_reason?: string | null;
        };
        Returns: Json;
      };
      add_club_member_by_invite: {
        Args: {
          p_club_id: string;
          p_target_user_id: string;
          p_role?: Database['public']['Enums']['club_role'];
        };
        Returns: Json;
      };
      invite_club_member_by_email: {
        Args: {
          p_club_id: string;
          p_email: string;
          p_role?: Database['public']['Enums']['club_role'];
        };
        Returns: Json;
      };
      delete_club_safely: {
        Args: {
          p_club_id: string;
          p_confirm_name: string;
          p_reason?: string | null;
        };
        Returns: Json;
      };
      regenerate_club_invite_code: {
        Args: {
          p_club_id: string;
        };
        Returns: string;
      };
      update_club_settings: {
        Args: {
          p_club_id: string;
          p_permissions?: Json | null;
          p_invite_link_enabled?: boolean | null;
          p_require_member_approval?: boolean | null;
          p_chat_wallpaper_url?: string | null;
          p_description?: string | null;
          p_name?: string | null;
          p_logo_url?: string | null;
          p_is_recruiting?: boolean | null;
          p_location_label?: string | null;
          p_recruiting_note?: string | null;
        };
        Returns: Json;
      };
      list_recruiting_clubs: {
        Args: {
          p_search?: string | null;
        };
        Returns: {
          id: string;
          name: string;
          slug: string;
          logo_url: string | null;
          description: string | null;
          location_label: string | null;
          recruiting_note: string | null;
          require_member_approval: boolean;
          member_count: number;
          my_status: string | null;
          my_role: string | null;
        }[];
      };
      request_join_club: {
        Args: {
          p_club_id: string;
          p_note?: string | null;
        };
        Returns: Json;
      };
      update_club_join_policy: {
        Args: {
          p_club_id: string;
          p_require_approval: boolean;
          p_approve_existing_pending?: boolean;
        };
        Returns: Json;
      };
      get_player_rare_card_status: {
        Args: {
          p_player_id: string;
          p_club_id?: string | null;
        };
        Returns: Json;
      };
      mark_rare_card_celebrated: {
        Args: {
          p_card_key: string;
        };
        Returns: boolean;
      };
      update_event_scoring_rules: {
        Args: {
          p_event_id: string;
          p_scoring_rules: Json;
        };
        Returns: Json;
      };
      cancel_join_club_request: {
        Args: {
          p_club_id: string;
        };
        Returns: Json;
      };
      has_club_role: {
        Args: {
          p_club_id: string;
          p_roles: string[];
        };
        Returns: boolean;
      };
      assign_club_role: {
        Args: {
          p_club_id: string;
          p_target_user_id: string;
          p_role_key: string;
          p_board_title?: string | null;
        };
        Returns: Json;
      };
      revoke_club_role: {
        Args: {
          p_club_id: string;
          p_target_user_id: string;
          p_role_key: string;
        };
        Returns: Json;
      };
      approve_or_reject_club_membership: {
        Args: {
          p_club_id: string;
          p_target_user_id: string;
          p_decision: string;
          p_reason?: string | null;
        };
        Returns: Json;
      };
      archive_club_safely: {
        Args: {
          p_club_id: string;
          p_reason?: string | null;
        };
        Returns: Json;
      };
      generate_activity_qr_token: {
        Args: {
          p_activity_id: string;
          p_ttl_minutes?: number;
        };
        Returns: Json;
      };
      check_in_activity_qr: {
        Args: {
          p_activity_id: string;
          p_qr_nonce: string;
          p_player_id?: string | null;
        };
        Returns: Json;
      };
      check_in_activity_manual: {
        Args: {
          p_activity_id: string;
          p_player_id: string;
          p_membership_id?: string | null;
        };
        Returns: Json;
      };
      close_activity_attendance: {
        Args: {
          p_activity_id: string;
        };
        Returns: Json;
      };
      amend_locked_attendance: {
        Args: {
          p_attendance_id: string;
          p_new_status: string;
          p_reason: string;
        };
        Returns: Json;
      };
      process_club_outbox_batch: {
        Args: {
          p_limit?: number;
        };
        Returns: Json;
      };
      create_club_due: {
        Args: {
          p_club_id: string;
          p_membership_id?: string | null;
          p_player_id?: string | null;
          p_source_type?: string;
          p_amount_due?: number;
          p_period_label?: string | null;
          p_due_at?: string | null;
          p_activity_id?: string | null;
          p_tournament_id?: string | null;
          p_registration_id?: string | null;
        };
        Returns: Json;
      };
      submit_finance_transaction: {
        Args: {
          p_club_id: string;
          p_direction: string;
          p_amount: number;
          p_category_id?: string | null;
          p_payment_channel_id?: string | null;
          p_payment_method?: string | null;
          p_reference_code?: string | null;
          p_proof_storage_path?: string | null;
          p_member_id?: string | null;
          p_due_id?: string | null;
          p_reason?: string | null;
        };
        Returns: Json;
      };
      approve_and_post_finance_transaction: {
        Args: {
          p_transaction_id: string;
        };
        Returns: Json;
      };
      reverse_finance_transaction: {
        Args: {
          p_transaction_id: string;
          p_reason: string;
        };
        Returns: Json;
      };
      get_club_finance_summary: {
        Args: {
          p_club_id: string;
        };
        Returns: Json;
      };
      link_club_tournament: {
        Args: {
          p_club_id: string;
          p_tournament_id: string;
          p_relation_type?: string;
        };
        Returns: Json;
      };
      sync_tournament_fee_to_dues: {
        Args: {
          p_club_id: string;
          p_tournament_id: string;
          p_registration_id: string;
          p_membership_id?: string | null;
          p_player_id?: string | null;
          p_amount_due?: number;
        };
        Returns: Json;
      };
      process_rank_outbox_batch: {
        Args: {
          p_limit?: number;
        };
        Returns: Json;
      };
      award_club_activity_points: {
        Args: {
          p_club_id: string;
          p_user_id: string;
          p_action_type: string;
          p_points: number;
          p_idempotency_key: string;
          p_metadata?: Json;
        };
        Returns: Json;
      };
      seed_default_club_badges: {
        Args: {
          p_club_id: string;
        };
        Returns: number;
      };
      finalize_tournament_honors: {
        Args: {
          p_tournament_id: string;
          p_season_label?: string | null;
        };
        Returns: Json;
      };
      send_tournament_invites: {
        Args: {
          p_club_id: string;
          p_tournament_id: string;
          p_invitee_user_ids: string[];
          p_post_id?: string | null;
          p_message?: string | null;
        };
        Returns: Json;
      };
      search_mentionable_users: {
        Args: {
          p_query?: string;
          p_club_id?: string | null;
          p_limit?: number;
        };
        Returns: Array<{
          user_id: string;
          display_name: string;
          avatar_url: string | null;
          club_label: string;
          is_same_club: boolean;
          is_global_result: boolean;
        }>;
      };
      search_pickleball_venues: {
        Args: {
          p_query?: string;
          p_city?: string | null;
          p_district?: string | null;
          p_lat?: number | null;
          p_lng?: number | null;
          p_limit?: number;
        };
        Returns: Array<{
          id: string;
          name: string;
          address: string | null;
          district: string | null;
          city: string;
          lat: number | null;
          lng: number | null;
          courts_count: number | null;
          is_verified: boolean;
          usage_count: number;
          distance_km: number | null;
        }>;
      };
      create_pickleball_venue: {
        Args: {
          p_name: string;
          p_city: string;
          p_district?: string | null;
          p_address?: string | null;
          p_lat?: number | null;
          p_lng?: number | null;
        };
        Returns: Array<{
          id: string;
          name: string;
          address: string | null;
          district: string | null;
          city: string;
          lat: number | null;
          lng: number | null;
          courts_count: number | null;
          is_verified: boolean;
          usage_count: number;
          is_existing: boolean;
        }>;
      };
    };
    CompositeTypes: Record<string, never>;
  };
};

/** Helper type aliases */
export type Tables<T extends keyof Database['public']['Tables']> =
  Database['public']['Tables'][T]['Row'];
export type Enums<T extends keyof Database['public']['Enums']> =
  Database['public']['Enums'][T];
export type TablesInsert<T extends keyof Database['public']['Tables']> =
  Database['public']['Tables'][T]['Insert'];
export type TablesUpdate<T extends keyof Database['public']['Tables']> =
  Database['public']['Tables'][T]['Update'];
