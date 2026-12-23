// Racers' FIS profiles, so the site can estimate every racer's next FIS list: each racer's season results
// and base list points, read from their FIS pages. The Live timing bot starts this once racing is done.
//   node relay/athletes.mjs                   update athletes.json (each racer at most once a day)
//   node relay/athletes.mjs preview [n]       everything but writing, reading at most n profiles
//   node relay/athletes.mjs check             compare FIS with the hand-checked racers (tests/athletes-key.json)
//   node relay/athletes.mjs probe <ids|urls>  save FIS pages whole into probe/
// Every update checks the answer key first: if FIS no longer gives exactly the hand-checked numbers (its page
// layout changed, say), nothing is written.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { nameKey } from './clubs.mjs';

const RP = createRequire(import.meta.url)('../calc.js');
const HEAD = { 'user-agent': 'Mozilla/5.0 (compatible; RaceDayPoints/1.0; +https://racedaypoints.ca)', 'accept-language': 'en' };
const BIO = 'https://www.fis-ski.com/DB/general/athlete-biography.html?sectorcode=AL&competitorid=';
const RACE = 'https://www.fis-ski.com/DB/general/results.html?sectorcode=AL&raceid=';
const SEARCH = 'https://www.fis-ski.com/DB/alpine-skiing/biographies.html?sectorcode=AL&gendercode=&birthyear=&skiclub=&skis=&fiscode=&status=&search=true';
const EVENTS = ['DH', 'SL', 'GS', 'SG', 'AC'];
const DISC = { 'downhill': 'DH', 'slalom': 'SL', 'giant slalom': 'GS', 'super g': 'SG', 'super-g': 'SG', 'alpine combined': 'AC' };
const PAUSE = +process.env.FIS_PAUSE_MS || 1000;   // between FIS pages, to go easy on their site
const RECENT = 10;           // racers in the site's races within this many days get read every day...
const STALE = 6;             // ...everyone else once this many days have passed
const MAX_SEARCH = 60;       // FIS name searches per run, for racers not yet in any FIS results
const NOTE = 'Season results and base list points from each racer\'s FIS profile, read by relay/athletes.mjs. '
  + 'Points in hundredths. bl: base list points by event, null = none (usually a first FIS season). '
  + 'results: finishes with FIS points, leaving out races this site scores itself.';

export const todayKey = () => process.env.TODAY || new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Edmonton', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
export const seasonOf = key => +key.slice(5, 7) >= 7 ? +key.slice(0, 4) + 1 : +key.slice(0, 4);
const addDays = (key, n) => new Date(Date.parse(key + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const rkey = r => String(r.name || '').toUpperCase().replace(/\s+/g, ' ').trim() + '|' + (r.nat || '');   // the page's own key
const read = f => existsSync(f) ? readFileSync(f, 'utf8') : '';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clean = s => s.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#0?39;|&rsquo;|&apos;/g, "'").replace(/\s+/g, ' ').trim();
const cells = h => [...h.replace(/<!--[\s\S]*?-->/g, '').matchAll(/>([^<>]+)</g)].map(m => clean(m[1])).filter(Boolean);
const anchors = html => [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)].map(m => ({ attrs: m[1], body: m[2] }));

let last = 0;
export async function page(url) {
  for (let i = 0; ; i++) {
    const wait = last + PAUSE - Date.now(); if (wait > 0) await sleep(wait);
    last = Date.now();
    try {
      const r = await fetch(url, { headers: HEAD, signal: AbortSignal.timeout(20000) });
      if (r.ok) return await r.text();
      if (r.status < 500 || i) throw new Error(`FIS answered ${r.status}`);
    } catch (e) { if (i) throw e; }
    await sleep(5000);
  }
}

// ---- reading FIS pages ---------------------------------------------------------------------------

// A racer's season results: [date, event, points x100, place, category] for finishes with FIS points.
// rows counts every row, DNFs included, so a page that lost its table can be told from a racer with none.
export function seasonResults(html) {
  const results = []; let rows = 0;
  for (const a of anchors(html)) {
    if (!/table-row/.test(a.attrs) || !/results\.html\?[^"]*raceid=\d+/i.test(a.attrs)) continue;
    const c = cells(a.body), d = /^(\d{2})-(\d{2})-(\d{4})$/.exec(c[0] || '');
    if (!d) continue;
    rows++;
    let di = -1, first = -1;
    c.forEach((x, i) => { if (DISC[x.toLowerCase()]) { di = i; if (first < 0) first = i; } });
    if (di < 0) continue;                                         // team and parallel events: not on the lists
    const pts = /^\d{1,4}\.\d{2}$/.test(c[di + 2] || '') ? RP.parsePts(c[di + 2]) : null;
    if (pts == null) continue;                                    // DNF, DSQ, DNS, or no FIS points
    const nat = c.findIndex((x, i) => i > first && /^[A-Z]{3}$/.test(x));
    results.push([`${d[3]}-${d[2]}-${d[1]}`, DISC[c[di].toLowerCase()], pts, c[1] || '', nat > 0 ? c[nat + 1] || '' : '']);
  }
  results.sort((a, b) => a[0].localeCompare(b[0]));
  return { results, rows };
}

// The "Base List 2027" row of a racer's list history, as { DH, SL, GS, SG, AC } in hundredths, null = no points.
// A racer with no such row had no FIS licence when it was made: no base list points at all. undefined means
// this wasn't the racer's list page, so nothing is known.
export function baseList(html, season, fis) {
  const lists = anchors(html).filter(a => /table-row/.test(a.attrs)).map(a => cells(a.body)).filter(c => /points list|base list/i.test(c[0] || ''));
  if (!lists.length && !(fis && html.includes('competitorid=' + fis))) return undefined;
  const bl = Object.fromEntries(EVENTS.map(e => [e, null]));
  const row = lists.find(c => c[0].toLowerCase() === `base list ${season}`);
  if (row) for (let i = 1; i < row.length - 1; i++) if (EVENTS.includes(row[i])) bl[row[i]] = RP.parsePts(row[i + 1]);   // '---' reads as null
  return bl;
}

// Racers listed on a FIS race results page or athlete search: { fis, fiscode, name, nat, bib }.
export function athletesOn(html) {
  const out = new Map();
  for (const a of anchors(html)) {
    const id = (/athlete-biography\.html\?[^"]*competitorid=(\d+)/i.exec(a.attrs) || [])[1];
    if (!id || out.has(id)) continue;
    const c = cells(a.body), i = c.findIndex(x => /^\d{5,8}$/.test(x));
    if (i < 0 || !c[i + 1]) continue;                             // the winners' cards repeat the table's rows
    out.set(id, { fis: +id, fiscode: c[i], name: c[i + 1], nat: c.slice(i + 2).find(x => /^[A-Z]{3}$/.test(x)) || '',
      bib: /^\d{1,3}$/.test(c[i - 1] || '') ? c[i - 1] : null });
  }
  return [...out.values()];
}

// Same person? Live timing writes "SURNAME, Given", FIS "SURNAME Given", sometimes with a middle name more or less.
const words = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z]+/g, ' ').trim().split(' ').filter(Boolean);
export function sameName(a, b) {
  if (nameKey(a) === nameKey(b)) return true;
  const A = words(a), B = words(b); if (A.length < 2 || B.length < 2) return false;
  const [s, l] = A.length <= B.length ? [A, B] : [B, A];
  return s.every(w => l.includes(w));
}

// ---- the site's racers ---------------------------------------------------------------------------

// Every racer in races.txt: name and club as the site shows them, their latest race day, the FIS race pages
// they're on (with bib), and how many finishes the site scores itself on each day and event.
export function siteRacers(text) {
  const racers = new Map();
  for (const r of RP.parseSeed(text)) {
    const date = RP.raceDate(r).key, D = RP.disc(r.event).code;
    for (const x of r.racers) {
      const k = rkey(x); let s = racers.get(k);
      if (!s) racers.set(k, s = { key: k, name: x.name, nat: x.nat, club: x.club, last: '', races: [], fin: {} });
      if (date >= s.last) { s.last = date; s.name = x.name; if (x.club) s.club = x.club; }
      if (r.fis) s.races.push({ fis: r.fis, bib: String(x.bib) });
      if (x.tt != null || (x.r1 && x.r1.t != null && (r.runs == 1 || (x.r2 && x.r2.t != null)))) s.fin[date + '|' + D] = (s.fin[date + '|' + D] || 0) + 1;
    }
  }
  return racers;
}

// Leave out results the site already has from its own races (the page adds those itself, and its own number
// can differ from FIS's for a while), one per finish it scored that day in that event.
export function withoutSiteRaces(results, fin) {
  const used = {};
  return results.filter(x => { const k = x[0] + '|' + x[1]; if ((used[k] || 0) < (fin[k] || 0)) { used[k] = (used[k] || 0) + 1; return false; } return true; });
}

// ---- Alpine Canada's entry files ---------------------------------------------------------------------
// alpinepoints.ca lists the month's events (api.alpinepoints.ca/events/), and each FIS event has an entry file:
// every Canadian racer's FIS code, club and provincial association (PTSO). New racers go into ptso.txt, which
// the page uses for the province after a racer's club.
const AP_EVENTS = 'https://api.alpinepoints.ca/events/';
const AP_ENTRY = id => `https://alpinepoints.ca/raceRegistration/files/entry/${encodeURIComponent(id)}/?viewOnline=yes`;

// The entry file's table (id="racerList"): [{ fis, ptso, club, nat, team }], columns found by their headings.
export function entryRows(html) {
  const table = (/<table[^>]*id="racerList"[\s\S]*?<\/table>/i.exec(String(html)) || [])[0] || '';
  const cells = tr => [...tr.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(m => m[1].replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&#0?39;/g, "'").trim());
  const rows = [...table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map(m => cells(m[1]));
  const head = (rows.shift() || []).map(h => h.toLowerCase()), at = n => head.indexOf(n.toLowerCase());
  const iF = at('FISCard'), iP = at('PTSO'), iC = at('Club'), iN = at('Nation'), iT = at('Entry Team/Club');
  if (iF < 0 || iP < 0) return [];
  return rows.filter(r => /^\d+$/.test(r[iF] || '')).map(r => ({ fis: r[iF], ptso: String(r[iP] || '').toUpperCase(), club: r[iC] || '', nat: r[iN] || '', team: r[iT] || '' }));
}

// Add or update racers in ptso.txt's text (FIS code|PTSO|club). Returns { text, changed, added }.
export function mergePtso(text, rows, note) {
  const lines = String(text || '').replace(/\n+$/, '').split('\n'), at = new Map();
  lines.forEach((l, i) => { const m = /^(\d+)\|/.exec(l); if (m) at.set(m[1], i); });
  let changed = false, added = 0;
  for (const r of rows) {
    if (!r.ptso || !/^\d+$/.test(r.fis)) continue;
    const line = `${r.fis}|${r.ptso}|${r.club}`;
    if (at.has(r.fis)) { if (lines[at.get(r.fis)] !== line) { lines[at.get(r.fis)] = line; changed = true; } }
    else { if (!added && note) lines.push(`# ${note}`); lines.push(line); at.set(r.fis, lines.length - 1); changed = true; added++; }
  }
  return { text: lines.join('\n') + '\n', changed, added };
}

// This month's and next month's FIS events on alpinepoints.ca: read each entry file into ptso.txt.
export async function readEntries(log = console.log, today = todayKey()) {
  const evs = new Map(), d = new Date(today + 'T12:00:00Z'), n = new Date(d); n.setUTCMonth(n.getUTCMonth() + 1, 1);
  for (const u of [AP_EVENTS, `${AP_EVENTS}?M=${n.getUTCMonth() + 1}&Y=${n.getUTCFullYear()}`]) {
    try { for (const e of Object.values(JSON.parse(await page(u)))) if (e && e.EvID) evs.set(e.EvID, e); }
    catch (e) { log(`entry files: couldn't read Alpine Canada's events (${e.message})`); }
  }
  const want = [...evs.values()].filter(e => /\bFIS\b|nor ?am/i.test(`${e.Title} ${e.eventTypes}`));
  let text = read('ptso.txt') || '', changed = false, entries = 0;
  for (const e of want) {
    try {
      const rows = entryRows(await page(AP_ENTRY(e.EvID)));
      entries += rows.length;
      const m = mergePtso(text, rows, `${String(e.Title).trim()}, ${e.StDT} (alpinepoints.ca entry file ${e.EvID})`);
      if (m.changed) { text = m.text; changed = true; log(`entry files: ${String(e.Title).trim()} (${e.StDT}): ${rows.length} racers, ${m.added} new`); }
    } catch (err) { log(`entry files: ${e.EvID} ${e.Title}: ${err.message}`); }
  }
  if (changed) writeFileSync('ptso.txt', text);
  log(`entry files: ${want.length} FIS events on alpinepoints.ca this month and next, ${entries} entries read${changed ? ', ptso.txt updated' : ', nothing new'}`);
  return changed;
}

// ---- the list check ------------------------------------------------------------------------------

// Each racer's own scores at the site's races, as the site works them out ([date, event, points], finished runs only).
export function siteScoresOf(races) {
  const m = new Map();
  for (const r of races) {
    const D = RP.disc(r.event).code, day = RP.raceDate(r).key, level = RP.LEVELS.find(l => l.id === r.level) || RP.LEVELS[0];
    let R; try { R = RP.compute(r, level); } catch (e) { continue; }
    for (const row of R.rows) if (row.result != null && !row.projected) { const k = rkey(row); if (!m.has(k)) m.set(k, []); m.get(k).push([day, D, row.result]); }
  }
  return m;
}

// For every racer at every race on the site: do their FIS results up to the list in use that day (recOf gives
// { raw, bl }) give exactly the list points they raced on? Returns { same, off[], racers, races }.
export function listCheckOf(races, recOf) {
  const out = { same: 0, off: [], racers: new Set(), races: new Set() };
  const P = v => v == null ? 'none' : (v / 100).toFixed(2);
  for (const r of races) {
    const D = RP.disc(r.event).code, day = RP.raceDate(r).key, cur = RP.listValidOn(day);
    if (!cur) continue;
    for (const x of r.racers) {
      const k = rkey(x), rec = recOf(k); if (!rec) continue;
      const p = RP.project(D, (rec.bl || {})[D], rec.raw.filter(y => y[1] === D && y[0] <= cur.until).map(y => ({ pts: y[2] })));
      if (p.pts === x.fp) out.same++;
      else out.off.push(`${x.name} ${D} ${day}: raced on ${P(x.fp)}, FIS record gives ${P(p.pts)} (${p.how})`);
      out.racers.add(k); out.races.add(r.id);
    }
  }
  return out;
}

// ---- the answer key ------------------------------------------------------------------------------

// Hand-checked racers: FIS must still give every result and base list number they hold. Newer results (from the
// day they were checked on) and base list events they didn't record are fine: those are new facts.
export function checkKey(key, fresh) {
  const problems = [], news = [];
  const same = (x, r) => x.length === r.length && x.every((v, i) => v === r[i]);
  for (const k of key.athletes) {
    const f = fresh.get(rkey(k)), who = k.name;
    if (!f) { problems.push(`${who}: couldn't read their FIS pages`); continue; }
    if (String(f.fis) !== String(k.fis) || String(f.fiscode) !== String(k.fiscode)) problems.push(`${who}: FIS numbers ${f.fiscode}/${f.fis}, expected ${k.fiscode}/${k.fis}`);
    for (const r of k.results) if (!f.raw.some(x => same(x, r))) problems.push(`${who}: FIS no longer shows ${r.join(' ')}`);
    for (const x of f.raw) if (!k.results.some(r => same(x, r))) (x[0] >= key.checked ? news : problems).push(`${who}: ${x[0] >= key.checked ? 'new result' : 'unexpected result'} ${x.join(' ')}`);
    for (const e of Object.keys(k.bl || {})) if (!f.bl || f.bl[e] !== k.bl[e]) problems.push(`${who}: base list ${e} ${f.bl ? f.bl[e] : 'unknown'}, expected ${k.bl[e]}`);
    for (const e of EVENTS) if (f.bl && !(e in (k.bl || {}))) news.push(`${who}: base list ${e} ${f.bl[e] == null ? 'none' : (f.bl[e] / 100).toFixed(2)}`);
  }
  return { problems, news };
}

// ---- reading one racer ---------------------------------------------------------------------------

async function readRacer(fis, oldBl, season) {
  const html = await page(`${BIO}${fis}&type=result&seasoncode=${season}`);
  if (!html.includes('competitorid=' + fis)) throw new Error('not their FIS page');
  const { results, rows } = seasonResults(html);
  let bl = oldBl && EVENTS.every(e => e in oldBl) ? oldBl : undefined;
  if (!bl) {
    const got = baseList(await page(`${BIO}${fis}&type=fispoints`), season, fis);
    bl = got ? { ...(oldBl || {}), ...got } : oldBl;              // the base list doesn't change all season
  }
  return { raw: results, rows, bl };
}

// ---- the update ----------------------------------------------------------------------------------

export async function update({ write = true, limit = Infinity, keyOnly = false, log = console.log } = {}) {
  const today = todayKey(), season = seasonOf(today);
  const site = siteRacers(read('races.txt'));
  const key = JSON.parse(read('tests/athletes-key.json') || '{"athletes":[]}');
  const old = JSON.parse(read('athletes.json') || '{"athletes":[]}');
  const oldSeason = old.season || (old.checked ? seasonOf(old.checked) : season);
  const known = new Map();
  if (oldSeason === season) for (const a of old.athletes || []) known.set(rkey(a), { ...a, checked: a.checked || old.checked || '' });

  // FIS numbers: from what's known, then the FIS results of the site's races (matched by bib and name), then search.
  const ids = new Map();
  for (const [k, a] of known) if (a.fis) ids.set(k, { fis: a.fis, fiscode: a.fiscode });
  for (const a of key.athletes) if (!ids.has(rkey(a))) ids.set(rkey(a), { fis: a.fis, fiscode: a.fiscode });
  const want = [...site.values()].filter(s => !ids.has(s.key));
  if (want.length && !keyOnly) {
    const pages = new Map();
    for (const fisRace of new Set(want.flatMap(s => s.races.map(r => r.fis)))) {
      try { pages.set(fisRace, athletesOn(await page(RACE + fisRace))); } catch (e) { log(`FIS race ${fisRace}: ${e.message}`); }
    }
    let searches = 0;
    for (const s of want) {
      let hit = null;
      for (const r of s.races) {
        const on = (pages.get(r.fis) || []).filter(a => !a.nat || a.nat === s.nat);
        hit = on.find(a => a.bib === r.bib && sameName(a.name, s.name)) || (on.filter(a => nameKey(a.name) === nameKey(s.name)).length === 1 ? on.find(a => nameKey(a.name) === nameKey(s.name)) : null);
        if (hit) break;
      }
      if (!hit && searches < MAX_SEARCH) {
        searches++;
        const surname = String(s.name).split(',')[0].trim();
        try {
          const found = athletesOn(await page(`${SEARCH}&lastname=${encodeURIComponent(surname)}&firstname=&nationcode=${encodeURIComponent(s.nat || '')}`)).filter(a => sameName(a.name, s.name));
          if (found.length === 1) hit = found[0];
        } catch (e) { log(`FIS search for ${s.name}: ${e.message}`); }
      }
      if (hit) ids.set(s.key, { fis: hit.fis, fiscode: String(hit.fiscode) });
    }
  }
  const unmatched = [...site.values()].filter(s => !ids.has(s.key));

  // Who to read: the hand-checked racers first (the answer key), then racers due, latest racing first.
  const recentFrom = addDays(today, -RECENT), staleBefore = addDays(today, -STALE);
  const due = s => { const a = known.get(s.key); return !a || !a.checked || (a.checked < today && (s.last >= recentFrom || a.checked < staleBefore)); };
  const keyKeys = new Set(key.athletes.map(rkey));
  // Everyone already read today (a second run the same day): nothing to read, so leave FIS alone.
  if (!keyOnly && ![...site.values()].some(s => ids.has(s.key) && due(s))) {
    log(`all ${site.size} racers were already read from FIS today: nothing to do`);
    return { ok: true, changed: false };
  }
  const order = [...key.athletes.map(a => site.get(rkey(a)) || { key: rkey(a), name: a.name, nat: a.nat, club: a.club, last: '', races: [], fin: {} }),
    ...[...site.values()].filter(s => ids.has(s.key) && !keyKeys.has(s.key) && due(s)).sort((a, b) => b.last.localeCompare(a.last) || a.name.localeCompare(b.name))];
  const todo = keyOnly ? order.slice(0, key.athletes.length) : order.slice(0, Math.max(key.athletes.length, Math.min(order.length, limit)));

  const fresh = new Map(); let failed = 0, tried = 0;
  for (const s of todo) {
    const id = ids.get(s.key); if (!id) continue;
    tried++;
    try {
      const a = known.get(s.key), r = await readRacer(id.fis, a && a.bl, season);
      if (a && a.checked && (a.results || []).length && !r.rows) throw new Error('their season results are gone from FIS');
      fresh.set(s.key, { ...r, fis: id.fis, fiscode: id.fiscode });
    } catch (e) { failed++; log(`${s.name}: ${e.message}`); }
    if (fresh.size === key.athletes.length && tried === key.athletes.length && key.athletes.length) {
      const { problems, news } = checkKey(key, fresh);
      news.forEach(n => log('  ' + n));
      if (problems.length) { problems.forEach(p => log('KEY MISMATCH ' + p)); return { ok: false, problems }; }
      log(`answer key: all ${key.athletes.length} hand-checked racers match FIS`);
      if (keyOnly) return { ok: true };
    }
  }
  if (tried && failed / tried > 0.2) { log(`${failed} of ${tried} racers couldn't be read: changing nothing`); return { ok: false }; }

  // The check every scorecard shows: a racer's FIS results up to the list in use on race day must give the list
  // points they raced on. A few can differ (live timing had the wrong points, an injury exemption); many means
  // the reading is off, so nothing is written. Every racer with a record is checked, read today or not.
  const seedRaces = RP.parseSeed(read('races.txt')), siteScores = siteScoresOf(seedRaces);
  const listCheck = listCheckOf(seedRaces, k => {
    const f = fresh.get(k); if (f) return { raw: f.raw, bl: f.bl };
    const a = known.get(k); if (!a || !a.fis) return null;
    return { raw: withoutSiteRaces(a.results || [], (site.get(k) || {}).fin || {}).concat(siteScores.get(k) || []), bl: a.bl };
  });
  const checkedN = listCheck.same + listCheck.off.length;
  if (checkedN) {
    log(`list check: ${listCheck.same} of ${checkedN} racer-races give exactly the list points raced on`);
    listCheck.off.slice(0, 15).forEach(o => log('  differs: ' + o));
    if (listCheck.off.length > 15) log(`  …and ${listCheck.off.length - 15} more`);
    if (listCheck.off.length / checkedN > 0.1) { log('too many differ: changing nothing'); return { ok: false, listCheck }; }
  }

  // Each Canadian racer's provincial association, from Alpine Canada's entry files (ptso.txt), by FIS code.
  if (write && !keyOnly) { try { await readEntries(log, today); } catch (e) { log('entry files: ' + e.message); } }
  const ptso = new Map(String(read('ptso.txt') || '').split(/\r?\n/).filter(l => /^\d+\|/.test(l)).map(l => l.split('|')).map(c => [c[0], c[1].trim()]));
  const withPtso = a => { const p = ptso.get(String(a.fiscode || '')); return p ? { ...a, ptso: p } : a; };
  // Build the file: fresh reads, and earlier records kept for everyone not read today.
  const out = new Map(known);
  for (const [k, f] of fresh) {
    const s = site.get(k) || known.get(k) || {}, a = known.get(k) || {};
    out.set(k, { name: s.name || a.name, nat: s.nat || a.nat, club: s.club || a.club || '', fiscode: String(f.fiscode), fis: +f.fis,
      bl: f.bl || a.bl || {}, results: withoutSiteRaces(f.raw, (site.get(k) || {}).fin || {}), checked: today });
  }
  for (const [k, a] of out) if (!fresh.has(k) && site.has(k)) out.set(k, { ...a, results: withoutSiteRaces(a.results || [], site.get(k).fin) });   // a race added since
  const list = [...out.values()].map(withPtso).sort((a, b) => a.name.localeCompare(b.name) || a.nat.localeCompare(b.nat));
  const lc = { date: today, checked: checkedN, same: listCheck.same, racers: listCheck.racers.size, races: listCheck.races.size };   // for the page's "Checked against FIS" card
  const body = `{"checked":${JSON.stringify(today)},"season":${season},"listCheck":${JSON.stringify(lc)},"note":${JSON.stringify(NOTE)},"athletes":[\n${list.map(a => JSON.stringify(a)).join(',\n')}\n]}\n`;

  // The page must be able to use every record.
  const bad = [];
  for (const a of JSON.parse(body).athletes) {
    const okBl = Object.values(a.bl || {}).every(v => v === null || Number.isInteger(v));
    const okRes = Array.isArray(a.results) && a.results.every(x => Array.isArray(x) && /^\d{4}-\d{2}-\d{2}$/.test(x[0]) && EVENTS.includes(x[1]) && Number.isInteger(x[2]));
    if (!a.name || !okBl || !okRes) { bad.push(a.name); continue; }
    try { for (const D of EVENTS) RP.project(D, (a.bl || {})[D], a.results.filter(x => x[1] === D).map(x => ({ pts: x[2] }))); } catch (e) { bad.push(a.name); }
  }
  if (bad.length) { log('records the page couldn\'t use: ' + bad.join(', ') + ': changing nothing'); return { ok: false }; }

  log(`${site.size} racers on the site · ${ids.size} with FIS numbers · ${unmatched.length} not found on FIS${unmatched.length ? ': ' + unmatched.slice(0, 12).map(s => s.name).join('; ') + (unmatched.length > 12 ? '…' : '') : ''}`);
  log(`read ${fresh.size} of ${tried} profiles (${failed} failed) · ${list.length} records · athletes.json ${(body.length / 1024).toFixed(0)} KB`);
  const changed = body.replace(/"checked":"[^"]*",/, '') !== read('athletes.json').replace(/"checked":"[^"]*",/, '');
  if (write && changed) writeFileSync('athletes.json', body);
  return { ok: true, body, list, fresh, unmatched, changed, listCheck };
}

// ---- probe: FIS pages saved whole ----------------------------------------------------------------

async function probe(args) {
  mkdirSync('probe', { recursive: true });
  let n = 0;
  for (const a of args) {
    const urls = /^\d+$/.test(a) ? ['', '&type=result&seasoncode=' + seasonOf(todayKey()), '&type=fispoints'].map(x => BIO + a + x) : [a];
    for (const url of urls) {
      n++;
      try { const html = await page(url); writeFileSync(`probe/${String(n).padStart(2, '0')}.html`, `<!-- ${url} -->\n` + html); console.log(`saved ${n}: ${html.length} chars ${url}`); }
      catch (e) { console.log(`failed ${n}: ${e.message}`); }
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [mode, arg] = process.argv.slice(2);
  if (mode === 'probe') await probe(process.argv.slice(3));
  else if (mode === 'entries') await readEntries();   // Alpine Canada's entry files into ptso.txt, on their own
  else if (mode === 'check') { const r = await update({ write: false, keyOnly: true }); process.exit(r.ok ? 0 : 1); }
  else if (mode === 'preview') {
    const r = await update({ write: false, limit: arg ? +arg : Infinity });
    if (r.ok && r.list) {
      const show = new Set(['MCGEE, WILLIAM|CAN', 'KERTESZ-KNIGHT, JAKE|CAN']);
      for (const a of r.list) if (show.has(rkey(a))) console.log('  ' + JSON.stringify(a));
      const blKnown = r.list.filter(a => EVENTS.every(e => e in (a.bl || {}))).length;
      console.log(`  base list known for ${blKnown} of ${r.list.length} · results kept ${r.list.reduce((n, a) => n + a.results.length, 0)}`);
    }
    process.exit(r.ok ? 0 : 1);
  } else if (!mode || mode === 'full') { const r = await update(); process.exit(r.ok ? 0 : 1); }
  else { console.log('modes: full (default), preview [n], check, entries, probe <ids|urls>'); process.exit(1); }
}
