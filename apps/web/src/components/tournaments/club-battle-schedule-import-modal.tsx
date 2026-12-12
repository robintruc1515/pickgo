'use client';

import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  CheckCircle2,
  Copy,
  FileSpreadsheet,
  Image as ImageIcon,
  Loader2,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  formatImportedClubBattleZaloText,
  recalculateClubBattleImportConflicts,
  type ClubBattleImportCourtInput,
  type ClubBattleImportRosterPlayer,
  type ClubBattleImportSummary,
  type ClubBattlePart1Category,
  type NormalizedImportedClubBattleMatch,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { downloadClubBattleExcelTemplate } from '@/lib/tournaments/club-battle-excel-template';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

export interface ClubBattleScheduleImportModalProps {
  open: boolean;
  onClose: () => void;
  tournamentId: string;
  tournamentName?: string;
  tournamentDate?: string | null;
  eventId: string;
  teamAName: string;
  teamBName: string;
  rosterA: ClubBattleImportRosterPlayer[];
  rosterB: ClubBattleImportRosterPlayer[];
  courts: ClubBattleImportCourtInput[];
  defaultKeepPart2?: boolean;
  part2TargetScore?: number;
  part2BonusPoints?: number;
  onSynced?: () => Promise<void> | void;
  onOpenScheduleTab?: () => void;
}

const CATEGORY_OPTIONS: Array<{ code: ClubBattlePart1Category; label: string }> = [
  { code: 'MD', label: 'Đôi nam' },
  { code: 'WD', label: 'Đôi nữ' },
  { code: 'XD', label: 'Đôi nam nữ' },
  { code: 'MS', label: 'Đơn nam' },
  { code: 'WS', label: 'Đơn nữ' },
];

export function ClubBattleScheduleImportModal({
  open,
  onClose,
  tournamentId,
  tournamentName = 'Giao lưu 2 CLB',
  tournamentDate,
  eventId,
  teamAName,
  teamBName,
  rosterA,
  rosterB,
  courts,
  defaultKeepPart2 = true,
  part2TargetScore = 75,
  part2BonusPoints = 5,
  onSynced,
  onOpenScheduleTab,
}: ClubBattleScheduleImportModalProps) {
  const supabase = useMemo(() => createClient(), []);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dateInput, setDateInput] = useState<string>(
    () => tournamentDate || new Date().toISOString().slice(0, 10),
  );
  const [syncMode, setSyncMode] = useState<'replace_unplayed' | 'append_only'>('replace_unplayed');
  const [keepPart2, setKeepPart2] = useState<boolean>(defaultKeepPart2);

  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState('');
  const [usedAi, setUsedAi] = useState(false);
  const [parserModel, setParserModel] = useState('');

  const [matches, setMatches] = useState<NormalizedImportedClubBattleMatch[]>([]);
  const [missingCourtNames, setMissingCourtNames] = useState<string[]>([]);
  const [summary, setSummary] = useState<ClubBattleImportSummary>({
    total: 0,
    readyCount: 0,
    warningCount: 0,
    errorCount: 0,
    swappedCount: 0,
    courtConflictCount: 0,
    playerConflictCount: 0,
    backToBackCount: 0,
  });

  const [createMissingCourts, setCreateMissingCourts] = useState(true);
  const [filterIssuesOnly, setFilterIssuesOnly] = useState(false);

  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState('');
  const [syncResult, setSyncResult] = useState<{
    inserted_count: number;
    cancelled_count: number;
    preserved_count: number;
    created_courts_count: number;
    max_total_points: number;
    part1_total: number;
  } | null>(null);
  const [copiedZalo, setCopiedZalo] = useState(false);

  if (!open) return null;

  const activeCourtsList: ClubBattleImportCourtInput[] = createMissingCourts
    ? [
        ...courts,
        ...missingCourtNames.map((name, i) => ({
          id: `new:${name}`,
          name,
          display_order: courts.length + i,
        })),
      ]
    : courts;

  const applyRecalculation = (nextList: NormalizedImportedClubBattleMatch[]) => {
    const recalculated = recalculateClubBattleImportConflicts(
      nextList,
      activeCourtsList,
      dateInput,
      15,
    );
    setMatches(recalculated.matches);
    setMissingCourtNames(
      recalculated.matches
        .filter((m) => m.isNewCourtNeeded || (m.courtId ?? '').startsWith('new:'))
        .map((m) => m.courtName)
        .filter((v, i, arr) => Boolean(v) && arr.indexOf(v) === i),
    );
    setSummary(recalculated.summary);
  };

  const handleAnalyze = async () => {
    if (!selectedFile) {
      setParseError('Vui lòng chọn ảnh chụp lịch hoặc file Excel / CSV.');
      return;
    }
    setParseError('');
    setParsing(true);
    try {
      const fd = new FormData();
      fd.append('file', selectedFile);
      fd.append('eventId', eventId);
      if (dateInput) fd.append('tournamentDate', dateInput);

      const res = await fetch(`/api/tournaments/${tournamentId}/schedule-import/parse`, {
        method: 'POST',
        body: fd,
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        usedAi?: boolean;
        parserModel?: string;
        matches?: NormalizedImportedClubBattleMatch[];
        missingCourtNames?: string[];
        summary?: ClubBattleImportSummary;
      };

      if (!res.ok || !json.ok || !Array.isArray(json.matches)) {
        setParseError(json.error ?? 'Không thể phân tích file lịch vừa chọn.');
        return;
      }

      setUsedAi(Boolean(json.usedAi));
      setParserModel(json.parserModel ?? '');
      setMatches(json.matches);
      setMissingCourtNames(json.missingCourtNames ?? []);
      if (json.summary) setSummary(json.summary);
      setFilterIssuesOnly(false);
      setSyncError('');
      setStep(2);
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Lỗi kết nối khi phân tích lịch.');
    } finally {
      setParsing(false);
    }
  };

  const handleUpdateMatchField = (
    clientId: string,
    patch: Partial<NormalizedImportedClubBattleMatch>,
  ) => {
    const next = matches.map((m) => (m.clientId === clientId ? { ...m, ...patch } : m));
    applyRecalculation(next);
  };

  const handleUpdatePlayerSlot = (
    clientId: string,
    side: 'A' | 'B',
    slotIdx: number,
    playerId: string,
  ) => {
    const roster = side === 'A' ? rosterA : rosterB;
    const found = roster.find((p) => p.id === playerId) ?? null;

    const next = matches.map((m) => {
      if (m.clientId !== clientId) return m;
      const list = side === 'A' ? [...m.teamAPlayers] : [...m.teamBPlayers];
      const existing = list[slotIdx];
      list[slotIdx] = found
        ? {
            rawName: existing?.rawName || found.name,
            playerId: found.id,
            playerName: found.name,
            side,
            confidence: 'exact',
            candidates: [],
          }
        : {
            rawName: existing?.rawName || '',
            playerId: null,
            playerName: existing?.rawName || 'Chưa chọn',
            side: null,
            confidence: 'unmatched',
            candidates: [],
          };
      return side === 'A' ? { ...m, teamAPlayers: list } : { ...m, teamBPlayers: list };
    });

    applyRecalculation(next);
  };

  const handleRemoveMatch = (clientId: string) => {
    const next = matches
      .filter((m) => m.clientId !== clientId)
      .map((m, idx) => ({ ...m, matchOrder: idx + 1 }));
    applyRecalculation(next);
  };

  const handleConfirmSync = async () => {
    if (matches.length === 0 || summary.errorCount > 0) return;
    setSyncing(true);
    setSyncError('');

    try {
      const payloadMatches = matches.map((m, idx) => {
        const cleanCourtId =
          m.courtId && !m.courtId.startsWith('new:') ? m.courtId : null;
        return {
          match_order: idx + 1,
          category: m.category,
          team_a_player_ids: m.teamAPlayers
            .map((p) => p.playerId)
            .filter((id): id is string => Boolean(id)),
          team_b_player_ids: m.teamBPlayers
            .map((p) => p.playerId)
            .filter((id): id is string => Boolean(id)),
          court_id: cleanCourtId,
          court_name: m.courtName,
          scheduled_at: m.scheduledAt,
          label: m.time ? `${m.time} • ${m.categoryLabel}` : m.categoryLabel,
        };
      });

      const courtsToCreate = createMissingCourts ? missingCourtNames : [];

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc('sync_club_battle_imported_schedule', {
        p_tournament_id: tournamentId,
        p_mode: syncMode,
        p_matches: payloadMatches,
        p_keep_part2_team_battle: keepPart2,
        p_create_missing_courts: courtsToCreate,
        p_source_note: usedAi
          ? `AI Import (${parserModel || 'Gemini'})`
          : 'Excel/CSV Import',
        p_event_id: eventId,
      });

      if (error) {
        setSyncError(error.message ?? 'Không thể đồng bộ lịch vào cơ sở dữ liệu.');
        return;
      }

      const res = data as {
        inserted_count?: number;
        cancelled_count?: number;
        preserved_count?: number;
        created_courts_count?: number;
        summary?: { part1_total?: number; max_total_points?: number };
      };

      setSyncResult({
        inserted_count: res.inserted_count ?? payloadMatches.length,
        cancelled_count: res.cancelled_count ?? 0,
        preserved_count: res.preserved_count ?? 0,
        created_courts_count: res.created_courts_count ?? 0,
        part1_total: res.summary?.part1_total ?? payloadMatches.length,
        max_total_points:
          res.summary?.max_total_points ??
          payloadMatches.length + (keepPart2 ? part2BonusPoints : 0),
      });
      setStep(3);
      await onSynced?.();
    } finally {
      setSyncing(false);
    }
  };

  const handleCopyZalo = async () => {
    const text = formatImportedClubBattleZaloText({
      tournamentName,
      tournamentDate: dateInput,
      teamAName,
      teamBName,
      matches,
      includePart2TeamBattle: keepPart2,
      part2TargetScore,
      part2BonusPoints,
    });
    await navigator.clipboard.writeText(text);
    setCopiedZalo(true);
    setTimeout(() => setCopiedZalo(false), 2000);
  };

  const visibleMatches = filterIssuesOnly
    ? matches.filter((m) => m.hasError || m.hasWarning || m.wasSideSwapped)
    : matches;

  return (
    <div
      className="fixed inset-0 z-[85] flex items-end sm:items-center justify-center bg-black/65 sm:p-4"
      onClick={() => {
        if (!parsing && !syncing) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        data-testid="club-battle-schedule-import-modal"
        className="flex max-h-[94dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 bg-gradient-to-r from-[#0F3D2E] to-[#165B43] px-5 py-4 text-white">
          <div className="min-w-0">
            <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#FDE68A] flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-[#C9A227]" />
              <span>AI Nhập nhanh Lịch thi đấu • Bước {step}/3</span>
            </p>
            <h3 className="truncate text-base sm:text-lg font-extrabold mt-0.5">
              {teamAName} vs {teamBName}
            </h3>
          </div>
          <button
            type="button"
            disabled={parsing || syncing}
            onClick={onClose}
            aria-label="Đóng nhập lịch"
            className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-4">
          {/* =============================================================== */}
          {/* BƯỚC 1: CHỌN NGUỒN & TÙY CHỌN                                   */}
          {/* =============================================================== */}
          {step === 1 && (
            <div className="space-y-4">
              <div className="rounded-2xl border-2 border-dashed border-[#0F3D2E]/30 bg-[#ECFDF5]/40 p-4 text-center space-y-3">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*,.xlsx,.xls,.csv"
                  data-testid="schedule-import-file-input"
                  onChange={(e) => {
                    const f = e.target.files?.[0] ?? null;
                    setSelectedFile(f);
                    setParseError('');
                  }}
                  className="hidden"
                />

                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#0F3D2E] text-[#FDE68A]">
                  {selectedFile?.type.startsWith('image/') ? (
                    <ImageIcon className="w-6 h-6" />
                  ) : selectedFile ? (
                    <FileSpreadsheet className="w-6 h-6" />
                  ) : (
                    <Upload className="w-6 h-6" />
                  )}
                </div>

                {selectedFile ? (
                  <div className="space-y-1">
                    <p
                      data-testid="schedule-import-selected-filename"
                      className="text-sm font-extrabold text-[#0F3D2E] break-all"
                    >
                      {selectedFile.name}
                    </p>
                    <p className="text-xs text-slate-500 tabular-nums">
                      {(selectedFile.size / 1024).toFixed(1)} KB • Sẵn sàng phân tích
                    </p>
                  </div>
                ) : (
                  <div className="space-y-1">
                    <p className="text-sm font-extrabold text-[#0F172A]">
                      Tải ảnh chụp bảng lịch hoặc file Excel / CSV
                    </p>
                    <p className="text-xs text-slate-500">
                      Hỗ trợ bảng ma trận Giờ × Sân (Sân 1, 2, 3...) hoặc danh sách từng trận
                    </p>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <Button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    data-testid="choose-import-file-btn"
                    className="min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs sm:text-sm font-extrabold px-4"
                  >
                    <Upload className="w-4 h-4 mr-1.5" />
                    {selectedFile ? 'Đổi ảnh / file khác' : 'Chọn Ảnh / Excel'}
                  </Button>

                  <Button
                    type="button"
                    variant="outline"
                    data-testid="download-excel-template-btn"
                    onClick={() =>
                      downloadClubBattleExcelTemplate({
                        teamAName,
                        teamBName,
                        rosterA,
                        rosterB,
                        courts,
                      })
                    }
                    className="min-h-[44px] rounded-xl border-[#0F3D2E]/30 bg-white text-[#0F3D2E] hover:bg-[#ECFDF5] text-xs sm:text-sm font-extrabold px-4"
                  >
                    📥 Tải file Excel mẫu
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-extrabold text-slate-700 block">
                    Ngày thi đấu
                  </label>
                  <Input
                    type="date"
                    value={dateInput}
                    onChange={(e) => setDateInput(e.target.value)}
                    className="min-h-[44px] text-base rounded-xl"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-extrabold text-slate-700 block">
                    Chế độ đồng bộ
                  </label>
                  <select
                    value={syncMode}
                    onChange={(e) =>
                      setSyncMode(e.target.value as 'replace_unplayed' | 'append_only')
                    }
                    className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 text-base text-[#0F172A] font-semibold"
                  >
                    <option value="replace_unplayed">
                      Thay thế các trận chưa đấu (Giữ trận đã đánh)
                    </option>
                    <option value="append_only">Chỉ thêm bổ sung vào cuối lịch</option>
                  </select>
                </div>
              </div>

              <label className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-[#F8FAFC] p-3.5 cursor-pointer">
                <div className="min-w-0">
                  <p className="text-sm font-extrabold text-[#0F172A]">
                    🔥 Giữ trận Team Battle Phần 2 ({part2TargetScore} điểm)
                  </p>
                  <p className="text-xs text-slate-500">
                    Cộng +{part2BonusPoints}đ chung cuộc vào tổng điểm giải sau khi đánh xong Phần 1
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={keepPart2}
                  onChange={(e) => setKeepPart2(e.target.checked)}
                  className="h-5 w-5 accent-[#0F3D2E] shrink-0"
                />
              </label>

              {parseError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-bold text-[#C81E3A] flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>{parseError}</span>
                </div>
              )}

              {parsing && (
                <div className="rounded-xl border border-[#C9A227]/50 bg-amber-50 px-3.5 py-3 text-xs font-bold text-[#8A6D0B] flex items-center gap-2.5">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span>AI đang đọc bảng lịch &amp; đối chiếu đội hình 2 CLB...</span>
                </div>
              )}
            </div>
          )}

          {/* =============================================================== */}
          {/* BƯỚC 2: XEM TRƯỚC & SỬA NHANH 1 CHẠM                             */}
          {/* =============================================================== */}
          {step === 2 && (
            <div className="space-y-3">
              {/* Tóm tắt trạng thái */}
              <div
                data-testid="import-preview-summary"
                className="flex flex-wrap items-center gap-1.5 rounded-2xl border border-slate-200 bg-[#F8FAFC] p-3 text-xs font-extrabold tabular-nums"
              >
                <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-[#0F3D2E]">
                  ✅ {summary.readyCount} sẵn sàng
                </span>
                {summary.warningCount > 0 && (
                  <span className="rounded-full bg-amber-100 px-2.5 py-1 text-amber-900">
                    ⚠️ {summary.warningCount} cần rà
                  </span>
                )}
                {summary.errorCount > 0 && (
                  <span className="rounded-full bg-rose-100 px-2.5 py-1 text-[#C81E3A]">
                    ❌ {summary.errorCount} lỗi
                  </span>
                )}
                {summary.swappedCount > 0 && (
                  <span className="rounded-full bg-blue-50 border border-blue-200 px-2.5 py-1 text-blue-800">
                    ⇄ {summary.swappedCount} trận tự chuẩn hóa vế đội
                  </span>
                )}
              </div>

              {/* Bộ lọc & Tạo sân thiếu */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  data-testid="filter-issues-only-btn"
                  onClick={() => setFilterIssuesOnly((v) => !v)}
                  className={cn(
                    'min-h-[38px] rounded-full border px-3 text-xs font-extrabold transition',
                    filterIssuesOnly
                      ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
                  )}
                >
                  {filterIssuesOnly
                    ? `Đang lọc lỗi/cần rà (${visibleMatches.length})`
                    : `Chỉ xem dòng lỗi/cần rà`}
                </button>

                <span className="text-xs font-bold text-slate-500 tabular-nums">
                  Tổng: {matches.length} trận • {matches.length + (keepPart2 ? part2BonusPoints : 0)} điểm tối đa
                </span>
              </div>

              {missingCourtNames.length > 0 && (
                <label className="flex items-center gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-bold text-amber-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={createMissingCourts}
                    onChange={(e) => {
                      setCreateMissingCourts(e.target.checked);
                      applyRecalculation(matches);
                    }}
                    className="h-4 w-4 accent-[#0F3D2E]"
                  />
                  <span>
                    Tạo thêm {missingCourtNames.join(', ')} vào danh sách sân của giải
                  </span>
                </label>
              )}

              {/* Danh sách thẻ trận xem trước */}
              <div className="space-y-2.5">
                {visibleMatches.map((m, vIdx) => (
                  <div
                    key={m.clientId}
                    data-testid={`import-preview-card-${m.matchOrder}`}
                    className={cn(
                      'rounded-2xl border p-3 space-y-2.5 bg-white',
                      m.hasError
                        ? 'border-[#C81E3A] bg-rose-50/30'
                        : m.hasWarning
                          ? 'border-amber-300 bg-amber-50/20'
                          : 'border-slate-200',
                    )}
                  >
                    {/* Header controls: STT, Category, Court, Time, Delete */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex h-8 items-center rounded-lg bg-[#0F3D2E] px-2 text-xs font-extrabold text-white tabular-nums shrink-0">
                        #{String(m.matchOrder).padStart(2, '0')}
                      </span>

                      <select
                        value={m.category}
                        onChange={(e) =>
                          handleUpdateMatchField(m.clientId, {
                            category: e.target.value as ClubBattlePart1Category,
                          })
                        }
                        className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-2 text-base sm:text-xs font-bold text-[#0F172A]"
                      >
                        {CATEGORY_OPTIONS.map((opt) => (
                          <option key={opt.code} value={opt.code}>
                            {opt.label}
                          </option>
                        ))}
                      </select>

                      <select
                        value={m.courtId ?? (m.courtName ? `new:${m.courtName}` : '')}
                        onChange={(e) => {
                          const val = e.target.value;
                          if (val.startsWith('new:')) {
                            handleUpdateMatchField(m.clientId, {
                              courtId: null,
                              courtName: val.slice(4),
                            });
                          } else {
                            const cObj = courts.find((c) => c.id === val);
                            handleUpdateMatchField(m.clientId, {
                              courtId: val || null,
                              courtName: cObj?.name ?? m.courtName,
                            });
                          }
                        }}
                        className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-2 text-base sm:text-xs font-bold text-[#0F172A]"
                      >
                        {courts.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                        {missingCourtNames.map((name) => (
                          <option key={`new:${name}`} value={`new:${name}`}>
                            + {name}
                          </option>
                        ))}
                      </select>

                      <input
                        type="time"
                        value={m.time}
                        onChange={(e) =>
                          handleUpdateMatchField(m.clientId, { time: e.target.value })
                        }
                        className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-2 text-base sm:text-xs font-bold text-[#0F172A] tabular-nums"
                      />

                      {m.wasSideSwapped && (
                        <span
                          title="Ảnh/Excel ghi CLB B ở bên trái, hệ thống đã tự đổi về đúng CLB A vs CLB B"
                          className="inline-flex items-center gap-0.5 rounded-full bg-blue-50 border border-blue-200 px-2 py-0.5 text-[10px] font-extrabold text-blue-700"
                        >
                          <ArrowLeftRight className="w-3 h-3" />
                          Đã xoay vế
                        </span>
                      )}

                      <button
                        type="button"
                        aria-label={`Bỏ trận ${m.matchOrder}`}
                        data-testid={`remove-import-match-${vIdx}`}
                        onClick={() => handleRemoveMatch(m.clientId)}
                        className="ml-auto flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-slate-400 hover:bg-rose-50 hover:text-[#C81E3A]"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    {/* Team A vs Team B Player Dropdowns */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="rounded-xl border border-emerald-200/80 bg-[#ECFDF5]/40 p-2 space-y-1.5">
                        <p className="text-[11px] font-extrabold text-[#0F3D2E] truncate">
                          {teamAName} (CLB A)
                        </p>
                        {m.teamAPlayers.map((slot, sIdx) => {
                          const bad =
                            !slot.playerId ||
                            slot.confidence === 'unmatched' ||
                            slot.confidence === 'ambiguous' ||
                            slot.side === 'B';
                          const warn = !bad && slot.confidence === 'fuzzy';
                          return (
                            <select
                              key={sIdx}
                              data-testid={`import-player-${m.matchOrder}-A-${sIdx}`}
                              value={slot.side === 'A' && slot.playerId ? slot.playerId : ''}
                              onChange={(e) =>
                                handleUpdatePlayerSlot(m.clientId, 'A', sIdx, e.target.value)
                              }
                              className={cn(
                                'min-h-[44px] w-full rounded-xl border bg-white px-2.5 text-base font-bold text-[#0F172A]',
                                bad
                                  ? 'border-[#C81E3A] bg-rose-50 text-[#C81E3A]'
                                  : warn
                                    ? 'border-amber-400 bg-amber-50/50'
                                    : 'border-slate-200',
                              )}
                            >
                              <option value="">
                                ⚠️ Chọn VĐV ({slot.rawName || '?'})
                              </option>
                              {rosterA.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.name}
                                </option>
                              ))}
                            </select>
                          );
                        })}
                      </div>

                      <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-2 space-y-1.5">
                        <p className="text-[11px] font-extrabold text-slate-700 truncate">
                          {teamBName} (CLB B)
                        </p>
                        {m.teamBPlayers.map((slot, sIdx) => {
                          const bad =
                            !slot.playerId ||
                            slot.confidence === 'unmatched' ||
                            slot.confidence === 'ambiguous' ||
                            slot.side === 'A';
                          const warn = !bad && slot.confidence === 'fuzzy';
                          return (
                            <select
                              key={sIdx}
                              data-testid={`import-player-${m.matchOrder}-B-${sIdx}`}
                              value={slot.side === 'B' && slot.playerId ? slot.playerId : ''}
                              onChange={(e) =>
                                handleUpdatePlayerSlot(m.clientId, 'B', sIdx, e.target.value)
                              }
                              className={cn(
                                'min-h-[44px] w-full rounded-xl border bg-white px-2.5 text-base font-bold text-[#0F172A]',
                                bad
                                  ? 'border-[#C81E3A] bg-rose-50 text-[#C81E3A]'
                                  : warn
                                    ? 'border-amber-400 bg-amber-50/50'
                                    : 'border-slate-200',
                              )}
                            >
                              <option value="">
                                ⚠️ Chọn VĐV ({slot.rawName || '?'})
                              </option>
                              {rosterB.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.name}
                                </option>
                              ))}
                            </select>
                          );
                        })}
                      </div>
                    </div>

                    {/* Issue Pills */}
                    {m.issues.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {m.issues.map((iss, iIdx) => (
                          <span
                            key={`${iss.code}-${iIdx}`}
                            className={cn(
                              'inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-bold',
                              iss.severity === 'error'
                                ? 'bg-rose-100 text-[#C81E3A]'
                                : 'bg-amber-100 text-amber-900',
                            )}
                          >
                            {iss.severity === 'error' ? (
                              <ShieldAlert className="w-3 h-3 shrink-0" />
                            ) : (
                              <AlertTriangle className="w-3 h-3 shrink-0" />
                            )}
                            <span>{iss.message}</span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {syncError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-bold text-[#C81E3A] flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>{syncError}</span>
                </div>
              )}
            </div>
          )}

          {/* =============================================================== */}
          {/* BƯỚC 3: HOÀN TẤT ĐỒNG BỘ                                         */}
          {/* =============================================================== */}
          {step === 3 && syncResult && (
            <div data-testid="import-complete-screen" className="space-y-4 py-2 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-[#0F3D2E]">
                <CheckCircle2 className="w-8 h-8" />
              </div>

              <div className="space-y-1">
                <h4 className="text-lg font-extrabold text-[#0F172A]">
                  Đồng bộ lịch thi đấu thành công!
                </h4>
                <p className="text-xs text-slate-600 tabular-nums">
                  Đã tạo <strong>{syncResult.inserted_count}</strong> trận mới
                  {syncResult.cancelled_count > 0
                    ? ` • Hủy mềm ${syncResult.cancelled_count} trận chưa đấu`
                    : ''}
                  {syncResult.created_courts_count > 0
                    ? ` • Thêm ${syncResult.created_courts_count} sân`
                    : ''}
                </p>
              </div>

              <div className="rounded-2xl border border-[#0F3D2E]/20 bg-[#ECFDF5] p-3.5 text-sm font-extrabold text-[#0F3D2E] tabular-nums">
                Phần 1: {syncResult.part1_total} trận • Tổng điểm giải: {syncResult.max_total_points} điểm
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                <Button
                  type="button"
                  data-testid="import-done-view-schedule-btn"
                  onClick={() => {
                    onClose();
                    onOpenScheduleTab?.();
                  }}
                  className="min-h-[48px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-extrabold text-sm"
                >
                  Xem Lịch &amp; Sân ngay
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  data-testid="import-done-copy-zalo-btn"
                  onClick={() => void handleCopyZalo()}
                  className="min-h-[48px] rounded-xl border-[#0F3D2E]/30 text-[#0F3D2E] hover:bg-[#ECFDF5] font-extrabold text-sm"
                >
                  <Copy className="w-4 h-4 mr-1.5" />
                  {copiedZalo ? 'Đã copy lịch Zalo!' : '📋 Copy lịch dán Zalo'}
                </Button>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        {step !== 3 && (
          <div className="flex w-full items-center gap-2 border-t border-slate-100 bg-white px-4 sm:px-5 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))]">
            {step === 1 ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  disabled={parsing}
                  onClick={onClose}
                  className="min-h-[46px] shrink-0 rounded-xl px-4 font-bold"
                >
                  Đóng
                </Button>
                <Button
                  type="button"
                  disabled={parsing || !selectedFile}
                  onClick={() => void handleAnalyze()}
                  data-testid="run-ai-parse-btn"
                  className="min-h-[46px] min-w-0 flex-1 whitespace-normal rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] px-3 text-center text-xs sm:text-sm font-extrabold leading-tight text-[#FDE68A]"
                >
                  {parsing && <Loader2 className="w-4 h-4 mr-1.5 shrink-0 animate-spin" />}
                  <span>✨ Phân tích lịch bằng AI</span>
                </Button>
              </>
            ) : (
              <>
                <Button
                  type="button"
                  variant="outline"
                  disabled={syncing}
                  onClick={() => setStep(1)}
                  className="min-h-[46px] shrink-0 rounded-xl px-3 font-bold text-xs sm:text-sm"
                >
                  <ArrowLeft className="w-4 h-4 mr-1 shrink-0" />
                  Chọn lại
                </Button>
                <Button
                  type="button"
                  disabled={syncing || matches.length === 0 || summary.errorCount > 0}
                  onClick={() => void handleConfirmSync()}
                  data-testid="confirm-sync-schedule-btn"
                  className="min-h-[46px] min-w-0 flex-1 whitespace-normal rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] px-3 text-center text-xs sm:text-sm font-extrabold leading-tight text-white"
                >
                  {syncing && <Loader2 className="w-4 h-4 mr-1.5 shrink-0 animate-spin" />}
                  <span>✓ Đồng bộ {matches.length} trận vào giải</span>
                </Button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
