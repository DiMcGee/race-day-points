/**
 * Race Day Points relay (Google Apps Script)
 *
 * Live timing doesn't let other websites read its race results, so the Race Day Points page
 * can't refresh itself during a race. This tiny web app fetches a race's public results from
 * live-timing.com and hands them to the page. It reads public race results only, stores nothing,
 * and keeps each race for 20 seconds so lots of viewers share one request to live timing.
 *
 * Set it up once, on a computer:
 *   1. Go to script.google.com and choose New project. Name it Race Day Points relay.
 *   2. Replace everything in Code.gs with this file and save.
 *   3. Deploy > New deployment > Select type: Web app.
 *      Execute as: Me.  Who has access: Anyone.  Then Deploy.
 *   4. Google asks you to authorize it. It only needs permission to fetch web pages.
 *      You may see "Google hasn't verified this app" because it's your own script:
 *      choose Advanced, then Go to Race Day Points relay.
 *   5. Copy the Web app URL (it ends in /exec) and paste it into Race Day Points under
 *      "Live updates on race day", then Save.
 *
 * Test it in a browser: <your /exec URL>?r=309795 should show a long line of race data.
 * To stop it any time: Deploy > Manage deployments > Archive.
 */
function doGet(e) {
  var id = String((e && e.parameter && e.parameter.r) || '').replace(/\D/g, '');
  if (!id) return text_('Race Day Points relay is running. Add ?r= and a live-timing race number.');

  var cache = CacheService.getScriptCache(), key = 'race' + id, hit = cache.get(key);
  if (hit) return text_(hit);

  var res = UrlFetchApp.fetch('https://www.live-timing.com/includes/aj_race.php?r=' + id + '&&m=1&u=0',
    { muteHttpExceptions: true, followRedirects: true });
  var body = res.getContentText();
  var end = body.indexOf('|endC|');            // drop the photo list after the results
  if (end > 0) body = body.slice(0, end) + '|endC|~';
  if (res.getResponseCode() === 200 && body.indexOf('hID=') >= 0 && body.length < 90000) cache.put(key, body, 20);
  return text_(body);
}

function text_(s) {
  return ContentService.createTextOutput(s).setMimeType(ContentService.MimeType.TEXT);
}
