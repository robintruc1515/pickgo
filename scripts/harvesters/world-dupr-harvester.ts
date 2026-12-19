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
 * Parses public DUPR Webflow sections from https://www.dupr.com/rankings
 * (doubles_men, doubles_women, singles_men, singles_women).
 */
function parseDuprWebflowHtml(html: string, maxRank = 200): HarvestBatch[] {
  const batches: HarvestBatch[] = [];
  const markers = [...html.matchAll(/class="[^"]*w-dyn-items[^"]*"/g)];
  const mapping: Array<[number, string]> = [
    [1, 'doubles_men'],
    [2, 'doubles_women'],
    [3, 'singles_men'],
    [4, 'singles_women'],
  ];

  for (const [sectionIdx, categoryKey] of mapping) {
    if (!markers[sectionIdx]) continue;
    const start = markers[sectionIdx]!.index ?? 0;
    const end = markers[sectionIdx + 1]?.index ?? html.length;
    const chunk = html.slice(start, end);

    const rowRegex =
      /class="heading-table name">([^<]+)<\/div>[\s\S]{0,480}?class="heading-table right">([^<]+)<\/div>/gi;
    const entries: HarvestedEntry[] = [];
    const seen = new Set<string>();
    let m: RegExpExecArray | null;

    while ((m = rowRegex.exec(chunk)) !== null && entries.length < maxRank) {
      const name = (m[1] ?? '').replace(/&amp;/g, '&').trim();
      const score = Number((m[2] ?? '').replace(/,/g, '.').trim());
      const norm = normalizeNameAscii(name);
      if (!name || !norm || seen.has(norm) || !Number.isFinite(score) || score < 1.0 || score > 9.0) {
        continue;
      }
      seen.add(norm);
      entries.push({
        rank: entries.length + 1,
        player_name: name,
        country_code: 'US',
        club_or_region: null,
        score_value: Math.round(score * 1000) / 1000,
        profile_url: 'https://www.dupr.com/rankings',
      });
    }

    if (entries.length >= 3) {
      batches.push({
        source_key: 'dupr_world',
        category_key: categoryKey,
        source_url: 'https://www.dupr.com/rankings',
        entries,
        note: `DUPR World Harvester (${entries.length} VĐV)`,
      });
    }
  }

  return batches;
}

/**
 * Attempts Playwright browser scraping on https://www.dupr.com/rankings and
 * falls back to direct HTML fetch when Chromium is not available locally.
 */
export async function harvestWorldDupr(maxRank = 200): Promise<HarvestBatch[]> {
  const cap = Math.max(50, Math.min(maxRank, 500));
  const launched = await tryLaunchChromiumBrowser();
  if (launched) {
    try {
      const page = await launched.browser.newPage({ userAgent: BROWSER_UA });
      await page.goto('https://www.dupr.com/rankings', {
        waitUntil: 'networkidle',
        timeout: 30_000,
      });
      await page.waitForTimeout(1500);
      const html = (await page.content()) as string;
      const fromPw = parseDuprWebflowHtml(html, cap);
      if (fromPw.length > 0) return fromPw;
    } catch (err) {
      console.warn('[world-dupr] Playwright error, falling back to fetch:', (err as Error).message);
    } finally {
      await launched.close();
    }
  }

  try {
    const res = await fetch('https://www.dupr.com/rankings', {
      headers: { 'User-Agent': BROWSER_UA, Accept: 'text/html' },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return [];
    const html = await res.text();
    return parseDuprWebflowHtml(html, cap);
  } catch (err) {
    console.warn('[world-dupr] fetch fallback error:', (err as Error).message);
    return [];
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const maxRank = Number(getCliFlag('max') || process.env.HARVEST_MAX_RANK || '200');
  harvestWorldDupr(maxRank)
    .then(async (batches) => {
      await maybeSaveJsonOutput(batches);
      const summaries: IngestSummary[] = [];
      for (const batch of batches) {
        summaries.push(await postHarvestBatch(batch));
      }
      printSummaryTable(summaries);
    })
    .catch((err) => {
      console.error('[world-dupr-harvester] fatal:', err);
      process.exit(1);
    });
}
