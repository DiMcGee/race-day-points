// Official results from FIS, checked by the live-timing bot at the start of every run.
//
// Once FIS posts a race's official results, every finisher's FIS points and total time are compared with
// what this site worked out from live timing. If they all match, the race is marked official in races.txt
// (status=official, fis=<FIS race id>), so the page shows it as official and links to FIS.
// If anything differs (a time corrected by the jury, a late DSQ, different list points), nothing is changed:
// the differences go to the bot's log for a person to look at, and the race keeps saying unofficial.
//
// The FIS race id comes from another race of the same event that already has one: every FIS results page
// has a picker listing all the races of its event. The race's codex (from the start list) confirms the match.

import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const RP = createRequire(import.meta.url)('../calc.js');
const FIS = 'https://www.fis-ski.com/DB/general/results.html?sectorcode=AL&raceid=';
const HEAD = { 'user-agent': 'Mozilla/5.0 (compatible; RaceDayPoints/1.0; +https://racedaypoints.ca)', 'accept-language': 'en' };
const DAY = 86400000;

const clean = s => s.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#0?39;|&rsquo;|&apos;/g, "'")
  .replace(/\s+/g, ' ').trim();
const norm = s => String(s || '').toLowerCase().replace(/[^a-z]/g, '');

async function fisPage(id) {
  const r = await fetch(FIS + id, { headers: HEAD, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`FIS race ${id} answered ${r.status}`);
  return r.text();
}

// The "Select another competition result" picker: [{ id, label: "21.12.2026 - Women's Slalom | FIS" }]
export function eventRaces(html) {
  const out = [];
  for (const m of html.matchAll(/<option\b[^>]*value="([^"]*)"[^>]*>([^<]*)<\/option>/gi)) {
    const id = (/raceid=(\d+)/i.exec(m[1]) || /^\s*(\d{5,7})\s*$/.exec(m[1]) || [])[1];
    if (id) out.push({ id, label: clean(m[2]) });
  }
  return out;
}

// Each result row is a link to the athlete's FIS page; its cells hold rank, bib, FIS code, name, year,
// nation, run times, total, difference and points. Only the order of rank and bib is relied on: the
// numbers are then checked by looking for this site's own total time and FIS points among the cells.
export function resultRows(html) {
  return html.split(/<a\b[^>]*athlete-biography\.html[^>]*>/i).slice(1).map(part => {
    const cells = [...part.slice(0, part.search(/<\/a>/i)).matchAll(/>([^<>]+)</g)].map(m => clean(m[1])).filter(Boolean);
    const ints = cells.filter(c => /^\d{1,3}$/.test(c));
    return { cells, rank: /^\d{1,3}$/.test(cells[0] || '') ? +cells[0] : null, bib: ints.length > 1 ? ints[1] : null };
  });
}

export const isOfficial = html => /official results/i.test(html) && !/unofficial results/i.test(html);
// FIS posts official times first; the points count once the jury's reports are in ("Valid for FIS Pts: YES").
export const pointsValid = html => /Valid for FIS Pts:\s*YES/i.test(clean(html));
export const codexOf = html => (/CODEX:\s*<?[^0-9<]*?(\d{3,5})/i.exec(html.replace(/<[^>]*>/g, ' ')) || [])[1] || '';

// Compare FIS's finishers with ours. Returns { ok, checked, problems[] }.
export function compare(race, rows, level) {
  const R = RP.compute(race, level);
  const ours = new Map(R.rows.filter(r => r.result != null && r.tt != null).map(r => [String(r.bib), r]));
  const fin = rows.filter(r => r.rank != null && r.bib);
  const problems = [];
  for (const f of fin) {
    const o = ours.get(f.bib);
    if (!o) { problems.push(`bib ${f.bib}: FIS has a finish (${f.cells.join(' ')}), we don't`); continue; }
    const pts = RP.fmtPts(o.result), tt = RP.fmtTime(o.tt);
    if (!f.cells.includes(pts) || !f.cells.includes(tt)) problems.push(`bib ${f.bib} ${o.name}: ours ${tt} / ${pts}, FIS row: ${f.cells.join(' ')}`);
    ours.delete(f.bib);
  }
  for (const o of ours.values()) problems.push(`bib ${o.bib} ${o.name}: we have a finish (${RP.fmtTime(o.tt)}), FIS doesn't`);
  return { ok: fin.length > 0 && !problems.length, checked: fin.length, problems };
}

function mark(text, id, fisId) {
  const start = text.indexOf(`@race ${id}\n`);
  if (start < 0) return text;
  const next = text.indexOf('\n@race ', start + 1), end = next < 0 ? text.length : next + 1;
  let block = text.slice(start, end).replace(/^status=unofficial$/m, 'status=official');
  if (!/^fis=/m.test(block)) block = block.replace(/^status=official$/m, `status=official\nfis=${fisId}`);
  return text.slice(0, start) + block + text.slice(end);
}

// Races that finished at least a few hours ago, are still unofficial, and carry a codex.
export async function checkOfficial(log, file = 'races.txt', now = Date.now()) {
  let text = readFileSync(file, 'utf8');
  const races = RP.parseSeed(text);
  const dayStart = r => Date.parse(RP.raceDate(r).key + 'T00:00:00-07:00');   // race day, Mountain time
  const todo = races.filter(r => r.status !== 'official' && !r.placeholder && r.codex && /^\d+$/.test(r.id)
    && now - dayStart(r) > 18 * 3600000 && now - dayStart(r) < 45 * DAY);   // from 6 PM on race day, for 45 days
  if (!todo.length) return false;
  let changed = false;
  const pages = new Map();
  const get = async id => { if (!pages.has(id)) pages.set(id, await fisPage(id)); return pages.get(id); };
  for (const race of todo) {
    try {
      let fisId = race.fis;
      if (!fisId) {
        const sib = races.find(r => r.fis && r.name === race.name && r.resort === race.resort);
        if (!sib) { log(`official: ${race.id} has no FIS race id yet, and no other race of its event has one`); continue; }
        const d = RP.raceDate(race), dd = d.key.slice(8, 10) + '.' + d.key.slice(5, 7) + '.' + d.key.slice(0, 4);
        const g = norm(race.gender) + 's', ev = norm(race.event);
        const options = eventRaces(await get(sib.fis)).filter(o => o.label.startsWith(dd) && norm(o.label).includes(g)
          && norm(o.label).includes(ev) && (ev.includes('giant') || !norm(o.label).includes('giant')));
        for (const o of options) { if (codexOf(await get(o.id)) === race.codex) { fisId = o.id; break; } }
        if (!fisId) { log(`official: no FIS race for ${race.id} (${dd} ${race.gender} ${race.event}, codex ${race.codex}) among ${options.length} candidates`); continue; }
      }
      const html = await get(fisId);
      if (!isOfficial(html)) { log(`official: FIS race ${fisId} (${race.id}) not posted as official yet`); continue; }
      if (!pointsValid(html)) { log(`official: FIS race ${fisId} (${race.id}) has official times, but its FIS points aren't valid yet (waiting for reports)`); continue; }
      const rows = resultRows(html);
      if (!rows.length) { log(`official: FIS race ${fisId} has no result rows yet`); continue; }
      // FIS points depend on the race's level (minimum penalty, category adder): accept the level that matches.
      const tries = RP.LEVELS.map(level => ({ level, ...compare(race, rows, level) }));
      const c = tries.find(t => t.ok) || tries.reduce((a, b) => (b.problems.length < a.problems.length ? b : a));
      if (c.ok) {
        text = mark(text, race.id, fisId); changed = true;
        log(`official: ${race.id} matches FIS race ${fisId} for all ${c.checked} finishers (${c.level.id}), marked official`);
      } else {
        log(`official: ${race.id} vs FIS race ${fisId}: ${c.problems.length} differences in ${c.checked} finishers, left unofficial for a person to check`);
        c.problems.slice(0, 15).forEach(p => log('  ' + p));
        if (!c.checked) log('  first rows as read: ' + JSON.stringify(rows.slice(0, 2).map(r => r.cells)));
      }
    } catch (e) { log(`official: ${race.id}: ${e.message}`); }
  }
  if (changed) writeFileSync(file, text);
  return changed;
}

// node relay/official.mjs           check the unofficial races, and mark the ones that match FIS official
// node relay/official.mjs 309795    compare one race with FIS and print what was found, changing nothing
import { pathToFileURL } from 'node:url';
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const log = (...a) => console.log(...a), only = process.argv[2];
  if (!only) { const changed = await checkOfficial(log); log(changed ? 'races.txt updated' : 'nothing changed'); }
  else {
    const race = RP.parseSeed(readFileSync('races.txt', 'utf8')).find(r => r.id === only);
    if (!race || !race.fis) { log(`race ${only} needs a fis= id in races.txt for a dry run`); process.exit(1); }
    const html = await fisPage(race.fis), rows = resultRows(html);
    log(`FIS race ${race.fis}: official=${isOfficial(html)} pointsValid=${pointsValid(html)} codex=${codexOf(html)} rows=${rows.length} finishers=${rows.filter(r => r.rank != null).length}`);
    log('event races:', JSON.stringify(eventRaces(html)));
    log('first rows:', JSON.stringify(rows.slice(0, 3).map(r => r.cells)));
    for (const level of RP.LEVELS) { const c = compare(race, rows, level); log(`${level.id}: ok=${c.ok} checked=${c.checked} problems=${c.problems.length}`, c.problems.slice(0, 3)); }
  }
}
