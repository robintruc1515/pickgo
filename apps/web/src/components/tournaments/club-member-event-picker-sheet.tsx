'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Loader2,
  Search,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  checkSinglePairBlacklist,
  normalizeVietnameseForMatch,
  parseDrawRules,
  type BlacklistPairEntry,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { AvatarWithFrame } from '@/components/ui/avatar-with-frame';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface ClubPickerMember {
  user_id: string | null;
  player_id: string | null;
  display_name: string;
  avatar_url: string | null;
  gender: 'male' | 'female' | 'other' | null;
  is_club_member: boolean;
  is_ghost: boolean;
  already_in_event: boolean;
}

interface ClubMemberEventPickerSheetProps {
  open: boolean;
  onClose: () => void;
  eventId: string;
  eventName: string;
  categoryType: string;
  categoryFormat: string;
  drawRules?: unknown;
  onAdded: () => void;
}

function memberKey(m: ClubPickerMember): string {
  return m.user_id ? `u:${m.user_id}` : `p:${m.player_id}`;
}

export function ClubMemberEventPickerSheet({
  open,
  onClose,
  eventId,
  eventName,
  categoryType,
  categoryFormat,
  drawRules: rawDrawRules,
  onAdded,
}: ClubMemberEventPickerSheetProps) {
  const supabase = useMemo(() => createClient(), []);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [members, setMembers] = useState<ClubPickerMember[]>([]);
  const [genderOverrides, setGenderOverrides] = useState<Record<string, 'male' | 'female'>>({});
  const [blacklistEntries, setBlacklistEntries] = useState<BlacklistPairEntry[]>([]);
  const [search, setSearch] = useState('');
  const [genderFilter, setGenderFilter] = useState<'all' | 'male' | 'female'>('all');
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
  const [pairAKey, setPairAKey] = useState<string | null>(null);
  const [pairBKey, setPairBKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  const drawRules = useMemo(
    () =>
      parseDrawRules(
        rawDrawRules && typeof rawDrawRules === 'object'
          ? (rawDrawRules as Record<string, unknown>)
          : null,
      ),
    [rawDrawRules],
  );

  const isDoubles = ['mens_doubles', 'womens_doubles', 'mixed_doubles'].includes(categoryType);
  const isRoundRobin = categoryFormat === 'round_robin';
  const hasExplicitVariant = Boolean(
    rawDrawRules &&
      typeof rawDrawRules === 'object' &&
      'rr_variant' in (rawDrawRules as Record<string, unknown>),
  );
  const isRandomPartner =
    isDoubles &&
    ((isRoundRobin && hasExplicitVariant && drawRules.rr_variant === 'random_partner') ||
      (drawRules.enforce_blacklist && drawRules.team_formation_mode === 'random_draw'));
  const isFixedPairMode = isDoubles && !isRandomPartner;

  const loadMembers = useCallback(async () => {
    if (!eventId) return;
    setLoading(true);
    setFeedback(null);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const db = supabase as any;
      const [{ data, error }, blRes] = await Promise.all([
        db.rpc('list_club_members_for_event_picker', { p_event_id: eventId }),
        isFixedPairMode && drawRules.enforce_blacklist
          ? db.rpc('get_event_blacklist_public', { p_category_id: eventId })
          : Promise.resolve({ data: null }),
      ]);

      if (error) {
        setFeedback({ type: 'error', text: `Không thể tải danh sách CLB: ${error.message}` });
        setMembers([]);
        return;
      }

      const list = ((data as { members?: ClubPickerMember[] } | null)?.members ?? []) as ClubPickerMember[];
      setMembers(list);
      if (blRes?.data && Array.isArray((blRes.data as { entries?: unknown[] }).entries)) {
        setBlacklistEntries((blRes.data as { entries: BlacklistPairEntry[] }).entries);
      } else {
        setBlacklistEntries([]);
      }
    } finally {
      setLoading(false);
    }
  }, [eventId, supabase, isFixedPairMode, drawRules.enforce_blacklist]);

  useEffect(() => {
    if (open) {
      setSelectedKeys(new Set());
      setPairAKey(null);
      setPairBKey(null);
      setSearch('');
      setGenderFilter('all');
      setFeedback(null);
      void loadMembers();
    }
  }, [open, loadMembers]);

  const effectiveGender = useCallback(
    (m: ClubPickerMember): 'male' | 'female' | 'other' | null =>
      genderOverrides[memberKey(m)] ?? m.gender,
    [genderOverrides],
  );

  const filteredMembers = useMemo(() => {
    const q = normalizeVietnameseForMatch(search.trim());
    return members.filter((m) => {
      if (q && !normalizeVietnameseForMatch(m.display_name).includes(q)) return false;
      const g = effectiveGender(m);
      if (genderFilter === 'male' && g !== 'male') return false;
      if (genderFilter === 'female' && g !== 'female') return false;
      return true;
    });
  }, [members, search, genderFilter, effectiveGender]);

  const availableFiltered = useMemo(
    () => filteredMembers.filter((m) => !m.already_in_event),
    [filteredMembers],
  );

  const memberByKey = useMemo(() => {
    const map = new Map<string, ClubPickerMember>();
    for (const m of members) map.set(memberKey(m), m);
    return map;
  }, [members]);

  const pairA = pairAKey ? (memberByKey.get(pairAKey) ?? null) : null;
  const pairB = pairBKey ? (memberByKey.get(pairBKey) ?? null) : null;

  const pairValidation = useMemo(() => {
    if (!isFixedPairMode || !pairA || !pairB) {
      return { valid: false, warning: null as string | null, blocked: false };
    }
    const gA = effectiveGender(pairA);
    const gB = effectiveGender(pairB);
    if (categoryType === 'mixed_doubles' && gA && gB && gA === gB) {
      return {
        valid: false,
        warning: 'Đôi Nam Nữ yêu cầu 1 VĐV Nam và 1 VĐV Nữ.',
        blocked: true,
      };
    }
    if (categoryType === 'mens_doubles' && (gA === 'female' || gB === 'female')) {
      return { valid: false, warning: 'Đôi Nam yêu cầu cả 2 VĐV là Nam.', blocked: true };
    }
    if (categoryType === 'womens_doubles' && (gA === 'male' || gB === 'male')) {
      return { valid: false, warning: 'Đôi Nữ yêu cầu cả 2 VĐV là Nữ.', blocked: true };
    }

    if (drawRules.enforce_blacklist && pairA.player_id && pairB.player_id) {
      const blCheck = checkSinglePairBlacklist(
        pairA.player_id,
        pairB.player_id,
        blacklistEntries,
        {
          mode: drawRules.blacklist_scope,
          lastN: drawRules.blacklist_last_n_seasons ?? undefined,
        },
      );
      if (blCheck.blocked) {
        return {
          valid: false,
          warning: 'Cặp này đang nằm trong Blacklist Top 3 xuyên mùa!',
          blocked: true,
        };
      }
    }

    return { valid: true, warning: null, blocked: false };
  }, [
    isFixedPairMode,
    pairA,
    pairB,
    effectiveGender,
    categoryType,
    drawRules,
    blacklistEntries,
  ]);

  if (!open) return null;

  const toggleMember = (m: ClubPickerMember) => {
    if (m.already_in_event || submitting) return;
    const key = memberKey(m);

    if (isFixedPairMode) {
      if (pairAKey === key) {
        setPairAKey(pairBKey);
        setPairBKey(null);
      } else if (pairBKey === key) {
        setPairBKey(null);
      } else if (!pairAKey) {
        setPairAKey(key);
      } else if (!pairBKey) {
        setPairBKey(key);
      } else {
        setPairBKey(key);
      }
      return;
    }

    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleSelectAllAvailable = () => {
    const allSelected =
      availableFiltered.length > 0 &&
      availableFiltered.every((m) => selectedKeys.has(memberKey(m)));
    if (allSelected) {
      setSelectedKeys((prev) => {
        const next = new Set(prev);
        for (const m of availableFiltered) next.delete(memberKey(m));
        return next;
      });
    } else {
      setSelectedKeys((prev) => {
        const next = new Set(prev);
        for (const m of availableFiltered) next.add(memberKey(m));
        return next;
      });
    }
  };

  const handleBulkSubmit = async () => {
    if (submitting) return;
    setFeedback(null);
    setSubmitting(true);

    try {
      let entries: unknown[] = [];

      if (isFixedPairMode) {
        if (!pairA || !pairB || !pairValidation.valid) return;
        entries = [
          {
            member_a: {
              user_id: pairA.user_id,
              player_id: pairA.player_id,
              display_name: pairA.display_name,
              gender: effectiveGender(pairA),
            },
            member_b: {
              user_id: pairB.user_id,
              player_id: pairB.player_id,
              display_name: pairB.display_name,
              gender: effectiveGender(pairB),
            },
          },
        ];
      } else {
        const picked = members.filter((m) => selectedKeys.has(memberKey(m)) && !m.already_in_event);
        if (picked.length === 0) return;
        entries = picked.map((m) => ({
          user_id: m.user_id,
          player_id: m.player_id,
          display_name: m.display_name,
          gender: effectiveGender(m),
        }));
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc('bulk_add_club_members_to_event', {
        p_event_id: eventId,
        p_entries: entries,
      });

      if (error) {
        setFeedback({ type: 'error', text: `Lỗi thêm thành viên: ${error.message}` });
        return;
      }

      const res = (data ?? {}) as { added_count?: number; skipped_count?: number };
      const added = res.added_count ?? 0;

      if (isFixedPairMode) {
        setFeedback({
          type: 'success',
          text:
            added > 0
              ? `Đã thêm cặp ${pairA?.display_name} - ${pairB?.display_name} vào giải. Chọn cặp tiếp theo!`
              : 'Cặp này đã có trong giải.',
        });
        setPairAKey(null);
        setPairBKey(null);
        onAdded();
        await loadMembers();
      } else {
        setFeedback({
          type: 'success',
          text: `Đã thêm ${added} thành viên vào giải.`,
        });
        setSelectedKeys(new Set());
        onAdded();
        onClose();
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="Thêm nhanh thành viên CLB"
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-lg max-h-[90vh] bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 px-4 py-3.5 border-b border-slate-100 shrink-0">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Users className="w-4 h-4 text-[#0F3D2E] shrink-0" />
              <span className="truncate">Thêm nhanh thành viên CLB</span>
            </h3>
            <p className="text-xs text-slate-500 truncate mt-0.5">{eventName}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="min-w-[44px] min-h-[44px] rounded-full hover:bg-slate-100 flex items-center justify-center text-slate-600 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Search & Filter */}
        <div className="px-4 py-3 border-b border-slate-100 bg-slate-50/70 space-y-2.5 shrink-0">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm tên thành viên CLB..."
              className="w-full h-11 pl-9 pr-3 rounded-xl border border-slate-200 bg-white text-base text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/20 focus:border-[#0F3D2E]"
            />
          </div>

          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5">
              {(
                [
                  { key: 'all', label: 'Tất cả' },
                  { key: 'male', label: 'Nam' },
                  { key: 'female', label: 'Nữ' },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.key}
                  type="button"
                  onClick={() => setGenderFilter(pill.key)}
                  className={cn(
                    'min-h-[36px] px-3.5 rounded-full text-xs font-semibold transition',
                    genderFilter === pill.key
                      ? 'bg-[#0F3D2E] text-white'
                      : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100',
                  )}
                >
                  {pill.label}
                </button>
              ))}
            </div>

            {!isFixedPairMode && availableFiltered.length > 0 && (
              <button
                type="button"
                onClick={handleSelectAllAvailable}
                className="min-h-[36px] px-2.5 rounded-xl text-xs font-semibold text-[#0F3D2E] hover:bg-emerald-50 transition"
              >
                {availableFiltered.every((m) => selectedKeys.has(memberKey(m)))
                  ? 'Bỏ chọn hết'
                  : `Chọn tất cả (${availableFiltered.length})`}
              </button>
            )}
          </div>
        </div>

        {/* Fixed-pair preview strip */}
        {isFixedPairMode && (
          <div className="px-4 py-2.5 bg-emerald-50/70 border-b border-emerald-100 shrink-0 space-y-1.5">
            <div className="flex items-center gap-2 text-xs">
              <span className="font-semibold text-[#0F3D2E] shrink-0">Ghép cặp:</span>
              <span className="px-2.5 py-1 rounded-lg bg-white border border-emerald-200 font-medium text-slate-800 truncate">
                {pairA ? pairA.display_name : 'Chọn VĐV 1'}
              </span>
              <span className="text-slate-400 font-bold">+</span>
              <span className="px-2.5 py-1 rounded-lg bg-white border border-emerald-200 font-medium text-slate-800 truncate">
                {pairB ? pairB.display_name : 'Chọn VĐV 2'}
              </span>
            </div>
            {pairValidation.warning && (
              <p className="text-xs font-medium text-[#C81E3A] flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                {pairValidation.warning}
              </p>
            )}
          </div>
        )}

        {feedback && (
          <div
            className={cn(
              'mx-4 mt-2.5 px-3 py-2 rounded-xl text-xs font-medium border shrink-0',
              feedback.type === 'error'
                ? 'bg-red-50 border-red-200 text-red-700'
                : 'bg-emerald-50 border-emerald-200 text-[#0F3D2E]',
            )}
          >
            {feedback.text}
          </div>
        )}

        {/* Member List */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 px-2 py-1">
          {loading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-sm text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin text-[#0F3D2E]" />
              <span>Đang tải danh sách thành viên CLB...</span>
            </div>
          ) : filteredMembers.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-500">
              Không tìm thấy thành viên nào phù hợp.
            </p>
          ) : (
            filteredMembers.map((m) => {
              const key = memberKey(m);
              const g = effectiveGender(m);
              const isSelected = isFixedPairMode
                ? pairAKey === key || pairBKey === key
                : selectedKeys.has(key);

              return (
                <div
                  key={key}
                  onClick={() => toggleMember(m)}
                  className={cn(
                    'min-h-[56px] px-2.5 py-2 flex items-center justify-between gap-2.5 rounded-xl transition-colors',
                    m.already_in_event
                      ? 'opacity-55 cursor-not-allowed bg-slate-50/50'
                      : isSelected
                        ? 'bg-[#0F3D2E]/[0.07] cursor-pointer'
                        : 'hover:bg-slate-50 cursor-pointer',
                  )}
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <button
                      type="button"
                      disabled={m.already_in_event}
                      aria-label={isSelected ? 'Bỏ chọn' : 'Chọn'}
                      className="shrink-0"
                    >
                      <span
                        className={cn(
                          'w-[22px] h-[22px] rounded-full border-2 flex items-center justify-center transition-colors',
                          m.already_in_event
                            ? 'border-emerald-300 bg-emerald-100 text-emerald-700'
                            : isSelected
                              ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                              : 'border-slate-300 bg-white text-transparent',
                        )}
                      >
                        <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                      </span>
                    </button>

                    <AvatarWithFrame src={m.avatar_url} name={m.display_name} size="sm" />

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-sm font-semibold text-slate-900 truncate">
                          {m.display_name}
                        </span>
                        {g === 'male' ? (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-sky-100 text-sky-800">
                            Nam
                          </span>
                        ) : g === 'female' ? (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-pink-100 text-pink-800">
                            Nữ
                          </span>
                        ) : (
                          <span
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-900"
                          >
                            <span>Chưa rõ:</span>
                            <button
                              type="button"
                              onClick={() =>
                                setGenderOverrides((prev) => ({ ...prev, [key]: 'male' }))
                              }
                              className="underline hover:text-[#0F3D2E]"
                            >
                              Nam
                            </button>
                            <span>/</span>
                            <button
                              type="button"
                              onClick={() =>
                                setGenderOverrides((prev) => ({ ...prev, [key]: 'female' }))
                              }
                              className="underline hover:text-[#0F3D2E]"
                            >
                              Nữ
                            </button>
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500">
                        {m.is_club_member ? 'Thành viên CLB' : 'Danh bạ CLB'}
                      </p>
                    </div>
                  </div>

                  {m.already_in_event && (
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-100 text-[#0F3D2E] shrink-0">
                      ✓ Đã tham gia
                    </span>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Sticky Bottom CTA */}
        <div className="p-3.5 border-t border-slate-100 bg-white pb-[max(0.875rem,env(safe-area-inset-bottom))] shrink-0">
          <Button
            type="button"
            onClick={() => void handleBulkSubmit()}
            disabled={
              submitting ||
              (isFixedPairMode ? !pairValidation.valid : selectedKeys.size === 0)
            }
            data-testid="bulk-add-club-members-submit"
            className="w-full min-h-[48px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-semibold text-sm"
          >
            {submitting ? (
              <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
            ) : (
              <UserPlus className="w-4 h-4 mr-1.5" />
            )}
            {isFixedPairMode
              ? '+ Thêm cặp vào giải'
              : `+ Thêm ${selectedKeys.size} thành viên vào giải`}
          </Button>
        </div>
      </div>
    </div>
  );
}
