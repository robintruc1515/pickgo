'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Camera, CheckCircle2, Loader2, Sparkles, UserCheck } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { cropAndCompressProfileImage } from '@/lib/image-compress';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

interface GhostCandidate {
  id: string;
  club_id: string;
  name: string;
  clubName: string;
}

export default function OnboardingProfilePage() {
  const router = useRouter();
  const supabase = createClient();

  const [userId, setUserId] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState('');
  const [fullName, setFullName] = useState('');
  const [bio, setBio] = useState('');
  const [dominantHand, setDominantHand] = useState<'right' | 'left'>('right');
  const [playStyle, setPlayStyle] = useState('');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [coverUrl, setCoverUrl] = useState<string | null>(null);

  const [ghostCandidates, setGhostCandidates] = useState<GhostCandidate[]>([]);
  const [claimedIds, setClaimedIds] = useState<string[]>([]);
  const [uploading, setUploading] = useState<'avatar' | 'cover' | null>(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    const init = async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        router.push('/login');
        return;
      }
      setUserId(user.id);

      const { data: prof } = await supabase
        .from('profiles')
        .select('name, display_name, full_name, bio, avatar_url, cover_url, dominant_hand, play_style')
        .eq('id', user.id)
        .maybeSingle();

      if (prof) {
        setDisplayName(prof.display_name || prof.name || '');
        setFullName(prof.full_name || '');
        setBio(prof.bio || '');
        setAvatarUrl(prof.avatar_url || null);
        setCoverUrl(prof.cover_url || null);
        if (prof.dominant_hand === 'left' || prof.dominant_hand === 'right') {
          setDominantHand(prof.dominant_hand);
        }
        setPlayStyle(prof.play_style || '');
      }
    };
    void init();
  }, [supabase, router]);

  // Auto-suggest Ghost Players when typing display_name
  useEffect(() => {
    const q = displayName.trim();
    if (!userId || q.length < 2) {
      setGhostCandidates([]);
      return;
    }

    const timer = setTimeout(async () => {
      const { data: memberships } = await supabase
        .from('club_members')
        .select('club_id, clubs(name)')
        .eq('user_id', userId);

      const clubIds = (memberships ?? []).map((m) => m.club_id);
      if (clubIds.length === 0) return;

      const clubMap = new Map(
        (memberships ?? []).map((m) => [
          m.club_id,
          (m.clubs as unknown as { name: string } | null)?.name ?? 'CLB',
        ]),
      );

      const { data: players } = await supabase
        .from('players')
        .select('id, club_id, name')
        .in('club_id', clubIds)
        .is('profile_id', null)
        .ilike('name', `%${q}%`)
        .limit(5);

      setGhostCandidates(
        (players ?? []).map((p) => ({
          id: p.id,
          club_id: p.club_id,
          name: p.name,
          clubName: clubMap.get(p.club_id) ?? 'CLB',
        })),
      );
    }, 300);

    return () => clearTimeout(timer);
  }, [displayName, userId, supabase]);

  const handleImageSelect = async (mode: 'avatar' | 'cover', file: File) => {
    if (!userId) return;
    setUploading(mode);
    setMsg('');
    try {
      const webpBlob = await cropAndCompressProfileImage(file, mode);
      const path = `profiles/${userId}/${mode}-${Date.now()}.webp`;
      const { error: upErr } = await supabase.storage
        .from('public-assets')
        .upload(path, webpBlob, { contentType: 'image/webp', upsert: true });

      if (upErr) {
        setMsg(`Lỗi tải ảnh: ${upErr.message}`);
        return;
      }

      const { data } = supabase.storage.from('public-assets').getPublicUrl(path);
      if (mode === 'avatar') setAvatarUrl(data.publicUrl);
      else setCoverUrl(data.publicUrl);
    } finally {
      setUploading(null);
    }
  };

  const handleClaimGhost = async (candidate: GhostCandidate) => {
    const { error } = await supabase.rpc('claim_ghost_player_profile', {
      p_club_id: candidate.club_id,
      p_player_id: candidate.id,
    });
    if (error) {
      setMsg(`Không thể nhận hồ sơ VĐV: ${error.message}`);
    } else {
      setClaimedIds((prev) => [...prev, candidate.id]);
      setMsg(`Đã liên kết hồ sơ VĐV "${candidate.name}" (${candidate.clubName})!`);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userId || !displayName.trim()) return;
    setSaving(true);
    setMsg('');

    const { error } = await supabase
      .from('profiles')
      .update({
        name: displayName.trim(),
        display_name: displayName.trim(),
        full_name: fullName.trim() || null,
        bio: bio.trim() || null,
        avatar_url: avatarUrl,
        cover_url: coverUrl,
        dominant_hand: dominantHand,
        play_style: playStyle.trim() || null,
        onboarding_completed_at: new Date().toISOString(),
      })
      .eq('id', userId);

    setSaving(false);
    if (error) {
      setMsg(`Lỗi lưu hồ sơ: ${error.message}`);
    } else {
      router.push('/profile');
      router.refresh();
    }
  };

  return (
    <div className="max-w-xl mx-auto pb-12">
      <Card>
        <CardHeader>
          <CardTitle className="text-xl flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-green-600" />
            Thiết lập Hồ sơ Sân bóng
          </CardTitle>
          <CardDescription>
            Cài đặt nhanh trong 1 màn hình để đồng đội trong CLB dễ nhận ra bạn.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-5">
            {/* Cover 16:9 & Avatar 1:1 */}
            <div className="relative rounded-2xl overflow-hidden border bg-gray-100">
              <div className="aspect-video w-full bg-gradient-to-r from-green-700 to-emerald-500 relative">
                {coverUrl && (
                  <img src={coverUrl} alt="Ảnh bìa" className="w-full h-full object-cover" />
                )}
                <label className="absolute bottom-3 right-3 min-h-[44px] px-3 py-2 rounded-xl bg-black/60 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:bg-black/80">
                  <Camera className="w-4 h-4" />
                  {uploading === 'cover' ? 'Đang nén WebP...' : 'Đổi ảnh bìa (16:9)'}
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    disabled={uploading !== null}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleImageSelect('cover', f);
                    }}
                  />
                </label>
              </div>
              <div className="p-4 flex items-center gap-4 bg-white">
                <label className="relative w-20 h-20 rounded-full border-4 border-white shadow -mt-12 bg-green-100 overflow-hidden cursor-pointer shrink-0 flex items-center justify-center">
                  {avatarUrl ? (
                    <img src={avatarUrl} alt="Avatar" className="w-full h-full object-cover" />
                  ) : (
                    <span className="text-2xl font-bold text-green-700">
                      {displayName ? displayName.charAt(0).toUpperCase() : '?'}
                    </span>
                  )}
                  <span className="absolute inset-x-0 bottom-0 bg-black/60 text-white text-[10px] text-center py-0.5">
                    {uploading === 'avatar' ? '...' : 'Sửa'}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    disabled={uploading !== null}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleImageSelect('avatar', f);
                    }}
                  />
                </label>
                <div className="text-xs text-gray-500">
                  Ảnh đại diện (1:1, &le;100KB) &amp; Ảnh bìa (16:9, &le;300KB) tự cắt &amp; nén WebP.
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="display-name">Tên hiển thị sân bóng *</Label>
              <Input
                id="display-name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="VD: Minh Pickleball / Anh Tuấn"
                required
                className="min-h-[48px] text-base"
              />
            </div>

            {/* Ghost Player Auto-Suggestion */}
            {ghostCandidates.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 space-y-2">
                <p className="text-xs font-semibold text-amber-900">
                  Tìm thấy hồ sơ VĐV đã thi đấu trùng tên trong CLB của bạn:
                </p>
                {ghostCandidates.map((c) => {
                  const claimed = claimedIds.includes(c.id);
                  return (
                    <div
                      key={c.id}
                      className="flex items-center justify-between gap-2 bg-white rounded-lg p-2.5 border"
                    >
                      <div className="text-xs">
                        <span className="font-bold text-gray-900">{c.name}</span>
                        <span className="text-gray-500"> • {c.clubName}</span>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant={claimed ? 'outline' : 'default'}
                        disabled={claimed}
                        onClick={() => void handleClaimGhost(c)}
                        className="min-h-[40px]"
                      >
                        <UserCheck className="w-4 h-4" />
                        {claimed ? 'Đã nhận' : 'Nhận hồ sơ'}
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="full-name">Họ và tên đầy đủ</Label>
              <Input
                id="full-name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="VD: Nguyễn Văn Minh"
                className="min-h-[48px]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Tay thuận</Label>
                <select
                  value={dominantHand}
                  onChange={(e) => setDominantHand(e.target.value as 'right' | 'left')}
                  className="h-12 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm"
                >
                  <option value="right">Tay phải</option>
                  <option value="left">Tay trái</option>
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="play-style">Lối đánh</Label>
                <Input
                  id="play-style"
                  value={playStyle}
                  onChange={(e) => setPlayStyle(e.target.value)}
                  placeholder="VD: Bắt lưới, Drive, Dink"
                  className="min-h-[48px]"
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="bio">Giới thiệu ngắn</Label>
              <Textarea
                id="bio"
                rows={3}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="Sở thích, trình độ hoặc khung giờ hay ra sân..."
              />
            </div>

            {msg && (
              <div className="flex items-center gap-2 text-xs p-3 rounded-lg bg-green-50 border border-green-200 text-green-800">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                {msg}
              </div>
            )}

            <Button
              type="submit"
              disabled={saving || !displayName.trim()}
              className="w-full min-h-[48px] text-base font-bold"
            >
              {saving && <Loader2 className="w-5 h-5 animate-spin" />}
              Hoàn tất &amp; Lưu hồ sơ
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
