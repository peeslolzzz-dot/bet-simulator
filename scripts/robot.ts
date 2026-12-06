// Entry point for the data robot in GitHub Actions:
//   ODDS_API_KEY=... vite-node scripts/robot.ts <previous live.json or -> <output live.json>
// Never prints the API key. Always writes an output file (keeping the previous data on errors).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { runRobot, type ApiGet, type LiveData } from '../src/robot/robot';

const [prevPath, outPath] = process.argv.slice(2);
if (!outPath) {
  console.error('usage: robot.ts <prev.json|-> <out.json>');
  process.exit(2);
}

let prev: LiveData | null = null;
if (prevPath && prevPath !== '-' && existsSync(prevPath)) {
  try {
    prev = JSON.parse(readFileSync(prevPath, 'utf8'));
  } catch {
    console.log('Previous data could not be read; starting fresh.');
  }
}

const key = (process.env.ODDS_API_KEY ?? '').trim();
const num = (v: string | null) => (v == null || v === '' ? undefined : Number(v));

const get: ApiGet = async (path, params) => {
  const url = new URL('https://api.the-odds-api.com/v4' + path);
  url.searchParams.set('apiKey', key);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  let res: Response | undefined;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      res = await fetch(url, { headers: { accept: 'application/json' } });
      if (res.status < 500) break;
    } catch (e) {
      if (attempt === 2) throw new Error(`Could not reach The Odds API (${(e as Error).message})`);
    }
    await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
  }
  if (!res) throw new Error('Could not reach The Odds API');
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    const msg = json?.message || text.slice(0, 200) || `HTTP ${res.status}`;
    throw new Error(`The Odds API ${path.split('/').slice(0, 3).join('/')} answered ${res.status}: ${msg}`);
  }
  return { json, remaining: num(res.headers.get('x-requests-remaining')), used: num(res.headers.get('x-requests-used')) };
};

const data = await runRobot({ key, prev, now: Date.now(), get });
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(data));
for (const line of data.status.log) console.log(line);
const upcoming = data.fixtures.filter((f) => f.status === 'scheduled');
console.log(
  `Wrote ${data.fixtures.length} fixtures (${upcoming.length} upcoming, ${upcoming.filter((f) => f.selections.length).length} with odds); ` +
    `credits used this run: ${data.status.spent}, remaining: ${data.status.remaining ?? '?'}`,
);
if (data.status.error && !data.status.noKey) console.log(`::warning::Data robot: ${data.status.error}`);
if (data.status.noKey) console.log('::notice::Data robot: add the ODDS_API_KEY secret to fetch real matches (see README).');
