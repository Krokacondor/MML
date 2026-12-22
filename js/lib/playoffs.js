// Standings order and playoff brackets. Shared by the site and the Dugout, so
// both read a season file the same way.
//
// A season with a bracket has "playoffs" in its file:
//   { "seeds": { "mk": [1 seed, 2 seed, 3 seed], "bk": [...] },
//     "rounds": { "wc": 1, "cc": 3, "ws": 5 },
//     "stadiums": { "mk-cc-2": { "stadium": "Mario Stadium", "time": "day" } } }
// In each conference the 2 and 3 seeds play the Wild Card, its winner meets the
// 1 seed in the Conference Championship, and the two champions meet in the
// World Series. "rounds" gives each round's length (best of). The higher seed
// is home in games 1, 3 and 5, the other team in games 2 and 4; in the World
// Series the higher seed is the champion with the better regular-season record.

export const ROUND_LENGTHS = { wc: 1, cc: 3, ws: 5 };
export const STAGES = ['wc', 'cc', 'ws'];
export const STAGE_NAMES = { wc: 'Wild Card', cc: 'Conference Championship', ws: 'World Series' };

const confShort = (conf) => String(conf?.name || '').replace(/\s+Conference$/i, '');
// "Mushroom Wild Card", "Bowser Conference Championship", "World Series".
export const roundName = (stage, conf) => (stage === 'ws' ? STAGE_NAMES.ws : `${confShort(conf)} ${STAGE_NAMES[stage]}`);

const decided = (g) => !g.notPlayed && g.away.score != null && g.home.score != null;
const regularGames = (games) => (games || []).filter((g) => g.type !== 'playoffs' && decided(g));

// Records from game results: Map of team id -> { w, l, t, rs, ra }.
export function records(games) {
  const out = new Map();
  const rec = (id) => out.get(id) || out.set(id, { w: 0, l: 0, t: 0, rs: 0, ra: 0 }).get(id);
  for (const g of games) {
    const a = rec(g.away.team);
    const h = rec(g.home.team);
    a.rs += g.away.score; a.ra += g.home.score;
    h.rs += g.home.score; h.ra += g.away.score;
    if (g.away.score > g.home.score) { a.w++; h.l++; } else if (g.home.score > g.away.score) { h.w++; a.l++; } else { a.t++; h.t++; }
  }
  return out;
}

// Standings order, best first. rows: [{ id, w, l, t, rs, ra }]. Teams level on
// wins over losses (then winning percentage) are split by their head-to-head
// record against each other, then run differential, then name.
export function rankRows(rows, games, nameOf = (id) => id) {
  const reg = regularGames(games);
  const pct = (r) => { const g = r.w + r.l + r.t; return g ? (r.w + r.t / 2) / g : 0; };
  const diff = (r) => r.rs - r.ra;
  const fallback = (a, b) => diff(b) - diff(a) || String(nameOf(a.id)).localeCompare(String(nameOf(b.id)));
  const tiebreak = (group) => {
    if (group.length < 2) return group;
    const ids = new Set(group.map((r) => r.id));
    const h2h = records(reg.filter((g) => ids.has(g.away.team) && ids.has(g.home.team) && g.away.team !== g.home.team));
    const hp = (r) => { const x = h2h.get(r.id); const n = x ? x.w + x.l + x.t : 0; return n ? (x.w + x.t / 2) / n : 0.5; };
    const vals = group.map(hp);
    if (vals.every((v) => v === vals[0])) return [...group].sort(fallback);
    // Each level of head-to-head is settled again among just its own teams.
    const levels = [...new Set(vals)].sort((a, b) => b - a);
    return levels.flatMap((v) => tiebreak(group.filter((r) => hp(r) === v)));
  };
  const sorted = [...rows].sort((a, b) => b.w - b.l - (a.w - a.l) || pct(b) - pct(a));
  const out = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i + 1;
    while (j < sorted.length && sorted[j].w - sorted[j].l === sorted[i].w - sorted[i].l && pct(sorted[j]) === pct(sorted[i])) j++;
    out.push(...tiebreak(sorted.slice(i, j)));
    i = j;
  }
  return out;
}

// Team ids in standings order, from a season's game records.
export function rankTeams(ids, games, nameOf) {
  const recs = records(regularGames(games));
  return rankRows(ids.map((id) => ({ id, ...(recs.get(id) || { w: 0, l: 0, t: 0, rs: 0, ra: 0 }) })), games, nameOf).map((r) => r.id);
}

// Conference seeds from the standings: { confId: [team ids, best first] }.
export function seedsFromStandings(teams, conferences, games, count = 3) {
  return Object.fromEntries(conferences.map((c) => [c.id, rankTeams(teams.filter((t) => t.conference === c.id).map((t) => t.id), games).slice(0, count)]));
}

const uniq = (list) => [...new Set(list)];

// The bracket of a season file (its playoffs, games and the league's
// conferences), or null when it has none. Every series:
//   { key: "mk-cc", stage, conf, round, best, need,
//     sides: [{ team, seed, conf, gate, mask }],   // drawn top to bottom
//     hi, lo,          // higher and lower seed, once both are known
//     games, wins, winner, loser, done,
//     slots: [{ n, id, game, home, away, stadium }],  // one per game the series can need
//     ids }            // every slot's id, for its spoiler eye
// A side's "gate" lists the slot ids of the series that decide it: who fills
// the side stays covered until those games are uncovered. Its "mask" is what
// shows meanwhile ("Wild Card Winner").
export function playoffBracket(file, { conferences = [], season = file.id } = {}) {
  const po = file.playoffs;
  if (!po?.seeds) return null;
  const len = { ...ROUND_LENGTHS, ...(po.rounds || {}) };
  const games = file.games || [];
  const confs = conferences.filter((c) => (po.seeds[c.id] || []).length >= 3);
  const series = [];
  // Game id -> { slot, series, gate, mask }
  const info = new Map();

  const make = (key, stage, conf, sides) => {
    const round = roundName(stage, conf);
    const best = Math.max(1, Number(len[stage]) || 1);
    const need = Math.floor(best / 2) + 1;
    const known = sides.every((s) => s.team);
    // The higher seed: the conference's order, or in the World Series the better record.
    let hi = null;
    let lo = null;
    if (stage === 'ws') {
      if (known) [hi, lo] = rankTeams(sides.map((s) => s.team), games);
    } else {
      hi = sides[0].team;
      lo = sides[1].team;
    }
    const mine = games.filter((g) => g.type === 'playoffs' && g.round === round).sort((a, b) => (a.n || 0) - (b.n || 0));
    const wins = {};
    for (const g of mine.filter(decided)) {
      if (g.away.score === g.home.score) continue;
      const w = g.away.score > g.home.score ? g.away.team : g.home.team;
      wins[w] = (wins[w] || 0) + 1;
    }
    const winner = Object.keys(wins).find((t) => wins[t] >= need) || null;
    const loser = winner ? sides.map((s) => s.team).find((t) => t && t !== winner) || null : null;
    const done = Boolean(winner);
    // Who is home in game n. A side not known yet is null.
    const homeOf = (n) => (n % 2 ? hi ?? (stage === 'ws' ? null : sides[0].team) : lo);
    const awayOf = (n) => (n % 2 ? lo : hi);
    const slots = [];
    for (let n = 1; n <= best; n++) {
      const stored = mine.find((g) => g.n === n && !g.notPlayed) || mine.find((g) => g.n === n);
      const slot = `${key}-${n}`;
      const pick = po.stadiums?.[slot];
      const game = stored || {
        id: `${season}-${slot}`,
        type: 'playoffs',
        round,
        n,
        // Not saved yet: still to come, or (once the series is over) never needed.
        placeholder: true,
        upcoming: !done,
        notPlayed: done,
        away: { team: awayOf(n), score: null, line: [] },
        home: { team: homeOf(n), score: null, line: [] },
      };
      slots.push({ n, slot, id: game.id, game, home: game.home.team, away: game.away.team, stadium: pick || null });
    }
    const s = { key, stage, conf: conf?.id || null, round, best, need, sides, hi, lo, games: mine, wins, winner, loser, done, slots, ids: slots.map((x) => x.id) };
    series.push(s);
    return s;
  };

  const champs = {};
  for (const conf of confs) {
    const [one, two, three] = po.seeds[conf.id];
    const wc = make(`${conf.id}-wc`, 'wc', conf, [
      { team: two, seed: 2, conf: conf.id, gate: [], mask: null },
      { team: three, seed: 3, conf: conf.id, gate: [], mask: null },
    ]);
    const cc = make(`${conf.id}-cc`, 'cc', conf, [
      { team: one, seed: 1, conf: conf.id, gate: [], mask: null },
      { team: wc.winner, seed: wc.winner ? po.seeds[conf.id].indexOf(wc.winner) + 1 : null, conf: conf.id, gate: wc.ids, mask: 'Wild Card Winner' },
    ]);
    champs[conf.id] = { cc, gate: uniq([...wc.ids, ...cc.ids]), conf };
  }
  let ws = null;
  if (confs.length === 2) {
    ws = make('ws', 'ws', null, confs.map((conf) => {
      const { cc, gate } = champs[conf.id];
      return { team: cc.winner, seed: cc.winner ? po.seeds[conf.id].indexOf(cc.winner) + 1 : null, conf: conf.id, gate, mask: `${confShort(conf)} Champion` };
    }));
  }

  // Each game's sides get the gate of the team that fills them. In the World
  // Series either champion could be home, so both sides wait for both paths.
  for (const s of series) {
    const all = uniq(s.sides.flatMap((x) => x.gate));
    for (const slot of s.slots) {
      const g = slot.game;
      const sideGate = (n, isHome) => {
        if (s.stage === 'ws') return { gate: all, mask: all.length ? 'Conference Champion' : null };
        // Conference rounds: the lower seed's side is the only one that can be unknown.
        const loHome = n % 2 === 0;
        const isLo = isHome === loHome;
        const side = isLo ? s.sides[1] : s.sides[0];
        return { gate: side.gate, mask: side.mask };
      };
      const a = sideGate(slot.n, false);
      const h = sideGate(slot.n, true);
      const about = { slot: slot.slot, slotId: `${season}-${slot.slot}`, series: s.key, gate: { away: a.gate, home: h.gate }, mask: { away: a.mask, home: h.mask } };
      // Saved games are left untouched (the Dugout writes them back); the site copies "about" onto them.
      if (g.placeholder) Object.assign(g, about);
      info.set(g.id, about);
    }
    s.gate = all;
  }
  return { series, ws, champion: ws?.winner || null, runnerUp: ws?.loser || null, ids: series.flatMap((s) => s.ids), seeds: po.seeds, stadiums: po.stadiums || {}, info };
}

// Every id a game's cover waits on: the games deciding who plays in it, then itself.
export const coverIds = (game) => uniq([...(game.gate?.away || []), ...(game.gate?.home || []), game.id]);
// Just the games deciding who plays in it: a log row for the game waits on these.
export const gateOf = (game) => coverIds(game).filter((id) => id !== game.id);

// The open series between two teams and its next game:
// { series, n, home, away, stadium } or null.
export function nextPlayoffGame(bracket, a, b) {
  if (!bracket) return null;
  for (const s of bracket.series) {
    if (s.done || !s.hi || !s.lo || ![s.hi, s.lo].includes(a) || ![s.hi, s.lo].includes(b) || a === b) continue;
    // (A "not played" slot left by a deleted game counts as free.)
    const slot = s.slots.find((x) => !s.games.some((g) => g.n === x.n && !g.notPlayed));
    if (slot) return { series: s, n: slot.n, home: slot.home, away: slot.away, stadium: slot.stadium };
  }
  return null;
}

// Games a finished series never needed, to save as "not played" slots so the
// Scores page always lists a full series. [{ round, n, away, home }]
export function unneededSlots(bracket, key) {
  const s = bracket?.series.find((x) => x.key === key);
  if (!s?.done) return [];
  return s.slots.filter((x) => !s.games.some((g) => g.n === x.n)).map((x) => ({ round: s.round, n: x.n, away: x.away, home: x.home }));
}
