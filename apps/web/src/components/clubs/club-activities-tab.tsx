'use client';

import { useState, useCallback, useEffect } from 'react';
import Link from 'next/link';
import {
  CalendarCheck,
  CupSoda,
  MapPin,
  Clock,
  Users,
  QrCode,
  Plus,
  Loader2,
  X,
  CheckCircle2,
  Hourglass,
  XCircle,
  Lock,
  ScanLine,
  Swords,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { UnifiedPageHeader } from '@/components/ui/unified-page-header';
import { SparseStateActionCard } from '@/components/ui/sparse-state-action-card';
import {
  formatVenueAreaLabel,
  VenueCheckinSheet,
  type SelectedPickleballVenue,
} from '@/components/social/venue-checkin-sheet';

interface ActivityRow {
  id: string;
  activity_type: string;
  title: string;
  description: string | null;
  venue_name: string | null;
  start_at: string;
  max_participants: number | null;
  estimated_fee: number | null;
  status: string;
  attendance_locked_at?: string | null;
}

interface RsvpRow {
  activity_id: string;
  user_id: string;
  status: string;
}

interface PaymentChannelRow {
  id: string;
  label: string;
  channel_type: string;
  momo_group_link: string | null;
  decoded_bank_bin: string | null;
  decoded_account_no: string | null;
  account_holder_name: string | null;
  original_qr_storage_path: string | null;
}

const ACTIVITY_LABELS: Record<string, string> = {
  social_play: 'Đánh 3-5-7 / Giao lưu',
  gala: 'Gala & Liên hoan',
  training: 'Tập luyện',
  charity: 'Thiện nguyện',
  meeting: 'Họp CLB',
};

export function ClubActivitiesTab({
  clubId,
  clubName,
  isStaff,
  currentUserId,
}: {
  clubId: string;
  clubName: string;
  isStaff: boolean;
  currentUserId: string;
}) {
  const supabase = createClient();
  const [activities, setActivities] = useState<ActivityRow[]>([]);
  const [rsvps, setRsvps] = useState<RsvpRow[]>([]);
  const [paymentChannels, setPaymentChannels] = useState<PaymentChannelRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [showQrModal, setShowQrModal] = useState(false);
  const [checkinModal, setCheckinModal] = useState<{
    activityId: string;
    title: string;
    qrToken: string | null;
    isStaffMode: boolean;
  } | null>(null);
  const [qrInput, setQrInput] = useState('');
  const [attendanceBusy, setAttendanceBusy] = useState(false);
  const [attendanceMsg, setAttendanceMsg] = useState<string | null>(null);
  const [waterStatsByActivity, setWaterStatsByActivity] = useState<
    Record<string, { total: number; pending: number }>
  >({});

  // Create form
  const [title, setTitle] = useState('');
  const [venue, setVenue] = useState('');
  const [pickedVenue, setPickedVenue] = useState<SelectedPickleballVenue | null>(null);
  const [venuePickerOpen, setVenuePickerOpen] = useState(false);
  const [startAt, setStartAt] = useState('');
  const [maxParticipants, setMaxParticipants] = useState('');
  const [estimatedFee, setEstimatedFee] = useState('');
  const [creating, setCreating] = useState(false);

  const loadData = useCallback(async () => {
    const [{ data: actRows }, { data: payRows }] = await Promise.all([
      supabase
        .from('club_activities')
        .select('id, activity_type, title, description, venue_name, start_at, max_participants, estimated_fee, status, attendance_locked_at')
        .eq('club_id', clubId)
        .order('start_at', { ascending: true }),
      supabase
        .from('club_payment_channels')
        .select('id, label, channel_type, momo_group_link, decoded_bank_bin, decoded_account_no, account_holder_name, original_qr_storage_path')
        .eq('club_id', clubId)
        .eq('is_active', true)
        .order('is_default', { ascending: false }),
    ]);

    const acts = (actRows ?? []) as ActivityRow[];
    setActivities(acts);
    setPaymentChannels((payRows ?? []) as PaymentChannelRow[]);

    if (acts.length > 0) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const db = supabase as any;
      const [{ data: rsvpRows }, { data: wmRows }] = await Promise.all([
        supabase
          .from('club_activity_rsvps')
          .select('activity_id, user_id, status')
          .in('activity_id', acts.map((a) => a.id)),
        db
          .from('water_matches')
          .select('activity_id, status, treat_status')
          .eq('club_id', clubId)
          .in('activity_id', acts.map((a) => a.id))
          .neq('status', 'cancelled'),
      ]);
      setRsvps((rsvpRows ?? []) as RsvpRow[]);
      const wMap: Record<string, { total: number; pending: number }> = {};
      for (const wm of (wmRows ?? []) as Array<{
        activity_id: string | null;
        status: string;
        treat_status: string;
      }>) {
        if (!wm.activity_id) continue;
        if (!wMap[wm.activity_id]) wMap[wm.activity_id] = { total: 0, pending: 0 };
        wMap[wm.activity_id].total += 1;
        if (wm.status === 'completed' && wm.treat_status === 'pending') {
          wMap[wm.activity_id].pending += 1;
        }
      }
      setWaterStatsByActivity(wMap);
    } else {
      setRsvps([]);
      setWaterStatsByActivity({});
    }
    setLoading(false);
  }, [clubId, supabase]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleRsvp = async (activityId: string, status: 'going' | 'waitlist' | 'declined') => {
    setSavingId(activityId);
    try {
      let { data: playerRow } = await supabase
        .from('players')
        .select('id')
        .eq('club_id', clubId)
        .eq('profile_id', currentUserId)
        .maybeSingle();

      if (!playerRow) {
        const { data: prof } = await supabase
          .from('profiles')
          .select('display_name, name')
          .eq('id', currentUserId)
          .maybeSingle();
        const { data: created } = await supabase
          .from('players')
          .insert({
            club_id: clubId,
            profile_id: currentUserId,
            name: prof?.display_name || prof?.name || 'Thành viên CLB',
          })
          .select('id')
          .single();
        playerRow = created;
      }

      if (playerRow) {
        await supabase.from('club_activity_rsvps').upsert(
          {
            activity_id: activityId,
            player_id: playerRow.id,
            user_id: currentUserId,
            status,
          },
          { onConflict: 'activity_id,player_id' },
        );
      }
      await loadData();
    } finally {
      setSavingId(null);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setCreating(true);
    try {
      await supabase.from('club_activities').insert({
        club_id: clubId,
        activity_type: 'social_play',
        title: title.trim(),
        venue_name: venue.trim() || null,
        start_at: startAt ? new Date(startAt).toISOString() : new Date().toISOString(),
        max_participants: maxParticipants ? Number(maxParticipants) : null,
        estimated_fee: estimatedFee ? Number(estimatedFee) : null,
        created_by: currentUserId,
      });
      setTitle('');
      setVenue('');
      setStartAt('');
      setMaxParticipants('');
      setEstimatedFee('');
      setShowCreate(false);
      await loadData();
    } finally {
      setCreating(false);
    }
  };

  const defaultChannel = paymentChannels[0] ?? null;

  const handleGenerateQr = async (act: ActivityRow) => {
    setAttendanceBusy(true);
    setAttendanceMsg(null);
    const { data, error } = await supabase.rpc('generate_activity_qr_token', {
      p_activity_id: act.id,
      p_ttl_minutes: 30,
    });
    setAttendanceBusy(false);
    if (error) {
      setAttendanceMsg(`Lỗi tạo QR: ${error.message}`);
      return;
    }
    const token =
      data && typeof data === 'object' && 'token' in data
        ? String((data as { token: unknown }).token)
        : null;
    setCheckinModal({
      activityId: act.id,
      title: act.title,
      qrToken: token,
      isStaffMode: true,
    });
  };

  const handleQrCheckInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!checkinModal || !qrInput.trim()) return;
    setAttendanceBusy(true);
    setAttendanceMsg(null);
    const { error } = await supabase.rpc('check_in_activity_qr', {
      p_activity_id: checkinModal.activityId,
      p_qr_nonce: qrInput.trim(),
    });
    setAttendanceBusy(false);
    if (error) {
      setAttendanceMsg(`Check-in thất bại: ${error.message}`);
    } else {
      setAttendanceMsg('Check-in thành công!');
      setQrInput('');
      await loadData();
    }
  };

  const handleCloseAttendance = async (actId: string) => {
    setSavingId(actId);
    setAttendanceMsg(null);
    const { error } = await supabase.rpc('close_activity_attendance', {
      p_activity_id: actId,
    });
    setSavingId(null);
    if (error) {
      setAttendanceMsg(`Lỗi khóa điểm danh: ${error.message}`);
    } else {
      setAttendanceMsg('Đã khóa điểm danh và đẩy sự kiện hợp lệ sang hàng đợi Rank!');
      await loadData();
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-4">
      <UnifiedPageHeader
        title="Lịch sân"
        subtitle={clubName}
        backHref={`/clubs/${clubId}/feed`}
        action={
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              aria-label="QR Quỹ CLB"
              className="min-h-[44px] min-w-[44px] px-2.5 sm:px-3.5 rounded-xl border-slate-200 text-slate-700 hover:bg-slate-50"
              onClick={() => setShowQrModal(true)}
            >
              <QrCode className="w-4 h-4 text-[#0F3D2E]" />
              <span className="hidden sm:inline">QR Quỹ</span>
            </Button>
            {isStaff && (
              <Button
                type="button"
                className="min-h-[44px] px-3 sm:px-4 rounded-xl bg-[#0F3D2E] text-white hover:bg-[#165B43] font-semibold text-xs sm:text-sm"
                onClick={() => setShowCreate((v) => !v)}
              >
                <Plus className="w-4 h-4" />
                <span>Tạo</span>
                <span className="hidden sm:inline"> lịch</span>
              </Button>
            )}
          </div>
        }
      />

      {/* Quick Social Shortcuts: Kèo Nước & Gạ Kèo Kiếm Sẹo */}
      <div className="grid grid-cols-2 gap-2.5">
        <Link
          href={`/clubs/${clubId}/water-matches`}
          className="min-h-[48px] flex items-center justify-between gap-2 rounded-2xl border border-amber-200/80 bg-[#FFFDF5] px-3.5 py-2.5 shadow-xs hover:border-amber-300 transition"
        >
          <span className="flex items-center gap-2 min-w-0">
            <CupSoda className="w-4 h-4 text-[#B45309] shrink-0" />
            <span className="text-xs sm:text-sm font-bold text-[#0F172A] truncate">
              🥤 Kèo Nước
            </span>
          </span>
          <span className="text-[11px] font-semibold text-[#B45309] shrink-0">Mở →</span>
        </Link>
        <Link
          href={`/scar-sessions?clubId=${clubId}`}
          className="min-h-[48px] flex items-center justify-between gap-2 rounded-2xl border border-red-200/80 bg-gradient-to-r from-red-50/70 to-white px-3.5 py-2.5 shadow-xs hover:border-[#C81E3A]/40 transition"
        >
          <span className="flex items-center gap-2 min-w-0">
            <Swords className="w-4 h-4 text-[#C81E3A] shrink-0" />
            <span className="text-xs sm:text-sm font-bold text-[#0F172A] truncate">
              ⚔️ Kiếm Sẹo
            </span>
          </span>
          <span className="text-[11px] font-semibold text-[#C81E3A] shrink-0">Mở →</span>
        </Link>
      </div>

      {showCreate && isStaff && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Tạo buổi đánh / sinh hoạt mới</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreate} className="space-y-3">
              <Input
                placeholder="Tên buổi (VD: Kèo 3-5-7 Sân Phú Thọ)"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="flex gap-1.5">
                  <Input
                    placeholder="Địa điểm sân"
                    value={venue}
                    onChange={(e) => setVenue(e.target.value)}
                    className="flex-1"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setVenuePickerOpen(true)}
                    className="min-h-[44px] shrink-0 border-[#0F3D2E]/30 text-[#0F3D2E] text-xs font-semibold px-3"
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    Chọn sân
                  </Button>
                </div>
                <Input
                  type="datetime-local"
                  value={startAt}
                  onChange={(e) => setStartAt(e.target.value)}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Input
                  type="number"
                  min={2}
                  placeholder="Giới hạn suất (VD: 16)"
                  value={maxParticipants}
                  onChange={(e) => setMaxParticipants(e.target.value)}
                />
                <Input
                  type="number"
                  min={0}
                  step={1000}
                  placeholder="Phí dự kiến (VNĐ)"
                  value={estimatedFee}
                  onChange={(e) => setEstimatedFee(e.target.value)}
                />
              </div>
              <div className="flex gap-2 justify-end">
                <Button type="button" variant="outline" className="min-h-[48px]" onClick={() => setShowCreate(false)}>
                  Hủy
                </Button>
                <Button type="submit" disabled={creating} className="min-h-[48px] bg-[#0F3D2E] hover:bg-[#165B43]">
                  {creating && <Loader2 className="w-4 h-4 animate-spin" />}
                  Lưu lịch sân
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {loading ? (
        <div className="py-12 flex justify-center text-gray-500 gap-2 text-sm">
          <Loader2 className="w-5 h-5 animate-spin" />
          Đang tải lịch sân...
        </div>
      ) : activities.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center space-y-2">
            <CalendarCheck className="w-10 h-10 text-gray-300 mx-auto" />
            <p className="text-sm text-gray-600">Chưa có lịch sinh hoạt nào sắp tới.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {activities.map((act) => {
            const actRsvps = rsvps.filter((r) => r.activity_id === act.id);
            const goingCount = actRsvps.filter((r) => r.status === 'going').length;
            const waitlistCount = actRsvps.filter((r) => r.status === 'waitlist').length;
            const myStatus = actRsvps.find((r) => r.user_id === currentUserId)?.status ?? null;
            const isFull = act.max_participants ? goingCount >= act.max_participants : false;

            return (
              <Card key={act.id} className="border-gray-200">
                <CardContent className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <Badge variant="info" className="mb-1">
                        {ACTIVITY_LABELS[act.activity_type] ?? act.activity_type}
                      </Badge>
                      <h2 className="text-base font-bold text-gray-900">{act.title}</h2>
                    </div>
                    {act.estimated_fee ? (
                      <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200 shrink-0">
                        {act.estimated_fee.toLocaleString('vi-VN')}đ
                      </span>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap gap-3 text-xs text-gray-600">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-[#0F3D2E]" />
                      {new Date(act.start_at).toLocaleString('vi-VN', {
                        weekday: 'short',
                        day: '2-digit',
                        month: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                    {act.venue_name && (
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="w-3.5 h-3.5 text-[#0F3D2E]" />
                        {act.venue_name}
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1 font-medium text-[#0F172A]">
                      <Users className="w-3.5 h-3.5 text-[#C9A227]" />
                      {goingCount}
                      {act.max_participants ? `/${act.max_participants}` : ''} tham gia
                      {waitlistCount > 0 ? ` • ${waitlistCount} dự bị` : ''}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 pt-1">
                    <Button
                      type="button"
                      variant={myStatus === 'going' ? 'default' : 'outline'}
                      disabled={savingId === act.id || (isFull && myStatus !== 'going')}
                      className={`min-h-[48px] text-xs font-semibold ${
                        myStatus === 'going' ? 'bg-[#0F3D2E] hover:bg-[#165B43] text-white' : ''
                      }`}
                      onClick={() => handleRsvp(act.id, 'going')}
                    >
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      {isFull && myStatus !== 'going' ? 'Đủ suất' : 'Tham gia'}
                    </Button>
                    <Button
                      type="button"
                      variant={myStatus === 'waitlist' ? 'default' : 'outline'}
                      disabled={savingId === act.id}
                      className={`min-h-[48px] text-xs font-semibold ${
                        myStatus === 'waitlist' ? 'bg-amber-500 hover:bg-amber-600 text-white' : ''
                      }`}
                      onClick={() => handleRsvp(act.id, 'waitlist')}
                    >
                      <Hourglass className="w-4 h-4 shrink-0" />
                      Dự bị
                    </Button>
                    <Button
                      type="button"
                      variant={myStatus === 'declined' ? 'default' : 'outline'}
                      disabled={savingId === act.id}
                      className={`min-h-[48px] text-xs font-semibold ${
                        myStatus === 'declined' ? 'bg-gray-600 hover:bg-gray-700 text-white' : ''
                      }`}
                      onClick={() => handleRsvp(act.id, 'declined')}
                    >
                      <XCircle className="w-4 h-4 shrink-0" />
                      Vắng
                    </Button>
                  </div>

                  {/* Điểm danh QR & Khóa buổi (v1.1) */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
                    {act.attendance_locked_at ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] px-2.5 py-1 text-xs font-semibold text-[#0F3D2E]">
                        <Lock className="w-3.5 h-3.5 text-[#C9A227]" />
                        Đã khóa điểm danh
                      </span>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setAttendanceMsg(null);
                          setQrInput('');
                          setCheckinModal({
                            activityId: act.id,
                            title: act.title,
                            qrToken: null,
                            isStaffMode: false,
                          });
                        }}
                        className="min-h-[44px] rounded-xl border-[#0F3D2E]/30 text-xs font-semibold text-[#0F3D2E] hover:bg-[#ECFDF5]"
                      >
                        <ScanLine className="w-3.5 h-3.5 mr-1" />
                        Check-in QR
                      </Button>
                    )}

                    <Link
                      href={`/clubs/${clubId}/water-matches?activityId=${act.id}&create=1`}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#C9A227]/50 bg-[#FEF3C7]/75 px-3 text-xs font-bold text-[#0F3D2E] hover:bg-[#FEF3C7]"
                    >
                      <CupSoda className="w-3.5 h-3.5 text-[#B45309]" />
                      <span>
                        Mở Kèo Nước
                        {waterStatsByActivity[act.id]?.total
                          ? ` (${waterStatsByActivity[act.id].total})`
                          : ''}
                      </span>
                    </Link>

                    {isStaff && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {!act.attendance_locked_at && (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={attendanceBusy}
                              onClick={() => void handleGenerateQr(act)}
                              className="min-h-[44px] rounded-xl text-xs font-semibold"
                            >
                              <QrCode className="w-3.5 h-3.5 mr-1 text-[#0F3D2E]" />
                              Tạo QR điểm danh
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              disabled={savingId === act.id}
                              onClick={() => void handleCloseAttendance(act.id)}
                              className="min-h-[44px] rounded-xl bg-[#0F3D2E] text-xs font-semibold text-white hover:bg-[#165B43]"
                            >
                              <Lock className="w-3.5 h-3.5 mr-1 text-[#C9A227]" />
                              Khóa điểm danh
                            </Button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Modal QR Điểm danh / Check-in */}
      {checkinModal && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 sm:p-4"
          onClick={() => setCheckinModal(null)}
        >
          <div
            className="w-full max-w-sm max-h-[90dvh] overflow-y-auto space-y-4 rounded-t-3xl sm:rounded-2xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#0F172A]">
                {checkinModal.isStaffMode ? 'Mã QR Điểm danh (30 phút)' : 'Check-in buổi chơi'}
              </h3>
              <button
                type="button"
                onClick={() => setCheckinModal(null)}
                aria-label="Đóng"
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-sm font-semibold text-[#0F3D2E]">{checkinModal.title}</p>

            {checkinModal.isStaffMode && checkinModal.qrToken ? (
              <div className="space-y-3 text-center">
                <img
                  src={`https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(checkinModal.qrToken)}`}
                  alt="QR Điểm danh"
                  className="mx-auto h-52 w-52 rounded-xl border bg-white p-2"
                />
                <div className="rounded-xl bg-[#ECFDF5] px-3 py-2 text-xs font-mono font-bold text-[#0F3D2E] break-all">
                  {checkinModal.qrToken}
                </div>
              </div>
            ) : (
              <form onSubmit={handleQrCheckInSubmit} className="space-y-3">
                <Input
                  value={qrInput}
                  onChange={(e) => setQrInput(e.target.value)}
                  placeholder="Nhập mã token QR từ BTC..."
                  required
                  className="h-11 rounded-xl"
                />
                <Button
                  type="submit"
                  disabled={attendanceBusy}
                  className="min-h-[46px] w-full rounded-xl bg-[#0F3D2E] text-sm font-bold text-white hover:bg-[#165B43]"
                >
                  {attendanceBusy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Xác nhận Check-in
                </Button>
              </form>
            )}

            {attendanceMsg && (
              <p className="text-center text-xs font-semibold text-[#0F3D2E]">{attendanceMsg}</p>
            )}
          </div>
        </div>
      )}

      {/* QR Quỹ nhóm Modal */}
      {showQrModal && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center sm:p-4"
          onClick={() => setShowQrModal(false)}
        >
          <div
            className="bg-white rounded-t-3xl sm:rounded-2xl max-w-sm w-full max-h-[90dvh] overflow-y-auto p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-[#0F172A] text-base">Đóng quỹ CLB</h3>
              <button
                type="button"
                onClick={() => setShowQrModal(false)}
                aria-label="Đóng"
                className="min-h-[44px] min-w-[44px] rounded-full hover:bg-slate-100 flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {!defaultChannel ? (
              <p className="text-sm text-gray-600">
                CLB chưa cấu hình QR Quỹ nhóm. Admin có thể thiết lập trong mục Quỹ CLB.
              </p>
            ) : (
              <div className="space-y-3 text-center">
                <p className="text-sm font-semibold text-[#0F3D2E]">{defaultChannel.label}</p>
                {defaultChannel.decoded_bank_bin && defaultChannel.decoded_account_no && (
                  <img
                    src={`https://img.vietqr.io/image/${defaultChannel.decoded_bank_bin}-${defaultChannel.decoded_account_no}-compact2.png?addInfo=${encodeURIComponent(`Quy ${clubName}`)}`}
                    alt="QR Đóng quỹ"
                    className="w-56 h-56 mx-auto rounded-xl border object-contain bg-white"
                  />
                )}
                {defaultChannel.account_holder_name && (
                  <p className="text-xs text-gray-600">
                    Chủ TK: <span className="font-semibold">{defaultChannel.account_holder_name}</span>
                  </p>
                )}
                {defaultChannel.momo_group_link && (
                  <a
                    href={defaultChannel.momo_group_link}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center justify-center w-full min-h-[48px] rounded-xl bg-[#A50064] text-white font-semibold text-sm hover:opacity-90"
                  >
                    Mở Quỹ Nhóm MoMo
                  </a>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {!loading && activities.length < 3 && (
        <SparseStateActionCard
          title="Gợi ý sinh hoạt CLB"
          actions={[
            ...(isStaff
              ? [
                  {
                    label: 'Tạo lịch đánh sân mới',
                    description: 'Mở điểm danh 3-5-7, giao lưu hoặc liên hoan CLB',
                    onClick: () => setShowCreate(true),
                    icon: <Plus className="w-4 h-4" />,
                    accent: 'primary' as const,
                  },
                ]
              : []),
              {
                label: 'Xem Tường nhà CLB',
                description: 'Rủ kèo đánh sân hoặc xem ảnh từ buổi tập gần nhất',
                href: `/clubs/${clubId}/feed`,
                icon: <Users className="w-4 h-4" />,
              },
            ]}
          />
        )}

      <VenueCheckinSheet
        open={venuePickerOpen}
        defaultCity="Đà Nẵng"
        selectedVenue={pickedVenue}
        onSelectVenue={(v) => {
          setPickedVenue(v);
          if (v) {
            const area = formatVenueAreaLabel(v.district, v.city);
            setVenue(area ? `${v.name} (${area})` : v.name);
          }
        }}
        onClose={() => setVenuePickerOpen(false)}
      />
    </div>
  );
}
