'use strict';

/* Menu, pseudo, classement local et salons en ligne. */
(function () {
  const $ = id => document.getElementById(id);
  const BOT_NAMES = ['Léa', 'Marc', 'Zoé'];
  const GAME_TITLES = { flip7: 'Flip 7', skyjo: 'Skyjo' };
  const esc = s => ('' + s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  const sanitize = s => ('' + s).replace(/[<>&"]/g, '').trim().slice(0, 14);

  /* ---------- Pseudo ---------- */
  const pseudoInput = $('pseudo');
  pseudoInput.value = localStorage.getItem('jc-pseudo') || '';
  pseudoInput.addEventListener('input', () => localStorage.setItem('jc-pseudo', pseudoInput.value));
  const pseudo = () => sanitize(pseudoInput.value) || 'Joueur';

  /* ---------- Classement (victoires par joueur, stocké localement) ---------- */
  window.Board = {
    load() {
      try { return JSON.parse(localStorage.getItem('jc-board')) || {}; }
      catch (e) { return {}; }
    },
    record(game, name) {
      const b = Board.load();
      b[name] = b[name] || { flip7: 0, skyjo: 0 };
      b[name][game] = (b[name][game] || 0) + 1;
      localStorage.setItem('jc-board', JSON.stringify(b));
      renderBoard();
    },
  };

  function renderBoard() {
    const b = Board.load();
    const rows = Object.entries(b)
      .map(([n, s]) => ({ n, f: s.flip7 || 0, k: s.skyjo || 0, t: (s.flip7 || 0) + (s.skyjo || 0) }))
      .sort((a, b2) => b2.t - a.t)
      .slice(0, 8);
    const el = $('leaderboard');
    if (!rows.length) { el.innerHTML = ''; return; }
    el.innerHTML = `<h2>Classement — parties gagnées</h2>
      <table class="score-table">
        <tr><th>Joueur</th><th>Flip 7</th><th>Skyjo</th><th>Total</th></tr>
        ${rows.map(r => `<tr><td>${esc(r.n)}</td><td>${r.f}</td><td>${r.k}</td><td>${r.t}</td></tr>`).join('')}
      </table>`;
  }

  /* ---------- Navigation ---------- */
  function show(id) {
    document.querySelectorAll('.screen').forEach(s => s.classList.add('hidden'));
    $(id).classList.remove('hidden');
  }

  let session = null; // { role: 'solo'|'host'|'guest', ... }

  function endSession() {
    if (session) {
      if (session.ctl) session.ctl.stop();
      if (session.net) session.net.close();
      session = null;
    }
    ['screen-flip7', 'screen-skyjo', 'screen-lobby'].forEach(id => { $(id).innerHTML = ''; });
    show('screen-menu');
    renderBoard();
  }

  function alertOverlay(text) {
    const div = document.createElement('div');
    div.className = 'overlay';
    div.innerHTML = `<div class="panel"><h3>${esc(text)}</h3><div class="row"><button class="btn">OK</button></div></div>`;
    div.querySelector('button').onclick = () => div.remove();
    document.body.appendChild(div);
  }

  /* ---------- Mode Solo / En ligne ---------- */
  let mode = 'solo';
  let opponents = 2;

  const modeBtns = document.querySelectorAll('#mode-select button');
  modeBtns.forEach(b => b.addEventListener('click', () => {
    if (b.dataset.m === 'online' && !Net.available()) {
      $('net-warn').classList.remove('hidden');
      return;
    }
    $('net-warn').classList.add('hidden');
    mode = b.dataset.m;
    modeBtns.forEach(x => x.classList.toggle('on', x === b));
    $('solo-opts').classList.toggle('hidden', mode !== 'solo');
    $('online-opts').classList.toggle('hidden', mode !== 'online');
  }));

  const oppBtns = document.querySelectorAll('#opp-select button');
  oppBtns.forEach(b => b.addEventListener('click', () => {
    opponents = +b.dataset.n;
    oppBtns.forEach(x => x.classList.toggle('on', x === b));
  }));

  document.querySelectorAll('.menu-card').forEach(btn => btn.addEventListener('click', () => {
    const game = btn.dataset.game;
    if (mode === 'solo') startSolo(game);
    else createRoom(game);
  }));

  /* ---------- Solo ---------- */
  function startSolo(game) {
    const names = [pseudo(), ...BOT_NAMES.slice(0, opponents)];
    const bots = names.map((_, i) => i > 0);
    const root = $('screen-' + game);
    show('screen-' + game);
    session = { role: 'solo' };
    session.ctl = (game === 'flip7' ? Flip7 : Skyjo).start(root, {
      names, bots, mySeat: 0, net: null,
      onExit: endSession,
    });
  }

  /* ---------- Hôte en ligne ---------- */
  function createRoom(game) {
    session = { role: 'host', game, guests: [], code: null, started: false };
    const h = session;
    show('screen-lobby');
    renderLobby();
    h.net = Net.host({
      onReady(code) { if (session === h) { h.code = code; renderLobby(); } },
      onJoin(conn, name) {
        if (session !== h || h.started || h.guests.length >= 3) { try { conn.close(); } catch (e) {} return; }
        h.guests.push({ conn, name: sanitize(name) || 'Joueur' });
        renderLobby();
        broadcastLobby();
      },
      onLeave(conn) {
        if (session !== h) return;
        const gi = h.guests.findIndex(x => x.conn === conn);
        if (gi < 0) return;
        if (!h.started) {
          h.guests.splice(gi, 1);
          renderLobby();
          broadcastLobby();
        } else if (h.ctl) h.ctl.dropSeat(gi + 1);
      },
      onAction(conn, m) {
        if (session !== h || !h.started || !h.ctl || m.t !== 'act') return;
        const gi = h.guests.findIndex(x => x.conn === conn);
        if (gi >= 0) h.ctl.act(gi + 1, m.a, m.i);
      },
      onError(e) {
        if (session !== h) return;
        const st = $('lobby-status');
        if (st) st.textContent = 'Erreur réseau : ' + (e.type || e.message || e);
      },
    });
  }

  function broadcastLobby() {
    const h = session;
    const players = [pseudo(), ...h.guests.map(x => x.name)];
    h.guests.forEach(x => { try { x.conn.send({ t: 'lobby', game: h.game, players }); } catch (e) {} });
  }

  function startOnline() {
    const h = session;
    if (!h || h.role !== 'host' || !h.guests.length) return;
    h.started = true;
    const names = [pseudo(), ...h.guests.map(x => x.name)];
    h.guests.forEach((x, i) => { try { x.conn.send({ t: 'start', game: h.game, seat: i + 1 }); } catch (e) {} });
    $('screen-lobby').innerHTML = '';
    const root = $('screen-' + h.game);
    show('screen-' + h.game);
    h.ctl = (h.game === 'flip7' ? Flip7 : Skyjo).start(root, {
      names, bots: names.map(() => false), mySeat: 0,
      net: {
        broadcast(view) {
          h.guests.forEach(x => { try { x.conn.send({ t: 'state', view }); } catch (e) {} });
        },
      },
      onExit: endSession,
    });
  }

  /* ---------- Invité en ligne ---------- */
  $('join-btn').addEventListener('click', () => {
    const code = $('join-code').value.trim().toUpperCase();
    if (code.length !== 4) { alertOverlay('Entrez le code à 4 caractères de la partie.'); return; }
    joinRoom(code);
  });
  $('join-code').addEventListener('input', e => { e.target.value = e.target.value.toUpperCase(); });

  function joinRoom(code) {
    session = { role: 'guest', code, lobby: null };
    const s = session;
    show('screen-lobby');
    renderLobby('Connexion à ' + code + '…');
    s.net = Net.join(code, pseudo(), {
      onOpen() { if (session === s) renderLobby('Connecté ! En attente de l’hôte…'); },
      onData(m) {
        if (session !== s || !m) return;
        if (m.t === 'lobby') { s.lobby = m; renderLobby(); }
        else if (m.t === 'start') {
          s.game = m.game;
          $('screen-lobby').innerHTML = '';
          const root = $('screen-' + m.game);
          show('screen-' + m.game);
          s.ctl = (m.game === 'flip7' ? Flip7 : Skyjo).client(root, {
            mySeat: m.seat,
            send: msg => s.net.send({ t: 'act', a: msg.a, i: msg.i }),
            onExit: endSession,
          });
        } else if (m.t === 'state' && s.ctl) s.ctl.setState(m.view);
      },
      onClose() {
        if (session !== s) return;
        alertOverlay('Connexion perdue avec l’hôte.');
        endSession();
      },
      onError(e) {
        if (session !== s) return;
        const type = e && e.type;
        if (type === 'peer-unavailable') { alertOverlay('Aucune partie trouvée avec le code ' + code + '.'); endSession(); }
        else renderLobby('Erreur réseau : ' + (type || e));
      },
    });
  }

  /* ---------- Lobby ---------- */
  function renderLobby(status) {
    const s = session;
    if (!s) return;
    const el = $('screen-lobby');
    let inner;
    if (s.role === 'host') {
      const names = [pseudo() + ' (hôte)', ...s.guests.map(x => x.name)];
      inner = `
        <h2>${GAME_TITLES[s.game]} — partie en ligne</h2>
        <p class="muted">Partagez ce code pour que vos amis rejoignent :</p>
        <div class="room-code">${s.code || '····'}</div>
        <ul class="lobby-list">${names.map(n => `<li>${esc(n)}</li>`).join('')}</ul>
        <p class="msg" id="lobby-status">${esc(status || (s.code ? (s.guests.length ? '' : 'En attente de joueurs…') : 'Création du salon…'))}</p>
        <div class="row">
          <button class="btn ghost" id="lobby-cancel">Annuler</button>
          <button class="btn" id="lobby-start" ${s.guests.length ? '' : 'disabled'}>Démarrer (${names.length} joueur${names.length > 1 ? 's' : ''})</button>
        </div>`;
    } else {
      const names = s.lobby ? s.lobby.players : [pseudo()];
      const title = s.lobby ? GAME_TITLES[s.lobby.game] : 'Partie';
      inner = `
        <h2>${title} — salon ${esc(s.code)}</h2>
        <ul class="lobby-list">${names.map((n, i) => `<li>${esc(n)}${i === 0 ? ' (hôte)' : ''}</li>`).join('')}</ul>
        <p class="msg" id="lobby-status">${esc(status || 'En attente de l’hôte…')}</p>
        <div class="row"><button class="btn ghost" id="lobby-cancel">Quitter</button></div>`;
    }
    el.innerHTML = `<div class="lobby">${inner}</div>`;
    const cancel = $('lobby-cancel');
    if (cancel) cancel.onclick = endSession;
    const start = $('lobby-start');
    if (start) start.onclick = startOnline;
  }

  renderBoard();
})();
