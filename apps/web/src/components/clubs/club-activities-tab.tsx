'use client';

import { useState, useCallback, useEffect } from 'react';
import {
  CalendarCheck,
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
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';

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

  // Create form
  const [title, setTitle] = useState('');
  const [venue, setVenue] = useState('');
  const [startAt, setStartAt] = useState('');
  const [maxParticipants, setMaxParticipants] = useState('');
  const [estimatedFee, setEstimatedFee] = useState('');
  const [creating, setCreating] = useState(false);

  const loadData = useCallback(async () => {
    const [{ data: actRows }, { data: payRows }] = await Promise.all([
      supabase
        .from('club_activities')
        .select('id, activity_type, title, description, venue_name, start_at, max_participants, estimated_fee, status')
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
      const { data: rsvpRows } = await supabase
        .from('club_activity_rsvps')
        .select('activity_id, user_id, status')
        .in('activity_id', acts.map((a) => a.id));
      setRsvps((rsvpRows ?? []) as RsvpRow[]);
    } else {
      setRsvps([]);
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

  return (
    <div className="max-w-3xl mx-auto space-y-4">
      <div className="zalo-header-gradient rounded-2xl p-4 sm:p-5 text-white shadow-sm flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs text-blue-100 font-medium truncate">{clubName}</p>
          <h1 className="text-xl font-bold tracking-tight">Lịch sân & Điểm danh</h1>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="secondary"
            className="min-h-[48px] bg-white/15 text-white border border-white/30 hover:bg-white/25"
            onClick={() => setShowQrModal(true)}
          >
            <QrCode className="w-4 h-4" />
            QR Quỹ
          </Button>
          {isStaff && (
            <Button
              type="button"
              className="min-h-[48px] bg-white text-[#0F3D2E] hover:bg-blue-50 font-semibold"
              onClick={() => setShowCreate((v) => !v)}
            >
              <Plus className="w-4 h-4" />
              Tạo lịch
            </Button>
          )}
        </div>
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
                <Input
                  placeholder="Địa điểm sân"
                  value={venue}
                  onChange={(e) => setVenue(e.target.value)}
                />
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
                        <MapPin className="w-3.5 h-3.5 text-green-600" />
                        {act.venue_name}
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1 font-medium text-gray-800">
                      <Users className="w-3.5 h-3.5 text-purple-600" />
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
                        myStatus === 'going' ? 'bg-green-600 hover:bg-green-700 text-white' : ''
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
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* QR Quỹ nhóm Modal */}
      {showQrModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-gray-900 text-base">Đóng quỹ CLB</h3>
              <button
                type="button"
                onClick={() => setShowQrModal(false)}
                className="min-h-[40px] min-w-[40px] rounded-full hover:bg-gray-100 flex items-center justify-center"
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
    </div>
  );
}
