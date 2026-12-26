'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Check,
  Handshake,
  Loader2,
  MessageCircle,
  Send,
  UserPlus,
  X,
} from 'lucide-react';
import {
  evaluatePartnerPairPvna,
  type PartnerPairPvnaEvaluation,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { parsePvnaRules } from '@/lib/pvna/tier-evaluator';
import { cn } from '@/lib/utils';

interface PartnerListingRow {
  id: string;
  tournament_id: string;
  category_id: string;
  is_mine: boolean;
  player_id: string | null;
  display_name: string;
  avatar_url: string | null;
  gender: string | null;
  skill_tier_code: string | null;
  skill_tier_name: string | null;
  pvna_rating: number | null;
  note: string | null;
  preferred_partner_gender: string | null;
  status: string;
  matches_played: number;
  win_rate: number;
  tournaments_played: number;
  my_invite_status: string | null;
}

interface PartnerInviteRow {
  id: string;
  listing_id: string;
  direction: 'incoming' | 'outgoing';
  peer_display_name: string;
  peer_avatar_url: string | null;
  peer_player_id: string | null;
  message: string | null;
  status: 'pending' | 'accepted' | 'declined' | 'cancelled';
  dm_thread_id: string | null;
  created_at: string;
}

function pvnaBadgeTone(ev: PartnerPairPvnaEvaluation): string {
  if (ev.status === 'ok') return 'bg-emerald-50 text-[#0F3D2E] border-emerald-200';
  if (ev.status === 'near_cap') return 'bg-amber-50 text-amber-800 border-amber-300';
  if (ev.status === 'over_cap') return 'bg-rose-50 text-[#C81E3A] border-rose-200';
  return 'bg-slate-100 text-slate-600 border-slate-200';
}

export function TournamentPartnerFinderSheet({
  open,
  onClose,
  tournamentId,
  tournamentSlug,
  categoryId,
  categoryName,
  categoryType,
  pvnaRulesRaw,
  isLoggedIn,
  onPrefillPartner,
}: {
  open: boolean;
  onClose: () => void;
  tournamentId: string;
  tournamentSlug: string;
  categoryId: string;
  categoryName: string;
  categoryType?: string | null;
  pvnaRulesRaw?: unknown;
  isLoggedIn: boolean;
  onPrefillPartner?: (partner: { displayName: string; playerId: string | null }) => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;

  const pvnaRules = useMemo(
    () => parsePvnaRules(pvnaRulesRaw, categoryType),
    [pvnaRulesRaw, categoryType],
  );

  const [tab, setTab] = useState<'list' | 'mine'>('list');
  const [loading, setLoading] = useState(false);
  const [listings, setListings] = useState<PartnerListingRow[]>([]);
  const [myPvnaRating, setMyPvnaRating] = useState<number | null>(null);
  const [myInvites, setMyInvites] = useState<PartnerInviteRow[]>([]);
  const [myNote, setMyNote] = useState('');
  const [myPrefGender, setMyPrefGender] = useState<'any' | 'male' | 'female'>('any');
  const [hasMyListing, setHasMyListing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadListings = useCallback(async () => {
    if (!tournamentId || !categoryId) return;
    setLoading(true);
    const { data } = await db.rpc('list_tournament_partner_listings', {
      p_tournament_id: tournamentId,
      p_category_id: categoryId,
    });
    setLoading(false);
    if (data && typeof data === 'object') {
      setListings(Array.isArray(data.listings) ? (data.listings as PartnerListingRow[]) : []);
      setMyPvnaRating(
        data.my_pvna_rating !== null && data.my_pvna_rating !== undefined
          ? Number(data.my_pvna_rating)
          : null,
      );
      setMyInvites(Array.isArray(data.my_invites) ? (data.my_invites as PartnerInviteRow[]) : []);
      if (data.my_listing) {
        setHasMyListing(true);
        setMyNote(String(data.my_listing.note ?? ''));
        const pg = String(data.my_listing.preferred_partner_gender ?? 'any');
        setMyPrefGender(pg === 'male' || pg === 'female' ? pg : 'any');
      } else {
        setHasMyListing(false);
      }
    }
  }, [categoryId, db, tournamentId]);

  useEffect(() => {
    if (open) {
      setFeedback(null);
      void loadListings();
    }
  }, [open, loadListings]);

  if (!open) return null;

  const notifyPush = (payload: {
    kind: 'partner_invite' | 'partner_accepted';
    targetUserId: string;
    body: string;
    url: string;
  }) => {
    void fetch('/api/social/sos-partner-notify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).catch(() => {});
  };

  const handleSaveMyListing = async (status: 'open' | 'closed') => {
    setBusyId('save-listing');
    setFeedback(null);
    const { error } = await db.rpc('upsert_tournament_partner_listing', {
      p_tournament_id: tournamentId,
      p_category_id: categoryId,
      p_note: myNote.trim() || null,
      p_preferred_partner_gender: myPrefGender,
      p_status: status,
    });
    setBusyId(null);
    if (error) {
      setFeedback(error.message || 'Không lưu được tin tìm cặp.');
      return;
    }
    setFeedback(status === 'open' ? 'Đã đăng tin tìm partner công khai!' : 'Đã tạm đóng tin tìm cặp.');
    await loadListings();
  };

  const handleInvite = async (row: PartnerListingRow) => {
    setBusyId(row.id);
    setFeedback(null);
    const { data, error } = await db.rpc('send_tournament_partner_invite', {
      p_listing_id: row.id,
      p_message: `Mình muốn ghép đôi nội dung ${categoryName}!`,
    });
    setBusyId(null);
    if (error) {
      setFeedback(error.message || 'Chưa gửi được lời mời.');
      return;
    }
    if (data?.notify_user_id) {
      notifyPush({
        kind: 'partner_invite',
        targetUserId: String(data.notify_user_id),
        body: `Có lời mời ghép đôi nội dung ${categoryName}`,
        url: `/register/${tournamentSlug}`,
      });
    }
    setFeedback(`Đã gửi lời mời ghép đôi tới ${row.display_name}!`);
    await loadListings();
  };

  const handleRespondInvite = async (inv: PartnerInviteRow, decision: 'accepted' | 'declined') => {
    setBusyId(inv.id);
    setFeedback(null);
    const { data, error } = await db.rpc('respond_tournament_partner_invite', {
      p_invite_id: inv.id,
      p_decision: decision,
    });
    setBusyId(null);
    if (error) {
      setFeedback(error.message || 'Không cập nhật được lời mời.');
      return;
    }
    if (decision === 'accepted' && data?.notify_user_id) {
      notifyPush({
        kind: 'partner_accepted',
        targetUserId: String(data.notify_user_id),
        body: `Đã đồng ý đánh đôi nội dung ${categoryName}`,
        url: `/register/${tournamentSlug}`,
      });
      setFeedback(`Đã ghép cặp thành công với ${inv.peer_display_name}!`);
    }
    await loadListings();
  };

  const incomingPending = myInvites.filter(
    (i) => i.direction === 'incoming' && i.status === 'pending',
  ).length;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 backdrop-blur-[2px] sm:items-center sm:p-4">
      <div className="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-[#F8FAFC] shadow-2xl sm:rounded-3xl">
        <div className="flex items-center justify-between bg-gradient-to-r from-[#0F3D2E] to-[#165B43] px-4 py-3.5 text-white">
          <div className="min-w-0">
            <h2 className="truncate text-base font-black">🤝 Bảng tìm Partner đánh giải</h2>
            <p className="truncate text-xs text-emerald-100/90">
              {categoryName}
              {pvnaRules.enabled && pvnaRules.max_pair_rating
                ? ` • Trần cặp ≤ ${pvnaRules.max_pair_rating}`
                : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng bảng tìm partner"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/15 hover:bg-white/25"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* 2 Tabs */}
        <div className="grid grid-cols-2 gap-1.5 border-b border-slate-200 bg-white p-2">
          <button
            type="button"
            onClick={() => setTab('list')}
            className={cn(
              'min-h-[42px] rounded-xl text-xs font-extrabold transition',
              tab === 'list'
                ? 'bg-[#0F3D2E] text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200',
            )}
          >
            Danh sách tìm cặp ({listings.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('mine')}
            className={cn(
              'min-h-[42px] rounded-xl text-xs font-extrabold transition',
              tab === 'mine'
                ? 'bg-[#0F3D2E] text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200',
            )}
          >
            Tin &amp; Lời mời{incomingPending > 0 ? ` (${incomingPending})` : ''}
          </button>
        </div>

        <div
          className="flex-1 overflow-y-auto p-3 space-y-3"
          style={{ paddingBottom: 'max(20px, env(safe-area-inset-bottom))' }}
        >
          {feedback && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-[#0F3D2E]">
              {feedback}
            </div>
          )}

          {loading ? (
            <div className="flex items-center justify-center py-10 text-sm text-slate-500">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Đang tải danh sách...
            </div>
          ) : tab === 'list' ? (
            listings.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center space-y-2.5">
                <Handshake className="mx-auto h-10 w-10 text-[#C9A227]" />
                <p className="text-sm font-extrabold text-[#0F172A]">
                  Chưa có ai đăng tin tìm cặp cho nội dung này
                </p>
                <p className="text-xs text-slate-600">
                  Hãy là người đầu tiên đăng tin để VĐV cùng trình nhắn mời ghép đôi nhé!
                </p>
                <button
                  type="button"
                  onClick={() => setTab('mine')}
                  className="mt-1 inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#0F3D2E] px-4 text-xs font-extrabold text-white"
                >
                  <UserPlus className="h-4 w-4" />
                  Đăng tin tìm partner
                </button>
              </div>
            ) : (
              listings.map((row) => {
                const pairEval = evaluatePartnerPairPvna({
                  myRating: myPvnaRating,
                  partnerRating: row.pvna_rating !== null ? Number(row.pvna_rating) : null,
                  maxPairRating: pvnaRules.enabled ? pvnaRules.max_pair_rating : null,
                  tolerance: pvnaRules.tolerance,
                });

                return (
                  <article
                    key={row.id}
                    className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h3 className="text-sm font-black text-[#0F172A]">
                            {row.display_name}
                          </h3>
                          {row.skill_tier_name && (
                            <span className="rounded-full bg-[#FEF3C7] px-2 py-0.5 text-[10px] font-extrabold text-[#0F3D2E]">
                              {row.skill_tier_name}
                            </span>
                          )}
                          {row.pvna_rating !== null && (
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold tabular-nums text-slate-700">
                              PVNA {row.pvna_rating}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                          {row.matches_played > 0
                            ? `${row.matches_played} trận • Thắng ${Math.round(Number(row.win_rate))}% • ${row.tournaments_played} giải`
                            : 'VĐV sẵn sàng lên sân'}
                        </p>
                      </div>

                      {pvnaRules.enabled && pvnaRules.max_pair_rating && (
                        <span
                          className={cn(
                            'shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-extrabold tabular-nums',
                            pvnaBadgeTone(pairEval),
                          )}
                        >
                          {pairEval.labelVi}
                        </span>
                      )}
                    </div>

                    {row.note && (
                      <p className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-700">
                        “{row.note}”
                      </p>
                    )}

                    <div className="flex items-center justify-end gap-2">
                      {row.is_mine ? (
                        <span className="rounded-xl bg-emerald-50 px-3 py-2 text-xs font-bold text-[#0F3D2E]">
                          Tin của bạn
                        </span>
                      ) : !isLoggedIn ? (
                        <Link
                          href={`/login?next=${encodeURIComponent(`/register/${tournamentSlug}`)}`}
                          className="inline-flex min-h-[42px] items-center justify-center rounded-xl bg-[#0F3D2E] px-4 text-xs font-extrabold text-white"
                        >
                          Đăng nhập để mời cặp
                        </Link>
                      ) : row.my_invite_status === 'pending' ? (
                        <span className="inline-flex min-h-[40px] items-center gap-1 rounded-xl bg-amber-50 px-3 text-xs font-bold text-amber-800 border border-amber-200">
                          Đã gửi lời mời
                        </span>
                      ) : row.my_invite_status === 'accepted' ? (
                        <button
                          type="button"
                          onClick={() => {
                            onPrefillPartner?.({
                              displayName: row.display_name,
                              playerId: row.player_id,
                            });
                            onClose();
                          }}
                          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#C9A227] px-3.5 text-xs font-black text-[#0F3D2E]"
                        >
                          <Check className="h-4 w-4" />
                          Điền ngay vào phiếu
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busyId === row.id}
                          onClick={() => handleInvite(row)}
                          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#0F3D2E] px-4 text-xs font-extrabold text-white hover:bg-[#165B43] disabled:opacity-60"
                        >
                          {busyId === row.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Send className="h-3.5 w-3.5" />
                          )}
                          Mời ghép cặp
                        </button>
                      )}
                    </div>
                  </article>
                );
              })
            )
          ) : !isLoggedIn ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center space-y-3">
              <p className="text-sm font-bold text-slate-800">
                Đăng nhập để đăng tin tìm cặp và quản lý lời mời ghép đôi.
              </p>
              <Link
                href={`/login?next=${encodeURIComponent(`/register/${tournamentSlug}`)}`}
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#0F3D2E] px-5 text-xs font-extrabold text-white"
              >
                Đăng nhập ngay
              </Link>
            </div>
          ) : (
            <div className="space-y-3">
              {/* My Listing Form */}
              <div className="rounded-2xl border border-[#C9A227]/40 bg-white p-3.5 space-y-3">
                <p className="text-xs font-black uppercase tracking-wide text-[#0F3D2E]">
                  {hasMyListing ? 'Cập nhật tin tìm partner của bạn' : 'Đăng tin tìm partner'}
                </p>
                <textarea
                  rows={2}
                  value={myNote}
                  onChange={(e) => setMyNote(e.target.value)}
                  placeholder="Ví dụ: Mình đánh thủ chắc bên trái, tìm đồng đội công lưới vui vẻ..."
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-base text-slate-900"
                />
                <div className="flex items-center gap-2">
                  <select
                    value={myPrefGender}
                    onChange={(e) =>
                      setMyPrefGender(
                        e.target.value === 'male' || e.target.value === 'female'
                          ? e.target.value
                          : 'any',
                      )
                    }
                    className="min-h-[44px] flex-1 rounded-xl border border-slate-300 bg-white px-3 text-base"
                  >
                    <option value="any">Mong muốn: Nam hoặc Nữ</option>
                    <option value="male">Mong muốn: Đồng đội Nam</option>
                    <option value="female">Mong muốn: Đồng đội Nữ</option>
                  </select>
                  <button
                    type="button"
                    disabled={busyId === 'save-listing'}
                    onClick={() => handleSaveMyListing('open')}
                    className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-xl bg-[#0F3D2E] px-4 text-xs font-extrabold text-white"
                  >
                    {busyId === 'save-listing' ? 'Đang lưu...' : 'Đăng tin'}
                  </button>
                </div>
                {hasMyListing && (
                  <button
                    type="button"
                    onClick={() => handleSaveMyListing('closed')}
                    className="text-xs font-bold text-slate-500 underline"
                  >
                    Tạm ẩn tin tìm cặp
                  </button>
                )}
              </div>

              {/* My Invites */}
              <div className="space-y-2">
                <p className="text-xs font-black uppercase tracking-wide text-slate-600">
                  Lời mời ghép cặp ({myInvites.length})
                </p>
                {myInvites.length === 0 ? (
                  <p className="rounded-xl bg-white p-4 text-center text-xs text-slate-500 border border-slate-200">
                    Chưa có lời mời nào trong nội dung này.
                  </p>
                ) : (
                  myInvites.map((inv) => (
                    <div
                      key={inv.id}
                      className="rounded-2xl border border-slate-200 bg-white p-3 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-extrabold text-[#0F172A]">
                          {inv.peer_display_name}
                        </span>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">
                          {inv.direction === 'incoming' ? 'Mời bạn' : 'Bạn đã mời'} •{' '}
                          {inv.status === 'pending'
                            ? 'Chờ duyệt'
                            : inv.status === 'accepted'
                              ? 'Đã ghép'
                              : 'Đã từ chối'}
                        </span>
                      </div>
                      {inv.message && (
                        <p className="text-xs text-slate-600">{inv.message}</p>
                      )}

                      <div className="flex flex-wrap items-center justify-end gap-2">
                        {inv.direction === 'incoming' && inv.status === 'pending' && (
                          <>
                            <button
                              type="button"
                              disabled={busyId === inv.id}
                              onClick={() => handleRespondInvite(inv, 'declined')}
                              className="min-h-[40px] rounded-xl border border-slate-200 px-3 text-xs font-bold text-slate-600"
                            >
                              Từ chối
                            </button>
                            <button
                              type="button"
                              disabled={busyId === inv.id}
                              onClick={() => handleRespondInvite(inv, 'accepted')}
                              className="min-h-[40px] rounded-xl bg-[#0F3D2E] px-3.5 text-xs font-extrabold text-white"
                            >
                              Đồng ý ghép
                            </button>
                          </>
                        )}

                        {inv.status === 'accepted' && (
                          <>
                            {inv.dm_thread_id && (
                              <Link
                                href={`/messages?thread=${inv.dm_thread_id}`}
                                className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50 px-3 text-xs font-bold text-[#0F3D2E]"
                              >
                                <MessageCircle className="h-3.5 w-3.5" />
                                Nhắn tin
                              </Link>
                            )}
                            {onPrefillPartner ? (
                              <button
                                type="button"
                                onClick={() => {
                                  onPrefillPartner({
                                    displayName: inv.peer_display_name,
                                    playerId: inv.peer_player_id,
                                  });
                                  onClose();
                                }}
                                className="inline-flex min-h-[40px] items-center gap-1 rounded-xl bg-[#C9A227] px-3.5 text-xs font-black text-[#0F3D2E]"
                              >
                                📝 Điền ngay vào Phiếu đăng ký
                              </button>
                            ) : (
                              <Link
                                href={`/register/${encodeURIComponent(tournamentSlug)}?partnerName=${encodeURIComponent(inv.peer_display_name)}${inv.peer_player_id ? `&partnerPlayerId=${encodeURIComponent(inv.peer_player_id)}` : ''}`}
                                className="inline-flex min-h-[40px] items-center gap-1 rounded-xl bg-[#C9A227] px-3.5 text-xs font-black text-[#0F3D2E]"
                              >
                                📝 Điền ngay vào Phiếu đăng ký
                              </Link>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
