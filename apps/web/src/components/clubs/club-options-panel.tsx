'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  Users,
  Link2,
  Copy,
  RefreshCw,
  Shield,
  Save,
  Loader2,
  Check,
  Image as ImageIcon,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { buildPublicAppUrl } from '@/lib/app-url';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { UnifiedPageHeader } from '@/components/ui/unified-page-header';
import { ClubJoinPolicySwitch } from '@/components/clubs/club-join-policy-switch';
import {
  ClubGoogleMapsLocationPicker,
  type ClubGoogleMapsLocationSource,
  type ClubGoogleMapsLocationValue,
} from '@/components/clubs/club-google-maps-location-picker';

export type PermValue = 'all_members' | 'staff_only';

export interface ClubPermissions {
  edit_club_info: PermValue;
  send_messages: PermValue;
  pin_messages: PermValue;
  create_polls: PermValue;
  create_activities: PermValue;
  create_posts: PermValue;
  invite_members: PermValue;
}

const PERMISSION_ITEMS: Array<{ key: keyof ClubPermissions; label: string }> = [
  { key: 'edit_club_info', label: 'Sửa tên, ảnh & mô tả CLB' },
  { key: 'send_messages', label: 'Gửi tin nhắn trong nhóm chat' },
  { key: 'pin_messages', label: 'Ghim tin nhắn & bình chọn' },
  { key: 'create_polls', label: 'Tạo cuộc bình chọn mới' },
  { key: 'create_activities', label: 'Tạo lịch sinh hoạt sân' },
  { key: 'create_posts', label: 'Đăng bài lên Tường nhà CLB' },
  { key: 'invite_members', label: 'Mời thành viên mới' },
];

const WALLPAPER_PRESETS = [
  { label: 'Mặc định Zalo', value: '' },
  { label: 'Xanh Pickleball', value: 'linear-gradient(135deg, #dcfce7 0%, #e0f2fe 100%)' },
  { label: 'Xanh dương dịu', value: 'linear-gradient(135deg, #dbeafe 0%, #eff6ff 100%)' },
  { label: 'Vàng nắng sân', value: 'linear-gradient(135deg, #fef3c7 0%, #ecfccb 100%)' },
];

export function ClubOptionsPanel({
  club,
  myRole,
  pendingCount,
  activeCount,
}: {
  club: {
    id: string;
    name: string;
    description: string | null;
    logo_url: string | null;
    chat_wallpaper_url: string | null;
    invite_code: string | null;
    invite_link_enabled: boolean;
    require_member_approval: boolean;
    permissions: ClubPermissions;
    location_label?: string | null;
    region_city?: string | null;
    region_district?: string | null;
    home_venue_id?: string | null;
    home_venue_name?: string | null;
    home_maps_url?: string | null;
    lat?: number | null;
    lng?: number | null;
    location_source?: string | null;
  };
  myRole: 'owner' | 'admin' | 'member';
  pendingCount: number;
  activeCount: number;
}) {
  const supabase = createClient();
  const router = useRouter();
  const isOwner = myRole === 'owner';
  const isStaff = myRole === 'owner' || myRole === 'admin';
  const canEditInfo = isStaff || club.permissions.edit_club_info === 'all_members';

  const [name, setName] = useState(club.name);
  const [description, setDescription] = useState(club.description ?? '');
  const [wallpaper, setWallpaper] = useState(club.chat_wallpaper_url ?? '');
  const [inviteCode, setInviteCode] = useState(club.invite_code ?? '');
  const [inviteEnabled, setInviteEnabled] = useState(club.invite_link_enabled);
  const [requireApproval, setRequireApproval] = useState(club.require_member_approval);
  const [perms, setPerms] = useState<ClubPermissions>(club.permissions);
  const [location, setLocation] = useState<ClubGoogleMapsLocationValue>({
    regionCity: club.region_city ?? '',
    regionDistrict: club.region_district ?? '',
    locationLabel: club.location_label ?? '',
    homeVenueId: club.home_venue_id ?? null,
    homeVenueName: club.home_venue_name ?? '',
    homeMapsUrl: club.home_maps_url ?? '',
    lat: typeof club.lat === 'number' ? club.lat : null,
    lng: typeof club.lng === 'number' ? club.lng : null,
    locationSource:
      club.location_source === 'gps' ||
      club.location_source === 'google_maps' ||
      club.location_source === 'venue' ||
      club.location_source === 'region_centroid'
        ? (club.location_source as ClubGoogleMapsLocationSource)
        : 'manual',
  });

  const [saving, setSaving] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState('');

  const inviteUrl = inviteCode ? buildPublicAppUrl(`/join/${inviteCode}`) : '';

  const handleCopyInvite = async () => {
    if (!inviteCode || typeof navigator === 'undefined') return;
    await navigator.clipboard.writeText(inviteUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleRegenerateCode = async () => {
    setRegenerating(true);
    setNotice('');
    try {
      const { data, error } = await supabase.rpc('regenerate_club_invite_code', {
        p_club_id: club.id,
      });
      if (error) {
        setNotice(`Lỗi: ${error.message}`);
      } else if (data) {
        setInviteCode(data);
        setNotice('Đã tạo mã mời mới. Mã cũ không còn hiệu lực.');
      }
    } finally {
      setRegenerating(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setNotice('');
    try {
      const { error } = await supabase.rpc('update_club_settings', {
        p_club_id: club.id,
        p_name: canEditInfo ? name : null,
        p_description: canEditInfo ? description : null,
        p_chat_wallpaper_url: canEditInfo ? wallpaper : null,
        p_permissions: isStaff ? (perms as unknown as Record<string, string>) : null,
        p_invite_link_enabled: isStaff ? inviteEnabled : null,
        p_require_member_approval: null,
      });

      if (error) {
        setNotice(`Lỗi lưu cài đặt: ${error.message}`);
      } else {
        if (isStaff) {
          const { error: locErr } = await (
            supabase as unknown as {
              rpc: (
                fn: string,
                args: Record<string, unknown>,
              ) => Promise<{ error: { message: string } | null }>;
            }
          ).rpc('update_club_location', {
            p_club_id: club.id,
            p_region_city: location.regionCity.trim() || null,
            p_region_district: location.regionDistrict.trim() || null,
            p_location_label: location.locationLabel.trim() || null,
            p_home_venue_id: location.homeVenueId,
            p_home_venue_name: location.homeVenueName.trim() || null,
            p_home_maps_url: location.homeMapsUrl.trim() || null,
            p_lat: location.lat,
            p_lng: location.lng,
            p_location_source: location.locationSource,
          });
          if (locErr) {
            setNotice(`Đã lưu cài đặt nhưng lỗi lưu định vị CLB: ${locErr.message}`);
            return;
          }
        }
        setNotice('Đã lưu Tuỳ chọn, Định vị & Phân quyền CLB thành công!');
        router.refresh();
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-4 pb-8">
      <UnifiedPageHeader
        title="Tuỳ chọn & Cài đặt CLB"
        subtitle={club.name}
        backHref={`/clubs/${club.id}`}
      />

      {notice && (
        <div className="rounded-xl border border-[#0F3D2E]/20 bg-[#ECFDF5] px-4 py-3 text-sm font-medium text-[#0F3D2E]">
          {notice}
        </div>
      )}

      {/* Quick link: Quản lý thành viên */}
      <Link
        href={`/clubs/${club.id}/members`}
        className="flex items-center justify-between rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs hover:bg-slate-50 transition-colors"
      >
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-full bg-[#ECFDF5] text-[#0F3D2E] flex items-center justify-center">
            <Users className="w-5 h-5" />
          </div>
          <div>
            <p className="font-bold text-gray-900 text-sm">Quản lý thành viên ({activeCount})</p>
            <p className="text-xs text-gray-500">
              Xem tất cả, Trưởng/Phó nhóm, Đã chặn & Phê duyệt thành viên mới
            </p>
          </div>
        </div>
        {pendingCount > 0 && (
          <Badge variant="danger">{pendingCount} chờ duyệt</Badge>
        )}
      </Link>

      {/* Link mời & QR tham gia CLB */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base flex items-center gap-2">
            <Link2 className="w-4 h-4 text-[#0F3D2E]" />
            Link mời & QR tham gia CLB
          </CardTitle>
          <CardDescription>
            Chia sẻ link hoặc mã QR này vào nhóm Zalo để thành viên tham gia nhanh.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {inviteCode ? (
            <>
              <div className="flex items-center gap-2">
                <Input readOnly value={inviteUrl} className="text-xs bg-gray-50" />
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-[48px] shrink-0"
                  onClick={handleCopyInvite}
                >
                  {copied ? <Check className="w-4 h-4 text-green-600" /> : <Copy className="w-4 h-4" />}
                  {copied ? 'Đã chép' : 'Sao chép'}
                </Button>
              </div>
              {isStaff && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <label className="flex items-center gap-2 text-sm font-medium text-gray-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={inviteEnabled}
                      onChange={(e) => setInviteEnabled(e.target.checked)}
                      className="w-5 h-5 rounded accent-[#0F3D2E]"
                    />
                    Cho phép tham gia bằng Link nhóm
                  </label>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={regenerating}
                    onClick={handleRegenerateCode}
                    className="min-h-[44px]"
                  >
                    <RefreshCw className={`w-4 h-4 ${regenerating ? 'animate-spin' : ''}`} />
                    Tạo lại mã mới
                  </Button>
                </div>
              )}
            </>
          ) : isStaff ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-gray-500">Chưa có mã mời. Hãy lưu hoặc tạo lại mã mới.</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={regenerating}
                onClick={handleRegenerateCode}
                className="min-h-[44px]"
              >
                <RefreshCw className={`w-4 h-4 ${regenerating ? 'animate-spin' : ''}`} />
                Tạo lại mã mới
              </Button>
            </div>
          ) : !club.invite_link_enabled ? (
            <p className="text-xs text-gray-500">
              Link mời tham gia nhóm hiện đang tắt bởi Ban quản trị CLB.
            </p>
          ) : (
            <p className="text-xs text-gray-500">
              Chỉ Trưởng nhóm và Phó nhóm mới có quyền xem và chia sẻ link mời của CLB này.
            </p>
          )}
        </CardContent>
      </Card>

      <form onSubmit={handleSave} className="space-y-4">
        {/* Thông tin CLB & Hình nền chat */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base flex items-center gap-2">
              <ImageIcon className="w-4 h-4 text-[#0F3D2E]" />
              Thông tin CLB & Hình nền phòng chat
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div>
              <label className="text-xs font-semibold text-gray-600 block mb-1">Tên CLB</label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={!canEditInfo}
                required
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-gray-600 block mb-1">
                Mô tả / Nội quy CLB
              </label>
              <Textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                disabled={!canEditInfo}
                placeholder="VD: Đánh giao lưu tối 3-5-7 lúc 19h tại Sân Phú Thọ..."
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-gray-600 block mb-1.5">
                Hình nền phòng chat mặc định
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {WALLPAPER_PRESETS.map((wp) => (
                  <button
                    key={wp.label}
                    type="button"
                    disabled={!canEditInfo}
                    onClick={() => setWallpaper(wp.value)}
                    className={`min-h-[48px] rounded-xl border p-2 text-xs font-semibold transition ${
                      wallpaper === wp.value
                        ? 'border-[#0F3D2E] ring-2 ring-[#0F3D2E]/30 text-[#0F3D2E]'
                        : 'border-gray-200 text-gray-700'
                    }`}
                    style={wp.value ? { background: wp.value } : { background: '#E4EBF1' }}
                  >
                    {wp.label}
                  </button>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Định vị CLB */}
        <ClubGoogleMapsLocationPicker
          value={location}
          onChange={setLocation}
          disabled={!isStaff}
          showMissingWarning={true}
          title="Định vị sân sinh hoạt CLB bằng Google Maps"
        />

        {/* Cài đặt nhóm & Phân quyền chi tiết (Staff Only) */}
        {isStaff && (
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base flex items-center gap-2">
                <Shield className="w-4 h-4 text-[#0F3D2E]" />
                Cài đặt nhóm & Phân quyền chi tiết
              </CardTitle>
              <CardDescription>
                Kiểm soát cứng ở cả giao diện và tầng bảo mật RLS/RPC trên Supabase.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <ClubJoinPolicySwitch
                clubId={club.id}
                requireApproval={requireApproval}
                pendingCount={pendingCount}
                isOwner={isOwner}
                onUpdated={(nextVal, approvedCount) => {
                  setRequireApproval(nextVal);
                  setNotice(
                    nextVal
                      ? 'Đã bật chế độ Cần duyệt thành viên mới.'
                      : approvedCount > 0
                        ? `Đã mở Vào tự do và duyệt ${approvedCount} đơn đang chờ.`
                        : 'Đã bật chế độ Vào tự do cho thành viên mới.',
                  );
                  router.refresh();
                }}
                onError={(msg) => setNotice(msg)}
              />

              <div className="divide-y">
                {PERMISSION_ITEMS.map((item) => (
                  <div
                    key={item.key}
                    className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <span className="text-sm font-medium text-gray-800">{item.label}</span>
                    <div className="grid grid-cols-2 gap-1.5 sm:w-64 shrink-0">
                      <button
                        type="button"
                        onClick={() => setPerms((p) => ({ ...p, [item.key]: 'all_members' }))}
                        className={`min-h-[40px] px-2.5 rounded-lg text-xs font-semibold border ${
                          perms[item.key] === 'all_members'
                            ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                            : 'bg-white text-gray-600 border-gray-200'
                        }`}
                      >
                        Tất cả TV
                      </button>
                      <button
                        type="button"
                        onClick={() => setPerms((p) => ({ ...p, [item.key]: 'staff_only' }))}
                        className={`min-h-[40px] px-2.5 rounded-lg text-xs font-semibold border ${
                          perms[item.key] === 'staff_only'
                            ? 'bg-amber-600 text-white border-amber-600'
                            : 'bg-white text-gray-600 border-gray-200'
                        }`}
                      >
                        Trưởng & Phó
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        )}

        {(canEditInfo || isStaff) && (
          <Button
            type="submit"
            disabled={saving}
            className="w-full min-h-[52px] bg-[#0F3D2E] hover:bg-[#165B43] text-base font-semibold"
          >
            {saving ? <Loader2 className="w-5 h-5 animate-spin" /> : <Save className="w-5 h-5" />}
            Lưu thay đổi
          </Button>
        )}
      </form>
    </div>
  );
}
