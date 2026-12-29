'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  CreditCard,
  Crown,
  Landmark,
  Loader2,
  Save,
  Search,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { invalidateClubEntitlements } from '@/hooks/use-club-entitlements';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import { cn } from '@/lib/utils';

const AdminBillingOrdersSection = dynamic(
  () =>
    import('@/components/admin/AdminBillingOrdersSection').then(
      (m) => m.AdminBillingOrdersSection,
    ),
  { ssr: false },
);
import {
  CLUB_FEATURE_CATALOG,
  CLUB_LIMIT_CATALOG,
  TOURNAMENT_FORMAT_CATALOG,
  formatClubExpiryDateVN,
  getRemainingDays,
  type AdminClubEntitlementItem,
  type AdminClubsEntitlementsPayload,
  type ClubEntitlementStatus,
  type ClubPlanCode,
  type ClubPlanConfigRow,
} from '@/lib/clubs/club-entitlements';

type PlanSubFilter = 'all' | 'pro' | 'free' | 'expiring';
type OverrideTriState = 'inherit' | 'force_on' | 'force_off';

function addDaysIsoDate(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function isoToDateInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

export function AdminClubEntitlementsPanel({
  onToast,
  onChanged,
}: {
  onToast: (kind: 'success' | 'error', message: string) => void;
  onChanged?: () => Promise<void> | void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const callRpc = useCallback(
    (fn: string, args?: Record<string, unknown>) =>
      (
        supabase as unknown as {
          rpc: (
            name: string,
            params?: Record<string, unknown>,
          ) => Promise<{ data: unknown; error: { message: string } | null }>;
        }
      ).rpc(fn, args),
    [supabase],
  );

  const [subTab, setSubTab] = useState<'templates' | 'clubs' | 'orders' | 'billing_settings'>('clubs');
  const [pendingOrdersCount, setPendingOrdersCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [payload, setPayload] = useState<AdminClubsEntitlementsPayload>({
    plan_configs: [],
    counts: { all: 0, pro: 0, free: 0, expiring_or_expired: 0 },
    items: [],
  });

  // Plan Template Editor state
  const [selectedTemplatePlan, setSelectedTemplatePlan] = useState<ClubPlanCode>('free');
  const [draftFeatures, setDraftFeatures] = useState<Record<string, boolean>>({});
  const [draftFormats, setDraftFormats] = useState<Record<string, boolean>>({});
  const [draftLimits, setDraftLimits] = useState<Record<string, number>>({});
  const [draftPriceVnd, setDraftPriceVnd] = useState<string>('0');
  const [savingTemplate, setSavingTemplate] = useState(false);

  // Per-club filter state
  const [planFilter, setPlanFilter] = useState<PlanSubFilter>('all');
  const [clubSearch, setClubSearch] = useState('');

  // Per-club Edit Modal state
  const [editingClub, setEditingClub] = useState<AdminClubEntitlementItem | null>(null);
  const [editPlan, setEditPlan] = useState<ClubPlanCode>('free');
  const [editStatus, setEditStatus] = useState<ClubEntitlementStatus>('active');
  const [editExpiresDate, setEditExpiresDate] = useState<string>('');
  const [editOverrides, setEditOverrides] = useState<Record<string, OverrideTriState>>({});
  const [editFormatOverrides, setEditFormatOverrides] = useState<Record<string, OverrideTriState>>({});
  const [showFormatOverrides, setShowFormatOverrides] = useState(true);
  const [editNote, setEditNote] = useState<string>('');
  const [savingClub, setSavingClub] = useState(false);

  // Extra Trial modal state
  const [trialTargetClub, setTrialTargetClub] = useState<AdminClubEntitlementItem | null>(null);
  const [extraTrialDays, setExtraTrialDays] = useState<string>('7');
  const [extraTrialReason, setExtraTrialReason] = useState<string>('');
  const [grantingTrial, setGrantingTrial] = useState(false);

  const handleGrantExtraTrial = async () => {
    if (!trialTargetClub || grantingTrial) return;
    const days = Math.round(Number(extraTrialDays));
    if (!Number.isFinite(days) || days < 1 || days > 60) {
      onToast('error', 'Số ngày dùng thử tặng thêm phải từ 1 đến 60.');
      return;
    }
    if (extraTrialReason.trim().length < 3) {
      onToast('error', 'Vui lòng nhập lý do cấp thêm ngày dùng thử (tối thiểu 3 ký tự).');
      return;
    }
    setGrantingTrial(true);
    const { error } = await callRpc('admin_grant_extra_club_trial', {
      p_club_id: trialTargetClub.club_id,
      p_extra_days: days,
      p_reason: extraTrialReason.trim(),
    });
    setGrantingTrial(false);
    if (error) {
      onToast('error', `Không tặng thêm được ngày dùng thử: ${error.message}`);
      return;
    }
    onToast(
      'success',
      `Đã tặng thêm ${days} ngày dùng thử CLB Pro cho "${trialTargetClub.club_name}".`,
    );
    setTrialTargetClub(null);
    setExtraTrialReason('');
    setExtraTrialDays('7');
    await fetchData(planFilter, clubSearch);
    await onChanged?.();
  };

  const syncDraftFromConfig = useCallback((cfg: ClubPlanConfigRow | undefined) => {
    if (!cfg) return;
    setDraftFeatures({ ...cfg.features });
    setDraftFormats({ ...(cfg.allowed_tournament_formats ?? {}) });
    setDraftLimits({ ...cfg.limits });
    setDraftPriceVnd(String(cfg.monthly_price_vnd ?? 0));
  }, []);

  const fetchData = useCallback(
    async (filterVal: PlanSubFilter, searchVal: string) => {
      setLoading(true);
      const { data, error } = await callRpc('admin_list_clubs_entitlements', {
        p_plan_filter: filterVal,
        p_search: searchVal.trim() || null,
      });
      setLoading(false);
      if (error) {
        onToast('error', `Không tải được cấu hình gói CLB: ${error.message}`);
        return;
      }
      if (data) {
        const typed = data as AdminClubsEntitlementsPayload;
        setPayload(typed);
        const matchCfg = typed.plan_configs.find(
          (c) => c.plan_code === selectedTemplatePlan,
        );
        if (matchCfg) {
          syncDraftFromConfig(matchCfg);
        }
      }
    },
    [callRpc, onToast, selectedTemplatePlan, syncDraftFromConfig],
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      void fetchData(planFilter, clubSearch);
    }, 200);
    return () => clearTimeout(timer);
  }, [planFilter, clubSearch, fetchData]);

  const handleSelectTemplatePlan = (code: ClubPlanCode) => {
    setSelectedTemplatePlan(code);
    const cfg = payload.plan_configs.find((c) => c.plan_code === code);
    syncDraftFromConfig(cfg);
  };

  const handleSaveTemplate = async () => {
    const cfg = payload.plan_configs.find((c) => c.plan_code === selectedTemplatePlan);
    const affectedCount = cfg?.clubs_count ?? 0;
    const confirmed = window.confirm(
      `Lưu cấu hình gói "${cfg?.display_name ?? selectedTemplatePlan.toUpperCase()}"? Thay đổi sẽ áp dụng ngay cho ${affectedCount} CLB đang dùng gói này.`,
    );
    if (!confirmed) return;

    setSavingTemplate(true);
    const parsedPrice = Number(draftPriceVnd.replace(/[^0-9]/g, '')) || 0;
    const { data, error } = await callRpc('admin_update_plan_config', {
      p_plan_code: selectedTemplatePlan,
      p_features: draftFeatures,
      p_limits: draftLimits,
      p_monthly_price_vnd: parsedPrice,
      p_reason: 'Cập nhật từ bảng điều khiển Super Admin',
      p_allowed_tournament_formats: draftFormats,
    });
    setSavingTemplate(false);
    if (error) {
      onToast('error', `Không lưu được cấu hình gói: ${error.message}`);
      return;
    }
    const res = data as { affected_clubs_count?: number } | null;
    onToast(
      'success',
      `Đã cập nhật gói ${selectedTemplatePlan.toUpperCase()} (${res?.affected_clubs_count ?? affectedCount} CLB áp dụng).`,
    );
    await Promise.all([fetchData(planFilter, clubSearch), onChanged?.()]);
  };

  const openClubEditor = (item: AdminClubEntitlementItem) => {
    setEditingClub(item);
    setEditPlan(item.plan_code);
    setEditStatus(item.status === 'trial' ? 'trial' : 'active');
    setEditExpiresDate(isoToDateInput(item.expires_at));
    setEditNote(item.admin_note ?? '');
    const map: Record<string, OverrideTriState> = {};
    for (const f of CLUB_FEATURE_CATALOG) {
      const val = item.feature_overrides?.[f.key];
      map[f.key] = val === true ? 'force_on' : val === false ? 'force_off' : 'inherit';
    }
    setEditOverrides(map);
    const fmtMap: Record<string, OverrideTriState> = {};
    for (const fmt of TOURNAMENT_FORMAT_CATALOG) {
      const val = item.format_overrides?.[fmt.key];
      fmtMap[fmt.key] = val === true ? 'force_on' : val === false ? 'force_off' : 'inherit';
    }
    setEditFormatOverrides(fmtMap);
    setShowFormatOverrides(true);
  };

  const handleSaveClubEntitlement = async () => {
    if (!editingClub) return;
    const overridesObj: Record<string, boolean> = {};
    for (const f of CLUB_FEATURE_CATALOG) {
      const state = editOverrides[f.key] ?? 'inherit';
      if (state === 'force_on') overridesObj[f.key] = true;
      else if (state === 'force_off') overridesObj[f.key] = false;
    }

    const formatOverridesObj: Record<string, boolean> = {};
    for (const fmt of TOURNAMENT_FORMAT_CATALOG) {
      const state = editFormatOverrides[fmt.key] ?? 'inherit';
      if (state === 'force_on') formatOverridesObj[fmt.key] = true;
      else if (state === 'force_off') formatOverridesObj[fmt.key] = false;
    }

    const expiresAtIso =
      editPlan === 'free'
        ? null
        : editExpiresDate
          ? new Date(`${editExpiresDate}T23:59:59+07:00`).toISOString()
          : null;

    setSavingClub(true);
    const { error } = await callRpc('admin_set_club_entitlement', {
      p_club_id: editingClub.club_id,
      p_plan_code: editPlan,
      p_status: editPlan === 'free' ? 'active' : editStatus,
      p_expires_at: expiresAtIso,
      p_feature_overrides: overridesObj,
      p_limit_overrides: editingClub.limit_overrides ?? {},
      p_admin_note: editNote.trim() || null,
      p_format_overrides: formatOverridesObj,
    });
    setSavingClub(false);
    if (error) {
      onToast('error', `Không lưu được phân quyền CLB: ${error.message}`);
      return;
    }
    const clubName = editingClub.club_name;
    const updatedClubId = editingClub.club_id;
    setEditingClub(null);
    invalidateClubEntitlements(updatedClubId);
    onToast('success', `Đã lưu gói & quyền tính năng cho CLB ${clubName}.`);
    await Promise.all([fetchData(planFilter, clubSearch), onChanged?.()]);
  };

  const selectedConfigMeta = payload.plan_configs.find(
    (c) => c.plan_code === selectedTemplatePlan,
  );

  return (
    <div className="space-y-4">
      {/* Sub-navigation between Plan Templates, Billing Queue & Per-Club Overrides */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 rounded-2xl bg-white p-1 border border-slate-200/80 shadow-xs">
        <button
          type="button"
          onClick={() => setSubTab('clubs')}
          data-testid="plans-subtab-clubs"
          className={cn(
            'min-h-[44px] rounded-xl px-2.5 text-xs font-bold flex items-center justify-center gap-1.5 transition',
            subTab === 'clubs'
              ? 'bg-[#0F3D2E] text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-50',
          )}
        >
          <Crown className="w-4 h-4 text-[#C9A227] shrink-0" />
          <span className="truncate">CLB ({payload.counts.all})</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('orders')}
          data-testid="plans-subtab-orders"
          className={cn(
            'min-h-[44px] rounded-xl px-2.5 text-xs font-bold flex items-center justify-center gap-1.5 transition',
            subTab === 'orders'
              ? 'bg-[#0F3D2E] text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-50',
          )}
        >
          <CreditCard className="w-4 h-4 shrink-0" />
          <span className="truncate">
            Đơn duyệt{pendingOrdersCount > 0 ? ` (${pendingOrdersCount})` : ''}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('templates')}
          data-testid="plans-subtab-templates"
          className={cn(
            'min-h-[44px] rounded-xl px-2.5 text-xs font-bold flex items-center justify-center gap-1.5 transition',
            subTab === 'templates'
              ? 'bg-[#0F3D2E] text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-50',
          )}
        >
          <SlidersHorizontal className="w-4 h-4 shrink-0" />
          <span className="truncate">Gói chuẩn</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('billing_settings')}
          data-testid="plans-subtab-billing"
          className={cn(
            'min-h-[44px] rounded-xl px-2.5 text-xs font-bold flex items-center justify-center gap-1.5 transition',
            subTab === 'billing_settings'
              ? 'bg-[#0F3D2E] text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-50',
          )}
        >
          <Landmark className="w-4 h-4 shrink-0" />
          <span className="truncate">Ngân hàng &amp; Giá</span>
        </button>
      </div>

      {(subTab === 'orders' || subTab === 'billing_settings') && (
        <AdminBillingOrdersSection
          mode={subTab}
          onToast={onToast}
          onOrderCountChange={setPendingOrdersCount}
          onApproved={async () => {
            await Promise.all([fetchData(planFilter, clubSearch), onChanged?.()]);
          }}
        />
      )}

      {/* ================================================================= */}
      {/* MỤC A: CẤU HÌNH GÓI CHUẨN (FREE VS PRO)                          */}
      {/* ================================================================= */}
      {subTab === 'templates' && (
        <div className="rounded-2xl bg-white border border-slate-200/80 p-4 sm:p-5 shadow-xs space-y-4">
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                { code: 'free', label: '🆓 CLB Miễn phí (Free)' },
                { code: 'pro', label: '💎 CLB Trả phí (Pro)' },
              ] as const
            ).map((opt) => {
              const cfg = payload.plan_configs.find((c) => c.plan_code === opt.code);
              const active = selectedTemplatePlan === opt.code;
              return (
                <button
                  key={opt.code}
                  type="button"
                  onClick={() => handleSelectTemplatePlan(opt.code)}
                  data-testid={`template-plan-btn-${opt.code}`}
                  className={cn(
                    'min-h-[56px] rounded-2xl border p-3 text-left transition',
                    active
                      ? 'border-[#0F3D2E] bg-[#ECFDF5] shadow-xs'
                      : 'border-slate-200 bg-[#F8FAFC] hover:bg-slate-100/70',
                  )}
                >
                  <p className="text-xs sm:text-sm font-extrabold text-[#0F172A]">
                    {opt.label}
                  </p>
                  <p className="mt-0.5 text-[11px] font-semibold text-slate-500 tabular-nums">
                    {cfg?.clubs_count ?? 0} CLB đang dùng
                  </p>
                </button>
              );
            })}
          </div>

          {/* Monthly Price */}
          <div className="rounded-xl border border-slate-200/80 bg-[#F8FAFC] p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <p className="text-xs font-bold text-slate-800">Giá gói tham khảo (VNĐ/tháng)</p>
              <p className="text-[11px] text-slate-500">Hiển thị trên bảng so sánh gói CLB</p>
            </div>
            <input
              type="text"
              inputMode="numeric"
              value={draftPriceVnd}
              onChange={(e) => setDraftPriceVnd(e.target.value.replace(/[^0-9]/g, ''))}
              className="min-h-[44px] w-full sm:w-44 rounded-xl border border-slate-200 bg-white px-3 text-base font-bold text-[#0F172A] tabular-nums focus:border-[#0F3D2E] focus:outline-none"
            />
          </div>

          {/* 10 Features Toggle List */}
          <div className="space-y-2">
            <p className="text-xs font-extrabold uppercase tracking-wide text-slate-600">
              10 Tính năng mặc định của gói {selectedTemplatePlan.toUpperCase()}
            </p>
            <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200/80 bg-white overflow-hidden">
              {CLUB_FEATURE_CATALOG.map((f) => {
                const enabled = draftFeatures[f.key] === true;
                return (
                  <div
                    key={f.key}
                    className="flex items-center justify-between gap-3 px-3.5 py-3"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-xs sm:text-sm font-bold text-[#0F172A]">
                        {f.label}
                      </p>
                      <p className="text-[11px] text-slate-500 leading-snug">
                        {f.description}
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={enabled}
                      data-testid={`template-feature-toggle-${f.key}`}
                      onClick={() =>
                        setDraftFeatures((prev) => ({
                          ...prev,
                          [f.key]: !enabled,
                        }))
                      }
                      className={cn(
                        'relative inline-flex h-8 w-14 shrink-0 items-center rounded-full border transition-colors p-1',
                        enabled
                          ? 'bg-[#0F3D2E] border-[#0F3D2E]'
                          : 'bg-slate-200 border-slate-300',
                      )}
                    >
                      <span
                        className={cn(
                          'inline-block h-6 w-6 rounded-full bg-white shadow transition-transform',
                          enabled ? 'translate-x-6' : 'translate-x-0',
                        )}
                      />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 8 Tournament Formats Toggle List */}
          <div className="space-y-2">
            <p className="text-xs font-extrabold uppercase tracking-wide text-slate-600 flex items-center gap-1.5">
              <Trophy className="w-3.5 h-3.5 text-[#C9A227]" />
              <span>🏆 Thể lệ giải đấu được phép tạo ({selectedTemplatePlan.toUpperCase()})</span>
            </p>
            <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200/80 bg-white overflow-hidden">
              {TOURNAMENT_FORMAT_CATALOG.map((fmt) => {
                const enabled = draftFormats[fmt.key] === true;
                return (
                  <div
                    key={fmt.key}
                    className="flex items-center justify-between gap-3 px-3.5 py-3"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-xs sm:text-sm font-bold text-[#0F172A]">
                        {fmt.label}
                      </p>
                      <p className="text-[11px] text-slate-500 leading-snug">
                        {fmt.description}
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={enabled}
                      data-testid={`template-format-toggle-${fmt.key}`}
                      onClick={() =>
                        setDraftFormats((prev) => ({
                          ...prev,
                          [fmt.key]: !enabled,
                        }))
                      }
                      className={cn(
                        'relative inline-flex h-8 w-14 shrink-0 items-center rounded-full border transition-colors p-1',
                        enabled
                          ? 'bg-[#0F3D2E] border-[#0F3D2E]'
                          : 'bg-slate-200 border-slate-300',
                      )}
                    >
                      <span
                        className={cn(
                          'inline-block h-6 w-6 rounded-full bg-white shadow transition-transform',
                          enabled ? 'translate-x-6' : 'translate-x-0',
                        )}
                      />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Numeric Limits */}
          <div className="space-y-2">
            <p className="text-xs font-extrabold uppercase tracking-wide text-slate-600">
              Định mức số của gói
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {CLUB_LIMIT_CATALOG.map((lim) => {
                const rawVal = Number(draftLimits[lim.key] ?? 0);
                const unlimited = rawVal === -1;
                return (
                  <div
                    key={lim.key}
                    className="rounded-xl border border-slate-200/80 bg-[#F8FAFC] p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-800">{lim.label}</span>
                      <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#0F3D2E] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={unlimited}
                          onChange={(e) =>
                            setDraftLimits((prev) => ({
                              ...prev,
                              [lim.key]: e.target.checked
                                ? -1
                                : lim.key === 'max_storage_mb'
                                  ? 500
                                  : 10,
                            }))
                          }
                          className="h-4 w-4 accent-[#0F3D2E]"
                        />
                        <span>Không giới hạn</span>
                      </label>
                    </div>
                    <input
                      type="number"
                      disabled={unlimited}
                      min={0}
                      value={unlimited ? '' : String(rawVal)}
                      placeholder={unlimited ? 'Không giới hạn (-1)' : '0'}
                      onChange={(e) =>
                        setDraftLimits((prev) => ({
                          ...prev,
                          [lim.key]: Math.max(0, Number(e.target.value) || 0),
                        }))
                      }
                      className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 text-base font-bold text-[#0F172A] tabular-nums disabled:bg-slate-100 disabled:text-slate-500 focus:border-[#0F3D2E] focus:outline-none"
                    />
                  </div>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            disabled={savingTemplate}
            onClick={() => void handleSaveTemplate()}
            data-testid="save-plan-template-btn"
            className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-[#0F3D2E] px-5 text-sm font-extrabold text-white hover:bg-[#165B43] disabled:opacity-60 transition"
          >
            {savingTemplate ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Save className="h-4 w-4 text-[#C9A227]" />
            )}
            <span>
              Lưu cấu hình gói {selectedConfigMeta?.display_name ?? selectedTemplatePlan.toUpperCase()}
            </span>
          </button>
        </div>
      )}

      {/* ================================================================= */}
      {/* MỤC B: PHÂN QUYỀN & NÂNG CẤP TỪNG CLB                             */}
      {/* ================================================================= */}
      {subTab === 'clubs' && (
        <div className="space-y-3">
          <div className="rounded-2xl bg-white border border-slate-200/80 p-3.5 shadow-xs space-y-3">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={clubSearch}
                onChange={(e) => setClubSearch(e.target.value)}
                placeholder="Tìm tên hoặc slug CLB..."
                className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-[#F8FAFC] pl-10 pr-10 text-base text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-[#0F3D2E]"
              />
              {clubSearch && (
                <button
                  type="button"
                  onClick={() => setClubSearch('')}
                  aria-label="Xóa tìm kiếm"
                  className="absolute right-1 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-600"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {(
                [
                  { id: 'all', label: `Tất cả (${payload.counts.all})` },
                  { id: 'pro', label: `💎 Trả phí Pro (${payload.counts.pro})` },
                  { id: 'free', label: `🆓 Miễn phí (${payload.counts.free})` },
                  {
                    id: 'expiring',
                    label: `⚠️ Hết / Sắp hết hạn (${payload.counts.expiring_or_expired})`,
                  },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setPlanFilter(pill.id)}
                  className={cn(
                    'min-h-[36px] px-3 rounded-full text-xs font-bold whitespace-nowrap transition border',
                    planFilter === pill.id
                      ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50',
                  )}
                >
                  {pill.label}
                </button>
              ))}
            </div>
          </div>

          {loading ? (
            <div className="rounded-2xl bg-white border border-slate-200/80 p-8 text-center text-sm text-slate-500">
              Đang tải phân quyền các câu lạc bộ...
            </div>
          ) : payload.items.length === 0 ? (
            <div className="rounded-2xl bg-white border border-slate-200/80 p-8 text-center text-sm text-slate-500">
              Không tìm thấy câu lạc bộ phù hợp bộ lọc.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {payload.items.map((item) => {
                const isPro =
                  item.effective_plan === 'pro' || item.effective_plan === 'enterprise';
                const remaining = getRemainingDays(item.expires_at);
                return (
                  <div
                    key={item.club_id}
                    data-testid={`entitlement-club-card-${item.club_id}`}
                    className="rounded-2xl bg-white border border-slate-200/80 p-4 shadow-xs flex flex-col justify-between gap-3"
                  >
                    <div className="flex items-start gap-3">
                      <div className="w-12 h-12 rounded-2xl bg-[#0F3D2E]/10 text-[#0F3D2E] flex items-center justify-center font-extrabold text-base overflow-hidden shrink-0 border border-slate-200/80">
                        {item.logo_url ? (
                          <img
                            src={resolveMediaUrl(item.logo_url) ?? undefined}
                            alt={item.club_name}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          item.club_name.charAt(0).toUpperCase()
                        )}
                      </div>

                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-sm sm:text-base font-extrabold text-[#0F172A] truncate">
                            {item.club_name}
                          </h3>
                          <span
                            className={cn(
                              'rounded-full px-2.5 py-0.5 text-[10px] font-extrabold shrink-0 border whitespace-nowrap',
                              item.trial_expired
                                ? 'bg-rose-50 text-[#C81E3A] border-rose-200'
                                : item.is_expired
                                  ? 'bg-rose-50 text-[#C81E3A] border-rose-200'
                                  : item.is_trial && isPro
                                    ? 'bg-violet-50 text-violet-800 border-violet-200'
                                    : isPro
                                      ? 'bg-[#C9A227]/15 text-[#8A6D0B] border-[#C9A227]/40'
                                      : 'bg-slate-100 text-slate-600 border-slate-200',
                            )}
                          >
                            {item.trial_expired
                              ? '⚠️ Hết dùng thử'
                              : item.is_expired
                                ? '⚠️ Pro hết hạn'
                                : item.is_trial && isPro
                                  ? `🎁 Dùng thử (còn ${item.trial_days_remaining ?? Math.max(0, remaining ?? 0)} ngày)`
                                  : isPro
                                    ? item.expires_at && remaining !== null
                                      ? `💎 PRO • Còn ${Math.max(0, remaining)} ngày`
                                      : '💎 PRO'
                                    : '🆓 FREE'}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <Users className="w-3.5 h-3.5 text-[#0F3D2E]" />
                            {item.active_members_count} thành viên
                          </span>
                          {item.overrides_count > 0 && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                              <Sparkles className="w-3 h-3 text-[#C9A227]" />
                              +{item.overrides_count} quyền riêng
                            </span>
                          )}
                        </div>

                        {item.admin_note && (
                          <p className="text-[11px] text-slate-500 italic line-clamp-1">
                            Ghi chú: {item.admin_note}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openClubEditor(item)}
                        data-testid={`edit-club-entitlement-${item.club_id}`}
                        className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#0F3D2E] text-white text-xs sm:text-sm font-bold hover:bg-[#165B43] transition"
                      >
                        <Settings2 className="w-4 h-4 text-[#C9A227]" />
                        <span>Chỉnh gói &amp; Quyền</span>
                      </button>
                      {(item.club_type === 'venue_host' || item.is_trial) && (
                        <button
                          type="button"
                          data-testid={`grant-extra-trial-${item.club_id}`}
                          onClick={() => {
                            setTrialTargetClub(item);
                            setExtraTrialDays('7');
                            setExtraTrialReason('');
                          }}
                          className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1 rounded-xl border border-[#C9A227]/60 bg-[#FFFBEB] px-3 text-xs font-extrabold text-[#8A6D0B] hover:bg-[#FEF3C7] transition"
                        >
                          <span>🎁 + Ngày thử</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* MODAL / SHEET CHỈNH GÓI & BẬT TẮT LẺ TÍNH NĂNG CHO TỪNG CLB       */}
      {/* ================================================================= */}
      {editingClub && (
        <div
          className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/60 sm:p-4"
          onClick={() => {
            if (!savingClub) setEditingClub(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            data-testid="edit-club-entitlement-modal"
            className="flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 bg-gradient-to-r from-[#0F3D2E] to-[#165B43] px-5 py-4 text-white">
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#F4D77B]">
                  Phân quyền CLB • Super Admin
                </p>
                <h3 className="truncate text-base sm:text-lg font-extrabold">
                  {editingClub.club_name}
                </h3>
              </div>
              <button
                type="button"
                disabled={savingClub}
                onClick={() => setEditingClub(null)}
                aria-label="Đóng chỉnh gói"
                className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
              {/* 1. Plan 1-tap selector */}
              <div className="space-y-2">
                <p className="text-xs font-extrabold uppercase tracking-wide text-slate-600">
                  1. Chọn gói dịch vụ
                </p>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEditPlan('free');
                      setEditStatus('active');
                      setEditExpiresDate('');
                    }}
                    data-testid="modal-plan-free"
                    className={cn(
                      'min-h-[44px] rounded-xl border px-2 text-xs font-extrabold transition',
                      editPlan === 'free'
                        ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E]'
                        : 'border-slate-200 bg-white text-slate-600',
                    )}
                  >
                    🆓 Free
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditPlan('pro');
                      setEditStatus('active');
                    }}
                    data-testid="modal-plan-pro"
                    className={cn(
                      'min-h-[44px] rounded-xl border px-2 text-xs font-extrabold transition',
                      editPlan === 'pro' && editStatus !== 'trial'
                        ? 'border-[#C9A227] bg-[#FFFBEB] text-[#8A6D0B]'
                        : 'border-slate-200 bg-white text-slate-600',
                    )}
                  >
                    💎 Pro
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditPlan('pro');
                      setEditStatus('trial');
                      if (!editExpiresDate) setEditExpiresDate(addDaysIsoDate(14));
                    }}
                    data-testid="modal-plan-trial"
                    className={cn(
                      'min-h-[44px] rounded-xl border px-2 text-xs font-extrabold transition',
                      editPlan === 'pro' && editStatus === 'trial'
                        ? 'border-amber-500 bg-amber-50 text-amber-900'
                        : 'border-slate-200 bg-white text-slate-600',
                    )}
                  >
                    🧪 Dùng thử
                  </button>
                </div>
              </div>

              {/* 2. Expiry Selector (for Pro / Trial) */}
              {editPlan !== 'free' && (
                <div className="space-y-2 rounded-2xl border border-slate-200/80 bg-[#F8FAFC] p-3">
                  <p className="text-xs font-bold text-slate-700">
                    2. Thời hạn sử dụng ({editExpiresDate ? formatClubExpiryDateVN(editExpiresDate) : 'Vĩnh viễn'})
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { label: '+1 tháng', days: 30 },
                      { label: '+3 tháng', days: 90 },
                      { label: '+1 năm', days: 365 },
                    ].map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => setEditExpiresDate(addDaysIsoDate(preset.days))}
                        className="min-h-[36px] rounded-full border border-slate-200 bg-white px-3 text-xs font-bold text-[#0F3D2E] hover:bg-emerald-50"
                      >
                        {preset.label}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setEditExpiresDate('')}
                      className={cn(
                        'min-h-[36px] rounded-full border px-3 text-xs font-bold',
                        !editExpiresDate
                          ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                          : 'border-slate-200 bg-white text-slate-600',
                      )}
                    >
                      Vĩnh viễn
                    </button>
                  </div>
                  <input
                    type="date"
                    value={editExpiresDate}
                    onChange={(e) => setEditExpiresDate(e.target.value)}
                    className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 text-base text-[#0F172A] focus:border-[#0F3D2E] focus:outline-none"
                  />
                </div>
              )}

              {/* 3. Per-Feature 3-State Overrides */}
              <div className="space-y-2">
                <p className="text-xs font-extrabold uppercase tracking-wide text-slate-600">
                  3. Bật / tắt lẻ từng tính năng (ghi đè gói)
                </p>
                <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200/80 overflow-hidden">
                  {CLUB_FEATURE_CATALOG.map((f) => {
                    const state = editOverrides[f.key] ?? 'inherit';
                    const planCfg = payload.plan_configs.find((c) => c.plan_code === editPlan);
                    const baseVal = Boolean(planCfg?.features?.[f.key]);
                    return (
                      <div key={f.key} className="p-3 space-y-2 bg-white">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-[#0F172A]">{f.label}</p>
                            <p className="text-[11px] text-slate-500">
                              Mặc định gói {editPlan.toUpperCase()}:{' '}
                              <span className={baseVal ? 'text-[#0F3D2E] font-bold' : 'text-slate-500 font-semibold'}>
                                {baseVal ? 'Bật' : 'Tắt'}
                              </span>
                            </p>
                          </div>
                        </div>
                        <div className="grid grid-cols-3 gap-1.5">
                          {(
                            [
                              { id: 'inherit', label: 'Theo gói' },
                              { id: 'force_on', label: 'Bật riêng (✓)' },
                              { id: 'force_off', label: 'Tắt riêng (✕)' },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              data-testid={`override-${f.key}-${opt.id}`}
                              onClick={() =>
                                setEditOverrides((prev) => ({
                                  ...prev,
                                  [f.key]: opt.id,
                                }))
                              }
                              className={cn(
                                'min-h-[36px] rounded-xl border text-[11px] font-bold transition',
                                state === opt.id
                                  ? opt.id === 'force_on'
                                    ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                                    : opt.id === 'force_off'
                                      ? 'border-[#C81E3A] bg-[#C81E3A] text-white'
                                      : 'border-slate-700 bg-slate-800 text-white'
                                  : 'border-slate-200 bg-[#F8FAFC] text-slate-600 hover:bg-slate-100',
                              )}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 3B. Per-Tournament-Format 3-State Overrides */}
              <div className="space-y-2">
                <button
                  type="button"
                  data-testid="toggle-format-overrides-section"
                  onClick={() => setShowFormatOverrides((v) => !v)}
                  className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-[#F8FAFC] px-3.5 py-2 text-left"
                >
                  <div className="flex items-center gap-2">
                    <Trophy className="h-4 w-4 text-[#C9A227] shrink-0" />
                    <span className="text-xs font-extrabold uppercase tracking-wide text-slate-700">
                      🏆 Ghi đè Thể lệ giải đấu cho riêng CLB này
                    </span>
                  </div>
                  <ChevronDown
                    className={cn(
                      'h-4 w-4 text-slate-500 transition-transform shrink-0',
                      showFormatOverrides ? 'rotate-180' : '',
                    )}
                  />
                </button>

                {showFormatOverrides && (
                  <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200/80 overflow-hidden">
                    {TOURNAMENT_FORMAT_CATALOG.map((fmt) => {
                      const state = editFormatOverrides[fmt.key] ?? 'inherit';
                      const planCfg = payload.plan_configs.find((c) => c.plan_code === editPlan);
                      const baseVal = Boolean(planCfg?.allowed_tournament_formats?.[fmt.key]);
                      return (
                        <div key={fmt.key} className="p-3 space-y-2 bg-white">
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-[#0F172A]">{fmt.label}</p>
                            <p className="text-[11px] text-slate-500">
                              Mặc định gói {editPlan.toUpperCase()}:{' '}
                              <span className={baseVal ? 'text-[#0F3D2E] font-bold' : 'text-slate-500 font-semibold'}>
                                {baseVal ? 'Được tạo' : 'Khóa (Pro)'}
                              </span>
                            </p>
                          </div>
                          <div className="grid grid-cols-3 gap-1.5">
                            {(
                              [
                                { id: 'inherit', label: 'Theo gói' },
                                { id: 'force_on', label: 'Mở riêng ✓' },
                                { id: 'force_off', label: 'Khóa riêng ✕' },
                              ] as const
                            ).map((opt) => (
                              <button
                                key={opt.id}
                                type="button"
                                data-testid={`format-override-${fmt.key}-${opt.id}`}
                                onClick={() =>
                                  setEditFormatOverrides((prev) => ({
                                    ...prev,
                                    [fmt.key]: opt.id,
                                  }))
                                }
                                className={cn(
                                  'min-h-[36px] rounded-xl border text-[11px] font-bold transition',
                                  state === opt.id
                                    ? opt.id === 'force_on'
                                      ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                                      : opt.id === 'force_off'
                                        ? 'border-[#C81E3A] bg-[#C81E3A] text-white'
                                        : 'border-slate-700 bg-slate-800 text-white'
                                    : 'border-slate-200 bg-[#F8FAFC] text-slate-600 hover:bg-slate-100',
                                )}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* 4. Admin Note */}
              <div className="space-y-1.5">
                <p className="text-xs font-bold text-slate-700">Ghi chú quản trị</p>
                <input
                  type="text"
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  placeholder="Ví dụ: Đã CK gói Pro 1 năm ngày 12/12..."
                  className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-[#F8FAFC] px-3 text-base text-[#0F172A] placeholder:text-slate-400 focus:border-[#0F3D2E] focus:bg-white focus:outline-none"
                />
              </div>

              {editingClub.is_expired && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
                  <span>Gói Pro trước đó của CLB đã hết hạn. Gia hạn thời hạn mới hoặc chuyển về Free.</span>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="flex items-center gap-2.5 border-t border-slate-100 bg-white px-5 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))]">
              <button
                type="button"
                disabled={savingClub}
                onClick={() => setEditingClub(null)}
                className="min-h-[44px] flex-1 rounded-xl border border-slate-200 text-sm font-bold text-slate-700 hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={savingClub}
                onClick={() => void handleSaveClubEntitlement()}
                data-testid="save-club-entitlement-btn"
                className="inline-flex min-h-[44px] flex-[1.5] items-center justify-center gap-1.5 rounded-xl bg-[#0F3D2E] px-4 text-sm font-bold text-white hover:bg-[#165B43] disabled:opacity-60"
              >
                {savingClub ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Check className="h-4 w-4 text-[#C9A227]" />
                )}
                <span>Lưu phân quyền CLB</span>
              </button>
            </div>
          </div>
        </div>
      )}
      {trialTargetClub && (
        <div
          className="fixed inset-0 z-[85] flex items-end sm:items-center justify-center bg-black/60 sm:p-4"
          onClick={() => {
            if (!grantingTrial) setTrialTargetClub(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-3.5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase text-[#8A6D0B]">
                  🎁 Cấp ngoại lệ dùng thử Pro
                </p>
                <h3 className="text-base font-extrabold text-[#0F3D2E] truncate">
                  {trialTargetClub.club_name}
                </h3>
              </div>
              <button
                type="button"
                disabled={grantingTrial}
                onClick={() => setTrialTargetClub(null)}
                aria-label="Đóng"
                className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full bg-slate-100 text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700" htmlFor="extra-trial-days">
                Số ngày tặng thêm (1–60)
              </label>
              <input
                id="extra-trial-days"
                type="number"
                inputMode="numeric"
                min={1}
                max={60}
                value={extraTrialDays}
                onChange={(e) => setExtraTrialDays(e.target.value)}
                className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-3 text-base font-bold tabular-nums"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700" htmlFor="extra-trial-reason">
                Lý do cấp thêm *
              </label>
              <input
                id="extra-trial-reason"
                type="text"
                maxLength={300}
                value={extraTrialReason}
                onChange={(e) => setExtraTrialReason(e.target.value)}
                placeholder="VD: Hỗ trợ chủ sân chạy thử giải mở rộng"
                className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-3 text-base"
              />
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                disabled={grantingTrial}
                onClick={() => setTrialTargetClub(null)}
                className="min-h-[46px] rounded-xl border border-slate-200 text-xs font-bold text-slate-700"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={grantingTrial}
                onClick={() => void handleGrantExtraTrial()}
                className="min-h-[46px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
              >
                {grantingTrial && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>Xác nhận tặng</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
