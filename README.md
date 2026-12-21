# Race Day Points

FIS scores, race penalties and next-list estimates for alpine ski racers, live during the race.

Made by Mama McGee for racers, parents and anyone who's ever been asked "what did I score?" and didn't know how to answer.

**Open it:** https://racedaypoints.ca

## What it does

- Works out the race penalty and every racer's FIS score from live-timing.com results, following the FIS Alpine Points Rules 2026/27.
- Tap a racer for a scorecard that explains the score and projects their next FIS points list with the FIS averaging rules.
- During a race, racers still to run 2 get an estimated score (marked ≈) and the run 2 time they need to pull their list down.
- Pick your club to flag its racers. A link like `https://racedaypoints.ca/?club=SNOWV` opens with that club picked.

## Adding or updating a race

Tap **+ Add a race**, paste the live-timing link, open the results data, copy it and paste it back. During a race, tap **Update** and paste again for the latest.

## Live updates on race day

The **Live timing** workflow (`.github/workflows/live-timing.yml`, running `relay/live.mjs`) keeps the site current during races:

- Every minute it pulls live-timing.com's results for each race in `live.txt` and saves them to `feeds/`.
- It publishes about every 6 minutes, since GitHub Pages rebuilds a site about 10 times an hour at most. Open pages check for new results every 30 seconds.
- A start list added ahead of time in `races.txt` with `placeholder=1` gets its live-timing race number found automatically on race day.
- It runs every 20 minutes during the day and stops within seconds when nothing is racing. Finished races drop off `live.txt` the next day.
- To switch it off: **Actions** tab › **Live timing** › **⋯** › **Disable workflow**.

`relay/Code.gs` is an older option: a Google Apps Script relay that refreshes one phone every 30 seconds. Setup steps are at the top of that file.

Next-list numbers are estimates until FIS publishes the list. Results are unofficial until FIS posts them.
