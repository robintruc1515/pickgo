'use client';

import { useMemo, useRef, useState } from 'react';
import {
  Check,
  ClipboardPaste,
  ImagePlus,
  Loader2,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  inferSkillTierFromZaloOptionLabel,
  mergeAndMatchZaloPollVoters,
  parseRatingBandFromLabel,
  RATING_SYSTEM_LABELS_VI,
  SKILL_TIER_META,
  type SkillTierNumber,
  type SocialDivisionMode,
  type SocialRatingSource,
  type SocialRatingSystem,
  type ZaloClubRosterEntry,
  type ZaloExistingSessionEntry,
  type ZaloMergedVoterCandidate,
  type ZaloPollOptionParsed,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';

export interface ZaloSyncEntryPayload {
  display_name: string;
  zalo_display_name: string;
  player_id: string | null;
  user_id: string | null;
  gender: string | null;
  skill_tier: SkillTierNumber;
  rating_value?: number | null;
  rating_source?: SocialRatingSource;
  voted_option_labels: string[];
  is_flexible_tier: boolean;
  is_guest: boolean;
}

export interface ZaloDraftSessionResult {
  suggestedTitle: string | null;
  suggestedDate: string | null;
  suggestedStartTime: string | null;
  suggestedEndTime: string | null;
  selectedEntries: ZaloSyncEntryPayload[];
}

export interface ZaloPollSyncSheetProps {
  open: boolean;
  mode: 'sync' | 'draft_for_new_session';
  clubId: string;
  sessionId?: string | null;
  sessionTitle?: string | null;
  divisionMode?: SocialDivisionMode;
  ratingSystem?: SocialRatingSystem;
  clubRoster: ZaloClubRosterEntry[];
  existingEntries?: ZaloExistingSessionEntry[];
  onClose: () => void;
  onSynced?: (res: {
    insertedCount: number;
    updatedExistingCount: number;
    waitlistCount: number;
  }) => void;
  onDraftReady?: (draft: ZaloDraftSessionResult) => void;
}

async function compressImageForUpload(file: File): Promise<File> {
  if (typeof window === 'undefined' || !file.type.startsWith('image/')) return file;
  try {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });

    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image load failed'));
      el.src = dataUrl;
    });

    const maxDim = 1600;
    let { width, height } = img;
    if (width > maxDim || height > maxDim) {
      const scale = maxDim / Math.max(width, height);
      width = Math.round(width * scale);
      height = Math.round(height * scale);
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(img, 0, 0, width, height);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/webp', 0.84),
    );
    if (!blob || blob.size === 0) return file;
    const safeName = file.name.replace(/\.[^.]+$/, '') || 'zalo-poll';
    return new File([blob], `${safeName}.webp`, { type: 'image/webp' });
  } catch {
    return file;
  }
}

export function ZaloPollSyncSheet({
  open,
  mode,
  clubId,
  sessionId = null,
  sessionTitle = null,
  divisionMode = 'paddle_tier',
  ratingSystem = 'pvna',
  clubRoster,
  existingEntries = [],
  onClose,
  onSynced,
  onDraftReady,
}: ZaloPollSyncSheetProps) {
  const isRatingMode = divisionMode === 'rating_scale';
  const supabase = useMemo(() => createClient(), []);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [inputTab, setInputTab] = useState<'image' | 'text'>('image');
  const [step, setStep] = useState<'input' | 'preview'>('input');
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [rawText, setRawText] = useState('');
  const [parsing, setParsing] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoNotice, setInfoNotice] = useState<string | null>(null);

  // Parsed metadata
  const [suggestedTitle, setSuggestedTitle] = useState<string | null>(null);
  const [suggestedDate, setSuggestedDate] = useState<string | null>(null);
  const [suggestedStartTime, setSuggestedStartTime] = useState<string | null>(null);
  const [suggestedEndTime, setSuggestedEndTime] = useState<string | null>(null);
  const [parsedOptions, setParsedOptions] = useState<ZaloPollOptionParsed[]>([]);
  const [optionTierMap, setOptionTierMap] = useState<Record<string, SkillTierNumber>>({});
  const [optionRatingMap, setOptionRatingMap] = useState<Record<string, number | null>>({});
  const [candidates, setCandidates] = useState<ZaloMergedVoterCandidate[]>([]);
  const [checkedKeys, setCheckedKeys] = useState<Record<string, boolean>>({});
  const [overviewOnly, setOverviewOnly] = useState(false);

  if (!open) return null;

  const hydratePreview = (
    options: ZaloPollOptionParsed[],
    customMap?: Record<string, SkillTierNumber>,
  ) => {
    const initialMap: Record<string, SkillTierNumber> = {};
    const initialRMap: Record<string, number | null> = {};
    for (const opt of options) {
      initialMap[opt.label] =
        customMap?.[opt.label] ?? inferSkillTierFromZaloOptionLabel(opt.label).tier;
      initialRMap[opt.label] = parseRatingBandFromLabel(opt.label)?.suggestedPlayerRating ?? null;
    }
    setOptionTierMap(initialMap);
    setOptionRatingMap(initialRMap);

    const merged = mergeAndMatchZaloPollVoters(
      options,
      clubRoster,
      existingEntries,
      initialMap,
      { ratingSystem, customOptionRatingMap: initialRMap },
    );
    setCandidates(merged.candidates);

    const nextChecked: Record<string, boolean> = {};
    for (const c of merged.candidates) {
      nextChecked[c.key] = true;
    }
    setCheckedKeys(nextChecked);
  };

  const handleFilesSelected = (list: FileList | null) => {
    if (!list) return;
    const incoming = Array.from(list).filter((f) => f.type.startsWith('image/'));
    setSelectedFiles((prev) => [...prev, ...incoming].slice(0, 5));
    setError(null);
  };

  const handleParse = async () => {
    if (parsing) return;
    setParsing(true);
    setError(null);
    setInfoNotice(null);

    try {
      const formData = new FormData();
      formData.append('club_id', clubId);

      if (inputTab === 'text') {
        if (!rawText.trim()) {
          setError('Vui lòng dán nội dung bình chọn từ Zalo PC.');
          return;
        }
        formData.append('raw_text', rawText.trim());
      } else {
        if (selectedFiles.length === 0) {
          setError('Vui lòng chọn ít nhất 1 ảnh chụp màn hình Poll Zalo.');
          return;
        }
        const compressed = await Promise.all(selectedFiles.map(compressImageForUpload));
        for (const f of compressed) {
          formData.append('images', f);
        }
      }

      const res = await fetch('/api/social/parse-zalo-poll', {
        method: 'POST',
        body: formData,
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        fallbackToPaste?: boolean;
        suggestedTitle?: string | null;
        suggestedDate?: string | null;
        suggestedStartTime?: string | null;
        suggestedEndTime?: string | null;
        options?: ZaloPollOptionParsed[];
        isOverviewOnlyWithoutVoterNames?: boolean;
        notice?: string | null;
      };

      if (!json.ok) {
        setError(json.error || 'Không thể phân tích dữ liệu Zalo.');
        if (json.fallbackToPaste) {
          setInputTab('text');
        }
        return;
      }

      const opts = Array.isArray(json.options) ? json.options : [];
      setSuggestedTitle(json.suggestedTitle ?? null);
      setSuggestedDate(json.suggestedDate ?? null);
      setSuggestedStartTime(json.suggestedStartTime ?? null);
      setSuggestedEndTime(json.suggestedEndTime ?? null);
      setParsedOptions(opts);
      setOverviewOnly(Boolean(json.isOverviewOnlyWithoutVoterNames));

      if (json.notice) {
        setInfoNotice(json.notice);
      }

      if (json.isOverviewOnlyWithoutVoterNames) {
        hydratePreview(opts);
        // Stay on input step so user can upload voter-list screenshots, or continue with metadata in draft mode
        return;
      }

      hydratePreview(opts);
      setStep('preview');
    } catch {
      setError('Lỗi kết nối khi phân tích dữ liệu Zalo.');
    } finally {
      setParsing(false);
    }
  };

  const handleBatchOptionTierChange = (optionLabel: string, tier: SkillTierNumber) => {
    const nextMap = { ...optionTierMap, [optionLabel]: tier };
    setOptionTierMap(nextMap);
    // Update candidates whose tier comes from zalo_option and voted this option
    setCandidates((prev) =>
      prev.map((c) => {
        if (c.tierSource === 'pickgo_profile') return c;
        if (!c.votedOptionLabels.includes(optionLabel)) return c;
        let maxTier: SkillTierNumber = 1;
        for (const lbl of c.votedOptionLabels) {
          const t = nextMap[lbl] ?? inferSkillTierFromZaloOptionLabel(lbl).tier;
          if (t > maxTier) maxTier = t;
        }
        return { ...c, skillTier: maxTier };
      }),
    );
  };

  const insertNewCount = candidates.filter((c) => c.syncAction === 'insert_new').length;
  const flexibleCount = candidates.filter((c) => c.isFlexibleTier).length;
  const alreadyCount = candidates.filter((c) => c.syncAction === 'already_in_session').length;
  const selectedCandidates = candidates.filter((c) => checkedKeys[c.key]);

  const toSyncPayload = (items: ZaloMergedVoterCandidate[]): ZaloSyncEntryPayload[] =>
    items.map((c) => ({
      display_name: c.displayName.trim(),
      zalo_display_name: c.zaloDisplayName.trim() || c.displayName.trim(),
      player_id: c.matchedPlayerId,
      user_id: c.matchedUserId,
      gender: c.gender,
      skill_tier: c.skillTier,
      rating_value: c.ratingValue,
      rating_source: c.ratingSource,
      voted_option_labels: c.votedOptionLabels,
      is_flexible_tier: c.isFlexibleTier,
      is_guest: c.isGuest,
    }));

  const handleConfirm = async () => {
    if (syncing) return;

    if (mode === 'draft_for_new_session') {
      onDraftReady?.({
        suggestedTitle,
        suggestedDate,
        suggestedStartTime,
        suggestedEndTime,
        selectedEntries: toSyncPayload(selectedCandidates),
      });
      return;
    }

    if (!sessionId || selectedCandidates.length === 0) return;
    setSyncing(true);
    setError(null);
    try {
      const { data, error: rpcErr } = await db.rpc('bulk_sync_social_entries_from_zalo', {
        p_session_id: sessionId,
        p_entries: toSyncPayload(selectedCandidates),
      });
      if (rpcErr) {
        setError(rpcErr.message || 'Không thể đồng bộ danh sách vào ca.');
        return;
      }
      onSynced?.({
        insertedCount: Number(data?.inserted_count ?? 0),
        updatedExistingCount: Number(data?.updated_existing_count ?? 0),
        waitlistCount: Number(data?.waitlist_count ?? 0),
      });
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[130] flex items-end justify-center bg-slate-950/65 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Nhập danh sách từ Bình chọn Zalo"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-[#F8FAFC] shadow-2xl sm:rounded-3xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 bg-gradient-to-r from-[#0F3D2E] to-[#165B43] px-4 py-3.5 text-white">
          <div className="min-w-0">
            <h3 className="flex items-center gap-1.5 text-sm font-extrabold">
              <Sparkles className="h-4 w-4 text-[#FDE68A]" />
              <span>
                {mode === 'draft_for_new_session'
                  ? 'Tạo ca nhanh từ Poll Zalo'
                  : 'Nhập & Đồng bộ từ Poll Zalo'}
              </span>
            </h3>
            {sessionTitle && (
              <p className="truncate text-[11px] text-emerald-100/90">{sessionTitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/15 hover:bg-white/25"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-3.5 overflow-y-auto px-4 py-3.5">
          {step === 'input' ? (
            <>
              {/* Source Tabs */}
              <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-slate-200/70 p-1">
                <button
                  type="button"
                  data-testid="zalo-tab-image"
                  onClick={() => {
                    setInputTab('image');
                    setError(null);
                  }}
                  className={cn(
                    'flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl text-xs font-extrabold transition',
                    inputTab === 'image'
                      ? 'bg-[#0F3D2E] text-white shadow-xs'
                      : 'text-slate-700',
                  )}
                >
                  <ImagePlus className="h-4 w-4" />
                  <span>Tải ảnh Poll Zalo</span>
                </button>
                <button
                  type="button"
                  data-testid="zalo-tab-text"
                  onClick={() => {
                    setInputTab('text');
                    setError(null);
                  }}
                  className={cn(
                    'flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl text-xs font-extrabold transition',
                    inputTab === 'text'
                      ? 'bg-[#0F3D2E] text-white shadow-xs'
                      : 'text-slate-700',
                  )}
                >
                  <ClipboardPaste className="h-4 w-4" />
                  <span>Dán chữ Zalo PC</span>
                </button>
              </div>

              {inputTab === 'image' ? (
                <div className="space-y-3">
                  <div className="rounded-xl border border-[#C9A227]/45 bg-[#FEF3C7]/75 px-3 py-2 text-[11.5px] leading-relaxed text-amber-950">
                    Trên Zalo bấm vào dòng <strong>&ldquo;X người bình chọn&rdquo;</strong> → chụp
                    ảnh danh sách từng mục rồi chọn tải lên cùng lúc (tối đa 5 ảnh).
                  </div>

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={(e) => handleFilesSelected(e.target.files)}
                  />

                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="flex min-h-[112px] w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-[#0F3D2E]/35 bg-white p-4 text-center hover:bg-[#ECFDF5]/40"
                  >
                    <ImagePlus className="h-7 w-7 text-[#165B43]" />
                    <span className="text-xs font-extrabold text-[#0F3D2E]">
                      Chọn 1–5 ảnh chụp màn hình Poll Zalo
                    </span>
                    <span className="text-[11px] text-slate-500">
                      Tự nén WebP siêu nhanh trước khi gửi AI đọc tên
                    </span>
                  </button>

                  {selectedFiles.length > 0 && (
                    <div className="space-y-1.5">
                      {selectedFiles.map((f, idx) => (
                        <div
                          key={`${f.name}-${idx}`}
                          className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
                        >
                          <span className="truncate font-semibold text-slate-800">{f.name}</span>
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedFiles((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-[#C81E3A]"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-2">
                  <label className="text-xs font-bold text-[#0F3D2E]">
                    Dán nội dung bình chọn copy từ Zalo PC
                  </label>
                  <textarea
                    data-testid="zalo-poll-textarea"
                    rows={8}
                    value={rawText}
                    onChange={(e) => setRawText(e.target.value)}
                    placeholder={`Social 365 chiều 26/12!!!\n12h-15h (2.1-2.6)\n1. Nguyễn Hùng\n2. Thu Hiền\n12h-15h 💪2.7++\n1. Nguyễn Hùng\n2. Đức Anh`}
                    className="w-full rounded-2xl border border-slate-200 bg-white p-3 text-base text-slate-900"
                  />
                </div>
              )}

              {infoNotice && (
                <div className="space-y-2 rounded-2xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                  <p className="font-semibold leading-relaxed">{infoNotice}</p>
                  {overviewOnly && (suggestedTitle || suggestedStartTime) && (
                    <div className="rounded-xl bg-white/80 p-2 text-[11px] font-bold text-[#0F3D2E]">
                      {suggestedTitle && <div>Tên gợi ý: {suggestedTitle}</div>}
                      {(suggestedDate || suggestedStartTime) && (
                        <div>
                          Khung giờ: {suggestedDate ?? 'Hôm nay'}{' '}
                          {suggestedStartTime && suggestedEndTime
                            ? `• ${suggestedStartTime}–${suggestedEndTime}`
                            : ''}
                        </div>
                      )}
                    </div>
                  )}
                  {overviewOnly && mode === 'draft_for_new_session' && (
                    <button
                      type="button"
                      onClick={() =>
                        onDraftReady?.({
                          suggestedTitle,
                          suggestedDate,
                          suggestedStartTime,
                          suggestedEndTime,
                          selectedEntries: [],
                        })
                      }
                      className="min-h-[38px] w-full rounded-xl bg-[#0F3D2E] text-xs font-extrabold text-white"
                    >
                      Dùng thông tin giờ &amp; tiêu đề này trước
                    </button>
                  )}
                </div>
              )}

              {error && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-bold text-[#C81E3A]">
                  {error}
                </div>
              )}
            </>
          ) : (
            <>
              {/* Step 2: Option -> Tier batch mapper */}
              {parsedOptions.length > 0 && (
                <div className="space-y-2 rounded-2xl border border-slate-200 bg-white p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold text-[#0F3D2E]">
                      {isRatingMode
                        ? `Ánh xạ nhóm trình Zalo → Điểm ${RATING_SYSTEM_LABELS_VI[ratingSystem]}`
                        : 'Ánh xạ nhóm trình Zalo → 4 Bậc Vợt'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setStep('input')}
                      className="text-[11px] font-bold text-[#165B43] underline"
                    >
                      Đọc lại nguồn
                    </button>
                  </div>
                  <div className="space-y-2">
                    {parsedOptions.map((opt) => {
                      const tier =
                        optionTierMap[opt.label] ??
                        inferSkillTierFromZaloOptionLabel(opt.label).tier;
                      const optRating = optionRatingMap[opt.label];
                      return (
                        <div
                          key={opt.label}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-2.5 py-2"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-xs font-bold text-slate-900">
                              {opt.label}
                            </div>
                            <div className="text-[10.5px] text-slate-500 tabular-nums">
                              {opt.voters.length} người
                            </div>
                          </div>
                          {isRatingMode ? (
                            <input
                              type="number"
                              step="0.05"
                              min="0"
                              max="10"
                              inputMode="decimal"
                              placeholder="vd 2.35"
                              value={optRating ?? ''}
                              onChange={(e) => {
                                const val = e.target.value.trim() === '' ? null : Number(e.target.value);
                                setOptionRatingMap((prev) => ({ ...prev, [opt.label]: val }));
                                if (val !== null && Number.isFinite(val)) {
                                  setCandidates((prev) =>
                                    prev.map((c) => {
                                      if (c.ratingSource === 'pvna_verified' || c.ratingSource === 'dupr_profile') return c;
                                      if (!c.votedOptionLabels.includes(opt.label)) return c;
                                      return { ...c, ratingValue: val, ratingSource: 'zalo_poll' };
                                    }),
                                  );
                                }
                              }}
                              className="w-24 min-h-[36px] rounded-lg border border-[#C9A227]/60 bg-white px-2 text-center text-sm font-extrabold text-[#0F3D2E] tabular-nums"
                            />
                          ) : (
                            <div className="flex items-center gap-1">
                              {([1, 2, 3, 4] as SkillTierNumber[]).map((t) => (
                                <button
                                  key={t}
                                  type="button"
                                  onClick={() => handleBatchOptionTierChange(opt.label, t)}
                                  className={cn(
                                    'min-h-[32px] rounded-lg border px-2 text-[11px] font-bold transition',
                                    tier === t
                                      ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                                      : 'border-slate-200 bg-white text-slate-700',
                                  )}
                                >
                                  {SKILL_TIER_META[t].emoji} {SKILL_TIER_META[t].shortName}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Summary Strip */}
              <div
                data-testid="zalo-preview-summary"
                className="grid grid-cols-3 gap-2 text-center tabular-nums"
              >
                <div className="rounded-xl border border-emerald-200 bg-[#ECFDF5] p-2">
                  <div className="text-base font-extrabold text-[#0F3D2E]">{insertNewCount}</div>
                  <div className="text-[10px] font-bold text-[#165B43]">Thêm mới</div>
                </div>
                <div className="rounded-xl border border-[#C9A227]/50 bg-[#FEF3C7] p-2">
                  <div className="text-base font-extrabold text-[#854D0E]">{flexibleCount}</div>
                  <div className="text-[10px] font-bold text-[#854D0E]">🔀 Gộp 2 ô</div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-2">
                  <div className="text-base font-extrabold text-slate-700">{alreadyCount}</div>
                  <div className="text-[10px] font-bold text-slate-500">Đã có trong ca</div>
                </div>
              </div>

              {/* Candidate List */}
              <div className="space-y-2">
                {candidates.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-5 text-center text-xs text-slate-500">
                    Không tìm thấy tên người chơi nào.
                  </div>
                ) : (
                  candidates.map((cand) => {
                    const isExisting = cand.syncAction === 'already_in_session';
                    const checked = Boolean(checkedKeys[cand.key]);
                    return (
                      <div
                        key={cand.key}
                        className={cn(
                          'rounded-xl border bg-white p-3 space-y-2 transition',
                          isExisting ? 'border-emerald-200 bg-[#ECFDF5]/35 opacity-90' : 'border-slate-200',
                        )}
                      >
                        <div className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setCheckedKeys((prev) => ({
                                ...prev,
                                [cand.key]: e.target.checked,
                              }))
                            }
                            className="h-5 w-5 shrink-0 accent-[#0F3D2E]"
                          />
                          <input
                            type="text"
                            value={cand.displayName}
                            onChange={(e) =>
                              setCandidates((prev) =>
                                prev.map((x) =>
                                  x.key === cand.key ? { ...x, displayName: e.target.value } : x,
                                ),
                              )
                            }
                            className="min-h-[38px] min-w-0 flex-1 rounded-lg border border-transparent bg-slate-50 px-2 text-base font-bold text-slate-900 focus:border-[#0F3D2E] focus:bg-white focus:outline-none"
                          />
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 pl-7">
                          <span
                            className={cn(
                              'rounded-full px-2 py-0.5 text-[10px] font-bold',
                              !cand.isGuest
                                ? 'bg-[#ECFDF5] text-[#0F3D2E] border border-emerald-200'
                                : 'bg-slate-100 text-slate-600',
                            )}
                          >
                            {!cand.isGuest ? '✓ TV CLB' : 'Khách lẻ'}
                          </span>
                          {cand.isFlexibleTier && (
                            <span className="rounded-full border border-[#C9A227]/60 bg-[#FEF3C7] px-2 py-0.5 text-[10px] font-extrabold text-[#854D0E]">
                              🔀 Linh hoạt
                            </span>
                          )}
                          {isExisting && (
                            <span className="rounded-full border border-emerald-300 bg-white px-2 py-0.5 text-[10px] font-extrabold text-[#0F3D2E]">
                              ✓ Đã có trong ca
                            </span>
                          )}
                          {cand.tierSource === 'pickgo_profile' && (
                            <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-bold text-sky-800">
                              Bậc PickGo
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 pl-7">
                          {isRatingMode ? (
                            <div className="flex items-center gap-1.5">
                              <span className="text-[11px] font-bold text-slate-600">
                                Điểm {RATING_SYSTEM_LABELS_VI[ratingSystem]}:
                              </span>
                              <input
                                type="number"
                                step="0.05"
                                min="0"
                                max="10"
                                inputMode="decimal"
                                value={cand.ratingValue ?? ''}
                                onChange={(e) => {
                                  const v = e.target.value.trim() === '' ? null : Number(e.target.value);
                                  setCandidates((prev) =>
                                    prev.map((x) =>
                                      x.key === cand.key
                                        ? {
                                            ...x,
                                            ratingValue: v,
                                            ratingSource: v === null ? 'unset' : 'host_assigned',
                                          }
                                        : x,
                                    ),
                                  );
                                }}
                                className="w-20 min-h-[34px] rounded-lg border border-slate-300 bg-slate-50 px-2 text-center text-sm font-extrabold text-[#0F3D2E] tabular-nums"
                              />
                              {cand.ratingBandLabel && (
                                <span className="rounded-full bg-[#ECFDF5] px-2 py-0.5 text-[10px] font-bold text-[#0F3D2E]">
                                  {cand.ratingBandLabel}
                                </span>
                              )}
                              {cand.ratingSource === 'pvna_verified' && (
                                <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-bold text-sky-800">
                                  PVNA ✓
                                </span>
                              )}
                            </div>
                          ) : (
                            ([1, 2, 3, 4] as SkillTierNumber[]).map((t) => (
                              <button
                                key={t}
                                type="button"
                                onClick={() =>
                                  setCandidates((prev) =>
                                    prev.map((x) =>
                                      x.key === cand.key ? { ...x, skillTier: t } : x,
                                    ),
                                  )
                                }
                                className={cn(
                                  'min-h-[32px] rounded-lg border px-2 text-[11px] font-bold transition',
                                  cand.skillTier === t
                                    ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                                    : 'border-slate-200 bg-slate-50 text-slate-600',
                                )}
                              >
                                {SKILL_TIER_META[t].emoji} {SKILL_TIER_META[t].shortName}
                              </button>
                            ))
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {error && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-bold text-[#C81E3A]">
                  {error}
                </div>
              )}
            </>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="border-t border-slate-200 bg-white px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
          {step === 'input' ? (
            <button
              type="button"
              data-testid="zalo-parse-submit-btn"
              disabled={parsing}
              onClick={() => void handleParse()}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-[#0F3D2E] text-sm font-extrabold text-white shadow-sm hover:bg-[#165B43] disabled:opacity-50"
            >
              {parsing ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4 text-[#FDE68A]" />
              )}
              <span>{inputTab === 'image' ? 'Đọc ảnh Poll Zalo' : 'Phân tích danh sách'}</span>
            </button>
          ) : (
            <button
              type="button"
              data-testid="zalo-sync-confirm-btn"
              disabled={syncing || selectedCandidates.length === 0}
              onClick={() => void handleConfirm()}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-[#C9A227] text-sm font-extrabold text-[#0F172A] shadow-sm hover:bg-[#b8921f] disabled:opacity-50"
            >
              {syncing ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Check className="h-4 w-4 stroke-[2.5]" />
              )}
              <span>
                {mode === 'draft_for_new_session'
                  ? `Áp dụng ${selectedCandidates.length} người vào ca mới`
                  : `Đồng bộ ${selectedCandidates.length} người vào ca`}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
