// The maths check: recompute every race FIS has confirmed and compare with the answer key (tests/expected.json),
// and make sure the page's script still compiles. The Publish site workflow runs it before publishing new code,
// and skips publishing if anything is off, so a broken change never reaches the site.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { snapshot, KEY } from './expected.mjs';
const RP = createRequire(import.meta.url)('../calc.js');
const key = JSON.parse(readFileSync(KEY, 'utf8'));
const races = RP.parseSeed(readFileSync(new URL('../races.txt', import.meta.url), 'utf8'));
let bad = 0, scores = 0;
for (const [id, want] of Object.entries(key)) {
  const race = races.find(r => r.id === id);
  if (!race) { console.log(`MISSING ${id} (${want.name}) is no longer in races.txt`); bad++; continue; }
  const got = snapshot(race, want.level), diffs = [];
  if (got.penalty !== want.penalty) diffs.push(`penalty ${got.penalty}, FIS ${want.penalty}`);
  for (const [bib, pts] of Object.entries(want.scores)) { scores++; if (got.scores[bib] !== pts) diffs.push(`bib ${bib}: ${got.scores[bib] || 'no score'}, FIS ${pts}`); }
  for (const bib of Object.keys(got.scores)) if (!(bib in want.scores)) diffs.push(`bib ${bib}: scored ${got.scores[bib]}, FIS had no finish`);
  if (diffs.length) { bad++; console.log(`WRONG ${id} (${want.name}): ${diffs.slice(0, 6).join('; ')}${diffs.length > 6 ? ` and ${diffs.length - 6} more` : ''}`); }
}
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8'), at = html.indexOf('<script>\n{');
try { if (at < 0) throw new Error('main script not found'); new Function(html.slice(at + 8, html.indexOf('</script>', at))); } catch (e) { console.log('BROKEN page script: ' + e.message); bad++; }   // the site's own script, up to its own closing tag
console.log(bad ? `${bad} problem(s): not publishing` : `maths check passed: ${Object.keys(key).length} races, ${scores} scores match FIS, page script compiles`);
process.exit(bad ? 1 : 0);
