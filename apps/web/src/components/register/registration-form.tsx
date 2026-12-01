'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Dices,
  Loader2,
  MapPin,
  ShieldCheck,
  Trophy,
  Upload,
  UserPlus,
} from 'lucide-react';
import {
  checkFuzzyPartnerNameWarning,
  checkSinglePairBlacklist,
  evaluatePartnerEligibility,
  getPartnerBlacklistStatusMap,
  getRequiredPartnerGender,
  parseDrawRules,
  type BlacklistPairEntry,
  type DrawRules,
  type PartnerEligibilityResult,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { CATEGORY_TYPE_LABELS, FORMAT_LABELS } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

interface RegisterTournament {
  id: string;
  name: string;
  slug: string;
  status: string;
  startDate: string;
  endDate: string | null;
  location: string;
  clubName: string;
}

interface CategoryOption {
  id: string;
  name: string;
  type: string;
  format: string;
  draw_rules?: unknown;
}

interface PublicClubPlayer {
  id: string;
  profile_id: string | null;
  name: string;
  gender: 'male' | 'female' | 'other' | null;
  avatar_url: string | null;
}

interface PublicActiveReg {
  id: string;
  player_id: string | null;
  player_name: string;
  partner_player_id: string | null;
  partner_name: string | null;
  pair_mode: 'pair' | 'solo_looking';
  fee_payment_scope: 'pair_combined' | 'individual';
  status: string;
}

interface PublicBlacklistRpcResponse {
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
  players: PublicClubPlayer[];
  active_registrations?: PublicActiveReg[];
}

function rankLabel(rank: number): string {
  if (rank === 1) return 'Vô địch';
  if (rank === 2) return 'Á quân';
  if (rank === 3) return 'Hạng Ba';
  return `Top ${rank}`;
}

export function RegistrationForm({
  tournament,
  categories,
}: {
  tournament: RegisterTournament;
  categories: CategoryOption[];
}) {
  const supabase = createClient();

  const [userId, setUserId] = useState<string | null>(null);
  const [categoryId, setCategoryId] = useState(categories[0]?.id ?? '');
  const [selectedPlayerId, setSelectedPlayerId] = useState<string>('');
  const [playerName, setPlayerName] = useState('');
  const [phone, setPhone] = useState('');
  const [gender, setGender] = useState<'' | 'male' | 'female' | 'other'>('');

  // Partner picker state
  const [pairMode, setPairMode] = useState<'pair' | 'solo_looking'>('pair');
  const [feePaymentScope, setFeePaymentScope] = useState<'pair_combined' | 'individual'>(
    'pair_combined',
  );
  const [partnerMode, setPartnerMode] = useState<'roster' | 'custom'>('roster');
  const [selectedPartnerId, setSelectedPartnerId] = useState<string>('');
  const [blockedAttempt, setBlockedAttempt] = useState<{
    partnerName: string;
    entry: BlacklistPairEntry;
  } | null>(null);
  const [partnerName, setPartnerName] = useState('');
  const [partnerPhone, setPartnerPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [billFile, setBillFile] = useState<File | null>(null);

  // Blacklist, club roster & active registrations state
  const [blacklistExpanded, setBlacklistExpanded] = useState(false);
  const [blacklistEntries, setBlacklistEntries] = useState<BlacklistPairEntry[]>([]);
  const [clubPlayers, setClubPlayers] = useState<PublicClubPlayer[]>([]);
  const [activeRegs, setActiveRegs] = useState<PublicActiveReg[]>([]);
  const [rpcDrawRules, setRpcDrawRules] = useState<DrawRules | null>(null);
  const [disputing, setDisputing] = useState(false);
  const [disputeNotice, setDisputeNotice] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const prefillLoggedInUser = async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return;
      setUserId(user.id);

      const [{ data: prof }, { data: contact }] = await Promise.all([
        supabase
          .from('profiles')
          .select('display_name, name, gender')
          .eq('id', user.id)
          .maybeSingle(),
        supabase
          .from('profile_private_contacts')
          .select('phone_number')
          .eq('user_id', user.id)
          .maybeSingle(),
      ]);

      if (prof) {
        const defaultName = prof.display_name || prof.name;
        if (defaultName) setPlayerName((prev) => prev || defaultName);
        if (prof.gender === 'male' || prof.gender === 'female' || prof.gender === 'other') {
          setGender(prof.gender);
        }
      }
      if (contact?.phone_number) {
        setPhone((prev) => prev || contact.phone_number || '');
      }
    };
    void prefillLoggedInUser();
  }, [supabase]);

  // Fetch public zero-PII blacklist + club player list whenever category changes
  useEffect(() => {
    if (!categoryId) return;
    let active = true;
    const loadBlacklist = async () => {
      const { data } = await supabase.rpc('get_event_blacklist_public', {
        p_category_id: categoryId,
      });
      if (!active || !data) return;
      const payload = data as unknown as PublicBlacklistRpcResponse;
      setRpcDrawRules(parseDrawRules(payload.draw_rules));
      setClubPlayers(payload.players ?? []);
      setActiveRegs(payload.active_registrations ?? []);
      setBlacklistEntries(
        (payload.blacklist ?? []).map((b) => ({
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
    };
    void loadBlacklist();
    return () => {
      active = false;
    };
  }, [categoryId, supabase]);

  // Auto-link logged-in user to club player_id when roster loads
  useEffect(() => {
    if (!userId || selectedPlayerId || clubPlayers.length === 0) return;
    const matched = clubPlayers.find((p) => p.profile_id === userId);
    if (matched) {
      setSelectedPlayerId(matched.id);
      setPlayerName((prev) => prev || matched.name);
      if (matched.gender === 'male' || matched.gender === 'female' || matched.gender === 'other') {
        setGender(matched.gender);
      }
    }
  }, [userId, clubPlayers, selectedPlayerId]);

  const selectedCategory = categories.find((c) => c.id === categoryId);
  const drawRules = useMemo(
    () =>
      rpcDrawRules ??
      parseDrawRules(
        selectedCategory?.draw_rules && typeof selectedCategory.draw_rules === 'object'
          ? (selectedCategory.draw_rules as Record<string, unknown>)
          : null,
      ),
    [rpcDrawRules, selectedCategory],
  );

  const isDoubles = selectedCategory
    ? ['mens_doubles', 'womens_doubles', 'mixed_doubles'].includes(selectedCategory.type)
    : false;

  const isRoundRobin = selectedCategory?.format === 'round_robin';
  const hasExplicitVariant = Boolean(
    rpcDrawRules ||
      (selectedCategory?.draw_rules &&
        typeof selectedCategory.draw_rules === 'object' &&
        'rr_variant' in (selectedCategory.draw_rules as Record<string, unknown>)),
  );

  const isRandomDrawOnly =
    isDoubles &&
    ((isRoundRobin && hasExplicitVariant && drawRules.rr_variant === 'random_partner') ||
      (drawRules.enforce_blacklist && drawRules.team_formation_mode === 'random_draw'));

  const showPartnerPicker = isDoubles && !isRandomDrawOnly;
  const showBlacklistUI =
    drawRules.rr_variant === 'choose_partner_blacklist' || drawRules.enforce_blacklist;
  const activeBlacklistCount = useMemo(
    () => blacklistEntries.filter((e) => e.status === 'active').length,
    [blacklistEntries],
  );

  const scopeConfig = useMemo(
    () => ({
      mode: drawRules.blacklist_scope,
      lastN: drawRules.blacklist_last_n_seasons ?? undefined,
    }),
    [drawRules.blacklist_scope, drawRules.blacklist_last_n_seasons],
  );

  // Map of partnerId -> BlacklistPairEntry (active or waived) for current player
  const partnerStatusMap = useMemo(() => {
    if (!drawRules.enforce_blacklist || !selectedPlayerId) {
      return new Map<string, BlacklistPairEntry>();
    }
    return getPartnerBlacklistStatusMap(selectedPlayerId, blacklistEntries, scopeConfig);
  }, [drawRules.enforce_blacklist, selectedPlayerId, blacklistEntries, scopeConfig]);

  // Direct pair check for currently selected partner
  const selectedPairCheck = useMemo(() => {
    if (
      !drawRules.enforce_blacklist ||
      !selectedPlayerId ||
      partnerMode !== 'roster' ||
      !selectedPartnerId
    ) {
      return { blocked: false, status: 'clear' as const };
    }
    return checkSinglePairBlacklist(
      selectedPlayerId,
      selectedPartnerId,
      blacklistEntries,
      scopeConfig,
    );
  }, [
    drawRules.enforce_blacklist,
    selectedPlayerId,
    partnerMode,
    selectedPartnerId,
    blacklistEntries,
    scopeConfig,
  ]);

  // Fuzzy name warning when typing custom partner name
  const fuzzyWarning = useMemo(() => {
    if (
      !drawRules.enforce_blacklist ||
      !selectedPlayerId ||
      partnerMode !== 'custom' ||
      !partnerName.trim()
    ) {
      return null;
    }
    return checkFuzzyPartnerNameWarning(
      selectedPlayerId,
      partnerName,
      blacklistEntries,
      scopeConfig,
    );
  }, [
    drawRules.enforce_blacklist,
    selectedPlayerId,
    partnerMode,
    partnerName,
    blacklistEntries,
    scopeConfig,
  ]);

  // Group blacklist by season (newest -> oldest) for collapsible drawer
  const blacklistBySeason = useMemo(() => {
    const groups = new Map<
      string,
      { label: string; order: number; items: BlacklistPairEntry[] }
    >();
    for (const entry of blacklistEntries) {
      const existing = groups.get(entry.seasonLabel);
      if (existing) {
        existing.items.push(entry);
      } else {
        groups.set(entry.seasonLabel, {
          label: entry.seasonLabel,
          order: entry.seasonOrder,
          items: [entry],
        });
      }
    }
    return Array.from(groups.values()).sort((a, b) => b.order - a.order);
  }, [blacklistEntries]);

  const isRegistrationOpen =
    tournament.status === 'registration' || tournament.status === 'draft';

  const isSubmitBlocked = Boolean(
    blockedAttempt || selectedPairCheck.blocked,
  );

  const handleSelectSelfFromRoster = (pid: string) => {
    setSelectedPlayerId(pid);
    setBlockedAttempt(null);
    if (pid === selectedPartnerId) {
      setSelectedPartnerId('');
      setPartnerName('');
    }
    const found = clubPlayers.find((p) => p.id === pid);
    if (found) {
      setPlayerName(found.name);
      if (found.gender === 'male' || found.gender === 'female' || found.gender === 'other') {
        setGender(found.gender);
      } else {
        setGender('');
      }
    }
  };

  // Maps of active registrations for Partner Picker priority & locking
  const { soloLookingMap, takenPartnerMap, myActivePairReg } = useMemo(() => {
    const solo = new Map<string, PublicActiveReg>();
    const taken = new Map<string, { regId: string; pairedWithName: string }>();
    let myPair: PublicActiveReg | null = null;

    for (const r of activeRegs) {
      if (r.pair_mode === 'solo_looking') {
        if (r.player_id) solo.set(r.player_id, r);
      } else {
        if (r.player_id) {
          taken.set(r.player_id, {
            regId: r.id,
            pairedWithName: r.partner_name || 'đồng đội',
          });
        }
        if (r.partner_player_id) {
          taken.set(r.partner_player_id, {
            regId: r.id,
            pairedWithName: r.player_name,
          });
        }
        if (
          selectedPlayerId &&
          (r.player_id === selectedPlayerId || r.partner_player_id === selectedPlayerId)
        ) {
          myPair = r;
        }
      }
    }
    return { soloLookingMap: solo, takenPartnerMap: taken, myActivePairReg: myPair };
  }, [activeRegs, selectedPlayerId]);

  const categoryType = selectedCategory?.type ?? '';
  const requiresGenderedCategory = ['mixed_doubles', 'mens_doubles', 'womens_doubles'].includes(
    categoryType,
  );
  const effectiveSelfGender: 'male' | 'female' | null =
    gender === 'male' || gender === 'female' ? gender : null;
  const requiredPartnerGender = getRequiredPartnerGender(categoryType, effectiveSelfGender);
  const missingSelfGender = requiresGenderedCategory && !effectiveSelfGender;

  const sortedPartners = useMemo(() => {
    const soloSet = new Set(soloLookingMap.keys());
    const evaluated: Array<{
      partner: PublicClubPlayer;
      eligibility: PartnerEligibilityResult;
    }> = [];

    for (const p of clubPlayers) {
      if (p.id === selectedPlayerId) continue;
      const eligibility = evaluatePartnerEligibility(
        { id: selectedPlayerId || null, gender: effectiveSelfGender },
        { id: p.id, gender: p.gender },
        {
          categoryType,
          enforceBlacklist: showBlacklistUI,
          blacklist: blacklistEntries,
          scope: scopeConfig,
          takenPartnerMap,
          soloLookingSet: soloSet,
        },
      );
      if (eligibility.status === 'hidden_gender_mismatch') continue;
      evaluated.push({ partner: p, eligibility });
    }

    return evaluated.sort((a, b) => {
      const diff = a.eligibility.priority - b.eligibility.priority;
      return diff !== 0 ? diff : a.partner.name.localeCompare(b.partner.name, 'vi');
    });
  }, [
    clubPlayers,
    selectedPlayerId,
    effectiveSelfGender,
    categoryType,
    showBlacklistUI,
    blacklistEntries,
    scopeConfig,
    takenPartnerMap,
    soloLookingMap,
  ]);

  const handleDisputeMyPair = async () => {
    if (!myActivePairReg) return;
    setDisputing(true);
    setDisputeNotice('');
    setError('');
    const { error: dispErr } = await supabase.rpc('partner_dispute_registration', {
      p_registration_id: myActivePairReg.id,
      p_reason: 'Partner báo không đúng / Tách cặp',
    });
    setDisputing(false);
    if (dispErr) {
      setError(`Không thể tách cặp: ${dispErr.message}`);
      return;
    }
    setDisputeNotice('Đã tách cặp thành công — cả 2 VĐV đã được mở khóa để đăng ký lại.');
    const { data } = await supabase.rpc('get_event_blacklist_public', {
      p_category_id: categoryId,
    });
    if (data) {
      const payload = data as unknown as PublicBlacklistRpcResponse;
      setActiveRegs(payload.active_registrations ?? []);
    }
  };

  const handlePickPartner = (partner: PublicClubPlayer) => {
    if (takenPartnerMap.has(partner.id)) {
      return;
    }
    const statusEntry = partnerStatusMap.get(partner.id);
    if (statusEntry && statusEntry.status === 'active') {
      setBlockedAttempt({ partnerName: partner.name, entry: statusEntry });
      setSelectedPartnerId('');
      setPartnerName('');
      return;
    }
    setBlockedAttempt(null);
    setSelectedPartnerId(partner.id);
    setPartnerName(partner.name);
  };

  const formatServerError = (rawMessage: string): string => {
    if (rawMessage.includes('PAIR_BLACKLISTED:')) {
      const parts = rawMessage.split('PAIR_BLACKLISTED:')[1]?.split(':') ?? [];
      const season = parts[0] || 'Mùa trước';
      const rk = Number(parts[1] || 3);
      return `Không thể đăng ký cặp này vì đã đạt ${rankLabel(rk)} (${season}) và đang nằm trong danh sách Blacklist Top 3. Vui lòng chọn đồng đội khác hoặc liên hệ BTC để miễn trừ.`;
    }
    if (rawMessage.includes('SELF_PARTNER_NOT_ALLOWED')) {
      return 'Bạn không thể chọn chính mình làm đồng đội.';
    }
    if (rawMessage.includes('GENDER_REQUIRED_SELF')) {
      return 'Vui lòng chọn giới tính (Nam hoặc Nữ) của bạn trước khi đăng ký nội dung này.';
    }
    if (
      rawMessage.includes('GENDER_MISMATCH_MIXED') ||
      rawMessage.includes('MIXED_DOUBLES_GENDER_MISMATCH')
    ) {
      return 'Nội dung Đôi Hỗn Hợp yêu cầu 1 Nam và 1 Nữ. Vui lòng chọn lại đồng đội khác giới.';
    }
    if (rawMessage.includes('GENDER_MISMATCH_MENS')) {
      return 'Nội dung Đôi Nam yêu cầu cả 2 VĐV là Nam.';
    }
    if (rawMessage.includes('GENDER_MISMATCH_WOMENS')) {
      return 'Nội dung Đôi Nữ yêu cầu cả 2 VĐV là Nữ.';
    }
    if (rawMessage.includes('PARTNER_ALREADY_TAKEN:')) {
      const parts = rawMessage.split('PARTNER_ALREADY_TAKEN:')[1]?.split(':') ?? [];
      return `${parts[0] || 'Đồng đội này'} đã được ghép cặp cùng ${parts[1] || 'người chơi khác'} trong nội dung này. Vui lòng chọn đồng đội khác.`;
    }
    if (rawMessage.includes('PLAYER_ALREADY_REGISTERED:')) {
      const pName = rawMessage.split('PLAYER_ALREADY_REGISTERED:')[1] || 'Bạn';
      return `${pName} đã có đơn đăng ký đang hoạt động trong nội dung này.`;
    }
    return `Đăng ký thất bại: ${rawMessage}`;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!playerName.trim()) {
      setError('Vui lòng nhập họ tên VĐV.');
      return;
    }
    if (isSubmitBlocked) {
      setError('Cặp VĐV đang nằm trong danh sách Blacklist Top 3, vui lòng chọn đồng đội khác.');
      return;
    }
    if (
      showPartnerPicker &&
      pairMode === 'pair' &&
      drawRules.team_formation_mode === 'self_register' &&
      !partnerName.trim()
    ) {
      setError('Nội dung tự đăng ký đội yêu cầu chọn hoặc nhập tên đồng đội (hoặc chọn Đăng ký lẻ tìm cặp).');
      return;
    }
    if (
      showPartnerPicker &&
      pairMode === 'pair' &&
      !drawRules.enforce_blacklist &&
      !partnerName.trim()
    ) {
      setError('Nội dung đánh đôi yêu cầu nhập tên đồng đội.');
      return;
    }

    setSubmitting(true);
    let billImageUrl: string | null = null;

    if (billFile) {
      const ext = billFile.name.split('.').pop()?.toLowerCase() || 'jpg';
      const filePath = `${tournament.id}/${crypto.randomUUID()}.${ext}`;
      const { error: uploadErr } = await supabase.storage
        .from('registration-bills')
        .upload(filePath, billFile, { upsert: false });

      if (uploadErr) {
        setError(`Lỗi tải ảnh bill: ${uploadErr.message}`);
        setSubmitting(false);
        return;
      }
      billImageUrl = filePath;
    }

    const reviewFlag =
      selectedPairCheck.status === 'waived'
        ? 'waived'
        : fuzzyWarning
          ? 'fuzzy_warning'
          : 'clear';

    const effectivePairMode = showPartnerPicker ? pairMode : 'pair';

    const { error: insertErr } = await supabase.rpc(
      'register_event_entry_with_blacklist_check',
      {
        p_tournament_id: tournament.id,
        p_category_id: categoryId,
        p_player_id: selectedPlayerId || null,
        p_player_name: playerName.trim(),
        p_self_gender: effectiveSelfGender,
        p_phone: phone.trim() || null,
        p_pair_mode: effectivePairMode,
        p_fee_payment_scope: showPartnerPicker ? feePaymentScope : 'individual',
        p_partner_player_id:
          showPartnerPicker &&
          effectivePairMode === 'pair' &&
          partnerMode === 'roster' &&
          selectedPartnerId
            ? selectedPartnerId
            : null,
        p_partner_name:
          showPartnerPicker && effectivePairMode === 'pair' && partnerName.trim()
            ? partnerName.trim()
            : null,
        p_partner_phone:
          showPartnerPicker && effectivePairMode === 'pair' && partnerPhone.trim()
            ? partnerPhone.trim()
            : null,
        p_blacklist_review_flag: reviewFlag,
        p_bill_image_url: billImageUrl,
        p_notes: notes.trim() || null,
      },
    );

    setSubmitting(false);
    if (insertErr) {
      setError(formatServerError(insertErr.message));
      return;
    }

    setSubmitted(true);
  };

  if (submitted) {
    return (
      <div className="min-h-screen bg-[#F8F9FA] flex items-center justify-center p-4">
        <Card className="max-w-md w-full text-center border-slate-200 shadow-sm">
          <CardContent className="py-10 space-y-4">
            <CheckCircle2 className="w-14 h-14 text-[#0F3D2E] mx-auto" />
            <h2 className="text-xl font-bold text-gray-900">Đăng ký thành công!</h2>
            <p className="text-sm text-gray-600">
              Đơn đăng ký của bạn cho giải <strong>{tournament.name}</strong> đã được gửi tới Ban Tổ Chức.
              BTC sẽ kiểm tra và duyệt danh sách thi đấu sớm nhất.
            </p>
            <Button
              variant="outline"
              onClick={() => {
                setSubmitted(false);
                setSelectedPartnerId('');
                setPartnerName('');
                setPartnerPhone('');
                setBlockedAttempt(null);
                setBillFile(null);
                setNotes('');
              }}
            >
              Đăng ký thêm VĐV / nội dung khác
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F8F9FA] py-6 px-3 sm:px-4">
      <div className="max-w-xl mx-auto space-y-4">
        {/* Banner giải đấu — Nordic Sporty Christmas */}
        <Card className="border-slate-200 shadow-xs overflow-hidden">
          <CardHeader className="bg-gradient-to-r from-[#0F3D2E] to-[#165B43] text-white">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-white/15 border border-[#C9A227]/40 text-[#C9A227] flex items-center justify-center shrink-0">
                <Trophy className="w-6 h-6" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[#C9A227] uppercase tracking-wider truncate">
                  {tournament.clubName}
                </p>
                <CardTitle className="text-lg sm:text-xl text-white leading-snug">
                  {tournament.name}
                </CardTitle>
              </div>
            </div>
            <CardDescription className="pt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs sm:text-sm text-emerald-100">
              <span className="inline-flex items-center gap-1.5">
                <Calendar className="w-4 h-4 text-[#C9A227]" />
                {tournament.startDate}
                {tournament.endDate ? ` → ${tournament.endDate}` : ''}
              </span>
              {tournament.location && (
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="w-4 h-4 text-[#C9A227]" />
                  {tournament.location}
                </span>
              )}
            </CardDescription>
          </CardHeader>
        </Card>

        {!isRegistrationOpen ? (
          <Card className="border-slate-200">
            <CardContent className="py-8 text-center text-sm text-gray-600">
              Cổng đăng ký cho giải đấu này hiện đã đóng. Vui lòng liên hệ Ban Tổ Chức nếu cần hỗ trợ.
            </CardContent>
          </Card>
        ) : (
          <Card className="border-slate-200 shadow-xs">
            <CardHeader className="pb-3">
              <CardTitle className="text-base sm:text-lg text-[#0F3D2E]">
                Phiếu đăng ký thi đấu
              </CardTitle>
              <CardDescription className="text-xs sm:text-sm">
                Điền đầy đủ thông tin VĐV và đính kèm ảnh chuyển khoản lệ phí (nếu có).
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="reg-category">Nội dung thi đấu *</Label>
                  <select
                    id="reg-category"
                    value={categoryId}
                    onChange={(e) => {
                      setCategoryId(e.target.value);
                      setSelectedPartnerId('');
                      setPartnerName('');
                      setBlockedAttempt(null);
                    }}
                    className="h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm"
                    disabled={submitting}
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({CATEGORY_TYPE_LABELS[c.type] ?? c.type} –{' '}
                        {FORMAT_LABELS[c.format] ?? c.format})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Thanh xem luật Blacklist thu gọn mặc định */}
                {showBlacklistUI && (
                  <div className="rounded-xl border border-amber-200 bg-white overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setBlacklistExpanded((prev) => !prev)}
                      className="w-full min-h-[52px] px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-amber-50/50 transition-colors"
                    >
                      <span className="text-xs sm:text-sm font-semibold text-[#0F3D2E] flex items-center gap-2">
                        <span>🚫</span>
                        <span>
                          Blacklist Top {drawRules.blacklist_top_n} đang áp dụng (
                          {activeBlacklistCount} cặp)
                        </span>
                      </span>
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#C9A227] shrink-0">
                        {blacklistExpanded ? 'Thu gọn' : 'Xem'}
                        {blacklistExpanded ? (
                          <ChevronUp className="w-4 h-4" />
                        ) : (
                          <ChevronDown className="w-4 h-4" />
                        )}
                      </span>
                    </button>

                    {blacklistExpanded && (
                      <div className="border-t border-amber-100 px-3.5 py-3 bg-[#FFFDF7] space-y-3 max-h-72 overflow-y-auto">
                        {blacklistBySeason.length === 0 ? (
                          <p className="text-xs text-slate-500">
                            Chưa có cặp nào trong danh sách Blacklist của chuỗi giải này.
                          </p>
                        ) : (
                          blacklistBySeason.map((group) => (
                            <div key={group.label} className="space-y-1.5">
                              <p className="text-[11px] font-bold uppercase tracking-wider text-[#0F3D2E]">
                                {group.label}
                              </p>
                              <div className="flex flex-wrap gap-1.5">
                                {group.items.map((item) => (
                                  <span
                                    key={item.id ?? `${item.playerAId}-${item.playerBId}`}
                                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium border ${
                                      item.status === 'waived'
                                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800 line-through'
                                        : 'bg-red-50 border-red-200 text-red-800'
                                    }`}
                                  >
                                    <span>
                                      {item.playerAName} – {item.playerBName}
                                    </span>
                                    <span className="text-[10px] opacity-75">
                                      ({item.status === 'waived' ? 'Miễn trừ' : rankLabel(item.rank)})
                                    </span>
                                  </span>
                                ))}
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Chọn hồ sơ VĐV CLB (nếu CLB có danh bạ) */}
                {clubPlayers.length > 0 && (showBlacklistUI || showPartnerPicker) && (
                  <div className="space-y-1.5">
                    <Label htmlFor="self-roster-select" className="text-xs font-semibold text-[#0F3D2E]">
                      Chọn tên bạn trong danh bạ CLB {showBlacklistUI ? '(đối chiếu Blacklist tự động)' : ''}
                    </Label>
                    <select
                      id="self-roster-select"
                      value={selectedPlayerId}
                      onChange={(e) => handleSelectSelfFromRoster(e.target.value)}
                      className="h-10 w-full rounded-lg border border-emerald-200 bg-emerald-50/40 px-3 text-sm"
                      disabled={submitting}
                    >
                      <option value="">-- Chọn VĐV CLB (hoặc nhập tay bên dưới) --</option>
                      {clubPlayers.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                          {p.gender === 'male' ? ' (Nam)' : p.gender === 'female' ? ' (Nữ)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="player-name">Họ tên VĐV *</Label>
                    <Input
                      id="player-name"
                      value={playerName}
                      onChange={(e) => setPlayerName(e.target.value)}
                      placeholder="Nguyễn Văn A"
                      required
                      disabled={submitting}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="player-phone">Số điện thoại</Label>
                    <Input
                      id="player-phone"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="0901234567"
                      disabled={submitting}
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="player-gender">Giới tính *</Label>
                  {missingSelfGender ? (
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 space-y-2">
                      <p className="text-xs font-semibold text-amber-950">
                        Giới tính của bạn (chọn nhanh để lọc đồng đội phù hợp):
                      </p>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setGender('male');
                            setSelectedPartnerId('');
                            setPartnerName('');
                            setBlockedAttempt(null);
                          }}
                          className="min-h-[44px] rounded-xl border-2 border-emerald-200 bg-white hover:border-[#0F3D2E] text-sm font-bold text-[#0F3D2E] transition-colors"
                        >
                          👨 Nam
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setGender('female');
                            setSelectedPartnerId('');
                            setPartnerName('');
                            setBlockedAttempt(null);
                          }}
                          className="min-h-[44px] rounded-xl border-2 border-emerald-200 bg-white hover:border-[#0F3D2E] text-sm font-bold text-[#0F3D2E] transition-colors"
                        >
                          👩 Nữ
                        </button>
                      </div>
                    </div>
                  ) : (
                    <select
                      id="player-gender"
                      value={gender}
                      onChange={(e) => {
                        setGender(e.target.value as '' | 'male' | 'female');
                        setSelectedPartnerId('');
                        setPartnerName('');
                        setBlockedAttempt(null);
                      }}
                      className="h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm"
                      disabled={submitting}
                    >
                      <option value="">-- Chọn giới tính --</option>
                      <option value="male">Nam</option>
                      <option value="female">Nữ</option>
                    </select>
                  )}
                </div>

                {/* Chế độ Random Partner: Ẩn ô chọn đồng đội */}
                {isRandomDrawOnly && (
                  <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs sm:text-sm text-[#0F3D2E] flex items-start gap-2.5">
                    <Dices className="w-5 h-5 text-[#0F3D2E] shrink-0 mt-0.5" />
                    <p>
                      <strong>Hình thức Random Partner:</strong> Bạn chỉ cần đăng ký cá nhân, BTC sẽ quay ghép cặp trước giờ đấu
                      {drawRules.enforce_blacklist
                        ? ` (có áp dụng Blacklist Top ${drawRules.blacklist_top_n} xuyên mùa).`
                        : '.'}
                    </p>
                  </div>
                )}

                {/* Thông báo nếu VĐV hiện tại đã được ghép cặp trong nội dung này (kèm nút Tách cặp) */}
                {myActivePairReg && (
                  <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-xs sm:text-sm text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <p>
                      <strong>
                        {myActivePairReg.player_id === selectedPlayerId
                          ? myActivePairReg.partner_name || 'Đồng đội'
                          : myActivePairReg.player_name}
                      </strong>{' '}
                      đã đăng ký ghép cặp cùng bạn ở giải này.
                    </p>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={disputing}
                      onClick={handleDisputeMyPair}
                      className="h-8 text-xs border-red-300 text-red-700 hover:bg-red-50 shrink-0"
                    >
                      {disputing && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />}
                      Báo không đúng / Tách cặp
                    </Button>
                  </div>
                )}

                {disputeNotice && (
                  <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs">
                    {disputeNotice}
                  </div>
                )}

                {/* Chế độ Self-Register / Hybrid: Partner Picker thông minh */}
                {showPartnerPicker && (
                  <div className="p-3.5 sm:p-4 rounded-xl bg-white border border-emerald-200 space-y-3 shadow-2xs">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-xs font-bold text-[#0F3D2E] uppercase tracking-wide">
                          Chọn đồng đội ({drawRules.team_formation_mode === 'hybrid' ? 'Tùy chọn khóa cặp' : 'Nội dung đôi'})
                        </p>
                        {requiredPartnerGender && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-emerald-100 text-[#0F3D2E] text-[11px] font-bold">
                            Đang lọc: VĐV {requiredPartnerGender === 'female' ? 'Nữ' : 'Nam'}
                          </span>
                        )}
                      </div>
                      <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0F3D2E] cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={pairMode === 'solo_looking'}
                          onChange={(e) => {
                            const next = e.target.checked ? 'solo_looking' : 'pair';
                            setPairMode(next);
                            if (next === 'solo_looking') {
                              setSelectedPartnerId('');
                              setPartnerName('');
                              setBlockedAttempt(null);
                              setFeePaymentScope('individual');
                            }
                          }}
                          className="h-4 w-4 rounded border-gray-300 text-[#0F3D2E]"
                        />
                        Chưa có partner (Đăng ký lẻ tìm cặp)
                      </label>
                    </div>

                    {pairMode === 'solo_looking' ? (
                      <div className="p-3 rounded-lg bg-emerald-50/70 border border-emerald-200 text-xs text-[#0F3D2E]">
                        🟢 Đơn của bạn sẽ hiện đầu danh sách <strong>Đang tìm cặp</strong> để đồng đội khác chọn và tự động gộp thành 1 cặp duy nhất.
                      </div>
                    ) : (
                      <>
                        {clubPlayers.length > 0 && (
                          <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-50 text-xs">
                            <button
                              type="button"
                              onClick={() => {
                                setPartnerMode('roster');
                                setBlockedAttempt(null);
                              }}
                              className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                                partnerMode === 'roster'
                                  ? 'bg-[#0F3D2E] text-white'
                                  : 'text-slate-600'
                              }`}
                            >
                              Danh bạ CLB
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setPartnerMode('custom');
                                setSelectedPartnerId('');
                                setBlockedAttempt(null);
                              }}
                              className={`px-2.5 py-1 rounded-md font-medium transition-colors inline-flex items-center gap-1 ${
                                partnerMode === 'custom'
                                  ? 'bg-[#0F3D2E] text-white'
                                  : 'text-slate-600'
                              }`}
                            >
                              <UserPlus className="w-3 h-3" />
                              Khách mời
                            </button>
                          </div>
                        )}

                        {partnerMode === 'roster' && clubPlayers.length > 0 ? (
                          <div className="space-y-2">
                            <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 rounded-lg border border-slate-200 bg-slate-50/40">
                              {sortedPartners.map(({ partner, eligibility }) => {
                                const isTaken = eligibility.status === 'blocked_already_paired';
                                const isBlocked = eligibility.status === 'blocked_blacklist';
                                const isSolo = eligibility.status === 'eligible_solo_looking';
                                const isNeedsVerify = eligibility.status === 'needs_gender_verify';
                                const isWaived = Boolean(eligibility.wasWaived);
                                const isSelected = selectedPartnerId === partner.id;
                                const blEntry = eligibility.blacklistEntry;

                                return (
                                  <button
                                    key={partner.id}
                                    type="button"
                                    disabled={isTaken}
                                    onClick={() => handlePickPartner(partner)}
                                    className={`w-full min-h-[44px] px-3 py-2 flex items-center justify-between gap-2 text-left text-sm transition-colors ${
                                      isTaken
                                        ? 'bg-slate-100/80 text-slate-400 cursor-not-allowed'
                                        : isBlocked
                                          ? 'bg-red-50/40 text-slate-400 cursor-not-allowed'
                                          : isNeedsVerify
                                            ? 'bg-slate-50/70 text-slate-500 hover:bg-slate-100'
                                            : isSelected
                                              ? 'bg-emerald-50 text-[#0F3D2E] font-semibold'
                                              : isSolo
                                                ? 'bg-emerald-50/40 hover:bg-emerald-50 text-slate-900'
                                                : 'bg-white hover:bg-slate-50 text-slate-800'
                                    }`}
                                  >
                                    <span className="truncate">
                                      {partner.name}
                                      {partner.gender === 'male'
                                        ? ' · Nam'
                                        : partner.gender === 'female'
                                          ? ' · Nữ'
                                          : ''}
                                    </span>
                                    {isTaken && (
                                      <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-200 text-slate-600 text-[11px] font-semibold">
                                        🔒 Đã ghép với {eligibility.pairedWithName}
                                      </span>
                                    )}
                                    {isBlocked && blEntry && (
                                      <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-100 text-red-700 text-[11px] font-semibold">
                                        🚫 {rankLabel(blEntry.rank)} {blEntry.seasonLabel}
                                      </span>
                                    )}
                                    {isSolo && !isSelected && (
                                      <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-semibold">
                                        🟢 Đang tìm cặp
                                      </span>
                                    )}
                                    {isNeedsVerify && !isSelected && (
                                      <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-semibold">
                                        ⚠️ Chưa rõ giới tính
                                      </span>
                                    )}
                                    {isWaived && !isSelected && !isTaken && !isBlocked && (
                                      <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-semibold">
                                        <ShieldCheck className="w-3 h-3" />
                                        Đã được BTC miễn trừ
                                      </span>
                                    )}
                                    {!isBlocked && !isTaken && isSelected && (
                                      <span className="shrink-0 text-xs font-bold text-[#0F3D2E]">
                                        ✓ Đã chọn{isSolo ? ' (Tự động gộp)' : ''}
                                      </span>
                                    )}
                                  </button>
                                );
                              })}
                            </div>

                            {blockedAttempt && (
                              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 text-xs sm:text-sm space-y-1">
                                <p className="font-bold flex items-center gap-1.5">
                                  <Ban className="w-4 h-4 shrink-0" />
                                  Không thể đăng ký cùng {blockedAttempt.partnerName}
                                </p>
                                <p>
                                  Cặp đôi của bạn đã đạt{' '}
                                  <strong>
                                    {rankLabel(blockedAttempt.entry.rank)} {blockedAttempt.entry.seasonLabel}
                                  </strong>{' '}
                                  và nằm trong Blacklist Top {drawRules.blacklist_top_n}. Vui lòng chọn đồng đội khác hoặc liên hệ BTC nếu cần miễn trừ.
                                </p>
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="space-y-3">
                            {requiredPartnerGender && (
                              <p className="text-xs font-semibold text-[#0F3D2E] bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                                Giới tính đồng đội bắt buộc:{' '}
                                <strong>{requiredPartnerGender === 'female' ? 'Nữ' : 'Nam'}</strong>
                              </p>
                            )}
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <div className="space-y-1.5">
                                <Label htmlFor="partner-name">Họ tên đồng đội *</Label>
                                <Input
                                  id="partner-name"
                                  value={partnerName}
                                  onChange={(e) => setPartnerName(e.target.value)}
                                  placeholder="Trần Thị B"
                                  required={
                                    showPartnerPicker &&
                                    pairMode === 'pair' &&
                                    drawRules.team_formation_mode !== 'hybrid'
                                  }
                                  disabled={submitting}
                                />
                              </div>
                              <div className="space-y-1.5">
                                <Label htmlFor="partner-phone">SĐT đồng đội</Label>
                                <Input
                                  id="partner-phone"
                                  value={partnerPhone}
                                  onChange={(e) => setPartnerPhone(e.target.value)}
                                  placeholder="0907654321"
                                  disabled={submitting}
                                />
                              </div>
                            </div>

                            {fuzzyWarning && (
                              <div className="p-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-xs sm:text-sm flex items-start gap-2">
                                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                                <p>
                                  Tên bạn nhập trùng với{' '}
                                  <strong>
                                    {fuzzyWarning.playerAId === selectedPlayerId
                                      ? fuzzyWarning.playerBName
                                      : fuzzyWarning.playerAName}
                                  </strong>{' '}
                                  trong danh sách Blacklist ({fuzzyWarning.seasonLabel}). Nếu đúng là cùng một người, BTC sẽ không thể duyệt cặp này.
                                </p>
                              </div>
                            )}
                          </div>
                        )}

                        {/* Tùy chọn Lệ phí */}
                        <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-slate-700">Lệ phí tham dự:</span>
                          <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-50">
                            <button
                              type="button"
                              onClick={() => setFeePaymentScope('pair_combined')}
                              className={`px-2.5 py-1 rounded-md font-medium ${
                                feePaymentScope === 'pair_combined'
                                  ? 'bg-[#0F3D2E] text-white'
                                  : 'text-slate-600'
                              }`}
                            >
                              Đóng chung cả cặp (×2)
                            </button>
                            <button
                              type="button"
                              onClick={() => setFeePaymentScope('individual')}
                              className={`px-2.5 py-1 rounded-md font-medium ${
                                feePaymentScope === 'individual'
                                  ? 'bg-[#0F3D2E] text-white'
                                  : 'text-slate-600'
                              }`}
                            >
                              Mỗi người đóng riêng
                            </button>
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                )}

                <div className="space-y-2">
                  <Label htmlFor="bill-upload">Ảnh chuyển khoản lệ phí (Bill)</Label>
                  <label
                    htmlFor="bill-upload"
                    className="flex items-center justify-center gap-2 border-2 border-dashed border-gray-300 rounded-lg p-4 cursor-pointer hover:border-[#0F3D2E] transition-colors text-sm text-gray-600"
                  >
                    <Upload className="w-4 h-4 text-gray-400" />
                    {billFile ? billFile.name : 'Chọn ảnh bill (JPG, PNG...)'}
                    <input
                      id="bill-upload"
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => setBillFile(e.target.files?.[0] ?? null)}
                      disabled={submitting}
                    />
                  </label>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="reg-notes">Ghi chú cho BTC (trình độ, khung giờ...)</Label>
                  <Textarea
                    id="reg-notes"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="VD: Trình 3.0, xin đánh ca sáng..."
                    disabled={submitting}
                  />
                </div>

                {error && (
                  <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm">
                    {error}
                  </div>
                )}

                <Button
                  type="submit"
                  className="w-full bg-[#0F3D2E] hover:bg-[#165B43] text-white"
                  size="lg"
                  disabled={submitting || isSubmitBlocked}
                >
                  {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  Gửi đăng ký thi đấu
                </Button>
              </form>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
