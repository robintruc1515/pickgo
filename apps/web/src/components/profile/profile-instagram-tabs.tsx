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
  ChevronDown,
  ChevronUp,
  Pencil,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { PersonalFormTab } from '@/components/profile/personal-form/PersonalFormTab';
import { Button } from '@/components/ui/button';
import {
  HUB_CARD_CLASS,
  HUB_PILL_ACTIVE,
  HUB_PILL_BASE,
  HUB_PILL_INACTIVE,
  HUB_PILL_STRIP_CLASS,
} from '@/components/layout/hub-template';
import { cn } from '@/lib/utils';
import type { StoryItem } from '@/components/social/story-viewer-modal';

const StoryViewerModal = dynamic(
  () => import('@/components/social/story-viewer-modal').then((m) => m.StoryViewerModal),
  { ssr: false },
);
const TaggedTournamentPhotosStrip = dynamic(
  () =>
    import('@/components/profile/tagged-tournament-photos-strip').then(
      (m) => m.TaggedTournamentPhotosStrip,
    ),
  { ssr: false },
);
import { ClubHistoryPanel } from '@/components/profile/club-history-panel';
import { TrophyCabinetPanel } from '@/components/social/trophy-cabinet-panel';
import { SmartImage } from '@/components/ui/smart-image';
import { BADGE_RARITY_META, type BadgeRarity } from '@/lib/club-badges';
import {
  EditPostModal,
  type EditablePostMediaItem,
  type EditedPostSavedPatch,
} from '@/components/social/edit-post-modal';
import type { MentionMember } from '@/components/social/mention-textarea';

export interface ProfilePostGridItem {
  postId: string;
  clubId?: string;
  content: string;
  feelingTag?: string | null;
  visibility?: string;
  createdAt: string;
  editedAt?: string | null;
  imageUrl: string | null;
  thumbnailUrl?: string | null;
  media?: EditablePostMediaItem[];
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
  const [posts, setPosts] = useState<ProfilePostGridItem[]>(postGrid);
  const [selectedPost, setSelectedPost] = useState<ProfilePostGridItem | null>(null);
  const [editingPost, setEditingPost] = useState<ProfilePostGridItem | null>(null);
  const [editMembers, setEditMembers] = useState<MentionMember[]>([]);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [inviteList, setInviteList] = useState(invitations);
  const [showH2H, setShowH2H] = useState(false);

  const openEditProfilePost = async (item: ProfilePostGridItem) => {
    setEditingPost(item);
    if (item.clubId) {
      const { data } = await supabase
        .from('v_club_member_profiles')
        .select('user_id, display_name, avatar_url, role')
        .eq('club_id', item.clubId);
      setEditMembers(
        (data ?? []).map((m) => ({
          user_id: m.user_id,
          display_name: m.display_name || 'Thành viên',
          avatar_url: m.avatar_url,
          role: m.role,
        })),
      );
    }
  };

  const handleDeclineInvite = async (invId: string) => {
    await supabase
      .from('tournament_invitations')
      .update({ status: 'declined', responded_at: new Date().toISOString() })
      .eq('id', invId);
    setInviteList((prev) => prev.filter((i) => i.id !== invId));
  };

  return (
    <div>
      {/* Dải Tin nổi bật (Story Highlights) */}
      {highlights.length > 0 && (
        <div className="mt-0 md:mt-3 px-0">
          <div className={cn(HUB_CARD_CLASS, 'p-3.5 overflow-x-auto')}>
            <p className="text-[12px] font-bold text-slate-500 uppercase tracking-wide mb-2 flex items-center gap-1">
              <Star className="w-3.5 h-3.5 text-[#C9A227]" />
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
                  <div className="w-14 h-14 rounded-full p-0.5 border-2 border-[#C9A227] bg-slate-100 overflow-hidden">
                    {hl.signedUrl ? (
                      <img src={hl.signedUrl} alt="" className="w-full h-full rounded-full object-cover" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-[#C9A227] font-bold">
                        ★
                      </div>
                    )}
                  </div>
                  <span className="text-[12px] text-slate-700 font-medium truncate w-full text-center">
                    {hl.caption || 'Nổi bật'}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Unified Pill Tab Strip (khớp chuẩn /clubs & /tournaments, không cắt chữ trên 390px) */}
      <div className="w-full bg-white border-b border-slate-100 px-3 py-2.5 md:bg-transparent md:border-b-0 md:px-0 md:mt-4">
        <div className={HUB_PILL_STRIP_CLASS}>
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
                className={cn(
                  HUB_PILL_BASE,
                  isActive ? HUB_PILL_ACTIVE : HUB_PILL_INACTIVE,
                )}
              >
                <Icon className={cn('w-3.5 h-3.5 shrink-0', isActive ? 'text-[#C9A227]' : '')} />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Tab Contents Wrapper */}
      <div className="mt-0 md:mt-3 px-0 space-y-2 md:space-y-3">
        {/* Tab 1: Lưới ảnh 3 cột */}
        {activeTab === 'posts' && (
          posts.length === 0 ? (
            <div className={cn(HUB_CARD_CLASS, 'py-6 flex flex-col items-center gap-3 text-center')}>
              <p className="text-[13.5px] text-slate-600">
                🎄 Lưu giữ mùa Giáng sinh rực rỡ — Bạn chưa đăng khoảnh khắc nào lên Tường nhà CLB.
              </p>
              <Link
                href="/feed"
                className="inline-flex h-[44px] items-center gap-1.5 rounded-xl bg-[#0F3D2E] px-4 text-[14px] font-semibold text-white hover:bg-[#165B43] transition"
              >
                <Plus className="w-4 h-4 text-[#C9A227]" />
                Đăng khoảnh khắc đầu tiên
              </Link>
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-0.5 md:gap-2">
              {posts.map((item) => (
                <button
                  key={item.postId}
                  type="button"
                  onClick={() => setSelectedPost(item)}
                  className="aspect-square rounded-none md:rounded-2xl overflow-hidden bg-slate-100 md:border md:border-slate-200/80 relative group"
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
                    <div className="w-full h-full p-2.5 flex items-center justify-center bg-[#ECFDF5] text-[12px] text-[#0F172A] line-clamp-4 text-left">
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
          <div>
            <TaggedTournamentPhotosStrip targetUserId={currentUserId} title="Ảnh giải đấu có bạn" />
            {taggedImages.length === 0 ? (
              <div className={cn(HUB_CARD_CLASS, 'py-8 text-center text-[13.5px] text-slate-600')}>
                🎄 Chưa có ảnh kỷ niệm mùa lễ hội nào gắn thẻ bạn.
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-0.5 md:gap-2">
                {taggedImages.map((img) => (
                  <div key={img.id} className="aspect-square rounded-none md:rounded-2xl overflow-hidden bg-slate-100 md:border md:border-slate-200/80">
                    <SmartImage src={img.url} aspectRatio="1/1" alt="" className="w-full h-full" />
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Tab 3: Thành tích & Lời mời giải */}
        {activeTab === 'achievements' && (
          <div className="divide-y-[8px] divide-slate-100 md:divide-y-0 md:space-y-3">
            {inviteList.length > 0 && (
              <div className={cn(HUB_CARD_CLASS, 'border-[#0F3D2E]/25 bg-[#ECFDF5]/60 space-y-3')}>
                <h3 className="text-[15px] font-bold text-[#0F3D2E]">
                  Lời mời tham gia giải đấu ({inviteList.length})
                </h3>
                {inviteList.map((inv) => (
                  <div key={inv.id} className="bg-white rounded-2xl border border-slate-200/80 p-3.5 space-y-2.5">
                    <div>
                      <p className="font-bold text-[15px] text-[#0F172A]">{inv.tournamentName}</p>
                      <p className="text-[13px] text-slate-500">
                        Từ {inv.inviterName}
                        {inv.message ? ` • "${inv.message}"` : ''}
                      </p>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <Link href={`/register/${inv.tournamentSlug}`}>
                        <Button className="w-full h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-[13px] font-semibold">
                          <CheckCircle2 className="w-4 h-4" />
                          Xem &amp; Đăng ký
                        </Button>
                      </Link>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => void handleDeclineInvite(inv.id)}
                        className="w-full h-[44px] rounded-xl text-[13px] font-semibold text-slate-600"
                      >
                        <XCircle className="w-4 h-4" />
                        Từ chối
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className={cn(HUB_CARD_CLASS, 'space-y-3')}>
              <h3 className="text-[15px] font-bold text-[#0F172A] flex items-center gap-2">
                <Trophy className="w-4 h-4 text-[#C9A227]" />
                Thống kê Xuyên mùa
              </h3>
              {careerRows.length === 0 ? (
                <p className="text-[13.5px] text-slate-500">Chưa có thống kê trận đấu nào.</p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {careerRows.map((r) => (
                    <div key={r.player_id} className="p-3 rounded-2xl border border-slate-200/80 bg-[#F8FAFC] tabular-nums">
                      <p className="text-[13px] text-slate-500">{r.tournaments_played} giải</p>
                      <p className="text-base font-extrabold text-[#0F172A]">
                        {r.matches_won}/{r.matches_played} trận
                      </p>
                      <p className="text-[13px] font-semibold text-[#0F3D2E]">
                        Thắng {r.win_rate}% • {r.point_diff >= 0 ? `+${r.point_diff}` : r.point_diff}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className={cn(HUB_CARD_CLASS, 'space-y-2.5')}>
              <h3 className="text-[15px] font-bold text-[#0F172A] flex items-center gap-2">
                <Award className="w-4 h-4 text-[#C9A227]" />
                Huy hiệu thành tích ({badges.length})
              </h3>
              {badges.length === 0 ? (
                <p className="text-[13.5px] text-slate-500">Chưa có huy hiệu nào.</p>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  {badges.map((b) => {
                    const rarityMeta =
                      BADGE_RARITY_META[(b.rarity as BadgeRarity) || 'common'] ??
                      BADGE_RARITY_META.common;
                    return (
                      <span
                        key={b.id}
                        className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-[13px] font-semibold ${rarityMeta.badgeClass}`}
                      >
                        <span className="shrink-0">{b.icon}</span>
                        <span className="truncate">{b.name}</span>
                      </span>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Collapsible H2H & Partner (collapsed by default) */}
            <div className={cn(HUB_CARD_CLASS, 'space-y-2.5')}>
              <button
                type="button"
                onClick={() => setShowH2H((v) => !v)}
                aria-expanded={showH2H}
                className="flex w-full items-center justify-between gap-2 text-left"
              >
                <div className="min-w-0">
                  <h3 className="text-[15px] font-bold text-[#0F172A]">
                    Đối thủ (H2H) &amp; Đồng đội ăn ý
                  </h3>
                  <p className="text-[13px] text-slate-500">
                    {(rivals ?? []).length} đối thủ • {(partners ?? []).length} đồng đội
                  </p>
                </div>
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-[#0F3D2E]">
                  {showH2H ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                </span>
              </button>

              {showH2H && (
                <div className="pt-2 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="rounded-2xl border border-slate-200/80 bg-[#F8FAFC] p-3 space-y-1.5">
                    <p className="text-[13px] font-bold text-slate-800">⚔️ Đối thủ (H2H)</p>
                    {(rivals ?? []).length === 0 ? (
                      <p className="text-[13px] text-slate-400">Chưa có dữ liệu đối đầu.</p>
                    ) : (
                      (rivals ?? []).map((r) => (
                        <div key={r.id} className="flex justify-between text-[13px]">
                          <span className="truncate font-medium">{r.opponentName}</span>
                          <span className="font-bold text-[#0F3D2E] shrink-0 tabular-nums">
                            {r.myWins} - {r.opponentWins}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                  <div className="rounded-2xl border border-slate-200/80 bg-[#F8FAFC] p-3 space-y-1.5">
                    <p className="text-[13px] font-bold text-slate-800">🤝 Đồng đội ăn ý</p>
                    {(partners ?? []).length === 0 ? (
                      <p className="text-[13px] text-slate-400">Chưa có dữ liệu đánh cặp.</p>
                    ) : (
                      (partners ?? []).map((p) => (
                        <div key={p.id} className="flex justify-between text-[13px]">
                          <span className="truncate font-medium">{p.partnerName}</span>
                          <span className="font-bold text-[#0F3D2E] shrink-0 tabular-nums">
                            {p.winsTogether}/{p.matchesTogether} thắng
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Trophy Cabinet v1.2 */}
            <TrophyCabinetPanel currentUserId={currentUserId} activeClubs={activeClubs} />

            {/* PickGo Legacy Timeline */}
            <div className={cn(HUB_CARD_CLASS, 'space-y-2.5')}>
              <h3 className="text-[15px] font-bold text-[#0F172A]">
                PickGo Legacy — Hành trình Sự nghiệp
              </h3>
              {(legacyTimeline ?? []).length === 0 ? (
                <p className="text-[13.5px] text-slate-500">Chưa có cột mốc sự nghiệp nào.</p>
              ) : (
                <div className="space-y-2 border-l-2 border-[#0F3D2E]/30 pl-3">
                  {(legacyTimeline ?? []).map((item) => (
                    <div key={item.id} className="text-[13px]">
                      <p className="font-bold text-[#0F172A]">{item.title}</p>
                      {item.subtitle && <p className="text-slate-500">{item.subtitle}</p>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Tab 4: Phong độ cá nhân */}
        {activeTab === 'form' && (
          <div className="px-3 pt-2 md:p-0">
            <PersonalFormTab targetUserId={currentUserId} isOwnProfile={true} />
          </div>
        )}

        {/* Tab 5: Lịch sử CLB */}
        {activeTab === 'club_history' && (
          <div className="px-3 pt-2 md:p-0">
            <ClubHistoryPanel activeClubs={activeClubs} />
          </div>
        )}
      </div>

      {highlightIndex !== null && highlights.length > 0 && (
        <StoryViewerModal
          stories={highlights}
          initialIndex={highlightIndex}
          currentUserId={currentUserId}
          onClose={() => setHighlightIndex(null)}
        />
      )}

      {selectedPost && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          onClick={() => setSelectedPost(null)}
        >
          <div
            className="bg-white rounded-2xl max-w-md w-full overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-3 py-2 border-b flex items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-x-1.5 text-xs text-gray-500 min-w-0">
                <span>{new Date(selectedPost.createdAt).toLocaleString('vi-VN')}</span>
                {selectedPost.editedAt && (
                  <>
                    <span>•</span>
                    <span className="italic">Đã chỉnh sửa</span>
                  </>
                )}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {selectedPost.clubId && (
                  <button
                    type="button"
                    onClick={() => void openEditProfilePost(selectedPost)}
                    className="min-h-[36px] px-2.5 rounded-lg bg-[#ECFDF5] text-[#0F3D2E] text-xs font-bold inline-flex items-center gap-1 hover:bg-[#D1FAE5]"
                  >
                    <Pencil className="w-3.5 h-3.5" /> Chỉnh sửa
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedPost(null)}
                  aria-label="Đóng"
                  className="min-w-[36px] min-h-[36px] rounded-full hover:bg-gray-100 flex items-center justify-center"
                >
                  <X className="w-5 h-5 text-gray-500" />
                </button>
              </div>
            </div>
            {(selectedPost.imageUrl || selectedPost.thumbnailUrl) && (
              <SmartImage
                thumbnailSrc={selectedPost.thumbnailUrl}
                fullSrc={selectedPost.imageUrl}
                storageBucket="club-media"
                alt=""
                className="w-full max-h-[60vh] bg-black"
                imgClassName="w-full max-h-[60vh] object-contain"
              />
            )}
            <p className="p-4 text-sm text-gray-900 whitespace-pre-wrap">{selectedPost.content}</p>
          </div>
        </div>
      )}

      {editingPost && editingPost.clubId && (
        <EditPostModal
          open={Boolean(editingPost)}
          post={{
            id: editingPost.postId,
            club_id: editingPost.clubId,
            content: editingPost.content,
            feeling_tag: editingPost.feelingTag ?? null,
            visibility: editingPost.visibility ?? 'club_only',
            media: editingPost.media ?? [],
          }}
          members={editMembers}
          isStaff={activeClubs.some(
            (c) => c.id === editingPost.clubId && ['owner', 'admin'].includes(c.role),
          )}
          onClose={() => setEditingPost(null)}
          onSaved={(patch: EditedPostSavedPatch) => {
            const first = patch.media[0];
            const nextItem: ProfilePostGridItem = {
              ...editingPost,
              content: patch.content,
              feelingTag: patch.feeling_tag,
              visibility: patch.visibility,
              editedAt: patch.edited_at,
              media: patch.media,
              thumbnailUrl: first?.thumbnailSignedUrl ?? first?.signedUrl ?? null,
              imageUrl: first?.signedUrl ?? first?.thumbnailSignedUrl ?? null,
            };
            setPosts((prev) =>
              prev.map((p) => (p.postId === nextItem.postId ? nextItem : p)),
            );
            setSelectedPost(nextItem);
            setToastMsg('✓ Đã cập nhật khoảnh khắc');
            setTimeout(() => setToastMsg(null), 2600);
          }}
        />
      )}

      {toastMsg && (
        <div
          role="status"
          className="fixed bottom-20 left-1/2 -translate-x-1/2 z-[110] rounded-full bg-[#0F3D2E] text-white px-4 py-2.5 text-xs font-bold shadow-xl border border-[#C9A227]/50 whitespace-nowrap"
        >
          {toastMsg}
        </div>
      )}
    </div>
  );
}
