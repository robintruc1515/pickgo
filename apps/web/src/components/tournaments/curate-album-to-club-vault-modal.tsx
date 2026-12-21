'use client';

import { useEffect, useState } from 'react';
import { CheckCircle2, Landmark, Loader2, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';

interface StaffClubOption {
  id: string;
  name: string;
  alreadyLinked: boolean;
}

interface CurateAlbumToClubVaultModalProps {
  open: boolean;
  sourceAlbumId: string;
  sourceAlbumTitle: string;
  onClose: () => void;
  onCurated?: (clubId: string, memoryAlbumId: string) => void;
}

export function CurateAlbumToClubVaultModal({
  open,
  sourceAlbumId,
  sourceAlbumTitle,
  onClose,
  onCurated,
}: CurateAlbumToClubVaultModalProps) {
  const supabase = createClient();
  const [clubs, setClubs] = useState<StaffClubOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [customTitle, setCustomTitle] = useState(sourceAlbumTitle);
  const [seasonLabel, setSeasonLabel] = useState('');
  const [submittingClubId, setSubmittingClubId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    setCustomTitle(sourceAlbumTitle);
    setSeasonLabel('');

    (async () => {
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (!user) throw new Error('Vui lòng đăng nhập lại.');

        const [{ data: adminRes }, { data: staffMemberships }, { data: linkedRows }] =
          await Promise.all([
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (supabase as any).rpc('is_platform_admin'),
            supabase
              .from('club_members')
              .select('club_id, clubs(id, name, deleted_at)')
              .eq('user_id', user.id)
              .eq('status', 'active')
              .in('role', ['owner', 'admin']),
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (supabase as any)
              .from('memory_albums')
              .select('club_id')
              .eq('source_tournament_album_id', sourceAlbumId),
          ]);

        const linkedSet = new Set<string>(
          ((linkedRows ?? []) as Array<{ club_id: string }>).map((r) => r.club_id),
        );

        let clubList: StaffClubOption[] = [];
        if (adminRes === true) {
          const { data: allClubs } = await supabase
            .from('clubs')
            .select('id, name')
            .is('deleted_at', null)
            .order('name', { ascending: true })
            .limit(50);
          clubList = ((allClubs ?? []) as Array<{ id: string; name: string }>).map((c) => ({
            id: c.id,
            name: c.name,
            alreadyLinked: linkedSet.has(c.id),
          }));
        } else {
          clubList = ((staffMemberships ?? []) as unknown as Array<{
            club_id: string;
            clubs: { id: string; name: string; deleted_at: string | null } | null;
          }>)
            .filter((m) => m.clubs && !m.clubs.deleted_at)
            .map((m) => ({
              id: m.clubs!.id,
              name: m.clubs!.name,
              alreadyLinked: linkedSet.has(m.clubs!.id),
            }));
        }

        if (active) setClubs(clubList);
      } catch (err) {
        if (active) {
          setErrorMsg(err instanceof Error ? err.message : 'Không tải được danh sách CLB.');
        }
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [open, sourceAlbumId, sourceAlbumTitle, supabase]);

  if (!open) return null;

  const handleCurate = async (club: StaffClubOption) => {
    setSubmittingClubId(club.id);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc(
        'add_tournament_album_to_memory_vault',
        {
          p_club_id: club.id,
          p_source_album_id: sourceAlbumId,
          p_custom_title: customTitle.trim() || null,
          p_season_label: seasonLabel.trim() || null,
        },
      );
      if (error) throw error;
      const newId = String((data as { memory_album_id?: string } | null)?.memory_album_id ?? '');
      setClubs((prev) =>
        prev.map((c) => (c.id === club.id ? { ...c, alreadyLinked: true } : c)),
      );
      setSuccessMsg(`Đã đưa album vào Bảo tàng của CLB "${club.name}"!`);
      if (newId) onCurated?.(club.id, newId);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể liên kết album vào Bảo tàng.');
    } finally {
      setSubmittingClubId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-[1px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Đưa album vào Bảo tàng CLB"
    >
      <div
        className="w-full max-w-md max-h-[86vh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-[#F8FAFC] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3.5 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#C9A227]/20 text-[#0F3D2E]">
              <Landmark className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-extrabold text-[#0F172A] truncate">
                Đưa vào Bảo tàng CLB
              </h3>
              <p className="text-[11px] text-slate-500 truncate">
                Liên kết trực tiếp · Không nhân bản ảnh trên R2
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
          <div className="grid grid-cols-1 gap-2.5">
            <div className="space-y-1">
              <label className="block text-[11px] font-bold text-slate-700">
                Tên hiển thị trong Bảo tàng (tùy chọn)
              </label>
              <input
                type="text"
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
                placeholder={sourceAlbumTitle}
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
          </div>

          {errorMsg && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-700">
              {errorMsg}
            </div>
          )}

          {successMsg && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-semibold text-emerald-800 flex items-center gap-1.5">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
              <span>{successMsg}</span>
            </div>
          )}

          {loading ? (
            <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" />
              Đang tải danh sách CLB bạn điều hành...
            </div>
          ) : clubs.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center text-xs text-slate-500">
              Bạn chưa là Ban điều hành (Chủ/Phó) của CLB nào để đưa album vào Bảo tàng.
            </div>
          ) : (
            <div className="space-y-2">
              {clubs.map((club) => (
                <div
                  key={club.id}
                  className="flex items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-2.5"
                >
                  <p className="text-sm font-bold text-[#0F172A] truncate min-w-0 flex-1">
                    {club.name}
                  </p>
                  {club.alreadyLinked ? (
                    <span className="shrink-0 inline-flex items-center gap-1 rounded-xl bg-emerald-50 border border-emerald-200 px-3 min-h-[40px] text-xs font-bold text-emerald-700">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Đã đưa vào
                    </span>
                  ) : (
                    <Button
                      type="button"
                      disabled={submittingClubId === club.id}
                      onClick={() => void handleCurate(club)}
                      className="shrink-0 min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-bold px-3.5"
                    >
                      {submittingClubId === club.id && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      Đưa vào
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
