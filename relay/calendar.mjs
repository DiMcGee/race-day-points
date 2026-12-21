// FIS calendar: which FIS races are coming up, read from fis-ski.com. (Exploring the page layout first.)
const HEAD = { 'user-agent': 'Mozilla/5.0 (compatible; RaceDayPoints/1.0; +https://racedaypoints.ca)', 'accept-language': 'en' };
const clean = s => s.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#0?39;|&rsquo;/g, "'").replace(/\s+/g, ' ').trim();
const get = async u => { const r = await fetch(u, { headers: HEAD, signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(`${r.status} ${u}`); return r.text(); };
export const calendarUrl = (nation, month) => `https://www.fis-ski.com/DB/alpine-skiing/calendar-results.html?eventselection=&place=&sectorcode=AL&seasoncode=2027&categorycode=&disciplinecode=&gendercode=&racedate=&racecodex=&nationcode=${nation}&seasonmonth=${month}&saveselection=-1&seasonselection=`;

// Events on a FIS calendar page: every cell of an event's row links to its event-details page.
export function calendarEvents(html) {
  const by = new Map();
  for (const m of html.matchAll(/<a\b[^>]*href="([^"]*event-details[^"]*eventid=(\d+)[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    if (!by.has(m[2])) by.set(m[2], []);
    by.get(m[2]).push(clean(m[3]));
  }
  return [...by].map(([id, texts]) => ({
    id, texts,
    dates: texts.find(t => /^\d{2}(-\d{2})? [A-Z][a-z]{2} \d{4}$|^\d{2} [A-Z][a-z]{2}-\d{2} [A-Z][a-z]{2} \d{4}$/.test(t)) || '',
    place: (texts.map(t => /^(.+?) \(([A-Z]{3})\)$/.exec(t)).find(Boolean) || [])[1] || '',
    nation: (texts.map(t => /^(.+?) \(([A-Z]{3})\)$/.exec(t)).find(Boolean) || [])[2] || '',
    cats: (texts.find(t => /\([A-Z]{3}\) /.test(t)) || '').replace(/^.*?\([A-Z]{3}\)\s*/, '')
  }));
}

if (process.argv[2] === 'explore') {
  for (const month of ['12-2026', '01-2027', '02-2027', '03-2027', '04-2027']) {
    const evs = calendarEvents(await get(calendarUrl('CAN', month)));
    if (month === '12-2026') evs.filter(e => ['64167', '64004', '62810'].includes(e.id)).forEach(e => console.log('TEXTS', e.id, JSON.stringify(e.texts)));
  }
  process.exit(0);
}
