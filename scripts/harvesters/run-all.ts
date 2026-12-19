import { harvestPpa } from './ppa-harvester';
import { harvestPvna } from './pvna-harvester';
import {
  getCliFlag,
  maybeSaveJsonOutput,
  postHarvestBatch,
  printSummaryTable,
  type HarvestBatch,
  type IngestSummary,
} from './shared';
import { harvestSportix } from './sportix-harvester';
import { harvestWorldDupr } from './world-dupr-harvester';

type SourceSelector = 'all' | 'pvna' | 'ppa' | 'world-dupr' | 'sportix';

async function main() {
  const sourceArg = (
    getCliFlag('source') ||
    process.env.HARVEST_SOURCE ||
    'all'
  ).toLowerCase() as SourceSelector;
  const maxRank = Number(getCliFlag('max') || process.env.HARVEST_MAX_RANK || '300');

  console.log(`🚀 Bắt đầu chạy PickGo Ranking Harvester (source=${sourceArg}, max=${maxRank})`);

  const allBatches: HarvestBatch[] = [];
  const tasks: Array<{ name: string; run: () => Promise<HarvestBatch[]> }> = [];

  if (sourceArg === 'all' || sourceArg === 'pvna') {
    tasks.push({ name: 'pvna', run: () => harvestPvna(maxRank) });
  }
  if (sourceArg === 'all' || sourceArg === 'ppa') {
    tasks.push({ name: 'ppa', run: () => harvestPpa(maxRank) });
  }
  if (sourceArg === 'all' || sourceArg === 'world-dupr') {
    tasks.push({ name: 'world-dupr', run: () => harvestWorldDupr(maxRank) });
  }
  if (sourceArg === 'all' || sourceArg === 'sportix') {
    tasks.push({ name: 'sportix', run: () => harvestSportix(maxRank) });
  }

  for (const t of tasks) {
    try {
      console.log(`\n⏳ Đang thu thập nguồn: ${t.name}...`);
      const batches = await t.run();
      console.log(`   → Thu được ${batches.length} bảng từ ${t.name}`);
      allBatches.push(...batches);
    } catch (err) {
      console.error(`   ❌ Lỗi thu thập ${t.name}:`, (err as Error).message);
    }
  }

  await maybeSaveJsonOutput(allBatches);

  const summaries: IngestSummary[] = [];
  for (const batch of allBatches) {
    try {
      summaries.push(await postHarvestBatch(batch));
    } catch (err) {
      summaries.push({
        source_key: batch.source_key,
        category_key: batch.category_key,
        harvested: batch.entries.length,
        status: 'failed',
        detail: (err as Error).message,
      });
    }
  }

  printSummaryTable(summaries);

  const failedCount = summaries.filter((s) => s.status === 'failed').length;
  if (failedCount > 0 && summaries.every((s) => s.status === 'failed')) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('[run-all] fatal:', err);
  process.exit(1);
});
