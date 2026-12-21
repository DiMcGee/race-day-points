# Race Day Points

FIS scores, race penalties and next-list estimates for alpine ski racers, live during the race.

Made by Mama McGee for racers, parents and anyone who's ever been asked "what did I score?" and didn't know how to answer.

**Open it:** https://dimcgee.github.io/race-day-points/

## What it does

- Works out the race penalty and every racer's FIS score from live-timing.com results, following the FIS Alpine Points Rules 2026/27.
- Tap a racer for a scorecard that explains the score and projects their next FIS points list with the FIS averaging rules.
- During a race, racers still to run 2 get an estimated score (marked ≈) and the run 2 time they need to pull their list down.
- Pick your club to flag its racers. A link like `https://dimcgee.github.io/race-day-points/?club=SNOWV` opens with that club picked.

## Adding or updating a race

Tap **+ Add a race**, paste the live-timing link, open the results data, copy it and paste it back. During a race, tap **Update** and paste again for the latest.

## Live updates on race day

Live timing doesn't let other websites read its results, so updates are copy and paste by default. `relay/Code.gs` is a small Google Apps Script relay that lets the page refresh itself every 30 seconds. Setup steps are at the top of that file. Paste the relay's link into the page under **Live updates on race day**.

Next-list numbers are estimates until FIS publishes the list. Results are unofficial until FIS posts them.
