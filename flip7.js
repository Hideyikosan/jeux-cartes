'use strict';

/* Flip 7 — moteur hôte-autoritaire.
   - start()  : partie locale (solo avec bots) ou hébergée (diffuse l'état aux invités)
   - client() : rendu léger côté invité, les actions sont envoyées à l'hôte */
window.Flip7 = (function () {
  const TARGET = 200;

  const shuffle = a => {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const esc = s => ('' + s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

  /* Paquet officiel : 1×0, 1×1, 2×2 … 12×12, 3 de chaque carte action,
     modificateurs +2 +4 +6 +8 +10 et ×2. */
  function buildDeck() {
    const d = [{ t: 'num', v: 0 }, { t: 'num', v: 1 }];
    for (let v = 2; v <= 12; v++) for (let i = 0; i < v; i++) d.push({ t: 'num', v });
    for (let i = 0; i < 3; i++) d.push({ t: 'freeze' }, { t: 'flip3' }, { t: 'second' });
    for (const v of [2, 4, 6, 8, 10]) d.push({ t: 'mod', v });
    d.push({ t: 'x2' });
    return shuffle(d);
  }

  function mkPlayer(name, isBot) {
    return { name, isBot, total: 0, cards: [], numbers: [], mods: [], x2: false, second: false, flip7: false, status: 'active', gain: 0 };
  }

  function potential(p) {
    let b = p.numbers.reduce((a, x) => a + x, 0);
    if (p.x2) b *= 2;
    return b + p.mods.reduce((a, x) => a + x, 0);
  }
  const calc = p => p.status === 'busted' ? 0 : potential(p) + (p.flip7 ? 15 : 0);
  const activePlayers = g => g.players.filter(p => p.status === 'active');
  const deckCount = g => g.isClient ? g.deckCount : g.deck.length;

  function draw(g) {
    if (!g.deck.length && g.discard.length) g.deck = shuffle(g.discard.splice(0));
    return g.deck.pop();
  }

  function flash(g, m) { g.msg = m; render(g); }

  /* ---------- Cycle de vie (hôte / solo) ---------- */

  function start(root, opts) {
    const g = {
      alive: true, root, onExit: opts.onExit, net: opts.net || null,
      mySeat: opts.mySeat || 0, isClient: false,
      players: opts.names.map((n, i) => mkPlayer(n, !!opts.bots[i])),
      deck: [], discard: [], cur: 0, round: 0, msg: '', phase: 'turn',
      busy: false, pendingChoice: null,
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
    g.deck = buildDeck();
    g.discard = [];
    g.round = 0;
    startRound(g);
  }

  function startRound(g) {
    g.round++;
    g.phase = 'turn';
    g.pendingChoice = null;
    g.busy = false;
    g.players.forEach(p => {
      g.discard.push(...p.cards);
      p.cards = []; p.numbers = []; p.mods = [];
      p.x2 = false; p.second = false; p.flip7 = false;
      p.status = 'active'; p.gain = 0;
    });
    g.cur = (g.round - 1) % g.players.length;
    g.msg = `Manche ${g.round} — ${g.players[g.cur].name} commence.`;
    render(g);
    setTimeout(() => beginTurn(g), 600);
  }

  /* ---------- Tours ---------- */

  function beginTurn(g) {
    if (!g.alive || g.phase !== 'turn') return;
    if (!activePlayers(g).length) return endRound(g);
    while (g.players[g.cur].status !== 'active') g.cur = (g.cur + 1) % g.players.length;
    const p = g.players[g.cur];
    if (p.isBot) {
      g.busy = true;
      render(g);
      setTimeout(() => {
        if (!g.alive || g.phase !== 'turn') return;
        if (botWantsHit(g, p)) hit(g, p);
        else {
          p.status = 'stayed';
          g.busy = false;
          flash(g, `${p.name} reste avec ${potential(p)} points.`);
          advance(g);
        }
      }, 850);
    } else {
      g.busy = false;
      flash(g, `Au tour de ${p.name}.`);
    }
  }

  function advance(g) {
    if (!g.alive || g.phase !== 'turn') return;
    if (!activePlayers(g).length) return setTimeout(() => endRound(g), 500);
    g.cur = (g.cur + 1) % g.players.length;
    setTimeout(() => beginTurn(g), 500);
  }

  function hit(g, p) {
    g.busy = true;
    const c = draw(g);
    if (!c) return endRound(g);
    playCard(g, p, c, res => {
      if (!g.alive) return;
      if (res === 'flip7') return setTimeout(() => endRound(g), 900);
      setTimeout(() => { g.busy = false; advance(g); }, 250);
    });
  }

  /* Résout une carte piochée par p ; done('ok'|'bust'|'flip7') quand terminé
     (le choix d'une cible ou une Pioche ×3 peuvent être asynchrones). */
  function playCard(g, p, c, done) {
    c._new = true;
    if (c.t === 'num') {
      if (p.numbers.includes(c.v)) {
        if (p.second) {
          p.second = false;
          const i = p.cards.findIndex(x => x.t === 'second');
          if (i >= 0) g.discard.push(p.cards.splice(i, 1)[0]);
          g.discard.push(c);
          flash(g, `${p.name} évite le doublon (${c.v}) grâce à la Seconde chance !`);
          done('ok');
        } else {
          p.cards.push(c);
          p.status = 'busted';
          p._shake = true;
          flash(g, `${p.name} tire un ${c.v} en double : éliminé !`);
          done('bust');
        }
      } else {
        p.cards.push(c);
        p.numbers.push(c.v);
        if (p.numbers.length === 7) {
          p.flip7 = true;
          flash(g, `Flip 7 ! ${p.name} termine la manche avec 15 points de bonus.`);
          done('flip7');
        } else {
          flash(g, `${p.name} tire un ${c.v}.`);
          done('ok');
        }
      }
    } else if (c.t === 'mod') {
      p.cards.push(c);
      p.mods.push(c.v);
      flash(g, `${p.name} tire un +${c.v}.`);
      done('ok');
    } else if (c.t === 'x2') {
      p.cards.push(c);
      p.x2 = true;
      flash(g, `${p.name} tire le ×2 !`);
      done('ok');
    } else if (c.t === 'second') {
      if (!p.second) {
        p.second = true;
        p.cards.push(c);
        flash(g, `${p.name} garde une Seconde chance.`);
        done('ok');
      } else {
        const targets = activePlayers(g).filter(q => q !== p && !q.second);
        if (!targets.length) {
          g.discard.push(c);
          flash(g, 'Seconde chance en trop : défaussée.');
          done('ok');
        } else {
          chooseTarget(g, p, c, targets, t => {
            t.second = true;
            c._new = true;
            t.cards.push(c);
            flash(g, `${p.name} donne une Seconde chance à ${t.name}.`);
            done('ok');
          });
        }
      }
    } else if (c.t === 'freeze') {
      chooseTarget(g, p, c, activePlayers(g), t => {
        t.status = 'frozen';
        g.discard.push(c);
        flash(g, `${t.name} est gelé et encaisse ses points.`);
        done('ok');
      });
    } else if (c.t === 'flip3') {
      chooseTarget(g, p, c, activePlayers(g), t => {
        g.discard.push(c);
        flash(g, `${t.name} doit tirer 3 cartes !`);
        flipThree(g, t, 3, res => done(res === 'flip7' ? 'flip7' : 'ok'));
      });
    }
  }

  function flipThree(g, p, n, done) {
    if (!g.alive) return;
    if (n === 0 || p.status !== 'active') return done('ok');
    const c = draw(g);
    if (!c) return done('ok');
    playCard(g, p, c, res => {
      if (!g.alive) return;
      if (res === 'flip7' || res === 'bust') return done(res);
      setTimeout(() => flipThree(g, p, n - 1, done), 550);
    });
  }

  function chooseTarget(g, p, c, targets, cb) {
    if (targets.length === 1) return cb(targets[0]);
    if (p.isBot) return cb(botPickTarget(g, p, c, targets));
    g.pendingChoice = { card: c, targets, cb, seat: g.players.indexOf(p) };
    render(g);
  }

  function endRound(g) {
    if (!g.alive || g.phase !== 'turn') return;
    g.phase = 'round-end';
    g.pendingChoice = null;
    for (const p of g.players) {
      p.gain = calc(p);
      p.total += p.gain;
    }
    if (g.players.some(p => p.total >= TARGET)) {
      g.phase = 'game-over';
      if (window.Board) {
        const w = g.players.reduce((a, b) => b.total > a.total ? b : a);
        window.Board.record('flip7', w.name);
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
    const pc = g.pendingChoice;
    if (pc && pc.seat === seat) {
      g.pendingChoice = null;
      pc.cb(botPickTarget(g, p, pc.card, pc.targets));
      return;
    }
    if (g.phase === 'turn' && g.cur === seat && !g.busy && p.status === 'active') beginTurn(g);
  }

  /* ---------- IA des bots ---------- */

  function botWantsHit(g, p) {
    if (!p.numbers.length) return true;
    const pool = g.deck.length ? g.deck : g.discard;
    const danger = pool.filter(c => c.t === 'num' && p.numbers.includes(c.v)).length;
    let risk = danger / (pool.length || 1);
    if (p.second) risk *= 0.35;
    if (p.numbers.length === 6) return risk < 0.5; // tente le Flip 7
    const pts = potential(p);
    const thr = pts < 12 ? 0.35 : pts < 20 ? 0.26 : 0.18;
    return risk < thr;
  }

  function botPickTarget(g, p, c, targets) {
    const opp = targets.filter(t => t !== p);
    if (c.t === 'freeze') {
      if (targets.includes(p) && potential(p) >= 18) return p; // se gèle pour encaisser
      if (opp.length) return opp.reduce((a, b) => (b.total + potential(b)) > (a.total + potential(a)) ? b : a);
      return p;
    }
    if (c.t === 'flip3') {
      if (opp.length) return opp.reduce((a, b) => b.numbers.length > a.numbers.length ? b : a);
      return p;
    }
    return targets[Math.floor(Math.random() * targets.length)];
  }

  /* ---------- Actions (locales ou reçues du réseau) ---------- */

  function act(g, seat, a, i) {
    if (a === 'target') {
      const pc = g.pendingChoice;
      if (!pc || pc.seat !== seat) return;
      const t = g.players[i];
      if (!pc.targets.includes(t)) return;
      g.pendingChoice = null;
      pc.cb(t);
      return;
    }
    if (a === 'next-round') { if (seat === 0 && g.phase === 'round-end') startRound(g); return; }
    if (a === 'replay') { if (seat === 0 && g.phase === 'game-over') newGame(g); return; }
    const p = g.players[seat];
    if (!p || p.isBot) return;
    if (g.phase !== 'turn' || g.busy || g.pendingChoice || g.cur !== seat || p.status !== 'active') return;
    if (a === 'hit') hit(g, p);
    else if (a === 'stay') {
      p.status = 'stayed';
      flash(g, `${p.name} reste avec ${potential(p)} points.`);
      advance(g);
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

  /* ---------- Vue réseau ---------- */

  function pendingInfo(g) {
    if (g.isClient) return g.pending || null;
    const pc = g.pendingChoice;
    if (!pc) return null;
    return { seat: pc.seat, t: pc.card.t, targets: pc.targets.map(t => g.players.indexOf(t)) };
  }

  function makeView(g) {
    return {
      round: g.round, cur: g.cur, phase: g.phase, msg: g.msg, busy: g.busy,
      deckCount: g.deck.length,
      pending: pendingInfo(g),
      players: g.players.map(p => ({
        name: p.name, isBot: p.isBot, total: p.total, gain: p.gain, status: p.status,
        x2: p.x2, second: p.second, flip7: p.flip7,
        numbers: p.numbers.slice(), mods: p.mods.slice(),
        cards: p.cards.map(c => ({ t: c.t, v: c.v, _new: c._new || false })),
        _shake: p._shake || false,
      })),
    };
  }

  /* ---------- Client (invité en ligne) ---------- */

  function client(root, opts) {
    const g = {
      alive: true, isClient: true, root, mySeat: opts.mySeat,
      send: opts.send, onExit: opts.onExit,
      players: [], phase: 'turn', msg: 'Connexion à la partie…',
      cur: 0, round: 0, busy: true, deckCount: 0, pending: null, recorded: false,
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
            const w = g.players.reduce((a, b) => b.total > a.total ? b : a);
            window.Board.record('flip7', w.name);
          }
        }
        if (g.phase !== 'game-over') g.recorded = false;
        render(g);
      },
    };
  }

  /* ---------- Rendu ---------- */

  const sortCards = cards => {
    const order = { num: 0, x2: 1, mod: 2, second: 3 };
    return [...cards].sort((a, b) => (order[a.t] ?? 4) - (order[b.t] ?? 4) || (a.v ?? 0) - (b.v ?? 0));
  };

  function cardHTML(c) {
    const pop = c._new ? ' pop' : '';
    if (c.t === 'num') return `<div class="card f7-card${pop}">${c.v}</div>`;
    if (c.t === 'mod') return `<div class="card f7-card mod${pop}">+${c.v}</div>`;
    if (c.t === 'x2') return `<div class="card f7-card mod${pop}">×2</div>`;
    if (c.t === 'second') return `<div class="card f7-card act${pop}">2ᵉ<br>chance</div>`;
    return '';
  }

  function playerHTML(g, p, i) {
    const chips = {
      active: '',
      stayed: '<span class="chip stayed">Resté</span>',
      busted: '<span class="chip busted">Éliminé</span>',
      frozen: '<span class="chip frozen">Gelé</span>',
    };
    const cards = sortCards(p.cards).map(cardHTML).join('') || '<span class="f7-empty">—</span>';
    const curCls = g.phase === 'turn' && g.cur === i ? ' current' : '';
    const shake = p._shake ? ' shake' : '';
    const you = i === g.mySeat ? '<span class="chip">vous</span>' : '';
    return `<div class="f7-player st-${p.status}${curCls}${shake}">
      <div class="f7-head"><span class="pname">${esc(p.name)}</span>${you}${chips[p.status]}<span class="ptotal">${p.total} pts</span></div>
      <div class="f7-cards">${cards}</div>
      <div class="f7-round">Manche : ${calc(p)} pts${p.flip7 ? ' · Flip 7 !' : ''}</div>
    </div>`;
  }

  function modalHTML(g) {
    const info = pendingInfo(g);
    if (!info || info.seat !== g.mySeat) return '';
    const labels = {
      freeze: 'Gel — le joueur ciblé encaisse ses points et quitte la manche.',
      flip3: 'Pioche ×3 — le joueur ciblé doit tirer 3 cartes.',
      second: 'Seconde chance — donnez-la à un joueur encore en jeu.',
    };
    return `<div class="overlay"><div class="panel">
      <h3>Carte action</h3>
      <p class="muted">${labels[info.t]}</p>
      <div class="target-list">${info.targets.map(ti =>
        `<button class="btn ghost" data-action="target" data-i="${ti}">${esc(g.players[ti].name)} — ${calc(g.players[ti])} pts en cours</button>`
      ).join('')}</div>
    </div></div>`;
  }

  function overlayHTML(g) {
    if (g.phase !== 'round-end' && g.phase !== 'game-over') return '';
    const rows = [...g.players].sort((a, b) => b.total - a.total).map(p =>
      `<tr><td>${esc(p.name)}</td><td>+${p.gain}</td><td>${p.total}</td></tr>`
    ).join('');
    const table = `<table class="score-table"><tr><th>Joueur</th><th>Manche</th><th>Total</th></tr>${rows}</table>`;
    const isHost = g.mySeat === 0;
    if (g.phase === 'game-over') {
      const w = g.players.reduce((a, b) => b.total > a.total ? b : a);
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
    const p = g.players[g.cur];
    if (g.phase === 'turn' && g.cur === g.mySeat && !g.busy && !pendingInfo(g) && p && !p.isBot && p.status === 'active') {
      return 'À vous : piocher ou rester ?';
    }
    return g.msg;
  }

  function render(g) {
    if (!g.alive) return;
    if (!g.players.length) {
      g.root.innerHTML = `<header class="game-header"><button class="btn ghost" data-action="menu">← Menu</button><h2>Flip 7</h2></header><p class="msg">${esc(g.msg)}</p>`;
      return;
    }
    const p = g.players[g.cur];
    const myTurn = g.phase === 'turn' && !g.busy && !pendingInfo(g) && g.cur === g.mySeat && p && p.status === 'active' && !p.isBot;
    g.root.innerHTML = `
      <header class="game-header">
        <button class="btn ghost" data-action="menu">← Menu</button>
        <h2>Flip 7</h2>
        <div class="meta">Manche ${g.round} · Objectif ${TARGET} pts</div>
      </header>
      <div class="f7-players">${g.players.map((q, i) => playerHTML(g, q, i)).join('')}</div>
      <div class="f7-center">
        <div class="deck-info">Pioche : ${deckCount(g)} cartes</div>
        <p class="msg">${displayMsg(g)}</p>
        <div class="actions">
          <button class="btn" data-action="hit" ${myTurn ? '' : 'disabled'}>Piocher</button>
          <button class="btn ghost" data-action="stay" ${myTurn ? '' : 'disabled'}>Rester</button>
        </div>
      </div>
      ${overlayHTML(g)}${modalHTML(g)}`;
    if (!g.isClient) {
      if (g.net) g.net.broadcast(makeView(g));
      for (const q of g.players) {
        q._shake = false;
        for (const c of q.cards) c._new = false;
      }
    }
  }

  return { start, client };
})();
