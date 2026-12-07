'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowLeftRight,
  RefreshCw,
  Settings,
  ShieldAlert,
  Loader2,
  CheckCircle2,
  Zap,
  Trophy,
} from 'lucide-react';
import { computeTeamBattleScore, formatZaloLiveCallPost, type TeamBattleLegInput } from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { getCanonicalCurrentPageUrl } from '@/lib/app-url';
import { CopyZaloPostButton } from '@/components/zalo/copy-zalo-post-button';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import type { OpCategory, OpMatch, OpTeam } from './tournament-operations';
import { PendingDraftScoresCard } from './pending-draft-scores-card';

export function QuickOperatorPanel({
  tournamentId,
  matches,
  teams,
  categories = [],
  isAdmin,
  hasTeamBattle = false,
  onOpenRulesSettings,
}: {
  tournamentId: string;
  matches: OpMatch[];
  teams: OpTeam[];
  categories?: OpCategory[];
  isAdmin: boolean;
  hasTeamBattle?: boolean;
  onOpenRulesSettings?: () => void;
}) {
  const router = useRouter();
  const supabase = createClient();
  const teamMap = new Map(teams.map((t) => [t.id, t]));
  const teamNameMap = new Map(teams.map((t) => [t.id, t.name]));
  const categoryNameMap = new Map(categories.map((c) => [c.id, c.name]));
  const pendingDraftMatches = matches.filter((m) => m.status === 'submitted');

  const [opTab, setOpTab] = useState<'live' | 'queue' | 'done'>('live');
  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(null);

  // Quick Score state
  const [s1, setS1] = useState(0);
  const [s2, setS2] = useState(0);
  const [savingScore, setSavingScore] = useState(false);

  // Hot-Swap state
  const [swapTeamId, setSwapTeamId] = useState('');
  const [outName, setOutName] = useState('');
  const [inName, setInName] = useState('');
  const [swapScope, setSwapScope] = useState<'single_match' | 'remaining_tournament'>('single_match');
  const [swapReason, setSwapReason] = useState('');
  const [swapping, setSwapping] = useState(false);

  // Director Override state
  const [overrideNote, setOverrideNote] = useState('');
  const [overriding, setOverriding] = useState(false);
  const [opMsg, setOpMsg] = useState('');

  const liveMatches = matches.filter((m) => m.status === 'in_progress');
  const queueMatches = matches.filter((m) => m.status === 'pending' || m.status === 'scheduled');
  const doneMatches = matches.filter((m) => m.status === 'completed' || m.status === 'walkover');

  const displayList = opTab === 'live' ? liveMatches : opTab === 'queue' ? queueMatches : doneMatches;
  const activeMatch = matches.find((m) => m.id === selectedMatchId) ?? displayList[0] ?? null;

  const handleOpenMatch = (m: OpMatch) => {
    setSelectedMatchId(m.id);
    const g1 = m.scores.find((s) => s.game_number === 1);
    setS1(g1?.team1_score ?? 0);
    setS2(g1?.team2_score ?? 0);
    setSwapTeamId(m.team1_id ?? '');
    setOpMsg('');
  };

  const handleSwapScores = () => {
    setS1(s2);
    setS2(s1);
  };

  const handleConfirmScore = async (complete: boolean) => {
    if (!activeMatch) return;
    setSavingScore(true);
    setOpMsg('');
    const winnerId =
      complete && s1 !== s2
        ? s1 > s2
          ? activeMatch.team1_id ?? undefined
          : activeMatch.team2_id ?? undefined
        : undefined;

    const { error } = await supabase.rpc('submit_match_score', {
      p_idempotency_key: crypto.randomUUID(),
      p_match_id: activeMatch.id,
      p_scores: [{ game_number: 1, team1_score: s1, team2_score: s2 }],
      p_winner_id: winnerId,
      p_status: complete ? 'completed' : 'in_progress',
      p_expected_version: activeMatch.version ?? 1,
      p_reason: activeMatch.status === 'completed' ? 'BTC cập nhật tỷ số tại bàn điều hành' : null,
    });

    setSavingScore(false);
    if (error) {
      if (error.message.includes('VERSION_CONFLICT')) {
        setOpMsg('Trận đấu vừa được người khác cập nhật, đang tải lại dữ liệu mới nhất...');
        router.refresh();
      } else {
        setOpMsg(`Lỗi lưu tỷ số: ${error.message}`);
      }
    } else {
      setOpMsg(complete ? 'Đã chốt tỷ số trận đấu!' : 'Đã cập nhật tỷ số đang đấu.');
      router.refresh();
    }
  };

  const handleHotSwap = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!swapTeamId || !outName.trim() || !inName.trim()) return;
    setSwapping(true);
    setOpMsg('');

    const { error } = await supabase.rpc('hot_swap_team_player', {
      p_tournament_id: tournamentId,
      p_team_id: swapTeamId,
      p_out_player_name: outName.trim(),
      p_in_player_name: inName.trim(),
      p_scope: swapScope,
      p_match_id: activeMatch?.id ?? null,
      p_reason: swapReason.trim() || null,
    });

    setSwapping(false);
    if (error) {
      setOpMsg(`Lỗi thay VĐV: ${error.message}`);
    } else {
      setOpMsg(`Đã thay ${outName.trim()} → ${inName.trim()} (${swapScope === 'single_match' ? 'Trận này' : 'Phần còn lại của giải'}).`);
      setOutName('');
      setInName('');
      setSwapReason('');
      router.refresh();
    }
  };

  const handleOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeMatch || !overrideNote.trim()) return;
    setOverriding(true);
    setOpMsg('');

    const { error } = await supabase.rpc('override_match_rules', {
      p_match_id: activeMatch.id,
      p_note: overrideNote.trim(),
    });

    setOverriding(false);
    if (error) {
      setOpMsg(`Lỗi vượt luật: ${error.message}`);
    } else {
      setOpMsg('Đã ghi nhận Vượt kiểm tra luật (Director Override) vào Audit Log.');
      setOverrideNote('');
      router.refresh();
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <CopyZaloPostButton
          label="Copy tin Gọi sân Zalo"
          generateText={() =>
            formatZaloLiveCallPost({
              tournamentName: 'Giải Pickleball',
              liveMatches: liveMatches.slice(0, 6).map((m) => ({
                courtName: `V${m.round} #${m.match_index + 1}`,
                team1: m.team1_id ? teamMap.get(m.team1_id)?.name ?? 'Đội 1' : 'TBD',
                team2: m.team2_id ? teamMap.get(m.team2_id)?.name ?? 'Đội 2' : 'TBD',
              })),
              upNextMatches: queueMatches.slice(0, 6).map((m) => ({
                courtName: `V${m.round} #${m.match_index + 1}`,
                team1: m.team1_id ? teamMap.get(m.team1_id)?.name ?? 'Đội 1' : 'TBD',
                team2: m.team2_id ? teamMap.get(m.team2_id)?.name ?? 'Đội 2' : 'TBD',
              })),
              liveUrl: getCanonicalCurrentPageUrl(),
            })
          }
        />
        {isAdmin && onOpenRulesSettings && (
          <button
            type="button"
            onClick={onOpenRulesSettings}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#0F3D2E]/25 bg-[#ECFDF5] px-3 text-xs font-bold text-[#0F3D2E] hover:bg-[#D1FAE5] transition-colors shrink-0"
          >
            <Settings className="w-3.5 h-3.5" />
            <span>Cài đặt luật</span>
          </button>
        )}
      </div>
      {/* Quick Operator Mode: 3 big thumb-friendly tabs */}
      {isAdmin && pendingDraftMatches.length > 0 && (
        <PendingDraftScoresCard
          tournamentId={tournamentId}
          draftMatches={pendingDraftMatches}
          teamMap={teamNameMap}
          categoryMap={categoryNameMap}
        />
      )}
      <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-100 p-1.5">
        <button
          type="button"
          onClick={() => setOpTab('live')}
          className={`min-h-[44px] py-2 px-2 rounded-lg text-xs sm:text-sm font-semibold transition ${
            opTab === 'live' ? 'bg-[#0F3D2E] text-white shadow' : 'text-slate-700'
          }`}
        >
          Đang đấu ({liveMatches.length})
        </button>
        <button
          type="button"
          onClick={() => setOpTab('queue')}
          className={`min-h-[44px] py-2 px-2 rounded-lg text-xs sm:text-sm font-semibold transition ${
            opTab === 'queue' ? 'bg-[#0F3D2E] text-white shadow' : 'text-slate-700'
          }`}
        >
          Chờ sân ({queueMatches.length})
        </button>
        <button
          type="button"
          onClick={() => setOpTab('done')}
          className={`min-h-[44px] py-2 px-2 rounded-lg text-xs sm:text-sm font-semibold transition ${
            opTab === 'done' ? 'bg-[#0F3D2E] text-white shadow' : 'text-slate-700'
          }`}
        >
          Đã xong ({doneMatches.length})
        </button>
      </div>

      {/* Match selector pills */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        {displayList.length === 0 ? (
          <p className="text-sm text-gray-500 py-2">Không có trận nào trong mục này.</p>
        ) : (
          displayList.map((m) => {
            const t1 = m.team1_id ? teamMap.get(m.team1_id)?.name ?? 'TBD' : 'TBD';
            const t2 = m.team2_id ? teamMap.get(m.team2_id)?.name ?? 'TBD' : 'TBD';
            const isSel = activeMatch?.id === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => handleOpenMatch(m)}
                className={`shrink-0 text-left px-3 py-2 rounded-xl border text-xs transition ${
                  isSel ? 'border-green-600 bg-green-50 ring-1 ring-green-600' : 'border-gray-200 bg-white'
                }`}
              >
                <div className="font-semibold text-gray-900">V{m.round} #{m.match_index + 1}</div>
                <div className="text-gray-600 truncate max-w-[160px]">{t1} vs {t2}</div>
              </button>
            );
          })
        )}
      </div>

      {activeMatch && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Large Score Confirmation Box + 1-Tap Swap */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center justify-between">
                <span className="flex items-center gap-2">
                  <Zap className="w-4 h-4 text-green-600" />
                  Nhập tỷ số nhanh (1 tay)
                </span>
                <Badge variant="info">V{activeMatch.round}</Badge>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
                <div className="text-center space-y-2 p-3 rounded-xl bg-gray-50 border">
                  <div className="text-xs font-semibold text-gray-700 truncate">
                    {activeMatch.team1_id ? teamMap.get(activeMatch.team1_id)?.name ?? 'Đội 1' : 'Đội 1'}
                  </div>
                  <Input
                    type="number"
                    min={0}
                    value={s1}
                    onChange={(e) => setS1(Math.max(0, Number(e.target.value)))}
                    className="h-14 text-center text-2xl font-bold"
                  />
                </div>

                <Button
                  type="button"
                  variant="outline"
                  onClick={handleSwapScores}
                  title="Đảo tỷ số 1 chạm"
                  className="h-12 w-12 rounded-full p-0 shrink-0"
                >
                  <ArrowLeftRight className="w-5 h-5 text-green-700" />
                </Button>

                <div className="text-center space-y-2 p-3 rounded-xl bg-gray-50 border">
                  <div className="text-xs font-semibold text-gray-700 truncate">
                    {activeMatch.team2_id ? teamMap.get(activeMatch.team2_id)?.name ?? 'Đội 2' : 'Đội 2'}
                  </div>
                  <Input
                    type="number"
                    min={0}
                    value={s2}
                    onChange={(e) => setS2(Math.max(0, Number(e.target.value)))}
                    className="h-14 text-center text-2xl font-bold"
                  />
                </div>
              </div>

              {isAdmin && (
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    className="h-12 font-semibold"
                    disabled={savingScore}
                    onClick={() => handleConfirmScore(false)}
                  >
                    Lưu tạm
                  </Button>
                  <Button
                    type="button"
                    className="h-12 font-semibold"
                    disabled={savingScore}
                    onClick={() => handleConfirmScore(true)}
                  >
                    {savingScore && <Loader2 className="w-4 h-4 animate-spin" />}
                    Xác nhận Kết thúc
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Hot-Swap & Director Override */}
          {isAdmin && (
            <div className="space-y-4">
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-base flex items-center gap-2">
                    <RefreshCw className="w-4 h-4 text-[#0F3D2E]" />
                    Thay VĐV nóng tại sân (Hot-Swap)
                  </CardTitle>
                  <CardDescription>
                    Hỗ trợ thay trong 1 trận (Time Out) hoặc thay phần còn lại của giải.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <form onSubmit={handleHotSwap} className="space-y-2.5">
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <Label className="text-xs">Đội thay người</Label>
                        <select
                          value={swapTeamId}
                          onChange={(e) => setSwapTeamId(e.target.value)}
                          className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-2.5 text-base"
                        >
                          {activeMatch.team1_id && (
                            <option value={activeMatch.team1_id}>
                              {teamMap.get(activeMatch.team1_id)?.name ?? 'Đội 1'}
                            </option>
                          )}
                          {activeMatch.team2_id && (
                            <option value={activeMatch.team2_id}>
                              {teamMap.get(activeMatch.team2_id)?.name ?? 'Đội 2'}
                            </option>
                          )}
                        </select>
                      </div>
                      <div>
                        <Label className="text-xs">Phạm vi</Label>
                        <select
                          value={swapScope}
                          onChange={(e) =>
                            setSwapScope(e.target.value as 'single_match' | 'remaining_tournament')
                          }
                          className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-2.5 text-base"
                        >
                          <option value="single_match">Chỉ trận này (Time Out)</option>
                          <option value="remaining_tournament">Phần còn lại của giải</option>
                        </select>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <Input
                        placeholder="Tên VĐV ra sân"
                        value={outName}
                        onChange={(e) => setOutName(e.target.value)}
                        required
                      />
                      <Input
                        placeholder="Tên VĐV vào thay"
                        value={inName}
                        onChange={(e) => setInName(e.target.value)}
                        required
                      />
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <Input
                        placeholder="Lý do (VD: Chấn thương)"
                        value={swapReason}
                        onChange={(e) => setSwapReason(e.target.value)}
                      />
                      <Button type="submit" disabled={swapping} className="shrink-0">
                        {swapping && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        Thay VĐV
                      </Button>
                    </div>
                  </form>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-base flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 text-amber-600" />
                    Vượt kiểm tra luật (Director Override)
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <form onSubmit={handleOverride} className="flex flex-col sm:flex-row gap-2">
                    <Input
                      placeholder="Bắt buộc nhập lý do vượt luật cho trận này..."
                      value={overrideNote}
                      onChange={(e) => setOverrideNote(e.target.value)}
                      required
                    />
                    <Button type="submit" variant="outline" disabled={overriding} className="shrink-0">
                      {overriding && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      Xác nhận
                    </Button>
                  </form>
                </CardContent>
              </Card>
            </div>
          )}
        </div>
      )}

      {opMsg && (
        <div className="flex items-center gap-2 text-xs p-3 rounded-xl bg-[#ECFDF5] border border-[#0F3D2E]/25 text-[#0F3D2E]">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {opMsg}
        </div>
      )}

      {/* Team Battle Rally 75đ Quick Calculator (chỉ hiện với giải Team Battle / Dual Meet) */}
      {hasTeamBattle && <TeamBattleQuickPanel />}
    </div>
  );
}

function TeamBattleQuickPanel() {
  const [legs, setLegs] = useState<TeamBattleLegInput[]>([
    { legNumber: 1, legLabel: 'Chặng 1 (15đ)', targetCumulative: 15, clubALegScore: 15, clubBLegScore: 12 },
    { legNumber: 2, legLabel: 'Chặng 2 (30đ)', targetCumulative: 30, clubALegScore: 30, clubBLegScore: 27 },
    { legNumber: 3, legLabel: 'Chặng 3 (45đ)', targetCumulative: 45, clubALegScore: 45, clubBLegScore: 41 },
    { legNumber: 4, legLabel: 'Chặng 4 (60đ)', targetCumulative: 60, clubALegScore: 60, clubBLegScore: 55 },
    { legNumber: 5, legLabel: 'Chặng 5 (75đ)', targetCumulative: 75, clubALegScore: 75, clubBLegScore: 69 },
  ]);

  const result = computeTeamBattleScore(legs, {
    targetPoints: 75,
    winnerBonus: 5,
    isCumulativeInput: true,
  });

  const updateLeg = (idx: number, side: 'A' | 'B', val: number) => {
    setLegs((prev) =>
      prev.map((l, i) =>
        i === idx
          ? {
              ...l,
              clubALegScore: side === 'A' ? Math.max(0, val) : l.clubALegScore,
              clubBLegScore: side === 'B' ? Math.max(0, val) : l.clubBLegScore,
            }
          : l,
      ),
    );
  };

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <Trophy className="w-4 h-4 text-[#C9A227]" />
            Team Battle Rally cộng dồn 75đ (+5đ thưởng)
          </span>
          <Badge variant="success">
            CLB A: {result.clubAFinalTotal}đ — CLB B: {result.clubBFinalTotal}đ
          </Badge>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
          {legs.map((leg, idx) => (
            <div key={leg.legNumber} className="p-2.5 rounded-lg border bg-gray-50 space-y-1.5 text-xs">
              <div className="font-semibold text-gray-800">{leg.legLabel}</div>
              <div className="flex items-center gap-1">
                <span className="w-6 text-gray-500">A:</span>
                <Input
                  type="number"
                  value={leg.clubALegScore}
                  onChange={(e) => updateLeg(idx, 'A', Number(e.target.value))}
                  className="min-h-[44px] h-11 text-base"
                />
              </div>
              <div className="flex items-center gap-1">
                <span className="w-6 text-gray-500">B:</span>
                <Input
                  type="number"
                  value={leg.clubBLegScore}
                  onChange={(e) => updateLeg(idx, 'B', Number(e.target.value))}
                  className="min-h-[44px] h-11 text-base"
                />
              </div>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
