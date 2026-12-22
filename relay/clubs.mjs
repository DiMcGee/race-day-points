// Racers' clubs. FIS's results pages have no clubs, so races built from them take each racer's club from
// live timing: every race this site holds, plus clubs.txt, which the bot keeps so clubs survive old races being cleared.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const RP = createRequire(import.meta.url)('../calc.js');
const read = f => { try { return readFileSync(f, 'utf8'); } catch (e) { return ''; } };

export const nameKey = (name, nat) => String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z]/g, '') + '|' + String(nat || '').toUpperCase();
const HEAD = "# Each racer's club, as live timing lists it. The bot keeps this up to date by itself, so races built from\n# FIS's results (which have no clubs) still get them after older races are cleared. NAME|NATION|CLUB\n";

function fromFile(text) {
  const m = new Map();
  text.split('\n').forEach(l => { if (!l || l[0] === '#') return; const [n, nat, club] = l.split('|'); if (n && club) m.set(nameKey(n, nat), [n, nat, club]); });
  return m;
}

// Adds every club in races.txt to clubs.txt (a racer's latest club wins). Returns true when the file changed.
export function learnClubs(racesText, file = 'clubs.txt') {
  const old = read(file), m = fromFile(old);
  RP.parseSeed(racesText).forEach(r => r.racers.forEach(x => { if (x.club) m.set(nameKey(x.name, x.nat), [x.name, x.nat, x.club]); }));
  const text = HEAD + [...m.values()].sort((a, b) => (a[0] + a[1] < b[0] + b[1] ? -1 : 1)).map(v => v.join('|')).join('\n') + '\n';
  if (text === old) return false;
  writeFileSync(file, text);
  return true;
}

// name|nation -> club, from clubs.txt, athletes.json and the races in racesText (later sources win)
export function roster(racesText, file = 'clubs.txt') {
  const m = new Map([...fromFile(read(file))].map(([k, v]) => [k, v[2]]));
  try { JSON.parse(read('athletes.json')).athletes.forEach(a => { if (a.club) m.set(nameKey(a.name, a.nat), a.club); }); } catch (e) {}
  RP.parseSeed(racesText).forEach(r => r.racers.forEach(x => { if (x.club) m.set(nameKey(x.name, x.nat), x.club); }));
  return m;
}

if (import.meta.url === (await import('node:url')).pathToFileURL(process.argv[1] || '').href) {
  console.log(learnClubs(read('races.txt')) ? 'clubs.txt updated' : 'clubs.txt already up to date');
}
