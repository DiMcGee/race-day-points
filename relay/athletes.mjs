// Racers' FIS profiles, for next-list estimates: each racer's season results and base list points, from FIS.
// node relay/athletes.mjs probe <competitorid>   prints the profile pages' rows, to see how FIS lays them out
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const HEAD = { 'user-agent': 'Mozilla/5.0 (compatible; RaceDayPoints/1.0; +https://racedaypoints.ca)', 'accept-language': 'en' };
const BIO = 'https://www.fis-ski.com/DB/general/athlete-biography.html?sectorcode=AL&competitorid=';
const clean = s => s.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#0?39;|&rsquo;|&apos;/g, "'").replace(/\s+/g, ' ').trim();
export async function page(url) {
  const r = await fetch(url, { headers: HEAD, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`FIS answered ${r.status} for ${url}`);
  return r.text();
}
// Each row of a FIS table: the text of its cells, in order
export const rowsOf = html => html.split(/class="table-row\b/).slice(1).map(part => [...part.slice(0, 4000).split(/class="table-row\b/)[0].matchAll(/>([^<>]+)</g)].map(m => clean(m[1])).filter(Boolean));

// Saves FIS pages whole into probe/, for reading elsewhere: competitor ids (profile, season results, list
// history) or full addresses.
async function probe(args) {
  mkdirSync('probe', { recursive: true });
  let n = 0;
  for (const a of args) {
    const urls = /^\d+$/.test(a) ? ['', '&type=result&seasoncode=2027', '&type=fispoints'].map(x => BIO + a + x) : [a];
    for (const url of urls) {
      n++;
      try { const html = await page(url); writeFileSync(`probe/${String(n).padStart(2, '0')}.html`, `<!-- ${url} -->\n` + html); console.log(`saved ${n}: ${html.length} chars ${url}`); }
      catch (e) { console.log(`failed ${n}: ${e.message}`); }
      await new Promise(r => setTimeout(r, 1000));
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [mode] = process.argv.slice(2);
  if (mode === 'probe') await probe(process.argv.slice(3));
}
