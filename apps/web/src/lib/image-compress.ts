/**
 * Compress an image File to WebP in the browser before uploading to Supabase Storage.
 * Supports target max width, quality, and optional max byte size (iterative quality reduction).
 */
export async function compressImageToWebP(
  file: File,
  maxWidth = 1600,
  quality = 0.8,
  maxBytes?: number,
): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = bitmap.width > maxWidth ? maxWidth / bitmap.width : 1;
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D không khả dụng');

  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  const toWebP = (q: number) =>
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

  let q = quality;
  let blob = await toWebP(q);
  if (maxBytes) {
    while (blob.size > maxBytes && q > 0.35) {
      q = Math.max(0.35, q - 0.12);
      blob = await toWebP(q);
    }
  }
  return blob;
}

/**
 * Center-crop & compress an image to square 512x512 WebP (<= 100 KB) or 16:9 cover <= 1440px (<= 300 KB).
 */
export async function cropAndCompressProfileImage(
  file: File,
  mode: 'avatar' | 'cover',
): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D không khả dụng');

  if (mode === 'avatar') {
    const size = Math.min(bitmap.width, bitmap.height);
    const sx = Math.floor((bitmap.width - size) / 2);
    const sy = Math.floor((bitmap.height - size) / 2);
    canvas.width = 512;
    canvas.height = 512;
    ctx.drawImage(bitmap, sx, sy, size, size, 0, 0, 512, 512);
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
    const outW = Math.min(1440, sw);
    const outH = Math.round(outW / targetRatio);
    canvas.width = outW;
    canvas.height = outH;
    ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, outW, outH);
  }
  bitmap.close();

  const maxBytes = mode === 'avatar' ? 100 * 1024 : 300 * 1024;
  let q = 0.85;
  const encode = (quality: number) =>
    new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Không thể nén ảnh WebP'))),
        'image/webp',
        quality,
      );
    });

  let blob = await encode(q);
  while (blob.size > maxBytes && q > 0.3) {
    q = Math.max(0.3, q - 0.12);
    blob = await encode(q);
  }
  return blob;
}

const ALLOWED_LOGO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

/**
 * Center-crop 1:1 square & compress Club Logo to 512x512 WebP (<= 150 KB).
 */
export async function cropAndCompressClubLogo(file: File): Promise<Blob> {
  if (!ALLOWED_LOGO_TYPES.has(file.type)) {
    throw new Error('Chỉ hỗ trợ ảnh định dạng JPEG, PNG hoặc WebP.');
  }

  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D không khả dụng');

  const size = Math.min(bitmap.width, bitmap.height);
  const sx = Math.floor((bitmap.width - size) / 2);
  const sy = Math.floor((bitmap.height - size) / 2);
  canvas.width = 512;
  canvas.height = 512;
  ctx.drawImage(bitmap, sx, sy, size, size, 0, 0, 512, 512);
  bitmap.close();

  const maxBytes = 150 * 1024;
  let q = 0.88;
  const encode = (quality: number) =>
    new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Không thể nén ảnh WebP'))),
        'image/webp',
        quality,
      );
    });

  let blob = await encode(q);
  while (blob.size > maxBytes && q > 0.3) {
    q = Math.max(0.3, q - 0.1);
    blob = await encode(q);
  }
  return blob;
}
