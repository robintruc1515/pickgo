'use client';

import { useEffect, useMemo, useState } from 'react';
import { ShieldCheck, Sparkles, X } from 'lucide-react';
import {
  parseDrawRules,
  type BlacklistPairEntry,
  type ConstrainedPairResult,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { Badge } from '@/components/ui/badge';
import { safeArray, safeParseJsonValue } from '@/lib/draw/safe-draw-snapshot';

interface PublicBlacklistResponse {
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
}

interface DrawSnapshot {
  rngSeed: string;
  versionNumber?: number;
  pairs: ConstrainedPairResult[];
  relaxedSeasonOrders: number[];
}

function rankLabel(rank: number): string {
  if (rank === 1) return 'Vô địch';
  if (rank === 2) return 'Á quân';
  if (rank === 3) return 'Hạng Ba';
  return `Top ${rank}`;
}

export function LiveBlacklistReveal({ categoryId }: { categoryId?: string }) {
  const supabase = createClient();

  const [enforceBlacklist, setEnforceBlacklist] = useState(false);
  const [topN, setTopN] = useState(3);
  const [blacklist, setBlacklist] = useState<BlacklistPairEntry[]>([]);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [latestDraw, setLatestDraw] = useState<DrawSnapshot | null>(null);
  const [liveFlash, setLiveFlash] = useState(false);

  useEffect(() => {
    if (!categoryId) return;
    let active = true;

    const load = async () => {
      const [{ data: blData }, { data: drawData }] = await Promise.all([
        supabase.rpc('get_event_blacklist_public', { p_category_id: categoryId }),
        supabase
          .from('draws')
          .select('version_number, rng_seed, result_snapshot, relaxed_season_orders')
          .eq('category_id', categoryId)
          .order('version_number', { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);

      if (!active) return;
      if (blData) {
        const parsed = blData as unknown as PublicBlacklistResponse;
        const rules = parseDrawRules(parsed.draw_rules);
        setEnforceBlacklist(rules.enforce_blacklist);
        setTopN(rules.blacklist_top_n);
        setBlacklist(
          (parsed.blacklist ?? []).map((b) => ({
            id: b.id,
            playerAId: b.player_a_id,
            playerAName: b.player_a_name,
            playerBId: b.player_b_id,
            playerBName: b.player_b_name,
            seasonLabel: b.source_season_label,
            seasonOrder: b.source_season_order,
            rank: b.source_rank,
            status: b.status,
          })),
        );
      }

      if (drawData) {
        const d = drawData as unknown as {
          version_number: number;
          rng_seed: string;
          result_snapshot: unknown;
          relaxed_season_orders: number[];
        };
        const parsedSnap = safeParseJsonValue(d.result_snapshot);
        const rawPairs = Array.isArray(parsedSnap)
          ? parsedSnap
          : parsedSnap &&
              typeof parsedSnap === 'object' &&
              Array.isArray((parsedSnap as { pairs?: unknown }).pairs)
            ? (parsedSnap as { pairs: unknown[] }).pairs
            : [];
        const validPairs = rawPairs.filter(
          (item): item is ConstrainedPairResult =>
            Boolean(item && typeof item === 'object' && 'teamName' in item),
        );
        if (validPairs.length > 0) {
          setLatestDraw({
            versionNumber: d.version_number,
            rngSeed: d.rng_seed,
            pairs: validPairs,
            relaxedSeasonOrders: safeArray<number>(d.relaxed_season_orders),
          });
        }
      }
    };
    void load();

    const channel = supabase
      .channel(`draw-room:${categoryId}`)
      .on('broadcast', { event: 'partner_draw_committed' }, ({ payload }) => {
        const p = payload as {
          rngSeed?: string;
          pairs?: ConstrainedPairResult[];
          relaxedSeasonOrders?: number[];
        };
        if (Array.isArray(p?.pairs) && p.pairs.length > 0) {
          setLatestDraw({
            rngSeed: p.rngSeed ?? '',
            pairs: p.pairs,
            relaxedSeasonOrders: safeArray<number>(p.relaxedSeasonOrders),
          });
          setLiveFlash(true);
          setTimeout(() => setLiveFlash(false), 4000);
        }
      })
      .subscribe();

    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [categoryId, supabase]);

  const activeCount = useMemo(
    () => blacklist.filter((b) => b.status === 'active').length,
    [blacklist],
  );

  const groupedBySeason = useMemo(() => {
    const map = new Map<string, { label: string; order: number; items: BlacklistPairEntry[] }>();
    for (const item of blacklist) {
      const g = map.get(item.seasonLabel);
      if (g) g.items.push(item);
      else map.set(item.seasonLabel, { label: item.seasonLabel, order: item.seasonOrder, items: [item] });
    }
    return Array.from(map.values()).sort((a, b) => b.order - a.order);
  }, [blacklist]);

  if (!enforceBlacklist && !latestDraw) return null;

  return (
    <div className="space-y-3">
      {/* Pill gọn mở Bottom Sheet chỉ đọc */}
      {enforceBlacklist && (
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setSheetOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white border border-amber-300 text-xs font-bold text-[#0F3D2E] shadow-2xs hover:bg-amber-50 transition-colors"
          >
            <span>🚫</span>
            <span>
              Blacklist Top {topN} ({activeCount} cặp)
            </span>
          </button>
        </div>
      )}

      {/* Live Partner Reveal Card (khi đã có bản chốt từ commit_constrained_partner_draw) */}
      {latestDraw && (
        <div
          className={`rounded-xl border p-3.5 bg-white shadow-xs space-y-2.5 transition-all ${
            liveFlash ? 'border-[#C9A227] ring-2 ring-[#C9A227]/40' : 'border-emerald-200'
          }`}
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <p className="text-xs sm:text-sm font-extrabold text-[#0F3D2E] flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-[#C9A227]" />
              Kết quả ghép cặp chính thức
              {latestDraw.versionNumber ? ` (v${latestDraw.versionNumber})` : ''}
            </p>
            <Badge variant="success" className="inline-flex items-center gap-1 text-[11px]">
              <ShieldCheck className="w-3 h-3" />
              Hợp lệ Blacklist
            </Badge>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
            {latestDraw.pairs.map((p, i) => (
              <div
                key={`${p.playerAId ?? i}-${p.playerBId ?? i}-${i}`}
                className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-[#F8F9FA] border border-slate-200"
              >
                <span className="font-semibold text-slate-900">
                  {i + 1}. {p.teamName}
                </span>
                {p.wasRelaxed && (
                  <span className="text-[10px] font-semibold text-amber-700">
                    Nới {p.relaxedFromSeasonLabel}
                  </span>
                )}
                {p.wasWaived && (
                  <span className="text-[10px] font-semibold text-emerald-700">
                    Miễn trừ BTC
                  </span>
                )}
              </div>
            ))}
          </div>
          <p className="text-[11px] text-slate-500 font-mono">
            rng_seed: {latestDraw.rngSeed}
            {latestDraw.relaxedSeasonOrders.length > 0
              ? ` · Đã nới mùa: ${latestDraw.relaxedSeasonOrders.join(', ')}`
              : ''}
          </p>
        </div>
      )}

      {/* Read-Only Bottom Sheet */}
      {sheetOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setSheetOpen(false)}
        >
          <div
            className="w-full sm:max-w-md bg-white rounded-t-2xl sm:rounded-2xl shadow-xl max-h-[80vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 bg-[#0F3D2E] text-white flex items-center justify-between">
              <div>
                <p className="text-sm font-bold">🚫 Danh sách Blacklist Top {topN}</p>
                <p className="text-[11px] text-emerald-200">
                  Các cặp từng đạt Top {topN} không được ghép lại ở mùa tiếp theo
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSheetOpen(false)}
                className="p-1.5 rounded-lg hover:bg-white/10"
                aria-label="Đóng"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto space-y-3">
              {groupedBySeason.map((group) => (
                <div key={group.label} className="space-y-1.5">
                  <p className="text-xs font-bold uppercase tracking-wider text-[#0F3D2E]">
                    {group.label}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {group.items.map((item) => (
                      <span
                        key={item.id ?? `${item.playerAId}-${item.playerBId}`}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium border ${
                          item.status === 'waived'
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-800 line-through'
                            : 'bg-red-50 border-red-200 text-red-800'
                        }`}
                      >
                        {item.playerAName} – {item.playerBName}
                        <span className="text-[10px] opacity-75">
                          ({item.status === 'waived' ? 'Miễn trừ' : rankLabel(item.rank)})
                        </span>
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
