'use client';

import { useEffect, useMemo, useState } from 'react';
import { Check, Loader2, Play, Search, Shuffle, UserPlus, X, Zap } from 'lucide-react';
import {
  determineWaterMatchWinner,
  normalizeWaterScoringRules,
  shuffleDoublesPairIds,
  type WaterMatchFormat,
  type WaterScoringRules,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import type { ScarMatchView, ScarParticipantView } from '@/lib/scar/types';

export interface ScarMatchCreateSheetProps {
  open: boolean;
  onClose: () => void;
  sessionId: string;
  scoringRules: Partial<WaterScoringRules>;
  participants: ScarParticipantView[];
  rematchFrom?: ScarMatchView | null;
  onMatchCreated: (result: {
    matchId: string;
    status: string;
    openRefereeCourt: boolean;
  }) => void;
  onParticipantsUpdated: () => Promise<void> | void;
}

export function ScarMatchCreateSheet({
  open,
  onClose,
  sessionId,
  scoringRules,
  participants,
  rematchFrom = null,
  onMatchCreated,
  onParticipantsUpdated,
}: ScarMatchCreateSheetProps) {
  const supabase = useMemo(() => createClient(), []);
  const normalizedRules = useMemo(() => normalizeWaterScoringRules(scoringRules), [scoringRules]);

  const [format, setFormat] = useState<WaterMatchFormat>('doubles');
  const [activeSlot, setActiveSlot] = useState<'a' | 'b'>('a');
  const [teamAIds, setTeamAIds] = useState<string[]>([]);
  const [teamBIds, setTeamBIds] = useState<string[]>([]);
  const [scarValue, setScarValue] = useState<1 | 2>(1);
  const [mode, setMode] = useState<'quick' | 'referee'>('quick');
  const [scoreA, setScoreA] = useState('11');
  const [scoreB, setScoreB] = useState('7');

  const [query, setQuery] = useState('');
  const [showAddGuest, setShowAddGuest] = useState(false);
  const [guestName, setGuestName] = useState('');
  const [addingGuest, setAddingGuest] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setQuery('');
    setShowAddGuest(false);
    setGuestName('');
    setScoreA(String(normalizedRules.target_score || 11));
    setScoreB('7');

    if (rematchFrom) {
      const sideA = rematchFrom.participants.filter((p) => p.side === 'a').map((p) => p.player_id);
      const sideB = rematchFrom.participants.filter((p) => p.side === 'b').map((p) => p.player_id);
      setFormat(rematchFrom.match_format);
      setTeamAIds(sideA);
      setTeamBIds(sideB);
      setScarValue(rematchFrom.scar_value >= 2 ? 2 : 1);
      setActiveSlot('a');
      setMode('quick');
    } else {
      setFormat('doubles');
      setTeamAIds([]);
      setTeamBIds([]);
      setScarValue(1);
      setActiveSlot('a');
      setMode('quick');
    }
  }, [normalizedRules.target_score, open, rematchFrom]);

  if (!open) return null;

  const teamLimit = format === 'doubles' ? 2 : 1;
  const activePool = participants.filter((p) => p.rsvp_status !== 'declined');
  const filteredPool = activePool.filter((p) =>
    query.trim() ? p.name.toLowerCase().includes(query.trim().toLowerCase()) : true,
  );

  const participantById = new Map(activePool.map((p) => [p.player_id, p]));

  const handleChipTap = (playerId: string) => {
    setErrorMsg(null);
    if (teamAIds.includes(playerId)) {
      setTeamAIds((prev) => prev.filter((id) => id !== playerId));
      setActiveSlot('a');
      return;
    }
    if (teamBIds.includes(playerId)) {
      setTeamBIds((prev) => prev.filter((id) => id !== playerId));
      setActiveSlot('b');
      return;
    }

    if (activeSlot === 'a') {
      if (teamAIds.length < teamLimit) {
        const nextA = [...teamAIds, playerId];
        setTeamAIds(nextA);
        if (nextA.length >= teamLimit && teamBIds.length < teamLimit) {
          setActiveSlot('b');
        }
      } else if (teamBIds.length < teamLimit) {
        setTeamBIds((prev) => [...prev, playerId]);
      }
    } else {
      if (teamBIds.length < teamLimit) {
        setTeamBIds((prev) => [...prev, playerId]);
      } else if (teamAIds.length < teamLimit) {
        setTeamAIds((prev) => [...prev, playerId]);
      }
    }
  };

  const handleShuffle = () => {
    const chosen = Array.from(new Set([...teamAIds, ...teamBIds]));
    const sourcePool =
      chosen.length >= teamLimit * 2
        ? chosen
        : activePool
            .filter((p) => p.rsvp_status === 'checked_in' || p.rsvp_status === 'accepted')
            .slice(0, teamLimit * 2)
            .map((p) => p.player_id);

    if (sourcePool.length < teamLimit * 2) {
      setErrorMsg(`Cần ít nhất ${teamLimit * 2} người có mặt để chia cặp ngẫu nhiên.`);
      return;
    }

    if (format === 'doubles') {
      const shuffled = shuffleDoublesPairIds(sourcePool.slice(0, 2), sourcePool.slice(2, 4));
      setTeamAIds(shuffled.teamAIds);
      setTeamBIds(shuffled.teamBIds);
    } else {
      const pair = [...sourcePool.slice(0, 2)].sort(() => Math.random() - 0.5);
      setTeamAIds([pair[0]!]);
      setTeamBIds([pair[1]!]);
    }
  };

  const handleAddGuest = async () => {
    const clean = guestName.trim();
    if (!clean || addingGuest) return;
    setAddingGuest(true);
    setErrorMsg(null);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any).rpc('add_scar_session_participants', {
      p_session_id: sessionId,
      p_user_ids: [],
      p_player_ids: [],
      p_guest_names: [clean],
      p_source: 'guest',
    });
    setAddingGuest(false);
    if (error) {
      setErrorMsg(error.message);
      return;
    }
    setGuestName('');
    setShowAddGuest(false);
    await onParticipantsUpdated();
  };

  const canSubmitTeams = teamAIds.length === teamLimit && teamBIds.length === teamLimit;

  const handleCreate = async () => {
    if (!canSubmitTeams || submitting) return;
    setErrorMsg(null);

    if (mode === 'quick') {
      const aNum = Number(scoreA);
      const bNum = Number(scoreB);
      if (!Number.isFinite(aNum) || !Number.isFinite(bNum) || aNum < 0 || bNum < 0 || aNum === bNum) {
        setErrorMsg('Nhập tỷ số hợp lệ (không hòa nhau) để chốt trận nhanh.');
        return;
      }

      const sets = [{ set_number: 1, score_a: Math.round(aNum), score_b: Math.round(bNum) }];
      const winnerSide = determineWaterMatchWinner(sets) ?? (aNum > bNum ? 'a' : 'b');

      setSubmitting(true);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc('create_scar_match', {
        p_session_id: sessionId,
        p_match_format: format,
        p_side_a_player_ids: teamAIds,
        p_side_b_player_ids: teamBIds,
        p_scar_value: scarValue,
        p_sets: sets,
        p_winner_side: winnerSide,
        p_quick_submit: true,
      });
      setSubmitting(false);

      if (error || !data?.match_id) {
        setErrorMsg(error?.message || 'Không thể lưu trận đấu.');
        return;
      }

      if (data.status === 'pending_confirm') {
        void fetch(`/api/scar-sessions/${sessionId}/notify`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            eventKind: 'pending_confirm',
            matchId: data.match_id,
          }),
        }).catch(() => {});
      }

      onMatchCreated({
        matchId: data.match_id as string,
        status: (data.status as string) || 'completed',
        openRefereeCourt: false,
      });
      onClose();
      return;
    }

    // Referee Court Mode
    setSubmitting(true);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase as any).rpc('create_scar_match', {
      p_session_id: sessionId,
      p_match_format: format,
      p_side_a_player_ids: teamAIds,
      p_side_b_player_ids: teamBIds,
      p_scar_value: scarValue,
      p_sets: [{ set_number: 1, score_a: 0, score_b: 0 }],
      p_winner_side: null,
      p_quick_submit: false,
    });
    setSubmitting(false);

    if (error || !data?.match_id) {
      setErrorMsg(error?.message || 'Không thể mở bàn trọng tài.');
      return;
    }

    onMatchCreated({
      matchId: data.match_id as string,
      status: 'playing',
      openRefereeCourt: true,
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 backdrop-blur-xs sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Tự bắt cặp & Tạo trận Kiếm Sẹo"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92dvh] w-full max-w-lg flex-col rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl pb-[env(safe-area-inset-bottom)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3.5 border-b border-slate-100 shrink-0">
          <div>
            <h2 className="text-base font-extrabold text-[#0F172A]">
              {rematchFrom ? '🔄 Gỡ kèo / Đổi cặp nhanh' : '⚔️ Tự bắt cặp & Ghi trận'}
            </h2>
            <p className="text-[11px] text-slate-500">
              Chạm chọn Đội A → tự chuyển Đội B • Kèo tính sẹo cho đội thua
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="w-11 h-11 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-600"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
          {/* Format & Scar value row */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-xl bg-slate-100 p-1">
              {(['doubles', 'singles'] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => {
                    setFormat(fmt);
                    setTeamAIds((prev) => prev.slice(0, fmt === 'doubles' ? 2 : 1));
                    setTeamBIds((prev) => prev.slice(0, fmt === 'doubles' ? 2 : 1));
                    setActiveSlot('a');
                  }}
                  className={`min-h-[44px] px-3 rounded-lg text-xs font-bold transition ${
                    format === fmt
                      ? 'bg-[#0F3D2E] text-white shadow-xs'
                      : 'text-slate-600'
                  }`}
                >
                  {fmt === 'doubles' ? '2v2 Đôi' : '1v1 Đơn'}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleShuffle}
                className="min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1"
              >
                <Shuffle className="w-3.5 h-3.5 text-[#0F3D2E]" />
                <span>Xáo cặp</span>
              </button>
              <button
                type="button"
                onClick={() => setScarValue((v) => (v === 1 ? 2 : 1))}
                className={`min-h-[44px] px-3 rounded-xl border text-xs font-extrabold transition ${
                  scarValue === 2
                    ? 'bg-red-50 border-[#C81E3A]/40 text-[#C81E3A]'
                    : 'bg-slate-50 border-slate-200 text-slate-700'
                }`}
              >
                +{scarValue} 🩹/trận
              </button>
            </div>
          </div>

          {/* Side A vs Side B slots */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setActiveSlot('a')}
              className={`rounded-2xl border p-2.5 text-left transition ${
                activeSlot === 'a'
                  ? 'border-[#0F3D2E] bg-[#ECFDF5]/60 ring-2 ring-[#0F3D2E]/15'
                  : 'border-slate-200 bg-slate-50/70'
              }`}
            >
              <div className="flex items-center justify-between text-[11px] font-extrabold text-[#0F3D2E] mb-1.5">
                <span>ĐỘI A</span>
                <span>
                  {teamAIds.length}/{teamLimit}
                </span>
              </div>
              <div className="space-y-1 min-h-[38px]">
                {teamAIds.length === 0 ? (
                  <p className="text-[11px] text-slate-400 italic">Chạm tên bên dưới...</p>
                ) : (
                  teamAIds.map((pid) => (
                    <div
                      key={pid}
                      className="rounded-lg bg-white border border-emerald-200 px-2 py-1 text-xs font-bold text-[#0F172A] truncate"
                    >
                      {participantById.get(pid)?.name ?? 'VĐV'}
                    </div>
                  ))
                )}
              </div>
            </button>

            <button
              type="button"
              onClick={() => setActiveSlot('b')}
              className={`rounded-2xl border p-2.5 text-left transition ${
                activeSlot === 'b'
                  ? 'border-[#C81E3A] bg-red-50/50 ring-2 ring-[#C81E3A]/15'
                  : 'border-slate-200 bg-slate-50/70'
              }`}
            >
              <div className="flex items-center justify-between text-[11px] font-extrabold text-[#C81E3A] mb-1.5">
                <span>ĐỘI B</span>
                <span>
                  {teamBIds.length}/{teamLimit}
                </span>
              </div>
              <div className="space-y-1 min-h-[38px]">
                {teamBIds.length === 0 ? (
                  <p className="text-[11px] text-slate-400 italic">Chạm tên bên dưới...</p>
                ) : (
                  teamBIds.map((pid) => (
                    <div
                      key={pid}
                      className="rounded-lg bg-white border border-red-200 px-2 py-1 text-xs font-bold text-[#0F172A] truncate"
                    >
                      {participantById.get(pid)?.name ?? 'VĐV'}
                    </div>
                  ))
                )}
              </div>
            </button>
          </div>

          {/* Search + Quick Add Guest */}
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Tìm VĐV đang có mặt..."
                className="w-full h-10 pl-8 pr-3 rounded-xl border border-slate-200 text-base focus:outline-none focus:border-[#0F3D2E]"
              />
            </div>
            <button
              type="button"
              onClick={() => setShowAddGuest((v) => !v)}
              className="min-h-[40px] px-3 rounded-xl border border-slate-200 text-xs font-bold text-[#0F3D2E] hover:bg-slate-50 inline-flex items-center gap-1 shrink-0"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Khách</span>
            </button>
          </div>

          {showAddGuest && (
            <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50/70 p-2">
              <input
                type="text"
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
                placeholder="Tên khách vãng lai..."
                className="flex-1 h-10 rounded-lg border border-amber-300 bg-white px-2.5 text-base"
              />
              <button
                type="button"
                disabled={addingGuest || !guestName.trim()}
                onClick={() => void handleAddGuest()}
                className="min-h-[40px] px-3 rounded-lg bg-[#0F3D2E] text-white text-xs font-bold disabled:opacity-50"
              >
                {addingGuest ? '...' : 'Thêm'}
              </button>
            </div>
          )}

          {/* Player Chips with Live Scar Count */}
          <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto py-0.5">
            {filteredPool.map((p) => {
              const inA = teamAIds.includes(p.player_id);
              const inB = teamBIds.includes(p.player_id);
              return (
                <button
                  key={p.player_id}
                  type="button"
                  onClick={() => handleChipTap(p.player_id)}
                  className={`min-h-[38px] px-3 py-1.5 rounded-full text-xs font-bold border transition inline-flex items-center gap-1.5 ${
                    inA
                      ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                      : inB
                        ? 'bg-[#C81E3A] text-white border-[#C81E3A]'
                        : 'bg-white text-[#0F172A] border-slate-200 hover:border-slate-300'
                  }`}
                >
                  {inA && <span className="text-[10px] font-black text-[#F4D77B]">A</span>}
                  {inB && <span className="text-[10px] font-black text-amber-200">B</span>}
                  <span>{p.name}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-extrabold ${
                      inA || inB
                        ? 'bg-white/20 text-white'
                        : p.total_scars === 0
                          ? 'bg-emerald-50 text-[#0F3D2E]'
                          : 'bg-red-50 text-[#C81E3A]'
                    }`}
                  >
                    {p.total_scars === 0 ? '0🛡️' : `${p.total_scars}🩹`}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Mode Toggle: Quick Score vs Landscape Referee Court */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
            <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-200/70 p-1">
              <button
                type="button"
                onClick={() => setMode('quick')}
                className={`min-h-[38px] rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition ${
                  mode === 'quick' ? 'bg-white text-[#0F3D2E] shadow-xs' : 'text-slate-600'
                }`}
              >
                <Zap className="w-3.5 h-3.5 text-[#C9A227]" />
                <span>Nhập nhanh tỷ số</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('referee')}
                className={`min-h-[38px] rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition ${
                  mode === 'referee' ? 'bg-white text-[#0F3D2E] shadow-xs' : 'text-slate-600'
                }`}
              >
                <Play className="w-3.5 h-3.5 text-[#0F3D2E]" />
                <span>Bàn Trọng Tài</span>
              </button>
            </div>

            {mode === 'quick' ? (
              <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 pt-1">
                <div>
                  <label className="block text-[11px] font-bold text-[#0F3D2E] text-center mb-1">
                    Điểm Đội A
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    inputMode="numeric"
                    value={scoreA}
                    onChange={(e) => setScoreA(e.target.value)}
                    className="w-full h-12 rounded-xl border border-emerald-300 bg-white text-center text-xl font-extrabold text-[#0F172A]"
                  />
                </div>
                <span className="text-base font-black text-slate-400 pt-4">–</span>
                <div>
                  <label className="block text-[11px] font-bold text-[#C81E3A] text-center mb-1">
                    Điểm Đội B
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    inputMode="numeric"
                    value={scoreB}
                    onChange={(e) => setScoreB(e.target.value)}
                    className="w-full h-12 rounded-xl border border-red-300 bg-white text-center text-xl font-extrabold text-[#0F172A]"
                  />
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-600 text-center py-1">
                Mở Bàn Trọng Tài sân ngang (đếm điểm giao bóng 0-0-2 chuẩn Pickleball) và chốt tỷ số ngay sau trận.
              </p>
            )}
          </div>

          {errorMsg && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-[#C81E3A]">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Footer CTA */}
        <div className="p-4 border-t border-slate-100 shrink-0">
          <button
            type="button"
            disabled={!canSubmitTeams || submitting}
            onClick={() => void handleCreate()}
            className="w-full min-h-[50px] rounded-2xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-bold text-sm flex items-center justify-center gap-2 transition disabled:opacity-45"
          >
            {submitting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Check className="w-4 h-4 text-[#F4D77B]" />
            )}
            <span>
              {mode === 'quick'
                ? 'Chốt cặp & Lưu tỷ số ngay'
                : 'Tạo trận & Mở Bàn Trọng Tài'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
