'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  ListChecks,
  Loader2,
  Lock,
  MapPin,
  Plus,
  Send,
  ShieldAlert,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import {
  CLUB_BATTLE_CATEGORY_META,
  CLUB_BATTLE_PART1_CATEGORY_ORDER,
  DEFAULT_CLUB_VS_CLUB_BATTLE_CONFIG,
  formatLineupToZaloText,
  parseClubVsClubBattleConfig,
  parseZaloClubBattleLineup,
  type ClubBattleDirectoryPlayer,
  type ClubBattleParsedPair,
  type ClubBattlePart1Category,
  type ClubBattleZaloParseResult,
  type ClubVsClubBattleConfig,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export interface CaptainClubBattleLineupFormProps {
  token: string;
  embedded?: boolean;
  onSubmitted?: () => void | Promise<void>;
}

interface PortalResponse {
  ok?: boolean;
  is_btc?: boolean;
  tournament?: {
    id: string;
    name: string;
    slug?: string | null;
    start_date?: string | null;
    start_time?: string | null;
    venue_name?: string | null;
    club_id?: string | null;
  };
  event?: {
    id: string;
    name: string;
    club_battle_config?: unknown;
  };
  team?: {
    id: string;
    name: string;
    seed?: number | null;
    captain_lineup_token: string;
    lineup_submitted_at?: string | null;
    lineup_locked_at?: string | null;
    lineup_raw_text?: string | null;
  };
  opponent?: {
    id: string;
    name: string;
    lineup_submitted_at?: string | null;
    lineup_locked_at?: string | null;
  } | null;
  current_lineup?: {
    roster_players?: Array<{ player_id: string; name: string; gender?: string | null }>;
    lineup_slots?: Record<string, string[]>;
    slot_assignments?: Array<{
      category_code: string;
      slot_index: number;
      player_1_id?: string | null;
      player_1_name: string;
      player_1_gender?: string | null;
      player_2_id?: string | null;
      player_2_name?: string | null;
      player_2_gender?: string | null;
    }>;
  };
  club_directory?: ClubBattleDirectoryPlayer[];
}

const CATEGORY_DISPLAY_TITLE: Record<ClubBattlePart1Category, string> = {
  MD: 'Đôi Nam',
  WD: 'Đôi Nữ',
  XD: 'Đôi Nam - Nữ',
  MS: 'Đơn Nam',
  WS: 'Đơn Nữ',
};

const ZALO_SAMPLE_PLACEHOLDER = [
  'Đôi Nam: Long - Tào, A Hiển - Huy, Trúc - Tú',
  'Đôi Nữ: Hằng - Cúc, Thắm - Quỳnh, Thắm - Vân;',
  'Đôi Nam - Nữ: Tú - Quỳnh, Hiển - Vân, Trúc - Hằng, Tào - Thắm, Long - Cúc, Huy - Hằng',
].join('\n');

function makeUid(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

function foldForMatch(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/^(?:a|anh|c|chi|e|em|chu|co|bac)\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatViDateTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
  });
}

function formatViDate(dateStr: string | null | undefined): string {
  if (!dateStr) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return dateStr;
}

function defaultGendersForCat(
  code: ClubBattlePart1Category,
): ['male' | 'female', 'male' | 'female' | null] {
  if (code === 'MD') return ['male', 'male'];
  if (code === 'WD') return ['female', 'female'];
  if (code === 'XD') return ['male', 'female'];
  if (code === 'MS') return ['male', null];
  return ['female', null];
}

function buildInitialPairs(
  portal: PortalResponse,
  cfg: ClubVsClubBattleConfig,
): ClubBattleParsedPair[] {
  const assignments = portal.current_lineup?.slot_assignments ?? [];
  if (assignments.length > 0) {
    return assignments.map((a, idx) => {
      const code = (
        CLUB_BATTLE_PART1_CATEGORY_ORDER.includes(a.category_code as ClubBattlePart1Category)
          ? a.category_code
          : 'MD'
      ) as ClubBattlePart1Category;
      const [g1, g2] = defaultGendersForCat(code);
      return {
        id: makeUid(`${code}-${idx + 1}`),
        categoryCode: code,
        slotIndex: a.slot_index || idx + 1,
        player1Id: a.player_1_id ?? null,
        player1Name: a.player_1_name ?? '',
        player1Gender:
          a.player_1_gender === 'female'
            ? 'female'
            : a.player_1_gender === 'male'
              ? 'male'
              : g1,
        player2Id: a.player_2_id ?? null,
        player2Name: a.player_2_name ?? '',
        player2Gender:
          code === 'MS' || code === 'WS'
            ? null
            : a.player_2_gender === 'female'
              ? 'female'
              : a.player_2_gender === 'male'
                ? 'male'
                : g2,
      };
    });
  }

  // Fallback: reconstruct from lineup_slots + roster_players if submitted via legacy builder
  const slots = portal.current_lineup?.lineup_slots ?? {};
  const rosterMap = new Map(
    (portal.current_lineup?.roster_players ?? []).map((r) => [r.player_id, r]),
  );
  const reconstructed: ClubBattleParsedPair[] = [];
  for (const code of CLUB_BATTLE_PART1_CATEGORY_ORDER) {
    const [g1, g2] = defaultGendersForCat(code);
    for (let i = 1; i <= 10; i++) {
      const arr = slots[`${code}${i}`];
      if (!Array.isArray(arr) || arr.length === 0) continue;
      const p1 = rosterMap.get(arr[0]!);
      const p2 = arr[1] ? rosterMap.get(arr[1]) : undefined;
      reconstructed.push({
        id: makeUid(`${code}-${i}`),
        categoryCode: code,
        slotIndex: i,
        player1Id: p1?.player_id ?? null,
        player1Name: p1?.name ?? '',
        player1Gender:
          p1?.gender === 'female' ? 'female' : p1?.gender === 'male' ? 'male' : g1,
        player2Id: p2?.player_id ?? null,
        player2Name: p2?.name ?? '',
        player2Gender:
          code === 'MS' || code === 'WS'
            ? null
            : p2?.gender === 'female'
              ? 'female'
              : p2?.gender === 'male'
                ? 'male'
                : g2,
      });
    }
  }
  if (reconstructed.length > 0) return reconstructed;

  // Otherwise seed clean blank rows based on enabled categories in club_battle_config
  const seeded: ClubBattleParsedPair[] = [];
  for (const catCfg of cfg.part1_categories) {
    if (!catCfg.enabled) continue;
    const [g1, g2] = defaultGendersForCat(catCfg.code);
    for (let i = 1; i <= catCfg.slots_per_club; i++) {
      seeded.push({
        id: makeUid(`${catCfg.code}-${i}`),
        categoryCode: catCfg.code,
        slotIndex: i,
        player1Id: null,
        player1Name: '',
        player1Gender: g1,
        player2Id: null,
        player2Name: catCfg.code === 'MS' || catCfg.code === 'WS' ? null : '',
        player2Gender: g2,
      });
    }
  }
  return seeded;
}

export function CaptainClubBattleLineupForm({
  token,
  embedded = false,
  onSubmitted,
}: CaptainClubBattleLineupFormProps) {
  const supabase = useMemo(() => createClient(), []);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [portal, setPortal] = useState<PortalResponse | null>(null);

  const [activeTab, setActiveTab] = useState<'pairs' | 'zalo'>('pairs');
  const [teamName, setTeamName] = useState('');
  const [pairs, setPairs] = useState<ClubBattleParsedPair[]>([]);
  const [zaloText, setZaloText] = useState('');
  const [zaloPreview, setZaloPreview] = useState<ClubBattleZaloParseResult | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [submitSuccess, setSubmitSuccess] = useState('');
  const [copiedZalo, setCopiedZalo] = useState(false);

  const loadPortal = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc('get_captain_lineup_portal', {
        p_token: token,
      });
      if (error) {
        const msg = error.message ?? '';
        setLoadError(
          msg.includes('CAPTAIN_LINEUP_TOKEN_INVALID')
            ? 'Link nộp đội hình không hợp lệ hoặc đã được BTC đổi sang link mới.'
            : msg || 'Không thể tải biểu mẫu đội hình Đội trưởng.',
        );
        return;
      }
      const res = data as PortalResponse;
      setPortal(res);
      setTeamName(res.team?.name ?? '');
      const cfg =
        parseClubVsClubBattleConfig(res.event?.club_battle_config) ??
        DEFAULT_CLUB_VS_CLUB_BATTLE_CONFIG;
      const initialPairs = buildInitialPairs(res, cfg);
      setPairs(initialPairs);
      const raw = res.team?.lineup_raw_text ?? '';
      if (raw) {
        setZaloText(raw);
      } else if (res.current_lineup?.slot_assignments?.length) {
        setZaloText(formatLineupToZaloText(initialPairs));
      }
    } finally {
      setLoading(false);
    }
  }, [supabase, token]);

  useEffect(() => {
    void loadPortal();
  }, [loadPortal]);

  const cbCfg = useMemo(
    () =>
      parseClubVsClubBattleConfig(portal?.event?.club_battle_config) ??
      DEFAULT_CLUB_VS_CLUB_BATTLE_CONFIG,
    [portal?.event?.club_battle_config],
  );

  const clubDirectory = useMemo(
    () => portal?.club_directory ?? [],
    [portal?.club_directory],
  );

  const isLockedForViewer = Boolean(portal?.team?.lineup_locked_at) && !portal?.is_btc;
  const allowAdjustCount = cbCfg.allow_captain_adjust_slot_count !== false || Boolean(portal?.is_btc);

  // Build real-time player stats & summary across entered pairs
  const liveSummary = useMemo(() => {
    const dirExact = new Map<string, ClubBattleDirectoryPlayer>();
    const dirCore = new Map<string, ClubBattleDirectoryPlayer[]>();
    for (const dp of clubDirectory) {
      dirExact.set(dp.name.trim().toLowerCase(), dp);
      const k = foldForMatch(dp.name);
      const list = dirCore.get(k) ?? [];
      list.push(dp);
      dirCore.set(k, list);
    }

    const nodes = new Map<
      string,
      {
        key: string;
        name: string;
        gender: 'male' | 'female' | null;
        slots: number;
        cats: Set<ClubBattlePart1Category>;
      }
    >();

    const completedPairs: ClubBattleParsedPair[] = [];
    const samePlayerErrors: string[] = [];

    for (const pair of pairs) {
      const p1Clean = pair.player1Name.trim();
      const isSingles = pair.categoryCode === 'MS' || pair.categoryCode === 'WS';
      const p2Clean = (pair.player2Name ?? '').trim();

      if (!p1Clean && !p2Clean) continue;
      if (!p1Clean || (!isSingles && !p2Clean)) continue;

      completedPairs.push(pair);

      const resolveNode = (
        pid: string | null | undefined,
        name: string,
        gender: 'male' | 'female' | null | undefined,
      ) => {
        const key = pid ? `id:${pid}` : `core:${foldForMatch(name)}`;
        let node = nodes.get(key);
        if (!node) {
          node = {
            key,
            name,
            gender: gender === 'female' ? 'female' : gender === 'male' ? 'male' : null,
            slots: 0,
            cats: new Set(),
          };
          nodes.set(key, node);
        }
        node.slots += 1;
        node.cats.add(pair.categoryCode);
        if (!node.gender && (gender === 'male' || gender === 'female')) {
          node.gender = gender;
        }
        return key;
      };

      const k1 = resolveNode(pair.player1Id, p1Clean, pair.player1Gender);
      if (!isSingles) {
        const k2 = resolveNode(pair.player2Id, p2Clean, pair.player2Gender);
        if (k1 === k2) {
          samePlayerErrors.push(
            `Cặp "${p1Clean} - ${p2Clean}" (${CATEGORY_DISPLAY_TITLE[pair.categoryCode]}) đang chọn trùng cùng 1 VĐV.`,
          );
        }
      }
    }

    const uniquePlayers = Array.from(nodes.values());
    const maleCount = uniquePlayers.filter((u) => u.gender === 'male').length;
    const femaleCount = uniquePlayers.filter((u) => u.gender === 'female').length;
    const highLoadPlayers = uniquePlayers.filter(
      (u) =>
        cbCfg.max_categories_per_player !== null &&
        u.cats.size > cbCfg.max_categories_per_player,
    );

    return {
      completedPairs,
      uniquePlayers,
      maleCount,
      femaleCount,
      samePlayerErrors,
      highLoadPlayers,
    };
  }, [pairs, clubDirectory, cbCfg.max_categories_per_player]);

  // Suggestions for <datalist> per gender
  const knownPlayerOptions = useMemo(() => {
    const map = new Map<string, { id?: string | null; name: string; gender: 'male' | 'female' | null }>();
    for (const dp of clubDirectory) {
      map.set(foldForMatch(dp.name), {
        id: dp.id,
        name: dp.name,
        gender: dp.gender === 'female' ? 'female' : dp.gender === 'male' ? 'male' : null,
      });
    }
    for (const up of liveSummary.uniquePlayers) {
      const k = foldForMatch(up.name);
      if (!map.has(k)) {
        map.set(k, { id: null, name: up.name, gender: up.gender });
      }
    }
    return Array.from(map.values());
  }, [clubDirectory, liveSummary.uniquePlayers]);

  const matchKnownPlayer = (
    rawName: string,
    fallbackGender: 'male' | 'female' | null,
  ): { id: string | null; gender: 'male' | 'female' | null } => {
    const k = foldForMatch(rawName);
    if (!k) return { id: null, gender: fallbackGender };
    const matched = knownPlayerOptions.find((o) => foldForMatch(o.name) === k);
    if (matched) {
      return { id: matched.id ?? null, gender: matched.gender ?? fallbackGender };
    }
    return { id: null, gender: fallbackGender };
  };

  const handleParseZaloText = () => {
    setSubmitError('');
    setSubmitSuccess('');
    const res = parseZaloClubBattleLineup(zaloText, clubDirectory);
    setZaloPreview(res);
    if (res.pairs.length > 0) {
      setPairs(
        res.pairs.map((p) => ({
          ...p,
          id: makeUid(p.id),
        })),
      );
    }
  };

  const handleUpdatePairPlayer = (
    pairId: string,
    pos: 1 | 2,
    nextName: string,
  ) => {
    setSubmitError('');
    setSubmitSuccess('');
    setPairs((prev) =>
      prev.map((p) => {
        if (p.id !== pairId) return p;
        const [defG1, defG2] = defaultGendersForCat(p.categoryCode);
        const lockedCatGender =
          p.categoryCode === 'MD' || p.categoryCode === 'MS'
            ? 'male'
            : p.categoryCode === 'WD' || p.categoryCode === 'WS'
              ? 'female'
              : null;

        if (pos === 1) {
          const match = matchKnownPlayer(nextName, lockedCatGender ?? p.player1Gender ?? defG1);
          return {
            ...p,
            player1Name: nextName,
            player1Id: match.id,
            player1Gender: lockedCatGender ?? match.gender,
          };
        }
        const match = matchKnownPlayer(nextName, lockedCatGender ?? p.player2Gender ?? defG2);
        return {
          ...p,
          player2Name: nextName,
          player2Id: match.id,
          player2Gender: lockedCatGender ?? match.gender,
        };
      }),
    );
  };

  const handleToggleGender = (pairId: string, pos: 1 | 2) => {
    setPairs((prev) =>
      prev.map((p) => {
        if (p.id !== pairId || p.categoryCode !== 'XD') return p;
        if (pos === 1) {
          return { ...p, player1Gender: p.player1Gender === 'female' ? 'male' : 'female' };
        }
        return { ...p, player2Gender: p.player2Gender === 'male' ? 'female' : 'male' };
      }),
    );
  };

  const handleAddPair = (code: ClubBattlePart1Category) => {
    const [g1, g2] = defaultGendersForCat(code);
    const existingCount = pairs.filter((p) => p.categoryCode === code).length;
    setPairs((prev) => [
      ...prev,
      {
        id: makeUid(`${code}-${existingCount + 1}`),
        categoryCode: code,
        slotIndex: existingCount + 1,
        player1Id: null,
        player1Name: '',
        player1Gender: g1,
        player2Id: null,
        player2Name: code === 'MS' || code === 'WS' ? null : '',
        player2Gender: g2,
      },
    ]);
  };

  const handleRemovePair = (pairId: string) => {
    setPairs((prev) => prev.filter((p) => p.id !== pairId));
  };

  const handleCopyZaloText = async () => {
    const txt = formatLineupToZaloText(liveSummary.completedPairs);
    if (!txt) {
      setSubmitError('Chưa có cặp hợp lệ nào để copy text Zalo.');
      return;
    }
    try {
      await navigator.clipboard.writeText(txt);
      setCopiedZalo(true);
      window.setTimeout(() => setCopiedZalo(false), 2000);
    } catch {
      setSubmitError('Trình duyệt chặn clipboard — vui lòng copy từ tab Dán nhanh.');
    }
  };

  const handleSubmitLineup = async () => {
    setSubmitError('');
    setSubmitSuccess('');

    if (liveSummary.completedPairs.length === 0) {
      setSubmitError('Vui lòng nhập ít nhất 1 cặp hoặc dán danh sách từ Zalo và bấm Tự động tách cặp.');
      return;
    }
    if (liveSummary.samePlayerErrors.length > 0) {
      setSubmitError(liveSummary.samePlayerErrors[0]!);
      return;
    }
    if (zaloPreview && zaloPreview.errors.length > 0) {
      setSubmitError(zaloPreview.errors[0]!);
      return;
    }
    if (
      cbCfg.player_limit_mode === 'hard_block' &&
      liveSummary.highLoadPlayers.length > 0
    ) {
      setSubmitError(
        `Luật giải đang khóa tối đa ${cbCfg.max_categories_per_player} nội dung/VĐV (${liveSummary.highLoadPlayers
          .map((p) => p.name)
          .join(', ')} đang vượt quá).`,
      );
      return;
    }

    setSubmitting(true);
    try {
      const catIndices = new Map<ClubBattlePart1Category, number>();
      const payloadPairs = liveSummary.completedPairs.map((p) => {
        const nextIdx = (catIndices.get(p.categoryCode) ?? 0) + 1;
        catIndices.set(p.categoryCode, nextIdx);
        const isSingles = p.categoryCode === 'MS' || p.categoryCode === 'WS';
        return {
          category_code: p.categoryCode,
          slot_index: nextIdx,
          player_1_id: p.player1Id ?? null,
          player_1_name: p.player1Name.trim(),
          player_1_gender: p.player1Gender ?? 'male',
          player_2_id: isSingles ? null : (p.player2Id ?? null),
          player_2_name: isSingles ? null : (p.player2Name ?? '').trim(),
          player_2_gender: isSingles ? null : (p.player2Gender ?? 'female'),
        };
      });

      const formattedRaw =
        zaloText.trim() || formatLineupToZaloText(liveSummary.completedPairs);

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc(
        'submit_captain_club_battle_lineup',
        {
          p_token: token,
          p_pairs: payloadPairs,
          p_raw_text: formattedRaw,
          p_team_name: teamName.trim() || null,
        },
      );

      if (error) {
        const msg = error.message ?? 'Không thể gửi đội hình.';
        if (msg.includes('LINEUP_LOCKED_BY_BTC')) {
          setSubmitError('BTC đã khóa đội hình để sinh lịch thi đấu — không thể tự chỉnh sửa thêm.');
        } else if (msg.includes('SAME_PLAYER_IN_PAIR')) {
          setSubmitError('Một cặp đang bị chọn trùng cùng 1 VĐV.');
        } else if (msg.includes('MAX_CATEGORIES_EXCEEDED')) {
          setSubmitError('Có VĐV vượt quá số nội dung tối đa BTC cho phép.');
        } else {
          setSubmitError(msg);
        }
        return;
      }

      const res = data as { pair_count?: number; roster_count?: number };
      setSubmitSuccess(
        `✅ Đã gửi thành công ${res.pair_count ?? payloadPairs.length} cặp (${res.roster_count ?? liveSummary.uniquePlayers.length} VĐV) cho BTC!`,
      );
      await loadPortal();
      await onSubmitted?.();
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-12 text-slate-600 gap-2">
        <Loader2 className="w-6 h-6 animate-spin text-[#0F3D2E]" />
        <p className="text-xs font-bold">Đang tải biểu mẫu Đội trưởng...</p>
      </div>
    );
  }

  if (loadError || !portal?.team) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-center space-y-2">
        <ShieldAlert className="w-7 h-7 text-[#C81E3A] mx-auto" />
        <p className="text-sm font-extrabold text-[#C81E3A]">
          {loadError || 'Không tìm thấy đội hình theo mã liên kết này.'}
        </p>
      </div>
    );
  }

  const visibleCategories = CLUB_BATTLE_PART1_CATEGORY_ORDER.filter((code) => {
    const inPairs = pairs.some((p) => p.categoryCode === code);
    const inConfig = cbCfg.part1_categories.some((c) => c.code === code && c.enabled);
    return inPairs || inConfig;
  });
  const hiddenCategories = CLUB_BATTLE_PART1_CATEGORY_ORDER.filter(
    (code) => !visibleCategories.includes(code),
  );

  return (
    <div
      data-testid="captain-lineup-form"
      className={embedded ? 'space-y-4' : 'space-y-4 pb-28'}
    >
      {/* Datalist gợi ý theo giới tính */}
      <datalist id={`cb-dir-male-${token}`}>
        {knownPlayerOptions
          .filter((o) => o.gender !== 'female')
          .map((o) => (
            <option key={o.name} value={o.name} />
          ))}
      </datalist>
      <datalist id={`cb-dir-female-${token}`}>
        {knownPlayerOptions
          .filter((o) => o.gender !== 'male')
          .map((o) => (
            <option key={o.name} value={o.name} />
          ))}
      </datalist>
      <datalist id={`cb-dir-all-${token}`}>
        {knownPlayerOptions.map((o) => (
          <option key={o.name} value={o.name} />
        ))}
      </datalist>

      {/* 1. HEADER THÔNG TIN GIẢI & TRẠNG THÁI ĐỘI */}
      <div className="rounded-2xl bg-gradient-to-br from-[#0F3D2E] via-[#124A38] to-[#165B43] p-4 text-white shadow-sm border border-[#C9A227]/35 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-extrabold text-[#FDE68A]">
            ⚔️ CỔNG ĐỘI TRƯỞNG CLB #{portal.team.seed ?? 1}
          </span>
          {isLockedForViewer ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/90 px-2.5 py-1 text-[11px] font-extrabold text-white">
              <Lock className="w-3 h-3" /> BTC đã khóa
            </span>
          ) : portal.team.lineup_submitted_at ? (
            <span
              data-testid="captain-status-submitted"
              className="inline-flex items-center gap-1 rounded-full bg-emerald-400/20 border border-emerald-300/40 px-2.5 py-1 text-[11px] font-extrabold text-emerald-100"
            >
              ✅ Đã gửi lúc {formatViDateTime(portal.team.lineup_submitted_at)}
            </span>
          ) : (
            <span
              data-testid="captain-status-pending"
              className="inline-flex items-center gap-1 rounded-full bg-[#C9A227]/25 border border-[#C9A227]/50 px-2.5 py-1 text-[11px] font-extrabold text-[#FDE68A]"
            >
              ⏳ Chưa nộp đội hình
            </span>
          )}
        </div>

        <div>
          <h1 className="text-base sm:text-lg font-extrabold leading-snug">
            {portal.tournament?.name || 'Giải Giao Lưu 2 CLB'}
          </h1>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-xs text-emerald-100">
            {portal.tournament?.start_date && (
              <span className="inline-flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-[#C9A227]" />
                {formatViDate(portal.tournament.start_date)}
                {portal.tournament.start_time ? ` • ${portal.tournament.start_time}` : ''}
              </span>
            )}
            {portal.tournament?.venue_name && (
              <span className="inline-flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5 text-[#C9A227]" />
                {portal.tournament.venue_name}
              </span>
            )}
          </div>
        </div>

        {/* Tên CLB + Trạng thái đối thủ */}
        <div className="rounded-xl bg-white/10 border border-white/15 p-3 space-y-2">
          <div className="space-y-1">
            <Label htmlFor={`cap-team-name-${token}`} className="text-[11px] font-bold text-[#FDE68A]">
              Tên CLB của bạn
            </Label>
            <Input
              id={`cap-team-name-${token}`}
              value={teamName}
              disabled={isLockedForViewer}
              onChange={(e) => setTeamName(e.target.value)}
              placeholder="VD: CLB Pickleball Hải Châu"
              className="min-h-[44px] bg-white text-[#0F172A] font-extrabold text-base border-0"
            />
          </div>

          {portal.opponent && (
            <div className="flex items-center justify-between text-[11px] text-emerald-100/90 pt-0.5">
              <span>Đối thủ: <strong className="text-white">{portal.opponent.name}</strong></span>
              <span>
                {portal.opponent.lineup_submitted_at
                  ? '✅ Đối thủ đã nộp'
                  : '⏳ Đối thủ chưa nộp'}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* 2. HAI TAB NHẬP LIỆU: NHẬP TỪNG CẶP | DÁN NHANH TỪ ZALO */}
      <div className="grid grid-cols-2 gap-2 rounded-2xl bg-white p-1.5 border border-slate-200 shadow-xs">
        <button
          type="button"
          data-testid="captain-tab-pairs"
          onClick={() => setActiveTab('pairs')}
          className={`min-h-[44px] rounded-xl px-3 text-xs sm:text-sm font-extrabold transition flex items-center justify-center gap-1.5 ${
            activeTab === 'pairs'
              ? 'bg-[#0F3D2E] text-white shadow-xs'
              : 'text-slate-700 hover:bg-slate-50'
          }`}
        >
          <ListChecks className="w-4 h-4" />
          ✍️ Nhập từng cặp
        </button>
        <button
          type="button"
          data-testid="captain-tab-zalo"
          onClick={() => setActiveTab('zalo')}
          className={`min-h-[44px] rounded-xl px-3 text-xs sm:text-sm font-extrabold transition flex items-center justify-center gap-1.5 ${
            activeTab === 'zalo'
              ? 'bg-[#0F3D2E] text-white shadow-xs'
              : 'text-slate-700 hover:bg-slate-50'
          }`}
        >
          <Sparkles className="w-4 h-4 text-[#C9A227]" />
          📋 Dán nhanh từ Zalo
        </button>
      </div>

      {/* TAB 1: NHẬP TỪNG CẶP */}
      {activeTab === 'pairs' && (
        <div className="space-y-3" data-testid="captain-pairs-panel">
          {visibleCategories.map((code) => {
            const catPairs = pairs.filter((p) => p.categoryCode === code);
            const meta = CLUB_BATTLE_CATEGORY_META[code];
            const isSingles = meta.teamSize === 1;
            const list1 =
              code === 'MD' || code === 'MS'
                ? `cb-dir-male-${token}`
                : code === 'WD' || code === 'WS'
                  ? `cb-dir-female-${token}`
                  : `cb-dir-all-${token}`;
            const list2 =
              code === 'MD'
                ? `cb-dir-male-${token}`
                : code === 'WD'
                  ? `cb-dir-female-${token}`
                  : `cb-dir-all-${token}`;

            return (
              <div
                key={code}
                data-testid={`captain-cat-block-${code}`}
                className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-extrabold text-[#0F3D2E]">
                      {CATEGORY_DISPLAY_TITLE[code]}
                    </h3>
                    <span className="rounded-full bg-[#ECFDF5] border border-[#0F3D2E]/20 px-2 py-0.5 text-[11px] font-extrabold text-[#0F3D2E] tabular-nums">
                      {catPairs.length} {isSingles ? 'VĐV' : 'cặp'}
                    </span>
                  </div>
                </div>

                <div className="space-y-2">
                  {catPairs.map((pair, idx) => (
                    <div
                      key={pair.id}
                      className="rounded-xl border border-slate-200/90 bg-slate-50/70 p-2.5 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-extrabold text-slate-600 tabular-nums">
                          {CATEGORY_DISPLAY_TITLE[code]} #{idx + 1}
                        </span>
                        {!isLockedForViewer && (allowAdjustCount || catPairs.length > 1) && (
                          <button
                            type="button"
                            onClick={() => handleRemovePair(pair.id)}
                            aria-label={`Xóa ${CATEGORY_DISPLAY_TITLE[code]} ${idx + 1}`}
                            className="inline-flex items-center justify-center w-7 h-7 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        )}
                      </div>

                      <div
                        className={`grid gap-2 items-center ${
                          isSingles ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-[1fr_auto_1fr]'
                        }`}
                      >
                        {/* Player 1 */}
                        <div className="flex items-center gap-1.5 min-w-0">
                          <Input
                            list={list1}
                            value={pair.player1Name}
                            disabled={isLockedForViewer}
                            onChange={(e) => handleUpdatePairPlayer(pair.id, 1, e.target.value)}
                            placeholder={`Tên VĐV 1 (${code === 'WD' || code === 'WS' ? 'Nữ' : code === 'XD' ? 'Nam/Nữ' : 'Nam'})`}
                            className="min-h-[44px] bg-white text-base flex-1"
                          />
                          <button
                            type="button"
                            disabled={isLockedForViewer || code !== 'XD'}
                            onClick={() => handleToggleGender(pair.id, 1)}
                            title={code === 'XD' ? 'Chạm để đổi Nam / Nữ' : undefined}
                            className={`min-h-[40px] px-2 rounded-xl border text-[11px] font-extrabold shrink-0 ${
                              pair.player1Gender === 'female'
                                ? 'border-rose-200 bg-rose-50 text-[#C81E3A]'
                                : 'border-emerald-200 bg-[#ECFDF5] text-[#0F3D2E]'
                            }`}
                          >
                            {pair.player1Gender === 'female' ? '♀ Nữ' : '♂ Nam'}
                          </button>
                        </div>

                        {!isSingles && (
                          <span className="hidden sm:inline text-xs font-black text-slate-400 text-center">
                            —
                          </span>
                        )}

                        {/* Player 2 */}
                        {!isSingles && (
                          <div className="flex items-center gap-1.5 min-w-0">
                            <Input
                              list={list2}
                              value={pair.player2Name ?? ''}
                              disabled={isLockedForViewer}
                              onChange={(e) => handleUpdatePairPlayer(pair.id, 2, e.target.value)}
                              placeholder={`Tên VĐV 2 (${code === 'MD' ? 'Nam' : 'Nữ'})`}
                              className="min-h-[44px] bg-white text-base flex-1"
                            />
                            <button
                              type="button"
                              disabled={isLockedForViewer || code !== 'XD'}
                              onClick={() => handleToggleGender(pair.id, 2)}
                              title={code === 'XD' ? 'Chạm để đổi Nam / Nữ' : undefined}
                              className={`min-h-[40px] px-2 rounded-xl border text-[11px] font-extrabold shrink-0 ${
                                pair.player2Gender === 'male'
                                  ? 'border-emerald-200 bg-[#ECFDF5] text-[#0F3D2E]'
                                  : 'border-rose-200 bg-rose-50 text-[#C81E3A]'
                              }`}
                            >
                              {pair.player2Gender === 'male' ? '♂ Nam' : '♀ Nữ'}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {!isLockedForViewer && allowAdjustCount && (
                  <button
                    type="button"
                    data-testid={`captain-add-pair-${code}`}
                    onClick={() => handleAddPair(code)}
                    className="w-full min-h-[44px] rounded-xl border border-dashed border-[#0F3D2E]/35 bg-[#ECFDF5]/40 hover:bg-[#ECFDF5] text-xs font-extrabold text-[#0F3D2E] flex items-center justify-center gap-1 transition"
                  >
                    <Plus className="w-4 h-4" />
                    Thêm cặp {CATEGORY_DISPLAY_TITLE[code]}
                  </button>
                )}
              </div>
            );
          })}

          {!isLockedForViewer && allowAdjustCount && hiddenCategories.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="text-[11px] font-bold text-slate-500">Bật thêm nội dung:</span>
              {hiddenCategories.map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => handleAddPair(code)}
                  className="min-h-[36px] rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-extrabold text-[#0F3D2E] hover:bg-[#ECFDF5]"
                >
                  + {CATEGORY_DISPLAY_TITLE[code]}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: DÁN NHANH TỪ ZALO */}
      {activeTab === 'zalo' && (
        <div className="space-y-3" data-testid="captain-zalo-panel">
          <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs space-y-3">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor={`zalo-textarea-${token}`} className="text-xs font-extrabold text-[#0F3D2E]">
                Dán tin nhắn danh sách cặp từ nhóm Zalo:
              </Label>
              {!isLockedForViewer && !zaloText.trim() && (
                <button
                  type="button"
                  onClick={() => setZaloText(ZALO_SAMPLE_PLACEHOLDER)}
                  className="text-[11px] font-bold text-[#0F3D2E] underline"
                >
                  Điền mẫu thử
                </button>
              )}
            </div>

            <textarea
              id={`zalo-textarea-${token}`}
              data-testid="captain-zalo-textarea"
              value={zaloText}
              disabled={isLockedForViewer}
              onChange={(e) => setZaloText(e.target.value)}
              placeholder={ZALO_SAMPLE_PLACEHOLDER}
              rows={6}
              className="w-full rounded-2xl border border-slate-200 bg-slate-50/70 p-3 text-base text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/30"
            />

            {!isLockedForViewer && (
              <Button
                type="button"
                data-testid="captain-zalo-parse-btn"
                onClick={handleParseZaloText}
                className="w-full min-h-[48px] rounded-xl bg-[#C9A227] hover:bg-[#b5911f] text-[#0F3D2E] font-extrabold text-sm"
              >
                <Sparkles className="w-4 h-4 mr-1.5" />
                ⚡ Tự động tách cặp
              </Button>
            )}
          </div>

          {zaloPreview && (
            <div
              data-testid="captain-zalo-preview"
              className="rounded-2xl border border-[#0F3D2E]/25 bg-white p-3.5 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-[#0F3D2E]">
                  Kết quả tách tự động: {zaloPreview.totalPairs} cặp •{' '}
                  {zaloPreview.uniquePlayersSummary.length} VĐV ({zaloPreview.maleCount} Nam –{' '}
                  {zaloPreview.femaleCount} Nữ)
                </span>
                <button
                  type="button"
                  onClick={() => setActiveTab('pairs')}
                  className="text-xs font-extrabold text-[#0F3D2E] underline"
                >
                  ✍️ Sửa chi tiết từng cặp →
                </button>
              </div>

              {zaloPreview.errors.length > 0 && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-xs font-bold text-[#C81E3A] space-y-1">
                  {zaloPreview.errors.map((err, i) => (
                    <p key={i}>• {err}</p>
                  ))}
                </div>
              )}

              {zaloPreview.warnings.length > 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-[11px] font-semibold text-amber-900 space-y-1">
                  {zaloPreview.warnings.map((w, i) => (
                    <p key={i}>⚠️ {w}</p>
                  ))}
                </div>
              )}

              <div className="space-y-2">
                {zaloPreview.parsedCategories.map((blk) => (
                  <div key={blk.categoryCode} className="space-y-1.5">
                    <p className="text-xs font-extrabold text-[#0F172A]">
                      {blk.label} ({blk.pairs.length})
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {blk.pairs.map((pair, idx) => (
                        <div
                          key={pair.id}
                          className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-bold text-slate-800"
                        >
                          <span className="text-[10px] text-slate-400 tabular-nums">
                            #{idx + 1}
                          </span>
                          <span
                            className={
                              pair.player1Gender === 'female' ? 'text-[#C81E3A]' : 'text-[#0F3D2E]'
                            }
                          >
                            {pair.player1Gender === 'female' ? '♀' : '♂'} {pair.player1Name}
                          </span>
                          {pair.player2Name && (
                            <>
                              <span className="text-slate-400">–</span>
                              <span
                                className={
                                  pair.player2Gender === 'female'
                                    ? 'text-[#C81E3A]'
                                    : 'text-[#0F3D2E]'
                                }
                              >
                                {pair.player2Gender === 'female' ? '♀' : '♂'} {pair.player2Name}
                              </span>
                            </>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 3. KHỐI TỔNG KẾT QUÂN SỐ & SỐ SUẤT MỖI VĐV */}
      <div
        data-testid="captain-lineup-summary"
        className="rounded-2xl border border-[#0F3D2E]/25 bg-[#ECFDF5]/60 p-3.5 space-y-2.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs sm:text-sm font-extrabold text-[#0F3D2E] tabular-nums">
            <Users className="w-4 h-4 shrink-0" />
            <span>
              Tổng: {liveSummary.completedPairs.length} cặp •{' '}
              {liveSummary.uniquePlayers.length} VĐV ({liveSummary.maleCount} Nam –{' '}
              {liveSummary.femaleCount} Nữ)
            </span>
          </div>
          <span className="text-[11px] font-bold text-slate-600">
            Master Roster cho Team Battle 75đ
          </span>
        </div>

        {liveSummary.uniquePlayers.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {liveSummary.uniquePlayers.map((up) => {
              const highLoad = up.slots >= 3;
              return (
                <span
                  key={up.key}
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-bold tabular-nums ${
                    highLoad
                      ? 'border-amber-300 bg-amber-50 text-amber-950'
                      : 'border-slate-200 bg-white text-slate-800'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      up.gender === 'female' ? 'bg-[#C81E3A]' : 'bg-[#0F3D2E]'
                    }`}
                  />
                  <span>{up.name}</span>
                  <span className="text-[10.5px] font-black text-[#0F3D2E]">
                    · {up.slots}
                  </span>
                </span>
              );
            })}
          </div>
        )}

        {liveSummary.highLoadPlayers.length > 0 && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-900 flex items-start gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-700" />
            <span>
              Cảnh báo sức bền: {liveSummary.highLoadPlayers.map((p) => p.name).join(', ')} đang
              đăng ký nhiều hơn {cbCfg.max_categories_per_player} nội dung{' '}
              {cbCfg.player_limit_mode === 'hard_block'
                ? '(đang bật khóa cứng).'
                : '(vẫn được phép gửi theo thống nhất 2 đội).'}
            </span>
          </div>
        )}
      </div>

      {submitError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-bold text-[#C81E3A] flex items-start gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{submitError}</span>
        </div>
      )}

      {submitSuccess && (
        <div
          data-testid="captain-submit-success"
          className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-bold text-[#0F3D2E] flex items-start gap-2"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#165B43]" />
          <span>{submitSuccess}</span>
        </div>
      )}

      {/* 4. THANH ĐÁY CỐ ĐỊNH */}
      <div
        className={
          embedded
            ? 'flex flex-wrap items-center gap-2 pt-1'
            : 'fixed bottom-0 inset-x-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur px-3 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))]'
        }
      >
        <div
          className={
            embedded
              ? 'flex flex-wrap items-center gap-2 w-full'
              : 'max-w-xl mx-auto flex items-center gap-2 w-full min-w-0'
          }
        >
          <Button
            type="button"
            variant="outline"
            onClick={() => void handleCopyZaloText()}
            data-testid="captain-copy-zalo-btn"
            className="min-h-[48px] rounded-xl border-slate-300 bg-white text-slate-800 font-extrabold text-xs sm:text-sm shrink-0 px-2.5 sm:px-3.5"
          >
            {copiedZalo && (
              <ClipboardCheck className="w-3.5 h-3.5 sm:w-4 sm:h-4 mr-1 shrink-0 text-[#0F3D2E]" />
            )}
            {copiedZalo ? 'Đã copy' : '📋 Copy text Zalo'}
          </Button>

          {!isLockedForViewer && (
            <Button
              type="button"
              disabled={submitting}
              onClick={() => void handleSubmitLineup()}
              data-testid="captain-submit-lineup-btn"
              className="flex-1 min-w-0 min-h-[48px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-extrabold text-xs sm:text-sm px-2.5 sm:px-4 shadow-sm"
            >
              {submitting ? (
                <Loader2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 mr-1 shrink-0 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5 sm:w-4 sm:h-4 mr-1 shrink-0 hidden sm:inline-block" />
              )}
              <span className="truncate">✓ Gửi đội hình cho BTC</span>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
