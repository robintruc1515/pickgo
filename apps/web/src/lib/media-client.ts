import {
  compressImageDualWebP,
  isVideoMediaFile,
  MAX_RAW_IMAGE_SIZE_BYTES,
  validateRawImageFileSize,
} from '@/lib/image-compress';

export { isVideoMediaFile, MAX_RAW_IMAGE_SIZE_BYTES, validateRawImageFileSize };

export const MAX_VIDEO_SIZE_BYTES = 20 * 1024 * 1024; // 20 MB
export const MAX_VIDEO_DURATION_SEC = 15;

export async function processImageForFeedOrStory(file: File): Promise<{
  blob: Blob;
  thumbnailBlob: Blob;
  aspectRatio: number;
}> {
  validateRawImageFileSize(file.size);
  const { fullBlob, thumbBlob, aspectRatio } = await compressImageDualWebP(file);
  return { blob: fullBlob, thumbnailBlob: thumbBlob, aspectRatio };
}

export async function extractVideoThumbnailWebP(file: File): Promise<{
  thumbnailBlob: Blob;
  durationSec: number;
  aspectRatio: number;
}> {
  if (file.size > MAX_VIDEO_SIZE_BYTES) {
    throw new Error('Video vượt quá giới hạn 20MB.');
  }

  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    const url = URL.createObjectURL(file);

    video.onloadedmetadata = () => {
      const durationSec = Math.ceil(video.duration || 5);
      if (durationSec > MAX_VIDEO_DURATION_SEC) {
        URL.revokeObjectURL(url);
        reject(new Error(`Video dài ${durationSec}s vượt quá giới hạn ${MAX_VIDEO_DURATION_SEC} giây.`));
        return;
      }
      video.currentTime = Math.min(0.5, Math.max(0, video.duration / 2));
    };

    video.onseeked = () => {
      try {
        const w = video.videoWidth || 720;
        const h = video.videoHeight || 1280;
        const scale = Math.min(1, 720 / Math.max(w, h));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(w * scale);
        canvas.height = Math.round(h * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas không khả dụng');
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(
          (blob) => {
            const finish = (finalBlob: Blob | null) => {
              const durationSec = Math.max(1, Math.min(MAX_VIDEO_DURATION_SEC, Math.ceil(video.duration || 5)));
              const aspectRatio = h > 0 ? Number((w / h).toFixed(3)) : 0.562;
              URL.revokeObjectURL(url);
              if (!finalBlob) {
                reject(new Error('Không tạo được thumbnail video.'));
                return;
              }
              resolve({ thumbnailBlob: finalBlob, durationSec, aspectRatio });
            };

            if (blob && blob.type === 'image/webp') {
              finish(blob);
            } else {
              // iOS Safari fallback if canvas.toBlob('image/webp') produced uncompressed PNG
              canvas.toBlob((jpegBlob) => finish(jpegBlob ?? blob), 'image/jpeg', 0.8);
            }
          },
          'image/webp',
          0.8,
        );
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };

    video.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Không thể đọc file video.'));
    };

    video.src = url;
  });
}
