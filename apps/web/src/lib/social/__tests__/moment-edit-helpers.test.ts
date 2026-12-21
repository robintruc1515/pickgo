import { describe, expect, it } from 'vitest';
import {
  buildMediaSignature,
  collectRemovableStoragePaths,
  computeNewMentionTargets,
  hasPostEditChanges,
  reorderList,
} from '../moment-edit-helpers';

describe('moment-edit-helpers', () => {
  it('reorders media items immutably and guards out-of-bounds indices', () => {
    const items = ['a', 'b', 'c'];
    expect(reorderList(items, 0, 2)).toEqual(['b', 'c', 'a']);
    expect(reorderList(items, 2, 0)).toEqual(['c', 'a', 'b']);
    expect(items).toEqual(['a', 'b', 'c']);
    expect(reorderList(items, -1, 1)).toBe(items);
    expect(reorderList(items, 1, 5)).toBe(items);
    expect(reorderList(items, 1, 1)).toBe(items);
  });

  it('computes only newly added mention targets without duplicate notifications', () => {
    expect(computeNewMentionTargets(['u1', 'u2', 'u3', 'u3'], true, ['u1', 'u2'], false)).toEqual({
      newUserIds: ['u3'],
      shouldInsertMentionAll: true,
    });
    expect(computeNewMentionTargets(['u1'], true, ['u1'], true)).toEqual({
      newUserIds: [],
      shouldInsertMentionAll: false,
    });
  });

  it('collects deduplicated removable paths and excludes Google Drive / Google Photos originals', () => {
    const paths = collectRemovableStoragePaths([
      {
        storage_path: 'r2:club-media/c1/feed/1.webp',
        thumbnail_path: 'r2:club-media/c1/feed/1-thumb.webp',
      },
      {
        storage_path: 'r2:club-media/c1/feed/1.webp',
        thumbnail_path: null,
      },
      {
        storage_path: 'r2:club-media/memories/drive-thumb.webp',
        source_type: 'google_drive',
      },
      {
        storage_path: 'r2:club-media/memories/gphoto-thumb.webp',
        source_type: 'google_photos',
      },
      {
        storage_path: 'https://external.example/keep.jpg',
        thumbnail_path: null,
      },
    ]);
    expect(paths).toEqual([
      'r2:club-media/c1/feed/1.webp',
      'r2:club-media/c1/feed/1-thumb.webp',
    ]);
  });

  it('detects dirty state across content, feeling, visibility, media order and tags', () => {
    const baseSig = buildMediaSignature([
      { id: 'm1', tags: [{ tagged_user_id: 'u1', pos_x: 50, pos_y: 50 }] },
      { id: 'm2', tags: [] },
    ]);
    const initial = {
      content: 'Hello',
      feeling_tag: null,
      visibility: 'club_only',
      mediaSignature: baseSig,
    };

    expect(hasPostEditChanges(initial, { ...initial, content: '  Hello  ' })).toBe(false);
    expect(hasPostEditChanges(initial, { ...initial, content: 'Hello world' })).toBe(true);
    expect(hasPostEditChanges(initial, { ...initial, feeling_tag: '🔥 Đang cháy sân' })).toBe(true);
    expect(hasPostEditChanges(initial, { ...initial, visibility: 'public_community' })).toBe(true);

    const reorderedSig = buildMediaSignature([
      { id: 'm2', tags: [] },
      { id: 'm1', tags: [{ tagged_user_id: 'u1', pos_x: 50, pos_y: 50 }] },
    ]);
    expect(hasPostEditChanges(initial, { ...initial, mediaSignature: reorderedSig })).toBe(true);

    const retaggedSig = buildMediaSignature([
      { id: 'm1', tags: [{ tagged_user_id: 'u2', pos_x: 20, pos_y: 30 }] },
      { id: 'm2', tags: [] },
    ]);
    expect(hasPostEditChanges(initial, { ...initial, mediaSignature: retaggedSig })).toBe(true);
  });
});
