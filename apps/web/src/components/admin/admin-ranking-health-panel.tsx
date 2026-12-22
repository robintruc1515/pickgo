'use client';

import { useCallback, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ImageOff,
  Loader2,
  Scissors,
  Search,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { cn } from '@/lib/utils';

interface HealthSampleRow {
  pro_player_id: string | null;
  snapshot_id: string | null;
  source_key: string;
  category_key: string;
  player_name: string;
  player_name_normalized?: string | null;
  rank?: number | null;
  avatar_url?: string | null;
  detail: string;
}

interface HealthReport {
  scanned_at: string;
  summary: {
    cross_gender_entries: number;
    suspicious_gender_signals: number;
    false_merged_profiles: number;
    bad_or_shared_avatars: number;
    geo_country_mismatch: number;
    ranking_integrity_errors: number;
    duplicate_published_snapshots: number;
    unmerged_vn_international: number;
    total_hard_errors: number;
  };
  samples: {
    cross_gender_entries: HealthSampleRow[];
    suspicious_gender_signals: HealthSampleRow[];
    false_merged_profiles: HealthSampleRow[];
    bad_or_shared_avatars: HealthSampleRow[];
    geo_country_mismatch: HealthSampleRow[];
    ranking_integrity_errors: HealthSampleRow[];
    unmerged_vn_international: HealthSampleRow[];
  };
}

type GroupKey =
  | 'cross_gender_entries'
  | 'false_merged_profiles'
  | 'bad_or_shared_avatars'
  | 'geo_country_mismatch'
  | 'ranking_integrity_errors'
  | 'unmerged_vn_international';

const GROUP_META: Array<{
  key: GroupKey;
  title: string;
  subtitle: string;
  severity: 'hard' | 'review';
}> = [
  {
    key: 'cross_gender_entries',
    title: '1. Lẫn giới tính Nam ↔ Nữ',
    subtitle: 'VĐV sai giới tính hoặc xuất hiện đồng thời ở bảng Nam & Nữ',
    severity: 'hard',
  },
  {
    key: 'false_merged_profiles',
    title: '2. Gộp nhầm hồ sơ',
    subtitle: 'Cùng 1 pro_player_id xuất hiện ≥ 2 lần trong 1 snapshot published',
    severity: 'hard',
  },
  {
    key: 'bad_or_shared_avatars',
    title: '3. Ảnh rác / Dùng chung',
    subtitle: 'URL minh họa, clipart, SVG/GIF hoặc ảnh trùng ≥ 2 VĐV',
    severity: 'hard',
  },
  {
    key: 'geo_country_mismatch',
    title: '4. Sai địa lý / Quốc tịch',
    subtitle: 'VĐV nước ngoài (country_code ≠ VN) bị gắn tỉnh/miền Việt Nam',
    severity: 'hard',
  },
  {
    key: 'ranking_integrity_errors',
    title: '5. Lỗi cấu trúc BXH',
    subtitle: 'Nhảy cóc thứ hạng, trùng snapshot published, hoặc điểm số bất thường',
    severity: 'hard',
  },
  {
    key: 'unmerged_vn_international',
    title: '6. VĐV VN quốc tế chưa nối',
    subtitle: 'Có trên PPA/DUPR thế giới nhưng chưa nối hồ sơ nội địa (duyệt tay)',
    severity: 'review',
  },
];

function formatScannedTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function AdminRankingHealthPanel() {
  const [report, setReport] = useState<HealthReport | null>(null);
  const [scanning, setScanning] = useState(false);
  const [autofixing, setAutofixing] = useState(false);
  const [rowBusyKey, setRowBusyKey] = useState<string | null>(null);
  const [expandedGroup, setExpandedGroup] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const runScan = useCallback(async () => {
    setScanning(true);
    setNotice(null);
    try {
      const res = await fetch('/api/admin/rankings/health', { cache: 'no-store' });
      const data = (await res.json()) as { ok?: boolean; report?: HealthReport; error?: string };
      if (!res.ok || !data.ok || !data.report) {
        setNotice({ ok: false, text: data.error || 'Không thể quét dữ liệu BXH.' });
        return;
      }
      setReport(data.report);
      const firstIssue = GROUP_META.find((g) => (data.report?.summary[g.key] ?? 0) > 0);
      setExpandedGroup(firstIssue?.key ?? null);
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Lỗi kết nối máy chủ.' });
    } finally {
      setScanning(false);
    }
  }, []);

  const runAutofix = useCallback(async () => {
    setAutofixing(true);
    setNotice(null);
    try {
      const res = await fetch('/api/admin/rankings/health', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'autofix' }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        result?: {
          fixed?: Record<string, number>;
          after_scan?: HealthReport;
        };
      };
      if (!res.ok || !data.ok) {
        setNotice({ ok: false, text: data.error || 'Không thể tự động sửa lỗi.' });
        return;
      }
      if (data.result?.after_scan) {
        setReport(data.result.after_scan);
      }
      const f = data.result?.fixed ?? {};
      const totalFixed = Object.values(f).reduce((acc, n) => acc + Number(n || 0), 0);
      setNotice({
        ok: true,
        text: `Đã tự động sửa ${totalFixed} lỗi an toàn và đồng bộ lại thứ hạng 1..N.`,
      });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Lỗi kết nối máy chủ.' });
    } finally {
      setAutofixing(false);
    }
  }, []);

  const handleSplitProfile = useCallback(
    async (row: HealthSampleRow, busyKey: string) => {
      if (!row.pro_player_id) return;
      setRowBusyKey(busyKey);
      setNotice(null);
      try {
        const res = await fetch('/api/admin/rankings/health', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'split_profile',
            pro_player_id: row.pro_player_id,
            player_name_normalized: null,
          }),
        });
        const data = (await res.json()) as { ok?: boolean; error?: string };
        if (!res.ok || !data.ok) {
          setNotice({ ok: false, text: data.error || 'Không tách được hồ sơ.' });
          return;
        }
        setNotice({ ok: true, text: `Đã tách hồ sơ "${row.player_name}".` });
        await runScan();
      } finally {
        setRowBusyKey(null);
      }
    },
    [runScan],
  );

  const handleClearAvatar = useCallback(
    async (row: HealthSampleRow, busyKey: string) => {
      if (!row.pro_player_id) return;
      setRowBusyKey(busyKey);
      setNotice(null);
      try {
        const res = await fetch('/api/admin/rankings/health', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'clear_avatar',
            pro_player_id: row.pro_player_id,
          }),
        });
        const data = (await res.json()) as { ok?: boolean; error?: string };
        if (!res.ok || !data.ok) {
          setNotice({ ok: false, text: data.error || 'Không gỡ được ảnh.' });
          return;
        }
        setNotice({ ok: true, text: `Đã gỡ ảnh của "${row.player_name}".` });
        await runScan();
      } finally {
        setRowBusyKey(null);
      }
    },
    [runScan],
  );

  const hardErrors = report?.summary.total_hard_errors ?? 0;

  return (
    <div data-testid="admin-ranking-health-panel" className="space-y-4">
      <div className="rounded-3xl bg-gradient-to-br from-[#0F3D2E] via-[#134E3A] to-[#165B43] p-4 sm:p-5 text-white shadow-md space-y-3">
        <div className="space-y-1 min-w-0">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-[#C9A227]/40 bg-white/10 px-2.5 py-0.5 text-[11px] font-extrabold text-[#FDE68A]">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
            <span>Chỉ Super Admin</span>
          </div>
          <h3 className="text-base sm:text-lg font-extrabold leading-snug break-words">
            🩺 Quét sức khỏe dữ liệu BXH
          </h3>
          <p className="text-xs text-emerald-100/90 leading-relaxed">
            Kiểm tra toàn bộ snapshot <code className="font-mono">published</code> và hồ sơ VĐV
            theo 6 nhóm lỗi: giới tính, gộp nhầm, ảnh rác/trùng, địa lý, cấu trúc hạng và liên kết
            VĐV quốc tế.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={runScan}
            disabled={scanning || autofixing}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-2xl bg-[#C9A227] px-4 text-xs sm:text-sm font-extrabold text-[#0F3D2E] shadow-xs hover:brightness-105 disabled:opacity-60 transition"
          >
            {scanning ? (
              <Loader2 className="h-4 w-4 animate-spin shrink-0" />
            ) : (
              <Search className="h-4 w-4 shrink-0" />
            )}
            <span>{scanning ? 'Đang quét...' : '🔍 Quét lỗi toàn bộ BXH'}</span>
          </button>

          {report && hardErrors > 0 && (
            <button
              type="button"
              onClick={runAutofix}
              disabled={autofixing || scanning}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-2xl bg-white px-4 text-xs sm:text-sm font-extrabold text-[#C81E3A] shadow-xs hover:bg-rose-50 disabled:opacity-60 transition"
            >
              {autofixing ? (
                <Loader2 className="h-4 w-4 animate-spin shrink-0" />
              ) : (
                <Sparkles className="h-4 w-4 shrink-0" />
              )}
              <span>🧹 Tự động sửa các lỗi an toàn ({hardErrors})</span>
            </button>
          )}
        </div>

        {report && (
          <div className="text-[11px] font-semibold text-emerald-100/80">
            Lần quét gần nhất: {formatScannedTime(report.scanned_at)} • Tổng lỗi cứng:{' '}
            <span className="font-extrabold text-white">{hardErrors}</span>
          </div>
        )}
      </div>

      {notice && (
        <div
          className={cn(
            'rounded-2xl border px-3.5 py-2.5 text-xs font-bold break-words',
            notice.ok
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-[#C81E3A]',
          )}
        >
          {notice.text}
        </div>
      )}

      {!report && !scanning && (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center text-xs text-slate-500">
          Bấm <strong>“🔍 Quét lỗi toàn bộ BXH”</strong> để kiểm tra tức thì 6 nhóm lỗi dữ liệu.
        </div>
      )}

      {report && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {GROUP_META.map((group) => {
            const count = report.summary[group.key] ?? 0;
            const rows = report.samples[group.key] ?? [];
            const isOpen = expandedGroup === group.key;
            const isClean = count === 0;
            const isHardError = !isClean && group.severity === 'hard';

            return (
              <div
                key={group.key}
                className={cn(
                  'rounded-2xl border bg-white shadow-xs min-w-0 overflow-hidden',
                  isClean
                    ? 'border-emerald-200/80'
                    : isHardError
                      ? 'border-rose-200'
                      : 'border-amber-200',
                )}
              >
                <button
                  type="button"
                  onClick={() => setExpandedGroup(isOpen ? null : group.key)}
                  className="w-full min-h-[68px] p-3.5 flex items-center justify-between gap-2 text-left hover:bg-slate-50/70 transition"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="text-xs sm:text-sm font-extrabold text-slate-900 break-words">
                      {group.title}
                    </div>
                    <div className="text-[11px] text-slate-500 leading-snug break-words">
                      {group.subtitle}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span
                      className={cn(
                        'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-extrabold whitespace-nowrap',
                        isClean
                          ? 'bg-emerald-50 text-emerald-700'
                          : isHardError
                            ? 'bg-rose-50 text-[#C81E3A]'
                            : 'bg-amber-50 text-amber-800',
                      )}
                    >
                      {isClean ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      )}
                      <span>{isClean ? '0 lỗi ✅' : `${count} ${group.severity === 'review' ? 'cần duyệt' : 'lỗi ⚠️'}`}</span>
                    </span>
                    {rows.length > 0 &&
                      (isOpen ? (
                        <ChevronUp className="h-4 w-4 text-slate-400" />
                      ) : (
                        <ChevronDown className="h-4 w-4 text-slate-400" />
                      ))}
                  </div>
                </button>

                {isOpen && rows.length > 0 && (
                  <div className="border-t border-slate-100 divide-y divide-slate-100 max-h-80 overflow-y-auto">
                    {rows.map((row, idx) => {
                      const busyKey = `${group.key}:${row.pro_player_id ?? ''}:${row.snapshot_id ?? ''}:${idx}`;
                      const busy = rowBusyKey === busyKey;
                      return (
                        <div
                          key={busyKey}
                          className="p-3 flex flex-wrap items-start justify-between gap-2 text-xs min-w-0"
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="font-bold text-slate-900 break-words">
                              {row.player_name}
                              {row.rank ? (
                                <span className="ml-1.5 text-[10px] font-extrabold text-slate-500">
                                  #{row.rank}
                                </span>
                              ) : null}
                            </div>
                            <div className="text-[11px] font-semibold text-[#165B43] break-words">
                              {row.source_key} • {row.category_key}
                            </div>
                            <div className="text-[11px] text-slate-600 break-words">
                              {row.detail}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {group.key === 'false_merged_profiles' && row.pro_player_id && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleSplitProfile(row, busyKey)}
                                className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-[#0F3D2E]/20 bg-emerald-50 px-2.5 text-[11px] font-extrabold text-[#0F3D2E] hover:bg-emerald-100 disabled:opacity-50"
                              >
                                {busy ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Scissors className="h-3.5 w-3.5" />
                                )}
                                <span>Tách hồ sơ</span>
                              </button>
                            )}
                            {group.key === 'bad_or_shared_avatars' && row.pro_player_id && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleClearAvatar(row, busyKey)}
                                className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-2.5 text-[11px] font-extrabold text-[#C81E3A] hover:bg-rose-100 disabled:opacity-50"
                              >
                                {busy ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <ImageOff className="h-3.5 w-3.5" />
                                )}
                                <span>Gỡ ảnh</span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {report && report.summary.suspicious_gender_signals > 0 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-3.5 space-y-2">
          <div className="text-xs font-extrabold text-amber-900">
            ⚠️ Cảnh báo tín hiệu tên cần duyệt tay ({report.summary.suspicious_gender_signals})
          </div>
          <div className="space-y-1.5 max-h-56 overflow-y-auto">
            {report.samples.suspicious_gender_signals.map((row, idx) => (
              <div
                key={`sig-${idx}`}
                className="rounded-xl bg-white/90 border border-amber-200/70 px-3 py-2 text-[11px] text-slate-700 break-words"
              >
                <span className="font-extrabold text-slate-900">{row.player_name}</span>{' '}
                <span className="text-slate-500">
                  ({row.source_key} • {row.category_key} #{row.rank})
                </span>{' '}
                — {row.detail}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
