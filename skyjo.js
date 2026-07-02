'use strict';

/* Skyjo — moteur hôte-autoritaire.
   - start()  : partie locale (solo avec bots) ou hébergée (diffuse l'état aux invités)
   - client() : rendu léger côté invité, les actions sont envoyées à l'hôte */
window.Skyjo = (function () {
  const LIMIT = 100;

  const shuffle = a => {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const randOf = a => a[Math.floor(Math.random() * a.length)];
  const esc = s => ('' + s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

  /* Paquet officiel : 5×-2, 10×-1, 15×0, 10× chaque valeur de 1 à 12. */
  function buildDeck() {
    const d = [];
    for (let i = 0; i < 5; i++) d.push(-2);
    for (let i = 0; i < 10; i++) d.push(-1);
    for (let i = 0; i < 15; i++) d.push(0);
    for (let v = 1; v <= 12; v++) for (let i = 0; i < 10; i++) d.push(v);
    return shuffle(d);
  }

  const tint = v => v < 0 ? 't-neg' : v === 0 ? 't-zero' : v <= 4 ? 't-low' : v <= 8 ? 't-mid' : 't-high';
  const gridScore = p => p.grid.reduce((a, c) => a + (c.removed ? 0 : c.v), 0);
  const visibleScore = p => p.grid.reduce((a, c) => a + (c.revealed && !c.removed ? c.v : 0), 0);
  const revealedCount = p => p.grid.filter(c => c.revealed).length;
  const deckCount = g => g.isClient ? g.deckCount : g.deck.length;
  const topDiscard = g => g.isClient ? g.discardTop : (g.discard.length ? g.discard[g.discard.length - 1] : null);

  function draw(g) {
    if (!g.deck.length) {
      const top = g.discard.pop();
      g.deck = shuffle(g.discard.splice(0));
      if (top !== undefined) g.discard.push(top);
    }
    return g.deck.pop();
  }

  function flash(g, m) { g.msg = m; }

  /* ---------- Cycle de vie (hôte / solo) ---------- */

  function start(root, opts) {
    const g = {
      alive: true, root, onExit: opts.onExit, net: opts.net || null,
      mySeat: opts.mySeat || 0, isClient: false,
      players: opts.names.map((n, i) => ({ name: n, isBot: !!opts.bots[i], total: 0, grid: [], gain: 0 })),
      deck: [], discard: [], cur: 0, round: 0, finisher: null, nextStarter: null,
      phase: 'reveal2', drawn: null, drawnFrom: null, msg: '', doubled: false, fresh: false,
    };
    root.onclick = e => handleClick(g, e);
    newGame(g);
    return {
      stop() { g.alive = false; root.onclick = null; },
      act(seat, a, i) { if (g.alive) act(g, seat, a, i); },
      dropSeat(seat) { if (g.alive) dropSeat(g, seat); },
    };
  }

  function newGame(g) {
    g.players.forEach(p => { p.total = 0; });
    g.round = 0;
    g.nextStarter = null;
    startRound(g);
  }

  function startRound(g) {
    g.round++;
    g.deck = buildDeck();
    g.finisher = null;
    g.drawn = null;
    g.drawnFrom = null;
    g.doubled = false;
    g.fresh = true;
    g.players.forEach(p => {
      p.grid = Array.from({ length: 12 }, () => ({ v: g.deck.pop(), revealed: false, removed: false }));
      p.gain = 0;
    });
    g.discard = [g.deck.pop()];
    g.players.filter(p => p.isBot).forEach(p => {
      shuffle([...p.grid.keys()]).slice(0, 2).forEach(i => { p.grid[i].revealed = true; });
    });
    g.phase = 'reveal2';
    g.msg = 'Chaque joueur retourne 2 cartes.';
    render(g);
  }

  function maybeStartTurns(g) {
    const waiting = g.players.some(p => !p.isBot && revealedCount(p) < 2);
    if (!waiting) startTurns(g);
    else render(g);
  }

  function startTurns(g) {
    g.phase = 'wait';
    if (g.nextStarter !== null) g.cur = g.nextStarter;
    else {
      const sums = g.players.map(p => p.grid.filter(c => c.revealed).reduce((a, c) => a + c.v, 0));
      g.cur = sums.indexOf(Math.max(...sums));
    }
    flash(g, `${g.players[g.cur].name} commence.`);
    render(g);
    setTimeout(() => beginTurn(g), 700);
  }

  /* ---------- Tours ---------- */

  function beginTurn(g) {
    if (!g.alive) return;
    const p = g.players[g.cur];
    g.phase = 'choose';
    g.drawn = null;
    g.drawnFrom = null;
    if (p.isBot) {
      render(g);
      setTimeout(() => { if (g.phase === 'choose') botMove(g, p); }, 900);
    } else {
      flash(g, `Au tour de ${p.name}.`);
      render(g);
    }
  }

  function checkColumns(g, p) {
    for (let col = 0; col < 4; col++) {
      const cells = [p.grid[col], p.grid[col + 4], p.grid[col + 8]];
      if (cells.every(x => !x.removed && x.revealed) && cells[0].v === cells[1].v && cells[1].v === cells[2].v) {
        cells.forEach(x => { x.removed = true; g.discard.push(x.v); });
      }
    }
  }

  function afterMove(g, p) {
    checkColumns(g, p);
    g.phase = 'wait';
    if (g.finisher === null && p.grid.every(c => c.removed || c.revealed)) {
      g.finisher = g.players.indexOf(p);
      flash(g, `${p.name} a tout révélé — dernier tour !`);
    }
    render(g);
    setTimeout(() => endTurn(g), 800);
  }

  function endTurn(g) {
    if (!g.alive) return;
    g.cur = (g.cur + 1) % g.players.length;
    if (g.finisher !== null && g.cur === g.finisher) return endRound(g);
    beginTurn(g);
  }

  function endRound(g) {
    g.phase = 'round-end';
    g.players.forEach(p => {
      p.grid.forEach(c => { if (!c.removed) c.revealed = true; });
      checkColumns(g, p);
    });
    const scores = g.players.map(gridScore);
    const f = g.finisher ?? 0;
    const minOther = Math.min(...scores.filter((_, i) => i !== f));
    g.doubled = false;
    if (scores[f] > 0 && scores[f] >= minOther) { scores[f] *= 2; g.doubled = true; }
    g.players.forEach((p, i) => { p.gain = scores[i]; p.total += scores[i]; });
    g.nextStarter = f;
    if (g.players.some(p => p.total >= LIMIT)) {
      g.phase = 'game-over';
      if (window.Board) {
        const w = g.players.reduce((a, b) => b.total < a.total ? b : a);
        window.Board.record('skyjo', w.name);
      }
    }
    render(g);
  }

  /* Un invité parti est remplacé par un bot pour ne pas bloquer la partie. */
  function dropSeat(g, seat) {
    const p = g.players[seat];
    if (!p || p.isBot) return;
    p.isBot = true;
    flash(g, `${p.name} a quitté — un bot le remplace.`);
    if (g.phase === 'reveal2') {
      const hidden = shuffle(p.grid.filter(c => !c.revealed));
      while (revealedCount(p) < 2 && hidden.length) hidden.pop().revealed = true;
      maybeStartTurns(g);
      return;
    }
    if (g.cur === seat && ['choose', 'drawn', 'replace', 'flip'].includes(g.phase)) {
      if (g.drawn != null) { g.discard.push(g.drawn); g.drawn = null; }
      g.phase = 'choose';
      botMove(g, p);
      return;
    }
    render(g);
  }

  /* ---------- IA des bots ---------- */

  function botMove(g, p) {
    if (!g.alive) return;
    const cells = p.grid.filter(c => !c.removed);
    const hidden = cells.filter(c => !c.revealed);
    const revealed = cells.filter(c => c.revealed);
    const maxCell = revealed.length ? revealed.reduce((a, c) => c.v > a.v ? c : a) : null;
    const top = topDiscard(g);

    const takeDiscard = top !== null && (top <= 1 || (maxCell && top <= maxCell.v - 3 && top <= 7));
    let card, from;
    if (takeDiscard) { card = g.discard.pop(); from = 'la défausse'; }
    else { card = draw(g); from = 'la pioche'; }

    let cell = null;
    if (maxCell && card <= maxCell.v - 2) cell = maxCell;
    else if (card <= 3 && hidden.length) cell = randOf(hidden);
    else if (from === 'la défausse') {
      cell = (maxCell && card < maxCell.v) ? maxCell : (hidden.length ? randOf(hidden) : cells[0]);
    }

    if (cell) {
      g.discard.push(cell.v);
      cell.v = card;
      cell.revealed = true;
      cell._new = true;
      flash(g, `${p.name} place un ${card} venu de ${from}.`);
    } else {
      g.discard.push(card);
      if (hidden.length) { const h = randOf(hidden); h.revealed = true; h._new = true; }
      flash(g, `${p.name} défausse un ${card} et retourne une carte.`);
    }
    afterMove(g, p);
  }

  /* ---------- Actions (locales ou reçues du réseau) ---------- */

  function act(g, seat, a, i) {
    const p = g.players[seat];
    if (!p || p.isBot) return;
    if (a === 'next-round') { if (seat === 0 && g.phase === 'round-end') startRound(g); return; }
    if (a === 'replay') { if (seat === 0 && g.phase === 'game-over') newGame(g); return; }

    if (g.phase === 'reveal2') {
      if (a === 'cell' && Number.isInteger(i) && p.grid[i] && !p.grid[i].revealed && revealedCount(p) < 2) {
        p.grid[i].revealed = true;
        p.grid[i]._new = true;
        maybeStartTurns(g);
      }
      return;
    }
    if (seat !== g.cur) return;

    if (a === 'deck' && g.phase === 'choose') {
      g.drawn = draw(g);
      g.drawnFrom = 'deck';
      g.phase = 'drawn';
      render(g);
    } else if (a === 'discard' && g.phase === 'choose' && g.discard.length) {
      g.drawn = g.discard.pop();
      g.drawnFrom = 'discard';
      g.phase = 'replace';
      render(g);
    } else if (a === 'keep' && g.phase === 'drawn') {
      g.phase = 'replace';
      render(g);
    } else if (a === 'toss' && g.phase === 'drawn') {
      g.discard.push(g.drawn);
      g.drawn = null;
      if (p.grid.some(c => !c.removed && !c.revealed)) { g.phase = 'flip'; render(g); }
      else afterMove(g, p);
    } else if (a === 'cancel' && g.phase === 'replace' && g.drawnFrom === 'discard') {
      g.discard.push(g.drawn);
      g.drawn = null;
      g.phase = 'choose';
      render(g);
    } else if (a === 'cell' && Number.isInteger(i) && p.grid[i]) {
      const c = p.grid[i];
      if (c.removed) return;
      if (g.phase === 'replace') {
        g.discard.push(c.v);
        c.v = g.drawn;
        c.revealed = true;
        c._new = true;
        g.drawn = null;
        afterMove(g, p);
      } else if (g.phase === 'flip' && !c.revealed) {
        c.revealed = true;
        c._new = true;
        afterMove(g, p);
      }
    }
  }

  function handleClick(g, e) {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const a = el.dataset.action;
    const i = el.dataset.i !== undefined ? +el.dataset.i : undefined;
    if (a === 'menu') { g.alive = false; g.root.onclick = null; g.onExit(); return; }
    if (g.isClient) { g.send({ a, i }); return; }
    act(g, g.mySeat, a, i);
  }

  /* ---------- Vue réseau (les cartes face cachée ne sont pas transmises) ---------- */

  function makeView(g) {
    return {
      round: g.round, cur: g.cur, phase: g.phase, msg: g.msg,
      deckCount: g.deck.length,
      discardTop: g.discard.length ? g.discard[g.discard.length - 1] : null,
      drawn: g.drawn, drawnFrom: g.drawnFrom,
      finisher: g.finisher, doubled: g.doubled, fresh: g.fresh,
      players: g.players.map(p => ({
        name: p.name, isBot: p.isBot, total: p.total, gain: p.gain,
        grid: p.grid.map(c => ({
          v: (c.revealed || c.removed) ? c.v : null,
          revealed: c.revealed, removed: c.removed, _new: c._new || false,
        })),
      })),
    };
  }

  /* ---------- Client (invité en ligne) ---------- */

  function client(root, opts) {
    const g = {
      alive: true, isClient: true, root, mySeat: opts.mySeat,
      send: opts.send, onExit: opts.onExit,
      players: [], phase: 'wait', msg: 'Connexion à la partie…',
      cur: 0, round: 0, deckCount: 0, discardTop: null, drawn: null, drawnFrom: null,
      finisher: null, doubled: false, fresh: false, recorded: false,
    };
    root.onclick = e => handleClick(g, e);
    render(g);
    return {
      stop() { g.alive = false; root.onclick = null; },
      setState(v) {
        if (!g.alive) return;
        Object.assign(g, v);
        if (g.phase === 'game-over' && !g.recorded && g.players.length) {
          g.recorded = true;
          if (window.Board) {
            const w = g.players.reduce((a, b) => b.total < a.total ? b : a);
            window.Board.record('skyjo', w.name);
          }
        }
        if (g.phase !== 'game-over') g.recorded = false;
        render(g);
      },
    };
  }

  /* ---------- Rendu ---------- */

  function cellHTML(g, c, pi, i) {
    let cls = 'card sk-cell', txt = '';
    if (c.removed) cls += ' removed';
    else if (!c.revealed) cls += ' back';
    else { cls += ' ' + tint(c.v); txt = c.v; }
    if (c._new) cls += ' flip';

    let clickable = false;
    if (pi === g.mySeat && !c.removed) {
      const me = g.players[g.mySeat];
      if (g.phase === 'reveal2' && !c.revealed && me && !me.isBot && revealedCount(me) < 2) clickable = true;
      else if (g.cur === g.mySeat && me && !me.isBot) {
        if (g.phase === 'replace') clickable = true;
        if (g.phase === 'flip' && !c.revealed) clickable = true;
      }
    }
    if (clickable) cls += ' clickable';
    const deal = g.fresh ? ` style="animation-delay:${i * 30}ms"` : '';
    if (g.fresh) cls += ' deal';
    return `<button class="${cls}" data-action="cell" data-p="${pi}" data-i="${i}"${deal} ${clickable ? '' : 'disabled'}>${txt}</button>`;
  }

  function oppHTML(g, p, pi) {
    const cur = g.cur === pi && !['round-end', 'game-over', 'reveal2'].includes(g.phase);
    return `<div class="sk-opp${cur ? ' current' : ''}">
      <div class="sk-head"><span class="pname">${esc(p.name)}</span><span class="ptotal">${p.total} pts</span></div>
      <div class="sk-grid">${p.grid.map((c, i) => cellHTML(g, c, pi, i)).join('')}</div>
    </div>`;
  }

  function drawnHTML(g) {
    if (g.drawn === null || g.drawn === undefined) return '';
    const mine = g.cur === g.mySeat;
    const btns = mine
      ? (g.phase === 'drawn'
        ? '<button class="btn small" data-action="keep">Garder</button><button class="btn ghost small" data-action="toss">Défausser</button>'
        : (g.phase === 'replace' && g.drawnFrom === 'discard'
          ? '<button class="btn ghost small" data-action="cancel">Annuler</button>' : ''))
      : '';
    return `<div class="pile"><div class="card sk-cell ${tint(g.drawn)} pop">${g.drawn}</div><span>En main</span>
      <div class="drawn-actions">${btns}</div></div>`;
  }

  function overlayHTML(g) {
    if (g.phase !== 'round-end' && g.phase !== 'game-over') return '';
    const rows = g.players.map((p, i) =>
      `<tr><td>${esc(p.name)}${i === g.finisher ? ' · a fini' : ''}</td><td>+${p.gain}${i === g.finisher && g.doubled ? ' (×2)' : ''}</td><td>${p.total}</td></tr>`
    ).join('');
    const table = `<table class="score-table"><tr><th>Joueur</th><th>Manche</th><th>Total</th></tr>${rows}</table>`;
    const isHost = g.mySeat === 0;
    if (g.phase === 'game-over') {
      const w = g.players.reduce((a, b) => b.total < a.total ? b : a);
      return `<div class="overlay"><div class="panel">
        <h3>${esc(w.name)} gagne !</h3>${table}
        <div class="row"><button class="btn ghost" data-action="menu">Menu</button>${isHost ? '<button class="btn" data-action="replay">Rejouer</button>' : ''}</div>
      </div></div>`;
    }
    return `<div class="overlay"><div class="panel">
      <h3>Fin de la manche ${g.round}</h3>${table}
      <div class="row">${isHost ? '<button class="btn" data-action="next-round">Manche suivante</button>' : '<p class="muted">En attente de l’hôte…</p>'}</div>
    </div></div>`;
  }

  function displayMsg(g) {
    const me = g.players[g.mySeat];
    if (g.phase === 'reveal2' && me && !me.isBot) {
      const n = revealedCount(me);
      if (n < 2) return `Retournez ${2 - n} carte${n ? '' : 's'} de votre grille.`;
      return 'En attente des autres joueurs…';
    }
    if (g.cur === g.mySeat && me && !me.isBot) {
      if (g.phase === 'choose') return 'À vous : cliquez la pioche ou la défausse.';
      if (g.phase === 'drawn') return 'Gardez la carte ou défaussez-la.';
      if (g.phase === 'replace') return 'Cliquez la carte de votre grille à remplacer.';
      if (g.phase === 'flip') return 'Retournez une carte face cachée.';
    }
    return g.msg;
  }

  function render(g) {
    if (!g.alive) return;
    if (!g.players.length) {
      g.root.innerHTML = `<header class="game-header"><button class="btn ghost" data-action="menu">← Menu</button><h2>Skyjo</h2></header><p class="msg">${esc(g.msg)}</p>`;
      return;
    }
    const me = g.players[g.mySeat];
    const meCur = g.cur === g.mySeat && !['round-end', 'game-over', 'reveal2'].includes(g.phase);
    const canChoose = g.phase === 'choose' && g.cur === g.mySeat && me && !me.isBot;
    const topd = topDiscard(g);

    g.root.innerHTML = `
      <header class="game-header">
        <button class="btn ghost" data-action="menu">← Menu</button>
        <h2>Skyjo</h2>
        <div class="meta">Manche ${g.round} · Fin à ${LIMIT} pts</div>
      </header>
      <div class="sk-opps">${g.players.map((p, i) => i === g.mySeat ? '' : oppHTML(g, p, i)).join('')}</div>
      <div class="sk-center">
        <div class="sk-piles">
          <div class="pile">
            <button class="card sk-cell back ${canChoose ? 'clickable' : ''}" data-action="deck" ${canChoose ? '' : 'disabled'}></button>
            <span>Pioche · ${deckCount(g)}</span>
          </div>
          <div class="pile">
            <button class="card sk-cell ${topd === null ? 'removed' : tint(topd)} ${canChoose && topd !== null ? 'clickable' : ''}" data-action="discard" ${canChoose && topd !== null ? '' : 'disabled'}>${topd === null ? '' : topd}</button>
            <span>Défausse</span>
          </div>
          ${drawnHTML(g)}
        </div>
        <p class="msg">${displayMsg(g)}</p>
      </div>
      <div class="sk-me${meCur ? ' current' : ''}">
        <div class="sk-head"><span class="pname">${esc(me.name)}</span><span class="chip">vous</span><span class="ptotal">Visible : ${visibleScore(me)} · Total : ${me.total} pts</span></div>
        <div class="sk-grid">${me.grid.map((c, i) => cellHTML(g, c, g.mySeat, i)).join('')}</div>
      </div>
      ${overlayHTML(g)}`;
    if (!g.isClient) {
      if (g.net) g.net.broadcast(makeView(g));
      g.fresh = false;
      for (const p of g.players) for (const c of p.grid) c._new = false;
    }
  }

  return { start, client };
})();
