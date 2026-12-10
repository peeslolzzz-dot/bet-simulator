// Entry point for the data robot in GitHub Actions:
//   [ODDS_API_KEY=...] vite-node scripts/robot.ts <previous data dir> <output dir>
// Reads and writes live.json (what the app loads) and robot-state.json (the robot's memory:
// past results, player statistics, credit budget). Never prints the API key. Always writes
// output files, keeping the previous data when a source fails.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ESPN_BASE } from '../src/robot/espn';
import type { HttpGet } from '../src/robot/open';
import { runRobot, type ApiGet, type EspnGet } from '../src/robot/robot';

const [prevDir, outDir] = process.argv.slice(2);
if (!outDir) {
  console.error('usage: robot.ts <prev dir> <out dir>');
  process.exit(2);
}

function readJson(file: string) {
  if (!prevDir || !existsSync(join(prevDir, file))) return null;
  try {
    return JSON.parse(readFileSync(join(prevDir, file), 'utf8'));
  } catch {
    console.log(`Previous ${file} could not be read; starting fresh.`);
    return null;
  }
}

const key = (process.env.ODDS_API_KEY ?? '').trim();
const num = (v: string | null) => (v == null || v === '' ? undefined : Number(v));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fetchWithRetry(url: URL, label: string, accept = 'application/json'): Promise<Response> {
  let last = '';
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { accept, 'user-agent': 'Mozilla/5.0 (compatible; football-simulator-robot)' }, signal: AbortSignal.timeout(45_000) });
      if (res.status < 500 && res.status !== 429) return res;
      last = `HTTP ${res.status}`;
    } catch (e) {
      last = (e as Error).message;
    }
    await sleep(2000 * (attempt + 1));
  }
  throw new Error(`Could not reach ${label} (${last})`);
}

const get: ApiGet = async (path, params) => {
  const url = new URL('https://api.the-odds-api.com/v4' + path);
  url.searchParams.set('apiKey', key);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  const res = await fetchWithRetry(url, 'The Odds API');
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  if (!res.ok) throw new Error(`The Odds API answered ${res.status}: ${json?.message || text.slice(0, 200)}`);
  return { json, remaining: num(res.headers.get('x-requests-remaining')), used: num(res.headers.get('x-requests-used')) };
};

let espnCalls = 0;
const espn: EspnGet = async (path, params) => {
  if (espnCalls++) await sleep(250); // be gentle with the public feed
  const url = new URL(ESPN_BASE + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  const res = await fetchWithRetry(url, 'the match feed');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
};

let httpCalls = 0;
const http: HttpGet = async (u) => {
  if (httpCalls++) await sleep(300); // be gentle with the free sources
  const url = new URL(u);
  const res = await fetchWithRetry(url, url.hostname, '*/*');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
};

const { data, state } = await runRobot({ key, prev: readJson('live.json'), prevState: readJson('robot-state.json'), now: Date.now(), get, espn, http });
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'live.json'), JSON.stringify(data));
writeFileSync(join(outDir, 'robot-state.json'), JSON.stringify(state));
for (const line of data.status.log) console.log(line);
const upcoming = data.fixtures.filter((f) => f.status === 'scheduled');
console.log(
  `Wrote ${data.fixtures.length} fixtures (${upcoming.length} upcoming, ${upcoming.filter((f) => f.selections.length).length} priced); ` +
    `feed requests: ${espnCalls}, open data downloads: ${httpCalls}; history: ${Object.keys(state.matches).length} matches, ${Object.keys(state.names).length} players`,
);
// for the workflow's matchday loop: is a match on or just over, and did results change?
const loopInfo = process.env.LOOP_INFO;
if (loopInfo) {
  const now = data.generatedAt;
  const before = new Map<string, string>(((readJson('live.json')?.fixtures ?? []) as typeof data.fixtures).map((f) => [f.id, JSON.stringify([f.status, f.score, f.stats])]));
  const changed = data.fixtures.filter((f) => f.status !== 'scheduled' && before.get(f.id) !== JSON.stringify([f.status, f.score, f.stats])).length;
  const busy = data.fixtures.some(
    (f) =>
      (f.kickoff > now - 3 * 3600_000 && f.kickoff < now + 10 * 60_000 && (f.status === 'scheduled' || f.status === 'live')) ||
      (f.status === 'finished' && f.kickoff > now - 3 * 3600_000 && !f.stats?.played?.length),
  );
  // a match within the next 12 hours, or one over in the last 12 without its line-ups yet: the
  // workflow keeps starting the next run itself (GitHub's own hourly schedule skips many hours)
  const soon =
    busy ||
    data.fixtures.some(
      (f) =>
        (f.status === 'scheduled' && f.kickoff > now - 3 * 3600_000 && f.kickoff < now + 12 * 3600_000) ||
        (f.status === 'finished' && f.kickoff > now - 12 * 3600_000 && !f.stats?.played?.length),
    );
  writeFileSync(loopInfo, JSON.stringify({ busy, soon, changed }));
  console.log(`Matchday loop: ${busy ? 'matches on or just over' : soon ? 'matches later today' : 'nothing on'}, ${changed} matches changed`);
}
if (data.status.error) console.log(`::warning::Data robot: ${data.status.error}`);
if (data.status.problems?.length) console.log(`::warning::Odds check: ${data.status.problems.length} prices look wrong, e.g. ${data.status.problems.slice(0, 3).join('; ')}`);
if (data.status.oddsError) console.log(`::warning::Data robot (odds): ${data.status.oddsError}`);
