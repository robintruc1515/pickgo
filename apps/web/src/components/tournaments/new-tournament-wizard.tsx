'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Crown,
  Loader2,
  Lock,
  Minus,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  Trophy,
  X,
} from 'lucide-react';
import {
  DEFAULT_5H_DAWN_CUP_TEAM_BATTLE_CONFIG,
  DEFAULT_CLUB_VS_CLUB_BATTLE_CONFIG,
  DEFAULT_MLB_MLP_PRO_CONFIG,
  DEFAULT_MLB_MLP_STANDARD_4_CONFIG,
  DEFAULT_ROTATING_RANKING_MODE,
  DEFAULT_ROTATING_TIEBREAK_NOTE,
  DEFAULT_TIE_BREAKERS,
  HEAD_TO_HEAD_FIRST_TIE_BREAKERS,
  isClubVsClubBattleConfig,
  isMlbMlpConfig,
  parseClubVsClubBattleConfig,
  parseMlbMlpConfig,
  type ClubVsClubBattleConfig,
  type MlbMlpConfig,
  type RotatingRankingMode,
  type RoundRobinVariant,
  type TeamBattleConfig,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { useClubEntitlements } from '@/hooks/use-club-entitlements';
import {
  TOURNAMENT_FORMAT_META_MAP,
  getClubPlanLimit,
  normalizeTournamentFormatKey,
  translateClubEntitlementError,
  type ClubEffectiveEntitlements,
  type TournamentFormatKey,
} from '@/lib/clubs/club-entitlements';
import {
  CATEGORY_TYPE_LABELS,
  FORMAT_LABELS,
  slugify,
} from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { CollapsibleCard } from '@/components/ui/collapsible-card';
import { ClubBattleConfigEditor } from '@/components/tournaments/club-battle-config-editor';
import { RankingModeSelector } from '@/components/tournaments/ranking-mode-selector';
import {
  ChristmasFairyLights,
  ChristmasHollyCorner,
  FestiveSnowflakeBadge,
} from '@/components/festive/christmas-decorations';

interface DraftCategory {
  id: string;
  name: string;
  type: 'mens_singles' | 'womens_singles' | 'mens_doubles' | 'womens_doubles' | 'mixed_doubles';
  format:
    | 'round_robin'
    | 'knockout'
    | 'round_robin_knockout'
    | 'kings_court'
    | 'club_dual_meet'
    | 'team_round_robin'
    | 'random_partner_8';
  groupCount: number;
  advancingPerGroup: number;
  pointsToWin: number;
  mustWinByTwo: boolean;
  maxPoints: number | null;
  gamesPerMatch: 1 | 3 | 5;
  scoringMode?: 'side_out' | 'rally';
  winPoints: 1 | 2 | 3;
  tieBreakerMode: 'point_diff_first' | 'head_to_head_first';
  walkoverPolicy: 'default_score' | 'remove_results';
  teamFormationMode: 'self_register' | 'random_draw' | 'hybrid';
  rrVariant: RoundRobinVariant;
  enforceBlacklist: boolean;
  blacklistSeriesKey: string;
  blacklistTopN: number;
  blacklistScope: 'permanent' | 'last_n_seasons';
  blacklistLastNSeasons: number;
  deadlockFallbackPolicy: 'block_and_ask' | 'relax_oldest_season' | 'allow_open_pair';
  teamBattleEnabled?: boolean;
  teamBattleConfig?: TeamBattleConfig | MlbMlpConfig | null;
  clubBattleConfig?: ClubVsClubBattleConfig | null;
  individualRankingMode?: RotatingRankingMode;
  customTieBreakNote?: string;
}

type TournamentTemplateId =
  | 'internal_round_robin'
  | 'group_knockout'
  | 'kings_court'
  | 'club_dual_meet'
  | 'team_round_robin'
  | 'team_battle_4'
  | 'mlb_mlp'
  | 'random_partner_8';

const TOURNAMENT_TEMPLATES: Array<{
  id: TournamentTemplateId;
  title: string;
  subtitle: string;
  badge: string;
}> = [
  {
    id: 'internal_round_robin',
    title: '1. Round Robin Nội Bộ',
    subtitle: 'Khóa cặp cố định, đánh vòng tròn tính điểm 11đ',
    badge: 'Nội bộ CLB',
  },
  {
    id: 'group_knockout',
    title: '2. Chia Bảng → Knockout',
    subtitle: 'Vòng bảng lấy Top 2 vào Tứ kết / Bán kết / Chung kết',
    badge: 'Phổ biến',
  },
  {
    id: 'kings_court',
    title: "3. Vua Sân (King's Court)",
    subtitle: 'Lên/xuống K sân, thưởng chuỗi Sân Vua 3/5/6đ, dừng theo giờ',
    badge: 'Sôi động',
  },
  {
    id: 'club_dual_meet',
    title: '4. Giao Lưu 2 CLB + Team Battle (31 trận + Rally 75đ)',
    subtitle: 'Phần 1: 31 trận chéo (tối đa 2 ND/VĐV) + Phần 2: Team Battle 75đ (+5đ)',
    badge: '36 điểm',
  },
  {
    id: 'team_round_robin',
    title: '5. Đồng Đội Đa Nội Dung',
    subtitle: 'Đánh vòng tròn đồng đội Đôi Nam, Đôi Nữ, Đôi Nam Nữ (trọng số 2đ)',
    badge: 'Đồng đội',
  },
  {
    id: 'team_battle_4',
    title: '⚔️ Đồng đội 4 VĐV (Team Battle — Vòng bảng → Knockout)',
    subtitle:
      '12 đội (2 Nam – 2 Nữ), 4 bảng, Vòng bảng 3 nội dung / Knockout 4 nội dung + Final Battle chạm 11',
    badge: '5H Dawn Cup',
  },
  {
    id: 'mlb_mlp',
    title: '🏆 MLB / MLP Team Format',
    subtitle:
      'Chuyên nghiệp 4–6 VĐV/đội (dự bị xoay tua) • 4 trận đôi + DREAMBREAKER™ luân phiên 4 điểm • BXH 3-2-1-0',
    badge: 'Pro Team',
  },
  {
    id: 'random_partner_8',
    title: '🔄 Xoay Vòng Đồng Đội (Random Partner – 8 VĐV)',
    subtitle:
      '8 VĐV • 2 sân • 7 vòng (14 trận), mỗi VĐV bắt cặp đúng 1 lần với 7 người còn lại • BXH cá nhân',
    badge: '8 VĐV',
  },
];

const TEMPLATE_FORMAT_KEY_MAP: Record<TournamentTemplateId, TournamentFormatKey> = {
  internal_round_robin: 'round_robin',
  group_knockout: 'rr_to_ko',
  kings_court: 'kings_court',
  club_dual_meet: 'club_vs_club_battle',
  team_round_robin: 'team_battle_4',
  team_battle_4: 'team_battle_4',
  mlb_mlp: 'mlb_mlp',
  random_partner_8: 'americano',
};

const STEP2_SELECT_CLASS =
  'h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#0F3D2E] focus:ring-offset-1';
const STEP2_INPUT_CLASS = 'h-11 rounded-xl px-3.5 py-0 text-sm';
const GROUP_COUNT_OPTIONS = [2, 4, 6, 8] as const;

export interface StaffClubOption {
  id: string;
  name: string;
}

interface NewTournamentWizardProps {
  initialClubId?: string | null;
  staffClubs: StaffClubOption[];
  isPlatformAdmin?: boolean;
  initialEntitlements?: ClubEffectiveEntitlements | null;
}

export function NewTournamentWizard({
  initialClubId = null,
  staffClubs,
  isPlatformAdmin = false,
  initialEntitlements = null,
}: NewTournamentWizardProps) {
  const router = useRouter();
  const supabase = createClient();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [selectedTemplate, setSelectedTemplate] = useState<TournamentTemplateId>('group_knockout');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [proFormatDialog, setProFormatDialog] = useState<TournamentFormatKey | null>(null);
  const [organizerType, setOrganizerType] = useState<'independent' | 'club'>(
    initialClubId ? 'club' : 'independent',
  );
  const [selectedClubId, setSelectedClubId] = useState<string>(
    initialClubId ?? staffClubs[0]?.id ?? '',
  );
  const activeClubEntitlementsId = organizerType === 'club' && selectedClubId ? selectedClubId : null;
  const {
    entitlements: clubEntitlements,
    canUseFormat: canClubUseFormat,
  } = useClubEntitlements(
    activeClubEntitlementsId,
    activeClubEntitlementsId === initialClubId ? initialEntitlements : null,
  );
  const maxCourtsLimit =
    organizerType === 'club' && !isPlatformAdmin
      ? getClubPlanLimit(clubEntitlements, 'max_courts_per_tournament')
      : null;
  const maxActiveTournamentsLimit =
    organizerType === 'club' && !isPlatformAdmin
      ? getClubPlanLimit(clubEntitlements, 'max_active_tournaments')
      : null;
  const activeClubTournamentsCount = clubEntitlements?.active_tournaments_count ?? 0;

  const isFormatLockedForClub = (formatKey: TournamentFormatKey): boolean => {
    if (organizerType !== 'club' || !selectedClubId || !clubEntitlements) return false;
    return !canClubUseFormat(formatKey);
  };

  const checkAndGateFormat = (formatKey: TournamentFormatKey): boolean => {
    if (isFormatLockedForClub(formatKey) && !isPlatformAdmin) {
      setProFormatDialog(formatKey);
      return false;
    }
    return true;
  };
  const [organizerName, setOrganizerName] = useState('');
  const [clubSeriesList, setClubSeriesList] = useState<
    Array<{
      series_key: string;
      active_count: number;
      min_season_order: number;
      max_season_order: number;
    }>
  >([]);

  useEffect(() => {
    if (organizerType !== 'club' || !selectedClubId) {
      setClubSeriesList([]);
      return;
    }
    let active = true;
    const loadSeries = async () => {
      const { data } = await supabase.rpc('get_club_blacklist_series_summary', {
        p_club_id: selectedClubId,
      });
      if (!active || !Array.isArray(data)) return;
      setClubSeriesList(
        data as Array<{
          series_key: string;
          active_count: number;
          min_season_order: number;
          max_season_order: number;
        }>,
      );
    };
    void loadSeries();
    return () => {
      active = false;
    };
  }, [organizerType, selectedClubId, supabase]);

  // Step 1: Thông tin giải
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState('');
  const [location, setLocation] = useState('');

  // Step 2: Nội dung thi đấu
  const [categories, setCategories] = useState<DraftCategory[]>([
    {
      id: crypto.randomUUID(),
      name: 'Đôi Nam Phong Trào',
      type: 'mens_doubles',
      format: 'round_robin_knockout',
      groupCount: 2,
      advancingPerGroup: 2,
      pointsToWin: 11,
      mustWinByTwo: true,
      maxPoints: null,
      gamesPerMatch: 3,
      winPoints: 1,
      tieBreakerMode: 'point_diff_first',
      walkoverPolicy: 'default_score',
      teamFormationMode: 'self_register',
      rrVariant: 'choose_partner',
      enforceBlacklist: false,
      blacklistSeriesKey: '',
      blacklistTopN: 3,
      blacklistScope: 'permanent',
      blacklistLastNSeasons: 3,
      deadlockFallbackPolicy: 'block_and_ask',
    },
  ]);

  // Step 3: Sân thi đấu
  const [courtCount, setCourtCount] = useState(4);
  const [courtNames, setCourtNames] = useState<string[]>([
    'Sân 1',
    'Sân 2',
    'Sân 3',
    'Sân 4',
  ]);
  const [editingCourtNames, setEditingCourtNames] = useState(false);
  const [customCountMode, setCustomCountMode] = useState(false);
  const [courtCountDraft, setCourtCountDraft] = useState('4');

  const applyTemplate = (tpl: TournamentTemplateId) => {
    const formatKey = TEMPLATE_FORMAT_KEY_MAP[tpl];
    if (!checkAndGateFormat(formatKey)) return;

    const clampCourts = (desired: number) =>
      maxCourtsLimit !== null && desired > maxCourtsLimit ? maxCourtsLimit : desired;

    setSelectedTemplate(tpl);
    if (tpl === 'internal_round_robin') {
      setCategories([
        {
          id: crypto.randomUUID(),
          name: 'Đôi Cố Định Nội Bộ',
          type: 'mens_doubles',
          format: 'round_robin',
          groupCount: 1,
          advancingPerGroup: 2,
          pointsToWin: 11,
          mustWinByTwo: false,
          maxPoints: 11,
          gamesPerMatch: 1,
          winPoints: 1,
          tieBreakerMode: 'point_diff_first',
          walkoverPolicy: 'default_score',
          teamFormationMode: 'random_draw',
          rrVariant: 'random_partner',
          enforceBlacklist: false,
          blacklistSeriesKey: 'gay-som-round-robin',
          blacklistTopN: 3,
          blacklistScope: 'permanent',
          blacklistLastNSeasons: 3,
          deadlockFallbackPolicy: 'block_and_ask',
        },
      ]);
      handleCourtCountChange(clampCourts(4));
    } else if (tpl === 'group_knockout') {
      setCategories([
        {
          id: crypto.randomUUID(),
          name: 'Đôi Nam Phong Trào',
          type: 'mens_doubles',
          format: 'round_robin_knockout',
          groupCount: 2,
          advancingPerGroup: 2,
          pointsToWin: 11,
          mustWinByTwo: true,
          maxPoints: null,
          gamesPerMatch: 3,
          winPoints: 1,
          tieBreakerMode: 'point_diff_first',
          walkoverPolicy: 'default_score',
          teamFormationMode: 'self_register',
          rrVariant: 'choose_partner',
          enforceBlacklist: false,
          blacklistSeriesKey: '',
          blacklistTopN: 3,
          blacklistScope: 'permanent',
          blacklistLastNSeasons: 3,
          deadlockFallbackPolicy: 'block_and_ask',
        },
      ]);
      handleCourtCountChange(clampCourts(4));
    } else if (tpl === 'kings_court') {
      setCategories([
        {
          id: crypto.randomUUID(),
          name: "Vua Sân King's Court",
          type: 'mixed_doubles',
          format: 'kings_court',
          groupCount: 1,
          advancingPerGroup: 2,
          pointsToWin: 11,
          mustWinByTwo: false,
          maxPoints: 11,
          gamesPerMatch: 1,
          winPoints: 1,
          tieBreakerMode: 'point_diff_first',
          walkoverPolicy: 'default_score',
          teamFormationMode: 'random_draw',
          rrVariant: 'random_partner',
          enforceBlacklist: false,
          blacklistSeriesKey: '',
          blacklistTopN: 3,
          blacklistScope: 'permanent',
          blacklistLastNSeasons: 3,
          deadlockFallbackPolicy: 'block_and_ask',
        },
      ]);
      handleCourtCountChange(clampCourts(6));
    } else if (tpl === 'club_dual_meet') {
      setCategories([
        {
          id: crypto.randomUUID(),
          name: 'Giao Lưu 2 CLB + Team Battle 75đ',
          type: 'mixed_doubles',
          format: 'club_dual_meet',
          groupCount: 1,
          advancingPerGroup: 2,
          pointsToWin: 11,
          mustWinByTwo: false,
          maxPoints: 11,
          gamesPerMatch: 1,
          winPoints: 1,
          tieBreakerMode: 'point_diff_first',
          walkoverPolicy: 'default_score',
          teamFormationMode: 'self_register',
          rrVariant: 'choose_partner',
          enforceBlacklist: false,
          blacklistSeriesKey: '',
          blacklistTopN: 3,
          blacklistScope: 'permanent',
          blacklistLastNSeasons: 3,
          deadlockFallbackPolicy: 'block_and_ask',
          teamBattleEnabled: false,
          teamBattleConfig: null,
          clubBattleConfig: { ...DEFAULT_CLUB_VS_CLUB_BATTLE_CONFIG },
        },
      ]);
      handleCourtCountChange(clampCourts(4));
    } else if (tpl === 'team_round_robin') {
      setCategories([
        {
          id: crypto.randomUUID(),
          name: 'Đồng Đội Đa Nội Dung',
          type: 'mixed_doubles',
          format: 'team_round_robin',
          groupCount: 1,
          advancingPerGroup: 2,
          pointsToWin: 11,
          mustWinByTwo: true,
          maxPoints: null,
          gamesPerMatch: 1,
          winPoints: 1,
          tieBreakerMode: 'point_diff_first',
          walkoverPolicy: 'default_score',
          teamFormationMode: 'self_register',
          rrVariant: 'choose_partner',
          enforceBlacklist: false,
          blacklistSeriesKey: '',
          blacklistTopN: 3,
          blacklistScope: 'permanent',
          blacklistLastNSeasons: 3,
          deadlockFallbackPolicy: 'block_and_ask',
        },
      ]);
      handleCourtCountChange(clampCourts(4));
    } else if (tpl === 'team_battle_4') {
      setCategories([
        {
          id: crypto.randomUUID(),
          name: 'Đồng Đội 4 VĐV (2 Nam – 2 Nữ)',
          type: 'mixed_doubles',
          format: 'round_robin_knockout',
          groupCount: 4,
          advancingPerGroup: 2,
          pointsToWin: 11,
          mustWinByTwo: false,
          maxPoints: 11,
          gamesPerMatch: 1,
          winPoints: 1,
          tieBreakerMode: 'head_to_head_first',
          walkoverPolicy: 'default_score',
          teamFormationMode: 'self_register',
          rrVariant: 'choose_partner',
          enforceBlacklist: false,
          blacklistSeriesKey: '',
          blacklistTopN: 3,
          blacklistScope: 'permanent',
          blacklistLastNSeasons: 3,
          deadlockFallbackPolicy: 'block_and_ask',
          teamBattleEnabled: true,
          teamBattleConfig: { ...DEFAULT_5H_DAWN_CUP_TEAM_BATTLE_CONFIG },
        },
      ]);
      handleCourtCountChange(clampCourts(8));
    } else if (tpl === 'mlb_mlp') {
      setCategories([
        {
          id: crypto.randomUUID(),
          name: 'Đồng Đội MLB / MLP (4–6 VĐV)',
          type: 'mixed_doubles',
          format: 'round_robin_knockout',
          groupCount: 2,
          advancingPerGroup: 2,
          pointsToWin: 11,
          mustWinByTwo: true,
          maxPoints: null,
          gamesPerMatch: 1,
          winPoints: 3,
          tieBreakerMode: 'head_to_head_first',
          walkoverPolicy: 'default_score',
          teamFormationMode: 'self_register',
          rrVariant: 'choose_partner',
          enforceBlacklist: false,
          blacklistSeriesKey: '',
          blacklistTopN: 3,
          blacklistScope: 'permanent',
          blacklistLastNSeasons: 3,
          deadlockFallbackPolicy: 'block_and_ask',
          teamBattleEnabled: true,
          teamBattleConfig: parseMlbMlpConfig(DEFAULT_MLB_MLP_PRO_CONFIG),
        },
      ]);
      handleCourtCountChange(clampCourts(4));
    } else if (tpl === 'random_partner_8') {
      setCategories([
        {
          id: crypto.randomUUID(),
          name: 'Xoay Vòng 8 VĐV (Random Partner)',
          type: 'mixed_doubles',
          format: 'random_partner_8',
          groupCount: 1,
          advancingPerGroup: 2,
          pointsToWin: 11,
          mustWinByTwo: false,
          maxPoints: 11,
          gamesPerMatch: 1,
          scoringMode: 'side_out',
          winPoints: 1,
          tieBreakerMode: 'point_diff_first',
          walkoverPolicy: 'default_score',
          teamFormationMode: 'random_draw',
          rrVariant: 'random_partner',
          enforceBlacklist: false,
          blacklistSeriesKey: '',
          blacklistTopN: 3,
          blacklistScope: 'permanent',
          blacklistLastNSeasons: 3,
          deadlockFallbackPolicy: 'block_and_ask',
          teamBattleEnabled: false,
          teamBattleConfig: null,
          clubBattleConfig: null,
          individualRankingMode: DEFAULT_ROTATING_RANKING_MODE,
          customTieBreakNote: DEFAULT_ROTATING_TIEBREAK_NOTE,
        },
      ]);
      handleCourtCountChange(clampCourts(2));
    }
  };

  const apply5hDawnCupPresetToCategory = (catId?: string) => {
    if (!checkAndGateFormat('team_battle_4')) return;
    setSelectedTemplate('team_battle_4');
    handleCourtCountChange(
      maxCourtsLimit !== null && 8 > maxCourtsLimit ? maxCourtsLimit : 8,
    );
    if (!name.trim()) {
      handleNameChange('5H Dawn Cup – Season 2: Christmas Edition 2026');
    }
    setCategories((prev) =>
      prev.map((c, idx) =>
        (catId ? c.id === catId : idx === 0)
          ? {
              ...c,
              name: '5H Dawn Cup — Đồng đội 4 VĐV',
              type: 'mixed_doubles',
              format: 'round_robin_knockout',
              groupCount: 4,
              advancingPerGroup: 2,
              pointsToWin: 11,
              mustWinByTwo: false,
              maxPoints: 11,
              gamesPerMatch: 1,
              winPoints: 1,
              tieBreakerMode: 'head_to_head_first',
              walkoverPolicy: 'default_score',
              teamFormationMode: 'self_register',
              rrVariant: 'choose_partner',
              enforceBlacklist: false,
              teamBattleEnabled: true,
              teamBattleConfig: { ...DEFAULT_5H_DAWN_CUP_TEAM_BATTLE_CONFIG, enabled: true },
            }
          : c,
      ),
    );
  };

  const handleNameChange = (val: string) => {
    setName(val);
    if (!slugEdited) {
      setSlug(slugify(val));
    }
  };

  const handleCourtCountChange = (count: number) => {
    const safe = Math.max(1, Math.min(50, Math.round(count || 1)));
    setCourtCount(safe);
    setCourtCountDraft(String(safe));
    setCourtNames((prev) => {
      const next = [...prev];
      while (next.length < safe) next.push(`Sân ${next.length + 1}`);
      return next.slice(0, safe);
    });
  };

  const commitCustomCourtDraft = () => {
    const parsed = Number.parseInt(courtCountDraft.trim(), 10);
    if (Number.isFinite(parsed)) {
      handleCourtCountChange(parsed);
    } else {
      setCourtCountDraft(String(courtCount));
    }
    setCustomCountMode(false);
  };

  const addCategory = () => {
    setCategories((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        name: 'Đôi Nam Nữ',
        type: 'mixed_doubles',
        format: 'round_robin',
        groupCount: 1,
        advancingPerGroup: 2,
        pointsToWin: 11,
        mustWinByTwo: true,
        maxPoints: null,
        gamesPerMatch: 3,
        winPoints: 1,
        tieBreakerMode: 'point_diff_first',
        walkoverPolicy: 'default_score',
        teamFormationMode: 'self_register',
        rrVariant: 'choose_partner',
        enforceBlacklist: false,
        blacklistSeriesKey: '',
        blacklistTopN: 3,
        blacklistScope: 'permanent',
        blacklistLastNSeasons: 3,
        deadlockFallbackPolicy: 'block_and_ask',
      },
    ]);
  };

  const updateCategory = (id: string, patch: Partial<DraftCategory>) => {
    setCategories((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  };

  const removeCategory = (id: string) => {
    if (categories.length <= 1) return;
    setCategories((prev) => prev.filter((c) => c.id !== id));
  };

  const handleSubmit = async () => {
    setError('');
    const cleanSlug = slugify(slug);
    if (cleanSlug.length < 3) {
      setError('Slug giải đấu phải có ít nhất 3 ký tự.');
      return;
    }

    setSubmitting(true);
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      setError('Phiên đăng nhập đã hết hạn.');
      setSubmitting(false);
      return;
    }

    if (organizerType === 'club' && !selectedClubId) {
      setError('Vui lòng chọn câu lạc bộ tổ chức hoặc chuyển sang Giải độc lập.');
      setSubmitting(false);
      return;
    }

    if (organizerType === 'club' && !isPlatformAdmin && clubEntitlements) {
      for (const c of categories) {
        const fmtKey = normalizeTournamentFormatKey({
          format: c.format,
          teamBattleConfig: c.teamBattleEnabled ? c.teamBattleConfig : null,
          clubBattleConfig: c.clubBattleConfig ?? null,
        });
        if (!canClubUseFormat(fmtKey)) {
          setSubmitting(false);
          setProFormatDialog(fmtKey);
          setError(
            `Thể lệ ${TOURNAMENT_FORMAT_META_MAP[fmtKey].label} đang dành cho CLB Trả phí (Pro). Liên hệ Admin PickGo để mở khóa cho CLB của bạn.`,
          );
          return;
        }
      }

      if (
        maxActiveTournamentsLimit !== null &&
        activeClubTournamentsCount >= maxActiveTournamentsLimit
      ) {
        setSubmitting(false);
        setError(
          `CLB đã đạt giới hạn tối đa ${maxActiveTournamentsLimit} giải đấu đang mở của gói hiện tại. Vui lòng hoàn tất giải cũ hoặc nâng cấp lên CLB Pro.`,
        );
        return;
      }

      if (maxCourtsLimit !== null && courtCount > maxCourtsLimit) {
        setSubmitting(false);
        setError(
          `Gói hiện tại của CLB hỗ trợ tối đa ${maxCourtsLimit} sân mỗi giải đấu. Vui lòng giảm số sân hoặc nâng cấp lên CLB Pro.`,
        );
        return;
      }
    }

    // 1. Create tournament
    const primaryFormatKey = normalizeTournamentFormatKey({
      format: categories[0]?.format,
      teamBattleConfig: categories[0]?.teamBattleEnabled ? categories[0]?.teamBattleConfig : null,
      clubBattleConfig: categories[0]?.clubBattleConfig ?? null,
      templateType: selectedTemplate,
    });
    const safeTemplateType =
      primaryFormatKey === 'round_robin'
        ? 'internal_round_robin'
        : primaryFormatKey === 'rr_to_ko'
          ? 'group_knockout'
          : selectedTemplate;

    const { data: tournament, error: tourErr } = await supabase
      .from('tournaments')
      .insert({
        club_id: organizerType === 'club' ? selectedClubId : null,
        organizer_type: organizerType,
        organizer_name: organizerType === 'independent' ? organizerName.trim() || null : null,
        name: name.trim(),
        slug: cleanSlug,
        status: 'draft',
        start_date: startDate,
        end_date: endDate || null,
        location: location.trim(),
        court_count: courtCount,
        template_type: safeTemplateType,
        ...(selectedTemplate === 'team_battle_4'
          ? {
              payment_fee_amount: 200000,
              payment_memo_template: '[5H-S2] {ten_doi}',
            }
          : selectedTemplate === 'mlb_mlp'
            ? {
                payment_fee_amount: 250000,
                payment_memo_template: '[MLB] {ten_doi}',
              }
            : {}),
        created_by: user.id,
      })
      .select('id')
      .single();

    if (tourErr || !tournament) {
      const rawMsg = tourErr?.message ?? '';
      const friendly = translateClubEntitlementError(rawMsg);
      const isRls =
        tourErr?.code === '42501' || rawMsg.toLowerCase().includes('row-level security');
      setError(
        friendly ??
          (isRls
            ? `Bạn chưa có quyền tạo giải đấu cho đơn vị đã chọn. Vui lòng kiểm tra lại quyền quản lý CLB hoặc chọn Giải đấu Độc lập. (${rawMsg})`
            : rawMsg || 'Không thể tạo giải đấu.'),
      );
      setSubmitting(false);
      return;
    }

    // 2. Create categories
    const catRows = categories.map((c) => {
      const cbCfg =
        c.clubBattleConfig && isClubVsClubBattleConfig(c.clubBattleConfig)
          ? parseClubVsClubBattleConfig(c.clubBattleConfig)
          : null;
      const mlbCfg =
        !cbCfg && c.teamBattleEnabled ? parseMlbMlpConfig(c.teamBattleConfig) : null;
      const isTb4 = Boolean(
        !cbCfg && c.teamBattleEnabled && c.teamBattleConfig?.enabled && !mlbCfg,
      );
      const tbCfg = mlbCfg
        ? mlbCfg
        : isTb4
          ? {
              ...DEFAULT_5H_DAWN_CUP_TEAM_BATTLE_CONFIG,
              ...(c.teamBattleConfig as TeamBattleConfig),
              enabled: true,
            }
          : null;
      const teamSize = cbCfg
        ? 20
        : mlbCfg
          ? mlbCfg.min_roster_size
          : isTb4
            ? (tbCfg as TeamBattleConfig).roster_size
            : c.format === 'random_partner_8'
              ? 1
              : c.type === 'mens_singles' || c.type === 'womens_singles'
                ? 1
                : 2;

      const isRp8 = !cbCfg && c.format === 'random_partner_8';
      const rp8Mode: RotatingRankingMode = c.individualRankingMode ?? DEFAULT_ROTATING_RANKING_MODE;
      const rp8Note = c.customTieBreakNote?.trim() || DEFAULT_ROTATING_TIEBREAK_NOTE;

      return {
        tournament_id: tournament.id,
        name: c.name.trim(),
        type: c.type,
        format: cbCfg ? 'club_dual_meet' : c.format,
        team_size: teamSize,
        team_battle_config: tbCfg
          ? (JSON.parse(JSON.stringify(tbCfg)) as import('@/lib/supabase/database.types').Json)
          : null,
        club_battle_config: cbCfg
          ? (JSON.parse(JSON.stringify(cbCfg)) as import('@/lib/supabase/database.types').Json)
          : null,
        ...(isRp8
          ? {
              ranking_rules: {
                individual_ranking_mode: rp8Mode,
                custom_tiebreak_note: rp8Note,
              } as import('@/lib/supabase/database.types').Json,
              rotation_config: {
                individual_ranking_mode: rp8Mode,
                tiebreak_note: rp8Note,
                custom_tiebreak_note: rp8Note,
              } as import('@/lib/supabase/database.types').Json,
            }
          : {}),
        group_count: cbCfg || c.format === 'knockout' || c.format === 'random_partner_8' ? 1 : c.groupCount,
        advancing_per_group: c.advancingPerGroup,
        scoring_rules: {
          pointsToWin: c.pointsToWin,
          mustWinByTwo: c.mustWinByTwo,
          maxPoints: c.maxPoints,
          gamesPerMatch: c.gamesPerMatch,
          scoring_mode: c.scoringMode === 'rally' ? 'rally' : 'side_out',
          rally_scoring: c.scoringMode === 'rally',
          winPoints: c.winPoints,
          win_points: c.winPoints,
          lossPoints: 0,
          loss_points: 0,
          walkoverPolicy: c.walkoverPolicy,
          walkoverScore: [c.pointsToWin, 0],
          tie_breakers:
            c.tieBreakerMode === 'head_to_head_first'
              ? HEAD_TO_HEAD_FIRST_TIE_BREAKERS
              : DEFAULT_TIE_BREAKERS,
        },
        draw_rules: {
          rr_variant: c.rrVariant,
          team_formation_mode:
            c.rrVariant === 'random_partner' ? 'random_draw' : 'self_register',
          enforce_blacklist:
            c.rrVariant === 'choose_partner_blacklist'
              ? true
              : c.rrVariant === 'choose_partner'
                ? false
                : c.enforceBlacklist,
          blacklist_series_key:
            c.rrVariant === 'choose_partner_blacklist' ||
            (c.rrVariant === 'random_partner' && c.enforceBlacklist)
              ? (c.blacklistSeriesKey.trim().toLowerCase() ||
                  clubSeriesList[0]?.series_key ||
                  slugify(name) ||
                  null)
              : null,
          blacklist_top_n: c.blacklistTopN,
          blacklist_scope: c.blacklistScope,
          blacklist_last_n_seasons:
            c.blacklistScope === 'last_n_seasons' ? c.blacklistLastNSeasons : null,
          deadlock_fallback_policy: c.deadlockFallbackPolicy,
        },
      };
    });

    const { error: catErr } = await supabase.from('categories').insert(catRows);
    if (catErr) {
      await supabase.from('tournaments').delete().eq('id', tournament.id);
      const friendly = translateClubEntitlementError(catErr.message);
      setError(friendly ?? `Không thể tạo nội dung: ${catErr.message}`);
      setSubmitting(false);
      return;
    }

    // 3. Create courts
    const courtRows = courtNames.map((cname, idx) => ({
      tournament_id: tournament.id,
      name: cname.trim() || `Sân ${idx + 1}`,
      display_order: idx,
    }));

    const { error: courtErr } = await supabase.from('courts').insert(courtRows);
    if (courtErr) {
      await supabase.from('tournaments').delete().eq('id', tournament.id);
      const friendly = translateClubEntitlementError(courtErr.message);
      setError(friendly ?? `Không thể tạo sân: ${courtErr.message}`);
      setSubmitting(false);
      return;
    }

    setSubmitting(false);
    router.push(`/tournaments/${tournament.id}`);
    router.refresh();
  };

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      <Link
        href={initialClubId ? `/clubs/${initialClubId}` : '/tournaments'}
        className="inline-flex min-h-[40px] items-center gap-2 text-sm font-medium text-slate-600 hover:text-[#0F3D2E]"
      >
        <ArrowLeft className="w-4 h-4" />
        {initialClubId ? 'Quay lại câu lạc bộ' : 'Quay lại Trung tâm Giải đấu'}
      </Link>

      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#0F3D2E] to-[#165B43] px-4 pt-5 pb-4 text-white shadow-sm">
        <ChristmasFairyLights compact />
        <ChristmasHollyCorner position="top-right" className="w-18 h-13 opacity-85" />
        <div className="relative z-10 flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-white/15 border border-[#C9A227]/45 text-white flex items-center justify-center shrink-0">
            <Trophy className="w-5 h-5 text-[#FDE68A]" />
          </div>
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-extrabold text-white flex items-center gap-2">
              <span>Tạo giải đấu mới</span>
              <FestiveSnowflakeBadge tone="onDark" className="w-5 h-5" />
            </h1>
            <p className="text-xs sm:text-sm text-emerald-100/90 mt-0.5">
              Bước {step}/3: {step === 1 ? 'Thông tin giải' : step === 2 ? 'Nội dung & Luật điểm' : 'Sân thi đấu & Xác nhận'}
            </p>
          </div>
        </div>
      </div>

      {/* Stepper */}
      <div className="grid grid-cols-3 gap-2">
        {[
          { num: 1, label: '1. Thông tin' },
          { num: 2, label: '2. Nội dung' },
          { num: 3, label: '3. Sân & Tạo' },
        ].map((s) => (
          <div
            key={s.num}
            className={`px-3 py-2.5 rounded-xl text-xs font-semibold text-center border ${
              step === s.num
                ? 'bg-[#ECFDF5] border-[#0F3D2E] text-[#0F3D2E]'
                : step > s.num
                  ? 'bg-[#0F3D2E] border-[#0F3D2E] text-white'
                  : 'bg-white border-slate-200 text-slate-500'
            }`}
          >
            {s.label}
          </div>
        ))}
      </div>

      {/* Club Plan & Quota Strip */}
      {organizerType === 'club' && clubEntitlements && (
        <div
          data-testid="club-plan-quota-banner"
          className={`rounded-2xl border px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 ${
            maxActiveTournamentsLimit !== null &&
            activeClubTournamentsCount >= maxActiveTournamentsLimit &&
            !isPlatformAdmin
              ? 'border-amber-300 bg-amber-50 text-amber-900'
              : 'border-[#0F3D2E]/20 bg-[#ECFDF5] text-[#0F3D2E]'
          }`}
        >
          <div className="flex flex-wrap items-center gap-1.5 font-bold">
            <Crown className="w-3.5 h-3.5 text-[#C9A227] shrink-0" />
            <span>
              {clubEntitlements.effective_plan === 'pro' ||
              clubEntitlements.effective_plan === 'enterprise'
                ? 'Gói CLB Pro'
                : clubEntitlements.is_expired
                  ? 'Gói CLB Free (Pro hết hạn)'
                  : 'Gói CLB Free'}
            </span>
            <span>•</span>
            <span className="tabular-nums">
              {maxCourtsLimit === null ? 'Không giới hạn sân' : `Tối đa ${maxCourtsLimit} sân/giải`}
            </span>
            <span>•</span>
            <span className="tabular-nums">
              Đang mở {activeClubTournamentsCount}/{maxActiveTournamentsLimit === null ? '∞' : maxActiveTournamentsLimit} giải
            </span>
          </div>
          {isPlatformAdmin && (
            <span className="rounded-full bg-[#0F3D2E] px-2.5 py-0.5 text-[10px] font-extrabold text-[#FDE68A]">
              Super Admin
            </span>
          )}
        </div>
      )}

      {/* Step 1 */}
      {step === 1 && (
        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Template Tạo giải 1 chạm</CardTitle>
              <CardDescription>
                Chọn mẫu thể thức để tự động cấu hình nội dung, luật điểm và số sân mặc định.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {TOURNAMENT_TEMPLATES.map((tpl) => {
                  const active = selectedTemplate === tpl.id;
                  const fmtKey = TEMPLATE_FORMAT_KEY_MAP[tpl.id];
                  const locked = isFormatLockedForClub(fmtKey);
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      data-testid={`template-card-${tpl.id}`}
                      onClick={() => applyTemplate(tpl.id)}
                      className={`min-h-[44px] text-left p-3.5 rounded-xl border transition ${
                        locked && !isPlatformAdmin
                          ? 'border-amber-200/90 bg-amber-50/40 hover:border-[#C9A227]'
                          : active
                            ? 'border-[#0F3D2E] bg-[#ECFDF5] ring-1 ring-[#0F3D2E]'
                            : 'border-slate-200 bg-white hover:border-[#0F3D2E]/40'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2 mb-1">
                        <span className="font-semibold text-sm text-[#0F172A]">{tpl.title}</span>
                        <div className="flex items-center gap-1 shrink-0">
                          {locked ? (
                            <>
                              <span
                                data-testid={`template-pro-badge-${tpl.id}`}
                                className="inline-flex items-center gap-1 text-[11px] font-extrabold px-2 py-0.5 rounded-full bg-[#C9A227]/20 text-[#8A6D0B] border border-[#C9A227]/40"
                              >
                                <Lock className="w-3 h-3" />
                                💎 Pro
                              </span>
                              {isPlatformAdmin && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-[#0F3D2E] text-white">
                                  Super Admin
                                </span>
                              )}
                            </>
                          ) : (
                            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#ECFDF5] text-[#0F3D2E]">
                              {tpl.badge}
                            </span>
                          )}
                        </div>
                      </div>
                      <p className="text-xs text-gray-500">{tpl.subtitle}</p>
                    </button>
                  );
                })}
              </div>
              {selectedTemplate === 'team_battle_4' && (
                <div className="mt-3 rounded-xl border border-[#C9A227]/50 bg-gradient-to-r from-[#0F3D2E] to-[#165B43] p-3.5 text-white flex flex-wrap items-center justify-between gap-2.5">
                  <div className="space-y-0.5">
                    <p className="text-xs font-extrabold text-[#FDE68A]">
                      🎄 Cấu hình chuẩn 5H Dawn Cup – Season 2: Christmas Edition
                    </p>
                    <p className="text-[11px] text-emerald-100/90">
                      12 đội × 4 VĐV (2 Nam – 2 Nữ) • 4 bảng A/B/C/D • Vòng bảng 3 nội dung / Knockout 4 nội dung • Chạm 11 không cách 2 • Hòa 2–2 xét HS điểm → Final Battle chạm 11 • 8 sân (6 chính + 2 dự phòng)
                    </p>
                  </div>
                  <button
                    type="button"
                    data-testid="load-5h-dawn-cup-preset-btn"
                    onClick={() => apply5hDawnCupPresetToCategory()}
                    className="min-h-[44px] px-3.5 rounded-xl bg-[#C9A227] hover:bg-[#d8b030] text-[#0F3D2E] text-xs font-extrabold shrink-0 transition"
                  >
                    ⚡ Nạp nhanh 5H Dawn Cup
                  </button>
                </div>
              )}
            </CardContent>
          </Card>

        <Card>
          <CardHeader>
            <CardTitle>Thông tin cơ bản</CardTitle>
            <CardDescription>Nhập tên giải đấu, thời gian và địa điểm tổ chức.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label>Hình thức tổ chức</Label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setOrganizerType('independent')}
                  className={`text-left p-3 rounded-xl border text-sm font-bold transition ${
                    organizerType === 'independent'
                      ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E] ring-1 ring-[#0F3D2E]'
                      : 'border-gray-200 bg-white text-gray-700 hover:border-gray-300'
                  }`}
                >
                  🏆 Giải độc lập (Tự tổ chức)
                  <span className="block mt-0.5 text-[11px] font-normal text-gray-500">
                    Không cần thuộc CLB nào
                  </span>
                </button>
                <button
                  type="button"
                  disabled={staffClubs.length === 0}
                  onClick={() => setOrganizerType('club')}
                  className={`text-left p-3 rounded-xl border text-sm font-bold transition ${
                    staffClubs.length === 0
                      ? 'border-gray-200 bg-gray-50 text-gray-400 cursor-not-allowed'
                      : organizerType === 'club'
                        ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E] ring-1 ring-[#0F3D2E]'
                        : 'border-gray-200 bg-white text-gray-700 hover:border-gray-300'
                  }`}
                >
                  🏟️ Tổ chức dưới tên CLB
                  <span className="block mt-0.5 text-[11px] font-normal text-gray-500">
                    {staffClubs.length > 0 ? `${staffClubs.length} CLB bạn có quyền BTC` : 'Bạn chưa là BTC của CLB nào'}
                  </span>
                </button>
              </div>

              {organizerType === 'independent' ? (
                <div className="pt-1">
                  <Input
                    value={organizerName}
                    onChange={(e) => setOrganizerName(e.target.value)}
                    placeholder="Tên đơn vị / BTC (VD: Nhóm Pickleball Thủ Đức)"
                  />
                </div>
              ) : (
                <div className="pt-1">
                  <select
                    value={selectedClubId}
                    onChange={(e) => setSelectedClubId(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-base"
                  >
                    {staffClubs.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="tour-name">Tên giải đấu *</Label>
              <Input
                id="tour-name"
                value={name}
                onChange={(e) => handleNameChange(e.target.value)}
                placeholder="VD: Giải Pickleball Thủ Đức Mở Rộng 2026"
                required
              />
            </div>

            <CollapsibleCard
              title="Tùy chọn nâng cao"
              subtitle={`Đường dẫn công khai: /register/${slug || 'ten-giai'}`}
            >
              <div className="space-y-2">
                <Label htmlFor="tour-slug">Slug URL công khai *</Label>
                <Input
                  id="tour-slug"
                  value={slug}
                  onChange={(e) => {
                    setSlugEdited(true);
                    setSlug(e.target.value);
                  }}
                  placeholder="giai-pickleball-thu-duc-2026"
                  required
                />
                <p className="text-xs text-slate-500">
                  Tự động tạo từ tên giải. Dùng cho link đăng ký `/register/{slug || '...'}` và bảng Live `/live/{slug || '...'}`.
                </p>
              </div>
            </CollapsibleCard>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="start-date">Ngày bắt đầu *</Label>
                <Input
                  id="start-date"
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="end-date">Ngày kết thúc (tùy chọn)</Label>
                <Input
                  id="end-date"
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="location">Địa điểm sân</Label>
              <Input
                id="location"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="VD: Cụm 6 sân Pickleball Thảo Điền, TP. Thủ Đức"
              />
            </div>

            <div className="flex justify-end pt-2">
              <Button
                type="button"
                onClick={() => setStep(2)}
                disabled={!name.trim() || !startDate}
                className="min-h-[48px] w-full sm:w-auto rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-bold px-5"
              >
                Tiếp theo: Nội dung thi đấu
                <ArrowRight className="w-4 h-4" />
              </Button>
            </div>
          </CardContent>
        </Card>
        </div>
      )}

      {/* Step 2 */}
      {step === 2 && (
        <div className="space-y-4">
          {categories.map((cat, idx) => {
            const cbCfg = cat.clubBattleConfig
              ? parseClubVsClubBattleConfig(cat.clubBattleConfig)
              : null;
            const isClubVsClub = Boolean(cbCfg?.enabled);
            const mlbCfg =
              !isClubVsClub && cat.teamBattleEnabled
                ? parseMlbMlpConfig(cat.teamBattleConfig)
                : null;
            const isMlbMlp = Boolean(mlbCfg?.enabled);
            const isTeamBattle4 = Boolean(
              !isClubVsClub &&
                !isMlbMlp &&
                cat.teamBattleEnabled &&
                cat.teamBattleConfig?.enabled,
            );
            const isRandomPartner8 = cat.format === 'random_partner_8';
            const isAnyTeamBattle = isMlbMlp || isTeamBattle4 || isClubVsClub;
            const isLegacySpecialFormat =
              !isAnyTeamBattle &&
              !isRandomPartner8 &&
              (cat.format === 'kings_court' ||
                cat.format === 'club_dual_meet' ||
                cat.format === 'team_round_robin');
            const showGroupSettings =
              !isClubVsClub && !isRandomPartner8 && cat.format === 'round_robin_knockout';

            const updateCbCfg = (nextCbCfg: ClubVsClubBattleConfig) => {
              updateCategory(cat.id, {
                clubBattleConfig: nextCbCfg,
              });
            };

            const updateMlbCfg = (
              nextCfg: MlbMlpConfig,
              patch: Partial<DraftCategory> = {},
            ) => {
              updateCategory(cat.id, {
                ...patch,
                teamBattleEnabled: true,
                teamBattleConfig: nextCfg,
              });
            };

            return (
              <Card key={cat.id}>
                <CardHeader className="pb-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle className="text-base">Nội dung #{idx + 1}</CardTitle>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        data-testid={`preset-5h-dawn-cup-btn-${idx}`}
                        onClick={() => apply5hDawnCupPresetToCategory(cat.id)}
                        className="inline-flex items-center gap-1.5 h-9 px-3 rounded-full bg-[#0F3D2E] hover:bg-[#165B43] text-[#FDE68A] text-xs font-bold shadow-xs transition shrink-0"
                      >
                        <span>🎄 Nạp mẫu 5H Dawn Cup</span>
                        {isFormatLockedForClub('team_battle_4') && (
                          <span className="rounded-full bg-[#C9A227] px-1.5 py-0.5 text-[10px] font-extrabold text-[#0F3D2E]">
                            💎 Pro
                          </span>
                        )}
                      </button>
                      {categories.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => removeCategory(cat.id)}
                          className="text-red-600 hover:text-red-700 hover:bg-red-50"
                        >
                          <Trash2 className="w-4 h-4" />
                          Xóa
                        </Button>
                      )}
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  {/* Thể thức: 1-tap Pills */}
                  <div className="space-y-2">
                    <Label>Thể thức</Label>
                    <div className="flex flex-wrap gap-2">
                      {(() => {
                        const lockedRr = isFormatLockedForClub('round_robin');
                        const lockedKo = isFormatLockedForClub('knockout');
                        const lockedRrKo = isFormatLockedForClub('rr_to_ko');
                        const lockedKc = isFormatLockedForClub('kings_court');
                        const lockedTb4 = isFormatLockedForClub('team_battle_4');
                        const lockedMlb = isFormatLockedForClub('mlb_mlp');
                        const lockedCb = isFormatLockedForClub('club_vs_club_battle');
                        const lockedRp8 = isFormatLockedForClub('americano');

                        const renderProBadge = (locked: boolean, key: TournamentFormatKey) =>
                          locked ? (
                            <span
                              data-testid={`format-pro-badge-${key}`}
                              className="inline-flex items-center gap-0.5 rounded-full bg-[#C9A227]/20 border border-[#C9A227]/40 px-1.5 py-0.5 text-[10px] font-extrabold text-[#8A6D0B]"
                            >
                              <Lock className="w-2.5 h-2.5" />
                              💎 Pro
                            </span>
                          ) : null;

                        return (
                          <>
                            <button
                              type="button"
                              data-testid="format-pill-round_robin"
                              onClick={() => {
                                if (!checkAndGateFormat('round_robin')) return;
                                updateCategory(cat.id, {
                                  format: 'round_robin',
                                  groupCount: 1,
                                  teamBattleEnabled: false,
                                  teamBattleConfig: null,
                                  clubBattleConfig: null,
                                });
                                setSelectedTemplate('internal_round_robin');
                              }}
                              className={`min-h-[44px] inline-flex items-center gap-1.5 px-3.5 rounded-xl border text-xs sm:text-sm font-bold transition ${
                                !isAnyTeamBattle && cat.format === 'round_robin'
                                  ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white shadow-xs'
                                  : lockedRr && !isPlatformAdmin
                                    ? 'border-amber-200 bg-amber-50/40 text-slate-700 hover:border-[#C9A227]'
                                    : 'border-slate-200 bg-white text-slate-700 hover:border-[#0F3D2E]/40 hover:bg-[#ECFDF5]/50'
                              }`}
                            >
                              <span>Vòng tròn (Round Robin)</span>
                              {renderProBadge(lockedRr, 'round_robin')}
                            </button>

                            <button
                              type="button"
                              data-testid="format-pill-knockout"
                              onClick={() => {
                                if (!checkAndGateFormat('knockout')) return;
                                updateCategory(cat.id, {
                                  format: 'knockout',
                                  groupCount: 1,
                                  teamBattleEnabled: false,
                                  teamBattleConfig: null,
                                  clubBattleConfig: null,
                                });
                              }}
                              className={`min-h-[44px] inline-flex items-center gap-1.5 px-3.5 rounded-xl border text-xs sm:text-sm font-bold transition ${
                                !isAnyTeamBattle && cat.format === 'knockout'
                                  ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white shadow-xs'
                                  : lockedKo && !isPlatformAdmin
                                    ? 'border-amber-200 bg-amber-50/40 text-slate-700 hover:border-[#C9A227]'
                                    : 'border-slate-200 bg-white text-slate-700 hover:border-[#0F3D2E]/40 hover:bg-[#ECFDF5]/50'
                              }`}
                            >
                              <span>Loại trực tiếp (KO)</span>
                              {renderProBadge(lockedKo, 'knockout')}
                            </button>

                            <button
                              type="button"
                              data-testid="format-pill-round_robin_knockout"
                              onClick={() => {
                                if (!checkAndGateFormat('rr_to_ko')) return;
                                updateCategory(cat.id, {
                                  format: 'round_robin_knockout',
                                  groupCount: GROUP_COUNT_OPTIONS.includes(cat.groupCount as 2 | 4 | 6 | 8)
                                    ? cat.groupCount
                                    : 2,
                                  advancingPerGroup: cat.advancingPerGroup || 2,
                                  teamBattleEnabled: false,
                                  teamBattleConfig: null,
                                  clubBattleConfig: null,
                                });
                                setSelectedTemplate('group_knockout');
                              }}
                              className={`min-h-[44px] inline-flex items-center gap-1.5 px-3.5 rounded-xl border text-xs sm:text-sm font-bold transition ${
                                !isAnyTeamBattle && cat.format === 'round_robin_knockout'
                                  ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white shadow-xs'
                                  : lockedRrKo && !isPlatformAdmin
                                    ? 'border-amber-200 bg-amber-50/40 text-slate-700 hover:border-[#C9A227]'
                                    : 'border-slate-200 bg-white text-slate-700 hover:border-[#0F3D2E]/40 hover:bg-[#ECFDF5]/50'
                              }`}
                            >
                              <span>Chia bảng → KO</span>
                              {renderProBadge(lockedRrKo, 'rr_to_ko')}
                            </button>

                            <button
                              type="button"
                              data-testid="format-pill-kings_court"
                              onClick={() => {
                                if (!checkAndGateFormat('kings_court')) return;
                                updateCategory(cat.id, {
                                  name:
                                    cat.name === 'Đôi Nam Phong Trào' || !cat.name.trim()
                                      ? "Vua Sân King's Court"
                                      : cat.name,
                                  format: 'kings_court',
                                  groupCount: 1,
                                  pointsToWin: 11,
                                  mustWinByTwo: false,
                                  maxPoints: 11,
                                  gamesPerMatch: 1,
                                  teamFormationMode: 'random_draw',
                                  rrVariant: 'random_partner',
                                  teamBattleEnabled: false,
                                  teamBattleConfig: null,
                                  clubBattleConfig: null,
                                });
                                setSelectedTemplate('kings_court');
                              }}
                              className={`min-h-[44px] inline-flex items-center gap-1.5 px-3.5 rounded-xl border text-xs sm:text-sm font-bold transition ${
                                !isAnyTeamBattle && cat.format === 'kings_court'
                                  ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white shadow-xs'
                                  : lockedKc && !isPlatformAdmin
                                    ? 'border-amber-200 bg-amber-50/40 text-slate-700 hover:border-[#C9A227]'
                                    : 'border-slate-200 bg-white text-slate-700 hover:border-[#0F3D2E]/40 hover:bg-[#ECFDF5]/50'
                              }`}
                            >
                              <span>👑 Vua sân (King&apos;s Court)</span>
                              {renderProBadge(lockedKc, 'kings_court')}
                            </button>

                            <button
                              type="button"
                              data-testid="format-pill-team_battle_4"
                              onClick={() => {
                                if (!checkAndGateFormat('team_battle_4')) return;
                                updateCategory(cat.id, {
                                  format: 'round_robin_knockout',
                                  type: 'mixed_doubles',
                                  groupCount:
                                    isTeamBattle4 &&
                                    GROUP_COUNT_OPTIONS.includes(cat.groupCount as 2 | 4 | 6 | 8)
                                      ? cat.groupCount
                                      : 4,
                                  advancingPerGroup: 2,
                                  pointsToWin: 11,
                                  mustWinByTwo: false,
                                  maxPoints: 11,
                                  gamesPerMatch: 1,
                                  tieBreakerMode: 'head_to_head_first',
                                  teamFormationMode: 'self_register',
                                  rrVariant: 'choose_partner',
                                  enforceBlacklist: false,
                                  teamBattleEnabled: true,
                                  teamBattleConfig: {
                                    ...DEFAULT_5H_DAWN_CUP_TEAM_BATTLE_CONFIG,
                                    enabled: true,
                                  },
                                  clubBattleConfig: null,
                                });
                                setSelectedTemplate('team_battle_4');
                                const targetCourts =
                                  maxCourtsLimit !== null && 8 > maxCourtsLimit ? maxCourtsLimit : 8;
                                if (courtCount < targetCourts) {
                                  handleCourtCountChange(targetCourts);
                                }
                              }}
                              className={`min-h-[44px] inline-flex items-center gap-1.5 px-3.5 rounded-xl border text-xs sm:text-sm font-bold transition ${
                                isTeamBattle4
                                  ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white shadow-xs'
                                  : lockedTb4 && !isPlatformAdmin
                                    ? 'border-amber-200 bg-amber-50/40 text-slate-700 hover:border-[#C9A227]'
                                    : 'border-slate-200 bg-white text-slate-700 hover:border-[#0F3D2E]/40 hover:bg-[#ECFDF5]/50'
                              }`}
                            >
                              <span>⚔️ Đồng đội 4 VĐV</span>
                              {renderProBadge(lockedTb4, 'team_battle_4')}
                            </button>

                            <button
                              type="button"
                              data-testid="format-pill-mlb_mlp"
                              onClick={() => {
                                if (!checkAndGateFormat('mlb_mlp')) return;
                                const freshMlb = parseMlbMlpConfig(DEFAULT_MLB_MLP_PRO_CONFIG)!;
                                updateCategory(cat.id, {
                                  name:
                                    cat.name === 'Đôi Nam Phong Trào' || !cat.name.trim()
                                      ? 'Đồng Đội MLB / MLP (4–6 VĐV)'
                                      : cat.name,
                                  format: 'round_robin_knockout',
                                  type: 'mixed_doubles',
                                  groupCount: 2,
                                  advancingPerGroup: 2,
                                  pointsToWin: 11,
                                  mustWinByTwo: true,
                                  maxPoints: null,
                                  gamesPerMatch: 1,
                                  winPoints: 3,
                                  tieBreakerMode: 'head_to_head_first',
                                  teamFormationMode: 'self_register',
                                  rrVariant: 'choose_partner',
                                  enforceBlacklist: false,
                                  teamBattleEnabled: true,
                                  teamBattleConfig: freshMlb,
                                  clubBattleConfig: null,
                                });
                                setSelectedTemplate('mlb_mlp');
                              }}
                              className={`min-h-[44px] inline-flex items-center gap-1.5 px-3.5 rounded-xl border text-xs sm:text-sm font-bold transition ${
                                isMlbMlp
                                  ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white shadow-xs'
                                  : lockedMlb && !isPlatformAdmin
                                    ? 'border-amber-200 bg-amber-50/40 text-slate-700 hover:border-[#C9A227]'
                                    : 'border-slate-200 bg-white text-slate-700 hover:border-[#0F3D2E]/40 hover:bg-[#ECFDF5]/50'
                              }`}
                            >
                              <span>🏆 MLB / MLP Team Format</span>
                              {renderProBadge(lockedMlb, 'mlb_mlp')}
                            </button>

                            <button
                              type="button"
                              data-testid="format-pill-club_vs_club_battle"
                              onClick={() => {
                                if (!checkAndGateFormat('club_vs_club_battle')) return;
                                updateCategory(cat.id, {
                                  name:
                                    cat.name === 'Đôi Nam Phong Trào' || !cat.name.trim()
                                      ? 'Giao Lưu 2 CLB + Team Battle 75đ'
                                      : cat.name,
                                  format: 'club_dual_meet',
                                  type: 'mixed_doubles',
                                  groupCount: 1,
                                  pointsToWin: 11,
                                  mustWinByTwo: false,
                                  maxPoints: 11,
                                  gamesPerMatch: 1,
                                  winPoints: 1,
                                  teamFormationMode: 'self_register',
                                  rrVariant: 'choose_partner',
                                  enforceBlacklist: false,
                                  teamBattleEnabled: false,
                                  teamBattleConfig: null,
                                  clubBattleConfig: { ...DEFAULT_CLUB_VS_CLUB_BATTLE_CONFIG },
                                });
                                setSelectedTemplate('club_dual_meet');
                              }}
                              className={`min-h-[44px] inline-flex items-center gap-1.5 px-3.5 rounded-xl border text-xs sm:text-sm font-bold transition ${
                                isClubVsClub
                                  ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white shadow-xs'
                                  : lockedCb && !isPlatformAdmin
                                    ? 'border-amber-200 bg-amber-50/40 text-slate-700 hover:border-[#C9A227]'
                                    : 'border-slate-200 bg-white text-slate-700 hover:border-[#0F3D2E]/40 hover:bg-[#ECFDF5]/50'
                              }`}
                            >
                              <span>⚔️ Giao lưu 2 CLB + Team Battle (31 trận + Rally 75đ)</span>
                              {renderProBadge(lockedCb, 'club_vs_club_battle')}
                            </button>

                            <button
                              type="button"
                              data-testid="format-pill-random_partner_8"
                              onClick={() => {
                                if (!checkAndGateFormat('americano')) return;
                                updateCategory(cat.id, {
                                  name:
                                    cat.name === 'Đôi Nam Phong Trào' || !cat.name.trim()
                                      ? 'Xoay Vòng 8 VĐV (Random Partner)'
                                      : cat.name,
                                  format: 'random_partner_8',
                                  type: 'mixed_doubles',
                                  groupCount: 1,
                                  pointsToWin: 11,
                                  mustWinByTwo: false,
                                  maxPoints: 11,
                                  gamesPerMatch: 1,
                                  scoringMode: 'side_out',
                                  winPoints: 1,
                                  teamFormationMode: 'random_draw',
                                  rrVariant: 'random_partner',
                                  enforceBlacklist: false,
                                  teamBattleEnabled: false,
                                  teamBattleConfig: null,
                                  clubBattleConfig: null,
                                });
                                setSelectedTemplate('random_partner_8');
                                if (courtCount < 2) {
                                  handleCourtCountChange(2);
                                }
                              }}
                              className={`min-h-[44px] inline-flex items-center gap-1.5 px-3.5 rounded-xl border text-xs sm:text-sm font-bold transition ${
                                isRandomPartner8
                                  ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white shadow-xs'
                                  : lockedRp8 && !isPlatformAdmin
                                    ? 'border-amber-200 bg-amber-50/40 text-slate-700 hover:border-[#C9A227]'
                                    : 'border-slate-200 bg-white text-slate-700 hover:border-[#0F3D2E]/40 hover:bg-[#ECFDF5]/50'
                              }`}
                            >
                              <span>🔄 Xoay Vòng Đồng Đội (Americano / 8 VĐV)</span>
                              {renderProBadge(lockedRp8, 'americano')}
                            </button>
                          </>
                        );
                      })()}

                      {isLegacySpecialFormat && cat.format !== 'kings_court' && (
                        <button
                          type="button"
                          className="min-h-[44px] px-3.5 rounded-xl border border-[#0F3D2E] bg-[#0F3D2E] text-white text-xs sm:text-sm font-bold shadow-xs transition"
                        >
                          {FORMAT_LABELS[cat.format]}
                        </button>
                      )}
                    </div>

                    {isTeamBattle4 && (
                      <div
                        data-testid="team-battle-summary-card"
                        className="rounded-xl border border-[#0F3D2E]/20 bg-[#ECFDF5] p-3 text-sm text-[#0F3D2E] font-medium leading-relaxed"
                      >
                        4 VĐV/đội (2 Nam – 2 Nữ) • Vòng bảng 3 ND (Nam, Nữ, Nam Nữ) • Knockout 4 ND (Hòa 2–2: Hiệu số → Final Battle chạm 11)
                      </div>
                    )}

                    {isRandomPartner8 && (
                      <div
                        data-testid="rp8-summary-card"
                        className="rounded-xl border border-[#0F3D2E]/20 bg-[#ECFDF5] p-3 text-sm text-[#0F3D2E] font-medium space-y-2"
                      >
                        <p className="font-bold">
                          🔄 8 VĐV (A–H) • 2 Sân • 7 Vòng (14 Trận) — Mỗi VĐV đánh 7 trận với 7 đồng đội khác nhau • Bảng xếp hạng cá nhân
                        </p>
                        <div className="space-y-1">
                          <Label className="text-xs font-bold text-[#0F3D2E]">
                            Kiểu tính điểm
                          </Label>
                          <div className="grid grid-cols-2 gap-1 rounded-xl bg-white/80 p-1 border border-[#0F3D2E]/15">
                            <button
                              type="button"
                              data-testid="rp8-scoring-sideout"
                              onClick={() => updateCategory(cat.id, { scoringMode: 'side_out' })}
                              className={`h-9 rounded-lg text-xs font-bold transition ${
                                cat.scoringMode !== 'rally'
                                  ? 'bg-[#0F3D2E] text-white shadow-xs'
                                  : 'text-slate-600'
                              }`}
                            >
                              Quốc tế (Side-out)
                            </button>
                            <button
                              type="button"
                              data-testid="rp8-scoring-rally"
                              onClick={() => updateCategory(cat.id, { scoringMode: 'rally' })}
                              className={`h-9 rounded-lg text-xs font-bold transition ${
                                cat.scoringMode === 'rally'
                                  ? 'bg-[#0F3D2E] text-white shadow-xs'
                                  : 'text-slate-600'
                              }`}
                            >
                              Rally Scoring
                            </button>
                          </div>
                        </div>

                        <div className="pt-2 border-t border-[#0F3D2E]/15">
                          <RankingModeSelector
                            testIdPrefix="wizard-ranking-mode"
                            value={cat.individualRankingMode ?? DEFAULT_ROTATING_RANKING_MODE}
                            onChange={(mode) =>
                              updateCategory(cat.id, { individualRankingMode: mode })
                            }
                          />
                        </div>
                      </div>
                    )}

                    {isClubVsClub && cbCfg && (
                      <ClubBattleConfigEditor
                        value={cbCfg}
                        onChange={updateCbCfg}
                      />
                    )}

                    {isMlbMlp && mlbCfg && (
                      <div
                        data-testid="mlb-mlp-config-panel"
                        className="rounded-2xl border border-[#0F3D2E]/20 bg-[#ECFDF5]/70 p-3.5 space-y-3"
                      >
                        {/* 1. Quy mô đội hình */}
                        <div className="space-y-1.5">
                          <Label className="text-xs font-bold text-[#0F3D2E]">
                            Quy mô đội hình
                          </Label>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <button
                              type="button"
                              data-testid="mlb-roster-pro-pill"
                              onClick={() =>
                                updateMlbCfg({
                                  ...mlbCfg,
                                  ...DEFAULT_MLB_MLP_PRO_CONFIG,
                                  stage_structure: mlbCfg.stage_structure,
                                  sub_matches: mlbCfg.sub_matches,
                                })
                              }
                              className={`min-h-[44px] px-3 rounded-xl border text-xs font-extrabold transition ${
                                mlbCfg.roster_mode === 'pro_4_to_6'
                                  ? 'border-[#0F3D2E] bg-[#0F3D2E] text-[#FDE68A] shadow-xs'
                                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              ⭐ Chuyên nghiệp (4–6 VĐV)
                            </button>
                            <button
                              type="button"
                              data-testid="mlb-roster-std4-pill"
                              onClick={() =>
                                updateMlbCfg({
                                  ...mlbCfg,
                                  ...DEFAULT_MLB_MLP_STANDARD_4_CONFIG,
                                  stage_structure: mlbCfg.stage_structure,
                                  sub_matches: mlbCfg.sub_matches,
                                })
                              }
                              className={`min-h-[44px] px-3 rounded-xl border text-xs font-extrabold transition ${
                                mlbCfg.roster_mode === 'standard_4'
                                  ? 'border-[#0F3D2E] bg-[#0F3D2E] text-[#FDE68A] shadow-xs'
                                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              Gọn (4 VĐV)
                            </button>
                          </div>
                        </div>

                        {/* 2. Cấu trúc giải */}
                        <div className="space-y-1.5">
                          <Label className="text-xs font-bold text-[#0F3D2E]">
                            Cấu trúc giải
                          </Label>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <button
                              type="button"
                              data-testid="mlb-stage-playoffs-pill"
                              onClick={() =>
                                updateMlbCfg(
                                  { ...mlbCfg, stage_structure: 'group_to_playoffs' },
                                  {
                                    format: 'round_robin_knockout',
                                    groupCount: cat.groupCount === 4 ? 4 : 2,
                                    advancingPerGroup: cat.advancingPerGroup || 2,
                                  },
                                )
                              }
                              className={`min-h-[44px] px-3 rounded-xl border text-xs font-extrabold transition ${
                                mlbCfg.stage_structure === 'group_to_playoffs'
                                  ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white shadow-xs'
                                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              Chia bảng → Playoffs
                            </button>
                            <button
                              type="button"
                              data-testid="mlb-stage-rr-pill"
                              onClick={() =>
                                updateMlbCfg(
                                  { ...mlbCfg, stage_structure: 'round_robin' },
                                  {
                                    format: 'round_robin',
                                    groupCount: 1,
                                  },
                                )
                              }
                              className={`min-h-[44px] px-3 rounded-xl border text-xs font-extrabold transition ${
                                mlbCfg.stage_structure === 'round_robin'
                                  ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white shadow-xs'
                                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              Vòng tròn tính điểm 3-2-1-0
                            </button>
                          </div>
                        </div>

                        {/* 3. Luật 4 trận đôi */}
                        <div className="space-y-1.5">
                          <Label className="text-xs font-bold text-[#0F3D2E]">
                            Luật 4 trận đôi (WD, MD, XD1, XD2)
                          </Label>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <button
                              type="button"
                              data-testid="mlb-doubles-winby2-pill"
                              onClick={() =>
                                updateMlbCfg(
                                  {
                                    ...mlbCfg,
                                    sub_matches: mlbCfg.sub_matches.map((sm) => ({
                                      ...sm,
                                      win_by_two: true,
                                    })),
                                  },
                                  { mustWinByTwo: true, pointsToWin: 11 },
                                )
                              }
                              className={`min-h-[44px] px-3 rounded-xl border text-xs font-extrabold transition ${
                                mlbCfg.sub_matches[0]?.win_by_two !== false
                                  ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white shadow-xs'
                                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              Quốc tế • Chạm 11 (Cách 2)
                            </button>
                            <button
                              type="button"
                              data-testid="mlb-doubles-touch11-pill"
                              onClick={() =>
                                updateMlbCfg(
                                  {
                                    ...mlbCfg,
                                    sub_matches: mlbCfg.sub_matches.map((sm) => ({
                                      ...sm,
                                      win_by_two: false,
                                      cap_score: null,
                                    })),
                                  },
                                  { mustWinByTwo: false, pointsToWin: 11, maxPoints: 11 },
                                )
                              }
                              className={`min-h-[44px] px-3 rounded-xl border text-xs font-extrabold transition ${
                                mlbCfg.sub_matches[0]?.win_by_two === false
                                  ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white shadow-xs'
                                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              Chạm 11 (Không cách 2)
                            </button>
                          </div>

                          {mlbCfg.sub_matches[0]?.win_by_two !== false && (
                            <div className="flex items-center gap-2 pt-1">
                              <span className="text-[11px] font-bold text-[#0F3D2E]">
                                Điểm trần (Cap):
                              </span>
                              {([null, 13, 15] as const).map((cap) => {
                                const active = (mlbCfg.sub_matches[0]?.cap_score ?? null) === cap;
                                return (
                                  <button
                                    key={cap ?? 'none'}
                                    type="button"
                                    data-testid={`mlb-cap-pill-${cap ?? 'none'}`}
                                    onClick={() =>
                                      updateMlbCfg(
                                        {
                                          ...mlbCfg,
                                          sub_matches: mlbCfg.sub_matches.map((sm) => ({
                                            ...sm,
                                            cap_score: cap,
                                          })),
                                        },
                                        { maxPoints: cap },
                                      )
                                    }
                                    className={`min-h-[34px] px-3 rounded-lg border text-xs font-bold transition ${
                                      active
                                        ? 'border-[#C9A227] bg-[#C9A227] text-[#0F3D2E]'
                                        : 'border-slate-200 bg-white text-slate-600'
                                    }`}
                                  >
                                    {cap === null ? 'Không' : `${cap}đ`}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>

                        {/* Tóm tắt trực quan 3 dòng */}
                        <div className="rounded-xl bg-white border border-[#0F3D2E]/15 p-3 text-xs text-[#0F3D2E] space-y-1 font-semibold">
                          <p>
                            ✓ Đội hình{' '}
                            {mlbCfg.roster_mode === 'pro_4_to_6'
                              ? '4–6 VĐV (2–3 Nam, 2–3 Nữ)'
                              : '4 VĐV (2 Nam, 2 Nữ)'}{' '}
                            • Tối đa 2 trận đôi/VĐV
                          </p>
                          <p>
                            ✓ 4 trận đôi (WD, MD, XD1, XD2) • Hòa 2–2 đánh DREAMBREAKER™ đơn luân phiên 4 điểm chạm 21
                          </p>
                          <p>
                            ✓ BXH chuẩn 3 – 2 – 1 – 0 (Thắng thường 3đ • Thắng DB 2đ • Thua DB 1đ)
                          </p>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Tên nội dung & Thể loại (ẩn Thể loại khi chọn Đồng đội hoặc Xoay vòng 8) */}
                  <div
                    className={
                      isAnyTeamBattle || isRandomPartner8
                        ? 'grid grid-cols-1 gap-4'
                        : 'grid grid-cols-1 sm:grid-cols-2 gap-4'
                    }
                  >
                    <div className="space-y-1.5">
                      <Label>Tên nội dung *</Label>
                      <Input
                        data-testid={`category-name-input-${idx}`}
                        className={STEP2_INPUT_CLASS}
                        value={cat.name}
                        onChange={(e) => updateCategory(cat.id, { name: e.target.value })}
                        placeholder="VD: Đôi Nam Trình 5.5"
                      />
                    </div>

                    {!isAnyTeamBattle && !isRandomPartner8 && (
                      <div className="space-y-1.5">
                        <Label>Thể loại</Label>
                        <select
                          data-testid="category-type-select"
                          value={cat.type}
                          onChange={(e) =>
                            updateCategory(cat.id, {
                              type: e.target.value as DraftCategory['type'],
                            })
                          }
                          className={STEP2_SELECT_CLASS}
                        >
                          {Object.entries(CATEGORY_TYPE_LABELS).map(([k, v]) => (
                            <option key={k} value={k}>
                              {v}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>

                  {/* Số bảng & Đội đi tiếp (chỉ hiện với Chia bảng → KO hoặc Đồng đội 4 VĐV) */}
                  {showGroupSettings && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="space-y-1.5">
                        <Label>Số bảng</Label>
                        <div data-testid="group-count-pills" className="grid grid-cols-4 gap-2">
                          {GROUP_COUNT_OPTIONS.map((n) => {
                            const active = cat.groupCount === n;
                            return (
                              <button
                                key={n}
                                type="button"
                                data-testid={`group-count-pill-${n}`}
                                onClick={() => updateCategory(cat.id, { groupCount: n })}
                                className={`h-11 rounded-xl border text-sm font-bold tabular-nums transition ${
                                  active
                                    ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white shadow-xs'
                                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                                }`}
                              >
                                {n}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <Label>Đội đi tiếp / bảng</Label>
                        <Input
                          type="number"
                          min={1}
                          max={8}
                          className={STEP2_INPUT_CLASS}
                          value={cat.advancingPerGroup}
                          onChange={(e) =>
                            updateCategory(cat.id, {
                              advancingPerGroup: Number(e.target.value) || 2,
                            })
                          }
                        />
                      </div>
                    </div>
                  )}

                  {/* Luật điểm: 3 Segmented Pills gọn gàng (ẩn khi MLB/MLP vì đã có cụm pill riêng) */}
                  {!isMlbMlp && (
                  <div className="pt-3 border-t border-slate-100 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <Label className="text-xs">Mốc điểm</Label>
                        <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1">
                          {([11, 15, 21] as const).map((pts) => {
                            const active = cat.pointsToWin === pts;
                            return (
                              <button
                                key={pts}
                                type="button"
                                data-testid={`points-pill-${pts}`}
                                onClick={() =>
                                  updateCategory(cat.id, {
                                    pointsToWin: pts,
                                    maxPoints: cat.mustWinByTwo ? null : pts,
                                  })
                                }
                                className={`h-9 rounded-lg text-xs font-bold transition ${
                                  active
                                    ? 'bg-[#0F3D2E] text-white shadow-xs'
                                    : 'text-slate-600 hover:text-[#0F3D2E]'
                                }`}
                              >
                                {pts} điểm
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <Label className="text-xs">Số set</Label>
                        <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
                          {([1, 3] as const).map((sets) => {
                            const active = cat.gamesPerMatch === sets;
                            return (
                              <button
                                key={sets}
                                type="button"
                                data-testid={`sets-pill-${sets}`}
                                onClick={() => updateCategory(cat.id, { gamesPerMatch: sets })}
                                className={`h-9 rounded-lg text-xs font-bold transition ${
                                  active
                                    ? 'bg-[#0F3D2E] text-white shadow-xs'
                                    : 'text-slate-600 hover:text-[#0F3D2E]'
                                }`}
                              >
                                {sets} set ({sets === 1 ? 'BO1' : 'BO3'})
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs">Cách biệt 2 điểm</Label>
                      <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
                        <button
                          type="button"
                          data-testid="win-by-two-pill-no"
                          onClick={() =>
                            updateCategory(cat.id, {
                              mustWinByTwo: false,
                              maxPoints: cat.pointsToWin,
                            })
                          }
                          className={`h-9 rounded-lg text-xs font-bold transition ${
                            !cat.mustWinByTwo
                              ? 'bg-[#0F3D2E] text-white shadow-xs'
                              : 'text-slate-600 hover:text-[#0F3D2E]'
                          }`}
                        >
                          Không (Chạm điểm)
                        </button>
                        <button
                          type="button"
                          data-testid="win-by-two-pill-yes"
                          onClick={() =>
                            updateCategory(cat.id, {
                              mustWinByTwo: true,
                              maxPoints: null,
                            })
                          }
                          className={`h-9 rounded-lg text-xs font-bold transition ${
                            cat.mustWinByTwo
                              ? 'bg-[#0F3D2E] text-white shadow-xs'
                              : 'text-slate-600 hover:text-[#0F3D2E]'
                          }`}
                        >
                          Có (Win by 2)
                        </button>
                      </div>
                    </div>
                  </div>
                  )}

                  <CollapsibleCard
                    title="Tùy chọn nâng cao (Bỏ cuộc, BXH & tie-breaker)"
                    subtitle={`${cat.walkoverPolicy === 'remove_results' ? 'Hủy toàn bộ KQ' : `Thua trắng ${cat.pointsToWin}-0`} • ${cat.winPoints}đ/thắng • ${cat.tieBreakerMode === 'head_to_head_first' ? 'Ưu tiên đối đầu' : 'Ưu tiên hiệu số'}`}
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <Label className="text-xs">Xử lý bỏ cuộc</Label>
                        <select
                          value={cat.walkoverPolicy}
                          onChange={(e) =>
                            updateCategory(cat.id, {
                              walkoverPolicy: e.target.value as 'default_score' | 'remove_results',
                            })
                          }
                          className={STEP2_SELECT_CLASS}
                        >
                          <option value="default_score">Thua trắng (11-0)</option>
                          <option value="remove_results">Hủy toàn bộ KQ</option>
                        </select>
                      </div>

                      <div className="space-y-1.5">
                        <Label className="text-xs">Điểm / trận thắng (BXH)</Label>
                        <select
                          value={cat.winPoints}
                          onChange={(e) =>
                            updateCategory(cat.id, {
                              winPoints: Number(e.target.value) as 1 | 2 | 3,
                            })
                          }
                          className={STEP2_SELECT_CLASS}
                        >
                          <option value={1}>1 điểm / thắng (Mặc định)</option>
                          <option value={2}>2 điểm / thắng</option>
                          <option value={3}>3 điểm / thắng</option>
                        </select>
                      </div>

                      <div className="space-y-1.5 sm:col-span-2">
                        <Label className="text-xs">Thứ tự phân định khi bằng điểm</Label>
                        <select
                          value={cat.tieBreakerMode}
                          onChange={(e) =>
                            updateCategory(cat.id, {
                              tieBreakerMode: e.target.value as
                                | 'point_diff_first'
                                | 'head_to_head_first',
                            })
                          }
                          className={STEP2_SELECT_CLASS}
                        >
                          <option value="point_diff_first">
                            Hiệu số điểm → Đối đầu → Tổng điểm (Mặc định)
                          </option>
                          <option value="head_to_head_first">
                            Đối đầu trực tiếp (Mini-table) → Hiệu số → Tổng điểm
                          </option>
                        </select>
                      </div>
                    </div>
                  </CollapsibleCard>

                  {/* Hình thức lập đội Round Robin — 3 Radio Cards trực quan */}
                  {cat.format === 'round_robin' && !isMlbMlp && (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/30 p-3.5 space-y-3">
                      <Label className="text-xs font-bold uppercase tracking-wide text-[#0F3D2E] block">
                        Hình thức lập đội Round Robin
                      </Label>

                      <div className="grid grid-cols-1 gap-2.5">
                        {/* Card 1: Random Partner */}
                        <button
                          type="button"
                          onClick={() =>
                            updateCategory(cat.id, {
                              rrVariant: 'random_partner',
                              teamFormationMode: 'random_draw',
                            })
                          }
                          className={`w-full text-left p-3 rounded-xl border-2 transition-all ${
                            cat.rrVariant === 'random_partner'
                              ? 'border-[#0F3D2E] bg-white shadow-xs'
                              : 'border-slate-200 bg-white/70 hover:border-emerald-300'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <p className="text-sm font-bold text-[#0F3D2E]">
                                🎲 Random Partner
                              </p>
                              <p className="text-xs text-slate-600 mt-0.5">
                                VĐV đăng ký cá nhân. BTC chốt danh sách và bấm quay ghép cặp ngẫu nhiên trực tiếp.
                              </p>
                            </div>
                            <span
                              className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 mt-0.5 ${
                                cat.rrVariant === 'random_partner'
                                  ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                                  : 'border-slate-300'
                              }`}
                            >
                              {cat.rrVariant === 'random_partner' && <Check className="w-3 h-3" />}
                            </span>
                          </div>
                        </button>

                        {/* Card 2: Được đăng ký chọn Partner */}
                        <button
                          type="button"
                          onClick={() =>
                            updateCategory(cat.id, {
                              rrVariant: 'choose_partner',
                              teamFormationMode: 'self_register',
                              enforceBlacklist: false,
                            })
                          }
                          className={`w-full text-left p-3 rounded-xl border-2 transition-all ${
                            cat.rrVariant === 'choose_partner'
                              ? 'border-[#0F3D2E] bg-white shadow-xs'
                              : 'border-slate-200 bg-white/70 hover:border-emerald-300'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <p className="text-sm font-bold text-[#0F3D2E]">
                                🤝 Được đăng ký chọn Partner
                              </p>
                              <p className="text-xs text-slate-600 mt-0.5">
                                VĐV tự chọn đồng đội ngay trên form đăng ký. Không giới hạn ghép cặp cũ.
                              </p>
                            </div>
                            <span
                              className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 mt-0.5 ${
                                cat.rrVariant === 'choose_partner'
                                  ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                                  : 'border-slate-300'
                              }`}
                            >
                              {cat.rrVariant === 'choose_partner' && <Check className="w-3 h-3" />}
                            </span>
                          </div>
                        </button>

                        {/* Card 3: Được đăng ký chọn Partner (Blacklist Top 3) */}
                        <button
                          type="button"
                          onClick={() =>
                            updateCategory(cat.id, {
                              rrVariant: 'choose_partner_blacklist',
                              teamFormationMode: 'self_register',
                              enforceBlacklist: true,
                              blacklistSeriesKey:
                                cat.blacklistSeriesKey || clubSeriesList[0]?.series_key || '',
                            })
                          }
                          className={`w-full text-left p-3 rounded-xl border-2 transition-all ${
                            cat.rrVariant === 'choose_partner_blacklist'
                              ? 'border-[#C9A227] bg-white shadow-xs'
                              : 'border-slate-200 bg-white/70 hover:border-amber-300'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <p className="text-sm font-bold text-[#0F3D2E]">
                                🚫 Được đăng ký chọn Partner (Blacklist Top 3)
                              </p>
                              <p className="text-xs text-slate-600 mt-0.5">
                                VĐV tự chọn đồng đội, nhưng tự động khóa các cặp từng đạt Top 3 ở các mùa trước.
                              </p>
                            </div>
                            <span
                              className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 mt-0.5 ${
                                cat.rrVariant === 'choose_partner_blacklist'
                                  ? 'border-[#C9A227] bg-[#C9A227] text-white'
                                  : 'border-slate-300'
                              }`}
                            >
                              {cat.rrVariant === 'choose_partner_blacklist' && (
                                <Check className="w-3 h-3" />
                              )}
                            </span>
                          </div>
                        </button>
                      </div>

                      {/* Tùy chọn phụ cho Card 1: Random Partner */}
                      {cat.rrVariant === 'random_partner' && (
                        <div className="pt-2 border-t border-emerald-200/70 space-y-2">
                          <label className="flex items-center gap-2 text-xs font-semibold text-[#0F3D2E] cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={cat.enforceBlacklist}
                              onChange={(e) =>
                                updateCategory(cat.id, {
                                  enforceBlacklist: e.target.checked,
                                  blacklistSeriesKey:
                                    cat.blacklistSeriesKey || clubSeriesList[0]?.series_key || '',
                                })
                              }
                              className="h-4 w-4 rounded border-gray-300 text-[#0F3D2E]"
                            />
                            Áp dụng thêm Blacklist Top 3 khi quay ngẫu nhiên
                          </label>
                        </div>
                      )}

                      {/* Chọn chuỗi Blacklist (cho Card 3 hoặc Card 1 khi bật Blacklist phụ) */}
                      {(cat.rrVariant === 'choose_partner_blacklist' ||
                        (cat.rrVariant === 'random_partner' && cat.enforceBlacklist)) && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-emerald-200/70">
                          <div className="space-y-1 sm:col-span-2">
                            <Label className="text-xs font-semibold text-[#0F3D2E]">
                              Chuỗi mùa giải áp dụng Blacklist *
                            </Label>
                            {clubSeriesList.length > 0 && (
                              <div className="flex flex-wrap gap-1.5 pb-1">
                                {clubSeriesList.map((s) => (
                                  <button
                                    key={s.series_key}
                                    type="button"
                                    onClick={() =>
                                      updateCategory(cat.id, { blacklistSeriesKey: s.series_key })
                                    }
                                    className={`px-2.5 py-1 rounded-full text-xs font-semibold border transition-colors ${
                                      cat.blacklistSeriesKey === s.series_key
                                        ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                                        : 'bg-white text-[#0F3D2E] border-amber-300 hover:bg-amber-50'
                                    }`}
                                  >
                                    {s.series_key} ({s.active_count} cặp từ Mùa {s.min_season_order}–{s.max_season_order})
                                  </button>
                                ))}
                              </div>
                            )}
                            <Input
                              value={cat.blacklistSeriesKey}
                              onChange={(e) =>
                                updateCategory(cat.id, { blacklistSeriesKey: e.target.value })
                              }
                              placeholder="vd: gay-som-round-robin"
                              className={`${STEP2_INPUT_CLASS} bg-white`}
                            />
                          </div>

                          {cat.rrVariant === 'random_partner' && (
                            <div className="space-y-1 sm:col-span-2">
                              <Label className="text-xs">Chính sách xử lý khi bế tắc (Deadlock)</Label>
                              <select
                                value={cat.deadlockFallbackPolicy}
                                onChange={(e) =>
                                  updateCategory(cat.id, {
                                    deadlockFallbackPolicy: e.target.value as
                                      | 'block_and_ask'
                                      | 'relax_oldest_season'
                                      | 'allow_open_pair',
                                  })
                                }
                                className={STEP2_SELECT_CLASS}
                              >
                                <option value="block_and_ask">Chặn và hỏi BTC (Mặc định)</option>
                                <option value="relax_oldest_season">Tự động nới từ mùa cũ nhất</option>
                                <option value="allow_open_pair">Cho phép ghép tự do phần dư</option>
                              </select>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}

          <Button type="button" variant="outline" onClick={addCategory} className="w-full">
            <Plus className="w-4 h-4" />
            Thêm nội dung thi đấu
          </Button>

          <div className="flex justify-between pt-2">
            <Button type="button" variant="outline" onClick={() => setStep(1)}>
              <ArrowLeft className="w-4 h-4" />
              Quay lại
            </Button>
            <Button
              type="button"
              onClick={() => setStep(3)}
              disabled={categories.some((c) => !c.name.trim())}
            >
              Tiếp theo: Sân thi đấu
              <ArrowRight className="w-4 h-4" />
            </Button>
          </div>
        </div>
      )}

      {/* Step 3 */}
      {step === 3 && (
        <Card>
          <CardHeader>
            <CardTitle>Sân thi đấu & Xác nhận</CardTitle>
            <CardDescription>
              Thiết lập số lượng và tên các sân để phục vụ xếp lịch thi đấu.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            {/* Stepper + Quick Presets */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label className="text-sm font-semibold text-slate-800">Số lượng sân *</Label>
                {maxCourtsLimit !== null && (
                  <span
                    className={`text-xs font-bold px-2.5 py-0.5 rounded-full border tabular-nums ${
                      courtCount > maxCourtsLimit
                        ? 'border-rose-200 bg-rose-50 text-[#C81E3A]'
                        : 'border-emerald-200 bg-emerald-50 text-[#0F3D2E]'
                    }`}
                  >
                    Tối đa {maxCourtsLimit} sân/giải (Gói hiện tại)
                  </span>
                )}
              </div>

              <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-[#F8FAFC] p-2">
                <button
                  type="button"
                  aria-label="Giảm số lượng sân"
                  disabled={courtCount <= 1}
                  onClick={() => handleCourtCountChange(courtCount - 1)}
                  className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-[#0F3D2E] shadow-2xs transition hover:bg-slate-50 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <Minus className="h-5 w-5" />
                </button>

                {customCountMode ? (
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      autoFocus
                      aria-label="Nhập số lượng sân"
                      value={courtCountDraft}
                      onChange={(e) => {
                        const cleaned = e.target.value.replace(/[^0-9]/g, '');
                        setCourtCountDraft(cleaned);
                      }}
                      onBlur={commitCustomCourtDraft}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          commitCustomCourtDraft();
                        }
                      }}
                      className="h-11 w-20 rounded-xl border border-[#0F3D2E] bg-white px-2 text-center text-xl font-black text-[#0F3D2E] tabular-nums focus:outline-none"
                    />
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={commitCustomCourtDraft}
                      className="h-10 rounded-xl bg-[#0F3D2E] px-3 text-xs font-bold text-white"
                    >
                      Xong
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setCourtCountDraft(String(courtCount));
                      setCustomCountMode(true);
                    }}
                    className="flex min-h-[48px] flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-2xl font-black text-[#0F3D2E] tabular-nums hover:bg-white/70"
                    title="Chạm để nhập số sân khác"
                  >
                    <span>{courtCount}</span>
                    <span className="text-sm font-bold text-slate-500">sân</span>
                  </button>
                )}

                <button
                  type="button"
                  aria-label="Tăng số lượng sân"
                  disabled={courtCount >= 50}
                  onClick={() => handleCourtCountChange(courtCount + 1)}
                  className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-[#0F3D2E] shadow-2xs transition hover:bg-slate-50 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <Plus className="h-5 w-5" />
                </button>
              </div>

              {/* Quick Presets */}
              <div className="flex flex-wrap items-center gap-2">
                {[2, 3, 4, 6, 8, 10].map((preset) => {
                  const active = courtCount === preset && !customCountMode;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        setCustomCountMode(false);
                        handleCourtCountChange(preset);
                      }}
                      className={`min-h-[38px] min-w-[44px] rounded-full px-3.5 text-xs font-bold tabular-nums transition ${
                        active
                          ? 'bg-[#0F3D2E] text-white shadow-xs'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {preset}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => {
                    setCourtCountDraft(String(courtCount));
                    setCustomCountMode((v) => !v);
                  }}
                  className={`min-h-[38px] rounded-full px-3.5 text-xs font-bold transition ${
                    customCountMode || ![2, 3, 4, 6, 8, 10].includes(courtCount)
                      ? 'bg-[#0F3D2E] text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  Khác...
                </button>
              </div>
            </div>

            {/* Collapsible Court Naming */}
            <div className="space-y-2.5 rounded-2xl border border-slate-200 bg-white p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-700">
                  Tên các sân ({courtCount})
                </span>
                <div className="flex items-center gap-2">
                  {editingCourtNames && (
                    <button
                      type="button"
                      onClick={() =>
                        setCourtNames(Array.from({ length: courtCount }, (_, i) => `Sân ${i + 1}`))
                      }
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-slate-500 hover:bg-slate-100"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Đặt lại mặc định
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setEditingCourtNames((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-bold text-[#0F3D2E] hover:bg-slate-200"
                  >
                    <Pencil className="h-3 w-3" />
                    {editingCourtNames ? 'Xong' : 'Đổi tên sân'}
                  </button>
                </div>
              </div>

              {editingCourtNames ? (
                <div className="grid grid-cols-2 gap-2.5 max-h-64 overflow-y-auto pr-0.5">
                  {courtNames.map((cname, idx) => (
                    <div key={idx} className="space-y-1">
                      <Label className="text-[11px] text-slate-500">Sân #{idx + 1}</Label>
                      <Input
                        value={cname}
                        onChange={(e) => {
                          const next = [...courtNames];
                          next[idx] = e.target.value;
                          setCourtNames(next);
                        }}
                      />
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {courtNames.map((cname, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setEditingCourtNames(true)}
                      className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-200"
                    >
                      {cname || `Sân ${idx + 1}`}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-lg bg-gray-50 border border-gray-200 p-4 space-y-2 text-sm">
              <p className="font-semibold text-gray-900">Tóm tắt giải đấu</p>
              <p className="text-gray-600">
                Tên giải: <span className="font-medium text-gray-900">{name}</span>
              </p>
              <p className="text-gray-600">
                Ngày: <span className="font-medium text-gray-900">{startDate}</span>
                {endDate ? ` → ${endDate}` : ''}
              </p>
              <p className="text-gray-600">
                Số nội dung: <span className="font-medium text-gray-900">{categories.length}</span> (
                {categories.map((c) => c.name).join(', ')})
              </p>
              <p className="text-gray-600">
                Số sân: <span className="font-medium text-gray-900">{courtCount}</span>
              </p>
            </div>

            {error && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm">
                {error}
              </div>
            )}

            <div className="flex justify-between pt-2">
              <Button type="button" variant="outline" onClick={() => setStep(2)} disabled={submitting}>
                <ArrowLeft className="w-4 h-4" />
                Quay lại
              </Button>
                  <Button type="button" onClick={handleSubmit} disabled={submitting}>
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Check className="w-4 h-4" />
                )}
                Hoàn tất tạo giải đấu
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Pro Format Upgrade Prompt Modal */}
      {proFormatDialog && (
        <div
          className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/60 sm:p-4"
          onClick={() => setProFormatDialog(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            data-testid="pro-format-upgrade-dialog"
            className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-11 h-11 rounded-2xl bg-[#C9A227]/15 border border-[#C9A227]/40 flex items-center justify-center shrink-0">
                  <Crown className="w-5 h-5 text-[#C9A227]" />
                </div>
                <div>
                  <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#8A6D0B]">
                    Tính năng CLB Trả phí (Pro)
                  </p>
                  <h3 className="text-base font-extrabold text-[#0F172A]">
                    Thể lệ chưa được mở khóa
                  </h3>
                </div>
              </div>
              <button
                type="button"
                aria-label="Đóng thông báo"
                onClick={() => setProFormatDialog(null)}
                className="w-10 h-10 rounded-full flex items-center justify-center text-slate-400 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-sm text-slate-700 leading-relaxed">
              Thể lệ{' '}
              <strong className="text-[#0F3D2E]">
                {TOURNAMENT_FORMAT_META_MAP[proFormatDialog].label}
              </strong>{' '}
              đang dành cho <strong className="text-[#8A6D0B]">CLB Trả phí (Pro)</strong>. Liên hệ Admin PickGo để mở khóa cho CLB của bạn.
            </p>

            <button
              type="button"
              data-testid="pro-format-dialog-close"
              onClick={() => setProFormatDialog(null)}
              className="min-h-[48px] w-full rounded-2xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-sm font-extrabold transition"
            >
              Đã hiểu
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
