'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Award, Crown, Hand, Lock, Sparkles, Trophy } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { AvatarWithFrame, type AvatarFrameInfo } from '@/components/ui/avatar-with-frame';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

interface VisitorCabinetPayload {
  profile: {
    id: string;
    display_name: string;
    avatar_url: string | null;
    cover_url: string | null;
    bio: string | null;
    dominant_hand: string | null;
    play_style: string | null;
    trophy_cabinet_visibility: 'public' | 'club_only' | 'private';
  };
  equipped_frame: AvatarFrameInfo | null;
  featured_title: {
    id: string;
    name: string;
    rarity: string;
    icon_asset: string | null;
  } | null;
  can_view_cabinet: boolean;
  is_owner: boolean;
  is_super_admin?: boolean;
  shares_club: boolean;
  titles: Array<{
    id: string;
    scope_type: 'global' | 'club';
    club_id: string | null;
    club_name: string | null;
    awarded_at: string | null;
    reason: string | null;
    title_key: string;
    title_name: string;
    category: string;
    rarity: string;
    icon_asset: string | null;
  }>;
  grants: Array<{
    id: string;
    club_id: string;
    club_name: string;
    granted_at: string | null;
    note: string | null;
    award_name: string;
    award_type: string;
    event_name: string | null;
    result: string | null;
  }>;
}

export function VisitorTrophyProfile({
  targetUserId,
  backHref = '/feed',
  backLabel = 'Quay lại',
}: {
  targetUserId: string;
  backHref?: string;
  backLabel?: string;
}) {
  const supabase = createClient();
  const [data, setData] = useState<VisitorCabinetPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'global' | 'club'>('all');
  const [selectedTitle, setSelectedTitle] = useState<VisitorCabinetPayload['titles'][number] | null>(null);

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      const { data: res, error } = await supabase.rpc('get_visitor_trophy_cabinet', {
        p_target_user_id: targetUserId,
      });
      if (mounted) {
        if (error) setErrorMsg(error.message);
        setData((res as unknown as VisitorCabinetPayload | null) ?? null);
        setLoading(false);
      }
    };
    void load();
    return () => {
      mounted = false;
    };
  }, [targetUserId, supabase]);

  const filteredTitles = useMemo(() => {
    if (!data) return [];
    if (filter === 'all') return data.titles;
    return data.titles.filter((t) => t.scope_type === filter);
  }, [data, filter]);

  if (loading) {
    return (
      <div className="max-w-xl mx-auto py-12 text-center text-sm text-slate-500">
        Đang tải hồ sơ &amp; Tủ Cúp VĐV...
      </div>
    );
  }

  if (!data) {
    return (
      <div className="max-w-xl mx-auto py-12 text-center text-sm text-slate-500">
        {errorMsg ? `Không thể tải hồ sơ: ${errorMsg}` : 'Không tìm thấy hồ sơ VĐV.'}
      </div>
    );
  }

  const { profile, equipped_frame, featured_title, can_view_cabinet, titles, grants } = data;
  const pinnedShowcase = titles.slice(0, 4);

  return (
    <div className="max-w-xl mx-auto space-y-4 pb-10">
      <Link
        href={backHref}
        className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-[#0F3D2E]"
      >
        <ArrowLeft className="w-4 h-4" />
        {backLabel}
      </Link>

      {/* Profile Header Card — 16:9 Cover untouched + AvatarWithFrame */}
      <Card className="overflow-hidden border-[#E5E7EB]">
        <div className="aspect-[16/9] w-full overflow-hidden relative bg-gradient-to-br from-[#0F3D2E] to-[#165B43]">
          {profile.cover_url && (
            <img src={profile.cover_url} alt="Ảnh bìa" className="w-full h-full object-cover" />
          )}
        </div>
        <CardContent className="bg-white px-4 pb-4">
          <div className="relative z-10 -mt-11 mb-2.5 flex items-end justify-between">
            <AvatarWithFrame
              src={profile.avatar_url}
              name={profile.display_name}
              size="xl"
              frame={equipped_frame}
              className="ring-4 ring-white rounded-full shadow-md"
            />
            {featured_title && (
              <span className="inline-flex items-center gap-1 rounded-full border border-[#C9A227]/50 bg-[#FFFDF5] px-2.5 py-1 text-[11px] font-bold text-[#0F3D2E]">
                <Crown className="h-3.5 w-3.5 text-[#C9A227]" />
                {featured_title.icon_asset} {featured_title.name}
              </span>
            )}
          </div>

          <h1 className="text-xl font-extrabold text-[#0F172A]">{profile.display_name}</h1>
          {profile.bio && <p className="mt-1 text-sm text-slate-600">{profile.bio}</p>}

          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {profile.dominant_hand && (
              <Badge variant="info" className="text-xs">
                <Hand className="w-3 h-3 mr-1" />
                Tay {profile.dominant_hand === 'left' ? 'trái' : 'phải'}
              </Badge>
            )}
            {profile.play_style && (
              <Badge variant="success" className="text-xs">
                {profile.play_style}
              </Badge>
            )}
            {data.is_super_admin && !data.is_owner && (
              <Badge variant="purple" className="text-xs">
                Quyền Coder / Super Admin
              </Badge>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Trophy Cabinet (3-Tier Privacy Enforced) */}
      {!can_view_cabinet ? (
        <Card className="border-[#E5E7EB]">
          <CardContent className="p-6 text-center space-y-2">
            <Lock className="w-7 h-7 mx-auto text-slate-400" />
            <p className="text-sm font-bold text-[#0F172A]">Tủ Cúp đang ở chế độ giới hạn</p>
            <p className="text-xs text-slate-500">
              VĐV chỉ chia sẻ Tủ Cúp với thành viên cùng CLB hoặc chưa bật chế độ công khai.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {/* Kệ Tủ Cúp ghim 3-4 món */}
          {pinnedShowcase.length > 0 && (
            <Card className="border-[#C9A227]/40 bg-[#FFFDF5]">
              <CardContent className="p-4 space-y-2.5">
                <p className="text-xs font-bold uppercase tracking-wider text-[#0F3D2E] flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-[#C9A227]" />
                  Danh hiệu tiêu biểu
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {pinnedShowcase.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSelectedTitle(item)}
                      className="rounded-xl border border-[#C9A227]/30 bg-white p-2.5 text-center hover:border-[#0F3D2E] transition"
                    >
                      <div className="text-2xl">{item.icon_asset || '🏆'}</div>
                      <p className="mt-1 text-xs font-bold text-[#0F172A] truncate">{item.title_name}</p>
                      <p className="text-[10px] uppercase text-[#C9A227] font-semibold">{item.rarity}</p>
                    </button>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          {/* Bộ sưu tập đầy đủ + bộ lọc Tất cả / Global / CLB */}
          <Card className="border-[#E5E7EB]">
            <CardContent className="p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-[#0F172A] flex items-center gap-1.5">
                  <Award className="h-4 w-4 text-[#C9A227]" />
                  Bộ sưu tập Danh hiệu ({filteredTitles.length})
                </h2>
                <div className="flex gap-1">
                  {([
                    { id: 'all', label: 'Tất cả' },
                    { id: 'global', label: 'Global' },
                    { id: 'club', label: 'CLB' },
                  ] as const).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setFilter(tab.id)}
                      className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                        filter === tab.id ? 'bg-[#0F3D2E] text-white' : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              {filteredTitles.length === 0 ? (
                <p className="text-xs text-slate-500">Chưa có danh hiệu công khai nào.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {filteredTitles.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setSelectedTitle(t)}
                      className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 text-left hover:border-[#C9A227]"
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white text-lg shadow-sm">
                        {t.icon_asset || '🏅'}
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#0F172A] truncate">{t.title_name}</p>
                        <p className="text-[11px] text-slate-500 truncate">
                          {t.scope_type === 'global' ? 'Global PickGo' : t.club_name ?? 'CLB'} • {t.rarity}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              )}

              {grants.length > 0 && (
                <div className="pt-2 border-t border-slate-100 space-y-2">
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                    <Trophy className="h-3.5 w-3.5 text-[#C9A227]" />
                    Cup &amp; Huy chương CLB ({grants.length})
                  </p>
                  <div className="space-y-1.5">
                    {grants.map((g) => (
                      <div key={g.id} className="rounded-xl bg-slate-50 px-3 py-2 text-xs">
                        <p className="font-bold text-[#0F172A]">
                          {g.award_name} — {g.club_name}
                        </p>
                        {(g.event_name || g.note) && (
                          <p className="text-[11px] text-slate-500">
                            {g.event_name ? `${g.event_name}${g.result ? ` (${g.result})` : ''}` : g.note}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Detail Modal */}
      {selectedTitle && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
          onClick={() => setSelectedTitle(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white p-5 space-y-3 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#ECFDF5] text-2xl">
                {selectedTitle.icon_asset || '🏆'}
              </div>
              <div>
                <h3 className="text-base font-bold text-[#0F172A]">{selectedTitle.title_name}</h3>
                <p className="text-xs text-slate-500">
                  {selectedTitle.scope_type === 'global' ? 'Global PickGo' : selectedTitle.club_name ?? 'CLB'} •{' '}
                  {selectedTitle.rarity}
                </p>
              </div>
            </div>
            {selectedTitle.reason && <p className="text-sm text-slate-600">{selectedTitle.reason}</p>}
            {selectedTitle.awarded_at && (
              <p className="text-xs text-slate-400">
                Đạt ngày {new Date(selectedTitle.awarded_at).toLocaleDateString('vi-VN')}
              </p>
            )}
            <button
              type="button"
              onClick={() => setSelectedTitle(null)}
              className="w-full min-h-[40px] rounded-xl bg-[#0F3D2E] text-xs font-bold text-white"
            >
              Đóng
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
