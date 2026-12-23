# Race Day Points

FIS scores, race penalties and next-list estimates for alpine ski racers, live during the race.

Made by Mama McGee for racers, parents and anyone who's ever been asked "what did I score?" and didn't know how to answer.

**Open it:** https://racedaypoints.ca

## What it does

- Works out the race penalty and every racer's FIS score from live-timing.com results, following the FIS Alpine Points Rules 2026/27.
- Tap a racer for a scorecard that explains the score and projects their next FIS points list with the FIS averaging rules, from that racer's FIS season record (see "Racer records from FIS").
- During a race, racers still to run 2 get an estimated score (marked ≈) and the run 2 time they need to pull their list down.
- Race stats for each race, opening with the race story: the winning margin and a strip of the top 30 by time behind (your racers in red), how the podium was built run by run (run 1, run 2, final), the fastest run each way and the biggest mover. Then how many beat their FIS points and by how much, the field in one bar (finished, out in run 1, out in run 2, DNS, still to run), and what one second behind the winner costs. Mid-race the margin and strip include pace estimates (hollow dots), and the podium waits for the race to end (`raceStory` in `calc.js`).
- Places gained or lost since run 1 (▲ blue, ▼ red) under each racer's place once both runs are in, in class when a class is picked.
- Total, Run 1 and Run 2 views of a two-run race: a run view sorts by that run's time with run places and gaps to the fastest. Points stay with the total.
- Pick your club to flag its racers. A link like `https://racedaypoints.ca/?club=SNOWV` opens with that club picked.
- Follow a racer from their card. **Your racers** at the top shows each one's day and their season, event by event (the FIS list in use now, and the next one estimated), a star marks them on every list, and their card adds a season table across events. Share on the card gives a link like `https://racedaypoints.ca/?follow=6101342` (FIS code) that opens following them. Follows stay on that phone.
- Each racer's line starts with their nation's flag, then their club and, for Canadians, their province: the provincial association in Alpine Canada's race entry files (`ptso.txt`, matched by FIS code; AASA Alberta, BCA BC, AOA Ontario, SQA Quebec). To add racers, paste a new entry file's rows into `ptso.txt` (FIS code|PTSO|club); the racer update carries them into `athletes.json`. The racer update reads Alpine Canada's event list (api.alpinepoints.ca) every day and adds the racers from each FIS event's entry file to `ptso.txt` by itself (`node relay/athletes.mjs entries` does just that part). US racers show their club's state, and every racer card shows the racer's nation written out beside their flag, and the club's full name and where it is, from `club-names.txt`: a club that isn't in that checked list shows its code alone. Racers with no Canadian provincial association on file, such as racers from other countries, show the province or state their club races in (the last column of `club-names.txt`). A racer whose own club isn't the one live timing lists them under goes in `home-clubs.txt` (FIS code, club code, and where that came from, such as their FIS profile): their card shows the home club, and a US racer takes its state. Open pages fetch `athletes.json`, `club-names.txt` and `home-clubs.txt` again every 15 minutes (and when they come back on screen), so new racer records and club names show up without a reload.

## Adding or updating a race

Tap **+ Add a race**, paste the live-timing link, open the results data, copy it and paste it back. During a race, tap **Update** and paste again for the latest.

## Before each race weekend

Nothing to do. Every run, the bot reads FIS's calendar (`relay/calendar.mjs`) and adds each FIS race in the next 10 days at an Alberta or BC venue to `races.txt` as an expected race, with its FIS race id, codex and level. Training runs, World Cups and children's races are left out. To follow another hill, add FIS's name for it to `VENUES` in `relay/calendar.mjs`.

On race day the bot finds each expected race on live timing by date, event, women/men and hill (two slaloms on one day need two finds), and the rest of its event takes live timing's name so the site keeps it together. When a race is done, its results go into `races.txt` in its place, and follow live timing's corrections until it's official. A race that never shows up on live timing (Vola, FIS live) is built from FIS's official results instead. Other timing sites: Alpine Canada's live-timing page links to FIS's live results and live timing, Split Second's live-timing.com and MEC Timing's live-timing.ca. In December 2026 MEC Timing had only timed ski cross (no alpine races, and no nations or FIS points on its pages), and Alpine Canada's alpine NorAm used live-timing.com, so there's no MEC reader yet. Build one, against a real alpine race, if one ever appears there.

A Claude scheduled task starts the bot every morning at about 6:50 AM Alberta time. If it ever doesn't: **Actions** tab › **Live timing** › **Run workflow**, from a phone browser too.

## Live updates on race day

The **Live timing** workflow (`.github/workflows/live-timing.yml`, running `relay/live.mjs`) keeps the site current during races:

- Every minute it pulls live-timing.com's results for each race in `live.txt` and saves them to `feeds/`.
- With **Settings › Pages › Source** set to **GitHub Actions**, it pulls every 30 seconds, publishes every minute and starts the **Publish site** workflow (`.github/workflows/pages.yml`) after each push, since its own pushes can't start workflows. With the source set to a branch, it publishes about every 6 minutes instead (GitHub rebuilds a site about 10 times an hour at most). It checks which every 2 minutes, so the switch takes effect mid-race.
- Open pages check for new results every 30 seconds and count down to the next update, using the pace the bot writes into `feeds/index.txt`.
- A start list added ahead of time in `races.txt` with `placeholder=1` gets its live-timing race number found automatically on race day.
- If live timing deletes a race and re-makes it under a new number (it happened on Dec 21), the bot drops the old number after three tries and finds the new one by date, event, women/men and hill.
- Once started, it keeps itself going past GitHub's 6-hour limit while racing, and stops about 45 minutes after the last racer finishes (live timing can pause that long mid-race). Finished races drop off `live.txt` the next day.
- **Starting it.** The workflow asks GitHub to start it every 20 minutes during the day, but GitHub's timer is best effort and gives brand-new repositories the lowest priority: as of Dec 21, 2026 it had never fired here. Until it does, start the bot on race morning (see below). A push that changes `live.txt` also starts it.
- `live.txt` merges line by line (`.gitattributes`), so the bot's edits and a person's never overwrite each other.
- To switch it off: **Actions** tab › **Live timing** › **⋯** › **Disable workflow**.

## How open pages get new code

People leave the page open for hours (the home-screen app especially), and an open page never reloads itself for new results, only for new code. When Pages publishes with GitHub Actions, the Publish site workflow stamps a version (a fingerprint of `index.html` + `calc.js`) into the page and into `version.txt`. An open page checks `version.txt` every couple of minutes: if the page's code changed, it shows a Reload bar, and loads the new code by itself the next time it comes back on screen. Nothing to do by hand. A copy published straight from the branch isn't stamped, so it skips the check.

On a weak connection (busy resort Wi-Fi), the page gives up on a request after 15 seconds and tries again on the next round, and the live strip says "can't connect, trying again" until a request gets through. A Wi-Fi sign-in page answering in the site's place counts as no connection, so what's loaded stays put.

## Official results from FIS

From 6 PM on race day, the bot checks FIS for each unofficial race at the start of every run (`relay/official.mjs`). When FIS has posted the official results and every finisher's time and FIS points match this site's, the race is marked official (`status=official`, `fis=` the FIS race id) and the page links to FIS. If anything differs, nothing changes and the differences go to the run's log. The FIS race id is found from another race of the same event that already has one, and the start list's codex confirms it.

To check any day: **Actions** › **Official results** › **Run workflow**. Put a race number in the box to only compare that race with FIS and see what it found.

The match is recorded on the race in `races.txt`: `confirmed=<date>` when every finisher matched, or `fisdiff=<date> <matching>/<FIS finishers>` while some don't (the race stays unofficial until a person sorts it out). The page's **Built on the numbers. Checked against FIS.** card counts these, together with the daily list check from the racer update (`listCheck` in `athletes.json`: every racer's FIS record has to rebuild the exact list points they raced on). Nothing on the card is typed in: every number comes from a check the bots ran.

## Adding a race from FIS (any timing system)

For a FIS race that isn't on live-timing.com (timed with Vola, shown on FIS live results, or no live timing), add its FIS results link to `fis.txt`. Once FIS's points are valid, the bot (or **Actions** › **Official results** › **Run workflow**) builds the race from FIS's official results: bib, name, nation, run times and statuses, with FIS's own penalty (`penalty=` in `races.txt`, shown as "from FIS's official results"). It's only added if every finisher's FIS points come out the same as FIS's. FIS's results page has no clubs, classes or list points: clubs come from live timing (see Clubs, levels and points below) and classes from birth year, but list points aren't known, so those races have no next-list estimates.

To preview one without changing anything: run **Official results** with `fis:<FIS race id>` in the box.

## Clubs, levels and points

- Every race carries each racer's club. Live timing lists them; races built from FIS's results (which have none) take each racer's club from live timing, and their class from birth year, the same way live timing assigns it. The bot keeps `clubs.txt`, every racer's club as live timing last listed it, so clubs stay after older races are cleared.
- When a race's start list is loaded from its PDF and live timing has different list points for a racer (same bib and name), the start list's points win, live and once saved. On Dec 21 live timing had the wrong points for five racers.
- Live races use the level from their FIS calendar entry (Challenge League, Entry League...), so the minimum penalty is right while racing, not just once the race is saved.

## Racer records from FIS

Next-list estimates need more than a racer's current list points: they need the base list points and every result this season, including races at hills the site doesn't cover. `relay/athletes.mjs` reads them from each racer's FIS profile into `athletes.json`:

- Each racer is matched to their FIS profile through FIS's official results of the site's races (same bib, same name), or FIS's athlete search for racers not yet in one.
- Season results come from the profile's results for the season; base list points from its "Base List 2027" row (no row means a first FIS season: none). The base list never changes during a season, so it's read once per racer.
- Results from races the site scores itself are left out, because the page adds those itself (and its own number can differ from FIS's until the race is official).
- Racers in the site's races in the last 10 days are read every day, everyone else weekly. FIS pages are read one per second.
- `tests/athletes-key.json` holds five racers checked by hand. Every update reads them first; if FIS no longer gives exactly those results and base list points, nothing is written. If more than a fifth of profiles can't be read, or any record wouldn't work on the page, nothing is written either.

The Live timing bot starts the **Racer profiles** workflow when a run ends with nothing left racing (after racing on race days, early morning otherwise). Run it by hand from Actions > Racer profiles: `full` (the default) updates the file, `preview 60` does everything but write for 60 racers, `check` compares FIS with the answer key. A record checked against FIS beats one typed into a scorecard on a phone.

## The maths check

`tests/check.mjs` recomputes every race FIS has confirmed and compares each penalty and finisher's FIS points with the answer key in `tests/expected.json`, and makes sure the page's script compiles. The **Publish site** workflow runs it whenever the page's code (`index.html`, `calc.js`) has changed, and doesn't publish if anything is off, so the site stays on the last good version. Races join the answer key by themselves when they're marked official. Run it by hand with `node tests/check.mjs`.

## After an event

1. Save each race's final results into `races.txt` (in place of any `placeholder=1` start list), so the site no longer depends on its live feed.
2. When FIS posts the official results, check a few scores and set `status=official` and `fis=<FIS race id>`. Official races skip their live feed.

Next-list numbers are estimates until FIS publishes the list. Results are unofficial until FIS posts them.
