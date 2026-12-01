'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardPaste,
  Loader2,
  UserPlus,
  X,
} from 'lucide-react';
import {
  normalizeVietnameseName,
  parseZaloGhostPlayers,
  type ExistingClubPlayer,
  type GhostGender,
  type ParsedGhostPlayerDraft,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import type { Json } from '@/lib/supabase/database.types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export interface QuickAddGhostPlayerSheetProps {
  clubId: string;
  open: boolean;
  onClose: () => void;
  onCreated?: () => void;
}

export function QuickAddGhostPlayerSheet({
  clubId,
  open,
  onClose,
  onCreated,
}: QuickAddGhostPlayerSheetProps) {
  const supabase = createClient();
  const router = useRouter();

  const [mode, setMode] = useState<'single' | 'zalo'>('zalo');
  const [existingPlayers, setExistingPlayers] = useState<ExistingClubPlayer[]>([]);
  const [loadingRoster, setLoadingRoster] = useState(false);

  // Single mode state
  const [singleName, setSingleName] = useState('');
  const [singleGender, setSingleGender] = useState<GhostGender>(null);
  const [singleSkill, setSingleSkill] = useState('');
  const [singleConfirmDup, setSingleConfirmDup] = useState(false);

  // Zalo paste mode state
  const [rawText, setRawText] = useState('');
  const [splitPairs, setSplitPairs] = useState(true);
  const [drafts, setDrafts] = useState<ParsedGhostPlayerDraft[]>([]);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Load current club directory for 2-layer deduplication
  useEffect(() => {
    if (!open || !clubId) return;
    let active = true;
    const loadRoster = async () => {
      setLoadingRoster(true);
      const { data } = await supabase
        .from('players')
        .select('id, name, gender')
        .eq('club_id', clubId)
        .order('name', { ascending: true });
      if (!active) return;
      setExistingPlayers(
        (data ?? []).map((p) => ({
          id: p.id,
          name: p.name,
          gender: p.gender === 'male' || p.gender === 'female' ? p.gender : null,
        })),
      );
      setLoadingRoster(false);
    };
    void loadRoster();
    return () => {
      active = false;
    };
  }, [open, clubId, supabase]);

  // Re-parse whenever rawText, splitPairs, or existingPlayers changes
  useEffect(() => {
    if (!rawText.trim()) {
      setDrafts([]);
      return;
    }
    const parsed = parseZaloGhostPlayers(rawText, existingPlayers, { splitPairs });
    setDrafts(parsed.items);
  }, [rawText, splitPairs, existingPlayers]);

  const singleDuplicateMatch = useMemo(() => {
    const norm = normalizeVietnameseName(singleName);
    if (norm.length < 2) return null;
    return (
      existingPlayers.find((p) => normalizeVietnameseName(p.name) === norm) ?? null
    );
  }, [singleName, existingPlayers]);

  const selectedDrafts = useMemo(
    () => drafts.filter((d) => d.selected),
    [drafts],
  );
  const missingGenderDrafts = useMemo(
    () => selectedDrafts.filter((d) => d.gender !== 'male' && d.gender !== 'female'),
    [selectedDrafts],
  );
  const unconfirmedDupDrafts = useMemo(
    () =>
      selectedDrafts.filter(
        (d) => d.existingMatches.length > 0 && !d.confirmDuplicate,
      ),
    [selectedDrafts],
  );

  const updateDraft = (tempId: string, patch: Partial<ParsedGhostPlayerDraft>) => {
    setDrafts((prev) =>
      prev.map((d) => (d.tempId === tempId ? { ...d, ...patch } : d)),
    );
  };

  const handleSubmitSingle = async () => {
    setError('');
    setSuccessMsg('');
    if (!singleName.trim()) {
      setError('Vui lòng nhập tên VĐV.');
      return;
    }
    if (!singleGender) {
      setError('Vui lòng chọn giới tính (Nam hoặc Nữ).');
      return;
    }
    if (singleDuplicateMatch && !singleConfirmDup) {
      setError(
        `Tên "${singleDuplicateMatch.name}" đã có trong danh bạ CLB. Hãy tick xác nhận nếu đây là 2 người khác nhau.`,
      );
      return;
    }

    setSubmitting(true);
    const { data, error: rpcErr } = await supabase.rpc('bulk_add_club_ghost_players', {
      p_club_id: clubId,
      p_items: [
        {
          display_name: singleName.trim(),
          gender: singleGender,
          skill_tier: singleSkill.trim() || null,
          confirm_duplicate: singleConfirmDup,
        },
      ] as unknown as Json,
    });
    setSubmitting(false);

    if (rpcErr) {
      setError(`Không thể thêm Ghost Player: ${rpcErr.message}`);
      return;
    }
    const res = data as { created_count?: number } | null;
    setSuccessMsg(`Đã tạo ${res?.created_count ?? 1} Ghost Player "${singleName.trim()}" vào danh bạ CLB.`);
    setSingleName('');
    setSingleGender(null);
    setSingleSkill('');
    setSingleConfirmDup(false);
    router.refresh();
    onCreated?.();
  };

  const handleSubmitBulk = async () => {
    setError('');
    setSuccessMsg('');
    if (selectedDrafts.length === 0) {
      setError('Chưa chọn VĐV nào để tạo.');
      return;
    }
    if (missingGenderDrafts.length > 0) {
      setError(
        `Còn ${missingGenderDrafts.length} VĐV chưa chọn giới tính (Nam/Nữ). Bắt buộc đủ giới tính để lọc Partner Đôi Hỗn Hợp.`,
      );
      return;
    }
    if (unconfirmedDupDrafts.length > 0) {
      setError(
        `Còn ${unconfirmedDupDrafts.length} VĐV trùng tên với danh bạ CLB chưa tick xác nhận "2 người khác nhau".`,
      );
      return;
    }

    setSubmitting(true);
    const payload = selectedDrafts.map((d) => ({
      display_name: d.displayName.trim(),
      gender: d.gender,
      skill_tier: d.skillTier,
      confirm_duplicate: d.confirmDuplicate,
    }));

    const { data, error: rpcErr } = await supabase.rpc('bulk_add_club_ghost_players', {
      p_club_id: clubId,
      p_items: payload as unknown as Json,
    });
    setSubmitting(false);

    if (rpcErr) {
      setError(`Tạo hàng loạt thất bại: ${rpcErr.message}`);
      return;
    }

    const res = data as { created_count?: number; skipped_count?: number } | null;
    setSuccessMsg(
      `Đã tạo thành công ${res?.created_count ?? 0} Ghost Player${
        (res?.skipped_count ?? 0) > 0 ? ` (bỏ qua ${res?.skipped_count} trùng tên)` : ''
      }!`,
    );
    setRawText('');
    setDrafts([]);
    router.refresh();
    onCreated?.();
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg bg-white rounded-t-2xl sm:rounded-2xl shadow-xl max-h-[90vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header — Nordic Sporty Christmas */}
        <div className="px-4 py-3.5 bg-gradient-to-r from-[#0F3D2E] to-[#165B43] text-white flex items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold">Thêm nhanh Ghost Player CLB</h3>
            <p className="text-xs text-emerald-200">
              VĐV chưa có tài khoản PickGo — sẵn sàng ghép cặp &amp; bảo vệ Blacklist Top 3
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center hover:bg-white/10"
            aria-label="Đóng"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode Switcher */}
        <div className="p-3 border-b border-slate-200 bg-[#F8F9FA]">
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-white border border-slate-200">
            <button
              type="button"
              onClick={() => {
                setMode('single');
                setError('');
                setSuccessMsg('');
              }}
              className={`min-h-[44px] rounded-lg text-sm font-bold flex items-center justify-center gap-1.5 transition-colors ${
                mode === 'single'
                  ? 'bg-[#0F3D2E] text-white'
                  : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              <UserPlus className="w-4 h-4" />
              Thêm 1 người
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('zalo');
                setError('');
                setSuccessMsg('');
              }}
              className={`min-h-[44px] rounded-lg text-sm font-bold flex items-center justify-center gap-1.5 transition-colors ${
                mode === 'zalo'
                  ? 'bg-[#0F3D2E] text-white'
                  : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              <ClipboardPaste className="w-4 h-4" />
              📋 Dán từ Zalo
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="p-4 overflow-y-auto flex-1 space-y-4">
          {loadingRoster && (
            <p className="text-xs text-slate-500 flex items-center gap-1.5">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Đang tải danh bạ CLB để rà trùng tên...
            </p>
          )}

          {mode === 'single' ? (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="ghost-single-name">Tên hiển thị *</Label>
                <Input
                  id="ghost-single-name"
                  value={singleName}
                  onChange={(e) => {
                    setSingleName(e.target.value);
                    setSingleConfirmDup(false);
                  }}
                  placeholder="VD: Minh Vũ"
                  className="h-11 text-base"
                />
              </div>

              <div className="space-y-1.5">
                <Label>Giới tính bắt buộc *</Label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setSingleGender('male')}
                    className={`min-h-[44px] rounded-xl border-2 text-sm font-bold transition-colors ${
                      singleGender === 'male'
                        ? 'border-[#0F3D2E] bg-emerald-50 text-[#0F3D2E]'
                        : 'border-slate-200 bg-white text-slate-700'
                    }`}
                  >
                    👨 Nam
                  </button>
                  <button
                    type="button"
                    onClick={() => setSingleGender('female')}
                    className={`min-h-[44px] rounded-xl border-2 text-sm font-bold transition-colors ${
                      singleGender === 'female'
                        ? 'border-[#0F3D2E] bg-emerald-50 text-[#0F3D2E]'
                        : 'border-slate-200 bg-white text-slate-700'
                    }`}
                  >
                    👩 Nữ
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="ghost-single-skill">Trình độ (tùy chọn)</Label>
                <Input
                  id="ghost-single-skill"
                  value={singleSkill}
                  onChange={(e) => setSingleSkill(e.target.value)}
                  placeholder="VD: Sơ cấp, Trung cấp, Nâng cao"
                  className="h-11 text-base"
                />
              </div>

              {singleDuplicateMatch && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-950 space-y-2">
                  <p className="font-bold flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    Đã có &ldquo;{singleDuplicateMatch.name}&rdquo; trong danh bạ CLB
                  </p>
                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={singleConfirmDup}
                      onChange={(e) => setSingleConfirmDup(e.target.checked)}
                      className="h-4 w-4 rounded border-amber-400"
                    />
                    Vẫn tạo mới — 2 người khác nhau
                  </label>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="zalo-ghost-textarea" className="text-xs font-bold text-[#0F3D2E]">
                    Dán danh sách điểm danh từ Zalo
                  </Label>
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={splitPairs}
                      onChange={(e) => setSplitPairs(e.target.checked)}
                      className="h-4 w-4 rounded border-gray-300 text-[#0F3D2E]"
                    />
                    Tách tên cặp (`-`, `&amp;`, `/`)
                  </label>
                </div>
                <textarea
                  id="zalo-ghost-textarea"
                  rows={5}
                  value={rawText}
                  onChange={(e) => setRawText(e.target.value)}
                  placeholder={`1. Minh Vũ (Nam)\n2. Thu Hiền (Nữ)\n3. Anh Tuấn - Chị Lan`}
                  className="w-full rounded-xl border border-slate-300 bg-white p-3 text-base text-slate-900 focus:border-[#0F3D2E] focus:outline-none"
                />
              </div>

              {drafts.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
                    <span>
                      Xem trước ({selectedDrafts.length}/{drafts.length} sẽ tạo)
                    </span>
                    {missingGenderDrafts.length > 0 && (
                      <span className="text-amber-700">
                        ⚠️ Thiếu giới tính: {missingGenderDrafts.length}
                      </span>
                    )}
                  </div>

                  <div className="space-y-2">
                    {drafts.map((d) => {
                      const hasExisting = d.existingMatches.length > 0;
                      const needsGender = d.selected && !d.gender;

                      return (
                        <div
                          key={d.tempId}
                          className={`p-2.5 rounded-xl border space-y-2 ${
                            !d.selected
                              ? 'bg-slate-50 border-slate-200 opacity-75'
                              : needsGender
                                ? 'bg-amber-50/60 border-amber-300'
                                : 'bg-white border-emerald-200'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={d.selected}
                              onChange={(e) =>
                                updateDraft(d.tempId, { selected: e.target.checked })
                              }
                              className="h-5 w-5 rounded border-gray-300 text-[#0F3D2E] shrink-0"
                            />
                            <Input
                              value={d.displayName}
                              onChange={(e) =>
                                updateDraft(d.tempId, { displayName: e.target.value })
                              }
                              className="h-10 text-sm font-semibold flex-1"
                            />
                            <div className="inline-flex rounded-lg border border-slate-200 overflow-hidden shrink-0">
                              <button
                                type="button"
                                onClick={() => updateDraft(d.tempId, { gender: 'male' })}
                                className={`min-h-[44px] px-2.5 text-xs font-bold transition-colors ${
                                  d.gender === 'male'
                                    ? 'bg-[#0F3D2E] text-white'
                                    : 'bg-white text-slate-600 hover:bg-slate-50'
                                }`}
                              >
                                Nam
                              </button>
                              <button
                                type="button"
                                onClick={() => updateDraft(d.tempId, { gender: 'female' })}
                                className={`min-h-[44px] px-2.5 text-xs font-bold border-l border-slate-200 transition-colors ${
                                  d.gender === 'female'
                                    ? 'bg-[#0F3D2E] text-white'
                                    : 'bg-white text-slate-600 hover:bg-slate-50'
                                }`}
                              >
                                Nữ
                              </button>
                            </div>
                          </div>

                          {(d.duplicateInInput || hasExisting || d.skillTier) && (
                            <div className="pl-7 flex flex-wrap items-center gap-2 text-[11px]">
                              {d.skillTier && (
                                <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-[#0F3D2E] font-semibold">
                                  {d.skillTier}
                                </span>
                              )}
                              {d.duplicateInInput && (
                                <span className="px-2 py-0.5 rounded-full bg-slate-200 text-slate-700 font-semibold">
                                  Trùng trong đoạn vừa dán
                                </span>
                              )}
                              {hasExisting && (
                                <div className="w-full space-y-1 text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-2">
                                  <p className="font-semibold">
                                    ⚠️ Đã có trong CLB:{' '}
                                    {d.existingMatches.map((m) => m.name).join(', ')} (bỏ chọn mặc định để bảo vệ Blacklist Top 3)
                                  </p>
                                  <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                                    <input
                                      type="checkbox"
                                      checked={d.confirmDuplicate}
                                      onChange={(e) =>
                                        updateDraft(d.tempId, {
                                          confirmDuplicate: e.target.checked,
                                          selected: e.target.checked ? true : d.selected,
                                        })
                                      }
                                      className="h-4 w-4 rounded border-amber-400"
                                    />
                                    Vẫn tạo mới — 2 người khác nhau
                                  </label>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {error && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs sm:text-sm">
              {error}
            </div>
          )}
          {successMsg && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs sm:text-sm flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="p-3.5 border-t border-slate-200 bg-white">
          {mode === 'single' ? (
            <Button
              type="button"
              onClick={handleSubmitSingle}
              disabled={submitting || !singleName.trim() || !singleGender}
              className="w-full min-h-[44px] bg-[#0F3D2E] hover:bg-[#165B43] text-white font-bold"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin mr-1.5" />}
              Tạo Ghost Player
            </Button>
          ) : (
            <Button
              type="button"
              onClick={handleSubmitBulk}
              disabled={
                submitting ||
                selectedDrafts.length === 0 ||
                missingGenderDrafts.length > 0 ||
                unconfirmedDupDrafts.length > 0
              }
              className="w-full min-h-[44px] bg-[#0F3D2E] hover:bg-[#165B43] text-white font-bold"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin mr-1.5" />}
              Tạo {selectedDrafts.length} Ghost Player vào danh bạ CLB
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
