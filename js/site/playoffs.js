// The playoff bracket and its series (seasons whose file sets "playoffs"; see
// lib/playoffs.js). Who fills a later spot stays covered, like a score, until
// the games that decide it are uncovered, and every series lists all the games
// it could need, so nothing on the page gives a result away.

import { html } from '../lib/html.js';
import { STAGES, STAGE_NAMES } from '../lib/playoffs.js';
import { stadiumLabel } from '../lib/league-ops.js';
import { pennant, teamVars, maskPennant, teamOrTbd, scoreCard, confBadge, keepWords } from './ui.js';
import { spoil, eye, seat } from './spoilers.js';

const uniq = (list) => [...new Set(list)];
// Everything a series' cover waits on: the games that decide its teams, then its own.
const seriesIds = (s) => uniq([...s.gate, ...s.ids]);
const plural = (n) => (n === 1 ? '1 game' : `Best of ${n}`);

// One team in a bracket box: seed, ribbon and name, or its mask while covered.
function sideRow(ctx, s, side) {
  const team = teamOrTbd(ctx.model, side.team);
  const won = s.winner && s.winner === side.team;
  const wins = side.team ? s.wins[side.team] || 0 : 0;
  const mask = side.mask || 'To be decided';
  // The seed sits in a chip of the team's color; a covered spot gets a striped "?".
  const maskRow = html`<span class="bseries__seed bseries__seed--mask">?</span><span class="bseries__name">${mask}</span>`;
  const real = team.tbd
    ? maskRow
    : html`<span class="bseries__seed" style="${teamVars(team)}" title="${team.abbr}">${side.seed || ''}</span><a class="bseries__name" href="#/team/${team.id}">${keepWords(team.name, team.together)}</a>`;
  return html`<div class="bseries__row ${won ? 'is-win' : s.winner ? 'is-loss' : ''}">${seat(side.gate, real, maskRow)}<b class="sp">${side.team ? wins : '-'}</b></div>`;
}

// A bracket box under its round's name: both teams and the series score (hidden).
// area places it in the bracket; line is the side its connector leaves from.
function seriesBox(ctx, s, area, line = '') {
  const ids = seriesIds(s);
  return html`<div class="bracket__slot ${area}">
    <p class="bracket__round">${STAGE_NAMES[s.stage]}</p>
    <div class="bseries ${s.stage === 'ws' ? 'bseries--ws' : ''} ${line} ${spoil(ids)}" data-spoil="${ids.join(' ')}">
      <p class="bseries__head"><small>${plural(s.best)}</small>${eye(ids, `${s.round} result`)}</p>
      ${s.sides.map((side) => sideRow(ctx, s, side))}
    </div>
  </div>`;
}

// The two-sided bracket: Mushroom on the left, Bowser on the right, the World
// Series in the middle. On phones it becomes one column.
export function bracketBoard(ctx) {
  const b = ctx.season.bracket;
  if (!b) return '';
  const find = (key) => b.series.find((s) => s.key === key);
  const confs = (ctx.league.conferences || []).filter((c) => find(`${c.id}-wc`));
  const [left, right] = confs;
  const champ = b.ws ? uniq([...b.ws.gate, ...b.ws.ids]) : [];
  const champTeam = b.champion ? ctx.model.team(b.champion) : null;
  const head = (conf, area) => html`<h3 class="bracket__conf bracket__conf--${area}">${conf.logo ? html`<img src="${conf.logo}" alt="">` : ''}<span>${conf.name}</span></h3>`;
  return html`<div class="bracket">
    ${left ? head(left, 'l') : ''}
    ${b.ws ? html`<h3 class="bracket__conf bracket__conf--ws"><span>World Series</span></h3>` : ''}
    ${right ? head(right, 'r') : ''}
    ${left ? html`${seriesBox(ctx, find(`${left.id}-wc`), 'bracket__lwc', 'bseries--toR')}${seriesBox(ctx, find(`${left.id}-cc`), 'bracket__lcc', 'bseries--toR')}` : ''}
    ${b.ws
      ? html`${seriesBox(ctx, b.ws, 'bracket__ws')}
        <div class="champ">
          <p class="champ__label">Champion</p>
          ${seat(champ, champTeam
            ? html`<a class="champ__team" href="#/team/${champTeam.id}" style="${teamVars(champTeam)}">${keepWords(champTeam.name, champTeam.together)}</a>`
            : html`<span class="champ__team champ__team--tbd">To be decided</span>`,
            html`<span class="champ__team champ__team--mask">?</span>`)}
        </div>`
      : ''}
    ${right ? html`${seriesBox(ctx, find(`${right.id}-cc`), 'bracket__rcc', 'bseries--toL')}${seriesBox(ctx, find(`${right.id}-wc`), 'bracket__rwc', 'bseries--toL')}` : ''}
  </div>`;
}

// One series: its two teams and a card for every game it can need. Cards
// say "Game 2" (never a date) and the stadium the home team picked.
function seriesCard(ctx, s) {
  const { model } = ctx;
  const team = (side) => {
    const t = teamOrTbd(model, side.team);
    const mask = side.mask || 'To be decided';
    const masked = html`<span class="tcell">${maskPennant(mask)}<span>${mask}</span></span>`;
    return seat(side.gate, t.tbd ? masked : html`<a class="tcell" href="#/team/${t.id}">${pennant(t)}<span>${keepWords(t.name, t.together)}</span><small class="tcell__seed">${side.seed ? `${side.seed} seed` : ''}</small></a>`, masked);
  };
  return html`<div class="series series--po">${s.conf ? confBadge(ctx, s.sides[0].team, s.sides[0].team) : ''}
    <div class="series__teams">${team(s.sides[0])}<span class="vs">vs</span>${team(s.sides[1])}</div>
    <p class="series__where">${[s.round, plural(s.best)].join(' / ')}</p>
    <div class="scores">${s.slots.map((slot) => scoreCard(slot.game, model, { label: [`Game ${slot.n}`, slot.stadium ? stadiumLabel(slot.stadium) : ''].filter(Boolean).join(' / ') }))}</div>
  </div>`;
}

// The playoff rounds, earliest first, each with an eye for the whole round.
export function playoffRounds(ctx) {
  const b = ctx.season.bracket;
  if (!b) return '';
  return STAGES.map((stage) => {
    const list = b.series.filter((s) => s.stage === stage);
    if (!list.length) return '';
    const ids = uniq(list.flatMap(seriesIds));
    return html`<section class="day">
      <h2 class="day__date">${STAGE_NAMES[stage]}${eye(ids, `${STAGE_NAMES[stage]} scores`)}</h2>
      <div class="serieses serieses--po">${list.map((s) => seriesCard(ctx, s))}</div>
    </section>`;
  });
}

// A bracket game by its spot ("s3-mk-cc-2") or saved id: { season, game }.
export function bracketGame(model, id) {
  for (const season of model.seasons) {
    for (const s of season.bracket?.series || []) {
      const slot = s.slots.find((x) => x.game.slotId === id || x.id === id);
      if (slot) return { season, game: slot.game, series: s, slot };
    }
  }
  return null;
}

export function playoffsView(ctx) {
  const { season } = ctx;
  const b = season.bracket;
  // A season from before brackets lists its playoff games round by round.
  const old = season.games.filter((g) => g.type === 'playoffs');
  if (!b && !old.length) {
    return {
      title: 'Playoffs',
      html: html`<header class="pagehead"><p class="script">${season.name}</p><h1>Playoffs</h1></header>
        <p class="empty">${season.name} has no playoffs yet. Come back later!</p>`,
    };
  }
  if (!b) {
    const rounds = [...new Set(old.map((g) => g.round || 'Playoffs'))];
    return {
      title: 'Playoffs',
      html: html`<header class="pagehead"><p class="script">${season.name}</p><h1>Playoffs</h1></header>
        ${rounds.map((r) => {
          const list = old.filter((g) => (g.round || 'Playoffs') === r).sort((a, b2) => (a.n || 0) - (b2.n || 0));
          return html`<section class="day">
            <h2 class="day__date">${r}${eye(list.map((g) => g.id), `${r} scores`)}</h2>
            <div class="scores scores--grid">${list.map((g) => scoreCard(g, ctx.model))}</div>
          </section>`;
        })}`,
    };
  }
  return {
    title: 'Playoffs',
    html: html`<header class="pagehead"><p class="script">${season.name}</p><h1>Playoffs</h1></header>
      <p class="spoilnote">Results are hidden. ${eye(b.ids, 'every playoff result')} <span>Every result</span></p>
      <section class="panel panel--bracket"><h2 class="panel__tab"><span>Bracket</span></h2>${bracketBoard(ctx)}</section>
      ${playoffRounds(ctx)}`,
  };
}

