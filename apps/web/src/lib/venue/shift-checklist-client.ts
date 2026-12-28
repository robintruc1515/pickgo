// Client-side image compression + direct R2 upload helper for shift checklists.
// Resizes max edge to 1280px and encodes WebP (~80–150 KB) before posting to
// /api/venue/shift-checklist-upload. Zero Supabase createSignedUrl calls.

const MAX_EDGE_PX = 1280;
const WEBP_QUALITY = 0.8;

export async function compressChecklistPhotoToWebp(file: File): Promise<File> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return file;
  }

  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Không thể đọc ảnh đã chụp.'));
      el.src = bitmapUrl;
    });

    const scale = Math.min(1, MAX_EDGE_PX / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const targetW = Math.max(1, Math.round(img.naturalWidth * scale));
    const targetH = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/webp', WEBP_QUALITY),
    );
    if (!blob) {
      const fallbackBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', WEBP_QUALITY),
      );
      if (!fallbackBlob) return file;
      return new File([fallbackBlob], 'checklist.jpg', { type: 'image/jpeg' });
    }

    const outType = blob.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
    const outExt = outType === 'image/webp' ? 'webp' : 'jpg';
    return new File([blob], `checklist.${outExt}`, { type: outType });
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

export async function uploadShiftChecklistPhoto(params: {
  clubId: string;
  shiftId: string;
  rawFile: File;
}): Promise<string> {
  const compressed = await compressChecklistPhotoToWebp(params.rawFile);
  const fd = new FormData();
  fd.append('clubId', params.clubId);
  fd.append('shiftId', params.shiftId);
  fd.append('file', compressed);

  const res = await fetch('/api/venue/shift-checklist-upload', {
    method: 'POST',
    body: fd,
  });

  const payload = (await res.json().catch(() => ({}))) as { path?: string; error?: string };
  if (!res.ok || !payload.path) {
    throw new Error(payload.error || 'Tải ảnh lên thất bại, vui lòng thử lại.');
  }
  return payload.path;
}
