// Race Day Points live updates, run by .github/workflows/live-timing.yml during race hours.
//
// Every minute it pulls live-timing.com's results feed for each race being watched and saves it to
// feeds/<race>.txt, the same text the page reads when someone pastes results. feeds/index.txt lists
// the saved races, and open pages check for newer copies every 30 seconds.
//
// How often it publishes (commits and pushes) depends on how GitHub Pages publishes the site, which it
// checks every 2 minutes, so flipping the setting takes effect mid-run:
// - Settings > Pages > Source "Deploy from a branch": at most every 6 minutes, since GitHub rebuilds a
//   site about 10 times an hour at most.
// - Source "GitHub Actions": every minute (pulling every 30 seconds), starting the Publish site workflow
//   (.github/workflows/pages.yml) after each push, since this bot's own pushes can't start workflows.
// feeds/index.txt carries the current pace (# publish-every=60s) for the page's next-update countdown.
//
// Races to watch come from live.txt, plus any start list in races.txt marked placeholder=1 whose
// date is today: the script finds that race's number on live timing by itself, by checking the race
// numbers created since the last one it saw (kept in feeds/probe.txt).
//
// Organisers sometimes delete a race and re-make it under a new number (Dec 21: both slaloms, 30 minutes
// late). When a watched race keeps answering "invalidRaceID", it comes off the site and the script looks
// for its new number the same way, by date, event, women/men and hill.

import { readFileSync, writeFileSync, existsSync, mkdirSync, unlinkSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { checkOfficial, importListed } from './official.mjs';
import { syncCalendar } from './calendar.mjs';
import { sameSlot as slotMatch, pair, unify, settle, levelLines, pointsLines } from './settle.mjs';
import { learnClubs } from './clubs.mjs';

const RP = createRequire(import.meta.url)('../calc.js');
const MIN = 60000;
const RUN_FOR = (+process.env.RUN_MINUTES || 340) * MIN;           // the workflow stops a run at 355 minutes
const PULL_EVERY = (+process.env.PULL_SECONDS || 60) * 1000;
const PUBLISH_GAP = (+process.env.PUBLISH_MINUTES || 6) * MIN;
const num = (v, d) => v != null && v !== '' && !isNaN(+v) ? +v : d;
const FAST_PULL = num(process.env.FAST_PULL_SECONDS, 30) * 1000, FAST_GAP = num(process.env.FAST_PUBLISH_SECONDS, 60) * 1000;
const REFRESH = 10 * MIN;            // re-save a running race at least this often, so "as of" on the page stays current
const PROBE_EVERY = 5 * MIN, PROBE_MISSES = 12, PROBE_MAX = 80;
const TZ = 'America/Edmonton';
const FEED_URL = process.env.FEED_URL || 'https://www.live-timing.com/includes/aj_race.php?r={id}&&m=1&u=0';
const UA = 'Mozilla/5.0 (compatible; RaceDayPoints/1.0; +https://racedaypoints.ca)';
const RUNNING = ['run1', 'between', 'run2'], WAITING = ['pre', ...RUNNING];
const GONE = 'gone', GONE_AFTER = 3;   // "invalidRaceID" this many pulls in a row = deleted, not a blip

const t0 = Date.now();
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const read = (p, d = '') => existsSync(p) ? readFileSync(p, 'utf8') : d;
const idsIn = text => [...new Set(text.split(/\r?\n/).map(l => l.replace(/#.*/, '').trim()).filter(l => /^\d+$/.test(l)))];
const sh = c => execSync(c, { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
const today = () => process.env.TODAY || new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const up = s => String(s || '').toUpperCase().trim();
const sameSlot = slotMatch;   // date, event, women/men and hill (relay/settle.mjs)
const body = t => t.slice(t.indexOf('|') + 1);     // the feed without its first token, which is just the server clock

// One race's results feed; GONE if live timing says there's no race with that number; null if it didn't answer.
async function grab(id) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 20000);
  try {
    const r = await fetch(FEED_URL.replace('{id}', id), { headers: { 'User-Agent': UA }, signal: ctl.signal });
    if (!r.ok) return null;
    let t = (await r.text()).trim();
    if (/^invalidRaceID=/.test(t)) return GONE;
    const end = t.indexOf('|endC|');
    if (end >= 0) t = t.slice(0, end + 6);
    return new RegExp('\\|hID=' + id + '\\|').test(t) ? t : null;
  } catch (e) { return null; } finally { clearTimeout(timer); }
}

// How GitHub Pages publishes: 'workflow' (Source: GitHub Actions) or 'branch' (Source: Deploy from a branch).
const REPO = process.env.GITHUB_REPOSITORY, TOKEN = process.env.GITHUB_TOKEN;
const api = (path, opts = {}) => fetch(`https://api.github.com/repos/${REPO}${path}`, { ...opts,
  headers: { Authorization: 'Bearer ' + TOKEN, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' } });
let mode = process.env.PAGES_MODE || 'branch', modeAt = 0;
const gap = () => mode === 'workflow' ? FAST_GAP : PUBLISH_GAP;
const pullEvery = () => mode === 'workflow' ? FAST_PULL : PULL_EVERY;
async function checkMode() {
  if (process.env.PAGES_MODE || !TOKEN || !REPO || Date.now() - modeAt < 2 * MIN) return;
  modeAt = Date.now();
  try {
    const r = await api('/pages');
    if (!r.ok) return;
    const now = (await r.json()).build_type === 'workflow' ? 'workflow' : 'branch';
    if (now === mode) return;
    mode = now; dirty = true;   // publish right away at the new pace
    log(now === 'workflow' ? 'GitHub Pages publishes from Actions: publishing every minute' : 'GitHub Pages builds from the branch: publishing every 6 minutes');
  } catch (e) {}
}
// Start the Publish site workflow (needed when Pages publishes from Actions: this bot's pushes can't start it).
async function deploy() {
  if (mode !== 'workflow' || !TOKEN || !REPO) return;
  try { const r = await api('/actions/workflows/pages.yml/dispatches', { method: 'POST', body: JSON.stringify({ ref: 'main' }) }); if (!r.ok) log(`couldn't start the site publish (${r.status})`); }
  catch (e) { log("couldn't start the site publish"); }
}
// feeds/index.txt: the saved races, plus how often this bot publishes (the page's countdown reads it)
function writeIndex() {
  let levels = '';   // each live race's level from its FIS calendar entry (Challenge League, Entry League...), for the page
  try { levels = levelLines(index, placeholders, Object.values(known)); } catch (e) {}
  try { levels += pointsLines(index, placeholders, Object.values(known), read('races.txt')); } catch (e) {}   // start-list points where live timing's differ
  const text = index.join('\n') + (index.length ? '\n' : '') + levels + `# publish-every=${Math.round(gap() / 1000)}s\n`;
  if (read('feeds/index.txt') !== text) writeFileSync('feeds/index.txt', text);
}

mkdirSync('feeds', { recursive: true });
// The FIS calendar's coming races go into races.txt first (relay/calendar.mjs), so they're expected today.
let startChanged = false;
try { startChanged = await syncCalendar(log); } catch (e) { log('calendar check failed: ' + e.message); }
const placeholders = RP.parseSeed(read('races.txt')).filter(r => r.placeholder);
let watch = idsIn(read('live.txt')), index = idsIn(read('feeds/index.txt'));
let probeFrom = parseInt(read('feeds/probe.txt', '0'), 10) || 0;
const known = {}, lastBody = {}, lastSaved = {}, gone = {}, lost = [];
for (const id of index) { const t = read(`feeds/${id}.txt`); if (t) { known[id] = RP.parseLiveTiming(t); lastBody[id] = body(t.trim()); } }
let dirty = startChanged, lastPublish = 0, lastProbe = 0;

// Today's races still to find: start lists loaded ahead (placeholders) and races live timing deleted and re-made
const pending = () => pair([...placeholders, ...lost].filter(p => RP.raceDate(p).key === today()), Object.values(known)).open;   // each find stands for one race

async function probe() {
  const want = pending();
  if (!want.length) return;
  let id = probeFrom + 1, misses = 0, n = 0;
  while (misses < PROBE_MISSES && n++ < PROBE_MAX) {
    const t = await grab(id);
    if (!t || t === GONE) { misses++; id++; continue; }
    misses = 0; probeFrom = id;
    const r = RP.parseLiveTiming(t), p = want.find(x => sameSlot(r, x));
    if (p && !watch.includes(String(id))) {
      log(`found race ${id}: ${r.name}, ${r.event} ${r.gender}, ${r.start}`);
      watch.push(String(id)); known[id] = r;
      writeFileSync('live.txt', read('live.txt').replace(/\s*$/, '\n') + `${id}   # found automatically: ${r.event} ${r.gender}, ${r.start}\n`);
      dirty = true;
    }
    id++;
    await sleep(300);
  }
  writeFileSync('feeds/probe.txt', probeFrom + '\n');
}

// Live timing deleted a race: stop watching it, take it off the site, and look for its new number.
function forget(id) {
  const was = known[id];
  if (was && !lost.some(l => l.id === id)) lost.push(was);
  watch = watch.filter(x => x !== id); delete known[id]; delete lastBody[id]; delete gone[id];
  if (index.includes(id)) { index = index.filter(x => x !== id); writeIndex(); }
  if (existsSync(`feeds/${id}.txt`)) unlinkSync(`feeds/${id}.txt`);
  writeFileSync('live.txt', read('live.txt').split(/\r?\n/).filter(l => l.replace(/#.*/, '').trim() !== id).join('\n'));
  dirty = true; lastProbe = 0;   // search right away
  log(`race ${id} was deleted on live timing, no longer watching it` + (was ? `; looking for the re-made ${was.event} ${was.gender}` : ''));
}

async function pull() {
  for (const id of [...watch]) {
    const t = await grab(id);
    if (t === GONE) { gone[id] = (gone[id] || 0) + 1; if (gone[id] >= GONE_AFTER) forget(id); else log(`race ${id}: live timing says no such race (${gone[id]} of ${GONE_AFTER})`); continue; }
    if (!t) { log(`race ${id}: no results feed`); continue; }
    gone[id] = 0;
    const r = RP.parseLiveTiming(t), b = body(t);
    known[id] = r;
    if (b !== lastBody[id] || (RUNNING.includes(r.state) && Date.now() - (lastSaved[id] || 0) >= REFRESH)) {
      writeFileSync(`feeds/${id}.txt`, t + '\n');
      lastBody[id] = b; lastSaved[id] = Date.now(); dirty = true;
      if (!index.includes(id)) {
        index.push(id); writeIndex();
        const p = pair(placeholders, Object.values(known)).pairs.get(id), t0 = read('races.txt'), t1 = unify(t0, p, r);
        if (t1 !== t0) { writeFileSync('races.txt', t1); log(`race ${id}: its event's other races now go by "${r.name}"`); }
      }
      log(`race ${id}: saved, ${r.state}, ${r.racers.filter(x => x.r1.t != null).length} run-1 times, ${r.racers.filter(x => x.r2.t > 0).length} run-2 times`);
    }
  }
}

async function publish(force) {
  if (!dirty || (!force && Date.now() - lastPublish < gap())) return;
  try {
    writeIndex();
    try { learnClubs(read('races.txt')); } catch (e) {}   // remember every racer's club
    sh('git add live.txt feeds races.txt clubs.txt tests/expected.json');
    const msg = (sh('git diff --cached --name-only').includes('races.txt') ? 'Saved results. ' : '') + 'Live timing: ' + (watch.map(id => `${id} ${known[id] ? known[id].state : ''}`.trim()).join(', ') || 'stopped watching finished races');
    if (sh('git diff --cached --name-only')) sh(`git commit -q -m ${JSON.stringify(msg)}`);
    sh('git pull -q --rebase --autostash -X theirs origin main');
    sh('git push -q origin HEAD:main');
    lastPublish = Date.now(); dirty = false;
    log('published');
    await deploy();
  } catch (e) { log('publish failed, trying again next time: ' + String(e.stderr || e.message).trim()); }
}

// A finished race goes into races.txt in place of its expected race, and its saved results follow live timing's
// corrections until it's official (relay/settle.mjs). That's what the official check compares with FIS.
function settleDone() {
  const t0 = read('races.txt'), { pairs } = pair(placeholders, Object.values(known));
  let t = t0;
  for (const r of Object.values(known)) {
    if (r.state !== 'done') continue;
    const p = pairs.get(r.id), twins = !!p && placeholders.some(q => q.id !== p.id && sameSlot(q, p));
    t = settle(t, r, p, twins);
  }
  if (t !== t0) { writeFileSync('races.txt', t); dirty = true; log('saved finished results into races.txt'); }
}

// A race finished on an earlier day needs no more watching: take it off live.txt (its saved results stay).
function retire() {
  const old = watch.filter(id => known[id] && known[id].state === 'done' && RP.raceDate(known[id]).key < today());
  if (!old.length) return;
  writeFileSync('live.txt', read('live.txt').split(/\r?\n/).filter(l => !old.includes(l.replace(/#.*/, '').trim())).join('\n'));
  watch = watch.filter(id => !old.includes(id)); dirty = true;
  log('finished, no longer watching: ' + old.join(', '));
}

// First, official results: any race FIS has posted since the last run is checked against ours (relay/official.mjs).
try { if (await checkOfficial(log)) dirty = true; if (await importListed(log)) dirty = true; } catch (e) { log('official results check failed: ' + e.message); }

while (Date.now() - t0 < RUN_FOR) {
  await checkMode();
  watch = [...new Set([...watch, ...idsIn(read('live.txt'))])];
  if (Date.now() - lastProbe >= PROBE_EVERY) { lastProbe = Date.now(); await probe(); }
  await pull();
  settleDone();
  retire();
  await publish(false);
  const waiting = watch.some(id => known[id] && WAITING.includes(known[id].state));
  if (!waiting && !pending().length) { log('nothing racing now'); break; }
  await sleep(pullEvery());
}
await publish(true);

// Still racing when this run's time is up: start the next run so coverage doesn't lapse.
// (A run started with the workflow's own token is allowed to start another; it waits for this one to finish.)
const still = watch.some(id => known[id] && WAITING.includes(known[id].state)) || pending().length;
if (still && TOKEN && REPO) {
  const r = await api('/actions/workflows/live-timing.yml/dispatches', { method: 'POST', body: JSON.stringify({ ref: 'main' }) });
  log(r.ok ? 'still racing: started the next run' : `still racing, but couldn't start the next run (${r.status})`);
}

// Nothing left racing today: refresh racers' FIS profiles for next-list estimates (relay/athletes.mjs, which
// reads each racer at most once a day, so a second run the same day costs next to nothing).
if (!still && TOKEN && REPO) {
  const r = await api('/actions/workflows/athletes.yml/dispatches', { method: 'POST', body: JSON.stringify({ ref: 'main' }) }).catch(e => ({ ok: false, status: e.message }));
  log(r.ok ? 'nothing left racing: started the racer profile refresh' : `couldn't start the racer profile refresh (${r.status})`);
}
