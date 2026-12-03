'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  Grid3X3,
  Tag,
  Trophy,
  Award,
  Star,
  CheckCircle2,
  XCircle,
  X,
  History,
  Plus,
  BarChart3,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { PersonalFormTab } from '@/components/profile/personal-form/PersonalFormTab';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import type { StoryItem } from '@/components/social/story-viewer-modal';

const StoryViewerModal = dynamic(
  () => import('@/components/social/story-viewer-modal').then((m) => m.StoryViewerModal),
  { ssr: false },
);
import { ClubHistoryPanel } from '@/components/profile/club-history-panel';
import { TrophyCabinetPanel } from '@/components/social/trophy-cabinet-panel';
import { SmartImage } from '@/components/ui/smart-image';
import { BADGE_RARITY_META, type BadgeRarity } from '@/lib/club-badges';

export interface ProfilePostGridItem {
  postId: string;
  content: string;
  createdAt: string;
  imageUrl: string | null;
  thumbnailUrl?: string | null;
}

export interface ProfileInviteItem {
  id: string;
  tournamentId: string;
  tournamentName: string;
  tournamentSlug: string;
  inviterName: string;
  message: string | null;
  status: string;
}

export interface RivalSummaryItem {
  id: string;
  opponentName: string;
  matchesPlayed: number;
  myWins: number;
  opponentWins: number;
}

export interface PartnerSummaryItem {
  id: string;
  partnerName: string;
  matchesTogether: number;
  winsTogether: number;
}

export interface LegacyTimelineItem {
  id: string;
  entryType: string;
  title: string;
  subtitle: string | null;
  occurredAt: string;
}

export function ProfileInstagramTabs({
  currentUserId,
  highlights,
  postGrid,
  taggedImages,
  careerRows,
  badges,
  invitations,
  rivals = [],
  partners = [],
  legacyTimeline = [],
  activeClubs = [],
}: {
  currentUserId: string;
  highlights: StoryItem[];
  postGrid: ProfilePostGridItem[];
  taggedImages: Array<{ id: string; url: string }>;
  careerRows: Array<{
    player_id: string;
    tournaments_played: number;
    matches_won: number;
    matches_played: number;
    win_rate: number;
    point_diff: number;
  }>;
  badges: Array<{
    id: string;
    name: string;
    icon: string;
    badge_group?: string;
    rarity?: string;
  }>;
  invitations: ProfileInviteItem[];
  rivals?: RivalSummaryItem[];
  partners?: PartnerSummaryItem[];
  legacyTimeline?: LegacyTimelineItem[];
  activeClubs?: Array<{ id: string; name: string; role: string }>;
}) {
  const supabase = createClient();
  const [activeTab, setActiveTab] = useState<'posts' | 'tagged' | 'achievements' | 'form' | 'club_history'>('posts');
  const [highlightIndex, setHighlightIndex] = useState<number | null>(null);
  const [selectedPost, setSelectedPost] = useState<ProfilePostGridItem | null>(null);
  const [inviteList, setInviteList] = useState(invitations);

  const handleDeclineInvite = async (invId: string) => {
    await supabase
      .from('tournament_invitations')
      .update({ status: 'declined', responded_at: new Date().toISOString() })
      .eq('id', invId);
    setInviteList((prev) => prev.filter((i) => i.id !== invId));
  };

  return (
    <div className="space-y-4">
      {/* Dải Tin nổi bật (Story Highlights) */}
      {highlights.length > 0 && (
        <div className="bg-white rounded-2xl border p-3 overflow-x-auto">
          <p className="text-xs font-bold text-gray-500 uppercase tracking-wide mb-2 flex items-center gap-1">
            <Star className="w-3.5 h-3.5 text-amber-500" />
            Tin nổi bật
          </p>
          <div className="flex gap-3">
            {highlights.map((hl, idx) => (
              <button
                key={hl.id}
                type="button"
                onClick={() => setHighlightIndex(idx)}
                className="flex flex-col items-center gap-1 shrink-0 w-16"
              >
                <div className="w-14 h-14 rounded-full p-0.5 border-2 border-amber-400 bg-gray-100 overflow-hidden">
                  {hl.signedUrl ? (
                    <img src={hl.signedUrl} alt="" className="w-full h-full rounded-full object-cover" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-amber-600 font-bold">
                      ★
                    </div>
                  )}
                </div>
                <span className="text-[11px] text-gray-700 font-medium truncate w-full text-center">
                  {hl.caption || 'Nổi bật'}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 1 Thanh 4 Tab duy nhất (1 dòng gọn, Nordic Pine) */}
      <div className="flex items-center justify-start gap-1 overflow-x-auto no-scrollbar whitespace-nowrap rounded-2xl border border-[#E5E7EB] bg-white px-1.5 py-1.5 shadow-sm">
        {[
          { key: 'posts', label: 'Bài viết', icon: Grid3X3 },
          { key: 'tagged', label: 'Được gắn thẻ', icon: Tag },
          {
            key: 'achievements',
            label: `Thành tích${inviteList.length > 0 ? ` (${inviteList.length})` : ''}`,
            icon: Trophy,
          },
          { key: 'form', label: 'Phong độ', icon: BarChart3 },
          { key: 'club_history', label: 'Lịch sử CLB', icon: History },
        ].map((t) => {
          const Icon = t.icon;
          const isActive = activeTab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setActiveTab(t.key as typeof activeTab)}
              className={`min-h-[44px] shrink-0 rounded-xl px-3 text-xs font-semibold flex items-center justify-start gap-1.5 transition sm:flex-1 sm:justify-center ${
                isActive
                  ? 'bg-[#0F3D2E] text-white shadow-sm'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-[#0F3D2E]'
              }`}
            >
              <Icon className={`w-3.5 h-3.5 shrink-0 ${isActive ? 'text-[#C9A227]' : ''}`} />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* Tab 1: Lưới ảnh 3 cột */}
      {activeTab === 'posts' && (
        postGrid.length === 0 ? (
          <Card className="border-[#E5E7EB]">
            <CardContent className="py-6 px-4 flex flex-col items-center gap-2.5 text-center">
              <p className="text-xs text-[#64748B]">
                Bạn chưa đăng khoảnh khắc nào lên Tường nhà CLB.
              </p>
              <Link
                href="/feed"
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#0F3D2E] px-3.5 text-xs font-semibold text-white hover:bg-[#165B43] transition"
              >
                <Plus className="w-3.5 h-3.5 text-[#C9A227]" />
                Đăng khoảnh khắc đầu tiên
              </Link>
            </CardContent>
          </Card>
        ) : (
          <div className="grid grid-cols-3 gap-1 sm:gap-2">
            {postGrid.map((item) => (
              <button
                key={item.postId}
                type="button"
                onClick={() => setSelectedPost(item)}
                className="aspect-square rounded-lg overflow-hidden bg-slate-100 border relative group"
              >
                {item.thumbnailUrl || item.imageUrl ? (
                  <SmartImage
                    thumbnailSrc={item.thumbnailUrl}
                    fullSrc={item.imageUrl}
                    aspectRatio="1/1"
                    alt=""
                    className="w-full h-full"
                  />
                ) : (
                  <div className="w-full h-full p-2 flex items-center justify-center bg-[#ECFDF5] text-[11px] text-[#0F172A] line-clamp-4 text-left">
                    {item.content}
                  </div>
                )}
              </button>
            ))}
          </div>
        )
      )}

      {/* Tab 2: Được gắn thẻ */}
      {activeTab === 'tagged' && (
        taggedImages.length === 0 ? (
          <Card className="border-[#E5E7EB]">
            <CardContent className="py-8 text-center text-xs text-[#64748B]">
              Chưa có ảnh nào gắn thẻ bạn.
            </CardContent>
          </Card>
        ) : (
          <div className="grid grid-cols-3 gap-1 sm:gap-2">
            {taggedImages.map((img) => (
              <div key={img.id} className="aspect-square rounded-lg overflow-hidden bg-slate-100 border">
                <SmartImage src={img.url} aspectRatio="1/1" alt="" className="w-full h-full" />
              </div>
            ))}
          </div>
        )
      )}

      {/* Tab 3: Thành tích & Lời mời giải */}
      {activeTab === 'achievements' && (
        <div className="space-y-4">
          {inviteList.length > 0 && (
            <Card className="border-[#0F3D2E]/25 bg-[#ECFDF5]/60">
              <CardContent className="p-4 space-y-3">
                <h3 className="text-sm font-bold text-[#0F3D2E]">
                  Lời mời tham gia giải đấu ({inviteList.length})
                </h3>
                {inviteList.map((inv) => (
                  <div key={inv.id} className="bg-white rounded-xl border p-3 space-y-2">
                    <div>
                      <p className="font-bold text-sm text-gray-900">{inv.tournamentName}</p>
                      <p className="text-xs text-gray-500">
                        Từ {inv.inviterName}
                        {inv.message ? ` • "${inv.message}"` : ''}
                      </p>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <Link href={`/register/${inv.tournamentSlug}`}>
                        <Button className="w-full min-h-[44px] bg-[#0F3D2E] hover:bg-[#165B43] text-xs">
                          <CheckCircle2 className="w-4 h-4" />
                          Xem & Đăng ký
                        </Button>
                      </Link>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => void handleDeclineInvite(inv.id)}
                        className="w-full min-h-[44px] text-xs text-gray-600"
                      >
                        <XCircle className="w-4 h-4" />
                        Từ chối
                      </Button>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          <Card>
            <CardContent className="p-4 space-y-3">
              <h3 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                <Trophy className="w-4 h-4 text-amber-500" />
                Thống kê Xuyên mùa
              </h3>
              {careerRows.length === 0 ? (
                <p className="text-sm text-gray-500">Chưa có thống kê trận đấu nào.</p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {careerRows.map((r) => (
                    <div key={r.player_id} className="p-3 rounded-xl border bg-gray-50">
                      <p className="text-xs text-gray-500">{r.tournaments_played} giải</p>
                      <p className="text-base font-bold text-gray-900">
                        {r.matches_won}/{r.matches_played} trận
                      </p>
                      <p className="text-xs font-semibold text-green-700">
                        Win {r.win_rate}% • {r.point_diff >= 0 ? `+${r.point_diff}` : r.point_diff}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-4 space-y-2">
              <h3 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                <Award className="w-4 h-4 text-purple-600" />
                Huy hiệu thành tích ({badges.length})
              </h3>
              {badges.length === 0 ? (
                <p className="text-sm text-gray-500">Chưa có huy hiệu nào.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {badges.map((b) => {
                    const rarityMeta =
                      BADGE_RARITY_META[(b.rarity as BadgeRarity) || 'common'] ??
                      BADGE_RARITY_META.common;
                    return (
                      <span
                        key={b.id}
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${rarityMeta.badgeClass}`}
                      >
                        <span>{b.icon}</span>
                        <span>{b.name}</span>
                      </span>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Rival & Partnership (tách rõ đối thủ vs đồng đội) */}
          <Card>
            <CardContent className="p-4 space-y-3">
              <h3 className="text-sm font-bold text-gray-900">Đối thủ (H2H) & Đồng đội ăn ý</h3>
              <p className="text-[11px] text-gray-500">
                Thống kê H2H tổng hợp từ các trận đấu đối đầu trực tiếp (bao gồm trận đôi), tách biệt với thành tích đánh cặp.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-xl border border-slate-200 p-3 space-y-1.5">
                  <p className="text-xs font-bold text-slate-800">⚔️ Đối thủ (H2H)</p>
                  {(rivals ?? []).length === 0 ? (
                    <p className="text-xs text-slate-400">Chưa có dữ liệu đối đầu.</p>
                  ) : (
                    (rivals ?? []).map((r) => (
                      <div key={r.id} className="flex justify-between text-xs">
                        <span className="truncate font-medium">{r.opponentName}</span>
                        <span className="font-bold text-[#0F3D2E] shrink-0">
                          {r.myWins} - {r.opponentWins}
                        </span>
                      </div>
                    ))
                  )}
                </div>
                <div className="rounded-xl border border-slate-200 p-3 space-y-1.5">
                  <p className="text-xs font-bold text-slate-800">🤝 Đồng đội ăn ý</p>
                  {(partners ?? []).length === 0 ? (
                    <p className="text-xs text-slate-400">Chưa có dữ liệu đánh cặp.</p>
                  ) : (
                    (partners ?? []).map((p) => (
                      <div key={p.id} className="flex justify-between text-xs">
                        <span className="truncate font-medium">{p.partnerName}</span>
                        <span className="font-bold text-emerald-600 shrink-0">
                          {p.winsTogether}/{p.matchesTogether} thắng
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Trophy Cabinet v1.2 (External Achievements & Club Award Grants) */}
          <TrophyCabinetPanel currentUserId={currentUserId} activeClubs={activeClubs} />

          {/* PickGo Legacy Timeline */}
          <Card>
            <CardContent className="p-4 space-y-2.5">
              <h3 className="text-sm font-bold text-gray-900">PickGo Legacy — Hành trình Sự nghiệp</h3>
              {(legacyTimeline ?? []).length === 0 ? (
                <p className="text-xs text-gray-500">Chưa có cột mốc sự nghiệp nào.</p>
              ) : (
                <div className="space-y-2 border-l-2 border-[#0F3D2E]/30 pl-3">
                  {(legacyTimeline ?? []).map((item) => (
                    <div key={item.id} className="text-xs">
                      <p className="font-bold text-slate-900">{item.title}</p>
                      {item.subtitle && <p className="text-slate-500">{item.subtitle}</p>}
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Tab 4: Phong độ cá nhân */}
      {activeTab === 'form' && (
        <PersonalFormTab targetUserId={currentUserId} isOwnProfile={true} />
      )}

      {/* Tab 5: Lịch sử CLB */}
      {activeTab === 'club_history' && (
        <ClubHistoryPanel activeClubs={activeClubs} />
      )}

      {highlightIndex !== null && highlights.length > 0 && (
        <StoryViewerModal
          stories={highlights}
          initialIndex={highlightIndex}
          currentUserId={currentUserId}
          onClose={() => setHighlightIndex(null)}
        />
      )}

      {selectedPost && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full overflow-hidden shadow-2xl">
            <div className="p-3 border-b flex items-center justify-between">
              <span className="text-xs text-gray-500">
                {new Date(selectedPost.createdAt).toLocaleString('vi-VN')}
              </span>
              <button type="button" onClick={() => setSelectedPost(null)}>
                <X className="w-5 h-5 text-gray-500" />
              </button>
            </div>
            {selectedPost.imageUrl && (
              <img src={selectedPost.imageUrl} alt="" className="w-full max-h-[60vh] object-contain bg-black" />
            )}
            <p className="p-4 text-sm text-gray-900 whitespace-pre-wrap">{selectedPost.content}</p>
          </div>
        </div>
      )}
    </div>
  );
}
