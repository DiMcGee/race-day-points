/* Race Day Points - calculation engine.
   Checked against FIS's official results by tests/check.mjs before any change to this file is published.
   FIS Alpine Points Rules 2026/27: race points P = (Tx/To - 1) x F,
   penalty = (A + B - C) / 10, plus the category adder, then the level minimum.
   All points are kept in integer hundredths to avoid rounding drift. */
(function (root) {
  'use strict';

  var DISCIPLINES = [
    { test: /giant/i, code: 'GS', name: 'Giant Slalom', F: 1010, max: 220 },
    { test: /super/i, code: 'SG', name: 'Super G', F: 1190, max: 270 },
    { test: /down/i, code: 'DH', name: 'Downhill', F: 1250, max: 330 },
    { test: /comb/i, code: 'AC', name: 'Alpine Combined', F: 1360, max: 270 },
    { test: /slalom/i, code: 'SL', name: 'Slalom', F: 730, max: 165 }
  ];

  // Race levels from the 25th FIS points list 2026/27 cover page
  var LEVELS = [
    { id: 'L3', label: 'FIS / NJR / UNI', sub: 'Level 3', min: 23, adder: 8 },
    { id: 'L2', label: 'National Champs', sub: 'Level 2', min: 20, adder: 8 },
    { id: 'L3C', label: 'Challenge League (CIT)', sub: 'Level 3', min: 40, adder: 8 },
    { id: 'L4', label: 'Entry League (ENL)', sub: 'Level 4', min: 60, adder: 8 },
    { id: 'L1', label: 'NorAm / Europa Cup', sub: 'Level 1', min: 15, adder: 0 }
  ];

  var WC_SCALE = [100, 80, 60, 50, 45, 40, 36, 32, 29, 26, 24, 22, 20, 18, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1];

  function disc(event) {
    for (var i = 0; i < DISCIPLINES.length; i++) if (DISCIPLINES[i].test.test(event || '')) return DISCIPLINES[i];
    return DISCIPLINES[0];
  }

  function parseTime(s) {
    var m = /^\s*(?:(\d+):)?(\d{1,2})\.(\d{2})\s*$/.exec(s || '');
    if (!m) return null;
    return ((+m[1] || 0) * 60 + +m[2]) * 100 + +m[3];
  }

  function fmtTime(h) {
    if (h == null) return '';
    var m = Math.floor(h / 6000), cs = h % 6000;
    var s = Math.floor(cs / 100), c = cs % 100;
    return (m ? m + ':' + (s < 10 ? '0' : '') : '') + s + '.' + (c < 10 ? '0' : '') + c;
  }

  function fmtPts(h) {
    if (h == null) return '';
    var neg = h < 0; h = Math.abs(h);
    var w = Math.floor(h / 100), c = h % 100;
    return (neg ? '-' : '') + w + '.' + (c < 10 ? '0' : '') + c;
  }

  // A run is a time, an out status (DNS, DNF, DSQ...), or blank = still to come during a live race.
  function run(v) {
    var str = String(v == null ? '' : v).trim();
    var t = parseTime(str);
    if (t != null) return { t: t, s: '' };
    var s = str.toUpperCase().replace(/[^A-Z]/g, '');
    return s ? { t: null, s: s } : { t: null, s: '', wait: true };
  }
  var WAIT = function () { return { t: null, s: '', wait: true }; };

  function racer(o) {
    var fp = parseInt(o.fp, 10);
    return {
      bib: o.bib, name: o.name, nat: o.nat || '', club: o.club || '', cls: o.cls || '',
      fp: isFinite(fp) && fp > 0 && fp < 99900 ? fp : null,
      r1: run(o.r1), r2: run(o.r2),
      tt: o.tt ? parseTime(o.tt) : null,
      ms: o.ms ? (parseFloat(o.ms) + 1e9) * 1000 : 0
    };
  }

  // Live timing lists everyone who hasn't run yet as DNS, the same code as a real DNS.
  // Work out where the race is, then mark who is still to come:
  //   run 1: racers start in bib order, so a DNS after the last bib with a result is still to come.
  //   run 2: the top `flip` from run 1 start in reverse order, then the rest by run-1 time.
  // A race is treated as over once the feed has been quiet for 45 minutes in a run,
  // or 6 hours between runs.
  var QUIET_RUN = 45 * 60 * 1000, QUIET_GAP = 6 * 3600 * 1000;
  function liveState(race) {
    var rs = race.racers, D = disc(race.event), twoRuns = D.code !== 'SG' && D.code !== 'DH';
    var out1 = function (r) { return r.r1.t != null || (r.r1.s && r.r1.s !== 'DNS'); };
    var out2 = function (r) { return r.r2.t != null || (r.r2.s && r.r2.s !== 'DNS'); };
    var last = 0; rs.forEach(function (r) { if (r.ms > last) last = r.ms; });
    var quiet = race.srv && last ? race.srv - last : Infinity;
    var any1 = rs.some(out1), any2 = rs.some(out2), state;
    if (!any1) state = 'pre';
    else if (!any2) state = quiet < QUIET_RUN ? 'run1' : twoRuns && quiet < QUIET_GAP ? 'between' : 'done';
    else state = quiet < QUIET_RUN ? 'run2' : 'done';
    race.state = state; race.updated = last || null;
    race.runs = twoRuns && !(state === 'done' && !any2) ? 2 : 1;
    if (state === 'done') return race;

    if (state === 'pre') rs.forEach(function (r) { r.r1 = WAIT(); r.r2 = WAIT(); });
    if (state === 'run1') {
      var lastBib = 0;
      rs.forEach(function (r) { if (out1(r) && +r.bib > lastBib) lastBib = +r.bib; });
      rs.forEach(function (r) { if (!out1(r) && (!+r.bib || +r.bib > lastBib)) r.r1 = WAIT(); });
    }
    if (race.runs === 2 && state !== 'run2' && state !== 'pre') {
      rs.forEach(function (r) { if ((r.r1.t != null || r.r1.wait) && !out2(r)) r.r2 = WAIT(); });
    }
    if (state === 'run2') {
      var ranked = rs.filter(function (r) { return r.r1.t != null; })
        .sort(function (a, b) { return a.r1.t - b.r1.t || (+a.bib - +b.bib); });
      var n = Math.min(race.flip > 0 ? race.flip : 30, ranked.length);
      var order = ranked.slice(0, n).reverse().concat(ranked.slice(n)), lastPos = -1;
      order.forEach(function (r, i) { if (out2(r)) lastPos = i; });
      order.forEach(function (r, i) { if (i > lastPos && !out2(r)) r.r2 = WAIT(); });
    }
    // A racer live timing shows "On Course" hasn't finished yet: score them like anyone still to come (still to
    // run, or estimated from run 1) and remember they're on course.
    rs.forEach(function (r) {
      if (r.r1.s === 'ONCOURSE') { r.r1 = WAIT(); r.r1.oc = true; }
      if (r.r2.s === 'ONCOURSE') { r.r2 = WAIT(); r.r2.oc = true; }
    });
    return race;
  }

  // Parse the compact seed file
  function parseSeed(text) {
    var races = [], cur = null;
    String(text).split(/\r?\n/).forEach(function (line) {
      line = line.trim();
      if (!line || line[0] === '#') return;
      if (line.indexOf('@race') === 0) {
        cur = { id: line.split(/\s+/)[1], runs: 2, racers: [], source: 'seed' };
        races.push(cur); return;
      }
      if (!cur) return;
      var eq = line.indexOf('=');
      if (line.indexOf('|') < 0 && eq > 0) { cur[line.slice(0, eq)] = line.slice(eq + 1); return; }
      var p = line.split('|');
      cur.racers.push(racer({ bib: p[0], name: p[1], nat: p[2], club: p[3], cls: p[4], fp: p[5], r1: p[6], r2: p[7], tt: p[8] }));
    });
    return races;
  }

  // Parse what live-timing.com returns for a race (the raw results feed)
  function parseLiveTiming(raw) {
    var race = { id: '', runs: 2, racers: [], source: 'paste' }, cur = null;
    var toks = String(raw).replace(/^\s*["']|["']\s*$/g, '').split('|');
    function val(t) { return t.slice(t.indexOf('=') + 1); }
    // First token: 1=1=<server time, seconds after 2001-09-09>=N=<second-run flip>
    var h0 = toks[0].trim().split('=');
    if (h0.length >= 3 && isFinite(parseFloat(h0[2]))) race.srv = (parseFloat(h0[2]) + 1e9) * 1000;
    if (h0[3] === 'N') race.flip = parseInt(h0[4], 10) || 30;
    for (var i = 0; i < toks.length; i++) {
      var t = toks[i].trim(), k = t.slice(0, t.indexOf('=') + 1);
      if (t === 'endC') break;
      if (k === 'hN=') { var n = val(t); race.name = /^[A-Z]=/.test(n) ? n.slice(2) : n; }
      else if (k === 'hT=') { var e = val(t).split('='); race.event = e[0]; race.gender = e[1] || ''; }
      else if (k === 'hC=') race.region = val(t).split('=').join(' - ');
      else if (k === 'hR=') race.resort = val(t);
      else if (k === 'hST=') race.start = val(t);
      else if (k === 'hID=') race.id = val(t);
      else if (k === 'hNR=') race.hnr = parseInt(val(t), 10) || 0;
      else if (k === 'b=') { cur = { bib: val(t) }; race.racers.push(cur); }
      else if (cur) {
        var v = val(t);
        if (k === 'm=') cur.name = v;
        else if (k === 'ms=') cur.ms = v;
        else if (k === 't=') cur.nat = v;
        else if (k === 'c=') cur.club = v;
        else if (k === 's=') cur.cls = v;
        else if (k === 'fp=') cur.fp = v;
        else if (k === 'r1=') cur.r1 = v.split('=')[0];
        else if (k === 'r2=') cur.r2 = v.split('=')[0];
        else if (k === 'tt=') cur.tt = v;
      }
    }
    race.racers = race.racers.filter(function (r) { return r.name; }).map(racer);
    liveState(race);
    if (race.runs === 1) race.racers.forEach(function (r) { r.r2 = { t: 0, s: '' }; });
    return race;
  }

  function raceDate(race) {
    var m = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(race.start || '');
    if (!m) return { key: race.start || '', label: race.start || '', short: '' };
    var d = new Date(Date.UTC(+m[3], +m[1] - 1, +m[2]));
    var days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    var mons = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return {
      key: m[3] + '-' + (m[1].length < 2 ? '0' : '') + m[1] + '-' + (m[2].length < 2 ? '0' : '') + m[2],
      label: days[d.getUTCDay()] + ' ' + mons[+m[1] - 1] + ' ' + +m[2],
      short: mons[+m[1] - 1] + ' ' + +m[2]
    };
  }

  function statusOrder(r) {
    if (r.est != null) return 0;           // finished, or projected while run 2 is still to come
    if (r.wait1) return 1;                 // still to run 1
    if (r.r1.t != null) return 2;          // finished run 1, out in run 2
    if (r.r1.s === 'DNS') return 4;
    return 3;                              // out in run 1
  }

  function compute(race, level) {
    level = level || LEVELS[0];
    var D = disc(race.event), F = D.F, maxH = D.max * 100;
    var rows = race.racers.map(function (r) {
      var o = Object.assign({}, r);
      o.started = !(r.r1.t == null && (r.r1.s === 'DNS' || r.r1.s === 'NPS'));
      o.wait1 = !!r.r1.wait;
      o.wait2 = r.r1.t != null && !!r.r2.wait;
      o.total = r.r1.t != null && r.r2.t != null ? r.r1.t + r.r2.t : null;
      return o;
    });
    // Live race: project run 2 for racers still to go at the run 2 pace so far, the median of run 2 ÷ run 1
    // among racers with both runs in, from the first one down (run 2 can run 10% faster or slower than run 1).
    // Until 3 are in, the pace is held between 0.85 and 1.15 so one odd run can't swing everyone far.
    // Replaying Panorama's run 2s, this halved how far the first finishers sat from their final place.
    var live = rows.some(function (r) { return r.wait1 || r.wait2; });
    var ratios = rows.filter(function (r) { return r.total != null && r.r2.t > 0; })
      .map(function (r) { return r.r2.t / r.r1.t; }).sort(function (a, b) { return a - b; });
    var m = ratios.length, k = m ? (m % 2 ? ratios[(m - 1) / 2] : (ratios[m / 2 - 1] + ratios[m / 2]) / 2) : 1;
    if (m && m < 3) k = Math.min(1.15, Math.max(0.85, k));
    rows.forEach(function (r) {
      r.proj = r.wait2 ? r.r1.t + Math.round(r.r1.t * k) : null;
      r.est = r.total != null ? r.total : r.proj;
      r.projected = r.total == null && r.proj != null;
    });
    var fin = rows.filter(function (r) { return r.est != null; })
      .sort(function (a, b) { return a.est - b.est || (+a.bib - +b.bib); });
    var To = fin.length ? fin[0].est : null;
    fin.forEach(function (r, i) {
      r.rank = i && r.est === fin[i - 1].est ? fin[i - 1].rank : i + 1;
      r.behind = r.est - To;
      r.rp = Math.round((r.est / To - 1) * F * 100);
    });
    var byCls = {};
    fin.forEach(function (r) {
      var list = byCls[r.cls] || (byCls[r.cls] = []);
      r.clsRank = list.length && list[list.length - 1].est === r.est ? list[list.length - 1].clsRank : list.length + 1;
      list.push(r);
    });
    // Places in each run by that run's time (ties share a place), overall and in class, and places gained or
    // lost from run 1 to now. Only racers with both runs in get a move: estimates don't.
    function placeBy(list, key, field) {
      var have = list.filter(function (r) { return r[key].t != null; }).sort(function (a, b) { return a[key].t - b[key].t; });
      have.forEach(function (r, i) { r[field] = i && r[key].t === have[i - 1][key].t ? have[i - 1][field] : i + 1; });
    }
    var twoRuns = race.runs !== 1, clsAll = {};
    rows.forEach(function (r) { (clsAll[r.cls] = clsAll[r.cls] || []).push(r); });
    placeBy(rows, 'r1', 'r1Rank');
    if (twoRuns) placeBy(rows, 'r2', 'r2Rank');
    Object.keys(clsAll).forEach(function (c) { placeBy(clsAll[c], 'r1', 'r1ClsRank'); if (twoRuns) placeBy(clsAll[c], 'r2', 'r2ClsRank'); });
    rows.forEach(function (r) {
      r.move = twoRuns && r.total != null && r.r1Rank ? r.r1Rank - r.rank : null;
      r.clsMove = twoRuns && r.total != null && r.r1ClsRank ? r.r1ClsRank - r.clsRank : null;
    });

    function pts(r) { return r.fp == null ? maxH : Math.min(r.fp, maxH); }
    var Alist = fin.filter(function (r) { return r.rank <= 10; })
      .sort(function (a, b) { return pts(a) - pts(b) || b.rp - a.rp; }).slice(0, 5);
    var Blist = rows.filter(function (r) { return r.started; })
      .sort(function (a, b) { return pts(a) - pts(b); }).slice(0, 5);
    var A = 0, B = 0, C = 0;
    Alist.forEach(function (r) { A += pts(r); C += Math.min(r.rp, maxH); });
    Blist.forEach(function (r) { B += pts(r); });
    A += (5 - Alist.length) * maxH; B += (5 - Blist.length) * maxH;
    var calc = Math.round((A + B - C) / 10);
    var minH = level.min * 100, minNote = '';
    var pointed = Alist.filter(function (r) { return r.fp != null; }).length;
    if (pointed < 3) { minH = Math.max(minH, 2 * maxH); minNote = 'Fewer than 3 racers with FIS points in the top-10 five, so the minimum is double the maximum value.'; }
    var withAdder = calc + level.adder * 100;
    var applied = Math.max(withAdder, minH);
    // A race added from FIS's official results has no list points to work from: it carries FIS's own penalty.
    var given = race.penalty != null && race.penalty !== '' ? parsePts(String(race.penalty)) : null;
    if (given != null) applied = given;

    fin.forEach(function (r) {
      r.result = r.rp + applied;
      r.delta = r.fp != null ? r.result - r.fp : null;
    });
    rows.sort(function (a, b) {
      var s = statusOrder(a) - statusOrder(b);
      if (s) return s;
      if (a.est != null) return a.est - b.est || (+a.bib - +b.bib);
      if (a.r1.t != null && b.r1.t != null) return a.r1.t - b.r1.t;
      return +a.bib - +b.bib;
    });
    return {
      race: race, disc: D, F: F, maxH: maxH, To: To, level: level,
      A: A, B: B, C: C, Alist: Alist, Blist: Blist,
      calc: calc, adder: level.adder * 100, withAdder: withAdder, min: minH, applied: applied,
      minApplied: given == null && applied > withAdder, minNote: minNote, given: given != null,
      rows: rows, ranked: fin.length, finishers: fin.filter(function (r) { return !r.projected; }).length,
      starters: rows.filter(function (r) { return r.started; }).length,
      live: live, state: live ? (race.state || 'run2') : 'done', pace: k, paceFrom: m,
      waiting1: rows.filter(function (r) { return r.wait1; }).length,
      waiting2: rows.filter(function (r) { return r.wait2; }).length,
      classes: Object.keys(byCls).sort()
    };
  }

  // Race-wide numbers that put a score in context (the Race stats card). Racers still to run aren't
  // counted yet. Points are in hundredths. Each second behind the winner adds F / winner's time.
  function raceStats(R) {
    var pointed = R.rows.filter(function (r) { return r.started && r.fp != null; });   // every starter with points (first-timers have none to beat)
    var beat = pointed.filter(function (r) { return r.result != null && r.delta < 0; }); // mid-race this includes racers on pace (≈)
    var margins = beat.map(function (r) { return -r.delta; }).sort(function (a, b) { return a - b; });
    var n = margins.length;
    return {
      pointed: pointed.length, beat: n, estimated: beat.some(function (r) { return r.projected; }),
      median: n ? (n % 2 ? margins[(n - 1) / 2] : Math.round((margins[n / 2 - 1] + margins[n / 2]) / 2)) : null,
      starters: R.starters,
      out: R.rows.filter(function (r) { return r.started && !r.wait1 && !r.wait2 && r.total == null; }).length,   // DNF, DSQ or no run 2
      perSecond: R.To ? Math.round(R.F * 10000 / R.To) : null
    };
  }

  // The race told in a few numbers (the Race stats card): the margin at the top and how close the field is,
  // how the podium was built run by run, how the field ended up, the fastest run each way and the biggest mover.
  // Mid-race the margin and gaps include estimates (≈); the podium waits for the race to end.
  function raceStory(R) {
    var rows = R.rows, two = R.race.runs !== 1;
    var ranked = rows.filter(function (r) { return r.est != null; }).sort(function (a, b) { return a.rank - b.rank || a.est - b.est; });
    var lead = ranked[0] || null, next = ranked[1] || null;
    function fastest(key) {
      var have = rows.filter(function (r) { return r[key].t != null; }).sort(function (a, b) { return a[key].t - b[key].t || (+a.bib - +b.bib); });
      return have.length ? { r: have[0], t: have[0][key].t, by: have.length > 1 ? have[1][key].t - have[0][key].t : null } : null;
    }
    function n(f) { return rows.filter(f).length; }
    var movers = rows.filter(function (r) { return r.move > 0; }).sort(function (a, b) { return b.move - a.move || a.rank - b.rank; });
    return {
      lead: lead, margin: lead && next ? next.est - lead.est : null,
      est: !!(lead && (lead.projected || (next && next.projected))),
      ranked: ranked,
      podium: !R.live && two ? ranked.filter(function (r) { return r.total != null; }).slice(0, 3) : [],
      fast1: fastest('r1'), fast2: two ? fastest('r2') : null,
      mover: movers[0] || null, two: two,
      field: {
        finished: n(function (r) { return r.total != null; }),
        out1: n(function (r) { return r.started && !r.wait1 && r.r1.t == null; }),
        out2: n(function (r) { return r.r1.t != null && !r.wait2 && r.r2.t == null && r.r2.s !== 'DNS'; }),
        dns2: n(function (r) { return r.r1.t != null && !r.wait2 && r.r2.t == null && r.r2.s === 'DNS'; }),
        dns1: n(function (r) { return !r.started; }),
        toCome: n(function (r) { return r.wait1 || r.wait2; }),
        total: rows.length
      }
    };
  }

  // Slowest run 2 (hundredths) that keeps this race's score at or under maxScore, using the
  // leader's time and the penalty so far. Both can still move until the race ends.
  // Returns null when no run 2 can get there (the penalty alone is too high).
  function run2Need(res, r, maxScore) {
    if (r.r1.t == null || res.To == null || maxScore == null) return null;
    var rpMax = maxScore - res.applied, F100 = res.F * 100;
    if (rpMax < 0) return null;
    var rp = function (tx) { return Math.round((tx / res.To - 1) * F100); };
    var tx = Math.ceil(res.To * (1 + (rpMax + 0.5) / F100));
    while (tx > res.To && rp(tx) > rpMax) tx--;
    var need = tx - r.r1.t;
    return need > 0 ? need : null;
  }

  function key(r) { return (r.name || '').toUpperCase().replace(/\s+/g, ' ').trim() + '|' + r.nat; }

  // Series standings: cup points per day from a points scale, overall or within class
  function standings(results, scale, byClass, keep) {
    var map = {};
    results.forEach(function (res, di) {
      res.rows.forEach(function (r) {
        var k = key(r), s = map[k];
        if (!s) s = map[k] = { name: r.name, club: r.club, cls: r.cls, nat: r.nat, fp: r.fp, days: [], total: 0, best: null, races: 0 };
        var place = r.est != null ? (byClass ? r.clsRank : r.rank) : null;
        var cup = place ? (scale[place - 1] || 0) : 0;
        s.days[di] = { place: place, rank: r.rank, clsRank: r.clsRank, cup: cup, result: r.result, est: !!r.projected,
          status: r.est != null ? '' : r.wait1 ? 'to run' : (r.r1.t != null ? r.r2.s : r.r1.s) };
        s.total += cup;
        s.races += r.started ? 1 : 0;
        if (r.result != null && (s.best == null || r.result < s.best)) s.best = r.result;
      });
    });
    var list = Object.keys(map).map(function (k) { return map[k]; });
    if (keep) list = list.filter(keep);
    list.sort(function (a, b) {
      return b.total - a.total || ((a.best == null ? 1e9 : a.best) - (b.best == null ? 1e9 : b.best)) || a.name.localeCompare(b.name);
    });
    list.forEach(function (s, i) { s.pos = i && s.total === list[i - 1].total && s.total > 0 ? list[i - 1].pos : i + 1; });
    return list;
  }

  // ---- FIS points lists ----------------------------------------------------
  // 2026/27 calendar from FIS: list 24 takes results to Sun Dec 6 2026, is published
  // Tue Dec 8 and is used Thu Dec 10 to Wed Dec 16. Every later list is one week on, to list 44.
  var DAY = 864e5, L24 = Date.UTC(2026, 11, 6);
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function ymd(t) { var d = new Date(t); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); }
  function dayT(key) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key || ''); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN; }
  function list(n) {
    var u = L24 + (n - 24) * 7 * DAY;
    return { n: n, until: ymd(u), published: ymd(u + 2 * DAY), from: ymd(u + 4 * DAY), to: ymd(u + 10 * DAY) };
  }
  function listForResult(key) {   // first list that includes a result from this day
    var t = dayT(key); if (!isFinite(t)) return null;
    var n = Math.max(24, Math.ceil((t - L24) / (7 * DAY)) + 24);
    return n <= 44 ? list(n) : null;
  }
  function listValidOn(key) {     // list in use on this day
    var t = dayT(key); if (!isFinite(t)) return null;
    var n = Math.floor((t - L24 - 4 * DAY) / (7 * DAY)) + 24;
    return n >= 24 && n <= 44 ? list(n) : null;
  }
  function seasonStart(key) { var y = +String(key).slice(0, 4), m = +String(key).slice(5, 7); return (m >= 7 ? y : y - 1) + '-07-01'; }
  function parsePts(s) {
    var m = /^\s*(\d{1,4})(?:[.,](\d{1,2}))?\s*$/.exec(String(s == null ? '' : s));
    return m ? +m[1] * 100 + (m[2] ? +(m[2] + '0').slice(0, 2) : 0) : null;
  }

  // Next FIS list for one event (FIS Points Rules 2026/27, art. 4.2.1.2 and 4.2.2).
  // bl: undefined = not known, null = no base list points, number = base list points (hundredths).
  // results: [{pts}] finishes this season in that event.
  // Highest whole-hundredth score x (from a start guess) with f(x) < cur, where f rises with x.
  function maxBelow(f, cur, x) {
    x = Math.max(0, Math.round(x));
    if (f(x) < cur) { while (f(x + 1) < cur) x++; return x; }
    while (x > 0 && f(x) >= cur) x--;
    return f(x) < cur ? x : null;
  }

  function project(code, bl, results) {
    var tech = code === 'SL' || code === 'GS', need = tech ? 3 : 2;
    var sorted = results.filter(function (r) { return r.pts != null; }).slice().sort(function (a, b) { return a.pts - b.pts; });
    var n = sorted.length, best = sorted.slice(0, need);
    var sum = function (l) { return l.reduce(function (s, r) { return s + r.pts; }, 0); };
    var avg = n >= need ? Math.round(sum(best) / need) : null;
    var out = { n: n, need: need, best: best, used: [], avg: avg, bl: bl, pts: null, how: '', target: null };
    if (bl === undefined) {
      if (n >= need) { out.pts = avg; out.used = best; out.how = 'avg-bl-unknown'; out.target = best[need - 1].pts; }
      else out.how = 'bl-unknown';
      return out;
    }
    if (bl !== null) {
      if (n >= need && avg < bl) { out.pts = avg; out.used = best; out.how = 'avg'; out.target = best[need - 1].pts; }
      else {
        out.pts = bl; out.how = n >= need ? 'bl-better' : 'bl-few';
        if (n >= need - 1) {
          var s = sum(sorted.slice(0, need - 1));
          out.target = maxBelow(function (x) { return Math.round((s + x) / need); }, bl, need * bl - s);
        }
      }
      return out;
    }
    if (n === 0) { out.how = 'none'; return out; }
    if (n >= need) { out.pts = avg; out.used = best; out.how = 'avg'; out.target = best[need - 1].pts; return out; }
    out.used = sorted;
    // FIS rounds once, at the end (checked against all 977 list points raced on at Panorama, Dec 2026);
    // step is the halfway number the scorecard shows.
    if (tech && n === 2) {
      var ab = sorted[0].pts + sorted[1].pts;
      out.step = Math.round(ab / 2);
      out.pts = Math.round(ab * 6 / 10); out.how = 'two';
      out.target = maxBelow(function (x) { return Math.round((ab + x) / 3); }, out.pts, ab * 8 / 10);
    } else if (tech) {
      var r1 = sorted[0].pts;
      out.step = Math.round(r1 * 12 / 10);
      out.pts = Math.round(r1 * 144 / 100); out.how = 'one';
      out.target = maxBelow(function (x) { return Math.round((r1 + x) * 6 / 10); }, out.pts, r1 * 14 / 10);
    } else {
      out.pts = Math.round(sorted[0].pts * 12 / 10); out.how = 'one-speed';
    }
    return out;
  }

  var api = {
    LEVELS: LEVELS, WC_SCALE: WC_SCALE, disc: disc, parseTime: parseTime, fmtTime: fmtTime, fmtPts: fmtPts,
    parseSeed: parseSeed, parseLiveTiming: parseLiveTiming, liveState: liveState, raceDate: raceDate, compute: compute, raceStats: raceStats, raceStory: raceStory, standings: standings, run2Need: run2Need,
    dayT: dayT, listForResult: listForResult, listValidOn: listValidOn, seasonStart: seasonStart, parsePts: parsePts, project: project
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RP = api;
})(this);
