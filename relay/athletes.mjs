// Racers' FIS profiles, for next-list estimates: each racer's season results and base list points, from FIS.
// node relay/athletes.mjs probe <competitorid>   prints the profile pages' rows, to see how FIS lays them out
import { readFileSync, writeFileSync } from 'node:fs';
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

async function probe(id) {
  for (const extra of ['', '&type=result&seasoncode=2027', '&type=fispoints']) {
    const url = BIO + id + extra;
    try {
      const html = await page(url), rows = rowsOf(html);
      console.log(`\n=== ${extra || 'profile'}: ${html.length} chars, ${rows.length} table rows`);
      rows.slice(0, 14).forEach((r, i) => console.log(`  ${i}: ${r.slice(0, 14).join(' | ').slice(0, 260)}`));
      for (const word of ['Base List', 'Base list', 'BL ', 'points list', 'FIS Points']) {
        const i = html.indexOf(word); if (i >= 0) console.log(`  "${word}" near: ${clean(html.slice(Math.max(0, i - 300), i + 400)).slice(0, 400)}`);
      }
    } catch (e) { console.log(`=== ${extra}: ${e.message}`); }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [mode, arg] = process.argv.slice(2);
  if (mode === 'probe') await probe(arg || '307244');
}
