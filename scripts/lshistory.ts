// Downloads past LiveScore day lists and writes the results the team ratings use, with their
// competition and the team names, for testing the odds model on past seasons:
//   vite-node scripts/lshistory.ts <days back> <out.json>
import { writeFileSync } from 'fs';
import { lsDayUrl, parseLsResults, type LsResult } from '../src/robot/livescore';

const days = Number(process.argv[2] ?? 730);
const out = process.argv[3] ?? 'ls.json';
const D = 86_400_000;
const today = Date.parse(new Date().toISOString().slice(0, 10));
const res: Record<string, LsResult> = {};
const names: Record<string, string> = {};
const seen = new Set<string>();
let ok = 0,
  failed = 0;
for (let i = 1; i <= days; i++) {
  const url = lsDayUrl(today - i * D);
  try {
    const r = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0 (compatible; football-simulator-robot)' }, signal: AbortSignal.timeout(30_000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    Object.assign(res, parseLsResults(j, names));
    // competitions whose code the ratings may be missing (printed once)
    for (const st of j?.Stages ?? []) {
      const code = `${st?.Ccd}/${st?.Scd}`;
      if (/eredivisie|netherlands|holland/i.test(code) && !seen.has(code)) {
        seen.add(code);
        console.log('stage', code, st?.Snm ?? '', st?.Cnm ?? '');
      }
    }
    ok++;
  } catch (e: any) {
    failed++;
    console.log(url, e?.message ?? e);
  }
  await new Promise((r) => setTimeout(r, 250));
}
writeFileSync(out, JSON.stringify({ res, names }));
console.log(`${ok} days read, ${failed} failed, ${Object.keys(res).length} results`);
