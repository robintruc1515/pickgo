'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  FolderInput,
  Loader2,
  Plus,
  Trophy,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { SmartImage } from '@/components/ui/smart-image';

interface CuratableAlbumRow {
  album_id: string;
  tournament_id: string;
  tournament_name: string;
  tournament_slug: string;
  tournament_start_date: string | null;
  title: string;
  cover_thumb_key: string | null;
  photographer_name: string | null;
  synced_thumbs_count: number;
  total_discovered_count: number;
  is_published: boolean;
  already_in_vault: boolean;
  existing_memory_album_id: string | null;
}

interface PickTournamentAlbumForVaultModalProps {
  open: boolean;
  clubId: string;
  onClose: () => void;
  onAdded: (memoryAlbumId: string) => void | Promise<void>;
}

export function PickTournamentAlbumForVaultModal({
  open,
  clubId,
  onClose,
  onAdded,
}: PickTournamentAlbumForVaultModalProps) {
  const supabase = createClient();
  const [rows, setRows] = useState<CuratableAlbumRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [customTitle, setCustomTitle] = useState('');
  const [seasonLabel, setSeasonLabel] = useState('');
  const [submittingId, setSubmittingId] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc(
        'list_curatable_tournament_albums_for_club',
        { p_club_id: clubId },
      );
      if (error) throw error;
      setRows((data ?? []) as CuratableAlbumRow[]);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Không tải được danh sách album giải đấu.',
      );
    } finally {
      setLoading(false);
    }
  }, [clubId, supabase]);

  useEffect(() => {
    if (!open) return;
    setSelectedId(null);
    setCustomTitle('');
    setSeasonLabel('');
    void loadList();
  }, [open, loadList]);

  if (!open) return null;

  const handleOpenConfirm = (row: CuratableAlbumRow) => {
    setSelectedId(row.album_id);
    setCustomTitle(row.title);
    setSeasonLabel(
      row.tournament_start_date ? String(row.tournament_start_date).slice(0, 4) : '',
    );
    setErrorMsg(null);
  };

  const handleConfirmAdd = async (row: CuratableAlbumRow) => {
    setSubmittingId(row.album_id);
    setErrorMsg(null);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc(
        'add_tournament_album_to_memory_vault',
        {
          p_club_id: clubId,
          p_source_album_id: row.album_id,
          p_custom_title: customTitle.trim() || null,
          p_season_label: seasonLabel.trim() || null,
        },
      );
      if (error) throw error;
      const newId = String((data as { memory_album_id?: string } | null)?.memory_album_id ?? '');
      setRows((prev) =>
        prev.map((r) =>
          r.album_id === row.album_id
            ? { ...r, already_in_vault: true, existing_memory_album_id: newId || r.existing_memory_album_id }
            : r,
        ),
      );
      setSelectedId(null);
      if (newId) await onAdded(newId);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể đưa album vào Bảo tàng.');
    } finally {
      setSubmittingId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[75] flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-[1px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Chọn album ảnh giải đấu đưa vào Bảo tàng"
    >
      <div
        className="w-full max-w-lg max-h-[88vh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-[#F8FAFC] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3.5 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0F3D2E]/10 text-[#0F3D2E]">
              <FolderInput className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-extrabold text-[#0F172A] truncate">
                Chọn album từ Giải đấu
              </h3>
              <p className="text-[11px] text-slate-500 truncate">
                Liên kết trực tiếp · Không nhân bản ảnh hay tốn dung lượng R2
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-slate-100"
          >
            <X className="h-5 w-5 text-slate-600" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {errorMsg && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-700">
              {errorMsg}
            </div>
          )}

          {loading ? (
            <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" />
              Đang tải danh sách album giải đấu...
            </div>
          ) : rows.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center space-y-1.5">
              <Trophy className="h-7 w-7 mx-auto text-slate-300" />
              <p className="text-sm font-bold text-slate-700">
                Chưa có album ảnh giải đấu nào sẵn sàng để đưa vào Bảo tàng.
              </p>
              <p className="text-xs text-slate-500">
                Hãy tạo và đồng bộ album trong màn hình Điều hành Giải đấu trước.
              </p>
            </div>
          ) : (
            rows.map((row) => {
              const isExpanded = selectedId === row.album_id;
              return (
                <div
                  key={row.album_id}
                  className="rounded-2xl border border-slate-200 bg-white p-3 space-y-2.5"
                >
                  <div className="flex items-start gap-3">
                    <div className="h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
                      {row.cover_thumb_key ? (
                        <SmartImage
                          src={row.cover_thumb_key}
                          aspectRatio="1/1"
                          alt={row.title}
                          className="h-full w-full"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-slate-300">
                          <Camera className="h-6 w-6" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <p className="text-[11px] font-bold text-[#0F3D2E] truncate flex items-center gap-1">
                        <Trophy className="h-3 w-3 text-[#C9A227] shrink-0" />
                        <span className="truncate">{row.tournament_name}</span>
                      </p>
                      <h4 className="text-sm font-extrabold text-[#0F172A] truncate">
                        {row.title}
                      </h4>
                      <p className="text-[11px] text-slate-500 tabular-nums">
                        {row.synced_thumbs_count} ảnh
                        {row.tournament_start_date
                          ? ` • ${new Date(row.tournament_start_date).toLocaleDateString('vi-VN')}`
                          : ''}
                        {row.photographer_name ? ` • ${row.photographer_name}` : ''}
                      </p>
                      {!row.is_published && (
                        <span className="inline-block rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                          Chưa công khai trên giải
                        </span>
                      )}
                    </div>
                  </div>

                  {row.already_in_vault ? (
                    <div className="flex items-center justify-center gap-1.5 min-h-[40px] rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-700">
                      <CheckCircle2 className="h-4 w-4" />
                      Đã có trong Bảo tàng
                    </div>
                  ) : isExpanded ? (
                    <div className="rounded-xl border border-[#C9A227]/40 bg-[#F8FAFC] p-3 space-y-2.5">
                      <div className="space-y-1">
                        <label className="block text-[11px] font-bold text-slate-700">
                          Tên hiển thị trong Bảo tàng
                        </label>
                        <input
                          type="text"
                          value={customTitle}
                          onChange={(e) => setCustomTitle(e.target.value)}
                          placeholder={row.title}
                          className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-[16px] text-[#0F172A] focus:border-[#0F3D2E] focus:outline-none"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="block text-[11px] font-bold text-slate-700">
                          Nhãn mùa giải / năm (tùy chọn)
                        </label>
                        <input
                          type="text"
                          value={seasonLabel}
                          onChange={(e) => setSeasonLabel(e.target.value)}
                          placeholder="VD: Đông 2026"
                          className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-[16px] text-[#0F172A] focus:border-[#0F3D2E] focus:outline-none"
                        />
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => setSelectedId(null)}
                          className="min-h-[44px] rounded-xl text-xs font-bold px-3.5"
                        >
                          Hủy
                        </Button>
                        <Button
                          type="button"
                          disabled={submittingId === row.album_id}
                          onClick={() => void handleConfirmAdd(row)}
                          className="min-h-[44px] flex-1 rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-bold"
                        >
                          {submittingId === row.album_id && (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          )}
                          ✓ Xác nhận đưa vào
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <Button
                      type="button"
                      onClick={() => handleOpenConfirm(row)}
                      className="w-full min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-bold"
                    >
                      <Plus className="h-4 w-4" />
                      Đưa vào Bảo tàng
                    </Button>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
