// FIS calendar: which FIS races are coming up, read from fis-ski.com. (Exploring the page layout first.)
const HEAD = { 'user-agent': 'Mozilla/5.0 (compatible; RaceDayPoints/1.0; +https://racedaypoints.ca)', 'accept-language': 'en' };
const clean = s => s.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#0?39;|&rsquo;/g, "'").replace(/\s+/g, ' ').trim();
const get = async u => { const r = await fetch(u, { headers: HEAD, signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(`${r.status} ${u}`); return r.text(); };
export const calendarUrl = (nation, month) => `https://www.fis-ski.com/DB/alpine-skiing/calendar-results.html?eventselection=&place=&sectorcode=AL&seasoncode=2027&categorycode=&disciplinecode=&gendercode=&racedate=&racecodex=&nationcode=${nation}&seasonmonth=${month}&saveselection=-1&seasonselection=`;

if (process.argv[2] === 'explore') {
  for (const month of ['12-2026', '01-2027', '02-2027', '03-2027', '04-2027']) {
    const h = await get(calendarUrl('CAN', month));
    const places = new Set([...h.matchAll(/>\s*([^<>]{2,40}?) \((CAN)\)\s*</g)].map(m => m[1].trim()));
    const cats = new Set([...h.matchAll(/\(CAN\)\s*([A-Z]{2,4}(?:\s*•\s*[A-Z]{2,4})*)/g)].map(m => m[1]));
    console.log('PLACES', month, [...places].join(' | '), '|| CATS', [...cats].join(' | '));
  }
  process.exit(0);
  const html = await get(calendarUrl('CAN', process.argv[3] || '01-2027'));
  console.log('calendar bytes', html.length);
  const links = [...html.matchAll(/<a\b[^>]*href="([^"]*event-details[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi)];
  console.log('event-details links', links.length);
  for (const m of links.slice(0, 6)) console.log('EVENT', m[1].replace(/&amp;/g, '&'), '|', clean(m[2]).slice(0, 220));
  const ev = /eventid=(\d+)/.exec(links[0] ? links[0][1] : '') || [null, '64167'];
  const d = await get(`https://www.fis-ski.com/DB/general/event-details.html?sectorcode=AL&eventid=${ev[1]}&seasoncode=2027`);
  const races = [...d.matchAll(/<a\b[^>]*href="([^"]*raceid=\d+[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi)];
  console.log('event', ev[1], 'bytes', d.length, 'race links', races.length);
  for (const m of races.slice(0, 6)) console.log('RACE', m[1].replace(/&amp;/g, '&').slice(0, 140), '|', clean(m[2]).slice(0, 200));
}
