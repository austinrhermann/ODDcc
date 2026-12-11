// RACE lobbies over WebRTC (PeerJS). The host's browser is the hub: it holds the lobby (names,
// colours, the route) and relays every guest's messages to the others; guests connect only to the
// host. The free public PeerJS server just introduces the browsers; game data goes browser to
// browser. PeerJS is loaded on demand so a solo ride never downloads it.

const PREFIX = 'oddcc-race-'; // namespaces our lobby codes on the shared PeerJS server
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I to misread
const CODE_LEN = 5;
export const MAX_RIDERS = 3;
export const COLORS = ['yellow', 'blue', 'orange'];
const JOIN_TIMEOUT = 12; // s to reach the host before giving up

const makeCode = () => Array.from({ length: CODE_LEN }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
export const cleanName = (s) => (s || '').toUpperCase().replace(/[^A-Z0-9 ]/g, '').replace(/\s+/g, ' ').trim().slice(0, 10) || 'RIDER';

export class Net {
  constructor() {
    this.peer = null;
    this.code = null;
    this.isHost = false;
    this.id = null; // this browser's rider id ('host' on the host)
    this.players = []; // [{ id, name, color }] in join order: index = start slot
    this.route = null; // { level, seed, pick }
    this.conns = new Map(); // host: guest id -> connection
    this.conn = null; // guest: the connection to the host
    this.onLobby = null; // () => lobby changed
    this.onMessage = null; // (msg) => game message from another rider (msg.from)
    this.onClose = null; // (reason) => the lobby is gone
  }

  get link() { return `${location.origin}${location.pathname}?race=${this.code}`; }
  get me() { return this.players.find((p) => p.id === this.id); }

  async peerLib() {
    const { Peer } = await import('peerjs');
    return Peer;
  }

  /** Open a lobby with a fresh code. */
  async host(name, color) {
    const Peer = await this.peerLib();
    this.isHost = true;
    this.id = 'host';
    this.players = [{ id: 'host', name: cleanName(name), color }];
    for (let tries = 0; tries < 4; tries++) {
      this.code = makeCode();
      try {
        this.peer = await new Promise((res, rej) => {
          const p = new Peer(PREFIX + this.code);
          p.once('open', () => res(p));
          p.once('error', (e) => { p.destroy(); rej(e); });
        });
        break;
      } catch (e) {
        if (e.type !== 'unavailable-id' || tries === 3) throw e; // that code is taken: roll another
      }
    }
    this.peer.on('connection', (c) => this.accept(c));
    this.peer.on('disconnected', () => this.peer && !this.peer.destroyed && this.peer.reconnect());
    this.lobbyChanged();
  }

  accept(c) {
    c.on('open', () => {
      if (this.players.length >= MAX_RIDERS && !this.started) {
        const bot = this.players.findLastIndex((p) => p.bot); // a person bumps a bot
        if (bot >= 0) { this.players.splice(bot, 1); this.lobbyChanged(); }
      }
      if (this.players.length >= MAX_RIDERS || this.started) { c.send({ t: 'full' }); setTimeout(() => c.close(), 300); return; }
      this.conns.set(c.peer, c);
    });
    c.on('data', (m) => this.fromGuest(c.peer, m));
    c.on('close', () => this.drop(c.peer));
    c.on('error', () => this.drop(c.peer));
  }

  fromGuest(id, m) {
    if (!m || typeof m !== 'object') return;
    if (m.t === 'hello' || m.t === 'me') {
      let p = this.players.find((q) => q.id === id);
      if (!p) {
        if (this.players.length >= MAX_RIDERS) return;
        p = { id, name: 'RIDER', color: null };
        this.players.push(p);
      }
      p.name = cleanName(m.name);
      p.color = this.freeColor(m.color, id);
      this.lobbyChanged();
      return;
    }
    // game traffic: pass it on to the other guests, and handle it here
    const out = { ...m, from: id };
    for (const [gid, c] of this.conns) if (gid !== id && c.open) c.send(out);
    this.onMessage?.(out);
  }

  /** The colour asked for, or the first one nobody else has. */
  freeColor(want, id) {
    const taken = new Set(this.players.filter((p) => p.id !== id).map((p) => p.color));
    return COLORS.includes(want) && !taken.has(want) ? want : COLORS.find((c) => !taken.has(c));
  }

  drop(id) {
    if (!this.conns.has(id) && !this.players.some((p) => p.id === id)) return;
    this.conns.delete(id);
    this.players = this.players.filter((p) => p.id !== id);
    this.lobbyChanged();
    this.onMessage?.({ t: 'left', from: id });
  }

  /** Join the lobby with this code; resolves once the host has answered with the lobby. */
  async join(code, name, color) {
    const Peer = await this.peerLib();
    this.isHost = false;
    this.code = code.toUpperCase();
    this.peer = await new Promise((res, rej) => {
      const p = new Peer();
      p.once('open', () => res(p));
      p.once('error', rej);
    });
    this.id = this.peer.id;
    await new Promise((res, rej) => {
      const timer = setTimeout(() => rej(new Error('timeout')), JOIN_TIMEOUT * 1000);
      const fail = (e) => { clearTimeout(timer); rej(e); };
      this.peer.once('error', fail);
      const c = this.peer.connect(PREFIX + this.code, { reliable: true });
      this.conn = c;
      c.on('open', () => c.send({ t: 'hello', name: cleanName(name), color }));
      c.on('data', (m) => {
        if (m?.t === 'full') { fail(new Error('full')); return; }
        if (m?.t === 'lobby') { clearTimeout(timer); res(); }
        this.fromHost(m);
      });
      c.on('close', () => this.onClose?.('host'));
    });
  }

  fromHost(m) {
    if (!m || typeof m !== 'object') return;
    if (m.t === 'lobby') {
      this.players = m.players;
      this.route = m.route;
      this.started = m.started;
      this.onLobby?.();
      return;
    }
    this.onMessage?.(m);
  }

  lobbyChanged() {
    if (!this.isHost) return;
    this.broadcast({ t: 'lobby', players: this.players, route: this.route, started: !!this.started });
    this.onLobby?.();
  }

  /** Change this rider's name or colour. */
  setMe(name, color) {
    if (this.isHost) {
      const p = this.me;
      p.name = cleanName(name);
      p.color = this.freeColor(color, p.id);
      this.lobbyChanged();
    } else this.conn?.open && this.conn.send({ t: 'me', name: cleanName(name), color });
  }

  /** Host: the route everyone will ride. */
  setRoute(route) {
    this.route = route;
    this.lobbyChanged();
  }

  setStarted(on) {
    this.started = on;
    this.lobbyChanged();
  }

  /** Host: a message from one of its bots, as if that rider had sent it. */
  sendAs(id, m) {
    const out = { ...m, from: id };
    this.broadcast(out);
  }

  /** Host: fill the empty slots with bots, or take them all out again. */
  toggleBots(names) {
    if (this.players.some((p) => p.bot)) this.players = this.players.filter((p) => !p.bot);
    else {
      let n = 0;
      while (this.players.length < MAX_RIDERS) {
        const used = new Set(this.players.map((p) => p.name));
        const name = names.find((q) => !used.has(q)) || `BOT ${++n}`;
        const id = `bot-${name}`;
        this.players.push({ id, name, color: this.freeColor(null, id), bot: true });
      }
    }
    this.lobbyChanged();
  }

  broadcast(m) { for (const c of this.conns.values()) if (c.open) c.send(m); }

  /** A game message to every other rider (guests send through the host, which relays it). */
  send(m) {
    if (this.isHost) this.broadcast({ ...m, from: 'host' });
    else if (this.conn?.open) this.conn.send(m);
  }

  close() {
    try { this.peer?.destroy(); } catch { /* already gone */ }
    this.peer = null;
    this.conns.clear();
    this.conn = null;
    this.players = [];
    this.started = false;
  }
}
