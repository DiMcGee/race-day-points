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
import { remember } from '../tests/expected.mjs';
import { roster, nameKey } from './clubs.mjs';
import { createRequire } from 'node:module';

const RP = createRequire(import.meta.url)('../calc.js');
const FIS = 'https://www.fis-ski.com/DB/general/results.html?sectorcode=AL&raceid=';
const HEAD = { 'user-agent': 'Mozilla/5.0 (compatible; RaceDayPoints/1.0; +https://racedaypoints.ca)', 'accept-language': 'en' };
const DAY = 86400000;
// The date in Alberta, for the confirmed= and fisdiff= lines the page's "Checked against FIS" card reads.
export const dayIn = (t = Date.now()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Edmonton' }).format(new Date(t));
// Midnight at the start of a race day in Alberta, at whatever UTC offset Alberta keeps that day (the time zone database
// knows it, so nothing here assumes -06:00 or -07:00).
const albertaOffsetAt = t => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Edmonton', hourCycle: 'h23', year: 'numeric', month: '2-digit',
    day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(t)).map(x => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(t / 1000) * 1000;
};
export const albertaMidnight = key => { const t = Date.parse(key + 'T00:00:00Z'); return t - albertaOffsetAt(t); };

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

// Compare FIS's finishers with ours. Returns { ok, checked, exact, problems[] }.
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
  const exact = fin.length - problems.length;   // FIS's finishers whose time and points are the same here (before any extras of ours)
  for (const o of ours.values()) problems.push(`bib ${o.bib} ${o.name}: we have a finish (${RP.fmtTime(o.tt)}), FIS doesn't`);
  return { ok: fin.length > 0 && !problems.length, checked: fin.length, exact, problems };
}

// ---- Races added straight from FIS's official results (any timing system: Vola, FIS live, no live timing at all).
// fis.txt lists FIS race ids or FIS results links. Once FIS's points for a race are valid, it is built from the
// results page: bib, name, nation, run times and status for everyone, with FIS's own penalty (the winner's points),
// since FIS doesn't publish list points, clubs or classes there. It's only added if every finisher's FIS points
// come out the same as FIS's.
const TIME = /^(\d+:)?\d{1,2}\.\d{2}$/;
const nameOf = s => { const m = /^([A-Z' -]*[A-Z])\s+(.+)$/.exec(s.trim()); return m && /[a-z]/.test(m[2]) ? m[1] + ', ' + m[2] : s.trim(); };
const MONTHS = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };

// Races built from FIS get each racer's club from live timing (relay/clubs.mjs) and their class from birth year.
const classOf = (born, raceDay) => {   // age on Dec 31 of the season's first year: U16 to 15, U18 16-17, U21 18-20, SR 21+ (matches live timing)
  const y = +raceDay.slice(0, 4) - (+raceDay.slice(5, 7) < 7 ? 1 : 0), age = y - +born;
  return !born ? '' : age <= 15 ? 'U16' : age <= 17 ? 'U18' : age <= 20 ? 'U21' : 'SR';
};

export function buildFromFis(html, fisId, clubs = new Map()) {
  const t = clean(html);
  const ev = /(Women's|Men's|Ladies')\s+(Giant Slalom|Slalom|Super[ -]G|Downhill|Alpine Combined)/i.exec(t);
  const day = /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* (\d{1,2}), (\d{4})\b/.exec(t);
  const place = clean((/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html) || [])[1] || '');
  if (!ev || !day || !place) throw new Error(`FIS race ${fisId}: couldn't read the event, date or place`);
  const event = ev[2].replace(/super[ -]g/i, 'Super G'), gender = /^men/i.test(ev[1]) ? 'Men' : 'Women';
  const first = (/1st Run:\s*(\d{1,2}):(\d{2})/i.exec(t) || []);
  const clock = first[1] ? `${(+first[1] % 12) || 12}:${first[2]} ${+first[1] >= 12 ? 'PM' : 'AM'}` : '';
  const start = `${String(MONTHS[day[1]]).padStart(2, '0')}/${day[2].padStart(2, '0')}/${day[3]}${clock ? ' ' + clock : ''}`;
  const twoRuns = !/super|downhill/i.test(event);
  // Which section each athlete link sits in: finishers first, then "Did not finish 2nd run" and so on.
  const heads = [...html.matchAll(/(Did not finish|Disqualified|Did not start|Not permitted to start|Did not qualify)\s+(1st|2nd)\s+run/gi)]
    .map(m => ({ at: m.index, code: /finish/i.test(m[1]) ? 'DNF' : /disq/i.test(m[1]) ? 'DSQ' : /qualify/i.test(m[1]) ? 'DNQ' : 'DNS', run: m[2] === '1st' ? 1 : 2 }));
  const links = [...html.matchAll(/<a\b[^>]*athlete-biography\.html[^>]*>/gi)].map(m => m.index);
  const rows = resultRows(html).map((r, i) => ({ ...r, head: heads.filter(h => h.at < links[i]).pop() || null }));
  const lines = [], seen = new Set();
  let penalty = null;
  for (const r of rows) {
    const c = r.cells, yi = c.findIndex((x, k) => k >= 3 && /^(19|20)\d\d$/.test(x));
    if (yi < 0) continue;
    const fin = r.rank != null && /^\d+\.\d{2}$/.test(c[c.length - 1] || '');   // a rank and FIS points: a finisher
    if (!fin && !r.head) continue;
    const bib = fin ? r.bib : (c.find(x => /^\d{1,3}$/.test(x)) || '');
    if (!bib || seen.has(bib)) continue;   // the podium cards at the top repeat the first three
    const nameAt = fin ? 3 : c.findIndex(x => /[A-Za-z]{2}/.test(x));
    const nat = c[yi + 1] || '', rest = c.slice(yi + 2), times = rest.filter(x => TIME.test(x));
    let r1 = '', r2 = '', tt = '';
    if (fin) {
      if (!/^\d+\.\d{2}$/.test(rest[rest.length - 1] || '')) continue;
      if (r.rank === 1 && penalty == null) penalty = rest[rest.length - 1];
      r1 = times[0] || ''; r2 = twoRuns ? times[1] || '' : ''; tt = twoRuns ? times[2] || '' : times[0] || '';
      if (!tt) continue;
    } else if (r.head.run === 1) { r1 = r.head.code; r2 = twoRuns ? 'DNS' : ''; }
    else { r1 = times[0] || ''; r2 = r.head.code; }
    seen.add(bib);
    const name = nameOf(c[nameAt]), key = `${day[3]}-${String(MONTHS[day[1]]).padStart(2, '0')}-${day[2].padStart(2, '0')}`;
    lines.push([bib, name, nat, clubs.get(nameKey(name, nat)) || '', classOf(c[yi], key), 99999, r1, r2].concat(tt ? [tt] : []).join('|'));
  }
  if (penalty == null || !lines.length) throw new Error(`FIS race ${fisId}: no finishers read`);
  const nation = (/\(([A-Z]{3})\)/.exec(place) || [])[1] || '';
  return [`@race fis-${fisId}`, `name=${place.toUpperCase()}`, `event=${event}`, `gender=${gender}`, `resort=${place.toUpperCase()}`,
    `region=${nation}`, `start=${start}`, 'status=official', `confirmed=${dayIn()}`, `fis=${fisId}`, `codex=${codexOf(html)}`, `penalty=${penalty}`, 'source=fis', ...lines].join('\n') + '\n';
}

export async function importListed(log, file = 'races.txt', list = 'fis.txt') {
  let ids;
  try { ids = readFileSync(list, 'utf8').split(/\r?\n/).map(l => l.replace(/#.*/, '').trim()).map(l => (/raceid=(\d+)/i.exec(l) || /^(\d{5,7})$/.exec(l) || [])[1]).filter(Boolean); }
  catch (e) { return false; }
  let text = readFileSync(file, 'utf8'), changed = false;
  const built = [];
  const now = Date.now(), dayStart = r => albertaMidnight(RP.raceDate(r).key);
  // Expected races from the FIS calendar that never showed up on live timing (Vola, FIS live...): their turn too.
  const unfound = RP.parseSeed(text).filter(r => r.placeholder && r.fis && now - dayStart(r) > 18 * 3600000 && now - dayStart(r) < 45 * DAY);
  for (const p of unfound) {
    try {
      const html = await fisPage(p.fis);
      if (!isOfficial(html) || !pointsValid(html)) continue;
      const block = buildFromFis(html, p.fis, roster(text)), race = RP.parseSeed(block)[0], c = compare(race, resultRows(html));
      if (!c.ok) { log(`fis import: FIS race ${p.fis}: ${c.problems.length} scores don't come out the same as FIS's, left as is`); continue; }
      const start = text.indexOf(`@race ${p.id}\n`), next = text.indexOf('\n@race ', start + 1), end = next < 0 ? text.length : next + 1;
      text = text.slice(0, start) + block + text.slice(end); changed = true; built.push({ id: race.id });
      log(`fis import: ${p.id} wasn't on live timing; built from FIS's official results (${race.racers.length} racers)`);
    } catch (e) { log(`fis import: FIS race ${p.fis}: ${e.message}`); }
  }
  const have = new Set(RP.parseSeed(text).map(r => r.fis).filter(Boolean));
  for (const id of [...new Set(ids)].filter(id => !have.has(id))) {
    try {
      const html = await fisPage(id);
      if (!isOfficial(html) || !pointsValid(html)) { log(`fis import: FIS race ${id} isn't official with valid points yet`); continue; }
      const block = buildFromFis(html, id, roster(text)), race = RP.parseSeed(block)[0];
      const c = compare(race, resultRows(html));
      if (!c.ok) { log(`fis import: FIS race ${id}: ${c.problems.length} scores don't come out the same as FIS's, not added`); c.problems.slice(0, 8).forEach(p => log('  ' + p)); continue; }
      text = text.replace(/\s*$/, '\n\n') + block; changed = true; built.push({ id: race.id });
      log(`fis import: added FIS race ${id} (${race.gender} ${race.event}, ${race.resort}, ${race.racers.length} racers), all ${c.checked} finishers match FIS`);
    } catch (e) { log(`fis import: FIS race ${id}: ${e.message}`); }
  }
  if (changed) { writeFileSync(file, text); remember(text, built); }
  return changed;
}

export function mark(text, id, fisId, codex, day = dayIn()) {
  const start = text.indexOf(`@race ${id}\n`);
  if (start < 0) return text;
  const next = text.indexOf('\n@race ', start + 1), end = next < 0 ? text.length : next + 1;
  let block = text.slice(start, end).replace(/^status=unofficial$/m, 'status=official').replace(/^(fis|codex|confirmed|fisdiff)=.*\n/gm, '');
  block = block.replace(/^status=official$/m, `status=official\nconfirmed=${day}\nfis=${fisId}` + (codex ? `\ncodex=${codex}` : ''));
  return text.slice(0, start) + block + text.slice(end);
}

// FIS posted official results that don't all match: the race stays unofficial, and fisdiff= says since when and
// how many of FIS's finishers do match ("2026-12-23 58/59"), so the page can show it. Unchanged counts keep the old line.
export function noteDiff(text, id, day, exact, of) {
  const start = text.indexOf(`@race ${id}\n`);
  if (start < 0) return text;
  const next = text.indexOf('\n@race ', start + 1), end = next < 0 ? text.length : next + 1;
  let block = text.slice(start, end);
  const had = (/^fisdiff=\S+ (\d+\/\d+)$/m.exec(block) || [])[1];
  if (had === `${exact}/${of}`) return text;
  block = block.replace(/^fisdiff=.*\n/m, '').replace(/^(status=.*)$/m, `$1\nfisdiff=${day} ${exact}/${of}`);
  return text.slice(0, start) + block + text.slice(end);
}

// Races that finished at least a few hours ago, are still unofficial, and carry a codex.
export async function checkOfficial(log, file = 'races.txt', now = Date.now()) {
  let text = readFileSync(file, 'utf8');
  const races = RP.parseSeed(text);
  const dayStart = r => albertaMidnight(RP.raceDate(r).key);   // race day starts at midnight in Alberta
  const todo = races.filter(r => r.status !== 'official' && !r.placeholder && (r.codex || r.fis || r.fisevent) && /^\d+$/.test(r.id)
    && now - dayStart(r) > 18 * 3600000 && now - dayStart(r) < 45 * DAY);   // from 6 PM on race day, for 45 days
  if (!todo.length) return false;
  let changed = false;
  const confirmed = [];   // into the maths check's answer key
  const pages = new Map();
  const get = async id => { if (!pages.has(id)) pages.set(id, await fisPage(id)); return pages.get(id); };
  for (const race of todo) {
    try {
      const known = race.fis || (races.find(r => r.fis && ((race.fisevent && r.fisevent === race.fisevent) || (r.name === race.name && r.resort === race.resort))) || {}).fis;
      if (!known) { log(`official: ${race.id} has no FIS race id yet, and no other race of its event has one`); continue; }
      const d = RP.raceDate(race), dd = d.key.slice(8, 10) + '.' + d.key.slice(5, 7) + '.' + d.key.slice(0, 4);
      const g = norm(race.gender) + 's', ev = norm(race.event);
      const slotMates = eventRaces(await get(known)).filter(o => o.label.startsWith(dd) && norm(o.label).includes(g)
        && norm(o.label).includes(ev) && (ev.includes('giant') || !norm(o.label).includes('giant'))).map(o => o.id);
      const cands = [...new Set([race.fis, ...slotMates].filter(Boolean))];
      let done = false, why = 'no FIS race on that day matches';
      for (const id of cands) {
        const html = await get(id);
        if (race.codex && !race.fis && codexOf(html) !== race.codex) continue;
        if (!isOfficial(html)) { why = `FIS race ${id} isn't posted as official yet`; continue; }
        if (!pointsValid(html)) { why = `FIS race ${id} has official times, but its FIS points aren't valid yet (waiting for reports)`; continue; }
        const rows = resultRows(html);
        if (!rows.length) { why = `FIS race ${id} has no result rows yet`; continue; }
        // FIS points depend on the race's level (minimum penalty, category adder): accept the level that matches.
        const tries = RP.LEVELS.map(level => ({ level, ...compare(race, rows, level) }));
        const c = tries.find(t => t.ok) || tries.reduce((a, b) => (b.problems.length < a.problems.length ? b : a));
        if (c.ok) {
          text = mark(text, race.id, id, codexOf(html), dayIn(now)); changed = true; done = true; confirmed.push({ id: race.id, level: c.level.id });
          log(`official: ${race.id} matches FIS race ${id} for all ${c.checked} finishers (${c.level.id}), marked official`);
          break;
        }
        why = `${race.id} vs FIS race ${id}: ${c.problems.length} differences in ${c.checked} finishers, left unofficial for a person to check`;
        c.problems.slice(0, 15).forEach(p => log('  ' + p));
        const t1 = noteDiff(text, race.id, dayIn(now), c.exact, c.checked);
        if (t1 !== text) { text = t1; changed = true; }
      }
      if (!done) log('official: ' + why);
    } catch (e) { log(`official: ${race.id}: ${e.message}`); }
  }
  if (changed) { writeFileSync(file, text); if (confirmed.length) remember(text, confirmed); }
  return changed;
}

// node relay/official.mjs           check the unofficial races, and mark the ones that match FIS official
// node relay/official.mjs 309795    compare one race with FIS and print what was found, changing nothing
import { pathToFileURL } from 'node:url';
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const log = (...a) => console.log(...a), only = process.argv[2];
  if (!only) { const a = await checkOfficial(log), b = await importListed(log); log(a || b ? 'races.txt updated' : 'nothing changed'); }
  else if (/^calendar/.test(only)) { const { syncCalendar } = await import('./calendar.mjs'); await syncCalendar(log, { write: false, now: only.includes(':') ? new Date(only.split(':')[1] + 'T15:00:00Z') : new Date() }); }
  else if (/^fis:/.test(only)) {
    const id = only.slice(4), html = await fisPage(id), block = buildFromFis(html, id, roster(readFileSync('races.txt', 'utf8'))), race = RP.parseSeed(block)[0], c = compare(race, resultRows(html));
    log(block.split('\n').slice(0, 16).join('\n')); log(`... ${race.racers.length} racers; finishers match FIS: ${c.ok} (${c.checked} checked)`, c.problems.slice(0, 5));
  }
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
