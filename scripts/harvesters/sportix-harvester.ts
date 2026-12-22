import { pathToFileURL } from 'node:url';
import {
  BROWSER_UA,
  getCliFlag,
  isOfficialSafeHttps,
  maybeSaveJsonOutput,
  normalizeNameAscii,
  postHarvestBatch,
  printSummaryTable,
  tryLaunchChromiumBrowser,
  type HarvestBatch,
  type HarvestedEntry,
  type IngestSummary,
} from './shared';

const GSO_PROVINCE_NAMES: Record<string, string> = {
  '01': 'Hà Nội',
  '11': 'Điện Biên',
  '12': 'Lai Châu',
  '14': 'Sơn La',
  '31': 'Hải Phòng',
  '34': 'Hưng Yên',
  '35': 'Ninh Bình',
  '46': 'Huế',
  '48': 'Đà Nẵng',
  '56': 'Khánh Hòa',
  '79': 'TP. Hồ Chí Minh',
  '92': 'Cần Thơ',
};

function parseSportixApiRows(rawList: unknown[], cap = 500, genderFilter: 'male' | 'female' = 'male'): HarvestedEntry[] {
  const out: HarvestedEntry[] = [];
  const seen = new Set<string>();
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const rawG = String(row.gender ?? '').trim().toLowerCase();
    const itemGender =
      rawG === 'male' || rawG === 'nam' || rawG === 'm'
        ? 'male'
        : rawG === 'female' || rawG === 'nu' || rawG === 'nữ' || rawG === 'f'
          ? 'female'
          : 'unknown';

    const profile = (row.profile ?? {}) as Record<string, unknown>;
    const username = String(row.username ?? '').trim();
    const name = String(profile.full_name ?? row.name ?? row.fullName ?? username ?? '').trim();
    if (genderFilter === 'female' && itemGender !== 'female') continue;
    if (genderFilter === 'male') {
      if (itemGender === 'female') continue;
      if (itemGender === 'unknown' && /(^|\s)thị(\s|$)/i.test(name)) continue;
    }

    const norm = normalizeNameAscii(name);
    const skillPb = ((row.skill_profile as Record<string, unknown> | undefined)?.pickleball ?? {}) as Record<string, unknown>;
    const rawNum = Number(row.pickleball_elo_rating ?? skillPb.rating ?? row.rating ?? row.score);
    if (!name || !norm || seen.has(norm) || !Number.isFinite(rawNum) || rawNum <= 0) continue;
    const score = rawNum > 20 ? rawNum / 1000 : rawNum;
    if (score < 1.0 || score > 9.0) continue;
    seen.add(norm);

    const rawProv = String(row.province_code ?? '').trim().padStart(2, '0');
    const location =
      GSO_PROVINCE_NAMES[rawProv] ??
      String(row.district ?? row.province ?? row.city ?? '').trim() ??
      'Việt Nam';

    out.push({
      rank: 0,
      player_name: name,
      country_code: 'VN',
      club_or_region: location || 'Việt Nam',
      score_value: Math.round(score * 1000) / 1000,
      profile_url: username
        ? `https://www.sportix.vn/players/${encodeURIComponent(username)}`
        : 'https://www.sportix.vn/bang-xep-hang',
      avatar_url: isOfficialSafeHttps(profile.avatar_url),
      extra_meta: { gender: itemGender },
    });
  }
  out.sort((a, b) => b.score_value - a.score_value);
  return out.slice(0, cap).map((e, i) => ({ ...e, rank: i + 1 }));
}

/**
 * Extracts real rows from Sportix Vietnam Pickleball public JSON API
 * (`https://api.sportix.vn/api/players?sport=pickleball&limit=50&page=N`)
 * with Playwright DOM fallback only if the API is unreachable.
 */
export async function harvestSportix(maxRank = 500): Promise<HarvestBatch[]> {
  const cap = Math.max(50, Math.min(maxRank, 500));
  const pageSize = 50;
  const maxPages = Math.ceil(cap / pageSize);

  // 1. Primary path: Direct public JSON API (fast, reliable, zero PII)
  try {
    const rawPlayers: unknown[] = [];
    for (let page = 1; page <= maxPages; page++) {
      const url = `https://api.sportix.vn/api/players?sport=pickleball&limit=${pageSize}&page=${page}`;
      const res = await fetch(url, {
        headers: { 'User-Agent': BROWSER_UA, Accept: 'application/json' },
        signal: AbortSignal.timeout(12_000),
      });
      if (!res.ok) break;
      const json = (await res.json()) as {
        data?: unknown[];
        meta?: { hasMore?: boolean };
      };
      const rows = Array.isArray(json?.data) ? json.data : [];
      if (rows.length === 0) break;
      rawPlayers.push(...rows);
      if (json?.meta?.hasMore === false || rows.length < pageSize) break;
    }

    const batches: HarvestBatch[] = [];
    const males = parseSportixApiRows(rawPlayers, cap, 'male');
    const females = parseSportixApiRows(rawPlayers, cap, 'female');
    if (males.length >= 3) {
      for (const cat of ['doubles_men', 'singles_men']) {
        batches.push({
          source_key: 'sportix_vietnam',
          category_key: cat,
          source_url: 'https://www.sportix.vn/bang-xep-hang',
          entries: males,
          note: `Sportix JSON API Harvester (${males.length} VĐV thật)`,
          mirror_official_avatars: false,
        });
      }
    }
    if (females.length >= 3) {
      for (const cat of ['doubles_women', 'singles_women']) {
        batches.push({
          source_key: 'sportix_vietnam',
          category_key: cat,
          source_url: 'https://www.sportix.vn/bang-xep-hang',
          entries: females,
          note: `Sportix JSON API Harvester (${females.length} VĐV nữ thật)`,
          mirror_official_avatars: false,
        });
      }
    }
    if (batches.length > 0) return batches;
  } catch (err) {
    console.warn('[sportix] JSON API error, trying Playwright fallback:', (err as Error).message);
  }

  // 2. Playwright fallback
  const intercepted: unknown[] = [];
  const launched = await tryLaunchChromiumBrowser();
  if (launched) {
    try {
      const page = await launched.browser.newPage({ userAgent: BROWSER_UA });
      page.on('response', async (resp: { url: () => string; headers: () => Record<string, string>; json: () => Promise<unknown> }) => {
        try {
          const ct = resp.headers()['content-type'] || '';
          if (!ct.includes('application/json')) return;
          if (!/api\/players|ranking|leaderboard/i.test(resp.url())) return;
          const body = (await resp.json()) as { data?: unknown[] };
          if (Array.isArray(body?.data)) intercepted.push(...body.data);
        } catch {
          // ignore
        }
      });

      await page.goto('https://www.sportix.vn/bang-xep-hang', {
        waitUntil: 'networkidle',
        timeout: 30_000,
      });
      await page.waitForTimeout(2000);

      const entriesFromApi = parseSportixApiRows(intercepted, cap, 'male');
      if (entriesFromApi.length >= 3) {
        return [
          {
            source_key: 'sportix_vietnam',
            category_key: 'doubles_men',
            source_url: 'https://www.sportix.vn/bang-xep-hang',
            entries: entriesFromApi,
            note: `Sportix Playwright Harvester (${entriesFromApi.length} VĐV thật)`,
          },
        ];
      }
    } catch (err) {
      console.warn('[sportix] Playwright error:', (err as Error).message);
    } finally {
      await launched.close();
    }
  }

  console.info(
    '[sportix] Không tìm thấy dữ liệu công khai ở lần chạy hiện tại — giữ nguyên snapshot cũ (nếu có).',
  );
  return [];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const maxRank = Number(getCliFlag('max') || process.env.HARVEST_MAX_RANK || '500');
  harvestSportix(maxRank)
    .then(async (batches) => {
      await maybeSaveJsonOutput(batches);
      const summaries: IngestSummary[] = [];
      for (const batch of batches) {
        summaries.push(await postHarvestBatch(batch));
      }
      printSummaryTable(summaries);
    })
    .catch((err) => {
      console.error('[sportix-harvester] fatal:', err);
      process.exit(1);
    });
}
