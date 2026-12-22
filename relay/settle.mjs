// Pairing live-timing races with the races expected from the FIS calendar, and saving finished ones.
// Pure text-in, text-out helpers for relay/live.mjs, kept separate so they can be tested on their own.

import { createRequire } from 'node:module';
import { nameKey } from './clubs.mjs';
const RP = createRequire(import.meta.url)('../calc.js');

const up = s => String(s || '').toUpperCase().trim();
const STOP = new Set(['MOUNTAIN', 'MOUNT', 'MT', 'RESORT', 'SKI', 'AREA', 'CLUB', 'HILL', 'THE', 'OF', 'AND', 'VILLAGE', 'BASIN', 'CAN']);
const words = s => up(s).replace(/\(.*?\)/g, ' ').replace(/[^A-Z ]/g, ' ').split(/\s+/).filter(w => w && !STOP.has(w));

// Same hill: FIS says "Panorama", live timing says "PANORAMA MOUNTAIN RESORT".
export function sameVenue(a, b) {
  const wa = words(a.resort), wb = words(b.resort);
  if (!wa.length || !wb.length) return false;
  const inB = new Set([...wb, ...words(b.name)]), inA = new Set([...wa, ...words(a.name)]);
  return wa.every(w => inB.has(w)) || wb.every(w => inA.has(w));
}
export const sameSlot = (a, b) => RP.raceDate(a).key === RP.raceDate(b).key && up(a.gender) === up(b.gender)
  && RP.disc(a.event).code === RP.disc(b.event).code && (up(a.resort) === up(b.resort) || up(a.name) === up(b.name) || sameVenue(a, b));

// Pair each found race with one expected race of its slot: two slaloms on the same day need two finds.
export function pair(expected, found) {
  const pairs = new Map(), used = new Set();
  for (const r of [...found].sort((x, y) => String(x.id).localeCompare(String(y.id)))) {
    const p = expected.find(p => !used.has(p.id) && sameSlot(r, p));
    if (p) { used.add(p.id); pairs.set(r.id, p); }
  }
  return { pairs, open: expected.filter(p => !used.has(p.id)) };
}

// Each live race's level, from the FIS calendar entry it matched (Challenge League, Entry League...), for the page
export function levelLines(ids, expected, found) {
  const { pairs } = pair(expected, found);
  return ids.map(id => { const p = pairs.get(id); return p && p.level ? `# level ${id} ${p.level}\n` : ''; }).join('');
}

// Live timing has carried the wrong list points for a few racers (5 on Dec 21, after it re-made those races), while the
// printed start list has the points the race was seeded with. For the same bib and name, the start list's points win.
export function startPoints(base, race) {
  const fix = {};
  if (!base || !base.length || !race || !race.racers) return fix;
  const byBib = new Map(base.map(x => [String(x.bib), x]));
  for (const x of race.racers) {
    const s = byBib.get(String(x.bib));
    if (s && nameKey(s.name, '') === nameKey(x.name, '') && (s.fp ?? null) !== (x.fp ?? null)) fix[x.bib] = s.fp == null ? 99999 : s.fp;
  }
  return fix;
}
const withPoints = (race, base) => {
  const f = startPoints(base, race);
  return Object.keys(f).length ? { ...race, racers: race.racers.map(x => f[x.bib] != null ? { ...x, fp: f[x.bib] >= 99999 ? null : f[x.bib] } : x) } : race;
};
const racersOf = body => { try { return (RP.parseSeed(body)[0] || {}).racers || []; } catch (e) { return []; } };

// For the page: each live race's start-list points where live timing's differ (from its expected race, or its saved block)
export function pointsLines(ids, expected, found, text) {
  const { pairs } = pair(expected, found), byId = new Map(found.map(r => [String(r.id), r]));
  return ids.map(id => {
    const p = pairs.get(id), b = blockOf(text || '', id), base = p && p.racers && p.racers.length ? p.racers : b ? racersOf(b.body) : [];
    const f = startPoints(base, byId.get(String(id))), k = Object.keys(f);
    return k.length ? `# points ${id} ${k.map(bib => `${bib}=${f[bib]}`).join(' ')}\n` : '';
  }).join('');
}

// races.txt blocks
export function blockOf(text, id) {
  const start = text.indexOf(`@race ${id}\n`);
  if (start < 0) return null;
  const next = text.indexOf('\n@race ', start + 1), end = next < 0 ? text.length : next + 1;
  return { start, end, body: text.slice(start, end) };
}
const setField = (body, key, val) => new RegExp(`^${key}=.*$`, 'm').test(body) ? body.replace(new RegExp(`^${key}=.*$`, 'm'), `${key}=${val}`) : body.replace(/^(@race [^\n]*\n)/, `$1${key}=${val}\n`);

// Once a race is found, the rest of its FIS event takes live timing's name and hill, so the site keeps it together.
export function unify(text, p, race) {
  if (!p || !p.fisevent || !race.name) return text;
  for (const r of RP.parseSeed(text).filter(r => r.placeholder && r.fisevent === p.fisevent && (r.name !== race.name || r.resort !== race.resort))) {
    const b = blockOf(text, r.id);
    text = text.slice(0, b.start) + setField(setField(b.body, 'name', race.name), 'resort', race.resort) + text.slice(b.end);
  }
  return text;
}

const T = h => h == null ? '' : RP.fmtTime(h);
const runStr = r => r.t != null ? T(r.t) : (r.s || '');
function lines(race) {
  return race.racers.map(r => [r.bib, r.name, r.nat, r.club, r.cls, r.fp == null ? 99999 : r.fp, runStr(r.r1), runStr(r.r2)].concat(r.tt != null ? [T(r.tt)] : []).join('|'));
}

// A finished race goes into races.txt in place of its expected race (or refreshes its saved results while still
// unofficial, in case live timing corrects something). FIS ids carry over unless the slot had twins.
export function settle(text, race, p, twins) {
  const own = blockOf(text, race.id);
  if (own) {
    if (!/^status=unofficial$/m.test(own.body)) return text;
    const head = own.body.split('\n').filter(l => l && !l.includes('|')).join('\n');
    const base = p && p.racers && p.racers.length ? p.racers : racersOf(own.body);   // start-list points stay
    return text.slice(0, own.start) + head + '\n' + lines(withPoints(race, base)).join('\n') + '\n' + text.slice(own.end);
  }
  const ph = p && blockOf(text, p.id);
  if (!ph) return text;
  const keep = ['fisevent', 'level', 'category'].concat(twins ? [] : ['codex', 'fis']).filter(k => p[k]).map(k => `${k}=${p[k]}`);
  const head = [`@race ${race.id}`, `name=${race.name}`, `event=${race.event}`, `gender=${race.gender}`, `resort=${race.resort}`,
    `region=${race.region || p.region || ''}`, `start=${race.start || p.start}`, 'status=unofficial', ...keep];
  return text.slice(0, ph.start) + head.join('\n') + '\n' + lines(withPoints(race, p.racers)).join('\n') + '\n' + text.slice(ph.end);
}
