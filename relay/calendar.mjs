// FIS calendar: the races coming up in Alberta and BC, read from fis-ski.com by the live-timing bot each run.
//
// Each FIS race in the next 10 days at a venue below becomes an expected race in races.txt (placeholder=1, with
// its FIS race id, codex and level). On race day the bot finds it on live timing by date, event, women/men and
// venue; if it never shows up there (timed with Vola, say), it's built from FIS's official results afterwards.
// Training runs (TRA), World Cups and children's races are left out.

import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const RP = createRequire(import.meta.url)('../calc.js');
const HEAD = { 'user-agent': 'Mozilla/5.0 (compatible; RaceDayPoints/1.0; +https://racedaypoints.ca)', 'accept-language': 'en' };
const clean = s => s.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#0?39;|&rsquo;/g, "'").replace(/\s+/g, ' ').trim();
const get = async u => { const r = await fetch(u, { headers: HEAD, signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(`${r.status} ${u}`); return r.text(); };
const MON = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
const pad = n => String(n).padStart(2, '0');
const DAY = 86400000, AHEAD = 10;

// Alberta and BC venues that host FIS races (as FIS names them). Add a name here to follow another hill.
export const VENUES = ['Panorama', 'Nakiska', 'Lake Louise', 'Mount Norquay', 'Norquay', 'Sunshine Village', 'Kimberley', 'Fernie',
  'Red Mountain', 'Whitewater', 'Big White', 'Silver Star', 'Sun Peaks', 'Apex', 'Whistler', 'Mount Washington', 'Revelstoke',
  'Castle Mountain', 'Marmot Basin', 'Rabbit Hill', 'Canyon', 'Kicking Horse', 'Hemlock', 'Manning Park', 'Cypress', 'Grouse'];
const SKIP = /\b(TRA|WC|CHI)\b/;                                   // training runs, World Cup, children's races
const LEVEL = { NAC: 'L1', NC: 'L2', CHL: 'L3C', CIT: 'L3C', ENL: 'L4' };  // everything else (FIS, NJR, UNI) is L3

export const calendarUrl = (nation, month, season) => `https://www.fis-ski.com/DB/alpine-skiing/calendar-results.html?eventselection=&place=&sectorcode=AL&seasoncode=${season}&categorycode=&disciplinecode=&gendercode=&racedate=&racecodex=&nationcode=${nation}&seasonmonth=${month}&saveselection=-1&seasonselection=`;
const eventUrl = (id, season) => `https://www.fis-ski.com/DB/general/event-details.html?sectorcode=AL&eventid=${id}&seasoncode=${season}`;
const seasonOf = d => d.getUTCMonth() >= 6 ? d.getUTCFullYear() + 1 : d.getUTCFullYear();   // FIS seasons run July to June

// Group a page's links by the id in their address: every cell of a row links to the same page.
function rowsOf(html, re) {
  const by = new Map();
  for (const m of html.matchAll(re)) { if (!by.has(m[2])) by.set(m[2], []); by.get(m[2]).push(clean(m[3])); }
  return [...by];
}

// Calendar rows: [flags, "19-22 Dec 2026", "Panorama FIS 4xGS 4xSL", "Panorama", "Panorama", "CAN", "AL", "FIS 4xGS 4xSL", ...]
export function calendarEvents(html) {
  return rowsOf(html, /<a\b[^>]*href="([^"]*event-details[^"]*eventid=(\d+)[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi).map(([id, t]) => {
    const s = t[1] || '';
    const one = /^(\d{2}) ([A-Z][a-z]{2}) (\d{4})$/.exec(s);
    const span = /^(\d{2})(?: ([A-Z][a-z]{2}))?(?: (\d{4}))?\s*-\s*(\d{2}) ([A-Z][a-z]{2}) (\d{4})$/.exec(s);
    let from = '', to = '';
    if (one) from = to = `${one[3]}-${pad(MON[one[2]])}-${one[1]}`;
    else if (span) {
      to = `${span[6]}-${pad(MON[span[5]])}-${span[4]}`;
      const fm = MON[span[2] || span[5]], fy = span[3] || (fm > MON[span[5]] ? +span[6] - 1 : span[6]);
      from = `${fy}-${pad(fm)}-${span[1]}`;
    }
    return { id, from, to, place: String(t[3] || '').replace(/ \([A-Z]{3}\)$/, '').trim(), nation: t[5] || '', cats: t[7] || '' };
  });
}

// Event details rows: [flags, "21 Dec", "0736", "Slalom", "Slalom FIS M", "FIS", ...]
export function eventRaces(html, ev) {
  return rowsOf(html, /<a\b[^>]*href="([^"]*results\.html[^"]*raceid=(\d+)[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi).map(([raceid, t]) => {
    const day = t.map(x => /^(\d{2}) ([A-Z][a-z]{2})$/.exec(x)).find(Boolean);
    const codex = t.find(x => /^\d{4}$/.test(x)) || '';
    const m = t.map(x => /^(Giant Slalom|Slalom|Super[ -]G|Downhill|Alpine Combined)\s+(.+)\s([MW])$/.exec(x)).find(Boolean);
    if (!day || !m || !ev.to) return null;
    const month = MON[day[2]], year = +ev.to.slice(0, 4) - (month > +ev.to.slice(5, 7) ? 1 : 0);   // a December day of a January event
    return { raceid, codex, date: `${year}-${pad(month)}-${day[1]}`, event: m[1].replace(/Super-G/, 'Super G'), cat: m[2].trim(), gender: m[3] === 'M' ? 'Men' : 'Women' };
  }).filter(Boolean);
}

export const placeholder = (ev, r) => [`@race pending-${r.raceid}`, `name=${ev.place.toUpperCase()}`, `event=${r.event}`, `gender=${r.gender}`,
  `resort=${ev.place.toUpperCase()}`, `region=${ev.nation}`, `start=${r.date.slice(5, 7)}/${r.date.slice(8, 10)}/${r.date.slice(0, 4)}`,
  'status=unofficial', 'state=pre', 'placeholder=1', `codex=${r.codex}`, `fis=${r.raceid}`, `fisevent=${ev.id}`,
  `level=${LEVEL[r.cat.split(/\W+/)[0]] || 'L3'}`, `category=${r.cat}`].join('\n') + '\n';

// Add the coming races. Returns true if races.txt changed. Pass write: false to only report.
export async function syncCalendar(log, { file = 'races.txt', now = new Date(), write = true, venues = VENUES } = {}) {
  const today = now.toISOString().slice(0, 10), until = new Date(now.getTime() + AHEAD * DAY).toISOString().slice(0, 10);
  const months = [...new Set([now, new Date(now.getTime() + AHEAD * DAY)].map(d => `${pad(d.getUTCMonth() + 1)}-${d.getUTCFullYear()}`))];
  const want = new Set(venues.map(v => v.toUpperCase()));
  let text = readFileSync(file, 'utf8');
  const have = RP.parseSeed(text), add = [], seen = new Set();
  for (const month of months) {
    const evs = calendarEvents(await get(calendarUrl('CAN', month, seasonOf(now))))
      .filter(e => e.from && e.to >= today && e.from <= until && want.has(e.place.toUpperCase()));
    for (const ev of evs) {
      if (seen.has(ev.id)) continue;
      seen.add(ev.id);
      for (const r of eventRaces(await get(eventUrl(ev.id, seasonOf(now))), ev)) {
        if (SKIP.test(r.cat) || r.date < today || r.date > until) continue;
        const dup = have.some(h => h.fis === r.raceid || (h.codex === r.codex && RP.raceDate(h).key === r.date));
        if (!dup && !add.some(a => a.r.raceid === r.raceid)) add.push({ ev, r });
      }
    }
  }
  for (const { ev, r } of add) log(`calendar: ${write ? 'added' : 'would add'} ${r.date} ${ev.place} ${r.gender} ${r.event} (${r.cat}, codex ${r.codex}, FIS race ${r.raceid})`);
  if (!add.length) log(`calendar: nothing new in the next ${AHEAD} days`);
  if (!add.length || !write) return false;
  writeFileSync(file, text.replace(/\s*$/, '\n') + add.map(a => '\n' + placeholder(a.ev, a.r)).join(''));
  return true;
}

// node relay/calendar.mjs [date]   show what a run on that day would add, changing nothing
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await syncCalendar((...a) => console.log(...a), { write: false, now: process.argv[2] ? new Date(process.argv[2]) : new Date() });
}
