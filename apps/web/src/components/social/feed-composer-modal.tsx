'use client';

import { useEffect, useState } from 'react';
import {
  X,
  ImagePlus,
  MapPin,
  Trophy,
  Globe,
  Lock,
  Loader2,
  UserPlus,
  Handshake,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { formatClubPostErrorVi, isValidUuid } from '@/lib/social/club-post-share';
import {
  extractVideoThumbnailWebP,
  isVideoMediaFile,
  MAX_RAW_IMAGE_SIZE_BYTES,
  MAX_VIDEO_SIZE_BYTES,
  processImageForFeedOrStory,
} from '@/lib/media-client';
import { uploadMediaToR2 } from '@/lib/media/storage-adapter';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { ActiveClubSummary } from '@/components/clubs/active-club-context';
import { TargetClubSelector } from '@/components/social/target-club-selector';
import {
  MentionTextarea,
  type MentionMember,
  type MentionSelection,
} from '@/components/social/mention-textarea';

const FEELINGS = [
  '🔥 Đang cháy sân',
  '🏆 Vừa lụm cúp',
  '😄 Giao lưu vui vẻ',
  '🤝 Tìm Partner',
];

interface DraftMedia {
  id: string;
  file: File;
  previewUrl: string;
  isVideo: boolean;
  tags: Array<{ userId: string; displayName: string; posX: number; posY: number }>;
}

import {
  ChristmasFairyLights,
  FestiveSnowflakeBadge,
} from '@/components/festive/christmas-decorations';

export function FeedComposerModal({
  open,
  clubId,
  clubs,
  isStaff,
  members,
  initialMode = 'post',
  initialVisibility = 'club_only',
  onClose,
  onCreated,
  onClubPosted,
}: {
  open: boolean;
  clubId: string;
  clubs?: ActiveClubSummary[];
  isStaff: boolean;
  members: MentionMember[];
  initialMode?: 'post' | 'media' | 'invite';
  initialVisibility?: 'club_only' | 'public_community';
  onClose: () => void;
  onCreated: () => void | Promise<void>;
  onClubPosted?: (clubId: string) => void;
}) {
  const supabase = createClient();
  const [targetClubId, setTargetClubId] = useState(clubId);
  const [content, setContent] = useState('');
  const [mentions, setMentions] = useState<MentionSelection>({
    mentionedUserIds: [],
    isMentionAll: false,
  });
  const [feeling, setFeeling] = useState('');
  const [locationLabel, setLocationLabel] = useState('');
  const [visibility, setVisibility] = useState<'club_only' | 'public_community'>('club_only');
  const [postType, setPostType] = useState<'post' | 'tournament_invite' | 'partner_finder'>(
    initialMode === 'invite' ? 'tournament_invite' : 'post',
  );
  const [selectedTournamentId, setSelectedTournamentId] = useState('');
  const [tournaments, setTournaments] = useState<Array<{ id: string; name: string }>>([]);
  const [draftMedia, setDraftMedia] = useState<DraftMedia[]>([]);
  const [taggingMediaIdx, setTaggingMediaIdx] = useState<number | null>(null);
  const [pendingCoord, setPendingCoord] = useState<{ x: number; y: number } | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (open) {
      setTargetClubId(clubId);
      setVisibility(initialVisibility);
    }
  }, [open, clubId, initialVisibility]);

  useEffect(() => {
    if (!open || !targetClubId) return;
    setPostType(initialMode === 'invite' ? 'tournament_invite' : 'post');
    void supabase
      .from('tournaments')
      .select('id, name')
      .eq('club_id', targetClubId)
      .order('created_at', { ascending: false })
      .limit(15)
      .then(({ data }) => {
        setTournaments(data ?? []);
      });
  }, [open, targetClubId, initialMode, supabase]);

  if (!open) return null;

  const handleFilesSelected = (files: FileList) => {
    setErrorMsg('');
    const incoming = Array.from(files).slice(0, Math.max(0, 10 - draftMedia.length));
    const valid: DraftMedia[] = [];
    for (const file of incoming) {
      const video = isVideoMediaFile(file);
      if (video && file.size > MAX_VIDEO_SIZE_BYTES) {
        setErrorMsg(`Video "${file.name}" vượt quá giới hạn 20MB.`);
        continue;
      }
      if (!video && file.size > MAX_RAW_IMAGE_SIZE_BYTES) {
        setErrorMsg(`Ảnh gốc "${file.name}" vượt quá giới hạn 20MB.`);
        continue;
      }
      valid.push({
        id: Math.random().toString(36).slice(2, 9),
        file,
        previewUrl: URL.createObjectURL(file),
        isVideo: video,
        tags: [],
      });
    }
    if (valid.length > 0) {
      setDraftMedia((prev) => [...prev, ...valid]);
    }
  };

  const handleImageClickForTag = (
    idx: number,
    e: React.MouseEvent<HTMLDivElement>,
  ) => {
    if (draftMedia[idx]?.isVideo) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.round(((e.clientX - rect.left) / rect.width) * 100);
    const y = Math.round(((e.clientY - rect.top) / rect.height) * 100);
    setTaggingMediaIdx(idx);
    setPendingCoord({ x: Math.max(5, Math.min(95, x)), y: Math.max(5, Math.min(95, y)) });
  };

  const assignTagToMember = (member: MentionMember) => {
    if (taggingMediaIdx === null || !pendingCoord) return;
    setDraftMedia((prev) =>
      prev.map((m, i) =>
        i === taggingMediaIdx
          ? {
              ...m,
              tags: [
                ...m.tags.filter((t) => t.userId !== member.user_id),
                {
                  userId: member.user_id,
                  displayName: member.display_name,
                  posX: pendingCoord.x,
                  posY: pendingCoord.y,
                },
              ],
            }
          : m,
      ),
    );
    setPendingCoord(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValidUuid(targetClubId)) {
      setErrorMsg('Chưa chọn CLB đích. Vui lòng chọn một CLB bạn đang tham gia.');
      return;
    }
    if (!content.trim() && draftMedia.length === 0) {
      setErrorMsg('Hãy nhập nội dung hoặc chọn ảnh/video.');
      return;
    }

    setSubmitting(true);
    setErrorMsg('');
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error('Chưa đăng nhập.');

      const { data: createdPost, error: postErr } = await supabase
        .from('club_posts')
        .insert({
          club_id: targetClubId,
          author_user_id: user.id,
          post_type: postType,
          tournament_id: selectedTournamentId || null,
          content: content.trim() || '📸 Khoảnh khắc trên sân!',
          visibility,
          is_public: visibility === 'public_community',
          location_label: locationLabel.trim() || null,
          feeling_tag: feeling || null,
        })
        .select('id')
        .single();

      if (postErr || !createdPost) {
        throw new Error(formatClubPostErrorVi(postErr));
      }

      // Upload media & attach coordinate tags
      for (let i = 0; i < draftMedia.length; i++) {
        const item = draftMedia[i]!;
        const ts = `${Date.now()}-${i}`;
        let storagePath = '';
        let thumbnailPath: string | null = null;
        let durationSec: number | null = null;
        let aspectRatio = 1;

        if (item.isVideo) {
          const meta = await extractVideoThumbnailWebP(item.file);
          durationSec = meta.durationSec;
          aspectRatio = meta.aspectRatio;
          const ext = item.file.name.split('.').pop() || 'mp4';
          const [vidUp, thumbUp] = await Promise.all([
            uploadMediaToR2(item.file, {
              scope: 'club-media',
              folder: `${targetClubId}/feed`,
              clubId: targetClubId,
              fallbackPath: `${targetClubId}/feed/${user.id}-${ts}.${ext}`,
            }),
            uploadMediaToR2(meta.thumbnailBlob, {
              scope: 'club-media',
              folder: `${targetClubId}/feed`,
              clubId: targetClubId,
              suffix: 'thumb',
              fallbackPath: `${targetClubId}/feed/${user.id}-${ts}-thumb.webp`,
            }),
          ]);
          storagePath = vidUp.path;
          thumbnailPath = thumbUp.path;
        } else {
          const processed = await processImageForFeedOrStory(item.file);
          aspectRatio = processed.aspectRatio;
          const [imgUp, thumbUp] = await Promise.all([
            uploadMediaToR2(processed.blob, {
              scope: 'club-media',
              folder: `${targetClubId}/feed`,
              clubId: targetClubId,
              fallbackPath: `${targetClubId}/feed/${user.id}-${ts}.webp`,
            }),
            uploadMediaToR2(processed.thumbnailBlob, {
              scope: 'club-media',
              folder: `${targetClubId}/feed`,
              clubId: targetClubId,
              suffix: 'thumb',
              fallbackPath: `${targetClubId}/feed/${user.id}-${ts}-thumb.webp`,
            }),
          ]);
          storagePath = imgUp.path;
          thumbnailPath = thumbUp.path;
        }

        const { data: mediaRow } = await supabase
          .from('club_post_media')
          .insert({
            post_id: createdPost.id,
            club_id: targetClubId,
            storage_path: storagePath,
            media_type: item.isVideo ? 'video' : 'image',
            thumbnail_path: thumbnailPath,
            duration_sec: durationSec,
            aspect_ratio: aspectRatio,
            sort_order: i,
          })
          .select('id')
          .single();

        if (mediaRow && item.tags.length > 0) {
          await supabase.from('club_post_media_tags').insert(
            item.tags.map((tg) => ({
              media_id: mediaRow.id,
              club_id: targetClubId,
              tagged_user_id: tg.userId,
              pos_x: tg.posX,
              pos_y: tg.posY,
              tagged_by: user.id,
            })),
          );
        }
      }

      // Save @mentions
      const mentionRows: Array<{
        club_id: string;
        source_type: string;
        source_id: string;
        mentioned_user_id: string | null;
        is_mention_all: boolean;
        created_by: string;
      }> = [];
      if (mentions.isMentionAll && isStaff) {
        mentionRows.push({
          club_id: targetClubId,
          source_type: 'post',
          source_id: createdPost.id,
          mentioned_user_id: null,
          is_mention_all: true,
          created_by: user.id,
        });
      }
      for (const uid of mentions.mentionedUserIds) {
        mentionRows.push({
          club_id: targetClubId,
          source_type: 'post',
          source_id: createdPost.id,
          mentioned_user_id: uid,
          is_mention_all: false,
          created_by: user.id,
        });
      }
      if (mentionRows.length > 0) {
        await supabase.from('club_mentions').insert(mentionRows);
      }

      onClubPosted?.(targetClubId);

      setContent('');
      setDraftMedia([]);
      setFeeling('');
      setLocationLabel('');
      setSelectedTournamentId('');
      await onCreated();
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi đăng bài.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-t-3xl sm:rounded-2xl max-w-lg w-full max-h-[92dvh] flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="relative overflow-hidden zalo-header-gradient px-4 pt-4 pb-3 text-white flex items-center justify-between shrink-0 border-b border-[#C9A227]/35">
          <ChristmasFairyLights compact />
          <h3 className="relative z-10 font-bold text-base flex items-center gap-2">
            <FestiveSnowflakeBadge tone="onDark" />
            <span>Tạo bài viết mới</span>
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="relative z-10 min-w-[44px] min-h-[44px] rounded-full hover:bg-white/15 flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col">
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {clubs && clubs.length > 0 && (
            <TargetClubSelector
              clubs={clubs}
              targetClubId={targetClubId}
              onChangeTargetClubId={setTargetClubId}
            />
          )}
          {errorMsg && (
            <div className="rounded-xl bg-red-50 border border-red-200 p-2.5 text-xs text-red-700 font-medium">
              {errorMsg}
            </div>
          )}

          {/* Post Type Pills */}
          <div className="grid grid-cols-3 gap-1.5">
            {[
              { key: 'post', label: 'Khoảnh khắc', icon: ImagePlus },
              { key: 'tournament_invite', label: 'Mời giải đấu', icon: Trophy },
              { key: 'partner_finder', label: 'Tìm Partner', icon: Handshake },
            ].map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setPostType(t.key as typeof postType)}
                  className={`min-h-[44px] rounded-xl border text-xs font-semibold flex items-center justify-center gap-1 ${
                    postType === t.key
                      ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E]'
                      : 'text-gray-600'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  {t.label}
                </button>
              );
            })}
          </div>

          {postType === 'tournament_invite' && (
            <select
              value={selectedTournamentId}
              onChange={(e) => setSelectedTournamentId(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-gray-300 px-3 text-base bg-white"
            >
              <option value="">-- Chọn giải đấu đính kèm --</option>
              {tournaments.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          )}

          <MentionTextarea
            value={content}
            onChange={setContent}
            members={members}
            isStaff={isStaff}
            onMentionsChange={setMentions}
            rows={3}
            placeholder={
              postType === 'partner_finder'
                ? 'VD: Tìm partner Đôi Nam 5.5 đánh giải cuối tuần...'
                : 'Bạn đang ở sân nào? Chia sẻ khoảnh khắc... (gõ @ nhắc tên)'
            }
          />

          {/* Feelings */}
          <div className="flex flex-wrap gap-1.5">
            {FEELINGS.map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFeeling((cur) => (cur === f ? '' : f))}
                className={`min-h-[44px] px-3 py-1.5 rounded-full text-xs font-medium border ${
                  feeling === f
                    ? 'bg-amber-50 border-amber-400 text-amber-900'
                    : 'bg-gray-50 border-gray-200 text-gray-700'
                }`}
              >
                {f}
              </button>
            ))}
          </div>

          {/* Location check-in */}
          <div className="relative">
            <MapPin className="w-4 h-4 text-emerald-600 absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              value={locationLabel}
              onChange={(e) => setLocationLabel(e.target.value)}
              placeholder="Check-in sân bóng (VD: Sân 365 Pickleball)..."
              className="pl-9"
            />
          </div>

          {/* Media Picker + Coordinate Tagging */}
          <div className="space-y-2">
            <label className="inline-flex items-center gap-2 px-4 min-h-[44px] rounded-xl border border-dashed border-[#0F3D2E] bg-[#ECFDF5]/60 text-[#0F3D2E] text-xs font-semibold cursor-pointer">
              <ImagePlus className="w-4 h-4" />
              Thêm ảnh / video ≤ 15s ({draftMedia.length}/10)
              <input
                type="file"
                accept="image/*,video/*"
                multiple
                className="hidden"
                onChange={(e) => e.target.files && handleFilesSelected(e.target.files)}
              />
            </label>

            {draftMedia.length > 0 && (
              <div className="space-y-2">
                <p className="text-[11px] text-gray-500">
                  Mẹo: Chạm lên ảnh để gắn tag đồng đội đúng vị trí!
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {draftMedia.map((m, idx) => (
                    <div
                      key={m.id}
                      onClick={(e) => handleImageClickForTag(idx, e)}
                      className="relative aspect-square rounded-xl overflow-hidden bg-gray-100 border cursor-crosshair"
                    >
                      {m.isVideo ? (
                        <video src={m.previewUrl} className="w-full h-full object-cover" />
                      ) : (
                        <img src={m.previewUrl} alt="" className="w-full h-full object-cover" />
                      )}
                      {m.tags.map((tg) => (
                        <span
                          key={tg.userId}
                          style={{ left: `${tg.posX}%`, top: `${tg.posY}%` }}
                          className="absolute -translate-x-1/2 -translate-y-1/2 bg-black/75 text-white text-[10px] px-2 py-0.5 rounded-full font-semibold"
                        >
                          {tg.displayName}
                        </span>
                      ))}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDraftMedia((prev) => prev.filter((_, i) => i !== idx));
                        }}
                        className="absolute top-1 right-1 min-w-[44px] min-h-[44px] rounded-full bg-black/60 text-white flex items-center justify-center"
                        aria-label="Xóa ảnh"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Tag member picker popup */}
            {pendingCoord && (
              <div className="rounded-xl border border-[#0F3D2E]/20 bg-[#ECFDF5]/70 p-2.5 space-y-1.5 max-h-40 overflow-y-auto">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#0F3D2E] flex items-center gap-1">
                    <UserPlus className="w-3.5 h-3.5" />
                    Chọn đồng đội gắn thẻ tại ({pendingCoord.x}%, {pendingCoord.y}%):
                  </span>
                  <button
                    type="button"
                    onClick={() => setPendingCoord(null)}
                    className="min-h-[44px] px-2 text-xs text-slate-600 font-semibold"
                  >
                    Đóng
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {members.map((mem) => (
                    <button
                      key={mem.user_id}
                      type="button"
                      onClick={() => assignTagToMember(mem)}
                      className="min-h-[44px] px-3 py-1.5 rounded-full bg-white border text-xs font-medium hover:bg-[#ECFDF5]"
                    >
                      {mem.display_name}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Visibility */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setVisibility('club_only')}
              className={`min-h-[44px] rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 ${
                visibility === 'club_only' ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E]' : 'text-gray-600'
              }`}
            >
              <Lock className="w-3.5 h-3.5" />
              Chỉ thành viên CLB
            </button>
            <button
              type="button"
              onClick={() => setVisibility('public_community')}
              className={`min-h-[44px] rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 ${
                visibility === 'public_community'
                  ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E]'
                  : 'text-gray-600'
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              Cộng đồng mở
            </button>
          </div>
          </div>

          <div className="shrink-0 border-t border-slate-100 bg-white px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <Button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[48px] bg-[#0F3D2E] hover:bg-[#165B43] font-semibold"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              Đăng bài viết
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
