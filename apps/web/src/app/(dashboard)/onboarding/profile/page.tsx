'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ImagePlus,
  Loader2,
  Lock,
  MapPin,
  Navigation,
  Phone,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import {
  VIETNAM_REGIONS,
  findVietnamRegion,
  normalizeVnRegionName,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { isRetryableSupabaseAuthError } from '@/lib/auth/login-helpers';
import { cropAndCompressProfileImage } from '@/lib/image-compress';
import { resolveMediaUrl, uploadMediaToR2 } from '@/lib/media/storage-adapter';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

interface GhostCandidate {
  id: string;
  club_id: string;
  name: string;
  clubName: string;
  matchedBy: 'phone' | 'name';
}

import {
  MetallicRacketIcon,
  PUBLIC_SKILL_TIERS,
  type PublicSkillTierCode,
} from '@/components/skill/skill-badges';

type SkillTierValue = PublicSkillTierCode;

const SKILL_TIERS = PUBLIC_SKILL_TIERS.map((t) => ({
  value: t.code,
  label: t.name,
  desc: t.shortDesc,
}));

const COURT_POSITIONS = ['Ô 1', 'Ô 2'] as const;
type CourtPosition = (typeof COURT_POSITIONS)[number];

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase();
  }
  return name.slice(0, 2).toUpperCase() || 'PG';
}

export default function OnboardingProfilePage() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const [userId, setUserId] = useState<string | null>(null);
  const [hasProfileRow, setHasProfileRow] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [metaFullName, setMetaFullName] = useState<string | null>(null);
  const [gender, setGender] = useState<'male' | 'female' | 'other' | null>(null);
  const [phoneNumber, setPhoneNumber] = useState('');
  const [skillTier, setSkillTier] = useState<SkillTierValue>('tier_2');
  const [dominantHand, setDominantHand] = useState<'right' | 'left'>('right');
  const [courtPosition, setCourtPosition] = useState<CourtPosition | null>(null);
  const [bio, setBio] = useState('');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  const [showExtras, setShowExtras] = useState(false);
  const [homeCity, setHomeCity] = useState('');
  const [homeDistrict, setHomeDistrict] = useState('');
  const [homeCoords, setHomeCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [gpsStatus, setGpsStatus] = useState<'idle' | 'loading' | 'ok' | 'err'>('idle');
  const [gpsMsg, setGpsMsg] = useState<string | null>(null);

  const [ghostCandidates, setGhostCandidates] = useState<GhostCandidate[]>([]);
  const [claimedIds, setClaimedIds] = useState<string[]>([]);
  const [uploading, setUploading] = useState<'avatar' | 'cover' | null>(null);
  const [saving, setSaving] = useState(false);
  const [phoneDuplicateWarning, setPhoneDuplicateWarning] = useState(false);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const init = async () => {
      const {
        data: { session },
      } = await supabase.auth.getSession();

      const {
        data: { user: fetchedUser },
        error: userError,
      } = await supabase.auth.getUser();

      if (cancelled) return;

      let resolvedUser =
        fetchedUser ??
        (isRetryableSupabaseAuthError(userError) ? (session?.user ?? null) : null);

      if (!resolvedUser) {
        // Wait briefly for client session hydration before treating as logged out
        await new Promise((resolve) => window.setTimeout(resolve, 150));
        if (cancelled) return;
        const {
          data: { session: retrySession },
        } = await supabase.auth.getSession();
        if (!retrySession?.user) {
          router.replace('/login?reauth=1&next=/onboarding/profile');
          return;
        }
        resolvedUser = retrySession.user;
      }

      setUserId(resolvedUser.id);

      const metaName =
        (resolvedUser.user_metadata?.full_name as string | undefined) ||
        (resolvedUser.user_metadata?.name as string | undefined) ||
        null;
      setMetaFullName(metaName);

      const rawMetaSkill = resolvedUser.user_metadata?.skill_tier as string | undefined;
      if (rawMetaSkill === 'tier_1' || rawMetaSkill === 'so_cap') {
        setSkillTier('tier_1');
      } else if (rawMetaSkill === 'tier_2' || rawMetaSkill === 'trung_cap') {
        setSkillTier('tier_2');
      } else if (rawMetaSkill === 'tier_3' || rawMetaSkill === 'nang_cao') {
        setSkillTier('tier_3');
      } else if (rawMetaSkill === 'tier_4') {
        setSkillTier('tier_4');
      }

      const [{ data: prof }, { data: privateContact }, { data: locPref }] = await Promise.all([
        supabase
          .from('profiles')
          .select('name, display_name, full_name, bio, avatar_url, cover_url, dominant_hand, play_style, gender')
          .eq('id', resolvedUser.id)
          .maybeSingle(),
        supabase
          .from('profile_private_contacts')
          .select('phone_number')
          .eq('user_id', resolvedUser.id)
          .maybeSingle(),
        (
          supabase as unknown as {
            from: (tbl: string) => {
              select: (cols: string) => {
                eq: (k: string, v: string) => {
                  maybeSingle: () => Promise<{
                    data: {
                      home_city: string | null;
                      home_district: string | null;
                      lat: number | null;
                      lng: number | null;
                      location_mode: string | null;
                    } | null;
                  }>;
                };
              };
            };
          }
        )
          .from('user_location_preferences')
          .select('home_city, home_district, lat, lng, location_mode')
          .eq('user_id', resolvedUser.id)
          .maybeSingle(),
      ]);

      if (cancelled) return;

      if (privateContact?.phone_number) {
        setPhoneNumber(privateContact.phone_number);
      }

      if (locPref) {
        if (locPref.home_city) setHomeCity(normalizeVnRegionName(locPref.home_city) ?? locPref.home_city);
        if (locPref.home_district) setHomeDistrict(locPref.home_district);
        if (locPref.location_mode === 'gps' && locPref.lat != null && locPref.lng != null) {
          setHomeCoords({ lat: locPref.lat, lng: locPref.lng });
          setGpsStatus('ok');
        }
      }

      if (prof) {
        setHasProfileRow(true);
        setDisplayName(prof.display_name || prof.name || metaName || '');
        if (prof.full_name) setMetaFullName(prof.full_name);
        if (prof.gender === 'male' || prof.gender === 'female' || prof.gender === 'other') {
          setGender(prof.gender);
        }
        setBio(prof.bio || '');
        setAvatarUrl(prof.avatar_url || null);
        setCoverUrl(prof.cover_url || null);
        if (prof.dominant_hand === 'left' || prof.dominant_hand === 'right') {
          setDominantHand(prof.dominant_hand);
        }
        if (prof.play_style === 'Ô 1' || prof.play_style === 'Ô 2') {
          setCourtPosition(prof.play_style);
        }
      } else if (metaName) {
        setDisplayName(metaName);
      }
    };
    void init();
    return () => {
      cancelled = true;
    };
  }, [supabase, router]);

  // Auto-suggest Ghost Players when typing display_name or phoneNumber
  useEffect(() => {
    const q = displayName.trim();
    const digits = phoneNumber.replace(/\D/g, '');
    if (!userId || (q.length < 2 && digits.length < 9)) {
      setGhostCandidates([]);
      return;
    }

    const timer = setTimeout(async () => {
      const merged = new Map<string, GhostCandidate>();

      // 1. Phone-based exact/last-9-digit match (highest confidence)
      if (digits.length >= 9) {
        const { data: phoneMatches } = await supabase.rpc('find_ghost_players_by_phone', {
          p_phone: phoneNumber,
        });
        for (const pm of phoneMatches ?? []) {
          merged.set(pm.id, {
            id: pm.id,
            club_id: pm.club_id,
            name: pm.name,
            clubName: pm.club_name,
            matchedBy: 'phone',
          });
        }
      }

      // 2. Display name match within user's clubs
      if (q.length >= 2) {
        const { data: memberships } = await supabase
          .from('club_members')
          .select('club_id, clubs(name)')
          .eq('user_id', userId)
          .eq('status', 'active');

        const clubIds = (memberships ?? []).map((m) => m.club_id);
        if (clubIds.length > 0) {
          const clubMap = new Map(
            (memberships ?? []).map((m) => [
              m.club_id,
              (m.clubs as unknown as { name: string } | null)?.name ?? 'CLB',
            ]),
          );

          const { data: players } = await supabase
            .from('players')
            .select('id, club_id, name')
            .in('club_id', clubIds)
            .is('profile_id', null)
            .ilike('name', `%${q}%`)
            .limit(3);

          for (const p of players ?? []) {
            if (!merged.has(p.id)) {
              merged.set(p.id, {
                id: p.id,
                club_id: p.club_id,
                name: p.name,
                clubName: clubMap.get(p.club_id) ?? 'CLB',
                matchedBy: 'name',
              });
            }
          }
        }
      }

      setGhostCandidates(Array.from(merged.values()).slice(0, 5));
    }, 300);

    return () => clearTimeout(timer);
  }, [displayName, phoneNumber, userId, supabase]);

  // Check gently if entered phone matches another active account (never allows user self-merge)
  useEffect(() => {
    const trimmed = phoneNumber.trim();
    if (!userId || trimmed.length < 9) {
      setPhoneDuplicateWarning(false);
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      void (supabase as any)
        .rpc('check_my_phone_duplicate', { p_phone: trimmed })
        .then(({ data }: { data: boolean | null }) => {
          if (active) setPhoneDuplicateWarning(Boolean(data));
        })
        .catch(() => {});
    }, 350);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [phoneNumber, supabase, userId]);

  const handleImageSelect = async (mode: 'avatar' | 'cover', file: File) => {
    if (!userId) return;
    setUploading(mode);
    setMsg(null);
    try {
      const webpBlob = await cropAndCompressProfileImage(file, mode);
      const folder = mode === 'avatar' ? `avatars/${userId}` : `covers/${userId}`;
      const uploaded = await uploadMediaToR2(webpBlob, {
        scope: 'public-assets',
        folder,
        fallbackPath: `profiles/${userId}/${mode}-${Date.now()}.webp`,
      });

      if (mode === 'avatar') setAvatarUrl(uploaded.path);
      else setCoverUrl(uploaded.path);
    } catch (err) {
      setMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Không thể xử lý ảnh. Vui lòng thử ảnh khác.',
      });
    } finally {
      setUploading(null);
    }
  };

  const handleClaimGhost = async (candidate: GhostCandidate) => {
    const { error } = await supabase.rpc('request_ghost_player_claim_review', {
      p_club_id: candidate.club_id,
      p_player_id: candidate.id,
    });
    if (error) {
      setMsg({ type: 'err', text: `Không thể gửi yêu cầu liên kết: ${error.message}` });
    } else {
      setClaimedIds((prev) => [...prev, candidate.id]);
      setMsg({
        type: 'ok',
        text: `Đã gửi yêu cầu liên kết hồ sơ VĐV "${candidate.name}" (${candidate.clubName}) tới Ban quản trị xác nhận!`,
      });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userId || !displayName.trim()) {
      setMsg({ type: 'err', text: 'Vui lòng nhập tên gọi trên sân của bạn.' });
      return;
    }
    if (!gender) {
      setMsg({ type: 'err', text: 'Vui lòng chọn giới tính của bạn.' });
      return;
    }
    const normalizedPhone = phoneNumber.trim();
    if (!normalizedPhone) {
      setMsg({ type: 'err', text: 'Vui lòng nhập số điện thoại liên hệ.' });
      return;
    }
    if (!/^[0-9+\-\s().]{8,20}$/.test(normalizedPhone)) {
      setMsg({ type: 'err', text: 'Số điện thoại không hợp lệ (8-20 ký tự số).' });
      return;
    }

    setSaving(true);
    setMsg(null);

    const trimmedName = displayName.trim();
    const payload = {
      name: trimmedName,
      display_name: trimmedName,
      full_name: metaFullName || trimmedName,
      gender,
      bio: bio.trim() || null,
      avatar_url: avatarUrl,
      cover_url: coverUrl,
      dominant_hand: dominantHand,
      play_style: courtPosition,
      onboarding_completed_at: new Date().toISOString(),
    };

    const { error } = hasProfileRow
      ? await supabase.from('profiles').update(payload).eq('id', userId)
      : await supabase.from('profiles').upsert({ id: userId, ...payload }, { onConflict: 'id' });

    if (error) {
      setSaving(false);
      setMsg({ type: 'err', text: `Lỗi lưu hồ sơ: ${error.message}` });
      return;
    }

    // Persist private phone contact in RLS-locked table + sync skill_tier/gender to linked players
    const [{ error: contactErr }] = await Promise.all([
      supabase.from('profile_private_contacts').upsert(
        {
          user_id: userId,
          phone_number: normalizedPhone || null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' },
      ),
      supabase.auth.updateUser({ data: { skill_tier: skillTier } }),
      supabase.rpc('set_initial_hidden_skill_tier', { p_tier_code: skillTier }),
      supabase
        .from('players')
        .update({ skill_tier: skillTier, ...(gender ? { gender } : {}) })
        .eq('profile_id', userId),
      homeCoords || homeCity.trim()
        ? (
            supabase as unknown as {
              rpc: (
                fn: string,
                args: Record<string, unknown>,
              ) => Promise<{ error: { message: string } | null }>;
            }
          )
            .rpc('upsert_my_location_preference', {
              p_mode: homeCoords ? 'gps' : 'region',
              p_city: homeCity.trim() || null,
              p_district: homeDistrict.trim() || null,
              p_lat: homeCoords?.lat ?? null,
              p_lng: homeCoords?.lng ?? null,
              p_radius_km: 20,
            })
            .catch(() => ({ error: null }))
        : Promise.resolve({ error: null }),
    ]);

    if (contactErr) {
      setSaving(false);
      setMsg({ type: 'err', text: `Đã lưu hồ sơ nhưng lỗi lưu SĐT: ${contactErr.message}` });
      return;
    }

    setSaving(false);
    router.push('/dashboard');
    router.refresh();
  };

  const activeSkillLabel = useMemo(
    () => SKILL_TIERS.find((t) => t.value === skillTier)?.label ?? 'Trung cấp',
    [skillTier],
  );

  const visibleGhosts = ghostCandidates.filter((c) => !claimedIds.includes(c.id));

  return (
    <div className="min-h-[100dvh] bg-[#F8F9FA] pb-[calc(6.5rem+env(safe-area-inset-bottom))]">
      <form onSubmit={handleSubmit} className="mx-auto max-w-md space-y-4 px-4 pt-[max(0.75rem,env(safe-area-inset-top))]">
        {/* Title */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-lg font-extrabold tracking-tight text-[#0F172A]">
              Thiết lập hồ sơ cá nhân
            </h1>
            <p className="text-xs text-[#64748B]">5 giây lên sân cùng CLB PickGo</p>
          </div>
          <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] px-2.5 py-1 text-[11px] font-bold text-[#0F3D2E]">
            <Sparkles className="h-3 w-3 text-[#C9A227]" /> 2026
          </span>
        </div>

        {/* 1. Live Preview Hero Card (Nordic Pine + Champagne Gold Court Watermark) */}
        <div>
          <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#0F3D2E] to-[#165B43] p-4 text-white shadow-lg">
            {coverUrl && (
              <>
                <img
                  src={resolveMediaUrl(coverUrl) ?? coverUrl}
                  alt="Ảnh bìa VĐV"
                  className="absolute inset-0 h-full w-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#09241B]/90 via-[#0F3D2E]/75 to-[#0F3D2E]/50" />
              </>
            )}

            {/* Pickleball Court Watermark (10% opacity Champagne Gold) */}
            <svg
              aria-hidden
              viewBox="0 0 260 130"
              className="pointer-events-none absolute inset-0 h-full w-full opacity-10"
              fill="none"
            >
              <rect x="14" y="12" width="232" height="106" stroke="#C9A227" strokeWidth="1.5" />
              <line x1="130" y1="12" x2="130" y2="118" stroke="#C9A227" strokeWidth="1.5" />
              <line x1="88" y1="12" x2="88" y2="118" stroke="#C9A227" strokeWidth="1.2" />
              <line x1="172" y1="12" x2="172" y2="118" stroke="#C9A227" strokeWidth="1.2" />
            </svg>

            {/* Top-right pill: Đổi ảnh bìa */}
            <div className="relative z-10 flex items-center justify-between">
              <span className="text-[10px] font-bold uppercase tracking-[0.15em] text-[#C9A227]">
                Thẻ VĐV PickGo
              </span>
              <label className="min-h-[44px] inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-white/20 bg-black/35 px-3.5 py-1.5 text-[11px] font-semibold text-white backdrop-blur transition hover:bg-black/50">
                <ImagePlus className="h-3.5 w-3.5" />
                {uploading === 'cover' ? 'Đang nén WebP...' : 'Đổi ảnh bìa'}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  disabled={uploading !== null}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleImageSelect('cover', f);
                  }}
                />
              </label>
            </div>

            {/* Avatar 76x76 + Live Name & Skill Badge */}
            <div className="relative z-10 mt-4 flex items-center gap-3.5">
              <label className="relative h-[76px] w-[76px] shrink-0 cursor-pointer">
                <div className="flex h-full w-full items-center justify-center overflow-hidden rounded-full border-2 border-[#C9A227] bg-[#09241B] text-xl font-black text-[#C9A227] shadow-md">
                  {avatarUrl ? (
                    <img src={resolveMediaUrl(avatarUrl) ?? avatarUrl} alt="Avatar" className="h-full w-full object-cover" />
                  ) : (
                    <span>{getInitials(displayName || 'PG')}</span>
                  )}
                </div>
                <span className="absolute -bottom-0.5 -right-0.5 flex h-7 w-7 items-center justify-center rounded-full border-2 border-[#0F3D2E] bg-[#C9A227] text-[#0F172A] shadow">
                  {uploading === 'avatar' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Camera className="h-3.5 w-3.5" />
                  )}
                </span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  disabled={uploading !== null}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleImageSelect('avatar', f);
                  }}
                />
              </label>

              <div className="min-w-0 flex-1">
                <p className="truncate text-lg font-extrabold tracking-tight text-white">
                  {displayName.trim() || 'Tên của bạn trên sân'}
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  <span className="rounded-full bg-[#C9A227] px-2.5 py-0.5 text-[11px] font-extrabold text-[#0F172A]">
                    {activeSkillLabel}
                  </span>
                  <span className="rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-semibold text-white">
                    {dominantHand === 'left' ? 'Tay trái' : 'Tay phải'}
                  </span>
                  {courtPosition && (
                    <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-100">
                      Vị trí: {courtPosition}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>
          <p className="mt-1.5 text-center text-[11px] text-slate-400">
            Ảnh tự động cắt &amp; nén WebP siêu nhẹ (Avatar ≤ 100KB • Bìa ≤ 300KB)
          </p>
        </div>

        {/* 2. Ghost Player 1-Tap Claim Suggestion */}
        {visibleGhosts.length > 0 && (
          <div className="space-y-2 rounded-2xl border border-[#C9A227] bg-[#FEF3C7] p-3.5 shadow-sm">
            <div className="flex items-center gap-2 text-xs font-bold text-[#92400E]">
              <UserCheck className="h-4 w-4 shrink-0 text-[#0F3D2E]" />
              <span>Phát hiện hồ sơ VĐV trùng khớp trong CLB của bạn!</span>
            </div>
            {visibleGhosts.map((g) => (
              <div
                key={g.id}
                className="flex items-center justify-between gap-2 rounded-xl bg-white/90 p-2.5"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <p className="truncate text-sm font-bold text-[#0F172A]">{g.name}</p>
                    <span
                      className={cn(
                        'shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold',
                        g.matchedBy === 'phone'
                          ? 'bg-emerald-100 text-[#0F3D2E]'
                          : 'bg-amber-100 text-amber-800',
                      )}
                    >
                      {g.matchedBy === 'phone' ? 'Trùng SĐT' : 'Trùng tên'}
                    </span>
                  </div>
                  <p className="truncate text-[11px] text-[#64748B]">{g.clubName}</p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void handleClaimGhost(g)}
                  className="min-h-[44px] shrink-0 rounded-xl bg-[#0F3D2E] px-3 text-xs font-bold text-white hover:bg-[#165B43]"
                >
                  Yêu cầu liên kết
                </Button>
              </div>
            ))}
          </div>
        )}

        {/* Step 1: Display Name */}
        <div className="space-y-1.5 rounded-2xl border border-[#E5E7EB] bg-white p-4 shadow-sm">
          <label htmlFor="display_name" className="block text-xs font-bold uppercase tracking-wider text-[#0F3D2E]">
            1. Tên gọi trên sân *
          </label>
          <Input
            id="display_name"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="VD: Minh Pickle, Anh Tuấn..."
            required
            className="h-[48px] rounded-[12px] border-slate-200 text-base font-semibold focus-visible:ring-[#0F3D2E]"
          />
        </div>

        {/* Step 2: Gender */}
        <div className="space-y-2 rounded-2xl border border-[#E5E7EB] bg-white p-4 shadow-sm">
          <span className="block text-xs font-bold uppercase tracking-wider text-[#0F3D2E]">
            2. Giới tính *
          </span>
          <div className="grid grid-cols-3 gap-2.5">
            {[
              { value: 'male' as const, label: 'Nam' },
              { value: 'female' as const, label: 'Nữ' },
              { value: 'other' as const, label: 'Khác' },
            ].map((g) => {
              const active = gender === g.value;
              return (
                <button
                  key={g.value}
                  type="button"
                  onClick={() => setGender(g.value)}
                  className={cn(
                    'flex min-h-[44px] items-center justify-center rounded-xl border text-xs font-bold transition-all',
                    active
                      ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E] ring-1 ring-[#0F3D2E]'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50',
                  )}
                >
                  {g.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Step 3: Private Phone Number */}
        <div className="space-y-1.5 rounded-2xl border border-[#E5E7EB] bg-white p-4 shadow-sm">
          <label
            htmlFor="private_phone"
            className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#0F3D2E]"
          >
            <Lock className="h-3.5 w-3.5 text-[#C9A227]" />
            3. Số điện thoại liên hệ (Bảo mật) *
          </label>
          <div className="relative">
            <Phone className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input
              id="private_phone"
              type="tel"
              inputMode="tel"
              required
              value={phoneNumber}
              onChange={(e) => setPhoneNumber(e.target.value)}
              placeholder="VD: 0912 345 678"
              className="h-[48px] rounded-[12px] border-slate-200 pl-10 text-base font-medium focus-visible:ring-[#0F3D2E]"
            />
          </div>
          <p className="text-[11px] leading-relaxed text-[#64748B]">
            Bảo mật tuyệt đối: Thành viên khác không thể thấy SĐT này. Chỉ Chủ CLB, Phó nhóm &amp; BTC giải nơi bạn tham gia/đăng ký mới được xem để liên hệ xếp lịch.
          </p>
          {phoneDuplicateWarning && (
            <p
              role="note"
              className="rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-2 text-[11px] font-medium leading-relaxed text-amber-900"
            >
              Số điện thoại này đang trùng với một hồ sơ khác trên hệ thống. Nếu bạn bị tạo nhầm 2 tài khoản, vui lòng liên hệ Quản trị viên PickGo để hỗ trợ gộp hồ sơ.
            </p>
          )}
        </div>

        {/* Step 4: Skill Tier (4 Metallic Rackets in 2x2 grid) */}
        <div className="space-y-2 rounded-2xl border border-[#E5E7EB] bg-white p-4 shadow-sm">
          <span className="block text-xs font-bold uppercase tracking-wider text-[#0F3D2E]">
            4. Trình độ hiện tại
          </span>
          <div className="grid grid-cols-2 gap-2.5">
            {SKILL_TIERS.map((tier) => {
              const active = skillTier === tier.value;
              return (
                <button
                  key={tier.value}
                  type="button"
                  onClick={() => setSkillTier(tier.value)}
                  className={cn(
                    'relative flex min-h-[72px] flex-col items-start justify-center rounded-xl border p-3 text-left transition-all',
                    active
                      ? 'border-[#0F3D2E] bg-[#ECFDF5] ring-1 ring-[#0F3D2E]'
                      : 'border-slate-200 bg-white hover:bg-slate-50',
                  )}
                >
                  {active && (
                    <span className="absolute right-2 top-2 flex h-4 w-4 items-center justify-center rounded-full bg-[#0F3D2E] text-white">
                      <Check className="h-2.5 w-2.5" />
                    </span>
                  )}
                  <div className="flex items-center gap-1.5">
                    <MetallicRacketIcon tierCode={tier.value} className="h-4 w-4 shrink-0" />
                    <span className="text-xs font-extrabold text-[#0F172A]">{tier.label}</span>
                  </div>
                  <span className="mt-1 text-[11px] leading-tight text-[#64748B]">
                    {tier.desc}
                  </span>
                </button>
              );
            })}
          </div>
          <p className="text-[11px] text-[#64748B]">
            Hệ thống tự động hiệu chỉnh khi bạn thi đấu các trận xác minh
          </p>
        </div>

        {/* Step 5: Khu vực sinh hoạt (Tìm CLB gần sân bạn) */}
        <div className="space-y-2.5 rounded-2xl border border-[#E5E7EB] bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#0F3D2E]">
              <MapPin className="h-3.5 w-3.5 text-[#C9A227]" />
              5. Khu vực sinh hoạt
            </span>
            <button
              type="button"
              disabled={gpsStatus === 'loading'}
              onClick={() => {
                if (typeof navigator === 'undefined' || !navigator.geolocation) {
                  setGpsStatus('err');
                  setGpsMsg('Trình duyệt không hỗ trợ GPS. Hãy chọn Tỉnh/Thành phố.');
                  return;
                }
                setGpsStatus('loading');
                setGpsMsg(null);
                navigator.geolocation.getCurrentPosition(
                  (pos) => {
                    setHomeCoords({
                      lat: Number(pos.coords.latitude.toFixed(6)),
                      lng: Number(pos.coords.longitude.toFixed(6)),
                    });
                    setGpsStatus('ok');
                    setGpsMsg('Đã lưu vị trí GPS để tìm CLB gần bạn.');
                  },
                  () => {
                    setGpsStatus('err');
                    setGpsMsg('Chưa cấp quyền vị trí. Bạn có thể chọn Tỉnh/Thành phố bên dưới.');
                  },
                  { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
                );
              }}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-[#C9A227]/60 bg-[#FFFBEB] px-3 text-[11px] font-bold text-[#0F172A] hover:bg-[#FEF3C7]"
            >
              {gpsStatus === 'loading' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Navigation className="h-3.5 w-3.5 text-[#0F3D2E]" />
              )}
              <span>{homeCoords ? 'Đã lấy vị trí' : '📍 Lấy vị trí'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <select
              value={homeCity}
              onChange={(e) => {
                setHomeCity(e.target.value);
                setHomeDistrict('');
              }}
              aria-label="Tỉnh/Thành phố sinh hoạt"
              className="h-[46px] w-full rounded-[12px] border border-slate-200 bg-white px-3 text-sm font-semibold text-[#0F172A] focus:border-[#0F3D2E] focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/20"
            >
              <option value="">-- Chọn Tỉnh / Thành phố --</option>
              {VIETNAM_REGIONS.map((r) => (
                <option key={r.code} value={r.name}>
                  {r.name}
                </option>
              ))}
            </select>

            {(findVietnamRegion(homeCity)?.districts.length ?? 0) > 0 && (
              <select
                value={homeDistrict}
                onChange={(e) => setHomeDistrict(e.target.value)}
                aria-label="Quận/Huyện sinh hoạt"
                className="h-[46px] w-full rounded-[12px] border border-slate-200 bg-white px-3 text-sm font-medium text-[#0F172A] focus:border-[#0F3D2E] focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/20"
              >
                <option value="">Tất cả quận / huyện</option>
                {(findVietnamRegion(homeCity)?.districts ?? []).map((d) => (
                  <option key={d.name} value={d.name}>
                    {d.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          {gpsMsg ? (
            <p
              className={cn(
                'text-[11px] font-medium',
                gpsStatus === 'err' ? 'text-amber-800' : 'text-[#0F3D2E]',
              )}
            >
              {gpsMsg}
            </p>
          ) : (
            <p className="text-[11px] text-[#64748B]">
              Tọa độ vị trí được lưu riêng tư để gợi ý các CLB Pickleball gần bạn nhất.
            </p>
          )}
        </div>

        {/* Collapsible Optional Section: Sở trường sân bóng */}
        <div className="overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white shadow-sm">
          <button
            type="button"
            onClick={() => setShowExtras((v) => !v)}
            className="flex min-h-[48px] w-full items-center justify-between px-4 py-3 text-left text-xs font-bold text-[#0F3D2E]"
          >
            <span>Thêm sở trường trên sân (Tùy chọn)</span>
            {showExtras ? (
              <ChevronUp className="h-4 w-4 text-slate-500" />
            ) : (
              <ChevronDown className="h-4 w-4 text-slate-500" />
            )}
          </button>

          {showExtras && (
            <div className="space-y-4 border-t border-slate-100 p-4 pt-3">
              {/* Tay thuận */}
              <div className="space-y-1.5">
                <span className="text-xs font-semibold text-slate-600">Tay thuận</span>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { value: 'right' as const, label: 'Tay phải' },
                    { value: 'left' as const, label: 'Tay trái' },
                  ].map((h) => (
                    <button
                      key={h.value}
                      type="button"
                      onClick={() => setDominantHand(h.value)}
                      className={cn(
                        'min-h-[44px] rounded-xl border text-xs font-bold transition',
                        dominantHand === h.value
                          ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E]'
                          : 'border-slate-200 bg-white text-slate-600',
                      )}
                    >
                      {h.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Vị trí sở trường (Tùy chọn: Ô 1 / Ô 2) */}
              <div className="space-y-1.5">
                <span className="text-xs font-semibold text-slate-600">
                  Vị trí sở trường (Tùy chọn)
                </span>
                <div className="grid grid-cols-2 gap-2">
                  {COURT_POSITIONS.map((pos) => {
                    const active = courtPosition === pos;
                    return (
                      <button
                        key={pos}
                        type="button"
                        onClick={() => setCourtPosition((prev) => (prev === pos ? null : pos))}
                        className={cn(
                          'min-h-[44px] rounded-xl border text-xs font-bold transition',
                          active
                            ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E]'
                            : 'border-slate-200 bg-white text-slate-600',
                        )}
                      >
                        {pos}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Giới thiệu ngắn */}
              <div className="space-y-1.5">
                <span className="text-xs font-semibold text-slate-600">Giới thiệu ngắn</span>
                <Input
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder="VD: Hay đánh tối T3-T5, thích kèo đôi vui vẻ"
                  className="h-11 rounded-xl"
                />
              </div>
            </div>
          )}
        </div>

        {/* Feedback banner */}
        {msg && (
          <div
            className={cn(
              'flex items-center gap-2 rounded-xl border p-3 text-xs font-semibold',
              msg.type === 'ok'
                ? 'border-emerald-200 bg-[#ECFDF5] text-[#0F3D2E]'
                : 'border-red-200 bg-red-50 text-[#C81E3A]',
            )}
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{msg.text}</span>
          </div>
        )}

        {/* Sticky Bottom Bar */}
        <div className="sticky bottom-0 z-20 -mx-4 border-t border-slate-200 bg-white/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur">
          <Button
            type="submit"
            disabled={saving || uploading !== null}
            className="min-h-[50px] w-full rounded-xl bg-[#0F3D2E] text-base font-semibold text-white shadow-sm hover:bg-[#165B43]"
          >
            {saving || uploading !== null ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                {uploading ? 'Đang xử lý ảnh...' : 'Đang lưu hồ sơ...'}
              </>
            ) : (
              'Lên sân ngay →'
            )}
          </Button>
        </div>
      </form>
    </div>
  );
}
