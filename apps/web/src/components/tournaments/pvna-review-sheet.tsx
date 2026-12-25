'use client';

import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Loader2,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';

export interface PvnaReviewRegistrationItem {
  id: string;
  category_id: string | null;
  player_name: string;
  partner_name: string | null;
  pvna_check_status?: string | null;
  pvna_player_rating?: number | null;
  pvna_partner_rating?: number | null;
  pvna_combined_rating?: number | null;
  pvna_code?: string | null;
  pvna_partner_code?: string | null;
  pvna_profile_url?: string | null;
  pvna_partner_profile_url?: string | null;
  pvna_display_name?: string | null;
  pvna_partner_display_name?: string | null;
  pvna_tier_flag?: string | null;
  pvna_flag_note?: string | null;
  pvna_checked_at?: string | null;
  assigned_skill_tier?: string | null;
}

interface CodeLookupResponse {
  ok?: boolean;
  error?: string;
  result?: {
    status: string;
    fromCache: boolean;
    pvnaCode: string | null;
    displayName: string | null;
    doublesRating: number | null;
    singlesRating: number | null;
    province: string | null;
    profileUrl: string | null;
    errorReason?: string | null;
  };
}

interface PvnaReviewSheetProps {
  tournamentId: string;
  registration: PvnaReviewRegistrationItem;
  isDoubles: boolean;
  maxIndividualRating?: number | null;
  maxPairRating?: number | null;
  onClose: () => void;
  onUpdated: (updated: Partial<PvnaReviewRegistrationItem> & { id: string }) => void;
}

export function PvnaReviewSheet({
  tournamentId,
  registration,
  isDoubles,
  maxIndividualRating,
  maxPairRating,
  onClose,
  onUpdated,
}: PvnaReviewSheetProps) {
  const supabase = useMemo(() => createClient(), []);

  const [playerRating, setPlayerRating] = useState(
    registration.pvna_player_rating !== null && registration.pvna_player_rating !== undefined
      ? String(registration.pvna_player_rating)
      : '',
  );
  const [partnerRating, setPartnerRating] = useState(
    registration.pvna_partner_rating !== null && registration.pvna_partner_rating !== undefined
      ? String(registration.pvna_partner_rating)
      : '',
  );
  const [pvnaCode, setPvnaCode] = useState(registration.pvna_code ?? '');
  const [partnerPvnaCode, setPartnerPvnaCode] = useState(registration.pvna_partner_code ?? '');
  const [pvnaProfileUrl, setPvnaProfileUrl] = useState(registration.pvna_profile_url ?? '');
  const [partnerProfileUrl, setPartnerProfileUrl] = useState(
    registration.pvna_partner_profile_url ?? '',
  );
  const [pvnaDisplayName, setPvnaDisplayName] = useState(registration.pvna_display_name ?? '');
  const [partnerDisplayName, setPartnerDisplayName] = useState(
    registration.pvna_partner_display_name ?? '',
  );
  const [assignedTier, setAssignedTier] = useState(registration.assigned_skill_tier ?? '');
  const [note, setNote] = useState('');
  const [syncToPlayer, setSyncToPlayer] = useState(true);

  const [codeQuery, setCodeQuery] = useState('');
  const [lookingUpCode, setLookingUpCode] = useState(false);
  const [codeResult, setCodeResult] = useState<CodeLookupResponse['result'] | null>(null);

  const [rescanning, setRescanning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const liveCombined = useMemo(() => {
    const p1 = playerRating.trim() ? Number(playerRating) : null;
    const p2 = isDoubles && partnerRating.trim() ? Number(partnerRating) : null;
    if (isDoubles) {
      if (p1 !== null && Number.isFinite(p1) && p2 !== null && Number.isFinite(p2)) {
        return Math.round((p1 + p2) * 100) / 100;
      }
      return null;
    }
    return p1 !== null && Number.isFinite(p1) ? Math.round(p1 * 100) / 100 : null;
  }, [isDoubles, playerRating, partnerRating]);

  const handleRescanPhone = async () => {
    if (rescanning) return;
    setRescanning(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/tournaments/${tournamentId}/registrations/pvna-check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          registrationId: registration.id,
          forceRefresh: true,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'err', text: json.error || 'Không thể quét lại PVNA.' });
        return;
      }
      const first = Array.isArray(json.results) ? json.results[0] : null;
      if (first) {
        if (first.playerRating !== null) setPlayerRating(String(first.playerRating));
        if (first.partnerRating !== null) setPartnerRating(String(first.partnerRating));
        if (first.pvnaCode) setPvnaCode(first.pvnaCode);
        if (first.partnerPvnaCode) setPartnerPvnaCode(first.partnerPvnaCode);
        if (first.pvnaProfileUrl) setPvnaProfileUrl(first.pvnaProfileUrl);
        if (first.partnerPvnaProfileUrl) setPartnerProfileUrl(first.partnerPvnaProfileUrl);
        if (first.pvnaDisplayName) setPvnaDisplayName(first.pvnaDisplayName);
        if (first.partnerPvnaDisplayName) setPartnerDisplayName(first.partnerPvnaDisplayName);
        if (first.assignedSkillTier) setAssignedTier(first.assignedSkillTier);

        onUpdated({
          id: registration.id,
          pvna_check_status: first.checkStatus,
          pvna_player_rating: first.playerRating,
          pvna_partner_rating: first.partnerRating,
          pvna_combined_rating: first.combinedRating,
          pvna_code: first.pvnaCode,
          pvna_partner_code: first.partnerPvnaCode,
          pvna_profile_url: first.pvnaProfileUrl,
          pvna_partner_profile_url: first.partnerPvnaProfileUrl,
          pvna_display_name: first.pvnaDisplayName,
          pvna_partner_display_name: first.partnerPvnaDisplayName,
          pvna_tier_flag: first.tierFlag,
          pvna_flag_note: first.flagNote,
          pvna_checked_at: first.checkedAt,
          assigned_skill_tier: first.assignedSkillTier,
        });
        setFeedback({
          type: 'ok',
          text: `Đã quét lại PVNA: ${first.flagNote || first.checkStatus}`,
        });
      }
    } catch {
      setFeedback({ type: 'err', text: 'Lỗi kết nối khi quét lại PVNA.' });
    } finally {
      setRescanning(false);
    }
  };

  const handleCodeLookup = async () => {
    const q = codeQuery.trim();
    if (!q || lookingUpCode) return;
    setLookingUpCode(true);
    setFeedback(null);
    setCodeResult(null);
    try {
      const res = await fetch(`/api/tournaments/${tournamentId}/registrations/pvna-check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'code_lookup',
          query: q,
        }),
      });
      const json = (await res.json()) as CodeLookupResponse;
      if (!res.ok || !json.result) {
        setFeedback({ type: 'err', text: json.error || 'Không tìm thấy mã/link PVNA.' });
        return;
      }
      setCodeResult(json.result);
      if (json.result.status !== 'verified') {
        setFeedback({
          type: 'err',
          text: 'Không tìm thấy VĐV khớp chính xác với mã/link PVNA này.',
        });
      }
    } catch {
      setFeedback({ type: 'err', text: 'Lỗi mạng khi tra cứu mã PVNA.' });
    } finally {
      setLookingUpCode(false);
    }
  };

  const applyCodeResultToSlot = (slot: 'player' | 'partner') => {
    if (!codeResult) return;
    const rating = codeResult.doublesRating ?? codeResult.singlesRating;
    if (slot === 'player') {
      if (rating !== null) setPlayerRating(String(rating));
      if (codeResult.pvnaCode) setPvnaCode(codeResult.pvnaCode);
      if (codeResult.profileUrl) setPvnaProfileUrl(codeResult.profileUrl);
      if (codeResult.displayName) setPvnaDisplayName(codeResult.displayName);
    } else {
      if (rating !== null) setPartnerRating(String(rating));
      if (codeResult.pvnaCode) setPartnerPvnaCode(codeResult.pvnaCode);
      if (codeResult.profileUrl) setPartnerProfileUrl(codeResult.profileUrl);
      if (codeResult.displayName) setPartnerDisplayName(codeResult.displayName);
    }
    setFeedback({
      type: 'ok',
      text: `Đã điền điểm PVNA cho ${slot === 'player' ? 'VĐV 1' : 'Đồng đội'}. Bấm "Lưu xác nhận BTC" để hoàn tất.`,
    });
  };

  const handleSaveOverride = async (approveException: boolean) => {
    if (saving) return;
    if (approveException && note.trim().length < 3) {
      setFeedback({
        type: 'err',
        text: 'Vui lòng nhập lý do đặc cách (tối thiểu 3 ký tự) để lưu Nhật ký BTC.',
      });
      return;
    }

    setSaving(true);
    setFeedback(null);

    try {
      const p1Num = playerRating.trim() ? Number(playerRating) : null;
      const p2Num = isDoubles && partnerRating.trim() ? Number(partnerRating) : null;

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc('btc_override_registration_pvna', {
        p_registration_id: registration.id,
        p_player_rating: p1Num !== null && Number.isFinite(p1Num) ? p1Num : null,
        p_partner_rating: p2Num !== null && Number.isFinite(p2Num) ? p2Num : null,
        p_pvna_code: pvnaCode.trim() || null,
        p_partner_pvna_code: partnerPvnaCode.trim() || null,
        p_pvna_profile_url: pvnaProfileUrl.trim() || null,
        p_partner_pvna_profile_url: partnerProfileUrl.trim() || null,
        p_pvna_display_name: pvnaDisplayName.trim() || null,
        p_partner_pvna_display_name: partnerDisplayName.trim() || null,
        p_assigned_skill_tier: assignedTier.trim() || null,
        p_approve_exception: approveException,
        p_note: note.trim() || null,
        p_sync_to_player: syncToPlayer,
      });

      if (error) {
        setFeedback({ type: 'err', text: error.message });
        return;
      }

      const payload = (data ?? {}) as {
        pvna_check_status?: string;
        pvna_player_rating?: number | null;
        pvna_partner_rating?: number | null;
        pvna_combined_rating?: number | null;
        pvna_tier_flag?: string;
        pvna_flag_note?: string;
        assigned_skill_tier?: string | null;
      };

      onUpdated({
        id: registration.id,
        pvna_check_status: payload.pvna_check_status ?? 'manual_override',
        pvna_player_rating: payload.pvna_player_rating ?? p1Num,
        pvna_partner_rating: payload.pvna_partner_rating ?? p2Num,
        pvna_combined_rating: payload.pvna_combined_rating ?? liveCombined,
        pvna_code: pvnaCode.trim() || registration.pvna_code,
        pvna_partner_code: partnerPvnaCode.trim() || registration.pvna_partner_code,
        pvna_profile_url: pvnaProfileUrl.trim() || registration.pvna_profile_url,
        pvna_partner_profile_url: partnerProfileUrl.trim() || registration.pvna_partner_profile_url,
        pvna_display_name: pvnaDisplayName.trim() || registration.pvna_display_name,
        pvna_partner_display_name:
          partnerDisplayName.trim() || registration.pvna_partner_display_name,
        pvna_tier_flag: payload.pvna_tier_flag ?? (approveException ? 'approved_exception' : 'ok'),
        pvna_flag_note: payload.pvna_flag_note ?? note.trim(),
        pvna_checked_at: new Date().toISOString(),
        assigned_skill_tier: payload.assigned_skill_tier ?? (assignedTier.trim() || null),
      });

      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-[2px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      data-testid="pvna-review-sheet"
    >
      <div className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl border border-slate-200 flex flex-col">
        {/* Sticky Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between gap-2 bg-[#0F3D2E] text-white px-4 py-3.5 rounded-t-3xl">
          <div className="min-w-0">
            <h3 className="text-sm font-extrabold tracking-tight truncate">
              Đối chiếu & Phân trình PVNA
            </h3>
            <p className="text-[11px] text-emerald-100/85 truncate">
              {registration.player_name}
              {isDoubles && registration.partner_name ? ` / ${registration.partner_name}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="min-w-[44px] min-h-[44px] rounded-full hover:bg-white/10 flex items-center justify-center shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          {feedback && (
            <div
              className={cn(
                'rounded-xl border px-3 py-2.5 text-xs font-medium',
                feedback.type === 'ok'
                  ? 'border-emerald-200 bg-emerald-50 text-[#0F3D2E]'
                  : 'border-rose-200 bg-rose-50 text-[#C81E3A]',
              )}
            >
              {feedback.text}
            </div>
          )}

          {/* Side-by-side comparison */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#0F3D2E]">
                Đối chiếu PickGo ↔ PVNA
              </span>
              <button
                type="button"
                disabled={rescanning}
                onClick={handleRescanPhone}
                className="min-h-[36px] px-2.5 rounded-lg border border-[#0F3D2E]/20 bg-white text-[11px] font-bold text-[#0F3D2E] hover:bg-emerald-50 flex items-center gap-1.5"
              >
                <RefreshCw className={cn('w-3.5 h-3.5', rescanning && 'animate-spin')} />
                {rescanning ? 'Đang quét...' : 'Quét lại SĐT'}
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2">
              {/* Player 1 */}
              <div className="rounded-xl bg-white border border-slate-200 p-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] text-slate-500">VĐV 1 (PickGo): {registration.player_name}</div>
                  <div className="text-xs font-bold text-slate-900 truncate">
                    PVNA: {pvnaDisplayName || 'Chưa khớp hồ sơ'}
                    {pvnaCode && (
                      <span className="ml-1.5 text-[11px] font-mono text-[#165B43]">
                        ({pvnaCode})
                      </span>
                    )}
                  </div>
                </div>
                {pvnaProfileUrl && (
                  <a
                    href={pvnaProfileUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[36px] px-2.5 rounded-lg bg-[#0F3D2E]/10 text-[#0F3D2E] text-[11px] font-bold inline-flex items-center gap-1 shrink-0"
                  >
                    Hồ sơ <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>

              {/* Partner */}
              {isDoubles && (
                <div className="rounded-xl bg-white border border-slate-200 p-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11px] text-slate-500">
                      Đồng đội (PickGo): {registration.partner_name || 'Chưa có'}
                    </div>
                    <div className="text-xs font-bold text-slate-900 truncate">
                      PVNA: {partnerDisplayName || 'Chưa khớp hồ sơ'}
                      {partnerPvnaCode && (
                        <span className="ml-1.5 text-[11px] font-mono text-[#165B43]">
                          ({partnerPvnaCode})
                        </span>
                      )}
                    </div>
                  </div>
                  {partnerProfileUrl && (
                    <a
                      href={partnerProfileUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[36px] px-2.5 rounded-lg bg-[#0F3D2E]/10 text-[#0F3D2E] text-[11px] font-bold inline-flex items-center gap-1 shrink-0"
                    >
                      Hồ sơ <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              )}
            </div>

            {liveCombined !== null && (
              <div className="flex items-center justify-between text-xs pt-1 border-t border-slate-200/80">
                <span className="text-slate-600 font-medium">
                  {isDoubles ? 'Tổng điểm cặp PVNA:' : 'Điểm PVNA:'}
                </span>
                <span className="font-extrabold tabular-nums text-[#0F3D2E]">
                  {liveCombined.toFixed(2)}
                  {isDoubles && maxPairRating ? ` / trần ${maxPairRating.toFixed(2)}` : ''}
                  {!isDoubles && maxIndividualRating
                    ? ` / trần ${maxIndividualRating.toFixed(2)}`
                    : ''}
                </span>
              </div>
            )}
          </div>

          {/* Fallback Lookup by PVNA Code or URL */}
          <div className="space-y-2 rounded-2xl border border-slate-200 p-3">
            <label className="text-xs font-bold text-slate-800 block">
              Tra cứu nhanh bằng Mã PVNA hoặc Link pvna.vn
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={codeQuery}
                onChange={(e) => setCodeQuery(e.target.value)}
                placeholder="VD: TPB0KO42 hoặc https://pvna.vn/..."
                className="flex-1 min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-base text-slate-900 focus:border-[#0F3D2E] focus:bg-white focus:outline-none"
              />
              <button
                type="button"
                disabled={lookingUpCode || !codeQuery.trim()}
                onClick={handleCodeLookup}
                className="min-h-[44px] px-3.5 rounded-xl bg-[#165B43] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 shrink-0"
              >
                {lookingUpCode ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Search className="w-4 h-4" />
                )}
                Tìm
              </button>
            </div>

            {codeResult && codeResult.status === 'verified' && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-2.5 space-y-2">
                <div className="text-xs font-bold text-[#0F3D2E]">
                  {codeResult.displayName} ({codeResult.pvnaCode}) — Đôi:{' '}
                  <span className="tabular-nums">
                    {codeResult.doublesRating?.toFixed(2) ?? '—'}
                  </span>{' '}
                  · Đơn:{' '}
                  <span className="tabular-nums">
                    {codeResult.singlesRating?.toFixed(2) ?? '—'}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => applyCodeResultToSlot('player')}
                    className="min-h-[36px] px-3 rounded-lg bg-[#0F3D2E] text-white text-[11px] font-bold"
                  >
                    Áp dụng cho VĐV 1
                  </button>
                  {isDoubles && (
                    <button
                      type="button"
                      onClick={() => applyCodeResultToSlot('partner')}
                      className="min-h-[36px] px-3 rounded-lg bg-[#C9A227] text-[#0F3D2E] text-[11px] font-bold"
                    >
                      Áp dụng cho Đồng đội
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Manual BTC Override Form */}
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">
                  Điểm PVNA VĐV 1
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="1"
                  max="10"
                  inputMode="decimal"
                  placeholder="VD: 3.25"
                  value={playerRating}
                  onChange={(e) => setPlayerRating(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-base font-bold tabular-nums text-slate-900 focus:border-[#0F3D2E] focus:bg-white focus:outline-none"
                />
              </div>

              {isDoubles && (
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700">
                    Điểm PVNA Đồng đội
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="1"
                    max="10"
                    inputMode="decimal"
                    placeholder="VD: 3.10"
                    value={partnerRating}
                    onChange={(e) => setPartnerRating(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-base font-bold tabular-nums text-slate-900 focus:border-[#0F3D2E] focus:bg-white focus:outline-none"
                  />
                </div>
              )}
            </div>

            {/* Assigned Skill Tier */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-700">
                Gắn trình phân bảng (A / B / C)
              </label>
              <div className="flex flex-wrap gap-2">
                {['A', 'B', 'C'].map((tier) => (
                  <button
                    key={tier}
                    type="button"
                    onClick={() => setAssignedTier(assignedTier === tier ? '' : tier)}
                    className={cn(
                      'min-h-[40px] min-w-[64px] px-3 rounded-xl border text-xs font-bold transition-colors',
                      assignedTier === tier
                        ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
                    )}
                  >
                    Trình {tier}
                  </button>
                ))}
              </div>
            </div>

            {/* Note */}
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-700">
                Ghi chú BTC / Lý do đặc cách (lưu Nhật ký giải)
              </label>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="VD: Đã đối chiếu ảnh PVNA hoặc Khách mời BTC"
                className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-base text-slate-900 focus:border-[#0F3D2E] focus:bg-white focus:outline-none"
              />
            </div>

            <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer min-h-[36px]">
              <input
                type="checkbox"
                checked={syncToPlayer}
                onChange={(e) => setSyncToPlayer(e.target.checked)}
                className="w-4 h-4 accent-[#0F3D2E]"
              />
              Đồng bộ điểm & mã PVNA sang hồ sơ VĐV (không ảnh hưởng Elo PickGo)
            </label>
          </div>

          {/* Actions */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-slate-100">
            <button
              type="button"
              disabled={saving}
              onClick={() => handleSaveOverride(false)}
              className="min-h-[46px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-60"
            >
              {saving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-[#C9A227]" />
              )}
              Lưu xác nhận BTC
            </button>

            <button
              type="button"
              disabled={saving}
              onClick={() => handleSaveOverride(true)}
              className="min-h-[46px] rounded-xl border-2 border-[#C9A227] bg-amber-50 hover:bg-amber-100 text-[#0F3D2E] text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-60"
            >
              {saving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ShieldAlert className="w-4 h-4 text-[#C9A227]" />
              )}
              Duyệt đặc cách vượt trần
            </button>
          </div>

          {registration.pvna_tier_flag === 'over_cap' && (
            <div className="flex items-start gap-2 rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-[11px] text-[#C81E3A]">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Đơn đăng ký đang gắn cờ <strong>Vượt trần PVNA</strong>. Nếu vẫn cho thi đấu, hãy nhập lý do và bấm <strong>Duyệt đặc cách vượt trần</strong>.
              </span>
            </div>
          )}

          {registration.pvna_tier_flag === 'approved_exception' && (
            <div className="flex items-start gap-2 rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-[11px] text-[#0F3D2E]">
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{registration.pvna_flag_note || 'Đơn đã được BTC duyệt đặc cách.'}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
