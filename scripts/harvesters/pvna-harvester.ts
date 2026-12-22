import { pathToFileURL } from 'node:url';
import {
  BROWSER_UA,
  getCliFlag,
  maybeSaveJsonOutput,
  normalizeNameAscii,
  postHarvestBatch,
  printSummaryTable,
  type HarvestBatch,
  type HarvestedEntry,
  type IngestSummary,
} from './shared';

const PVNA_TARGETS: Array<{
  category: string;
  gender: 'male' | 'female';
  scoreField: 'doubleScore' | 'singleScore';
}> = [
  { category: 'doubles_men', gender: 'male', scoreField: 'doubleScore' },
  { category: 'singles_men', gender: 'male', scoreField: 'singleScore' },
  { category: 'doubles_women', gender: 'female', scoreField: 'doubleScore' },
  { category: 'singles_women', gender: 'female', scoreField: 'singleScore' },
];

function normalizePvnaGender(raw: unknown): 'male' | 'female' | 'unknown' {
  const val = String(raw ?? '').trim().toLowerCase();
  if (val === 'male' || val === 'nam' || val === 'm') return 'male';
  if (val === 'female' || val === 'nu' || val === 'nữ' || val === 'f') return 'female';
  return 'unknown';
}

/**
 * Harvests PVNA Vietnam public rankings strictly reading NON-PII fields only:
 * name, city, gender, doubleScore, singleScore, matchesPlayed*.
 * Deliberately ignores email, phone, cccd1, cccd2, and unverified cartoon avatars.
 */
export async function harvestPvna(maxRank = 500): Promise<HarvestBatch[]> {
  const cap = Math.max(50, Math.min(maxRank, 500));
  const pageSize = 50;
  const totalPages = Math.ceil(cap / pageSize);
  const batches: HarvestBatch[] = [];

  for (const target of PVNA_TARGETS) {
    const collected: HarvestedEntry[] = [];
    const seen = new Set<string>();

    for (let page = 0; page < totalPages; page++) {
      const url = `https://pvna.vn/api/webPlayers?limit=${pageSize}&page=${page}&gender=${target.gender}&sortBy=${target.scoreField}&sortOrder=desc`;
      try {
        const res = await fetch(url, {
          headers: { 'User-Agent': BROWSER_UA, Accept: 'application/json' },
          signal: AbortSignal.timeout(12_000),
        });
        if (!res.ok) {
          console.warn(`[pvna] ${target.category} page ${page} HTTP ${res.status}`);
          break;
        }
        const json = (await res.json()) as {
          data?: { players?: Array<Record<string, unknown>> };
          players?: Array<Record<string, unknown>>;
        };
        const rows = Array.isArray(json?.data?.players)
          ? json.data.players
          : Array.isArray(json?.players)
            ? json.players
            : [];
        if (rows.length === 0) break;

        for (const row of rows) {
          const itemGender = normalizePvnaGender(row.gender);
          if (itemGender !== target.gender) continue;

          const name = typeof row.name === 'string' ? row.name.trim() : '';
          const norm = normalizeNameAscii(name);
          const rawScore = Number(row[target.scoreField]);
          if (
            !name ||
            !norm ||
            seen.has(norm) ||
            !Number.isFinite(rawScore) ||
            rawScore < 1.0 ||
            rawScore > 9.0
          ) {
            continue;
          }
          seen.add(norm);
          const city = typeof row.city === 'string' ? row.city.trim() : '';
          const played =
            target.scoreField === 'doubleScore'
              ? Number(row.matchesPlayedDoubles ?? 0)
              : Number(row.matchesPlayedSingles ?? 0);

          collected.push({
            rank: 0,
            player_name: name,
            country_code: 'VN',
            club_or_region: city || null,
            score_value: Math.round(rawScore * 1000) / 1000,
            profile_url: 'https://pvna.vn/players',
            avatar_url: null, // PVNA raw avatars include cartoons/banners — use strict Vision discovery instead
            extra_meta: {
              matches_played: Number.isFinite(played) ? played : null,
              gender: target.gender,
            },
          });
        }
        if (rows.length < pageSize) break;
      } catch (err) {
        console.warn(`[pvna] ${target.category} page ${page} error:`, (err as Error).message);
        break;
      }
    }

    collected.sort((a, b) => b.score_value - a.score_value);
    const ranked = collected.slice(0, cap).map((item, idx) => ({
      ...item,
      rank: idx + 1,
    }));

    batches.push({
      source_key: 'pvna_vietnam',
      category_key: target.category,
      source_url: 'https://pvna.vn/players',
      entries: ranked,
      note: `PVNA Harvester (${ranked.length} VĐV thật, Zero PII)`,
      mirror_official_avatars: false,
    });
  }

  return batches;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const maxRank = Number(getCliFlag('max') || process.env.HARVEST_MAX_RANK || '500');
  harvestPvna(maxRank)
    .then(async (batches) => {
      await maybeSaveJsonOutput(batches);
      const summaries: IngestSummary[] = [];
      for (const batch of batches) {
        summaries.push(await postHarvestBatch(batch));
      }
      printSummaryTable(summaries);
    })
    .catch((err) => {
      console.error('[pvna-harvester] fatal:', err);
      process.exit(1);
    });
}
