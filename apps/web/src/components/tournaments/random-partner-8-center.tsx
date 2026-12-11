'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bandage,
  CalendarClock,
  Camera,
  CheckCircle2,
  Dices,
  Loader2,
  Megaphone,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trophy,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  calculateRandomPartner8Standings,
  parseRandomPartner8RotationConfig,
  RANDOM_PARTNER_8_SLOTS,
  type PickleballCourtPlayer,
  type PickleballLiveStateJson,
  type RandomPartner8PlayerStandingInput,
  type RandomPartner8SlotCode,
  type RandomPartner8SlotsMap,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  TournamentLandscapeRefereeModal,
  type TournamentRefereeMatchInput,
} from '@/components/tournaments/tournament-landscape-referee-modal';
import type { OpCourt, OpMatch, OpRegistration } from '@/components/tournaments/tournament-operations';

export interface RandomPartner8CenterProps {
  tournamentId: string;
  tournamentName: string;
  clubId?: string | null;
  eventId: string;
  eventName: string;
  isAdmin: boolean;
  initialRotationConfig?: unknown;
  scoringRules?: unknown;
  courts: OpCourt[];
  initialRegistrations: OpRegistration[];
  initialMatches: OpMatch[];
  initialSubTab?: 'slots' | 'schedule' | 'standings';
  onRefreshParent?: () => void;
}

interface ClubDirectoryPlayerRow {
  id: string;
  name: string;
  gender: string | null;
}

function getSlotText(labels: string[] | null | undefined, idx: number, fallback: string): string {
  return Array.isArray(labels) && labels[idx] ? labels[idx] : fallback;
}

export function RandomPartner8Center({
  tournamentId,
  tournamentName,
  clubId = null,
  eventId,
  eventName,
  isAdmin,
  initialRotationConfig,
  scoringRules,
  courts,
  initialRegistrations,
  initialMatches,
  initialSubTab,
  onRefreshParent,
}: RandomPartner8CenterProps) {
  const supabase = useMemo(() => createClient(), []);
  const [rotConfigRaw, setRotConfigRaw] = useState<unknown>(initialRotationConfig ?? null);
  const [registrations, setRegistrations] = useState<OpRegistration[]>(initialRegistrations);
  const [matches, setMatches] = useState<OpMatch[]>(initialMatches);
  const [clubDirectory, setClubDirectory] = useState<ClubDirectoryPlayerRow[]>([]);

  useEffect(() => {
    setRotConfigRaw(initialRotationConfig ?? null);
  }, [initialRotationConfig]);

  useEffect(() => {
    setRegistrations(initialRegistrations);
  }, [initialRegistrations]);

  useEffect(() => {
    setMatches(initialMatches);
  }, [initialMatches]);

  const [subTab, setSubTab] = useState<'slots' | 'schedule' | 'standings'>(() => {
    if (initialSubTab) return initialSubTab;
    return initialMatches.length > 0 ? 'schedule' : 'slots';
  });

  // Add player state
  const [selectedDirPlayerId, setSelectedDirPlayerId] = useState('');
  const [newPlayerName, setNewPlayerName] = useState('');
  const [newPlayerGender, setNewPlayerGender] = useState<'male' | 'female'>('male');
  const [addingPlayer, setAddingPlayer] = useState(false);
  const [removingRegId, setRemovingRegId] = useState<string | null>(null);

  // Random draw / manual assign / schedule generation state
  const [drawingAnim, setDrawingAnim] = useState(false);
  const [assigningSlots, setAssigningSlots] = useState(false);
  const [generatingSchedule, setGeneratingSchedule] = useState(false);

  // Replace injured player state
  const [replacingSlot, setReplacingSlot] = useState<RandomPartner8SlotCode | null>(null);
  const [replaceDirPlayerId, setReplaceDirPlayerId] = useState('');
  const [replaceNewName, setReplaceNewName] = useState('');
  const [replaceNewGender, setReplaceNewGender] = useState<'male' | 'female'>('male');
  const [replaceReason, setReplaceReason] = useState('Chấn thương giữa giải');
  const [submittingReplace, setSubmittingReplace] = useState(false);

  // Quick score & referee state
  const [quickScoreMatchId, setQuickScoreMatchId] = useState<string | null>(null);
  const [quickScoreA, setQuickScoreA] = useState('');
  const [quickScoreB, setQuickScoreB] = useState('');
  const [quickReason, setQuickReason] = useState('');
  const [savingQuickScore, setSavingQuickScore] = useState(false);
  const [callingMatchId, setCallingMatchId] = useState<string | null>(null);
  const [refereeMatchId, setRefereeMatchId] = useState<string | null>(null);

  // Export PNG state
  const [exportingPng, setExportingPng] = useState(false);
  const [exportNotice, setExportNotice] = useState('');

  const [actionError, setActionError] = useState('');
  const [actionNotice, setActionNotice] = useState('');

  const reloadData = useCallback(async () => {
    const [{ data: catRow }, { data: regRows }, { data: mRows }] = await Promise.all([
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabase as any)
        .from('categories')
        .select('rotation_config')
        .eq('id', eventId)
        .maybeSingle(),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabase as any)
        .from('registrations')
        .select('id, category_id, player_id, player_name, gender, status, notes, created_at')
        .eq('category_id', eventId)
        .order('created_at', { ascending: true }),
      supabase
        .from('matches')
        .select(
          'id, category_id, group_id, bracket_round, bracket_position, round, match_index, team1_id, team2_id, winner_id, loser_id, status, court_id, court_label, team_a_player_ids, team_b_player_ids, team_a_slot_labels, team_b_slot_labels, scheduled_time, walkover, walkover_winner_id, feeder_match1_id, feeder_match2_id, feeder_match1_slot, feeder_match2_slot, live_court_state, version, is_confirmed, submitted_by_user_id, submitted_by_side, submitted_at, rejection_reason, game_scores(game_number, team1_score, team2_score)',
        )
        .eq('category_id', eventId)
        .order('round', { ascending: true })
        .order('match_index', { ascending: true }),
    ]);

    if (catRow && 'rotation_config' in catRow) {
      setRotConfigRaw((catRow as { rotation_config?: unknown }).rotation_config ?? null);
    }
    if (Array.isArray(regRows)) {
      setRegistrations(regRows as OpRegistration[]);
    }
    if (Array.isArray(mRows)) {
      const normalized: OpMatch[] = (mRows as Array<Record<string, unknown>>).map((m) => ({
        ...(m as unknown as OpMatch),
        scores: Array.isArray(m.game_scores)
          ? ([...(m.game_scores as Array<{ game_number: number; team1_score: number; team2_score: number }>)].sort(
              (a, b) => a.game_number - b.game_number,
            ))
          : [],
      }));
      setMatches(normalized);
    }
  }, [supabase, eventId]);

  useEffect(() => {
    void reloadData();
  }, [reloadData]);

  useEffect(() => {
    if (!isAdmin || !clubId) return;
    let active = true;
    void supabase
      .from('players')
      .select('id, name, gender')
      .eq('club_id', clubId)
      .eq('is_archived', false)
      .order('name', { ascending: true })
      .limit(200)
      .then(({ data }) => {
        if (active && Array.isArray(data)) {
          const seenNames = new Set<string>();
          const deduped: ClubDirectoryPlayerRow[] = [];
          for (const row of data as ClubDirectoryPlayerRow[]) {
            const key = row.name.trim().toLowerCase();
            if (!key || seenNames.has(key)) continue;
            seenNames.add(key);
            deduped.push(row);
          }
          setClubDirectory(deduped);
        }
      });
    return () => {
      active = false;
    };
  }, [isAdmin, clubId, supabase]);

  useRealtimeResync(`rp8-${eventId}`, reloadData, [
    { event: '*', table: 'categories', filter: `id=eq.${eventId}` },
    { event: '*', table: 'matches', filter: `category_id=eq.${eventId}` },
    { event: '*', table: 'registrations', filter: `category_id=eq.${eventId}` },
    { event: '*', table: 'game_scores' },
  ]);

  const rotConfig = useMemo(
    () => parseRandomPartner8RotationConfig(rotConfigRaw),
    [rotConfigRaw],
  );

  const eventMatches = useMemo(
    () =>
      matches
        .filter((m) => m.category_id === eventId)
        .sort((a, b) => a.round - b.round || a.match_index - b.match_index),
    [matches, eventId],
  );

  const approvedRegs = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{
      regId: string;
      playerId: string;
      name: string;
      gender: string | null;
    }> = [];
    for (const r of registrations) {
      if (r.category_id !== eventId || r.status !== 'approved') continue;
      const canonId = r.player_id || r.id;
      if (seen.has(canonId)) continue;
      seen.add(canonId);
      list.push({
        regId: r.id,
        playerId: canonId,
        name: r.player_name,
        gender: r.gender ?? null,
      });
    }
    return list;
  }, [registrations, eventId]);

  const hasMatchResults = useMemo(
    () =>
      eventMatches.some((m) =>
        ['in_progress', 'submitted', 'completed', 'walkover'].includes(m.status),
      ),
    [eventMatches],
  );

  const slotsComplete = useMemo(
    () => RANDOM_PARTNER_8_SLOTS.every((code) => Boolean(rotConfig.slots[code]?.player_id)),
    [rotConfig],
  );

  const playerNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of clubDirectory) {
      map.set(p.id, p.name);
    }
    for (const rp of rotConfig.replaced_players) {
      map.set(rp.old_player_id, rp.old_display_name);
      map.set(rp.new_player_id, rp.new_display_name);
    }
    for (const r of approvedRegs) {
      map.set(r.playerId, r.name);
    }
    for (const code of RANDOM_PARTNER_8_SLOTS) {
      const s = rotConfig.slots[code];
      if (s?.player_id && s?.display_name) {
        map.set(s.player_id, s.display_name);
      }
    }
    return map;
  }, [clubDirectory, rotConfig, approvedRegs]);

  const courtNameMap = useMemo(
    () => new Map(courts.map((c) => [c.id, c.name])),
    [courts],
  );

  const standingsPlayers = useMemo((): RandomPartner8PlayerStandingInput[] => {
    const map = new Map<string, RandomPartner8PlayerStandingInput>();
    // Current slot holders A..H
    for (const code of RANDOM_PARTNER_8_SLOTS) {
      const s = rotConfig.slots[code];
      if (s?.player_id) {
        map.set(s.player_id, {
          player_id: s.player_id,
          display_name: s.display_name,
          slot_code: code,
          is_replaced: false,
        });
      }
    }
    // Historical replaced players who may still have completed matches from earlier rounds
    for (const rp of rotConfig.replaced_players) {
      if (!map.has(rp.old_player_id)) {
        map.set(rp.old_player_id, {
          player_id: rp.old_player_id,
          display_name: rp.old_display_name,
          slot_code: rp.slot_code,
          is_replaced: true,
        });
      }
    }
    // Approved registrants not yet assigned to slots
    for (const r of approvedRegs) {
      if (!map.has(r.playerId)) {
        map.set(r.playerId, {
          player_id: r.playerId,
          display_name: r.name,
          slot_code: null,
          is_replaced: false,
        });
      }
    }
    return Array.from(map.values());
  }, [rotConfig, approvedRegs]);

  const standingsRows = useMemo(
    () =>
      calculateRandomPartner8Standings(
        standingsPlayers,
        eventMatches,
        rotConfig.tiebreak_note,
      ),
    [standingsPlayers, eventMatches, rotConfig.tiebreak_note],
  );

  const completedCount = useMemo(
    () => eventMatches.filter((m) => m.status === 'completed' || m.status === 'walkover').length,
    [eventMatches],
  );

  const matchesByRound = useMemo(() => {
    const groups = new Map<number, OpMatch[]>();
    for (let r = 1; r <= 7; r++) groups.set(r, []);
    for (const m of eventMatches) {
      const list = groups.get(m.round) ?? [];
      list.push(m);
      groups.set(m.round, list);
    }
    return groups;
  }, [eventMatches]);

  // --- Handlers ---
  const handleAddPlayer = async () => {
    setActionError('');
    setActionNotice('');
    if (!selectedDirPlayerId && !newPlayerName.trim()) {
      setActionError('Chọn VĐV từ danh bạ hoặc nhập tên VĐV mới.');
      return;
    }
    setAddingPlayer(true);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc('add_random_partner_8_player', {
        p_event_id: eventId,
        p_player_name: newPlayerName.trim() || 'VĐV',
        p_player_id: selectedDirPlayerId || null,
        p_gender: newPlayerGender,
      });
      if (error) {
        const msg = error.message ?? 'Không thể thêm VĐV.';
        if (msg.includes('MAX_8_PLAYERS_REACHED')) {
          setActionError('Đã đủ 8 VĐV cho thể thức Xoay vòng 8 người.');
        } else if (msg.includes('PLAYER_ALREADY_REGISTERED')) {
          setActionError('VĐV này đã có trong danh sách 8 người.');
        } else {
          setActionError(msg);
        }
        return;
      }
      const res = (data ?? {}) as { player_name?: string };
      setSelectedDirPlayerId('');
      setNewPlayerName('');
      setActionNotice(`Đã thêm "${res.player_name ?? 'VĐV'}" vào danh sách.`);
      await reloadData();
      onRefreshParent?.();
    } finally {
      setAddingPlayer(false);
    }
  };

  const handleRemovePlayer = async (regId: string) => {
    setActionError('');
    setActionNotice('');
    setRemovingRegId(regId);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any).rpc('remove_random_partner_8_player', {
        p_event_id: eventId,
        p_registration_id: regId,
      });
      if (error) {
        setActionError(error.message ?? 'Không thể xóa VĐV.');
        return;
      }
      await reloadData();
      onRefreshParent?.();
    } finally {
      setRemovingRegId(null);
    }
  };

  const handleRandomDraw = async () => {
    setActionError('');
    setActionNotice('');
    if (approvedRegs.length !== 8) {
      setActionError(`Cần đủ đúng 8 VĐV (hiện có ${approvedRegs.length}/8).`);
      return;
    }
    setAssigningSlots(true);
    setDrawingAnim(true);
    const seed = `rp8-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    try {
      await new Promise((r) => setTimeout(r, 450));
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc('assign_random_partner_8_slots', {
        p_event_id: eventId,
        p_mode: 'random_draw',
        p_manual_slots: null,
        p_rng_seed: seed,
      });
      if (error) {
        setActionError(error.message ?? 'Không thể quay random A–H.');
        return;
      }
      const res = (data ?? {}) as { rotation_config?: unknown; rng_seed?: string };
      if (res.rotation_config) setRotConfigRaw(res.rotation_config);
      setActionNotice(`🎲 Đã quay xong vị trí A–H (Seed: ${res.rng_seed ?? seed}).`);
      await reloadData();
      onRefreshParent?.();
    } finally {
      setDrawingAnim(false);
      setAssigningSlots(false);
    }
  };

  const handleManualSlotSwap = async (
    targetSlot: RandomPartner8SlotCode,
    chosenPlayerId: string,
  ) => {
    setActionError('');
    setActionNotice('');
    if (!chosenPlayerId || approvedRegs.length !== 8) return;

    const currentSlots: RandomPartner8SlotsMap = { ...rotConfig.slots };
    // Ensure all 8 slots have initial fallback from approvedRegs if uninitialized
    RANDOM_PARTNER_8_SLOTS.forEach((code, idx) => {
      if (!currentSlots[code] && approvedRegs[idx]) {
        const reg = approvedRegs[idx]!;
        currentSlots[code] = {
          player_id: reg.playerId,
          display_name: reg.name,
          gender: (reg.gender as 'male' | 'female' | 'other') ?? 'male',
        };
      }
    });

    // Find which slot currently holds chosenPlayerId and swap cleanly
    const sourceSlot = RANDOM_PARTNER_8_SLOTS.find(
      (c) => currentSlots[c]?.player_id === chosenPlayerId,
    );
    const prevTarget = currentSlots[targetSlot];
    const regObj = approvedRegs.find((r) => r.playerId === chosenPlayerId);
    const chosenEntry =
      (sourceSlot ? currentSlots[sourceSlot] : null) ??
      (regObj
        ? {
            player_id: regObj.playerId,
            display_name: regObj.name,
            gender: (regObj.gender as 'male' | 'female' | 'other') ?? 'male',
          }
        : null);

    if (!chosenEntry) return;
    currentSlots[targetSlot] = chosenEntry;
    if (sourceSlot && sourceSlot !== targetSlot && prevTarget) {
      currentSlots[sourceSlot] = prevTarget;
    }

    setAssigningSlots(true);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc('assign_random_partner_8_slots', {
        p_event_id: eventId,
        p_mode: 'manual',
        p_manual_slots: currentSlots,
        p_rng_seed: rotConfig.rng_seed ?? `manual-${Date.now().toString(36)}`,
      });
      if (error) {
        setActionError(error.message ?? 'Không thể đổi vị trí.');
        return;
      }
      const res = (data ?? {}) as { rotation_config?: unknown };
      if (res.rotation_config) setRotConfigRaw(res.rotation_config);
      setActionNotice(`Đã cập nhật vị trí ${targetSlot} thủ công.`);
      await reloadData();
    } finally {
      setAssigningSlots(false);
    }
  };

  const handleGenerateSchedule = async () => {
    setActionError('');
    setActionNotice('');
    setGeneratingSchedule(true);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any).rpc('generate_random_partner_8_schedule', {
        p_event_id: eventId,
      });
      if (error) {
        const msg = error.message ?? 'Không thể sinh lịch 7 vòng.';
        if (msg.includes('SLOTS_A_THROUGH_H_REQUIRED')) {
          setActionError('Cần gán đủ 8 VĐV vào các ô A–H trước khi sinh lịch.');
        } else if (msg.includes('SCHEDULE_ALREADY_HAS_RESULTS')) {
          setActionError('Đã có trận đang đấu/hoàn thành — không thể tạo đè lịch mới.');
        } else {
          setActionError(msg);
        }
        return;
      }
      setActionNotice('✓ Đã sinh đủ 14 trận (7 vòng × 2 sân)!');
      setSubTab('schedule');
      await reloadData();
      onRefreshParent?.();
    } finally {
      setGeneratingSchedule(false);
    }
  };

  const handleReplacePlayer = async () => {
    if (!replacingSlot) return;
    setActionError('');
    setActionNotice('');
    if (!replaceDirPlayerId && !replaceNewName.trim()) {
      setActionError('Chọn VĐV từ danh bạ hoặc nhập tên VĐV thay thế.');
      return;
    }
    if (!replaceReason.trim()) {
      setActionError('Vui lòng nhập lý do thay VĐV.');
      return;
    }
    setSubmittingReplace(true);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc('replace_random_partner_8_player', {
        p_event_id: eventId,
        p_slot_code: replacingSlot,
        p_new_player_id: replaceDirPlayerId || null,
        p_reason: replaceReason.trim(),
        p_new_player_name: replaceNewName.trim() || null,
        p_new_player_gender: replaceNewGender,
      });
      if (error) {
        const msg = error.message ?? 'Không thể thay VĐV.';
        if (msg.includes('PLAYER_ALREADY_IN_OTHER_SLOT')) {
          setActionError('VĐV này đang giữ một vị trí khác trong nhóm A–H.');
        } else {
          setActionError(msg);
        }
        return;
      }
      const res = (data ?? {}) as {
        new_display_name?: string;
        updated_matches_count?: number;
      };
      setActionNotice(
        `🩹 Đã thay vị trí [${replacingSlot}] → ${res.new_display_name ?? 'VĐV mới'} (${res.updated_matches_count ?? 0} trận chưa đấu đã cập nhật; các trận đã đấu giữ nguyên).`,
      );
      setReplacingSlot(null);
      setReplaceDirPlayerId('');
      setReplaceNewName('');
      await reloadData();
      onRefreshParent?.();
    } finally {
      setSubmittingReplace(false);
    }
  };

  const handleCallMatch = async (matchId: string) => {
    setActionError('');
    setCallingMatchId(matchId);
    try {
      const { error } = await supabase
        .from('matches')
        .update({ status: 'calling' })
        .eq('id', matchId);
      if (error) {
        setActionError(error.message ?? 'Không thể gọi sân.');
        return;
      }
      await reloadData();
    } finally {
      setCallingMatchId(null);
    }
  };

  const handleSaveQuickScore = async (m: OpMatch) => {
    setActionError('');
    const sA = Number.parseInt(quickScoreA, 10);
    const sB = Number.parseInt(quickScoreB, 10);
    if (!Number.isFinite(sA) || !Number.isFinite(sB) || sA < 0 || sB < 0 || sA === sB) {
      setActionError('Nhập tỷ số hợp lệ và phân thắng bại (không hòa).');
      return;
    }
    const wasConfirmed = m.status === 'completed' || m.is_confirmed;
    if (wasConfirmed && !quickReason.trim()) {
      setActionError('Trận đã chốt — vui lòng nhập lý do sửa tỷ số.');
      return;
    }

    setSavingQuickScore(true);
    try {
      const { error } = await supabase.rpc('submit_match_score', {
        p_idempotency_key: `rp8-quick-${m.id}-${Date.now()}`,
        p_match_id: m.id,
        p_scores: [{ game_number: 1, team1_score: sA, team2_score: sB }],
        p_winner_id: undefined,
        p_status: 'completed',
        p_expected_version: m.version ?? 1,
        p_referee_token: undefined,
        p_referee_pin: undefined,
        p_reason: wasConfirmed ? quickReason.trim() : undefined,
      });
      if (error) {
        setActionError(error.message ?? 'Không thể lưu tỷ số.');
        return;
      }
      setQuickScoreMatchId(null);
      setQuickScoreA('');
      setQuickScoreB('');
      setQuickReason('');
      setActionNotice(`✓ Đã lưu tỷ số Vòng ${m.round} (${sA} – ${sB}) và cập nhật BXH.`);
      await reloadData();
      onRefreshParent?.();
    } finally {
      setSavingQuickScore(false);
    }
  };

  const handleExportStandings9x16 = async () => {
    setExportingPng(true);
    setExportNotice('');
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 1080;
      canvas.height = 1920;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // Nordic Sporty vertical gradient backdrop
      const grad = ctx.createLinearGradient(0, 0, 0, 1920);
      grad.addColorStop(0, '#0F3D2E');
      grad.addColorStop(0.5, '#134A38');
      grad.addColorStop(1, '#0B2E22');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 1080, 1920);

      // Gold top accent bar
      ctx.fillStyle = '#C9A227';
      ctx.fillRect(0, 0, 1080, 18);

      // Header
      ctx.fillStyle = '#FDE68A';
      ctx.font = 'bold 34px system-ui, -apple-system, sans-serif';
      ctx.fillText('PICKGO • XOAY VÒNG 8 VĐV (RANDOM PARTNER)', 72, 118);

      ctx.fillStyle = '#FFFFFF';
      ctx.font = '800 54px system-ui, -apple-system, sans-serif';
      ctx.fillText(tournamentName.slice(0, 32), 72, 192);

      ctx.fillStyle = '#A7F3D0';
      ctx.font = '600 32px system-ui, -apple-system, sans-serif';
      ctx.fillText(`${eventName} • ${completedCount}/14 trận hoàn thành`, 72, 246);

      // White card body
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.roundRect(56, 300, 968, 1460, 36);
      ctx.fill();

      // Table column headers
      ctx.fillStyle = '#0F3D2E';
      ctx.font = '800 28px system-ui, -apple-system, sans-serif';
      ctx.fillText('HẠNG', 96, 375);
      ctx.fillText('VẬN ĐỘNG VIÊN', 220, 375);
      ctx.fillText('T–B', 650, 375);
      ctx.fillText('ĐIỂM', 780, 375);
      ctx.fillText('HS', 930, 375);

      ctx.strokeStyle = '#E2E8F0';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(86, 405);
      ctx.lineTo(994, 405);
      ctx.stroke();

      standingsRows.slice(0, 10).forEach((row, idx) => {
        const y = 485 + idx * 124;
        if (idx < 3) {
          ctx.fillStyle = idx === 0 ? '#FEF9C3' : idx === 1 ? '#F1F5F9' : '#FFF7ED';
          ctx.beginPath();
          ctx.roundRect(80, y - 58, 920, 102, 20);
          ctx.fill();
        }
        ctx.fillStyle = '#0F172A';
        ctx.font = '800 34px system-ui, -apple-system, sans-serif';
        const rankStr =
          row.rank === 1 ? '🥇' : row.rank === 2 ? '🥈' : row.rank === 3 ? '🥉' : `#${row.rank}`;
        ctx.fillText(rankStr, 100, y);

        const slotTag = row.slot_code ? `[${row.slot_code}] ` : '';
        ctx.fillStyle = '#0F3D2E';
        ctx.fillText(`${slotTag}${row.display_name.slice(0, 20)}`, 220, y);

        ctx.fillStyle = '#0F172A';
        ctx.fillText(`${row.wins}–${row.losses}`, 648, y);

        ctx.fillStyle = '#475569';
        ctx.font = '700 30px system-ui, -apple-system, sans-serif';
        ctx.fillText(`${row.points_for}–${row.points_against}`, 772, y);

        ctx.fillStyle = row.point_difference >= 0 ? '#0F3D2E' : '#C81E3A';
        ctx.font = '800 34px system-ui, -apple-system, sans-serif';
        ctx.fillText(
          `${row.point_difference > 0 ? `+${row.point_difference}` : row.point_difference}`,
          930,
          y,
        );
      });

      ctx.fillStyle = '#A7F3D0';
      ctx.font = '700 28px system-ui, -apple-system, sans-serif';
      ctx.fillText('PickGo • Tạo giải & Điều hành Pickleball chuyên nghiệp', 165, 1840);

      const url = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = url;
      a.download = `pickgo-rp8-bxh-${eventId.slice(0, 8)}.png`;
      a.click();
      setExportNotice('📸 Đã xuất ảnh BXH Cá nhân 9:16 (1080×1920) thành công!');
    } finally {
      setExportingPng(false);
    }
  };

  const activeRefereeMatch = useMemo(
    () => eventMatches.find((m) => m.id === refereeMatchId) ?? null,
    [eventMatches, refereeMatchId],
  );

  const refereeModalInput: TournamentRefereeMatchInput | null = useMemo(() => {
    if (!activeRefereeMatch) return null;
    const aL0 = getSlotText(activeRefereeMatch.team_a_slot_labels, 0, 'A');
    const aL1 = getSlotText(activeRefereeMatch.team_a_slot_labels, 1, 'H');
    const bL0 = getSlotText(activeRefereeMatch.team_b_slot_labels, 0, 'B');
    const bL1 = getSlotText(activeRefereeMatch.team_b_slot_labels, 1, 'G');

    const aPlayers: PickleballCourtPlayer[] = (activeRefereeMatch.team_a_player_ids ?? []).map(
      (pid, idx) => ({
        id: pid,
        name: `[${idx === 0 ? aL0 : aL1}] ${playerNameMap.get(pid) ?? 'VĐV A'}`,
      }),
    );
    const bPlayers: PickleballCourtPlayer[] = (activeRefereeMatch.team_b_player_ids ?? []).map(
      (pid, idx) => ({
        id: pid,
        name: `[${idx === 0 ? bL0 : bL1}] ${playerNameMap.get(pid) ?? 'VĐV B'}`,
      }),
    );

    const team1Name = aPlayers.map((p) => p.name).join(' + ') || `${aL0} + ${aL1}`;
    const team2Name = bPlayers.map((p) => p.name).join(' + ') || `${bL0} + ${bL1}`;
    const courtLabel =
      (activeRefereeMatch.court_id ? courtNameMap.get(activeRefereeMatch.court_id) : null) ||
      activeRefereeMatch.court_label ||
      `Sân ${activeRefereeMatch.match_index + 1}`;

    return {
      id: activeRefereeMatch.id,
      category_id: eventId,
      round: activeRefereeMatch.round,
      match_index: activeRefereeMatch.match_index,
      team1_id: null,
      team2_id: null,
      allow_null_teams: true,
      team1_name: team1Name,
      team2_name: team2Name,
      team1_players: aPlayers,
      team2_players: bPlayers,
      court_name: courtLabel,
      version: activeRefereeMatch.version ?? 1,
      scoring_rules:
        scoringRules && typeof scoringRules === 'object'
          ? (scoringRules as Record<string, unknown>)
          : { pointsToWin: 11, mustWinByTwo: false, gamesPerMatch: 1 },
      live_court_state:
        (activeRefereeMatch.live_court_state as Partial<PickleballLiveStateJson> | null) ?? null,
      scores:
        activeRefereeMatch.scores && activeRefereeMatch.scores.length > 0
          ? activeRefereeMatch.scores
          : [{ game_number: 1, team1_score: 0, team2_score: 0 }],
    };
  }, [activeRefereeMatch, eventId, playerNameMap, courtNameMap, scoringRules]);

  const leaderRow = standingsRows[0] ?? null;

  return (
    <div className="space-y-4" data-testid="random-partner-8-center">
      {/* 1. HEADER TỔNG QUAN NORDIC SPORTY */}
      <div className="rounded-2xl bg-gradient-to-br from-[#0F3D2E] via-[#124A38] to-[#165B43] p-4 text-white shadow-sm border border-[#C9A227]/35 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-2.5 py-1 text-[11px] font-extrabold text-[#FDE68A]">
            <Sparkles className="w-3.5 h-3.5" />
            XOAY VÒNG 8 VĐV (A–H)
          </span>
          <span className="text-[11px] font-semibold text-emerald-100 tabular-nums">
            {approvedRegs.length}/8 VĐV • {completedCount}/14 trận xong
          </span>
        </div>

        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-extrabold text-white truncate">
              {eventName}
            </h2>
            <p className="text-[11px] text-emerald-100/90 tabular-nums">
              7 vòng × 2 sân • Mỗi VĐV đánh 7 trận với 7 đồng đội khác nhau
            </p>
          </div>
          {leaderRow && leaderRow.played > 0 && (
            <div className="shrink-0 rounded-xl bg-black/25 border border-[#C9A227]/40 px-2.5 py-1.5 text-right">
              <p className="text-[10px] font-bold text-[#FDE68A]">TOP 1 HIỆN TẠI</p>
              <p className="text-xs font-extrabold text-white truncate max-w-[130px] tabular-nums">
                🥇 {leaderRow.display_name} ({leaderRow.wins}T)
              </p>
            </div>
          )}
        </div>

        {rotConfig.rng_seed && (
          <div
            data-testid="rp8-rng-seed-badge"
            className="text-[10.5px] font-mono text-emerald-200/90 truncate"
          >
            Seed bốc thăm: {rotConfig.rng_seed} (
            {rotConfig.assignment_mode === 'manual' ? 'BTC gán tay' : 'Quay Random'})
          </div>
        )}
      </div>

      {/* Feedback alerts */}
      {actionError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-bold text-[#C81E3A] flex items-start gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{actionError}</span>
        </div>
      )}
      {actionNotice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-bold text-[#0F3D2E] flex items-start gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#165B43]" />
          <span>{actionNotice}</span>
        </div>
      )}

      {/* 2. 3 SUB-TABS: VỊ TRÍ A-H | LỊCH 7 VÒNG | BXH */}
      <div className="grid grid-cols-3 gap-1.5 rounded-2xl bg-white p-1.5 border border-slate-200 shadow-xs">
        <button
          type="button"
          data-testid="rp8-tab-slots"
          onClick={() => setSubTab('slots')}
          className={`min-h-[44px] rounded-xl px-1.5 text-xs font-extrabold transition flex items-center justify-center gap-1 whitespace-nowrap ${
            subTab === 'slots'
              ? 'bg-[#0F3D2E] text-white shadow-xs'
              : 'text-slate-700 hover:bg-slate-50'
          }`}
        >
          <Users className="w-3.5 h-3.5 shrink-0" />
          <span>Vị trí A–H</span>
        </button>
        <button
          type="button"
          data-testid="rp8-tab-schedule"
          onClick={() => setSubTab('schedule')}
          className={`min-h-[44px] rounded-xl px-1.5 text-xs font-extrabold transition flex items-center justify-center gap-1 whitespace-nowrap ${
            subTab === 'schedule'
              ? 'bg-[#0F3D2E] text-white shadow-xs'
              : 'text-slate-700 hover:bg-slate-50'
          }`}
        >
          <CalendarClock className="w-3.5 h-3.5 shrink-0" />
          <span>Lịch ({eventMatches.length})</span>
        </button>
        <button
          type="button"
          data-testid="rp8-tab-standings"
          onClick={() => setSubTab('standings')}
          className={`min-h-[44px] rounded-xl px-1.5 text-xs font-extrabold transition flex items-center justify-center gap-1 whitespace-nowrap ${
            subTab === 'standings'
              ? 'bg-[#0F3D2E] text-white shadow-xs'
              : 'text-slate-700 hover:bg-slate-50'
          }`}
        >
          <Trophy className="w-3.5 h-3.5 shrink-0" />
          <span>BXH 8 VĐV</span>
        </button>
      </div>

      {/* ================================================================ */}
      {/* SUB-TAB 1: VỊ TRÍ A–H & QUAY RANDOM                              */}
      {/* ================================================================ */}
      {subTab === 'slots' && (
        <div className="space-y-4">
          {/* Danh sách 8 VĐV */}
          <div
            data-testid="rp8-roster-card"
            className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs sm:text-sm font-extrabold text-[#0F172A] tabular-nums">
                Danh sách 8 VĐV tham gia ({approvedRegs.length}/8)
              </p>
              <Badge variant={approvedRegs.length === 8 ? 'success' : 'warning'}>
                {approvedRegs.length === 8 ? 'Đủ 8 VĐV ✓' : `Thiếu ${8 - approvedRegs.length}`}
              </Badge>
            </div>

            {approvedRegs.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {approvedRegs.map((reg, idx) => (
                  <span
                    key={reg.regId}
                    data-testid={`rp8-player-pill-${idx}`}
                    className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 pl-2.5 pr-2 py-1 text-xs font-bold text-slate-800"
                  >
                    <span className="text-[#0F3D2E] tabular-nums">{idx + 1}.</span>
                    <span>{reg.name}</span>
                    {isAdmin && !hasMatchResults && (
                      <button
                        type="button"
                        disabled={removingRegId === reg.regId}
                        onClick={() => void handleRemovePlayer(reg.regId)}
                        aria-label={`Xóa ${reg.name}`}
                        className="text-slate-400 hover:text-[#C81E3A] p-0.5"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </span>
                ))}
              </div>
            )}

            {isAdmin && approvedRegs.length < 8 && (
              <div className="rounded-xl border border-dashed border-[#0F3D2E]/30 bg-[#ECFDF5]/40 p-3 space-y-2.5">
                <p className="text-[11px] font-extrabold text-[#0F3D2E] flex items-center gap-1">
                  <UserPlus className="w-3.5 h-3.5" />
                  Thêm nhanh VĐV ({approvedRegs.length}/8)
                </p>

                {clubDirectory.length > 0 && (
                  <select
                    value={selectedDirPlayerId}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSelectedDirPlayerId(val);
                      if (val) setNewPlayerName('');
                    }}
                    data-testid="rp8-directory-select"
                    className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-base text-[#0F172A]"
                  >
                    <option value="">-- Chọn từ danh bạ CLB (hoặc gõ Ghost Player dưới) --</option>
                    {clubDirectory.map((p) => (
                      <option
                        key={p.id}
                        value={p.id}
                        disabled={approvedRegs.some((r) => r.playerId === p.id)}
                      >
                        {p.name} ({p.gender === 'female' ? 'Nữ' : 'Nam'})
                      </option>
                    ))}
                  </select>
                )}

                {!selectedDirPlayerId && (
                  <div className="flex items-center gap-2">
                    <Input
                      value={newPlayerName}
                      onChange={(e) => setNewPlayerName(e.target.value)}
                      placeholder="Nhập tên VĐV / Ghost Player..."
                      data-testid="rp8-ghost-name-input"
                      className="h-11 flex-1 bg-white text-base"
                    />
                    <select
                      value={newPlayerGender}
                      onChange={(e) => setNewPlayerGender(e.target.value as 'male' | 'female')}
                      aria-label="Giới tính VĐV"
                      className="h-11 rounded-xl border border-slate-200 bg-white px-2.5 text-sm font-bold text-slate-800 shrink-0"
                    >
                      <option value="male">Nam</option>
                      <option value="female">Nữ</option>
                    </select>
                  </div>
                )}

                <Button
                  type="button"
                  disabled={addingPlayer || (!selectedDirPlayerId && !newPlayerName.trim())}
                  onClick={() => void handleAddPlayer()}
                  data-testid="rp8-add-player-btn"
                  className="w-full min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-extrabold text-xs"
                >
                  {addingPlayer ? (
                    <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                  ) : (
                    <Plus className="w-4 h-4 mr-1.5" />
                  )}
                  + Thêm VĐV vào danh sách
                </Button>
              </div>
            )}
          </div>

          {/* Lưới 8 vị trí A..H */}
          <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs sm:text-sm font-extrabold text-[#0F172A]">
                  Sơ đồ 8 Vị trí Xoay vòng (A → H)
                </h3>
                <p className="text-[11px] text-slate-500">
                  Mỗi chữ cái giữ nguyên lộ trình 7 trận &amp; 7 đồng đội khác nhau
                </p>
              </div>

              {isAdmin && !hasMatchResults && (
                <Button
                  type="button"
                  disabled={assigningSlots || approvedRegs.length !== 8}
                  onClick={() => void handleRandomDraw()}
                  data-testid="rp8-random-draw-btn"
                  className="min-h-[44px] rounded-xl bg-[#C9A227] hover:bg-[#b5911f] text-[#0F3D2E] font-extrabold text-xs shrink-0"
                >
                  {assigningSlots ? (
                    <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                  ) : (
                    <Dices className="w-4 h-4 mr-1.5" />
                  )}
                  🎲 Quay Random vị trí A–H
                </Button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2" data-testid="rp8-slots-grid">
              {RANDOM_PARTNER_8_SLOTS.map((code) => {
                const slot = rotConfig.slots[code];
                const isEditingSwap = isAdmin && !hasMatchResults && approvedRegs.length === 8;

                return (
                  <div
                    key={code}
                    data-testid={`rp8-slot-card-${code}`}
                    className={`rounded-2xl border p-2.5 space-y-2 transition ${
                      drawingAnim
                        ? 'border-[#C9A227] bg-amber-50/70 animate-pulse'
                        : slot
                          ? 'border-emerald-200 bg-[#ECFDF5]/40'
                          : 'border-dashed border-slate-200 bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-[#0F3D2E] text-[#FDE68A] font-black text-xs shrink-0">
                        {code}
                      </span>
                      <span className="text-xs sm:text-sm font-extrabold text-[#0F172A] truncate flex-1">
                        {slot?.display_name ?? 'Chưa gán'}
                      </span>
                    </div>

                    {isEditingSwap && (
                      <select
                        value={slot?.player_id ?? ''}
                        onChange={(e) => void handleManualSlotSwap(code, e.target.value)}
                        data-testid={`rp8-slot-select-${code}`}
                        aria-label={`Chọn VĐV cho vị trí ${code}`}
                        className="h-10 w-full rounded-xl border border-slate-200 bg-white px-2 text-xs font-bold text-slate-800"
                      >
                        <option value="">-- Gán VĐV --</option>
                        {approvedRegs.map((reg) => (
                          <option key={reg.playerId} value={reg.playerId}>
                            {reg.name}
                          </option>
                        ))}
                      </select>
                    )}

                    {isAdmin && eventMatches.length > 0 && slot && (
                      <button
                        type="button"
                        onClick={() => {
                          setReplacingSlot((cur) => (cur === code ? null : code));
                          setReplaceDirPlayerId('');
                          setReplaceNewName('');
                          setReplaceReason('Chấn thương giữa giải');
                        }}
                        data-testid={`rp8-replace-slot-btn-${code}`}
                        className="w-full min-h-[36px] rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-[11px] font-extrabold flex items-center justify-center gap-1"
                      >
                        <Bandage className="w-3.5 h-3.5 shrink-0" />
                        <span>Thay VĐV chấn thương</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Modal/Panel Thay VĐV chấn thương cho Slot */}
            {isAdmin && replacingSlot && (
              <div
                data-testid="rp8-replace-panel"
                className="rounded-2xl border-2 border-[#C9A227] bg-amber-50/70 p-3.5 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-extrabold text-[#0F3D2E]">
                    🩹 Thay VĐV chấn thương tại vị trí [{replacingSlot}] (
                    {rotConfig.slots[replacingSlot]?.display_name})
                  </p>
                  <button
                    type="button"
                    onClick={() => setReplacingSlot(null)}
                    className="text-slate-500 hover:text-slate-800"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <p className="text-[11px] text-slate-700">
                  Các trận đã hoàn thành giữ nguyên tên &amp; điểm VĐV cũ; các trận chưa đấu tự động
                  chuyển sang người mới.
                </p>

                {clubDirectory.length > 0 && (
                  <select
                    value={replaceDirPlayerId}
                    onChange={(e) => {
                      setReplaceDirPlayerId(e.target.value);
                      if (e.target.value) setReplaceNewName('');
                    }}
                    data-testid="rp8-replace-dir-select"
                    className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-base text-[#0F172A]"
                  >
                    <option value="">-- Chọn VĐV thay thế từ CLB (hoặc gõ tên dưới) --</option>
                    {clubDirectory.map((p) => (
                      <option
                        key={p.id}
                        value={p.id}
                        disabled={RANDOM_PARTNER_8_SLOTS.some(
                          (c) => rotConfig.slots[c]?.player_id === p.id,
                        )}
                      >
                        {p.name}
                      </option>
                    ))}
                  </select>
                )}

                {!replaceDirPlayerId && (
                  <div className="flex items-center gap-2">
                    <Input
                      value={replaceNewName}
                      onChange={(e) => setReplaceNewName(e.target.value)}
                      placeholder="Tên VĐV thay thế mới..."
                      data-testid="rp8-replace-name-input"
                      className="h-11 flex-1 bg-white text-base"
                    />
                    <select
                      value={replaceNewGender}
                      onChange={(e) => setReplaceNewGender(e.target.value as 'male' | 'female')}
                      className="h-11 rounded-xl border border-slate-200 bg-white px-2.5 text-sm font-bold"
                    >
                      <option value="male">Nam</option>
                      <option value="female">Nữ</option>
                    </select>
                  </div>
                )}

                <Input
                  value={replaceReason}
                  onChange={(e) => setReplaceReason(e.target.value)}
                  placeholder="Lý do thay (vd: Chấn thương đầu gối)..."
                  data-testid="rp8-replace-reason-input"
                  className="h-11 bg-white text-base"
                />

                <Button
                  type="button"
                  disabled={submittingReplace || (!replaceDirPlayerId && !replaceNewName.trim())}
                  onClick={() => void handleReplacePlayer()}
                  data-testid="rp8-confirm-replace-btn"
                  className="w-full min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-extrabold text-xs"
                >
                  {submittingReplace && <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />}
                  ✓ Xác nhận thay VĐV từ các vòng chưa đấu
                </Button>
              </div>
            )}

            {isAdmin && !hasMatchResults && (
              <Button
                type="button"
                disabled={generatingSchedule || !slotsComplete}
                onClick={() => void handleGenerateSchedule()}
                data-testid="rp8-generate-schedule-btn"
                className="w-full min-h-[48px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-extrabold text-sm shadow-sm"
              >
                {generatingSchedule && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                ✓ Chốt vị trí &amp; Sinh lịch 7 vòng (14 trận)
              </Button>
            )}
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* SUB-TAB 2: LỊCH 7 VÒNG × 2 SÂN                                  */}
      {/* ================================================================ */}
      {subTab === 'schedule' && (
        <div className="space-y-4">
          {eventMatches.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              Chưa sinh lịch 7 vòng.{' '}
              {isAdmin
                ? 'Hãy vào tab "Vị trí A–H", quay Random và bấm Sinh lịch 14 trận.'
                : 'BTC sẽ cập nhật lịch thi đấu sớm nhất.'}
            </div>
          ) : (
            Array.from({ length: 7 }, (_, idx) => idx + 1).map((roundNum) => {
              const rMatches = matchesByRound.get(roundNum) ?? [];
              if (rMatches.length === 0) return null;

              return (
                <div
                  key={roundNum}
                  data-testid={`rp8-round-section-${roundNum}`}
                  className="space-y-2"
                >
                  <div className="flex items-center justify-between px-1">
                    <span className="text-xs font-extrabold uppercase tracking-wider text-[#0F3D2E] tabular-nums">
                      Vòng {roundNum} / 7
                    </span>
                    <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
                      2 sân song song
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {rMatches.map((m) => {
                      const aL0 = getSlotText(m.team_a_slot_labels, 0, 'A');
                      const aL1 = getSlotText(m.team_a_slot_labels, 1, 'H');
                      const bL0 = getSlotText(m.team_b_slot_labels, 0, 'B');
                      const bL1 = getSlotText(m.team_b_slot_labels, 1, 'G');

                      const aP0 = m.team_a_player_ids?.[0]
                        ? playerNameMap.get(m.team_a_player_ids[0]) ?? 'VĐV'
                        : rotConfig.slots[aL0 as RandomPartner8SlotCode]?.display_name ?? aL0;
                      const aP1 = m.team_a_player_ids?.[1]
                        ? playerNameMap.get(m.team_a_player_ids[1]) ?? 'VĐV'
                        : rotConfig.slots[aL1 as RandomPartner8SlotCode]?.display_name ?? aL1;
                      const bP0 = m.team_b_player_ids?.[0]
                        ? playerNameMap.get(m.team_b_player_ids[0]) ?? 'VĐV'
                        : rotConfig.slots[bL0 as RandomPartner8SlotCode]?.display_name ?? bL0;
                      const bP1 = m.team_b_player_ids?.[1]
                        ? playerNameMap.get(m.team_b_player_ids[1]) ?? 'VĐV'
                        : rotConfig.slots[bL1 as RandomPartner8SlotCode]?.display_name ?? bL1;

                      const s0 = m.scores[0];
                      const courtIdx = m.match_index + 1;
                      const courtTitle =
                        (m.court_id ? courtNameMap.get(m.court_id) : null) ||
                        m.court_label ||
                        `Sân ${courtIdx}`;
                      const isDone = m.status === 'completed' || m.status === 'walkover';
                      const isLive = m.status === 'in_progress' || m.status === 'calling';
                      const aWon = isDone && s0 && s0.team1_score > s0.team2_score;
                      const bWon = isDone && s0 && s0.team2_score > s0.team1_score;
                      const testKey = `r${roundNum}-c${courtIdx}`;

                      return (
                        <div
                          key={m.id}
                          data-testid={`rp8-match-card-${testKey}`}
                          className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs space-y-2.5"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="rounded-full bg-[#ECFDF5] border border-[#0F3D2E]/20 px-2.5 py-0.5 font-extrabold text-[#0F3D2E]">
                              {courtTitle}
                            </span>
                            <Badge variant={isDone ? 'success' : isLive ? 'warning' : 'default'}>
                              {isDone
                                ? 'Đã xong'
                                : m.status === 'calling'
                                  ? 'Đang gọi sân'
                                  : m.status === 'in_progress'
                                    ? 'Đang đấu'
                                    : 'Chờ đấu'}
                            </Badge>
                          </div>

                          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
                            <div className="min-w-0 space-y-0.5">
                              <p
                                className={`text-xs font-extrabold truncate ${
                                  aWon ? 'text-[#0F3D2E]' : 'text-slate-800'
                                }`}
                              >
                                <span className="text-[#0F3D2E]">[{aL0}]</span> {aP0}
                              </p>
                              <p
                                className={`text-xs font-extrabold truncate ${
                                  aWon ? 'text-[#0F3D2E]' : 'text-slate-800'
                                }`}
                              >
                                <span className="text-[#0F3D2E]">[{aL1}]</span> {aP1}
                              </p>
                            </div>

                            <div className="px-2.5 py-1.5 rounded-xl bg-slate-100 text-base font-black text-[#0F172A] tabular-nums">
                              {s0 ? `${s0.team1_score} – ${s0.team2_score}` : '0 – 0'}
                            </div>

                            <div className="min-w-0 text-right space-y-0.5">
                              <p
                                className={`text-xs font-extrabold truncate ${
                                  bWon ? 'text-[#0F3D2E]' : 'text-slate-800'
                                }`}
                              >
                                <span className="text-[#0F3D2E]">[{bL0}]</span> {bP0}
                              </p>
                              <p
                                className={`text-xs font-extrabold truncate ${
                                  bWon ? 'text-[#0F3D2E]' : 'text-slate-800'
                                }`}
                              >
                                <span className="text-[#0F3D2E]">[{bL1}]</span> {bP1}
                              </p>
                            </div>
                          </div>

                          {isAdmin && (
                            <div className="space-y-2 pt-1 border-t border-slate-100">
                              <div className="flex flex-wrap items-center justify-end gap-1.5">
                                {m.status === 'scheduled' && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    disabled={callingMatchId === m.id}
                                    onClick={() => void handleCallMatch(m.id)}
                                    data-testid={`rp8-call-btn-${testKey}`}
                                    className="min-h-[40px] rounded-xl text-xs font-bold border-amber-200 text-amber-900 hover:bg-amber-50"
                                  >
                                    <Megaphone className="w-3.5 h-3.5 mr-1" />
                                    Gọi sân
                                  </Button>
                                )}

                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() => setRefereeMatchId(m.id)}
                                  data-testid={`rp8-referee-btn-${testKey}`}
                                  className="min-h-[40px] rounded-xl text-xs font-bold border-[#0F3D2E]/30 text-[#0F3D2E] hover:bg-[#ECFDF5]"
                                >
                                  <Play className="w-3.5 h-3.5 mr-1" />
                                  Bắt trận
                                </Button>

                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() => {
                                    if (quickScoreMatchId === m.id) {
                                      setQuickScoreMatchId(null);
                                    } else {
                                      setQuickScoreMatchId(m.id);
                                      setQuickScoreA(s0 ? String(s0.team1_score) : '');
                                      setQuickScoreB(s0 ? String(s0.team2_score) : '');
                                      setQuickReason('');
                                    }
                                  }}
                                  data-testid={`rp8-quick-score-btn-${testKey}`}
                                  className="min-h-[40px] rounded-xl text-xs font-bold border-slate-200 text-slate-700 hover:bg-slate-50"
                                >
                                  <Pencil className="w-3.5 h-3.5 mr-1" />
                                  Nhập điểm
                                </Button>
                              </div>

                              {quickScoreMatchId === m.id && (
                                <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 space-y-2">
                                  <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
                                    <Input
                                      type="number"
                                      inputMode="numeric"
                                      min={0}
                                      value={quickScoreA}
                                      onChange={(e) => setQuickScoreA(e.target.value)}
                                      placeholder={`${aL0}+${aL1}`}
                                      data-testid={`rp8-quick-a-${testKey}`}
                                      className="h-11 bg-white text-center text-base font-extrabold tabular-nums"
                                    />
                                    <span className="font-black text-slate-400">–</span>
                                    <Input
                                      type="number"
                                      inputMode="numeric"
                                      min={0}
                                      value={quickScoreB}
                                      onChange={(e) => setQuickScoreB(e.target.value)}
                                      placeholder={`${bL0}+${bL1}`}
                                      data-testid={`rp8-quick-b-${testKey}`}
                                      className="h-11 bg-white text-center text-base font-extrabold tabular-nums"
                                    />
                                  </div>

                                  {isDone && (
                                    <Input
                                      value={quickReason}
                                      onChange={(e) => setQuickReason(e.target.value)}
                                      placeholder="Lý do chỉnh lại tỷ số..."
                                      className="h-10 bg-white text-base"
                                    />
                                  )}

                                  <Button
                                    type="button"
                                    disabled={savingQuickScore}
                                    onClick={() => void handleSaveQuickScore(m)}
                                    data-testid={`rp8-quick-save-btn-${testKey}`}
                                    className="w-full min-h-[42px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-extrabold text-xs"
                                  >
                                    {savingQuickScore && (
                                      <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
                                    )}
                                    Lưu tỷ số Vòng {roundNum}
                                  </Button>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* ================================================================ */}
      {/* SUB-TAB 3: BXH CÁ NHÂN & XUẤT 9:16                               */}
      {/* ================================================================ */}
      {subTab === 'standings' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-extrabold text-[#0F172A] tabular-nums">
              BXH Cá nhân ({completedCount}/14 trận đã tính)
            </p>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void reloadData()}
                className="min-h-[40px] rounded-xl text-xs font-bold"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={exportingPng || standingsRows.length === 0}
                onClick={() => void handleExportStandings9x16()}
                data-testid="rp8-export-9x16-btn"
                className="min-h-[40px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-[#FDE68A] text-xs font-extrabold"
              >
                {exportingPng ? (
                  <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                ) : (
                  <Camera className="w-3.5 h-3.5 mr-1.5" />
                )}
                Xuất BXH Cá nhân 9:16
              </Button>
            </div>
          </div>

          {exportNotice && (
            <div
              data-testid="rp8-export-done"
              className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-[#0F3D2E]"
            >
              {exportNotice}
            </div>
          )}

          <div className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table
                className="w-full text-left border-collapse"
                data-testid="rp8-standings-table"
              >
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[10px] sm:text-[11px] font-extrabold uppercase tracking-wider text-slate-500 whitespace-nowrap">
                    <th className="py-2.5 px-1.5 sm:px-2.5 text-center w-8">#</th>
                    <th className="py-2.5 px-1.5 sm:px-2">VĐV</th>
                    <th className="py-2.5 px-1 sm:px-1.5 text-center">Tr</th>
                    <th className="py-2.5 px-1 sm:px-1.5 text-center">T–B</th>
                    <th className="py-2.5 px-1 sm:px-2 text-center">Điểm</th>
                    <th className="py-2.5 px-1.5 sm:px-2.5 text-right">HS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs tabular-nums">
                  {standingsRows.map((row) => (
                    <tr
                      key={row.player_id}
                      data-testid={`rp8-standing-row-${row.slot_code ?? row.player_id}`}
                      className={row.rank === 1 && row.played > 0 ? 'bg-amber-50/50' : 'bg-white'}
                    >
                      <td className="py-2.5 px-1.5 sm:px-2.5 text-center font-black whitespace-nowrap">
                        {row.rank === 1
                          ? '🥇'
                          : row.rank === 2
                            ? '🥈'
                            : row.rank === 3
                              ? '🥉'
                              : `#${row.rank}`}
                      </td>
                      <td className="py-2.5 px-1.5 sm:px-2 font-extrabold text-[#0F172A]">
                        <div className="flex items-center gap-1 min-w-0">
                          {row.slot_code && (
                            <span className="inline-flex items-center justify-center w-5 h-5 rounded-md bg-[#0F3D2E] text-[#FDE68A] text-[10px] font-black shrink-0">
                              {row.slot_code}
                            </span>
                          )}
                          <span className="truncate max-w-[100px] sm:max-w-none">{row.display_name}</span>
                          {row.is_replaced && (
                            <span className="rounded bg-slate-100 px-1 py-0.5 text-[9px] font-bold text-slate-500 shrink-0">
                              Rút
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-1 sm:px-1.5 text-center font-bold text-slate-600 whitespace-nowrap">
                        {row.played}
                      </td>
                      <td className="py-2.5 px-1 sm:px-1.5 text-center font-extrabold text-[#0F3D2E] whitespace-nowrap">
                        {row.wins}–{row.losses}
                      </td>
                      <td className="py-2.5 px-1 sm:px-2 text-center font-semibold text-slate-700 whitespace-nowrap">
                        {row.points_for}–{row.points_against}
                      </td>
                      <td
                        className={`py-2.5 px-1.5 sm:px-2.5 text-right font-black whitespace-nowrap ${
                          row.point_difference >= 0 ? 'text-[#0F3D2E]' : 'text-[#C81E3A]'
                        }`}
                      >
                        {row.point_difference > 0
                          ? `+${row.point_difference}`
                          : row.point_difference}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {standingsRows.some((r) => r.needsPlayoffOrDraw) && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
              ℹ️ Có VĐV bằng cả 3 chỉ số (Trận thắng, Hiệu số, Điểm ghi):{' '}
              {rotConfig.tiebreak_note}
            </div>
          )}
        </div>
      )}

      <TournamentLandscapeRefereeModal
        open={Boolean(refereeModalInput)}
        match={refereeModalInput}
        onClose={() => setRefereeMatchId(null)}
        onUpdated={async () => {
          await reloadData();
          onRefreshParent?.();
        }}
        onFinalized={async () => {
          setRefereeMatchId(null);
          await reloadData();
          onRefreshParent?.();
        }}
      />
    </div>
  );
}
