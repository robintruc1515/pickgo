'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Crown,
  Link2,
  Loader2,
  Lock,
  RefreshCw,
  Search,
  Sparkles,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  DEFAULT_5H_DAWN_CUP_TEAM_BATTLE_CONFIG,
  normalizeVietnameseForMatch,
  parseMlbMlpConfig,
  parseTeamBattleConfig,
  validateMlbRoster,
  type MlbMlpConfig,
  type TeamBattleConfig,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { buildPublicAppUrl } from '@/lib/app-url';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RegistrationPaymentCard } from '@/components/register/registration-payment-card';
import {
  buildDefaultTeamBattleMemoTemplate,
  computeTeamBattleFeeSummary,
  renderPaymentMemoTemplate,
  type TournamentPaymentConfig,
} from '@/lib/tournaments/payment-qr';
import { findFuzzyClubDirectoryMatches } from '@/lib/tournaments/guest-partner';

interface SquadClubPlayer {
  id: string;
  profile_id: string | null;
  name: string;
  gender: 'male' | 'female' | 'other' | null;
  avatar_url: string | null;
}

interface TakenSquadPlayer {
  player_id: string | null;
  profile_id: string | null;
  player_name: string;
  team_id: string;
  team_name: string;
}

interface SquadMemberDraft {
  mode: 'directory' | 'ghost';
  playerId: string;
  profileId: string | null;
  name: string;
  gender: '' | 'male' | 'female';
  role?: 'captain' | 'member' | 'substitute';
  search: string;
}

interface GeneratedClaimLink {
  link_id: string;
  roster_id: string;
  player_id: string;
  player_name: string;
  gender: 'male' | 'female';
  role: 'captain' | 'member' | 'substitute';
  token: string;
}

export interface TeamBattleSquadRegistrationFormProps {
  tournament: {
    id: string;
    name: string;
    slug: string;
    clubName: string;
    canManageTournament?: boolean;
    paymentConfig?: TournamentPaymentConfig | null;
  };
  category: {
    id: string;
    name: string;
    team_battle_config?: unknown;
  };
}

function formatVnd(amount: number): string {
  return `${amount.toLocaleString('vi-VN')}đ`;
}

export function TeamBattleSquadRegistrationForm({
  tournament,
  category,
}: TeamBattleSquadRegistrationFormProps) {
  const supabase = createClient();

  const mlbConfig: MlbMlpConfig | null = useMemo(
    () => parseMlbMlpConfig(category.team_battle_config),
    [category.team_battle_config],
  );
  const isMlb = Boolean(mlbConfig);
  const config: TeamBattleConfig = useMemo(
    () =>
      parseTeamBattleConfig(category.team_battle_config) ??
      DEFAULT_5H_DAWN_CUP_TEAM_BATTLE_CONFIG,
    [category.team_battle_config],
  );

  const minRosterSize = mlbConfig ? mlbConfig.min_roster_size : (config.roster_size || 4);
  const maxRosterSize = mlbConfig ? mlbConfig.max_roster_size : minRosterSize;
  const minMale = mlbConfig ? mlbConfig.min_male : (config.required_male ?? 2);
  const maxMale = mlbConfig ? mlbConfig.max_male : minMale;
  const minFemale = mlbConfig ? mlbConfig.min_female : (config.required_female ?? 2);
  const maxFemale = mlbConfig ? mlbConfig.max_female : minFemale;
  const rosterSize = membersLengthFallback(minRosterSize);
  const reqMale = minMale;
  const reqFemale = minFemale;
  const maxTeams = mlbConfig ? mlbConfig.max_teams : (config.max_teams ?? 12);

  function membersLengthFallback(base: number) {
    return base;
  }

  const teamFeeSummary = useMemo(
    () =>
      computeTeamBattleFeeSummary({
        perPlayerFeeAmount: tournament.paymentConfig?.paymentFeeAmount,
        configFeePerPlayer: mlbConfig ? mlbConfig.fee_per_player : config.fee_per_player,
        configFeePerTeam: mlbConfig ? mlbConfig.fee_per_team : config.fee_per_team,
        rosterSize: minRosterSize,
      }),
    [
      config.fee_per_player,
      config.fee_per_team,
      minRosterSize,
      mlbConfig,
      tournament.paymentConfig?.paymentFeeAmount,
    ],
  );
  const effectiveFeePerPlayer = teamFeeSummary.perPlayerFee;
  const effectiveFeePerTeam = teamFeeSummary.teamFee;

  const [clubPlayers, setClubPlayers] = useState<SquadClubPlayer[]>([]);
  const [takenPlayers, setTakenPlayers] = useState<TakenSquadPlayer[]>([]);
  const [existingTeams, setExistingTeams] = useState<Array<{ id: string; name: string }>>([]);
  const [teamCount, setTeamCount] = useState(0);
  const [loadingDir, setLoadingDir] = useState(true);
  const [benchOpen, setBenchOpen] = useState(false);

  const [teamName, setTeamName] = useState('');
  const [dressCodeNote, setDressCodeNote] = useState('');
  const [captainPhone, setCaptainPhone] = useState('');
  const [billFile, setBillFile] = useState<File | null>(null);

  const [members, setMembers] = useState<SquadMemberDraft[]>(() => [
    { mode: 'ghost', playerId: '', profileId: null, name: '', gender: 'male', role: 'captain', search: '' },
    { mode: 'directory', playerId: '', profileId: null, name: '', gender: 'male', role: 'member', search: '' },
    { mode: 'directory', playerId: '', profileId: null, name: '', gender: 'female', role: 'member', search: '' },
    { mode: 'directory', playerId: '', profileId: null, name: '', gender: 'female', role: 'member', search: '' },
  ]);

  const [activeSlotPicker, setActiveSlotPicker] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [submittedResult, setSubmittedResult] = useState<{
    teamName: string;
    feeAmount: number;
    claimLinks: GeneratedClaimLink[];
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const loadDirectory = useCallback(async () => {
    setLoadingDir(true);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data } = await (supabase as any).rpc('get_team_battle_public_directory', {
      p_event_id: category.id,
    });
    if (data) {
      const payload = data as {
        players?: SquadClubPlayer[];
        taken_players?: TakenSquadPlayer[];
        existing_teams?: Array<{ id: string; name: string }>;
        team_count?: number;
      };
      const dirPlayers = payload.players ?? [];
      setClubPlayers(dirPlayers);
      setTakenPlayers(payload.taken_players ?? []);
      setExistingTeams(payload.existing_teams ?? []);
      setTeamCount(payload.team_count ?? 0);

      if (dirPlayers.length === 0) {
        setMembers((prev) => prev.map((m) => ({ ...m, mode: 'ghost' })));
      }
    }
    setLoadingDir(false);
  }, [category.id, supabase]);

  useEffect(() => {
    void loadDirectory();
  }, [loadDirectory]);

  // Prefill Slot 1 (Captain) from logged-in user if available
  useEffect(() => {
    let mounted = true;
    const prefillCaptain = async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!mounted || !user) return;

      const [{ data: prof }, { data: contact }] = await Promise.all([
        supabase
          .from('profiles')
          .select('display_name, full_name, name, gender')
          .eq('id', user.id)
          .maybeSingle(),
        supabase
          .from('profile_private_contacts')
          .select('phone_number')
          .eq('user_id', user.id)
          .maybeSingle(),
      ]);

      if (!mounted) return;
      if (contact?.phone_number) {
        setCaptainPhone((prev) => prev || contact.phone_number || '');
      }

      const matchedClubPlayer = clubPlayers.find((cp) => cp.profile_id === user.id);
      const profName =
        matchedClubPlayer?.name || prof?.display_name || prof?.full_name || prof?.name || '';
      const profGender: '' | 'male' | 'female' =
        matchedClubPlayer?.gender === 'male' || matchedClubPlayer?.gender === 'female'
          ? matchedClubPlayer.gender
          : prof?.gender === 'male' || prof?.gender === 'female'
            ? prof.gender
            : 'male';

      setMembers((prev) => {
        const cur0 = prev[0];
        if (!cur0 || cur0.name.trim().length > 0) return prev;
        const next = [...prev];
        next[0] = {
          mode: matchedClubPlayer ? 'directory' : 'ghost',
          playerId: matchedClubPlayer?.id ?? '',
          profileId: user.id,
          name: profName,
          gender: profGender,
          search: '',
        };
        // Adjust slots 2..4 default genders so total stays 2M + 2F
        if (profGender === 'female') {
          next[1] = { ...next[1]!, gender: 'male' };
          next[2] = { ...next[2]!, gender: 'male' };
          next[3] = { ...next[3]!, gender: 'female' };
        } else {
          next[1] = { ...next[1]!, gender: 'male' };
          next[2] = { ...next[2]!, gender: 'female' };
          next[3] = { ...next[3]!, gender: 'female' };
        }
        return next;
      });
    };
    void prefillCaptain();
    return () => {
      mounted = false;
    };
  }, [clubPlayers, supabase]);

  const takenByPlayerId = useMemo(() => {
    const map = new Map<string, string>();
    for (const tp of takenPlayers) {
      if (tp.player_id) map.set(tp.player_id, tp.team_name);
    }
    return map;
  }, [takenPlayers]);

  const normalizedTeamName = teamName.trim().replace(/\s+/g, ' ').toLowerCase();
  const isDuplicateTeamName = useMemo(() => {
    if (normalizedTeamName.length < 2) return false;
    return existingTeams.some(
      (t) => t.name.trim().replace(/\s+/g, ' ').toLowerCase() === normalizedTeamName,
    );
  }, [existingTeams, normalizedTeamName]);

  const genderSummary = useMemo(() => {
    let male = 0;
    let female = 0;
    for (const m of members) {
      if (m.name.trim().length >= 2 || m.playerId) {
        if (m.gender === 'male') male += 1;
        else if (m.gender === 'female') female += 1;
      }
    }
    if (mlbConfig) {
      const check = validateMlbRoster(
        members.map((m) => ({
          playerId: m.playerId || null,
          profileId: m.profileId,
          name: m.name,
          gender: m.gender,
          role: m.role,
        })),
        mlbConfig,
      );
      return {
        male,
        female,
        isGenderValid: check.valid,
        mlbErrors: check.errors,
      };
    }
    return {
      male,
      female,
      isGenderValid: male === reqMale && female === reqFemale,
      mlbErrors: [] as string[],
    };
  }, [members, mlbConfig, reqFemale, reqMale]);

  // Compute dynamic slot labels (Captain, Nam #2, Nữ #1, Nữ #2, Dự bị)
  const slotBadges = useMemo(() => {
    let mIdx = 0;
    let fIdx = 0;
    return members.map((m, idx) => {
      if (m.gender === 'male') mIdx += 1;
      else if (m.gender === 'female') fIdx += 1;
      if (idx === 0) {
        return `Đội trưởng (Captain${m.gender === 'female' ? ' • Nữ #1' : ' • Nam #1'})`;
      }
      if (m.role === 'substitute') {
        return `Dự bị chiến thuật • ${m.gender === 'female' ? `Nữ #${fIdx}` : `Nam #${mIdx}`}`;
      }
      if (m.gender === 'male') return `VĐV #${idx + 1} • Nam #${mIdx}`;
      if (m.gender === 'female') return `VĐV #${idx + 1} • Nữ #${fIdx}`;
      return `VĐV #${idx + 1}`;
    });
  }, [members]);

  const addBenchSlot = (gender: 'male' | 'female') => {
    if (!mlbConfig || members.length >= maxRosterSize) return;
    const sameGenderCount = members.filter((m) => m.gender === gender).length;
    const maxAllowed = gender === 'male' ? maxMale : maxFemale;
    if (sameGenderCount >= maxAllowed) return;
    setMembers((prev) => [
      ...prev,
      {
        mode: clubPlayers.length > 0 ? 'directory' : 'ghost',
        playerId: '',
        profileId: null,
        name: '',
        gender,
        role: 'substitute',
        search: '',
      },
    ]);
    setBenchOpen(true);
  };

  const removeBenchSlot = (idx: number) => {
    if (idx < minRosterSize) return;
    setMembers((prev) => prev.filter((_, i) => i !== idx));
    if (activeSlotPicker === idx) setActiveSlotPicker(null);
  };

  const updateSlot = (idx: number, patch: Partial<SquadMemberDraft>) => {
    setMembers((prev) => prev.map((m, i) => (i === idx ? { ...m, ...patch } : m)));
  };

  const handlePickDirectoryPlayer = (slotIdx: number, p: SquadClubPlayer) => {
    const pGender: '' | 'male' | 'female' =
      p.gender === 'male' || p.gender === 'female'
        ? p.gender
        : members[slotIdx]?.gender || 'male';
    updateSlot(slotIdx, {
      mode: 'directory',
      playerId: p.id,
      profileId: p.profile_id,
      name: p.name,
      gender: pGender,
      search: '',
    });
    setActiveSlotPicker(null);
  };

  // Check intra-squad duplicate names or IDs
  const intraSquadDuplicateError = useMemo(() => {
    const seenIds = new Set<string>();
    const seenNames = new Set<string>();
    for (const m of members) {
      if (m.playerId) {
        if (seenIds.has(m.playerId)) {
          return `VĐV "${m.name}" đang được chọn trùng ở 2 vị trí trong cùng đội.`;
        }
        seenIds.add(m.playerId);
      } else if (m.name.trim().length >= 2) {
        const norm = normalizeVietnameseForMatch(m.name);
        if (seenNames.has(norm)) {
          return `Tên VĐV "${m.name.trim()}" đang bị nhập trùng trong đội.`;
        }
        seenNames.add(norm);
      }
    }
    return null;
  }, [members]);

  const allSlotsNamed = members.every((m) => m.name.trim().length >= 2);
  const isMaxTeamsReached = teamCount >= maxTeams;

  const canSubmit =
    !submitting &&
    !isMaxTeamsReached &&
    teamName.trim().length >= 2 &&
    !isDuplicateTeamName &&
    allSlotsNamed &&
    genderSummary.isGenderValid &&
    !intraSquadDuplicateError;

  const effectiveMemoTemplate = useMemo(() => {
    const rawTpl = tournament.paymentConfig?.paymentMemoTemplate?.trim();
    if (!rawTpl || rawTpl === 'DK {ten_vdv}') {
      return buildDefaultTeamBattleMemoTemplate(tournament.name);
    }
    return rawTpl;
  }, [tournament.name, tournament.paymentConfig?.paymentMemoTemplate]);

  const squadPaymentConfig: TournamentPaymentConfig = useMemo(() => {
    const base = tournament.paymentConfig;
    return {
      paymentEnabled: Boolean(base?.paymentEnabled),
      paymentBankName: base?.paymentBankName ?? null,
      paymentBankBin: base?.paymentBankBin ?? null,
      paymentAccountNumber: base?.paymentAccountNumber ?? null,
      paymentAccountHolder: base?.paymentAccountHolder ?? null,
      paymentFeeAmount: effectiveFeePerTeam,
      paymentMemoTemplate: effectiveMemoTemplate,
      paymentQrUrl: base?.paymentQrUrl ?? null,
      paymentNote: base?.paymentNote ?? null,
      paymentUpdatedAt: base?.paymentUpdatedAt ?? null,
    };
  }, [effectiveFeePerTeam, effectiveMemoTemplate, tournament.paymentConfig]);

  const liveRenderedMemo = useMemo(
    () =>
      renderPaymentMemoTemplate(effectiveMemoTemplate, {
        teamName: teamName.trim() || '[Tên Đội]',
        playerName: teamName.trim() || '[Tên Đội]',
        categoryName: category.name,
        tournamentName: tournament.name,
      }),
    [category.name, effectiveMemoTemplate, teamName, tournament.name],
  );

  const formatServerError = (raw: string): string => {
    if (raw.includes('MAX_TEAMS_REACHED')) {
      return `Giải đã đủ tối đa ${maxTeams} đội đăng ký.`;
    }
    if (raw.includes('TEAM_NAME_TAKEN')) {
      return 'Tên đội này đã được đội khác đăng ký. Vui lòng chọn tên đội khác.';
    }
    if (raw.includes('INVALID_GENDER_COMPOSITION')) {
      return isMlb
        ? `Đội hình MLB bắt buộc ${minMale}–${maxMale} Nam và ${minFemale}–${maxFemale} Nữ.`
        : `Đội hình bắt buộc đủ đúng ${reqMale} Nam và ${reqFemale} Nữ.`;
    }
    if (raw.includes('INVALID_ROSTER_SIZE')) {
      return isMlb
        ? `Quân số đội MLB phải từ ${minRosterSize} đến ${maxRosterSize} VĐV.`
        : `Đội hình bắt buộc đúng ${rosterSize} VĐV.`;
    }
    if (raw.includes('DUPLICATE_PLAYER_IN_SQUAD')) {
      return `Có VĐV bị trùng lặp trong danh sách ${members.length} người của đội.`;
    }
    if (raw.includes('PLAYER_ALREADY_IN_EVENT')) {
      const pName = raw.split('PLAYER_ALREADY_IN_EVENT:')[1] || 'Một VĐV trong đội';
      return `${pName} đã đăng ký ở đội khác trong giải này.`;
    }
    if (raw.includes('TOURNAMENT_REGISTRATION_CLOSED')) {
      return 'Ban Tổ Chức đã khóa cổng đăng ký của giải đấu.';
    }
    return `Không thể gửi đăng ký đội: ${raw}`;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (teamName.trim().length < 2) {
      setError('Vui lòng nhập Tên đội (tối thiểu 2 ký tự).');
      return;
    }
    if (isDuplicateTeamName) {
      setError('Tên đội đã tồn tại trong giải này. Vui lòng đặt tên khác.');
      return;
    }
    if (!allSlotsNamed) {
      setError(`Vui lòng điền đủ họ tên cho cả ${rosterSize} VĐV trong đội.`);
      return;
    }
    if (!genderSummary.isGenderValid) {
      setError(
        `Đội hình bắt buộc gồm đúng ${reqMale} Nam – ${reqFemale} Nữ (hiện tại: ${genderSummary.male} Nam – ${genderSummary.female} Nữ).`,
      );
      return;
    }
    if (intraSquadDuplicateError) {
      setError(intraSquadDuplicateError);
      return;
    }

    setSubmitting(true);
    let paymentProofPath: string | null = null;

    if (billFile) {
      const ext = billFile.name.split('.').pop()?.toLowerCase() || 'jpg';
      const objectPath = `tournament-bills/${tournament.id}/${crypto.randomUUID()}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from('private-financials')
        .upload(objectPath, billFile, { cacheControl: '31536000', upsert: false });

      if (upErr) {
        // Fallback to registration-bills if environment lacks private-financials policy
        const fallbackPath = `${tournament.id}/${crypto.randomUUID()}.${ext}`;
        const { error: fbErr } = await supabase.storage
          .from('registration-bills')
          .upload(fallbackPath, billFile, { cacheControl: '31536000', upsert: false });

        if (fbErr) {
          setError(`Lỗi tải ảnh bill chuyển khoản: ${upErr.message}`);
          setSubmitting(false);
          return;
        }
        paymentProofPath = fallbackPath;
      } else {
        paymentProofPath = `private-financials:${objectPath}`;
      }
    }

    const membersPayload = members.map((m, idx) => ({
      player_id: m.mode === 'directory' && m.playerId ? m.playerId : null,
      profile_id: m.profileId ?? null,
      name: m.name.trim(),
      gender: m.gender,
      role: idx === 0 ? 'captain' : m.role === 'substitute' ? 'substitute' : 'member',
    }));

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error: rpcErr } = await (supabase as any).rpc(
      isMlb ? 'register_mlb_team_squad' : 'register_team_battle_squad',
      {
        p_event_id: category.id,
        p_team_name: teamName.trim(),
        p_dress_code_note: dressCodeNote.trim() || null,
        p_captain_player_id: members[0]?.playerId || null,
        p_members: membersPayload,
        p_payment_proof_path: paymentProofPath,
        p_captain_phone: captainPhone.trim() || null,
      },
    );

    setSubmitting(false);
    if (rpcErr) {
      setError(formatServerError(rpcErr.message));
      return;
    }

    const res = (data ?? {}) as {
      team_name?: string;
      fee_amount?: number;
      claim_links?: GeneratedClaimLink[];
    };

    setSubmittedResult({
      teamName: res.team_name ?? teamName.trim(),
      feeAmount:
        res.fee_amount && res.fee_amount >= effectiveFeePerTeam
          ? res.fee_amount
          : effectiveFeePerTeam,
      claimLinks: res.claim_links ?? [],
    });
  };

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((cur) => (cur === key ? null : cur));
      }, 2200);
    } catch {
      // ignore clipboard errors
    }
  };

  if (submittedResult) {
    const teammateLinks = submittedResult.claimLinks;
    const bulkInviteMessage = [
      `🎄 ĐỘI "${submittedResult.teamName.toUpperCase()}" ĐÃ ĐĂNG KÝ GIẢI ${tournament.name.toUpperCase()}!`,
      teammateLinks.length > 0
        ? '👇 Mời đồng đội bấm vào link tên mình để nhận suất thi đấu & mở khóa ⭐ Trận của tôi trên PickGo:'
        : `👉 Theo dõi lịch thi đấu & bảng điểm trực tiếp tại: ${buildPublicAppUrl(`/live/${tournament.slug}`)}`,
      ...teammateLinks.map(
        (cl) =>
          `• ${cl.player_name} (${cl.gender === 'female' ? 'Nữ' : 'Nam'}): ${buildPublicAppUrl(`/tournaments/claim/${cl.token}`)}`,
      ),
    ].join('\n');

    return (
      <div data-testid="team-battle-register-success" className="space-y-4 py-2">
        <div className="rounded-2xl border border-emerald-200 bg-gradient-to-br from-[#ECFDF5] to-white p-4 text-center space-y-2.5">
          <CheckCircle2 className="w-12 h-12 text-[#0F3D2E] mx-auto" />
          <h3 className="text-lg font-extrabold text-[#0F3D2E]">
            Đã gửi đăng ký đội &ldquo;{submittedResult.teamName}&rdquo;!
          </h3>
          <p className="text-xs sm:text-sm text-slate-600">
            Đội hình đủ <strong>{genderSummary.male} Nam – {genderSummary.female} Nữ</strong> • Lệ phí đội{' '}
            <strong>{formatVnd(submittedResult.feeAmount)}</strong>. BTC sẽ kiểm tra bill và duyệt 1 chạm.
          </p>
        </div>

        <div className="rounded-2xl border border-[#C9A227]/50 bg-[#FFFDF7] p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Link2 className="w-4 h-4 text-[#0F3D2E]" />
            <h4 className="text-sm font-extrabold text-[#0F3D2E]">
              Chia sẻ link nhận suất cho đồng đội
            </h4>
          </div>
          <p className="text-xs text-slate-600">
            Gửi vào nhóm Zalo đội để các đồng đội chưa gắn tài khoản bấm nhận tên và mở khóa tính năng{' '}
            <strong>⭐ Trận của tôi</strong> + thông báo gọi sân.
          </p>

          {teammateLinks.length > 0 && (
            <div className="space-y-2">
              {teammateLinks.map((cl) => {
                const url = buildPublicAppUrl(`/tournaments/claim/${cl.token}`);
                return (
                  <div
                    key={cl.token}
                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900 truncate">
                        {cl.player_name}{' '}
                        <span className="text-[11px] font-semibold text-slate-500">
                          ({cl.gender === 'female' ? 'Nữ' : 'Nam'})
                        </span>
                      </p>
                      <p className="text-[11px] text-slate-400 truncate">{url}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void copyText(
                          cl.token,
                          `🏓 Mời ${cl.player_name} bấm nhận tên trong đội "${submittedResult.teamName}" (${tournament.name}): ${url}`,
                        )
                      }
                      className="min-h-[38px] px-2.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-[#0F3D2E] shrink-0 inline-flex items-center gap-1"
                    >
                      {copiedKey === cl.token ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-700" />
                          <span>Đã chép</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          <button
            type="button"
            data-testid="copy-3-teammates-claim-link-btn"
            onClick={() => void copyText('bulk', bulkInviteMessage)}
            className="w-full min-h-[48px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-sm font-extrabold flex items-center justify-center gap-2 shadow-xs transition"
          >
            {copiedKey === 'bulk' ? (
              <>
                <Check className="w-4 h-4 text-[#FDE68A]" />
                <span>Đã sao chép lời mời &amp; link nhận tên!</span>
              </>
            ) : (
              <>
                <Copy className="w-4 h-4 text-[#C9A227]" />
                <span>
                  🔗 Copy link mời {teammateLinks.length > 0 ? `${teammateLinks.length} ` : ''}đồng đội nhận tên
                </span>
              </>
            )}
          </button>
        </div>

        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setSubmittedResult(null);
            setTeamName('');
            setDressCodeNote('');
            setBillFile(null);
            void loadDirectory();
          }}
          className="w-full min-h-[48px] rounded-xl"
        >
          Đăng ký thêm đội khác
        </Button>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      data-testid="team-battle-squad-form"
      className="space-y-4 pt-1"
    >
      {/* Header tóm tắt thể thức đồng đội */}
      <div className="rounded-2xl border border-[#C9A227]/45 bg-gradient-to-r from-[#0F3D2E] to-[#165B43] p-3.5 text-white space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#FDE68A] uppercase tracking-wider">
            <Sparkles className="w-3.5 h-3.5" />
            {isMlb && maxRosterSize > minRosterSize
              ? `Đăng ký MLB / MLP Pro (${minRosterSize}–${maxRosterSize} VĐV)`
              : `Đăng ký theo đội (${rosterSize} VĐV)`}
          </span>
          <span className="px-2.5 py-0.5 rounded-full bg-white/15 border border-white/20 text-[11px] font-extrabold tabular-nums">
            Số đội: {teamCount}/{maxTeams}
          </span>
        </div>
        <p className="text-xs text-emerald-100/95 leading-relaxed">
          Đội trưởng đăng ký đội hình{' '}
          <strong>
            {minMale === maxMale ? `${minMale}` : `${minMale}–${maxMale}`} Nam –{' '}
            {minFemale === maxFemale ? `${minFemale}` : `${minFemale}–${maxFemale}`} Nữ
          </strong>{' '}
          • Lệ phí đội{' '}
          <strong className="text-[#FDE68A]">
            {formatVnd(effectiveFeePerTeam)} ({formatVnd(effectiveFeePerPlayer)}/VĐV)
          </strong>
          .
        </p>
      </div>

      {isMaxTeamsReached && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-3 text-xs font-bold text-amber-900">
          ⚠️ Giải đấu đã nhận đủ {maxTeams}/{maxTeams} đội. Vui lòng liên hệ BTC nếu muốn vào danh sách dự bị.
        </div>
      )}

      {/* 1. Đặt tên đội & Dress Code */}
      <div className="rounded-2xl border border-slate-200 bg-slate-50/60 p-3.5 space-y-3">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="tb-team-name" className="text-sm font-extrabold text-[#0F3D2E]">
              1. Tên đội thi đấu *
            </Label>
            {teamName.trim().length >= 2 && (
              <span
                data-testid="team-name-check-badge"
                className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                  isDuplicateTeamName
                    ? 'bg-red-100 text-[#C81E3A]'
                    : 'bg-emerald-100 text-[#0F3D2E]'
                }`}
              >
                {isDuplicateTeamName ? '✕ Trùng tên đội' : '✓ Hợp lệ'}
              </span>
            )}
          </div>
          <Input
            id="tb-team-name"
            data-testid="tb-team-name-input"
            value={teamName}
            onChange={(e) => setTeamName(e.target.value)}
            placeholder="VD: Tuần Lộc Sông Hàn, Thông Xanh 5H..."
            className="min-h-[48px] text-base bg-white font-semibold"
            required
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="tb-captain-phone" className="text-xs font-bold text-slate-700">
              SĐT Đội trưởng (chỉ BTC thấy)
            </Label>
            <Input
              id="tb-captain-phone"
              type="tel"
              inputMode="tel"
              value={captainPhone}
              onChange={(e) => setCaptainPhone(e.target.value)}
              placeholder="09xx xxx xxx"
              className="min-h-[46px] text-base bg-white"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tb-dress-code" className="text-xs font-bold text-slate-700">
              🎄 Trang phục / Phụ kiện Noel (tùy chọn)
            </Label>
            <Input
              id="tb-dress-code"
              data-testid="tb-dress-code-input"
              value={dressCodeNote}
              onChange={(e) => setDressCodeNote(e.target.value)}
              placeholder="VD: Áo đỏ - trắng, bờm tuần lộc"
              className="min-h-[46px] text-base bg-white"
            />
          </div>
        </div>
      </div>

      {/* 2. Danh sách 4 VĐV (2 Nam - 2 Nữ) */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5">
            <Users className="w-4 h-4 text-[#0F3D2E]" />
            <span className="text-sm font-extrabold text-[#0F3D2E]">
              2. Đội hình {members.length} VĐV (
              {minMale === maxMale ? minMale : `${minMale}–${maxMale}`} Nam –{' '}
              {minFemale === maxFemale ? minFemale : `${minFemale}–${maxFemale}`} Nữ) *
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span
              data-testid="squad-gender-progress"
              className={`px-2.5 py-1 rounded-full text-xs font-extrabold border tabular-nums ${
                genderSummary.isGenderValid
                  ? 'bg-[#ECFDF5] border-emerald-300 text-[#0F3D2E]'
                  : 'bg-amber-50 border-amber-300 text-amber-900'
              }`}
            >
              Nam: {genderSummary.male}/{minMale === maxMale ? reqMale : `${minMale}-${maxMale}`}{' '}
              {genderSummary.male >= minMale && genderSummary.male <= maxMale ? '✓' : ''} • Nữ:{' '}
              {genderSummary.female}/{minFemale === maxFemale ? reqFemale : `${minFemale}-${maxFemale}`}{' '}
              {genderSummary.female >= minFemale && genderSummary.female <= maxFemale ? '✓' : ''}
            </span>
            <button
              type="button"
              onClick={() => void loadDirectory()}
              title="Làm mới danh bạ CLB"
              className="w-9 h-9 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center text-slate-600"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingDir ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        <div className="space-y-2.5">
          {members.map((slot, idx) => {
            const isCaptain = idx === 0;
            const otherPickedIds = new Set(
              members
                .filter((_, i) => i !== idx && Boolean(members[i]?.playerId))
                .map((m) => m.playerId),
            );

            const fuzzySuggestions =
              slot.mode === 'ghost' && slot.name.trim().length >= 2 && clubPlayers.length > 0
                ? findFuzzyClubDirectoryMatches(slot.name, clubPlayers, { limit: 2 }).filter(
                    (cp) => !takenByPlayerId.has(cp.id) && !otherPickedIds.has(cp.id),
                  )
                : [];

            return (
              <div
                key={idx}
                data-testid={`squad-slot-${idx}`}
                className={`rounded-2xl border p-3 space-y-2.5 transition ${
                  isCaptain
                    ? 'border-[#0F3D2E]/35 bg-[#ECFDF5]/35'
                    : 'border-slate-200 bg-white'
                }`}
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#0F3D2E]">
                    {isCaptain && <Crown className="w-3.5 h-3.5 text-[#C9A227]" />}
                    {slotBadges[idx]}
                  </span>

                  <div className="flex items-center gap-1.5">
                    {idx >= minRosterSize && (
                      <button
                        type="button"
                        data-testid={`remove-bench-slot-${idx}`}
                        onClick={() => removeBenchSlot(idx)}
                        className="min-h-[32px] px-2.5 rounded-lg border border-rose-200 bg-rose-50 text-[11px] font-bold text-[#C81E3A] hover:bg-rose-100"
                      >
                        Xóa dự bị
                      </button>
                    )}

                    {/* Segmented mode switch: Danh bạ CLB vs Tạo nhanh Ghost */}
                    {clubPlayers.length > 0 && (
                      <div className="inline-flex rounded-xl bg-slate-100 p-0.5 text-[11px] font-bold">
                        <button
                          type="button"
                          onClick={() =>
                            updateSlot(idx, {
                              mode: 'directory',
                            })
                          }
                          className={`min-h-[32px] px-2.5 rounded-lg transition ${
                            slot.mode === 'directory'
                              ? 'bg-[#0F3D2E] text-white shadow-2xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Danh bạ CLB
                        </button>
                        <button
                          type="button"
                          data-testid={`squad-slot-ghost-tab-${idx}`}
                          onClick={() =>
                            updateSlot(idx, {
                              mode: 'ghost',
                              playerId: '',
                              profileId: null,
                            })
                          }
                          className={`min-h-[32px] px-2.5 rounded-lg transition ${
                            slot.mode === 'ghost'
                              ? 'bg-[#0F3D2E] text-white shadow-2xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Nhập tên mới
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  {/* Player Picker or Ghost Name Input */}
                  <div className="flex-1 min-w-0">
                    {slot.mode === 'directory' && clubPlayers.length > 0 ? (
                      <button
                        type="button"
                        data-testid={`squad-slot-picker-btn-${idx}`}
                        onClick={() =>
                          setActiveSlotPicker((cur) => (cur === idx ? null : idx))
                        }
                        className="w-full min-h-[48px] px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-between gap-2 text-left text-base"
                      >
                        <span
                          className={`truncate ${
                            slot.playerId ? 'font-bold text-slate-900' : 'text-slate-400'
                          }`}
                        >
                          {slot.playerId
                            ? slot.name
                            : 'Chọn VĐV từ danh bạ CLB...'}
                        </span>
                        <Search className="w-4 h-4 text-slate-400 shrink-0" />
                      </button>
                    ) : (
                      <Input
                        data-testid={`squad-slot-name-input-${idx}`}
                        value={slot.name}
                        onChange={(e) =>
                          updateSlot(idx, {
                            name: e.target.value,
                            playerId: '',
                          })
                        }
                        placeholder={
                          isCaptain
                            ? 'Nhập họ tên Đội trưởng...'
                            : 'Nhập họ tên VĐV (tạo nhanh Ghost Player)...'
                        }
                        className="min-h-[48px] text-base bg-white"
                      />
                    )}
                  </div>

                  {/* Gender 2-pill selector */}
                  <div className="grid grid-cols-2 gap-1.5 sm:w-[152px] shrink-0">
                    <button
                      type="button"
                      data-testid={`squad-slot-male-${idx}`}
                      onClick={() => updateSlot(idx, { gender: 'male' })}
                      className={`min-h-[48px] rounded-xl border text-xs font-extrabold transition ${
                        slot.gender === 'male'
                          ? 'bg-[#0F3D2E] border-[#0F3D2E] text-white'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      ♂ Nam
                    </button>
                    <button
                      type="button"
                      data-testid={`squad-slot-female-${idx}`}
                      onClick={() => updateSlot(idx, { gender: 'female' })}
                      className={`min-h-[48px] rounded-xl border text-xs font-extrabold transition ${
                        slot.gender === 'female'
                          ? 'bg-[#C81E3A] border-[#C81E3A] text-white'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      ♀ Nữ
                    </button>
                  </div>
                </div>

                {/* Inline Directory Picker Dropdown */}
                {activeSlotPicker === idx && slot.mode === 'directory' && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 space-y-2">
                    <div className="relative">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <Input
                        value={slot.search}
                        onChange={(e) => updateSlot(idx, { search: e.target.value })}
                        placeholder="Tìm tên VĐV trong CLB..."
                        className="pl-9 min-h-[44px] text-base bg-white"
                      />
                    </div>
                    <div className="max-h-52 overflow-y-auto divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                      {clubPlayers
                        .filter((cp) => {
                          const q = normalizeVietnameseForMatch(slot.search);
                          if (!q) return true;
                          return normalizeVietnameseForMatch(cp.name).includes(q);
                        })
                        .map((cp) => {
                          const lockedByTeam = takenByPlayerId.get(cp.id);
                          const lockedInThisSquad = otherPickedIds.has(cp.id);
                          const isDisabled = Boolean(lockedByTeam || lockedInThisSquad);
                          const isSelected = slot.playerId === cp.id;

                          return (
                            <button
                              key={cp.id}
                              type="button"
                              disabled={isDisabled}
                              onClick={() => handlePickDirectoryPlayer(idx, cp)}
                              className={`w-full min-h-[44px] px-3 py-2 flex items-center justify-between gap-2 text-left text-xs sm:text-sm transition ${
                                isDisabled
                                  ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                                  : isSelected
                                    ? 'bg-emerald-50 font-bold text-[#0F3D2E]'
                                    : 'hover:bg-slate-50 text-slate-800'
                              }`}
                            >
                              <div className="min-w-0 truncate">
                                <span>{cp.name}</span>
                                <span className="ml-1.5 text-[11px] text-slate-500">
                                  {cp.gender === 'female'
                                    ? '• Nữ'
                                    : cp.gender === 'male'
                                      ? '• Nam'
                                      : ''}
                                </span>
                              </div>
                              <div className="shrink-0 flex items-center gap-1">
                                {lockedByTeam ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-200 text-slate-600 text-[10px] font-bold">
                                    <Lock className="w-2.5 h-2.5" />
                                    {lockedByTeam}
                                  </span>
                                ) : lockedInThisSquad ? (
                                  <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-bold">
                                    Đã chọn ở đội này
                                  </span>
                                ) : isSelected ? (
                                  <Check className="w-4 h-4 text-[#0F3D2E]" />
                                ) : null}
                              </div>
                            </button>
                          );
                        })}
                    </div>
                    <div className="flex items-center justify-between pt-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          updateSlot(idx, { mode: 'ghost', playerId: '' });
                          setActiveSlotPicker(null);
                        }}
                        className="text-xs font-bold text-[#0F3D2E] hover:underline inline-flex items-center gap-1"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        Chưa có trong CLB? Nhập tên tạo nhanh Ghost Player
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveSlotPicker(null)}
                        className="text-xs font-semibold text-slate-500 hover:text-slate-800"
                      >
                        Đóng
                      </button>
                    </div>
                  </div>
                )}

                {/* Smart fuzzy suggestion when typing Ghost Player name */}
                {fuzzySuggestions.length > 0 && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs text-slate-800 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      Danh bạ CLB đã có <strong>{fuzzySuggestions[0]!.name}</strong> — chọn hồ sơ có sẵn?
                    </span>
                    <button
                      type="button"
                      onClick={() => handlePickDirectoryPlayer(idx, fuzzySuggestions[0]!)}
                      className="px-2.5 py-1 rounded-lg bg-[#0F3D2E] text-white text-[11px] font-bold"
                    >
                      Chọn hồ sơ này
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Collapsible tactical reserve slots (Pro 4-6 MLB/MLP) */}
        {isMlb && mlbConfig?.roster_mode === 'pro_4_to_6' && (
          <div className="rounded-2xl border border-dashed border-[#0F3D2E]/35 bg-[#ECFDF5]/40 p-3 space-y-2.5">
            <button
              type="button"
              data-testid="toggle-mlb-bench-btn"
              onClick={() => setBenchOpen((o) => !o)}
              className="w-full min-h-[40px] flex items-center justify-between gap-2 text-left text-xs font-extrabold text-[#0F3D2E]"
            >
              <span>+ Thêm VĐV Dự bị chiến thuật (tối đa 1 Nam, 1 Nữ)</span>
              <span className="rounded-full bg-[#0F3D2E] text-[#FDE68A] px-2 py-0.5 text-[10px]">
                {members.length}/{maxRosterSize} VĐV
              </span>
            </button>

            {(benchOpen || members.length > minRosterSize) && (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  data-testid="add-bench-male-btn"
                  disabled={genderSummary.male >= maxMale || members.length >= maxRosterSize}
                  onClick={() => addBenchSlot('male')}
                  className="min-h-[44px] rounded-xl border border-[#0F3D2E]/30 bg-white hover:bg-emerald-50 text-xs font-extrabold text-[#0F3D2E] disabled:opacity-40"
                >
                  + Thêm Nam dự bị
                </button>
                <button
                  type="button"
                  data-testid="add-bench-female-btn"
                  disabled={genderSummary.female >= maxFemale || members.length >= maxRosterSize}
                  onClick={() => addBenchSlot('female')}
                  className="min-h-[44px] rounded-xl border border-[#C81E3A]/30 bg-white hover:bg-rose-50 text-xs font-extrabold text-[#C81E3A] disabled:opacity-40"
                >
                  + Thêm Nữ dự bị
                </button>
              </div>
            )}
          </div>
        )}

        {/* Real-time gender / duplicate validation alert */}
        {allSlotsNamed && !genderSummary.isGenderValid && (
          <div
            data-testid="squad-gender-error"
            className="rounded-xl border border-[#C81E3A]/35 bg-red-50 px-3.5 py-2.5 text-xs font-bold text-[#C81E3A]"
          >
            ⚠️ Sai cơ cấu giới tính: Đội đang có {genderSummary.male} Nam – {genderSummary.female} Nữ. Thể lệ bắt buộc{' '}
            {minMale === maxMale ? minMale : `${minMale}–${maxMale}`} Nam –{' '}
            {minFemale === maxFemale ? minFemale : `${minFemale}–${maxFemale}`} Nữ.
          </div>
        )}
        {intraSquadDuplicateError && (
          <div className="rounded-xl border border-[#C81E3A]/35 bg-red-50 px-3.5 py-2.5 text-xs font-bold text-[#C81E3A]">
            ⚠️ {intraSquadDuplicateError}
          </div>
        )}
      </div>

      {/* 3. Nộp lệ phí đội & Đính kèm bill */}
      <div className="space-y-3" data-testid="tb-section-3-payment">
        <h3 className="text-sm font-extrabold text-[#0F3D2E]">
          3. Nộp lệ phí đội &amp; Đính kèm bill
        </h3>

        <RegistrationPaymentCard
          title="💳 Thông tin nộp lệ phí đội"
          paymentConfig={squadPaymentConfig}
          playerName={teamName.trim() || 'Ten Doi'}
          teamName={teamName.trim() || 'Ten Doi'}
          categoryName={category.name}
          tournamentName={tournament.name}
          isDoublesPairCombined={false}
          feeUnitSuffix="/ đội"
          feeBreakdownLabel={`${formatVnd(effectiveFeePerPlayer)} × ${rosterSize} VĐV`}
          alwaysShowFallback
          canManagePayment={Boolean(tournament.canManageTournament)}
          paymentSettingsHref={`/tournaments/${tournament.id}?openPayment=1`}
        />

        <div className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-2">
          <Label htmlFor="tb-bill-upload" className="text-xs sm:text-sm font-extrabold text-[#0F3D2E]">
            Đính kèm ảnh chuyển khoản lệ phí chung ({formatVnd(effectiveFeePerTeam)})
          </Label>
          <p className="text-[11px] text-slate-500">
            Nội dung chuyển khoản:{' '}
            <strong data-testid="tb-bill-memo-preview" className="text-[#0F3D2E]">
              {liveRenderedMemo}
            </strong>
            . Lưu bảo mật cho BTC duyệt 1 chạm cho cả đội.
          </p>

          <label
            htmlFor="tb-bill-upload"
            className="min-h-[52px] px-3.5 py-2.5 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 hover:bg-slate-100/70 flex items-center justify-between gap-2 cursor-pointer transition"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Upload className="w-4 h-4 text-[#0F3D2E] shrink-0" />
              <span className="text-xs sm:text-sm font-semibold text-slate-700 truncate">
                {billFile ? billFile.name : 'Chạm để chọn 1 ảnh bill chuyển khoản chung của đội'}
              </span>
            </div>
            {billFile && (
              <button
                type="button"
                onClick={(ev) => {
                  ev.preventDefault();
                  setBillFile(null);
                }}
                className="w-7 h-7 rounded-full bg-slate-200 hover:bg-slate-300 flex items-center justify-center text-slate-700 shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </label>
          <input
            id="tb-bill-upload"
            type="file"
            accept="image/*"
            onChange={(e) => setBillFile(e.target.files?.[0] ?? null)}
            className="sr-only"
          />
        </div>
      </div>

      {error && (
        <div
          data-testid="team-battle-register-error"
          className="rounded-xl border border-[#C81E3A]/35 bg-red-50 px-3.5 py-3 text-xs sm:text-sm font-bold text-[#C81E3A]"
        >
          {error}
        </div>
      )}

      <Button
        type="submit"
        data-testid="submit-team-battle-squad-btn"
        disabled={!canSubmit}
        className="w-full min-h-[52px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-base font-extrabold shadow-sm disabled:opacity-50"
      >
        {submitting ? (
          <>
            <Loader2 className="w-5 h-5 animate-spin" />
            <span>Đang gửi đăng ký đội...</span>
          </>
        ) : (
          <span>⚔️ Gửi đăng ký đội ({members.length} VĐV)</span>
        )}
      </Button>
    </form>
  );
}
