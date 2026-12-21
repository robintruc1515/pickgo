import { classifySubfolderCategory, isSafeGoogleMediaUrl, normalizeDriveThumbnailUrl } from './drive-url';
import type { DriveSubfolderMeta, PhotoCategory } from './types';

export interface ScannedDriveImage {
  driveFileId: string;
  name: string;
  mimeType: string;
  width: number | null;
  height: number | null;
  fileSizeBytes: number | null;
  takenAt: string | null;
  driveThumbnailSourceUrl: string | null;
  driveViewUrl: string;
  driveDownloadUrl: string;
  driveSubfolderId: string | null;
  driveSubfolderName: string | null;
  category: PhotoCategory;
}

export interface DriveScanResult {
  subfolders: DriveSubfolderMeta[];
  files: ScannedDriveImage[];
  truncated: boolean;
}

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3/files';
const MAX_SUBFOLDERS = 30;
const MAX_TOTAL_FILES = 2000;
const MAX_REDIRECT_HOPS = 3;
const MAX_THUMB_BYTES = 8 * 1024 * 1024;

interface DriveApiFile {
  id?: string;
  name?: string;
  mimeType?: string;
  size?: string;
  thumbnailLink?: string;
  webViewLink?: string;
  webContentLink?: string;
  createdTime?: string;
  imageMediaMetadata?: {
    width?: number;
    height?: number;
    time?: string;
  };
}

interface DriveApiListResponse {
  files?: DriveApiFile[];
  nextPageToken?: string;
  error?: { code?: number; message?: string };
}

function parseExifDate(raw: string | undefined, fallback: string | undefined): string | null {
  if (raw) {
    // Google Drive EXIF time often comes as "YYYY:MM:DD HH:MM:SS"
    const normalized = raw.replace(/^(\d{4}):(\d{2}):(\d{2}) /, '$1-$2-$3T');
    const parsed = new Date(normalized.endsWith('Z') || /[+-]\d{2}:\d{2}$/.test(normalized) ? normalized : `${normalized}Z`);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  if (fallback) {
    const parsed = new Date(fallback);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return null;
}

function formatDriveApiError(status: number, bodyMessage?: string): string {
  if (status === 404) {
    return 'Không tìm thấy thư mục Google Drive. Vui lòng kiểm tra lại link hoặc quyền chia sẻ công khai.';
  }
  if (status === 403) {
    const msg = (bodyMessage ?? '').toLowerCase();
    if (msg.includes('quota') || msg.includes('rate limit')) {
      return 'Google Drive API đang tạm chạm giới hạn quota. Vui lòng thử lại sau ít phút.';
    }
    if (msg.includes('api key')) {
      return 'GOOGLE_DRIVE_API_KEY không hợp lệ hoặc chưa bật Google Drive API.';
    }
    return 'Không có quyền đọc thư mục Google Drive. Hãy bật "Bất kỳ ai có đường liên kết đều có thể xem".';
  }
  if (status === 400) {
    return 'Yêu cầu tới Google Drive không hợp lệ. Vui lòng kiểm tra lại link thư mục.';
  }
  return `Lỗi Google Drive API (HTTP ${status}). Vui lòng thử lại sau.`;
}

async function fetchDriveListPage(params: URLSearchParams): Promise<DriveApiListResponse> {
  const url = `${DRIVE_API_BASE}?${params.toString()}`;
  if (!isSafeGoogleMediaUrl(url)) {
    throw new Error('URL Google Drive API không hợp lệ.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    const json = (await res.json().catch(() => ({}))) as DriveApiListResponse;
    if (!res.ok) {
      throw new Error(formatDriveApiError(res.status, json.error?.message));
    }
    return json;
  } finally {
    clearTimeout(timer);
  }
}

async function listImagesInSingleFolder(
  folderId: string,
  apiKey: string,
  subfolderMeta: { id: string; name: string; category: PhotoCategory } | null,
  remainingBudget: number,
): Promise<{ files: ScannedDriveImage[]; truncated: boolean }> {
  const files: ScannedDriveImage[] = [];
  let pageToken: string | undefined;
  let truncated = false;

  const escapedFolderId = folderId.replace(/'/g, "\\'");
  const q = `'${escapedFolderId}' in parents and mimeType contains 'image/' and trashed = false`;

  while (files.length < remainingBudget) {
    const params = new URLSearchParams({
      key: apiKey,
      q,
      pageSize: String(Math.min(100, remainingBudget - files.length)),
      fields:
        'nextPageToken,files(id,name,mimeType,size,thumbnailLink,webViewLink,webContentLink,createdTime,imageMediaMetadata(width,height,time))',
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
      orderBy: 'createdTime desc',
    });
    if (pageToken) params.set('pageToken', pageToken);

    const data = await fetchDriveListPage(params);
    for (const f of data.files ?? []) {
      if (!f.id || !f.mimeType?.startsWith('image/')) continue;
      const thumbSrc =
        normalizeDriveThumbnailUrl(f.thumbnailLink, 800) ??
        `https://drive.google.com/thumbnail?id=${encodeURIComponent(f.id)}&sz=w800`;
      const viewUrl =
        f.webViewLink && isSafeGoogleMediaUrl(f.webViewLink)
          ? f.webViewLink
          : `https://drive.google.com/file/d/${encodeURIComponent(f.id)}/view`;
      const downloadUrl =
        f.webContentLink && isSafeGoogleMediaUrl(f.webContentLink)
          ? f.webContentLink
          : `https://drive.google.com/uc?export=download&id=${encodeURIComponent(f.id)}`;

      files.push({
        driveFileId: f.id,
        name: f.name ?? `${f.id}.jpg`,
        mimeType: f.mimeType,
        width: typeof f.imageMediaMetadata?.width === 'number' ? f.imageMediaMetadata.width : null,
        height: typeof f.imageMediaMetadata?.height === 'number' ? f.imageMediaMetadata.height : null,
        fileSizeBytes: f.size ? Number(f.size) || null : null,
        takenAt: parseExifDate(f.imageMediaMetadata?.time, f.createdTime),
        driveThumbnailSourceUrl: thumbSrc,
        driveViewUrl: viewUrl,
        driveDownloadUrl: downloadUrl,
        driveSubfolderId: subfolderMeta?.id ?? null,
        driveSubfolderName: subfolderMeta?.name ?? null,
        category: subfolderMeta?.category ?? 'general',
      });
      if (files.length >= remainingBudget) break;
    }

    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
    if (files.length >= remainingBudget) {
      truncated = true;
      break;
    }
  }

  return { files, truncated };
}

/**
 * Scans a public Google Drive root folder plus its level-1 subfolders.
 * Server-only: requires `GOOGLE_DRIVE_API_KEY`.
 */
export async function listDriveFolderRecursive(
  rootFolderId: string,
  apiKey: string,
): Promise<DriveScanResult> {
  const escapedRoot = rootFolderId.replace(/'/g, "\\'");
  const subfolderParams = new URLSearchParams({
    key: apiKey,
    q: `'${escapedRoot}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
    pageSize: String(MAX_SUBFOLDERS),
    fields: 'files(id,name)',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
    orderBy: 'name',
  });

  const [subfolderRes, rootImagesRes] = await Promise.all([
    fetchDriveListPage(subfolderParams),
    listImagesInSingleFolder(rootFolderId, apiKey, null, MAX_TOTAL_FILES),
  ]);

  const subfolders: DriveSubfolderMeta[] = (subfolderRes.files ?? [])
    .filter((sf): sf is { id: string; name: string } => Boolean(sf.id && sf.name))
    .map((sf) => ({
      id: sf.id,
      name: sf.name,
      category: classifySubfolderCategory(sf.name),
      photo_count: 0,
    }));

  const allFiles: ScannedDriveImage[] = [...rootImagesRes.files];
  let truncated = rootImagesRes.truncated;

  for (const sf of subfolders) {
    const remaining = MAX_TOTAL_FILES - allFiles.length;
    if (remaining <= 0) {
      truncated = true;
      break;
    }
    const subRes = await listImagesInSingleFolder(
      sf.id,
      apiKey,
      { id: sf.id, name: sf.name, category: sf.category },
      remaining,
    );
    sf.photo_count = subRes.files.length;
    allFiles.push(...subRes.files);
    if (subRes.truncated) {
      truncated = true;
      break;
    }
  }

  return { subfolders, files: allFiles, truncated };
}

/**
 * Fetches a Google Drive thumbnail image with SSRF-safe host checks and redirect validation.
 */
export async function fetchDriveThumbnailBuffer(
  initialUrl: string,
  timeoutMs = 8_000,
): Promise<{ buffer: Buffer; contentType: string }> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    if (!isSafeGoogleMediaUrl(currentUrl)) {
      throw new Error('BLOCKED_UNSAFE_MEDIA_URL');
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: Response;
    try {
      res = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        cache: 'no-store',
        signal: controller.signal,
        headers: {
          'User-Agent': 'PickGoPhotoSync/1.0',
          Accept: 'image/webp,image/jpeg,image/png,image/*;q=0.8',
        },
      });
    } finally {
      clearTimeout(timer);
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) throw new Error(`HTTP_${res.status}_NO_LOCATION`);
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }

    if (!res.ok) {
      throw new Error(`HTTP_${res.status}`);
    }

    const contentType = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
    if (!contentType.startsWith('image/')) {
      throw new Error(`UNEXPECTED_CONTENT_TYPE_${contentType || 'unknown'}`);
    }

    const contentLength = Number(res.headers.get('content-length') ?? 0);
    if (contentLength > MAX_THUMB_BYTES) {
      throw new Error('THUMBNAIL_TOO_LARGE');
    }

    const arrayBuf = await res.arrayBuffer();
    if (arrayBuf.byteLength === 0) {
      throw new Error('EMPTY_THUMBNAIL_BODY');
    }
    if (arrayBuf.byteLength > MAX_THUMB_BYTES) {
      throw new Error('THUMBNAIL_TOO_LARGE');
    }

    return { buffer: Buffer.from(arrayBuf), contentType };
  }

  throw new Error('TOO_MANY_REDIRECTS');
}
