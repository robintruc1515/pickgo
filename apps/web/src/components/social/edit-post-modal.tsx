'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Globe,
  ImagePlus,
  Loader2,
  Lock,
  UserPlus,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { formatClubPostErrorVi } from '@/lib/social/club-post-share';
import { encodeMentionsInText } from '@/lib/social/mention-utils';
import {
  MAX_RAW_IMAGE_SIZE_BYTES,
  processImageForFeedOrStory,
} from '@/lib/media-client';
import {
  deleteMediaAsset,
  resolveClubMediaDisplayUrl,
  resolveMediaUrl,
  uploadMediaToR2,
} from '@/lib/media/storage-adapter';
import {
  buildMediaSignature,
  collectRemovableStoragePaths,
  computeNewMentionTargets,
  EDIT_FEELING_OPTIONS,
  hasPostEditChanges,
  MAX_POST_MEDIA_ITEMS,
  reorderList,
} from '@/lib/social/moment-edit-helpers';
import { Button } from '@/components/ui/button';
import {
  MentionTextarea,
  type MentionMember,
  type MentionSelection,
} from '@/components/social/mention-textarea';
import {
  ChristmasFairyLights,
  FestiveSnowflakeBadge,
} from '@/components/festive/christmas-decorations';

export interface EditablePostMediaTag {
  id?: string;
  tagged_user_id: string | null;
  display_name: string;
  pos_x: number;
  pos_y: number;
}

export interface EditablePostMediaItem {
  id: string;
  storage_path: string;
  thumbnail_path?: string | null;
  media_type: string;
  signedUrl?: string;
  thumbnailSignedUrl?: string;
  tags?: EditablePostMediaTag[];
}

export interface EditablePostInput {
  id: string;
  club_id: string;
  content: string;
  feeling_tag: string | null;
  visibility: string;
  media: EditablePostMediaItem[];
}

export interface EditedPostSavedPatch {
  content: string;
  feeling_tag: string | null;
  visibility: string;
  edited_at: string;
  media: EditablePostMediaItem[];
}

interface DraftEditMedia {
  id: string;
  isNew: boolean;
  file?: File;
  previewUrl: string;
  storage_path: string;
  thumbnail_path: string | null;
  media_type: string;
  signedUrl?: string;
  thumbnailSignedUrl?: string;
  tags: EditablePostMediaTag[];
}

export function EditPostModal({
  open,
  post,
  members,
  isStaff,
  onClose,
  onSaved,
}: {
  open: boolean;
  post: EditablePostInput;
  members: MentionMember[];
  isStaff: boolean;
  onClose: () => void;
  onSaved: (patch: EditedPostSavedPatch) => void;
}) {
  const supabase = createClient();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [content, setContent] = useState(post.content);
  const [feeling, setFeeling] = useState(post.feeling_tag ?? '');
  const [visibility, setVisibility] = useState<'club_only' | 'public_community'>(
    post.visibility === 'public_community' ? 'public_community' : 'club_only',
  );
  const [mentions, setMentions] = useState<MentionSelection>({
    mentionedUserIds: [],
    isMentionAll: false,
    mentionedUsers: [],
  });

  const [mediaItems, setMediaItems] = useState<DraftEditMedia[]>([]);
  const [removedOriginalMedia, setRemovedOriginalMedia] = useState<EditablePostMediaItem[]>([]);
  const [taggingMediaIdx, setTaggingMediaIdx] = useState<number | null>(null);
  const [pendingCoord, setPendingCoord] = useState<{ x: number; y: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Store initial snapshot for dirty checking
  const [initialSnapshot, setInitialSnapshot] = useState({
    content: '',
    feeling_tag: null as string | null,
    visibility: 'club_only',
    mediaSignature: '',
  });

  useEffect(() => {
    if (!open) return;
    const initVisibility: 'club_only' | 'public_community' =
      post.visibility === 'public_community' ? 'public_community' : 'club_only';
    const mapped: DraftEditMedia[] = (post.media ?? []).map((m) => ({
      id: m.id,
      isNew: false,
      previewUrl:
        m.thumbnailSignedUrl ||
        m.signedUrl ||
        resolveMediaUrl(m.thumbnail_path || m.storage_path, 'club-media') ||
        '',
      storage_path: m.storage_path,
      thumbnail_path: m.thumbnail_path ?? null,
      media_type: m.media_type,
      signedUrl: m.signedUrl,
      thumbnailSignedUrl: m.thumbnailSignedUrl,
      tags: (m.tags ?? []).map((t) => ({ ...t })),
    }));

    setContent(post.content);
    setFeeling(post.feeling_tag ?? '');
    setVisibility(initVisibility);
    setMentions({ mentionedUserIds: [], isMentionAll: false, mentionedUsers: [] });
    setMediaItems(mapped);
    setRemovedOriginalMedia([]);
    setTaggingMediaIdx(null);
    setPendingCoord(null);
    setErrorMsg('');
    setInitialSnapshot({
      content: post.content,
      feeling_tag: post.feeling_tag ?? null,
      visibility: initVisibility,
      mediaSignature: buildMediaSignature(mapped),
    });

    // Hydrate any missing preview URLs for legacy club-media photos (e.g. opened from /profile)
    for (const item of mapped) {
      if (!item.previewUrl && item.storage_path) {
        const targetPath = item.thumbnail_path || item.storage_path;
        void resolveClubMediaDisplayUrl(supabase, targetPath, 3600).then((url) => {
          if (!url) return;
          setMediaItems((prev) =>
            prev.map((p) => (p.id === item.id && !p.previewUrl ? { ...p, previewUrl: url } : p)),
          );
        });
      }
    }
  }, [open, post, supabase]);

  // Revoke object URLs created for newly picked images when closing
  useEffect(() => {
    return () => {
      for (const m of mediaItems) {
        if (m.isNew && m.previewUrl.startsWith('blob:')) {
          URL.revokeObjectURL(m.previewUrl);
        }
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const currentMediaSig = useMemo(() => buildMediaSignature(mediaItems), [mediaItems]);

  const hasChanges = useMemo(
    () =>
      hasPostEditChanges(initialSnapshot, {
        content,
        feeling_tag: feeling || null,
        visibility,
        mediaSignature: currentMediaSig,
      }),
    [initialSnapshot, content, feeling, visibility, currentMediaSig],
  );

  if (!open) return null;

  const handlePickFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;

    const remainingSlots = MAX_POST_MEDIA_ITEMS - mediaItems.length;
    if (remainingSlots <= 0) {
      setErrorMsg(`Mỗi bài viết tối đa ${MAX_POST_MEDIA_ITEMS} ảnh.`);
      return;
    }

    const validFiles: DraftEditMedia[] = [];
    for (const file of files.slice(0, remainingSlots)) {
      if (!file.type.startsWith('image/')) {
        setErrorMsg('Chỉ hỗ trợ thêm ảnh (JPG, PNG, WebP).');
        continue;
      }
      if (file.size > MAX_RAW_IMAGE_SIZE_BYTES) {
        setErrorMsg(`Ảnh "${file.name}" quá lớn (tối đa 10MB).`);
        continue;
      }
      validFiles.push({
        id: `new-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        isNew: true,
        file,
        previewUrl: URL.createObjectURL(file),
        storage_path: '',
        thumbnail_path: null,
        media_type: 'image',
        tags: [],
      });
    }

    if (validFiles.length > 0) {
      setErrorMsg('');
      setMediaItems((prev) => [...prev, ...validFiles]);
    }
  };

  const handleRemoveMedia = (idx: number) => {
    const target = mediaItems[idx];
    if (!target) return;
    if (target.isNew && target.previewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(target.previewUrl);
    } else if (!target.isNew) {
      setRemovedOriginalMedia((prev) => [
        ...prev,
        {
          id: target.id,
          storage_path: target.storage_path,
          thumbnail_path: target.thumbnail_path,
          media_type: target.media_type,
        },
      ]);
    }
    setMediaItems((prev) => prev.filter((_, i) => i !== idx));
    if (taggingMediaIdx === idx) {
      setTaggingMediaIdx(null);
      setPendingCoord(null);
    }
  };

  const handleMoveMedia = (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= mediaItems.length) return;
    setMediaItems((prev) => reorderList(prev, idx, nextIdx));
    if (taggingMediaIdx === idx) setTaggingMediaIdx(nextIdx);
  };

  const handleTagClickOnImage = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(5, Math.min(95, ((e.clientX - rect.left) / rect.width) * 100));
    const y = Math.max(5, Math.min(95, ((e.clientY - rect.top) / rect.height) * 100));
    setPendingCoord({ x, y });
  };

  const handleAddCoordinateTag = (member: MentionMember) => {
    if (taggingMediaIdx === null || !pendingCoord) return;
    setMediaItems((prev) =>
      prev.map((m, idx) =>
        idx === taggingMediaIdx
          ? {
              ...m,
              tags: [
                ...m.tags.filter((t) => t.tagged_user_id !== member.user_id),
                {
                  tagged_user_id: member.user_id,
                  display_name: member.display_name,
                  pos_x: pendingCoord.x,
                  pos_y: pendingCoord.y,
                },
              ],
            }
          : m,
      ),
    );
    setPendingCoord(null);
  };

  const handleRemoveCoordinateTag = (mediaIdx: number, taggedUserId: string | null) => {
    setMediaItems((prev) =>
      prev.map((m, idx) =>
        idx === mediaIdx
          ? { ...m, tags: m.tags.filter((t) => t.tagged_user_id !== taggedUserId) }
          : m,
      ),
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasChanges || saving) return;

    const trimmedContent = content.trim();
    if (!trimmedContent && mediaItems.length === 0) {
      setErrorMsg('Bài viết cần có nội dung chữ hoặc ít nhất 1 ảnh.');
      return;
    }

    setSaving(true);
    setErrorMsg('');
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error('Phiên đăng nhập đã hết hạn.');

      const { encodedText, activeUserIds, isMentionAll } = encodeMentionsInText(
        trimmedContent,
        mentions.mentionedUsers ?? [],
      );
      const editedAt = new Date().toISOString();

      // 1. Upload any newly added images (full <=1440px q=0.85 + thumb 640px q=0.80) to R2
      const uploadedNewMeta = new Map<
        string,
        {
          storagePath: string;
          thumbnailPath: string;
          publicUrl: string;
          thumbPublicUrl: string;
          aspectRatio: number;
        }
      >();
      for (const item of mediaItems) {
        if (!item.isNew || !item.file) continue;
        const processed = await processImageForFeedOrStory(item.file);
        const [imgUp, thumbUp] = await Promise.all([
          uploadMediaToR2(processed.blob, {
            scope: 'club-media',
            folder: `${post.club_id}/feed`,
            clubId: post.club_id,
          }),
          uploadMediaToR2(processed.thumbnailBlob, {
            scope: 'club-media',
            folder: `${post.club_id}/feed`,
            clubId: post.club_id,
            suffix: 'thumb',
          }),
        ]);
        uploadedNewMeta.set(item.id, {
          storagePath: imgUp.path,
          thumbnailPath: thumbUp.path,
          publicUrl: imgUp.publicUrl,
          thumbPublicUrl: thumbUp.publicUrl,
          aspectRatio: processed.aspectRatio,
        });
      }

      // 2. Update parent club_posts row (never touches created_at, reactions, or comments)
      const { error: postErr } = await supabase
        .from('club_posts')
        .update({
          content: encodedText || '📸 Khoảnh khắc trên sân!',
          feeling_tag: feeling || null,
          visibility,
          is_public: visibility === 'public_community',
          edited_at: editedAt,
        })
        .eq('id', post.id);

      if (postErr) {
        throw new Error(formatClubPostErrorVi(postErr));
      }

      // 3. Delete removed club_post_media rows
      const removedIds = removedOriginalMedia.map((m) => m.id).filter(Boolean);
      if (removedIds.length > 0) {
        const { error: delErr } = await supabase
          .from('club_post_media')
          .delete()
          .in('id', removedIds);
        if (delErr) {
          throw new Error(`Không xóa được ảnh cũ: ${delErr.message}`);
        }
      }

      // 4. Insert newly added media & update sort_order for kept media, plus sync tags
      const finalMediaList: EditablePostMediaItem[] = [];
      for (let i = 0; i < mediaItems.length; i++) {
        const item = mediaItems[i]!;
        let finalMediaId = item.id;
        let finalStoragePath = item.storage_path;
        let finalThumbPath = item.thumbnail_path;
        let finalSignedUrl = item.signedUrl;
        let finalThumbSignedUrl = item.thumbnailSignedUrl;

        if (item.isNew) {
          const uploaded = uploadedNewMeta.get(item.id);
          if (!uploaded) continue;
          const { data: inserted, error: insErr } = await supabase
            .from('club_post_media')
            .insert({
              post_id: post.id,
              club_id: post.club_id,
              storage_path: uploaded.storagePath,
              thumbnail_path: uploaded.thumbnailPath,
              media_type: 'image',
              sort_order: i,
              aspect_ratio: uploaded.aspectRatio,
            })
            .select('id')
            .single();
          if (insErr || !inserted) {
            throw new Error(`Không lưu được ảnh mới: ${insErr?.message ?? 'unknown'}`);
          }
          finalMediaId = inserted.id;
          finalStoragePath = uploaded.storagePath;
          finalThumbPath = uploaded.thumbnailPath;
          finalSignedUrl = uploaded.publicUrl;
          finalThumbSignedUrl = uploaded.thumbPublicUrl;
        } else {
          await supabase
            .from('club_post_media')
            .update({ sort_order: i })
            .eq('id', item.id);
        }

        // Sync coordinate tags if modified for this item
        const originalItem = post.media.find((orig) => orig.id === item.id);
        const origTags = originalItem?.tags ?? [];
        const nextTags = item.tags ?? [];
        const origTagKey = origTags
          .map((t) => `${t.tagged_user_id ?? ''}:${Math.round(t.pos_x)}:${Math.round(t.pos_y)}`)
          .sort()
          .join(',');
        const nextTagKey = nextTags
          .map((t) => `${t.tagged_user_id ?? ''}:${Math.round(t.pos_x)}:${Math.round(t.pos_y)}`)
          .sort()
          .join(',');

        if (item.isNew || origTagKey !== nextTagKey) {
          if (!item.isNew) {
            await supabase.from('club_post_media_tags').delete().eq('media_id', finalMediaId);
          }
          const rowsToInsert = nextTags
            .filter((t) => Boolean(t.tagged_user_id))
            .map((t) => ({
              media_id: finalMediaId,
              club_id: post.club_id,
              tagged_user_id: t.tagged_user_id,
              pos_x: t.pos_x,
              pos_y: t.pos_y,
              tagged_by: user.id,
            }));
          if (rowsToInsert.length > 0) {
            await supabase.from('club_post_media_tags').insert(rowsToInsert);
          }
        }

        finalMediaList.push({
          id: finalMediaId,
          storage_path: finalStoragePath,
          thumbnail_path: finalThumbPath,
          media_type: item.media_type,
          signedUrl: finalSignedUrl,
          thumbnailSignedUrl: finalThumbSignedUrl,
          tags: nextTags,
        });
      }

      // 5. Insert only newly added @mentions (avoid duplicate notifications)
      if (activeUserIds.length > 0 || isMentionAll) {
        const { data: existingMentions } = await supabase
          .from('club_mentions')
          .select('mentioned_user_id, is_mention_all')
          .eq('source_type', 'post')
          .eq('source_id', post.id);

        const existingUserIds = (existingMentions ?? [])
          .map((m) => m.mentioned_user_id)
          .filter((x): x is string => Boolean(x));
        const existingMentionAll = (existingMentions ?? []).some((m) => m.is_mention_all);
        const { newUserIds, shouldInsertMentionAll } = computeNewMentionTargets(
          activeUserIds,
          isMentionAll,
          existingUserIds,
          existingMentionAll,
        );

        const mentionRows: Array<{
          club_id: string;
          source_type: string;
          source_id: string;
          mentioned_user_id: string | null;
          is_mention_all: boolean;
          created_by: string;
        }> = [];
        for (const uid of newUserIds) {
          if (uid === user.id) continue;
          mentionRows.push({
            club_id: post.club_id,
            source_type: 'post',
            source_id: post.id,
            mentioned_user_id: uid,
            is_mention_all: false,
            created_by: user.id,
          });
        }
        if (shouldInsertMentionAll) {
          mentionRows.push({
            club_id: post.club_id,
            source_type: 'post',
            source_id: post.id,
            mentioned_user_id: null,
            is_mention_all: true,
            created_by: user.id,
          });
        }
        if (mentionRows.length > 0) {
          await supabase.from('club_mentions').insert(mentionRows);
        }
      }

      // 6. Post-DB-commit storage cleanup (safe try/catch — never breaks save)
      const pathsToDelete = collectRemovableStoragePaths(removedOriginalMedia);
      if (pathsToDelete.length > 0) {
        await Promise.all(
          pathsToDelete.map((p) =>
            deleteMediaAsset(p, 'club-media').catch(() => {
              // Non-fatal orphan cleanup failure
            }),
          ),
        );
      }

      onSaved({
        content: encodedText || '📸 Khoảnh khắc trên sân!',
        feeling_tag: feeling || null,
        visibility,
        edited_at: editedAt,
        media: finalMediaList,
      });
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể lưu thay đổi.');
    } finally {
      setSaving(false);
    }
  };

  const taggingItem = taggingMediaIdx !== null ? mediaItems[taggingMediaIdx] ?? null : null;

  return (
    <div
      className="fixed inset-0 z-[95] bg-black/65 flex items-end sm:items-center justify-center sm:p-4 pt-[max(0.75rem,env(safe-area-inset-top))]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Chỉnh sửa bài viết"
    >
      <form
        onSubmit={handleSave}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[92vh] bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden flex flex-col"
      >
        <ChristmasFairyLights />

        {/* Header */}
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2 bg-[#0F3D2E] text-white shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <FestiveSnowflakeBadge />
            <h2 className="font-bold text-base truncate">Chỉnh sửa khoảnh khắc</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="min-w-[44px] min-h-[44px] rounded-full hover:bg-white/15 flex items-center justify-center shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {errorMsg && (
            <div className="rounded-xl bg-[#C81E3A]/10 border border-[#C81E3A]/30 px-3 py-2 text-xs font-semibold text-[#C81E3A]">
              {errorMsg}
            </div>
          )}

          {/* Visibility Toggle */}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setVisibility('club_only')}
              className={`flex-1 min-h-[44px] rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition ${
                visibility === 'club_only'
                  ? 'bg-[#0F3D2E] border-[#0F3D2E] text-white'
                  : 'bg-slate-50 border-slate-200 text-slate-700'
              }`}
            >
              <Lock className="w-4 h-4" /> Nội bộ CLB
            </button>
            <button
              type="button"
              onClick={() => setVisibility('public_community')}
              className={`flex-1 min-h-[44px] rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition ${
                visibility === 'public_community'
                  ? 'bg-[#0F3D2E] border-[#0F3D2E] text-white'
                  : 'bg-slate-50 border-slate-200 text-slate-700'
              }`}
            >
              <Globe className="w-4 h-4" /> Cộng đồng mở
            </button>
          </div>

          {/* Content textarea with @mention */}
          <div>
            <MentionTextarea
              variant="default"
              clubId={post.club_id}
              value={content}
              onChange={setContent}
              members={members}
              isStaff={isStaff}
              onMentionsChange={setMentions}
              placeholder="Cập nhật nội dung khoảnh khắc... (gõ @ để gắn thẻ đồng đội)"
            />
          </div>

          {/* Feeling selector */}
          <div className="space-y-1.5">
            <p className="text-xs font-bold text-slate-600">Cảm xúc</p>
            <div className="flex flex-wrap gap-1.5">
              {EDIT_FEELING_OPTIONS.map((f) => {
                const active = feeling === f;
                return (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setFeeling(active ? '' : f)}
                    className={`min-h-[38px] px-3 rounded-full text-xs font-semibold border transition ${
                      active
                        ? 'bg-[#C9A227]/20 border-[#C9A227] text-[#0F3D2E]'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {f}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Media grid & reorder */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-slate-700">
                Hình ảnh ({mediaItems.length}/{MAX_POST_MEDIA_ITEMS})
              </p>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                onChange={handlePickFiles}
                className="hidden"
              />
              {mediaItems.length < MAX_POST_MEDIA_ITEMS && (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[40px] px-3 rounded-xl bg-[#ECFDF5] border border-[#0F3D2E]/20 text-[#0F3D2E] text-xs font-bold inline-flex items-center gap-1.5 hover:bg-[#D1FAE5]"
                >
                  <ImagePlus className="w-4 h-4" /> Thêm ảnh
                </button>
              )}
            </div>

            {mediaItems.length > 0 && (
              <div className="grid grid-cols-2 gap-2.5">
                {mediaItems.map((m, idx) => (
                  <div
                    key={m.id}
                    className="relative rounded-2xl overflow-hidden border border-slate-200 bg-slate-100"
                  >
                    <div className="aspect-square relative">
                      {m.media_type === 'video' ? (
                        <video
                          src={m.signedUrl || m.previewUrl}
                          poster={m.thumbnailSignedUrl}
                          muted
                          playsInline
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img
                          src={m.previewUrl}
                          alt=""
                          className="w-full h-full object-cover"
                        />
                      )}

                      {idx === 0 && (
                        <span className="absolute top-2 left-2 rounded-full bg-[#0F3D2E]/90 text-[#FDE68A] text-[10px] font-bold px-2 py-0.5">
                          Ảnh bìa
                        </span>
                      )}

                      <button
                        type="button"
                        onClick={() => handleRemoveMedia(idx)}
                        aria-label="Gỡ ảnh"
                        className="absolute top-1.5 right-1.5 w-8 h-8 rounded-full bg-black/70 text-white flex items-center justify-center hover:bg-[#C81E3A]"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-1 p-1.5 bg-white border-t border-slate-100">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => handleMoveMedia(idx, -1)}
                          aria-label="Đưa sang trái"
                          className="w-8 h-8 rounded-lg border border-slate-200 flex items-center justify-center text-slate-700 disabled:opacity-30"
                        >
                          <ArrowLeft className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === mediaItems.length - 1}
                          onClick={() => handleMoveMedia(idx, 1)}
                          aria-label="Đưa sang phải"
                          className="w-8 h-8 rounded-lg border border-slate-200 flex items-center justify-center text-slate-700 disabled:opacity-30"
                        >
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {m.media_type !== 'video' && (
                        <button
                          type="button"
                          onClick={() => {
                            setTaggingMediaIdx(taggingMediaIdx === idx ? null : idx);
                            setPendingCoord(null);
                          }}
                          className={`min-h-[32px] px-2 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 ${
                            taggingMediaIdx === idx
                              ? 'bg-[#0F3D2E] text-white'
                              : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                          {m.tags.length > 0 ? m.tags.length : 'Tag'}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Inline coordinate tagger */}
            {taggingItem && taggingMediaIdx !== null && (
              <div className="rounded-2xl border border-[#0F3D2E]/25 bg-[#F2FBF6] p-3 space-y-2">
                <div className="flex items-center justify-between text-xs font-bold text-[#0F3D2E]">
                  <span>Chạm vào ảnh để gắn thẻ đồng đội</span>
                  <button
                    type="button"
                    onClick={() => {
                      setTaggingMediaIdx(null);
                      setPendingCoord(null);
                    }}
                    className="text-slate-500 hover:text-slate-800"
                  >
                    Xong
                  </button>
                </div>

                <div
                  className="relative w-full max-h-60 overflow-hidden rounded-xl bg-black cursor-crosshair"
                  onClick={handleTagClickOnImage}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={taggingItem.previewUrl}
                    alt=""
                    className="w-full max-h-60 object-contain mx-auto"
                  />
                  {taggingItem.tags.map((t) => (
                    <button
                      key={`${t.tagged_user_id}-${t.pos_x}-${t.pos_y}`}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleRemoveCoordinateTag(taggingMediaIdx, t.tagged_user_id);
                      }}
                      style={{ left: `${t.pos_x}%`, top: `${t.pos_y}%` }}
                      className="absolute -translate-x-1/2 -translate-y-1/2 bg-black/80 text-white text-[11px] font-semibold px-2 py-0.5 rounded-full flex items-center gap-1"
                    >
                      <span>{t.display_name}</span>
                      <X className="w-3 h-3" />
                    </button>
                  ))}
                  {pendingCoord && (
                    <span
                      style={{ left: `${pendingCoord.x}%`, top: `${pendingCoord.y}%` }}
                      className="absolute -translate-x-1/2 -translate-y-1/2 w-4 h-4 rounded-full bg-[#C9A227] border-2 border-white shadow"
                    />
                  )}
                </div>

                {pendingCoord && members.length > 0 && (
                  <div className="max-h-32 overflow-y-auto bg-white rounded-xl border border-slate-200 divide-y divide-slate-100">
                    {members.map((mem) => (
                      <button
                        key={mem.user_id}
                        type="button"
                        onClick={() => handleAddCoordinateTag(mem)}
                        className="w-full min-h-[40px] px-3 text-left text-xs font-semibold text-slate-800 hover:bg-[#ECFDF5]"
                      >
                        {mem.display_name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-slate-100 bg-white flex items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            className="flex-1 min-h-[48px] rounded-xl font-bold"
          >
            Hủy
          </Button>
          <Button
            type="submit"
            disabled={!hasChanges || (!content.trim() && mediaItems.length === 0) || saving}
            className="flex-[1.5] min-h-[48px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-bold"
          >
            {saving ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin mr-1.5" /> Đang lưu...
              </>
            ) : (
              'Lưu thay đổi'
            )}
          </Button>
        </div>
      </form>
    </div>
  );
}
