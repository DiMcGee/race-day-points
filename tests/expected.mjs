// The maths check's answer key: every race FIS has confirmed, with its penalty and every finisher's FIS points
// as worked out by calc.js when FIS confirmed them. tests/check.mjs recomputes them after any code change.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
const RP = createRequire(import.meta.url)('../calc.js');
export const KEY = new URL('./expected.json', import.meta.url);

export function snapshot(race, levelId) {
  const level = RP.LEVELS.find(l => l.id === (levelId || race.level)) || RP.LEVELS[0];
  const R = RP.compute(race, level), scores = {};
  R.rows.filter(r => r.result != null).forEach(r => { scores[r.bib] = RP.fmtPts(r.result); });
  return { name: `${RP.raceDate(race).key} ${race.gender} ${race.event} ${race.resort}`, level: level.id, penalty: RP.fmtPts(R.applied), scores };
}

// Add or refresh races in the answer key (called when a race is marked official).
export function remember(text, entries) {
  const key = existsSync(KEY) ? JSON.parse(readFileSync(KEY, 'utf8')) : {}, races = RP.parseSeed(text);
  for (const { id, level } of entries) { const r = races.find(x => x.id === id); if (r) key[id] = snapshot(r, level); }
  writeFileSync(KEY, JSON.stringify(key, null, 1) + '\n');
}

// node tests/expected.mjs   start the answer key from the races already official in races.txt
import { pathToFileURL } from 'node:url';
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const text = readFileSync(new URL('../races.txt', import.meta.url), 'utf8');
  const official = RP.parseSeed(text).filter(r => r.status === 'official').map(r => ({ id: r.id }));
  remember(text, official);
  console.log(`answer key: ${official.length} official races`);
}
