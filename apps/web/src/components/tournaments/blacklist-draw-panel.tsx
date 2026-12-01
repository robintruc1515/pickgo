'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Dices,
  Loader2,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trophy,
} from 'lucide-react';
import {
  checkDrawFeasibility,
  parseDrawRules,
  runConstrainedPartnerDraw,
  type BlacklistPairEntry,
  type ConstrainedDrawOutput,
  type DeadlockFallbackPolicy,
  type DrawPairingMode,
  type DrawPlayer,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

interface PublicBlacklistPayload {
  category_id: string;
  club_id: string | null;
  draw_rules: Record<string, unknown>;
  blacklist: Array<{
    id: string;
    player_a_id: string;
    player_a_name: string;
    player_b_id: string;
    player_b_name: string;
    source_season_label: string;
    source_season_order: number;
    source_rank: number;
    status: 'active' | 'waived' | 'expired';
  }>;
  players: Array<{
    id: string;
    profile_id: string | null;
    name: string;
    gender: 'male' | 'female' | 'other' | null;
  }>;
}

function rankLabel(rank: number): string {
  if (rank === 1) return 'Vô địch';
  if (rank === 2) return 'Á quân';
  if (rank === 3) return 'Hạng Ba';
  return `Top ${rank}`;
}

export function BlacklistDrawPanel({
  tournamentId,
  tournamentStatus,
  categoryId,
  categoryType,
  rawDrawRules,
  isAdmin,
}: {
  tournamentId: string;
  tournamentStatus?: string;
  categoryId: string;
  categoryType: string;
  rawDrawRules?: unknown;
  isAdmin: boolean;
}) {
  const supabase = createClient();
  const router = useRouter();

  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [blacklist, setBlacklist] = useState<BlacklistPairEntry[]>([]);
  const [clubPlayers, setClubPlayers] = useState<DrawPlayer[]>([]);
  const [selectedPlayerIds, setSelectedPlayerIds] = useState<string[]>([]);
  const [rpcRules, setRpcRules] = useState<Record<string, unknown> | null>(null);

  const [drawMode, setDrawMode] = useState<DrawPairingMode>(
    categoryType === 'mixed_doubles' ? 'mixed_random' : 'open_random',
  );
  const [rngSeed, setRngSeed] = useState(
    () => `pickgo-${new Date().toISOString().slice(0, 10)}-${Math.floor(Math.random() * 9000 + 1000)}`,
  );
  const [previewResult, setPreviewResult] = useState<ConstrainedDrawOutput | null>(null);
  const [busy, setBusy] = useState(false);
  const [syncingTop3, setSyncingTop3] = useState(false);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const drawRules = useMemo(
    () =>
      parseDrawRules(
        (rpcRules ??
          (rawDrawRules && typeof rawDrawRules === 'object'
            ? (rawDrawRules as Record<string, unknown>)
            : null)) as Record<string, unknown> | null,
      ),
    [rpcRules, rawDrawRules],
  );

  const fetchData = useCallback(async () => {
    setLoading(true);
    const { data } = await supabase.rpc('get_event_blacklist_public', {
      p_category_id: categoryId,
    });
    if (data) {
      const payload = data as unknown as PublicBlacklistPayload;
      setRpcRules(payload.draw_rules ?? null);
      const mappedBL: BlacklistPairEntry[] = (payload.blacklist ?? []).map((b) => ({
        id: b.id,
        playerAId: b.player_a_id,
        playerAName: b.player_a_name,
        playerBId: b.player_b_id,
        playerBName: b.player_b_name,
        seasonLabel: b.source_season_label,
        seasonOrder: b.source_season_order,
        rank: b.source_rank,
        status: b.status,
      }));
      setBlacklist(mappedBL);
      const players: DrawPlayer[] = (payload.players ?? []).map((p) => ({
        id: p.id,
        name: p.name,
        gender: p.gender,
      }));
      setClubPlayers(players);
      setSelectedPlayerIds((prev) =>
        prev.length > 0 ? prev : players.map((p) => p.id),
      );
    }
    setLoading(false);
  }, [categoryId, supabase]);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  const activeCount = useMemo(
    () => blacklist.filter((b) => b.status === 'active').length,
    [blacklist],
  );

  const selectedSet = useMemo(() => new Set(selectedPlayerIds), [selectedPlayerIds]);

  const poolPlayers = useMemo(
    () => clubPlayers.filter((p) => selectedSet.has(p.id)),
    [clubPlayers, selectedSet],
  );

  const scopeConfig = useMemo(
    () => ({
      mode: drawRules.blacklist_scope,
      lastN: drawRules.blacklist_last_n_seasons ?? undefined,
    }),
    [drawRules.blacklist_scope, drawRules.blacklist_last_n_seasons],
  );

  const feasibility = useMemo(() => {
    if (!drawRules.enforce_blacklist || poolPlayers.length < 2) return null;
    return checkDrawFeasibility({
      players: poolPlayers,
      blacklist,
      mode: drawMode,
      rngSeed,
      scope: scopeConfig,
    });
  }, [drawRules.enforce_blacklist, poolPlayers, blacklist, drawMode, rngSeed, scopeConfig]);

  const groupedBySeason = useMemo(() => {
    const map = new Map<string, { label: string; order: number; items: BlacklistPairEntry[] }>();
    for (const item of blacklist) {
      const g = map.get(item.seasonLabel);
      if (g) g.items.push(item);
      else map.set(item.seasonLabel, { label: item.seasonLabel, order: item.seasonOrder, items: [item] });
    }
    return Array.from(map.values()).sort((a, b) => b.order - a.order);
  }, [blacklist]);

  const handleToggleStatus = async (entry: BlacklistPairEntry) => {
    if (!entry.id) return;
    const nextStatus = entry.status === 'active' ? 'waived' : 'active';
    const actionLabel = nextStatus === 'waived' ? 'Miễn trừ' : 'Khôi phục';
    const reason = window.prompt(
      `${actionLabel} cặp ${entry.playerAName} – ${entry.playerBName} (${entry.seasonLabel}).\nNhập lý do bắt buộc (sẽ ghi vào Audit Log):`,
    );
    if (!reason || !reason.trim()) return;

    setBusy(true);
    setNotice(null);
    const { error } = await supabase.rpc('set_blacklist_pair_status', {
      p_blacklist_id: entry.id,
      p_status: nextStatus,
      p_reason: reason.trim(),
    });
    setBusy(false);

    if (error) {
      setNotice({ type: 'err', text: `Không thể cập nhật: ${error.message}` });
      return;
    }
    setNotice({
      type: 'ok',
      text: `Đã ${actionLabel.toLowerCase()} cặp ${entry.playerAName} – ${entry.playerBName} (ghi Audit Log).`,
    });
    await fetchData();
  };

  const handleRunDraw = async (overridePolicy?: DeadlockFallbackPolicy) => {
    setNotice(null);
    try {
      const res = runConstrainedPartnerDraw({
        players: poolPlayers,
        blacklist,
        mode: drawMode,
        rngSeed,
        scope: scopeConfig,
        deadlockFallbackPolicy: overridePolicy ?? drawRules.deadlock_fallback_policy,
      });
      setPreviewResult(res);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi bốc thăm';
      setNotice({
        type: 'err',
        text: msg.includes('DRAW_DEADLOCK')
          ? 'Deadlock: không tìm thấy nghiệm hợp lệ với Blacklist hiện tại. Hãy chọn phương án giải cứu.'
          : msg,
      });
    }
  };

  const handleCommitAndBroadcast = async () => {
    if (!previewResult) return;
    setBusy(true);
    setNotice(null);

    const { data, error } = await supabase.rpc('commit_constrained_partner_draw', {
      p_category_id: categoryId,
      p_rng_seed: previewResult.rngSeed,
      p_locked_entries_snapshot: [],
      p_result_snapshot: previewResult.pairs as unknown as import('@/lib/supabase/database.types').Json,
      p_blacklist_snapshot: blacklist.filter((b) => b.status === 'active') as unknown as import('@/lib/supabase/database.types').Json,
      p_waived_pair_ids: previewResult.waivedPairIds,
      p_relaxed_season_orders: previewResult.relaxedSeasonOrders,
      p_relaxed_pairs: previewResult.relaxedPairs as unknown as import('@/lib/supabase/database.types').Json,
      p_reason:
        previewResult.relaxedSeasonOrders.length > 0
          ? `Nới tạm mùa ${previewResult.relaxedSeasonOrders.join(', ')}`
          : 'Chốt kết quả bốc thăm có Blacklist',
    });

    if (error) {
      setBusy(false);
      setNotice({ type: 'err', text: `Lỗi chốt bốc thăm: ${error.message}` });
      return;
    }

    // Broadcast Live Partner Reveal to /live/[slug]
    const channel = supabase.channel(`draw-room:${categoryId}`);
    await channel.send({
      type: 'broadcast',
      event: 'partner_draw_committed',
      payload: {
        categoryId,
        rngSeed: previewResult.rngSeed,
        pairs: previewResult.pairs,
        relaxedSeasonOrders: previewResult.relaxedSeasonOrders,
      },
    });
    await supabase.removeChannel(channel);

    setBusy(false);
    const committed = data as { version_number?: number } | null;
    setNotice({
      type: 'ok',
      text: `Đã chốt Bốc thăm v${committed?.version_number ?? 1} (seed: ${previewResult.rngSeed}) & phát sóng Live Partner Reveal!`,
    });
    router.refresh();
  };

  const handleSyncSeasonTop3 = async () => {
    setSyncingTop3(true);
    setNotice(null);
    const { data, error } = await supabase.rpc('sync_season_top_blacklist', {
      p_tournament_id: tournamentId,
      p_series_key: drawRules.blacklist_series_key,
      p_top_n: drawRules.blacklist_top_n,
    });
    setSyncingTop3(false);
    if (error) {
      setNotice({ type: 'err', text: `Không thể đồng bộ Top 3: ${error.message}` });
      return;
    }
    const res = data as { inserted?: number; skipped?: number; season_label?: string } | null;
    setNotice({
      type: 'ok',
      text: `Đã đồng bộ Top ${drawRules.blacklist_top_n} (${res?.season_label ?? ''}): thêm ${res?.inserted ?? 0} cặp mới, bỏ qua ${res?.skipped ?? 0} cặp đã có.`,
    });
    await fetchData();
  };

  if (loading) {
    return (
      <div className="p-4 rounded-xl border border-slate-200 bg-white flex items-center gap-2 text-xs text-slate-500">
        <Loader2 className="w-4 h-4 animate-spin" />
        Đang tải cấu hình Blacklist Top 3...
      </div>
    );
  }

  const showBlacklistBar =
    drawRules.rr_variant === 'choose_partner_blacklist' || drawRules.enforce_blacklist;
  const showRandomDrawRoom =
    isAdmin &&
    (drawRules.rr_variant === 'random_partner' ||
      (drawRules.enforce_blacklist && drawRules.team_formation_mode !== 'self_register'));

  return (
    <div className="space-y-3">
      {/* 1. Thanh Blacklist thu gọn mặc định (min-h-[56px]) */}
      {showBlacklistBar && (
        <div className="rounded-xl border border-amber-200 bg-white shadow-2xs overflow-hidden">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="w-full min-h-[56px] px-4 py-3 flex items-center justify-between gap-2 text-left hover:bg-amber-50/40 transition-colors"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="text-base">🚫</span>
            <div className="min-w-0">
              <p className="text-sm font-bold text-[#0F3D2E] truncate">
                Blacklist Top {drawRules.blacklist_top_n} đang áp dụng ({activeCount} cặp)
              </p>
              <p className="text-[11px] text-slate-500 truncate">
                Chuỗi: {drawRules.blacklist_series_key || 'Chưa gắn chuỗi mùa'} · Chế độ:{' '}
                {drawRules.team_formation_mode}
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#C9A227] shrink-0">
            {expanded ? 'Thu gọn' : 'Xem'}
            {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </span>
        </button>

        {expanded && (
          <div className="border-t border-amber-100 p-4 bg-[#FFFDF7] space-y-3">
            {groupedBySeason.length === 0 ? (
              <p className="text-xs text-slate-500">
                Chưa có cặp nào trong Blacklist của chuỗi mùa này.
              </p>
            ) : (
              groupedBySeason.map((group) => (
                <div key={group.label} className="space-y-1.5">
                  <p className="text-xs font-bold uppercase tracking-wider text-[#0F3D2E]">
                    {group.label}
                  </p>
                  <div className="space-y-1.5">
                    {group.items.map((item) => {
                      const bothInPool =
                        selectedSet.has(item.playerAId) && selectedSet.has(item.playerBId);
                      return (
                        <div
                          key={item.id ?? `${item.playerAId}-${item.playerBId}`}
                          className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs ${
                            item.status === 'waived'
                              ? 'bg-emerald-50/60 border-emerald-200 text-emerald-900'
                              : bothInPool
                                ? 'bg-red-50 border-red-200 text-red-900'
                                : 'bg-white border-slate-200 text-slate-700'
                          }`}
                        >
                          <div className="min-w-0">
                            <span className={item.status === 'waived' ? 'line-through font-medium' : 'font-semibold'}>
                              {item.playerAName} – {item.playerBName}
                            </span>
                            <span className="ml-1.5 text-[11px] opacity-75">
                              ({rankLabel(item.rank)})
                            </span>
                            {bothInPool && item.status === 'active' && (
                              <Badge variant="danger" className="ml-2 text-[10px] py-0">
                                Đang dự giải
                              </Badge>
                            )}
                            {item.status === 'waived' && (
                              <Badge variant="success" className="ml-2 text-[10px] py-0">
                                Đã miễn trừ
                              </Badge>
                            )}
                          </div>
                          {isAdmin && item.id && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() => handleToggleStatus(item)}
                              className="h-7 px-2.5 text-[11px] shrink-0"
                            >
                              {item.status === 'active' ? (
                                <>
                                  <ShieldCheck className="w-3 h-3 mr-1" />
                                  Miễn trừ
                                </>
                              ) : (
                                <>
                                  <RotateCcw className="w-3 h-3 mr-1" />
                                  Khôi phục
                                </>
                              )}
                            </Button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>
      )}

      {/* 2. Đèn kiểm tra tiền bốc thăm & Quay Random Partner */}
      {showRandomDrawRoom && (
        <Card className="border-slate-200">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-bold text-[#0F3D2E] flex items-center gap-2">
              <Dices className="w-4 h-4 text-[#C9A227]" />
              Phòng quay Random Partner
              {drawRules.enforce_blacklist
                ? ` (Có Blacklist Top ${drawRules.blacklist_top_n})`
                : ' (Ngẫu nhiên tự do)'}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                value={drawMode}
                onChange={(e) => setDrawMode(e.target.value as DrawPairingMode)}
                className="h-8 rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
              >
                <option value="mixed_random">Đôi Nam Nữ (Mixed Random)</option>
                <option value="open_random">Đôi Mở Rộng (Open Random)</option>
              </select>
              <input
                type="text"
                value={rngSeed}
                onChange={(e) => setRngSeed(e.target.value)}
                className="min-h-[44px] rounded-xl border border-slate-200 px-3 text-base font-mono flex-1 min-w-[160px]"
                placeholder="rng_seed"
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  setRngSeed(`pickgo-${Date.now().toString(36)}-${Math.floor(Math.random() * 999)}`)
                }
              >
                Seed mới
              </Button>
            </div>

            {/* Feasibility Banner */}
            {feasibility && (
              <div
                className={`p-3 rounded-xl border text-xs space-y-2 ${
                  feasibility.feasible
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-red-50 border-red-200 text-red-900'
                }`}
              >
                <div className="flex items-start gap-2">
                  {feasibility.feasible ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <ShieldAlert className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <p className="font-bold">
                      {feasibility.feasible
                        ? `Khả thi 100% — Có nghiệm hợp lệ cho ${poolPlayers.length} VĐV (${poolPlayers.length / 2} cặp), 0 vi phạm Blacklist.`
                        : feasibility.reason || 'Phát hiện Deadlock khi ghép cặp.'}
                    </p>
                    {!feasibility.feasible && feasibility.suggestedRelaxation && (
                      <p className="mt-1 opacity-85">
                        Gợi ý giải cứu: Nới tạm{' '}
                        <strong>{feasibility.suggestedRelaxation.relaxSeasonLabels.join(', ')}</strong>.
                      </p>
                    )}
                  </div>
                </div>

                {!feasibility.feasible && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => handleRunDraw('relax_oldest_season')}
                      className="h-7 text-xs bg-white"
                    >
                      Nới tạm từ mùa cũ nhất
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setExpanded(true)}
                      className="h-7 text-xs bg-white"
                    >
                      Mở Blacklist để miễn trừ 1 cặp
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => handleRunDraw('allow_open_pair')}
                      className="h-7 text-xs bg-white"
                    >
                      Cho phép ghép tự do phần dư
                    </Button>
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                onClick={() => handleRunDraw()}
                disabled={busy || poolPlayers.length < 2}
                className="bg-[#0F3D2E] hover:bg-[#165B43] text-white"
              >
                <Sparkles className="w-3.5 h-3.5 mr-1" />
                Chạy thử ghép cặp MRV
              </Button>
              {previewResult && (
                <Button
                  type="button"
                  size="sm"
                  onClick={handleCommitAndBroadcast}
                  disabled={busy}
                  className="bg-[#C9A227] hover:bg-[#b58f1f] text-[#0F3D2E] font-bold"
                >
                  {busy && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />}
                  Chốt & Phát sóng Live Reveal
                </Button>
              )}
            </div>

            {previewResult && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-3 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-[#0F3D2E]">
                    Kết quả ghép ({previewResult.pairs.length} cặp) · Seed:{' '}
                    <code className="bg-white px-1.5 py-0.5 rounded border">{previewResult.rngSeed}</code>
                  </span>
                  <Badge variant="success">✓ Hợp lệ Blacklist</Badge>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
                  {previewResult.pairs.map((p, i) => (
                    <div
                      key={`${p.playerAId}-${p.playerBId}`}
                      className="flex items-center justify-between bg-white px-2.5 py-1.5 rounded border border-slate-200"
                    >
                      <span className="font-medium text-slate-900">
                        {i + 1}. {p.teamName}
                      </span>
                      {p.wasRelaxed && (
                        <span className="text-[10px] text-amber-700 font-semibold">
                          Nới {p.relaxedFromSeasonLabel}
                        </span>
                      )}
                      {p.wasWaived && (
                        <span className="text-[10px] text-emerald-700 font-semibold">
                          Miễn trừ
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* 3. Chốt giải hoàn thành -> Lưu Top 3 vào Blacklist mùa sau */}
      {isAdmin && tournamentStatus === 'completed' && showBlacklistBar && (
        <div className="p-3.5 rounded-xl border border-amber-300 bg-amber-50/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="text-xs text-[#0F3D2E]">
            <p className="font-bold flex items-center gap-1.5">
              <Trophy className="w-4 h-4 text-[#C9A227]" />
              Lưu Top {drawRules.blacklist_top_n} mùa này vào Blacklist mùa sau
            </p>
            <p className="text-slate-600 mt-0.5">
              Tự động trích xuất Top {drawRules.blacklist_top_n} từ kết quả đã xác minh của giải này vào chuỗi{' '}
              <strong>{drawRules.blacklist_series_key || 'mặc định'}</strong>.
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            onClick={handleSyncSeasonTop3}
            disabled={syncingTop3}
            className="bg-[#0F3D2E] hover:bg-[#165B43] text-white shrink-0"
          >
            {syncingTop3 && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />}
            Đồng bộ Top {drawRules.blacklist_top_n}
          </Button>
        </div>
      )}

      {notice && (
        <div
          className={`p-3 rounded-lg text-xs border flex items-start gap-2 ${
            notice.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {notice.type === 'err' && <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />}
          <span>{notice.text}</span>
        </div>
      )}
    </div>
  );
}
