/**
 * Safe, idempotent migration script for moving legacy Supabase `club-media/.../feed/...`
 * media to Cloudflare R2 (`pickgo-media`, stored in DB with prefix `r2:club-media/...`).
 *
 * Modes:
 *   npx tsx scripts/migrate-club-media-feed-to-r2.ts --dry-run
 *   npx tsx scripts/migrate-club-media-feed-to-r2.ts --execute [--limit=5] [--concurrency=4]
 *   npx tsx scripts/migrate-club-media-feed-to-r2.ts --rollback=tmp/r2-migration-feed-<ts>.json
 *   npx tsx scripts/migrate-club-media-feed-to-r2.ts --cleanup-supabase=tmp/r2-migration-feed-<ts>.json [--confirm-delete]
 */

import fs from 'node:fs';
import path from 'node:path';
import { HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  ALLOWED_SOURCE_BUCKET,
  CACHE_CONTROL_IMMUTABLE,
  DEFAULT_CONCURRENCY,
  assertAllowedClubMediaBucket,
  clampConcurrency,
  extractLegacyFeedPathsFromValue,
  inferContentTypeFromPath,
  normalizeLegacyFeedPath,
  transformValueToR2,
} from './lib/club-media-feed-migration-helpers';

interface ScanTarget {
  table: string;
  idColumn: string;
  columns: string[];
  groupByColumn?: string;
}

const SCAN_TARGETS: ScanTarget[] = [
  {
    table: 'club_post_media',
    idColumn: 'id',
    columns: ['storage_path', 'thumbnail_path'],
    groupByColumn: 'post_id',
  },
  {
    table: 'club_posts',
    idColumn: 'id',
    columns: ['metadata'],
  },
  {
    table: 'club_stories',
    idColumn: 'id',
    columns: ['media_path', 'thumbnail_path'],
  },
  {
    table: 'club_chat_messages',
    idColumn: 'id',
    columns: ['media_path', 'card_payload', 'metadata'],
  },
  {
    table: 'club_chat_message_media',
    idColumn: 'id',
    columns: ['storage_path'],
  },
];

interface BackupEntry {
  table: string;
  id: string;
  column: string;
  oldValue: unknown;
  newValue: unknown;
  migratedPaths: Array<{
    oldPath: string;
    supabasePath: string;
    r2Key: string;
    dbValue: string;
  }>;
}

interface PendingRow {
  target: ScanTarget;
  id: string;
  groupKey: string;
  columnPaths: Array<{ column: string; oldValue: unknown; legacyPaths: string[] }>;
}

function loadEnvFileIfPresent(filePath: string): void {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

function bootstrapEnv(): void {
  const cwd = process.cwd();
  loadEnvFileIfPresent(path.join(cwd, '.env.local'));
  loadEnvFileIfPresent(path.join(cwd, 'apps/web/.env.local'));
  loadEnvFileIfPresent(path.join(cwd, '.env'));
}

function normalizeR2Endpoint(rawEndpoint: string, bucketName: string): string {
  let cleaned = rawEndpoint.trim().replace(/\/+$/, '');
  const trimmedBucket = bucketName.trim();
  if (trimmedBucket && cleaned.endsWith(`/${trimmedBucket}`)) {
    cleaned = cleaned.slice(0, -(trimmedBucket.length + 1)).replace(/\/+$/, '');
  }
  return cleaned;
}

function extractProjectRef(supabaseUrl: string): string | null {
  try {
    const host = new URL(supabaseUrl).hostname;
    const parts = host.split('.');
    return parts.length >= 3 ? parts[0] ?? null : null;
  } catch {
    return null;
  }
}

async function resolveServiceRoleKey(supabaseUrl: string): Promise<string> {
  const direct = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
  if (direct) return direct;

  const accessToken = (process.env.SUPABASE_ACCESS_TOKEN ?? '').trim();
  const projectRef = extractProjectRef(supabaseUrl);
  if (accessToken && projectRef) {
    const res = await fetch(`https://api.supabase.com/v1/projects/${projectRef}/api-keys`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });
    if (res.ok) {
      const keys = (await res.json()) as Array<{ name?: string; api_key?: string }>;
      const serviceKey = keys.find((k) => k.name === 'service_role' && k.api_key)?.api_key;
      if (serviceKey) return serviceKey.trim();
    }
  }

  throw new Error(
    'Missing SUPABASE_SERVICE_ROLE_KEY (and unable to resolve via SUPABASE_ACCESS_TOKEN).',
  );
}

function createR2Client(): { s3: S3Client; bucketName: string; publicBaseUrl: string } {
  const accessKeyId = (process.env.R2_ACCESS_KEY_ID ?? '').trim();
  const secretAccessKey = (process.env.R2_SECRET_ACCESS_KEY ?? '').trim();
  const bucketName = (process.env.R2_BUCKET_NAME ?? '').trim();
  const endpoint = normalizeR2Endpoint(process.env.R2_ENDPOINT ?? '', bucketName);
  const publicBaseUrl = (process.env.NEXT_PUBLIC_R2_PUBLIC_URL ?? '').trim().replace(/\/+$/, '');

  const missing: string[] = [];
  if (!accessKeyId) missing.push('R2_ACCESS_KEY_ID');
  if (!secretAccessKey) missing.push('R2_SECRET_ACCESS_KEY');
  if (!bucketName) missing.push('R2_BUCKET_NAME');
  if (!endpoint) missing.push('R2_ENDPOINT');
  if (!publicBaseUrl) missing.push('NEXT_PUBLIC_R2_PUBLIC_URL');
  if (missing.length > 0) {
    throw new Error(`Missing Cloudflare R2 environment variables: ${missing.join(', ')}`);
  }

  const s3 = new S3Client({
    region: 'auto',
    endpoint,
    forcePathStyle: true,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    credentials: { accessKeyId, secretAccessKey },
  });

  return { s3, bucketName, publicBaseUrl };
}

function parseCliArgs(argv: string[]) {
  let mode: 'dry-run' | 'execute' | 'rollback' | 'cleanup' = 'dry-run';
  let limit: number | undefined;
  let concurrency = DEFAULT_CONCURRENCY;
  let backupFile: string | undefined;
  let confirmDelete = false;

  for (const arg of argv) {
    if (arg === '--dry-run') {
      mode = 'dry-run';
    } else if (arg === '--execute') {
      mode = 'execute';
    } else if (arg.startsWith('--limit=')) {
      const parsed = Number(arg.slice('--limit='.length));
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new Error(`Invalid --limit value: ${arg}`);
      }
      limit = Math.floor(parsed);
    } else if (arg.startsWith('--concurrency=')) {
      concurrency = clampConcurrency(Number(arg.slice('--concurrency='.length)));
    } else if (arg.startsWith('--rollback=')) {
      mode = 'rollback';
      backupFile = arg.slice('--rollback='.length).trim();
    } else if (arg.startsWith('--cleanup-supabase=')) {
      mode = 'cleanup';
      backupFile = arg.slice('--cleanup-supabase='.length).trim();
    } else if (arg === '--confirm-delete') {
      confirmDelete = true;
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  return { mode, limit, concurrency, backupFile, confirmDelete };
}

async function headR2Object(
  s3: S3Client,
  bucketName: string,
  r2Key: string,
): Promise<{ exists: boolean; contentLength: number }> {
  try {
    const res = await s3.send(new HeadObjectCommand({ Bucket: bucketName, Key: r2Key }));
    const len = Number(res.ContentLength ?? 0);
    return { exists: len > 0, contentLength: len };
  } catch (err: unknown) {
    const statusCode =
      typeof err === 'object' && err !== null && '$metadata' in err
        ? (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode
        : undefined;
    const name =
      typeof err === 'object' && err !== null && 'name' in err
        ? String((err as { name?: unknown }).name)
        : '';
    if (statusCode === 404 || name === 'NotFound' || name === 'NoSuchKey') {
      return { exists: false, contentLength: 0 };
    }
    throw err;
  }
}

async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      const item = items[idx];
      if (item !== undefined) {
        await worker(item);
      }
    }
  });
  await Promise.all(runners);
}

async function scanPendingRows(
  supabase: SupabaseClient,
): Promise<{ pendingRows: PendingRow[]; alreadyR2RowsCount: number }> {
  assertAllowedClubMediaBucket(ALLOWED_SOURCE_BUCKET);

  const pendingRows: PendingRow[] = [];
  let alreadyR2RowsCount = 0;

  for (const target of SCAN_TARGETS) {
    const selectCols = Array.from(
      new Set([
        target.idColumn,
        ...(target.groupByColumn ? [target.groupByColumn] : []),
        ...target.columns,
      ]),
    ).join(', ');

    const pageSize = 500;
    let from = 0;

    while (true) {
      const { data, error } = await supabase
        .from(target.table)
        .select(selectCols)
        .order(target.idColumn, { ascending: true })
        .range(from, from + pageSize - 1);

      if (error) {
        throw new Error(`Failed scanning ${target.table}: ${error.message}`);
      }
      const rows = (data ?? []) as unknown as Array<Record<string, unknown>>;
      if (rows.length === 0) break;

      for (const row of rows) {
        const id = String(row[target.idColumn] ?? '');
        const groupKey = target.groupByColumn
          ? `${target.table}:${String(row[target.groupByColumn] ?? id)}`
          : `${target.table}:${id}`;

        const columnPaths: PendingRow['columnPaths'] = [];
        let hasAnyR2 = false;

        for (const column of target.columns) {
          const val = row[column];
          if (typeof val === 'string' && val.startsWith('r2:')) {
            hasAnyR2 = true;
          }
          const legacyPaths = extractLegacyFeedPathsFromValue(val);
          if (legacyPaths.length > 0) {
            columnPaths.push({ column, oldValue: val, legacyPaths });
          }
        }

        if (columnPaths.length > 0) {
          pendingRows.push({ target, id, groupKey, columnPaths });
        } else if (hasAnyR2) {
          alreadyR2RowsCount++;
        }
      }

      if (rows.length < pageSize) break;
      from += pageSize;
    }
  }

  return { pendingRows, alreadyR2RowsCount };
}

function applyLimitByGroup(rows: PendingRow[], limit?: number): PendingRow[] {
  if (!limit || limit <= 0) return rows;
  const allowedGroups = new Set<string>();
  const result: PendingRow[] = [];
  for (const row of rows) {
    if (!allowedGroups.has(row.groupKey) && allowedGroups.size >= limit) {
      continue;
    }
    allowedGroups.add(row.groupKey);
    result.push(row);
  }
  return result;
}

async function estimateStorageBytes(
  supabase: SupabaseClient,
  supabasePaths: Set<string>,
): Promise<number> {
  if (supabasePaths.size === 0) return 0;
  const { data } = await supabase
    .schema('storage')
    .from('objects')
    .select('name, metadata')
    .eq('bucket_id', ALLOWED_SOURCE_BUCKET);

  let total = 0;
  for (const obj of (data ?? []) as Array<{
    name?: string;
    metadata?: { size?: number | string } | null;
  }>) {
    if (obj.name && supabasePaths.has(obj.name)) {
      total += Number(obj.metadata?.size ?? 0);
    }
  }
  return total;
}

async function runDryRun(
  supabase: SupabaseClient,
  limit?: number,
): Promise<void> {
  const { pendingRows, alreadyR2RowsCount } = await scanPendingRows(supabase);
  const selected = applyLimitByGroup(pendingRows, limit);

  const uniqueLegacy = new Map<string, ReturnType<typeof normalizeLegacyFeedPath>>();
  let thumbCount = 0;
  let fullCount = 0;

  for (const row of selected) {
    for (const col of row.columnPaths) {
      for (const rawPath of col.legacyPaths) {
        const norm = normalizeLegacyFeedPath(rawPath);
        if (!uniqueLegacy.has(norm.supabasePath)) {
          uniqueLegacy.set(norm.supabasePath, norm);
          if (norm.supabasePath.includes('-thumb.')) thumbCount++;
          else fullCount++;
        }
      }
    }
  }

  const totalBytes = await estimateStorageBytes(supabase, new Set(uniqueLegacy.keys())).catch(
    () => 0,
  );
  const uniqueGroups = new Set(selected.map((r) => r.groupKey)).size;

  console.log('\n=== DRY-RUN REPORT: club-media/feed → Cloudflare R2 ===');
  console.log(`Source bucket       : ${ALLOWED_SOURCE_BUCKET}`);
  console.log(`Already on R2 rows  : ${alreadyR2RowsCount}`);
  console.log(`Rows to update      : ${selected.length} (${uniqueGroups} posts/groups)`);
  console.log(`Unique files        : ${uniqueLegacy.size} (${fullCount} full + ${thumbCount} thumb)`);
  if (totalBytes > 0) {
    console.log(`Estimated size      : ${(totalBytes / (1024 * 1024)).toFixed(2)} MB`);
  }

  const samples = Array.from(uniqueLegacy.values()).slice(0, 5);
  if (samples.length > 0) {
    console.log('\nSample path mappings (TRƯỚC → SAU):');
    for (const s of samples) {
      console.log(`  - ${s.supabasePath}\n    → ${s.dbValue}`);
    }
  }
  console.log('\nNo changes were made to DB or R2.\n');
}

async function runExecute(
  supabase: SupabaseClient,
  s3: S3Client,
  bucketName: string,
  limit: number | undefined,
  concurrency: number,
): Promise<void> {
  assertAllowedClubMediaBucket(ALLOWED_SOURCE_BUCKET);

  const { pendingRows, alreadyR2RowsCount } = await scanPendingRows(supabase);
  const selected = applyLimitByGroup(pendingRows, limit);

  if (selected.length === 0) {
    console.log(
      `\nNothing to migrate (skippedAlreadyR2=${alreadyR2RowsCount}). Database is already clean!\n`,
    );
    return;
  }

  const uniqueFiles = new Map<string, ReturnType<typeof normalizeLegacyFeedPath>>();
  for (const row of selected) {
    for (const col of row.columnPaths) {
      for (const rawPath of col.legacyPaths) {
        const norm = normalizeLegacyFeedPath(rawPath);
        if (!uniqueFiles.has(norm.supabasePath)) {
          uniqueFiles.set(norm.supabasePath, norm);
        }
      }
    }
  }

  const confirmedOnR2 = new Set<string>();
  const missingInSupabase: string[] = [];
  const failedFiles: Array<{ path: string; reason: string }> = [];
  let migratedFiles = 0;
  let skippedAlreadyInR2Bucket = 0;

  await runWithConcurrency(Array.from(uniqueFiles.values()), concurrency, async (file) => {
    try {
      const existing = await headR2Object(s3, bucketName, file.r2Key);
      if (existing.exists) {
        confirmedOnR2.add(file.supabasePath);
        skippedAlreadyInR2Bucket++;
        console.log(`[R2-EXISTS] ${file.r2Key} (${existing.contentLength} bytes)`);
        return;
      }

      const { data: blob, error: dlErr } = await supabase.storage
        .from(ALLOWED_SOURCE_BUCKET)
        .download(file.supabasePath);

      if (dlErr || !blob) {
        const status =
          typeof dlErr === 'object' && dlErr !== null && 'statusCode' in dlErr
            ? String((dlErr as { statusCode?: unknown }).statusCode)
            : '';
        const msg = dlErr?.message ?? 'download returned null';
        if (status === '404' || /not found/i.test(msg)) {
          missingInSupabase.push(file.supabasePath);
          console.warn(`[MISSING-SUPABASE] ${file.supabasePath} (${msg})`);
          return;
        }
        failedFiles.push({ path: file.supabasePath, reason: `Download failed: ${msg}` });
        console.error(`[FAIL-DOWNLOAD] ${file.supabasePath}: ${msg}`);
        return;
      }

      const bodyBuffer = Buffer.from(await blob.arrayBuffer());
      const contentType = inferContentTypeFromPath(file.supabasePath);

      await s3.send(
        new PutObjectCommand({
          Bucket: bucketName,
          Key: file.r2Key,
          Body: bodyBuffer,
          ContentType: contentType,
          CacheControl: CACHE_CONTROL_IMMUTABLE,
        }),
      );

      const verified = await headR2Object(s3, bucketName, file.r2Key);
      if (!verified.exists) {
        failedFiles.push({ path: file.supabasePath, reason: 'R2 HeadObject verification failed' });
        console.error(`[FAIL-VERIFY] ${file.r2Key}`);
        return;
      }

      confirmedOnR2.add(file.supabasePath);
      migratedFiles++;
      console.log(
        `[MIGRATED] ${file.supabasePath} → ${file.dbValue} (${verified.contentLength} bytes, ${contentType})`,
      );
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      failedFiles.push({ path: file.supabasePath, reason });
      console.error(`[FAIL] ${file.supabasePath}: ${reason}`);
    }
  });

  // Only update DB rows where 100% of legacy paths are verified on R2
  const backupEntries: BackupEntry[] = [];
  let migratedRows = 0;

  for (const row of selected) {
    const allRowPaths = row.columnPaths.flatMap((c) => c.legacyPaths);
    const allVerified = allRowPaths.every((rawPath) => {
      const norm = normalizeLegacyFeedPath(rawPath);
      return confirmedOnR2.has(norm.supabasePath);
    });

    if (!allVerified) {
      console.warn(
        `[SKIP-ROW] ${row.target.table}#${row.id} skipped because not all files were verified on R2.`,
      );
      continue;
    }

    const updatePayload: Record<string, unknown> = {};
    const pendingBackups: BackupEntry[] = [];

    for (const col of row.columnPaths) {
      const pathMap = new Map<string, string>();
      const migratedPaths: BackupEntry['migratedPaths'] = [];
      for (const rawPath of col.legacyPaths) {
        const norm = normalizeLegacyFeedPath(rawPath);
        pathMap.set(rawPath, norm.dbValue);
        pathMap.set(norm.supabasePath, norm.dbValue);
        migratedPaths.push({
          oldPath: rawPath,
          supabasePath: norm.supabasePath,
          r2Key: norm.r2Key,
          dbValue: norm.dbValue,
        });
      }
      const newValue = transformValueToR2(col.oldValue, pathMap);
      updatePayload[col.column] = newValue;
      pendingBackups.push({
        table: row.target.table,
        id: row.id,
        column: col.column,
        oldValue: col.oldValue,
        newValue,
        migratedPaths,
      });
    }

    const { error: updateErr } = await supabase
      .from(row.target.table)
      .update(updatePayload)
      .eq(row.target.idColumn, row.id);

    if (updateErr) {
      failedFiles.push({
        path: `${row.target.table}#${row.id}`,
        reason: `DB update failed: ${updateErr.message}`,
      });
      console.error(`[FAIL-DB] ${row.target.table}#${row.id}: ${updateErr.message}`);
      continue;
    }

    backupEntries.push(...pendingBackups);
    migratedRows++;
  }

  let backupFilePath = '(none)';
  if (backupEntries.length > 0) {
    const tmpDir = path.join(process.cwd(), 'tmp');
    fs.mkdirSync(tmpDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    backupFilePath = path.join('tmp', `r2-migration-feed-${stamp}.json`);
    fs.writeFileSync(
      path.join(process.cwd(), backupFilePath),
      JSON.stringify(
        {
          createdAt: new Date().toISOString(),
          sourceBucket: ALLOWED_SOURCE_BUCKET,
          targetR2Bucket: bucketName,
          entries: backupEntries,
        },
        null,
        2,
      ),
      'utf8',
    );
  }

  console.log('\n=== EXECUTE SUMMARY ===');
  console.log(`migratedRows       : ${migratedRows}`);
  console.log(`migratedFiles      : ${migratedFiles}`);
  console.log(`skippedAlreadyR2   : ${alreadyR2RowsCount} rows (${skippedAlreadyInR2Bucket} files already in R2)`);
  console.log(`missingInSupabase  : ${missingInSupabase.length}`);
  console.log(`failedFiles        : ${failedFiles.length}`);
  console.log(`backupFile         : ${backupFilePath}`);
  if (missingInSupabase.length > 0) {
    console.log('Missing paths:', missingInSupabase);
  }
  if (failedFiles.length > 0) {
    console.log('Failures:', failedFiles);
  }
  console.log('');

  if (failedFiles.length > 0) {
    process.exitCode = 1;
  }
}

async function runRollback(supabase: SupabaseClient, backupFile: string): Promise<void> {
  const fullPath = path.resolve(process.cwd(), backupFile);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`Backup file not found: ${fullPath}`);
  }
  const payload = JSON.parse(fs.readFileSync(fullPath, 'utf8')) as { entries?: BackupEntry[] };
  const entries = payload.entries ?? [];
  let restored = 0;

  for (const entry of entries) {
    const { error } = await supabase
      .from(entry.table)
      .update({ [entry.column]: entry.oldValue })
      .eq('id', entry.id);
    if (error) {
      throw new Error(`Rollback failed on ${entry.table}#${entry.id}.${entry.column}: ${error.message}`);
    }
    restored++;
  }
  console.log(`\nRollback complete: restored ${restored} column values from ${backupFile}.\n`);
}

async function runCleanupSupabase(
  supabase: SupabaseClient,
  s3: S3Client,
  bucketName: string,
  backupFile: string,
  confirmDelete: boolean,
): Promise<void> {
  assertAllowedClubMediaBucket(ALLOWED_SOURCE_BUCKET);

  const fullPath = path.resolve(process.cwd(), backupFile);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`Backup file not found: ${fullPath}`);
  }
  const payload = JSON.parse(fs.readFileSync(fullPath, 'utf8')) as { entries?: BackupEntry[] };
  const entries = payload.entries ?? [];

  const fileMap = new Map<string, { supabasePath: string; r2Key: string }>();
  for (const entry of entries) {
    for (const mp of entry.migratedPaths ?? []) {
      const norm = normalizeLegacyFeedPath(mp.supabasePath);
      fileMap.set(norm.supabasePath, { supabasePath: norm.supabasePath, r2Key: norm.r2Key });
    }
  }

  const allFiles = Array.from(fileMap.values());
  if (!confirmDelete) {
    console.log(
      `\n=== CLEANUP PREVIEW (pass --confirm-delete to actually remove from Supabase ${ALLOWED_SOURCE_BUCKET}) ===`,
    );
    console.log(`Files queued for deletion: ${allFiles.length}`);
    for (const f of allFiles.slice(0, 15)) {
      console.log(`  - ${f.supabasePath}`);
    }
    if (allFiles.length > 15) {
      console.log(`  ... and ${allFiles.length - 15} more.`);
    }
    console.log('');
    return;
  }

  const verifiedToDelete: string[] = [];
  for (const f of allFiles) {
    const check = await headR2Object(s3, bucketName, f.r2Key);
    if (!check.exists) {
      throw new Error(`ABORT CLEANUP: ${f.r2Key} is NOT present on R2!`);
    }
    verifiedToDelete.push(f.supabasePath);
  }

  const BATCH_SIZE = 50;
  let deleted = 0;
  for (let i = 0; i < verifiedToDelete.length; i += BATCH_SIZE) {
    const batch = verifiedToDelete.slice(i, i + BATCH_SIZE);
    const { error } = await supabase.storage.from(ALLOWED_SOURCE_BUCKET).remove(batch);
    if (error) {
      throw new Error(`Cleanup batch failed: ${error.message}`);
    }
    deleted += batch.length;
  }

  console.log(
    `\nCleanup complete: removed ${deleted} verified objects from Supabase ${ALLOWED_SOURCE_BUCKET}.\n`,
  );
}

async function main() {
  bootstrapEnv();
  const { mode, limit, concurrency, backupFile, confirmDelete } = parseCliArgs(
    process.argv.slice(2),
  );

  const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  if (!supabaseUrl) {
    throw new Error('Missing NEXT_PUBLIC_SUPABASE_URL.');
  }

  const serviceRoleKey = await resolveServiceRoleKey(supabaseUrl);
  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  if (mode === 'dry-run') {
    await runDryRun(supabase, limit);
    return;
  }

  if (mode === 'rollback') {
    if (!backupFile) throw new Error('--rollback=<file> is required.');
    await runRollback(supabase, backupFile);
    return;
  }

  const { s3, bucketName } = createR2Client();

  if (mode === 'execute') {
    await runExecute(supabase, s3, bucketName, limit, concurrency);
    return;
  }

  if (mode === 'cleanup') {
    if (!backupFile) throw new Error('--cleanup-supabase=<file> is required.');
    await runCleanupSupabase(supabase, s3, bucketName, backupFile, confirmDelete);
  }
}

main().catch((err) => {
  console.error('[migrate-club-media-feed-to-r2] FATAL:', err instanceof Error ? err.message : err);
  process.exit(1);
});
