export const LONG_TERM_CACHE_CONTROL = '31536000';

async function encodeCanvasWebP(
  canvas: HTMLCanvasElement,
  initialQuality: number,
  maxBytes?: number,
): Promise<Blob> {
  const encode = (q: number) =>
    new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error('Không thể nén ảnh sang WebP'));
        },
        'image/webp',
        q,
      );
    });

  let q = initialQuality;
  let blob = await encode(q);
  if (maxBytes) {
    while (blob.size > maxBytes && q > 0.32) {
      q = Math.max(0.32, Number((q - 0.1).toFixed(2)));
      blob = await encode(q);
    }
  }
  return blob;
}

/**
 * Compress an image File to WebP in the browser before uploading to Supabase Storage.
 * Supports target max long edge, quality, and optional max byte size.
 */
export async function compressImageToWebP(
  file: File,
  maxEdge = 1440,
  quality = 0.8,
  maxBytes = 220 * 1024,
): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const longEdge = Math.max(bitmap.width, bitmap.height);
  const scale = longEdge > maxEdge ? maxEdge / longEdge : 1;
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    throw new Error('Canvas 2D không khả dụng');
  }

  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  return encodeCanvasWebP(canvas, quality, maxBytes);
}

/**
 * Generate both full (~180KB, <=1440px, q=0.80) and thumb (~30KB, <=480px, q=0.72) WebP blobs in one pass.
 */
export async function compressImageDualWebP(file: File): Promise<{
  fullBlob: Blob;
  thumbBlob: Blob;
  aspectRatio: number;
}> {
  const bitmap = await createImageBitmap(file);
  const aspectRatio = bitmap.height > 0 ? Number((bitmap.width / bitmap.height).toFixed(3)) : 1;
  const longEdge = Math.max(bitmap.width, bitmap.height);

  const renderScaled = (maxEdge: number) => {
    const scale = longEdge > maxEdge ? maxEdge / longEdge : 1;
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D không khả dụng');
    ctx.drawImage(bitmap, 0, 0, width, height);
    return canvas;
  };

  try {
    const fullCanvas = renderScaled(1440);
    const thumbCanvas = renderScaled(480);
    const [fullBlob, thumbBlob] = await Promise.all([
      encodeCanvasWebP(fullCanvas, 0.8, 220 * 1024),
      encodeCanvasWebP(thumbCanvas, 0.72, 45 * 1024),
    ]);
    return { fullBlob, thumbBlob, aspectRatio };
  } finally {
    bitmap.close();
  }
}

/**
 * Center-crop & compress an image to:
 * - avatar: 1:1 square 256x256 WebP (q=0.78, <= 45 KB)
 * - cover: 16:9 max width 1280px WebP (q=0.78, <= 160 KB)
 */
export async function cropAndCompressProfileImage(
  file: File,
  mode: 'avatar' | 'cover',
): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    throw new Error('Canvas 2D không khả dụng');
  }

  if (mode === 'avatar') {
    const size = Math.min(bitmap.width, bitmap.height);
    const sx = Math.floor((bitmap.width - size) / 2);
    const sy = Math.floor((bitmap.height - size) / 2);
    canvas.width = 256;
    canvas.height = 256;
    ctx.drawImage(bitmap, sx, sy, size, size, 0, 0, 256, 256);
  } else {
    const targetRatio = 16 / 9;
    let sw = bitmap.width;
    let sh = Math.round(sw / targetRatio);
    if (sh > bitmap.height) {
      sh = bitmap.height;
      sw = Math.round(sh * targetRatio);
    }
    const sx = Math.floor((bitmap.width - sw) / 2);
    const sy = Math.floor((bitmap.height - sh) / 2);
    const outW = Math.min(1280, sw);
    const outH = Math.round(outW / targetRatio);
    canvas.width = outW;
    canvas.height = outH;
    ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, outW, outH);
  }
  bitmap.close();

  const maxBytes = mode === 'avatar' ? 45 * 1024 : 160 * 1024;
  return encodeCanvasWebP(canvas, 0.78, maxBytes);
}

const ALLOWED_LOGO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

/**
 * Center-crop 1:1 square & compress Club Logo to 256x256 WebP (q=0.78, <= 45 KB).
 */
export async function cropAndCompressClubLogo(file: File): Promise<Blob> {
  if (!ALLOWED_LOGO_TYPES.has(file.type)) {
    throw new Error('Chỉ hỗ trợ ảnh định dạng JPEG, PNG hoặc WebP.');
  }

  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    throw new Error('Canvas 2D không khả dụng');
  }

  const size = Math.min(bitmap.width, bitmap.height);
  const sx = Math.floor((bitmap.width - size) / 2);
  const sy = Math.floor((bitmap.height - size) / 2);
  canvas.width = 256;
  canvas.height = 256;
  ctx.drawImage(bitmap, sx, sy, size, size, 0, 0, 256, 256);
  bitmap.close();

  return encodeCanvasWebP(canvas, 0.78, 45 * 1024);
}
