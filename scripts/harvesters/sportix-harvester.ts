import { pathToFileURL } from 'node:url';
import {
  BROWSER_UA,
  getCliFlag,
  maybeSaveJsonOutput,
  normalizeNameAscii,
  postHarvestBatch,
  printSummaryTable,
  tryLaunchChromiumBrowser,
  type HarvestBatch,
  type HarvestedEntry,
  type IngestSummary,
} from './shared';

/**
 * Extracts real rows from Sportix Vietnam leaderboard (https://www.sportix.vn/bang-xep-hang)
 * via Playwright network interception when available, with safe HTML/table fallback.
 */
function parseSportixCandidateArray(rawList: unknown[], cap = 500): HarvestedEntry[] {
  const out: HarvestedEntry[] = [];
  const seen = new Set<string>();
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const name = String(
      row.name ?? row.fullName ?? row.displayName ?? row.playerName ?? '',
    ).trim();
    const norm = normalizeNameAscii(name);
    const rawScore = Number(
      row.sr ?? row.rating ?? row.score ?? row.points ?? row.sportixRating ?? row.elo,
    );
    if (!name || !norm || seen.has(norm) || !Number.isFinite(rawScore)) continue;
    if (rawScore < 1.0 || rawScore > 9.0) continue;
    seen.add(norm);
    const location = String(
      row.province ?? row.city ?? row.region ?? row.location ?? row.clubName ?? '',
    ).trim();
    out.push({
      rank: 0,
      player_name: name,
      country_code: 'VN',
      club_or_region: location || null,
      score_value: Math.round(rawScore * 1000) / 1000,
      profile_url: 'https://www.sportix.vn/bang-xep-hang',
    });
  }
  out.sort((a, b) => b.score_value - a.score_value);
  return out.slice(0, cap).map((e, i) => ({ ...e, rank: i + 1 }));
}

export async function harvestSportix(maxRank = 500): Promise<HarvestBatch[]> {
  const cap = Math.max(50, Math.min(maxRank, 500));
  const intercepted: unknown[] = [];

  const launched = await tryLaunchChromiumBrowser();
  if (launched) {
    try {
      const page = await launched.browser.newPage({ userAgent: BROWSER_UA });
      page.on('response', async (resp: { url: () => string; headers: () => Record<string, string>; json: () => Promise<unknown> }) => {
        try {
          const ct = resp.headers()['content-type'] || '';
          if (!ct.includes('application/json')) return;
          const u = resp.url();
          if (!/ranking|leaderboard|players|xep-hang|bang-xep-hang/i.test(u)) return;
          const body = (await resp.json()) as unknown;
          if (Array.isArray(body)) {
            intercepted.push(...body);
          } else if (body && typeof body === 'object') {
            const obj = body as Record<string, unknown>;
            const arr =
              (Array.isArray(obj.data) ? obj.data : null) ??
              (Array.isArray(obj.players) ? obj.players : null) ??
              (Array.isArray(obj.items) ? obj.items : null) ??
              (Array.isArray(obj.rankings) ? obj.rankings : null);
            if (arr) intercepted.push(...arr);
          }
        } catch {
          // Ignore non-JSON or aborted responses
        }
      });

      await page.goto('https://www.sportix.vn/bang-xep-hang', {
        waitUntil: 'networkidle',
        timeout: 30_000,
      });
      await page.waitForTimeout(2000);
      for (let i = 0; i < 4; i++) {
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
        await page.waitForTimeout(800);
      }

      const entriesFromApi = parseSportixCandidateArray(intercepted, cap);
      if (entriesFromApi.length >= 3) {
        return [
          {
            source_key: 'sportix_vietnam',
            category_key: 'doubles_men',
            source_url: 'https://www.sportix.vn/bang-xep-hang',
            entries: entriesFromApi,
            note: `Sportix Harvester (${entriesFromApi.length} VĐV thật)`,
          },
        ];
      }

      // DOM table extraction fallback
      const domRows = (await page.evaluate(() => {
        const rows: Array<{ name: string; location: string; score: number }> = [];
        document.querySelectorAll('table tbody tr').forEach((tr) => {
          const cells = Array.from(tr.querySelectorAll('td')).map((td) => td.textContent?.trim() || '');
          if (cells.length >= 3) {
            const maybeScore = Number(cells[cells.length - 1]?.replace(',', '.'));
            if (Number.isFinite(maybeScore) && maybeScore >= 1.0 && maybeScore <= 9.0) {
              rows.push({
                name: cells[1] || cells[0] || '',
                location: cells.length >= 4 ? cells[2] || '' : '',
                score: maybeScore,
              });
            }
          }
        });
        return rows;
      })) as Array<{ name: string; location: string; score: number }>;

      const fromDom = parseSportixCandidateArray(domRows, cap);
      if (fromDom.length >= 3) {
        return [
          {
            source_key: 'sportix_vietnam',
            category_key: 'doubles_men',
            source_url: 'https://www.sportix.vn/bang-xep-hang',
            entries: fromDom,
            note: `Sportix DOM Harvester (${fromDom.length} VĐV)`,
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
    '[sportix] Không tìm thấy JSON API/bảng công khai ở lần chạy hiện tại — giữ nguyên snapshot cũ (nếu có).',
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
