'use client';

import React, { useEffect, useState } from 'react';
import { IdCard, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { PlayerCardPanel } from '@/components/profile/player-card-panel';
import type { AvatarFrameInfo } from '@/components/ui/avatar-with-frame';
import type { PersonalFormStatsPayload } from './types';

export function FormCardExportModal({
  open,
  onClose,
  data,
}: {
  open: boolean;
  onClose: () => void;
  data: PersonalFormStatsPayload;
}) {
  const [equippedFrame, setEquippedFrame] = useState<AvatarFrameInfo | null>(null);
  const [featuredTitle, setFeaturedTitle] = useState<string | null>(null);
  const [cardVariant, setCardVariant] = useState<string>('tier_auto');
  const [cardPrivacy, setCardPrivacy] = useState<'club_only' | 'private' | 'public'>('club_only');
  const [isVerified, setIsVerified] = useState(false);

  const userId = data.player_meta?.user_id ?? null;

  useEffect(() => {
    if (!open || !userId) return;
    let active = true;
    const supabase = createClient();

    async function loadMeta() {
      const [{ data: cardRow }, { data: ownershipRow }, { data: clubRow }] = await Promise.all([
        supabase
          .from('player_cards')
          .select('variant, privacy_level, featured_title')
          .eq('profile_id', userId!)
          .maybeSingle(),
        supabase
          .from('player_asset_ownership')
          .select('asset_key, prestige_asset_definitions(asset_key, asset_kind, name, rarity, asset_url)')
          .eq('player_id', data.player_meta!.player_id)
          .eq('status', 'active')
          .limit(6),
        supabase
          .from('club_members')
          .select('id')
          .eq('user_id', userId!)
          .eq('status', 'active')
          .limit(1)
          .maybeSingle(),
      ]);

      if (!active) return;

      if (cardRow) {
        if (cardRow.variant) setCardVariant(cardRow.variant);
        if (
          cardRow.privacy_level === 'club_only' ||
          cardRow.privacy_level === 'private' ||
          cardRow.privacy_level === 'public'
        ) {
          setCardPrivacy(cardRow.privacy_level);
        }
        setFeaturedTitle(cardRow.featured_title ?? null);
      }
      setIsVerified(Boolean(clubRow));

      const frameDef = (ownershipRow ?? []).find((row) => {
        const def = (row as {
          prestige_asset_definitions?: { asset_kind?: string | null } | null;
        }).prestige_asset_definitions;
        return def?.asset_kind === 'avatar_frame';
      }) as
        | {
            prestige_asset_definitions?: {
              asset_key?: string;
              name?: string;
              rarity?: string;
              asset_url?: string | null;
            } | null;
          }
        | undefined;

      if (frameDef?.prestige_asset_definitions?.asset_key) {
        const d = frameDef.prestige_asset_definitions;
        setEquippedFrame({
          key: d.asset_key!,
          name: d.name ?? 'Khung Prestige',
          rarity: d.rarity ?? 'rare',
          asset_url: d.asset_url ?? null,
        });
      }
    }

    void loadMeta();
    return () => {
      active = false;
    };
  }, [open, userId]);

  if (!open || !data.player_meta || !data.status_card || !data.kpis) return null;

  const meta = data.player_meta;
  const sc = data.status_card;
  const kpis = data.kpis;
  const primaryClub = meta.available_clubs[0];
  const clubName = sc.club_top_club_name || primaryClub?.name || 'CLB PickGo';
  const clubTopHonors =
    sc.club_top_rank && sc.club_top_title
      ? [
          {
            club_id: primaryClub?.club_id ?? '',
            top_rank: sc.club_top_rank,
            title_label: sc.club_top_title,
            tier_code: sc.tier_code,
            tier_name: sc.tier_name,
          },
        ]
      : [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 p-0 sm:items-center sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Thẻ Phong Độ 9:16"
    >
      <div
        className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-[#F8F9FA] p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between border-b border-slate-200 pb-2.5">
          <div className="flex items-center gap-2">
            <IdCard className="h-4 w-4 text-[#0F3D2E]" />
            <h3 className="text-sm font-extrabold text-[#0F172A]">
              Thẻ Phong Độ &amp; Bộ Sưu Tập 9:16
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-200/70 text-slate-600 hover:bg-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <PlayerCardPanel
          profileId={meta.user_id || meta.player_id}
          primaryClubId={primaryClub?.club_id ?? null}
          primaryPlayerId={meta.player_id}
          displayName={meta.display_name}
          avatarUrl={meta.avatar_url}
          clubName={clubName}
          clubSlug={primaryClub?.slug ?? null}
          careerXp={0}
          tournamentsPlayed={kpis.total_seasons_count}
          matchesWon={kpis.matches_won}
          matchesPlayed={kpis.matches_played}
          winRate={kpis.win_rate_pct}
          skillTierCode={sc.tier_code}
          skillTierLabel={sc.tier_name}
          clubTopHonors={clubTopHonors}
          equippedFrame={equippedFrame}
          isVerified={isVerified}
          initialVariant={cardVariant}
          initialPrivacy={cardPrivacy}
          featuredTitle={featuredTitle}
          initialFormKpis={kpis}
          initialRecentResults={sc.form_last_5.map((m) => m.result).slice(-5)}
          initialFormMoodLabel={sc.form_mood_label}
        />
      </div>
    </div>
  );
}
