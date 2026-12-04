export const LONG_TERM_CACHE_CONTROL = '31536000';

export const FULL_IMAGE_MAX_WIDTH = 1440;
export const FULL_IMAGE_MAX_HEIGHT = 3200;
export const FULL_IMAGE_QUALITY = 0.85;
export const THUMB_IMAGE_MAX_WIDTH = 640;
export const THUMB_IMAGE_MAX_HEIGHT = 1600;
export const THUMB_IMAGE_QUALITY = 0.8;

/**
 * Compute target dimensions constrained by maxWidth & maxHeight without upscaling.
 * Preserves full width of vertical screenshots (e.g. 1170x2532) instead of crushing
 * by long edge alone.
 */
export function computeScaledDimensions(
  width: number,
  height: number,
  maxWidth: number,
  maxHeight: number,
): { width: number; height: number } {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  const scale = Math.min(1, maxWidth / safeW, maxHeight / safeH);
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
  };
}

async function encodeCanvasWebP(
  canvas: HTMLCanvasElement,
  initialQuality: number,
  maxBytes?: number,
  minQuality = 0.72,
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
    while (blob.size > maxBytes && q > minQuality) {
      q = Math.max(minQuality, Number((q - 0.05).toFixed(2)));
      blob = await encode(q);
    }
  }
  return blob;
}

/**
 * Compress an image File to WebP in the browser using width-first scaling so
 * tall screenshots retain crisp readable typography.
 */
export async function compressImageToWebP(
  file: File,
  maxWidth = FULL_IMAGE_MAX_WIDTH,
  quality = FULL_IMAGE_QUALITY,
  maxBytes = 420 * 1024,
  maxHeight = FULL_IMAGE_MAX_HEIGHT,
): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const { width, height } = computeScaledDimensions(
    bitmap.width,
    bitmap.height,
    maxWidth,
    maxHeight,
  );

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    throw new Error('Canvas 2D không khả dụng');
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  return encodeCanvasWebP(canvas, quality, maxBytes, 0.72);
}

/**
 * Generate both full (<=1440px width x 3200px height, q=0.85) and thumb
 * (<=640px width x 1600px height, q=0.80) WebP blobs in one pass.
 */
export async function compressImageDualWebP(file: File): Promise<{
  fullBlob: Blob;
  thumbBlob: Blob;
  aspectRatio: number;
}> {
  const bitmap = await createImageBitmap(file);
  const aspectRatio = bitmap.height > 0 ? Number((bitmap.width / bitmap.height).toFixed(3)) : 1;

  const renderScaled = (maxWidth: number, maxHeight: number) => {
    const { width, height } = computeScaledDimensions(
      bitmap.width,
      bitmap.height,
      maxWidth,
      maxHeight,
    );
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D không khả dụng');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, width, height);
    return canvas;
  };

  try {
    const fullCanvas = renderScaled(FULL_IMAGE_MAX_WIDTH, FULL_IMAGE_MAX_HEIGHT);
    const thumbCanvas = renderScaled(THUMB_IMAGE_MAX_WIDTH, THUMB_IMAGE_MAX_HEIGHT);
    const [fullBlob, thumbBlob] = await Promise.all([
      encodeCanvasWebP(fullCanvas, FULL_IMAGE_QUALITY, 420 * 1024, 0.75),
      encodeCanvasWebP(thumbCanvas, THUMB_IMAGE_QUALITY, 140 * 1024, 0.68),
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
  return encodeCanvasWebP(canvas, 0.78, maxBytes, 0.45);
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

  return encodeCanvasWebP(canvas, 0.78, 45 * 1024, 0.45);
}
