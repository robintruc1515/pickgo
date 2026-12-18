export const LONG_TERM_CACHE_CONTROL = '31536000';

/** Allow raw camera photos from iPhone/Android up to 20 MB before client compression */
export const MAX_RAW_IMAGE_SIZE_BYTES = 20 * 1024 * 1024;
/** Mandatory second-pass re-compression threshold (4 MB) -> drops quality to 0.75 */
export const COMPRESSED_RETRY_THRESHOLD_BYTES = 4 * 1024 * 1024;

export const FULL_IMAGE_MAX_WIDTH = 1440;
export const FULL_IMAGE_MAX_HEIGHT = 3200;
export const FULL_IMAGE_QUALITY = 0.85;
export const FULL_IMAGE_RETRY_QUALITY = 0.75;
export const THUMB_IMAGE_MAX_WIDTH = 640;
export const THUMB_IMAGE_MAX_HEIGHT = 1600;
export const THUMB_IMAGE_QUALITY = 0.8;

/**
 * Validates raw image size before decoding/compressing.
 * Allows phone gallery photos up to 20 MB; only throws when > 20 MB.
 */
export function validateRawImageFileSize(
  fileSize: number,
  maxRawBytes = MAX_RAW_IMAGE_SIZE_BYTES,
): void {
  if (fileSize > maxRawBytes) {
    const limitMb = Math.round(maxRawBytes / (1024 * 1024));
    throw new Error(`Ảnh gốc vượt quá giới hạn ${limitMb}MB. Vui lòng chọn ảnh nhỏ hơn ${limitMb}MB.`);
  }
}

/**
 * Reliable video vs image detector (handles iOS files where file.type may be empty).
 */
export function isVideoMediaFile(file: { type?: string; name?: string }): boolean {
  const mime = (file.type ?? '').trim().toLowerCase();
  if (mime.startsWith('video/')) return true;
  if (mime.startsWith('image/')) return false;
  return /\.(mp4|mov|webm|m4v)$/i.test(file.name ?? '');
}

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

interface DecodedImageSource {
  width: number;
  height: number;
  drawTo: (ctx: CanvasRenderingContext2D, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number) => void;
  close: () => void;
}

async function decodeImageSource(file: Blob | File): Promise<DecodedImageSource> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        width: bitmap.width,
        height: bitmap.height,
        drawTo: (ctx, sx, sy, sw, sh, dx, dy, dw, dh) => {
          ctx.drawImage(bitmap, sx, sy, sw, sh, dx, dy, dw, dh);
        },
        close: () => bitmap.close(),
      };
    } catch {
      // Fallback to HTMLImageElement decoding below (e.g. certain iOS Safari HEIC/color profiles)
    }
  }

  return new Promise<DecodedImageSource>((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth || img.width || 1;
      const h = img.naturalHeight || img.height || 1;
      resolve({
        width: w,
        height: h,
        drawTo: (ctx, sx, sy, sw, sh, dx, dy, dw, dh) => {
          ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
        },
        close: () => URL.revokeObjectURL(url),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Không thể đọc định dạng ảnh này. Vui lòng chọn ảnh JPEG, PNG hoặc HEIC khác.'));
    };
    img.src = url;
  });
}

function canvasToBlobWithMime(
  canvas: HTMLCanvasElement,
  mimeType: 'image/webp' | 'image/jpeg',
  quality: number,
): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Không thể nén ảnh trên trình duyệt này.'));
      },
      mimeType,
      quality,
    );
  });
}

function createOpaqueWhiteBackedCanvas(source: HTMLCanvasElement): HTMLCanvasElement {
  const opaque = document.createElement('canvas');
  opaque.width = source.width;
  opaque.height = source.height;
  const ctx = opaque.getContext('2d');
  if (!ctx) return source;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, opaque.width, opaque.height);
  ctx.drawImage(source, 0, 0);
  return opaque;
}

/**
 * Encodes a scaled canvas to WebP (or lossy JPEG fallback on iOS Safari WebKit
 * when `canvas.toBlob(..., 'image/webp')` silently outputs uncompressed `image/png`).
 *
 * Guarantees:
 * - First pass encodes at `initialQuality` (0.85 for full images).
 * - If output exceeds `COMPRESSED_RETRY_THRESHOLD_BYTES` (4 MB), immediately runs a
 *   second pass at `FULL_IMAGE_RETRY_QUALITY` (0.75).
 * - If `maxBytes` is specified, steps quality down cleanly to `minQuality` so images
 *   remain compact (< 1–2 MB) and crisp.
 */
async function encodeCanvasWebP(
  canvas: HTMLCanvasElement,
  initialQuality: number,
  maxBytes?: number,
  minQuality = 0.72,
): Promise<Blob> {
  let targetMime: 'image/webp' | 'image/jpeg' = 'image/webp';
  let activeCanvas = canvas;
  let q = initialQuality;

  let blob = await canvasToBlobWithMime(activeCanvas, targetMime, q);

  // Critical iOS Safari / WebKit fix:
  // When WebP canvas encoding is unsupported, browsers silently return lossless `image/png`
  // (often 6–9 MB for a 1440px photo) and ignore `quality`. Switch to lossy `image/jpeg`!
  if (blob.type !== 'image/webp') {
    targetMime = 'image/jpeg';
    activeCanvas = createOpaqueWhiteBackedCanvas(canvas);
    blob = await canvasToBlobWithMime(activeCanvas, targetMime, q);
  }

  // Mandatory < 4 MB second-pass rule: drop to 0.75 immediately if still > 4 MB
  if (blob.size > COMPRESSED_RETRY_THRESHOLD_BYTES && q > FULL_IMAGE_RETRY_QUALITY) {
    q = FULL_IMAGE_RETRY_QUALITY;
    blob = await canvasToBlobWithMime(activeCanvas, targetMime, q);
  }

  if (maxBytes) {
    while (blob.size > maxBytes && q > minQuality) {
      q = Math.max(minQuality, Number((q - 0.05).toFixed(2)));
      blob = await canvasToBlobWithMime(activeCanvas, targetMime, q);
    }
  }

  return blob;
}

/**
 * Compress an image File to WebP (maxWidth 1440px, quality 0.85, auto 0.75 retry if > 4MB,
 * compact target <= 1.4 MB) before calling `/api/media/presign`.
 */
export async function compressImageToWebP(
  file: File,
  maxWidth = FULL_IMAGE_MAX_WIDTH,
  quality = FULL_IMAGE_QUALITY,
  maxBytes = 1400 * 1024,
  maxHeight = FULL_IMAGE_MAX_HEIGHT,
): Promise<Blob> {
  validateRawImageFileSize(file.size);

  const source = await decodeImageSource(file);
  try {
    const { width, height } = computeScaledDimensions(
      source.width,
      source.height,
      maxWidth,
      maxHeight,
    );

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D không khả dụng');
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    source.drawTo(ctx, 0, 0, source.width, source.height, 0, 0, width, height);

    return await encodeCanvasWebP(canvas, quality, maxBytes, 0.72);
  } finally {
    source.close();
  }
}

/**
 * Generate both full (<=1440px width x 3200px height, q=0.85 -> 0.75 fallback, <= 1.4 MB)
 * and thumb (<=640px width x 1600px height, q=0.80, <= 180 KB) compressed blobs in one pass.
 */
export async function compressImageDualWebP(file: File): Promise<{
  fullBlob: Blob;
  thumbBlob: Blob;
  aspectRatio: number;
}> {
  validateRawImageFileSize(file.size);

  const source = await decodeImageSource(file);
  const aspectRatio = source.height > 0 ? Number((source.width / source.height).toFixed(3)) : 1;

  const renderScaled = (maxWidth: number, maxHeight: number) => {
    const { width, height } = computeScaledDimensions(
      source.width,
      source.height,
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
    source.drawTo(ctx, 0, 0, source.width, source.height, 0, 0, width, height);
    return canvas;
  };

  try {
    const fullCanvas = renderScaled(FULL_IMAGE_MAX_WIDTH, FULL_IMAGE_MAX_HEIGHT);
    const thumbCanvas = renderScaled(THUMB_IMAGE_MAX_WIDTH, THUMB_IMAGE_MAX_HEIGHT);
    const [fullBlob, thumbBlob] = await Promise.all([
      encodeCanvasWebP(fullCanvas, FULL_IMAGE_QUALITY, 1400 * 1024, FULL_IMAGE_RETRY_QUALITY),
      encodeCanvasWebP(thumbCanvas, THUMB_IMAGE_QUALITY, 180 * 1024, 0.68),
    ]);
    return { fullBlob, thumbBlob, aspectRatio };
  } finally {
    source.close();
  }
}

/**
 * Center-crop & compress an image to:
 * - avatar: 1:1 square 256x256 WebP (q=0.85 -> <= 80 KB)
 * - cover: 16:9 max width 1440px WebP (q=0.85 -> 0.75 fallback, <= 450 KB)
 */
export async function cropAndCompressProfileImage(
  file: File,
  mode: 'avatar' | 'cover',
): Promise<Blob> {
  validateRawImageFileSize(file.size);

  const source = await decodeImageSource(file);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    source.close();
    throw new Error('Canvas 2D không khả dụng');
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  try {
    if (mode === 'avatar') {
      const size = Math.min(source.width, source.height);
      const sx = Math.floor((source.width - size) / 2);
      const sy = Math.floor((source.height - size) / 2);
      canvas.width = 256;
      canvas.height = 256;
      source.drawTo(ctx, sx, sy, size, size, 0, 0, 256, 256);
    } else {
      const targetRatio = 16 / 9;
      let sw = source.width;
      let sh = Math.round(sw / targetRatio);
      if (sh > source.height) {
        sh = source.height;
        sw = Math.round(sh * targetRatio);
      }
      const sx = Math.floor((source.width - sw) / 2);
      const sy = Math.floor((source.height - sh) / 2);
      const outW = Math.min(FULL_IMAGE_MAX_WIDTH, sw);
      const outH = Math.round(outW / targetRatio);
      canvas.width = outW;
      canvas.height = outH;
      source.drawTo(ctx, sx, sy, sw, sh, 0, 0, outW, outH);
    }
  } finally {
    source.close();
  }

  const maxBytes = mode === 'avatar' ? 80 * 1024 : 450 * 1024;
  return encodeCanvasWebP(canvas, FULL_IMAGE_QUALITY, maxBytes, 0.55);
}

/**
 * Center-crop 1:1 square & compress Club/Tournament Logo to 256x256 WebP (q=0.85, <= 80 KB).
 * Accepts iPhone HEIC/HEIF/JPEG/PNG/WebP photos up to 20 MB.
 */
export async function cropAndCompressClubLogo(file: File): Promise<Blob> {
  if (isVideoMediaFile(file)) {
    throw new Error('Chỉ hỗ trợ tệp hình ảnh cho logo.');
  }
  validateRawImageFileSize(file.size);

  const source = await decodeImageSource(file);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    source.close();
    throw new Error('Canvas 2D không khả dụng');
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  try {
    const size = Math.min(source.width, source.height);
    const sx = Math.floor((source.width - size) / 2);
    const sy = Math.floor((source.height - size) / 2);
    canvas.width = 256;
    canvas.height = 256;
    source.drawTo(ctx, sx, sy, size, size, 0, 0, 256, 256);
  } finally {
    source.close();
  }

  return encodeCanvasWebP(canvas, FULL_IMAGE_QUALITY, 80 * 1024, 0.55);
}

/**
 * Portrait-aware 1:1 square crop (512x512 WebP, q=0.85 -> 0.72 fallback <= 180 KB)
 * for pro player headshots so faces/foreheads remain well-framed on /rankings.
 */
export async function cropAndCompressProPlayerAvatar(file: File): Promise<Blob> {
  if (isVideoMediaFile(file)) {
    throw new Error('Chỉ hỗ trợ tệp hình ảnh cho ảnh đại diện VĐV.');
  }
  validateRawImageFileSize(file.size);

  const source = await decodeImageSource(file);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    source.close();
    throw new Error('Canvas 2D không khả dụng');
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  try {
    const size = Math.min(source.width, source.height);
    const sx = Math.floor((source.width - size) / 2);
    // Shift crop slightly upward for tall portrait photos to keep faces/eyes centered
    const sy =
      source.height > source.width
        ? Math.floor((source.height - size) * 0.15)
        : Math.floor((source.height - size) / 2);
    canvas.width = 512;
    canvas.height = 512;
    source.drawTo(ctx, sx, sy, size, size, 0, 0, 512, 512);
  } finally {
    source.close();
  }

  return encodeCanvasWebP(canvas, FULL_IMAGE_QUALITY, 180 * 1024, 0.72);
}
