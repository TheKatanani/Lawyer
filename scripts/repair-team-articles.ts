import fs from 'fs';
import path from 'path';
import readline from 'readline/promises';
import { stdin as input, stdout as output } from 'process';

function loadEnvFileIfExists(filePath: string) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, 'utf-8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let val = line.slice(eqIndex + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

function printReport(title: string, report: Awaited<ReturnType<typeof import('../src/server/db/repair-team-articles').inspectAndRepairTeamArticles>>) {
  console.log(`\n=== ${title} (project: ${report.projectId}, dryRun: ${report.dryRun}) ===`);
  for (const col of report.collections) {
    console.log(
      `- ${col.collection}: inspected=${col.inspectedCount}, pendingWrites=${col.writeCount}`
    );
    for (const item of col.items) {
      const detail = item.reasons.length > 0 ? ` [${item.reasons.join(', ')}]` : '';
      console.log(`  * ${item.id}: ${item.action}${detail}`);
    }
  }
}

async function main() {
  loadEnvFileIfExists(path.resolve(process.cwd(), '.env.local'));
  const args = new Set(process.argv.slice(2));
  const dryRun = args.has('--dry-run');

  const { inspectAndRepairTeamArticles } = await import(
    '../src/server/db/repair-team-articles'
  );

  // Always inspect first in dry-run mode
  const preview = await inspectAndRepairTeamArticles(undefined, { dryRun: true });
  printReport('TeamMembers & Articles Inspection', preview);

  const totalPending = preview.collections.reduce((sum, c) => sum + c.writeCount, 0);
  if (dryRun) {
    console.log('\n[DRY_RUN] No changes were written to Firestore.');
    return;
  }

  if (totalPending === 0) {
    console.log('\n[OK] teamMembers and articles are already healthy. Nothing to write.');
    return;
  }

  if (!input.isTTY) {
    console.error(
      '\n[ABORTED] Interactive confirmation prompt required when running without --dry-run.'
    );
    process.exit(1);
  }

  const rl = readline.createInterface({ input, output });
  try {
    const answer = await rl.question(
      `\nType "CONFIRM" to apply ${totalPending} write(s) ONLY to "teamMembers" and "articles" in "${preview.projectId}": `
    );
    if (answer.trim() !== 'CONFIRM') {
      console.log('Aborted by operator. Zero writes committed.');
      return;
    }
  } finally {
    rl.close();
  }

  const applied = await inspectAndRepairTeamArticles(undefined, { dryRun: false });
  printReport('TeamMembers & Articles Repair Applied', applied);
}

main().catch((err) => {
  console.error('[REPAIR_ERROR]', err?.message || err);
  process.exit(1);
});
