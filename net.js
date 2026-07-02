'use strict';

/* Couche réseau : salons pair-à-pair via PeerJS (broker cloud public).
   L'hôte crée un salon identifié par un code court ; les invités s'y
   connectent avec ce code. L'hôte est autoritaire sur l'état du jeu. */
window.Net = (function () {
  const PREFIX = 'jc74-'; // évite les collisions d'identifiants sur le broker

  function makeCode() {
    const s = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let c = '';
    for (let i = 0; i < 4; i++) c += s[Math.floor(Math.random() * s.length)];
    return c;
  }

  /* cb : { onReady(code), onJoin(conn, name), onLeave(conn), onAction(conn, msg), onError(err) } */
  function host(cb) {
    const code = makeCode();
    const peer = new Peer(PREFIX + code);
    peer.on('open', () => cb.onReady(code));
    peer.on('error', e => cb.onError(e));
    peer.on('connection', conn => {
      conn.on('data', m => {
        if (!m || typeof m !== 'object') return;
        if (m.t === 'hello') cb.onJoin(conn, ('' + (m.name || 'Joueur')).slice(0, 16));
        else cb.onAction(conn, m);
      });
      conn.on('close', () => cb.onLeave(conn));
    });
    return {
      close() { try { peer.destroy(); } catch (e) {} },
    };
  }

  /* cb : { onOpen(), onData(msg), onClose(), onError(err) } */
  function join(code, name, cb) {
    const peer = new Peer();
    let conn = null;
    let opened = false;
    peer.on('open', () => {
      conn = peer.connect(PREFIX + code.toUpperCase(), { reliable: true });
      conn.on('open', () => { opened = true; conn.send({ t: 'hello', name }); cb.onOpen(); });
      conn.on('data', m => cb.onData(m));
      conn.on('close', () => { if (opened) cb.onClose(); });
      conn.on('error', e => cb.onError(e));
    });
    peer.on('error', e => cb.onError(e));
    return {
      send(m) { if (conn && conn.open) conn.send(m); },
      close() { try { peer.destroy(); } catch (e) {} },
    };
  }

  return { host, join, available: () => typeof window.Peer !== 'undefined' };
})();
