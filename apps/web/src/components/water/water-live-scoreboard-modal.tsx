'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import type {
  PickleballLiveStateJson,
  WaterScoringRules,
  WaterSetScore,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import type { WaterMatchView } from '@/lib/water/types';

const LandscapeRefereeCourt = dynamic(
  () =>
    import('@/components/court/landscape-referee-court').then(
      (m) => m.LandscapeRefereeCourt,
    ),
  { ssr: false },
);

export interface WaterLiveScoreboardModalProps {
  open: boolean;
  match: WaterMatchView | null;
  onClose: () => void;
  onUpdated: () => void | Promise<void>;
  onSubmitted: (result: {
    matchId: string;
    status: string;
    courtLabel: string;
    summaryText: string;
  }) => void;
}

export function WaterLiveScoreboardModal({
  open,
  match,
  onClose,
  onUpdated,
  onSubmitted,
}: WaterLiveScoreboardModalProps) {
  const supabase = useMemo(() => createClient(), []);
  const versionRef = useRef<number>(match?.version ?? 1);
  const persistQueueRef = useRef<Promise<void>>(Promise.resolve());
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !match) return;
    versionRef.current = match.version;
    setErrorMsg(null);
  }, [open, match?.id, match?.version]);

  if (!open || !match) return null;

  const teamA = match.participants
    .filter((p) => p.role === 'team_a')
    .map((p) => ({
      id: p.player_id,
      name: p.display_name,
      avatarUrl: p.avatar_url,
    }));
  const teamB = match.participants
    .filter((p) => p.role === 'team_b')
    .map((p) => ({
      id: p.player_id,
      name: p.display_name,
      avatarUrl: p.avatar_url,
    }));
  const referee = match.participants.find((p) => p.role === 'referee') ?? null;

  const handlePersist = ({
    sets,
    liveState,
    scoringRules,
  }: {
    sets: WaterSetScore[];
    liveState: PickleballLiveStateJson;
    scoringRules: WaterScoringRules;
  }) => {
    const runTask = async () => {
      setErrorMsg(null);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc('update_water_match_score', {
        p_match_id: match.id,
        p_sets: sets,
        p_expected_version: versionRef.current,
        p_live_state: liveState,
        p_scoring_rules: scoringRules,
      });

      if (error) {
        if (error.message?.includes('VERSION_CONFLICT')) {
          setErrorMsg('Điểm vừa được cập nhật trên thiết bị khác — đã đồng bộ lại mới nhất.');
          await onUpdated();
        } else {
          setErrorMsg(error.message || 'Không thể lưu điểm.');
        }
        return;
      }

      if (typeof data?.version === 'number') {
        versionRef.current = data.version;
      }
    };

    const nextChain = persistQueueRef.current.then(runTask, runTask);
    persistQueueRef.current = nextChain;
    return nextChain;
  };

  const handleFinalize = async ({
    sets,
    liveState,
    scoringRules,
  }: {
    sets: WaterSetScore[];
    liveState: PickleballLiveStateJson;
    scoringRules: WaterScoringRules;
  }) => {
    setSaving(true);
    setErrorMsg(null);
    try {
      await persistQueueRef.current.catch(() => {});
      // Ensure latest live_state & scoring_rules are persisted before finalizing
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: syncData, error: syncErr } = await (supabase as any).rpc(
        'update_water_match_score',
        {
          p_match_id: match.id,
          p_sets: sets,
          p_expected_version: versionRef.current,
          p_live_state: liveState,
          p_scoring_rules: scoringRules,
        },
      );
      if (syncErr) {
        if (syncErr.message?.includes('VERSION_CONFLICT')) {
          setErrorMsg('Dữ liệu trận đã thay đổi trên thiết bị khác. Vui lòng thử lại.');
          await onUpdated();
        } else {
          setErrorMsg(syncErr.message || 'Không thể đồng bộ tỷ số.');
        }
        return;
      }
      if (typeof syncData?.version === 'number') {
        versionRef.current = syncData.version;
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc('submit_or_confirm_water_match', {
        p_match_id: match.id,
        p_action: 'submit',
        p_sets: sets,
        p_expected_version: versionRef.current,
      });

      if (error) {
        if (error.message?.includes('VERSION_CONFLICT')) {
          setErrorMsg('Dữ liệu trận đã thay đổi trên thiết bị khác. Vui lòng thử lại.');
          await onUpdated();
        } else {
          setErrorMsg(error.message || 'Không thể chốt kết quả.');
        }
        return;
      }

      const lastSet = sets[sets.length - 1] ?? { score_a: 0, score_b: 0 };
      const teamANames = teamA.map((p) => p.name).join(' – ');
      const teamBNames = teamB.map((p) => p.name).join(' – ');
      const summaryText = `${teamANames} (${lastSet.score_a}–${lastSet.score_b}) ${teamBNames}`;

      onSubmitted({
        matchId: match.id,
        status: data?.status || (referee ? 'completed' : 'pending_confirm'),
        courtLabel: match.court_label || 'Sân CLB',
        summaryText,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <LandscapeRefereeCourt
      open={open}
      matchKey={match.id}
      matchTitle={`KÈO NƯỚC • ${match.court_label || 'Sân CLB'}`}
      format={match.match_format}
      scoringRules={match.scoring_rules}
      sets={match.sets}
      initialLiveState={match.live_state}
      teamA={teamA}
      teamB={teamB}
      refereeName={referee?.display_name ?? null}
      drinkSummaryText={`mời ${match.drink_rule.drink_count} phần ${match.drink_rule.item_label}`}
      finalizeLabel={referee ? 'Chốt & Sinh phiếu' : 'Gửi đối thủ duyệt'}
      allowRuleEdit
      saving={saving}
      errorMsg={errorMsg}
      onPersist={handlePersist}
      onFinalize={handleFinalize}
      onClose={async () => {
        await persistQueueRef.current.catch(() => {});
        await onUpdated();
        onClose();
      }}
    />
  );
}
