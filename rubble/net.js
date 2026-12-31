// One small interface over three transports: Claude rooms, PeerJS (self-hosted copy) and same-browser tabs
const wait = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r(null), ms))]);
export async function openNet() {
  const q = new URLSearchParams(location.search).get('net');
  if (q === 'tabs') return new TabNet();
  if (window.claude?.use && q !== 'peer') { const room = await wait(window.claude.use('room').catch(() => null), 70000); return room ? new ClaudeNet(room) : null; }
  if (/^https?:$/.test(location.protocol)) return new PeerNet(); return null;
}
// Claude room: everything travels in presence, which anyone in the room may set
class ClaudeNet {
  constructor(r) { this.kind = 'claude'; this.room = r; this.cur = null; r.onPeers(() => { }, () => { this.dead = true; }); }
  lobby(p) { this.room.presence(p).catch(() => { }); }
  lobbyPeers() { return this.room.peers().filter(p => p.kind === 'viewer' && !p.sameTab); }
  async join(code) { this.cur = await this.room.join('court-' + code.toLowerCase()); this.cur.onPeers(() => { }, () => { this.lost?.(); }); }
  set(p) { this.cur?.presence(p).catch(() => { }); }
  peers() { return this.cur ? this.cur.peers().filter(p => p.kind === 'viewer').map(p => ({ id: p.peer, me: p.sameTab, p: p.presence })) : []; }
  leave() { const c = this.cur; this.cur = null; c?.leave().catch(() => { }); }
}
class TabNet {
  constructor() { this.kind = 'tabs'; this.id = 't' + Math.random().toString(36).slice(2, 8); this.others = new Map(); this.mine = {}; this.lob = {}; this.lobs = new Map(); this.lc = new BroadcastChannel('rg-lobby'); this.lc.onmessage = e => this.lobs.set(e.data.id, { presence: e.data.p, t: Date.now() }); setInterval(() => this.lc.postMessage({ id: this.id, p: this.lob }), 500); }
  lobby(p) { Object.assign(this.lob, p); } lobbyPeers() { return [...this.lobs.values()].filter(o => Date.now() - o.t < 3000); }
  async join(code) { this.ch = new BroadcastChannel('rg-' + code); this.others.clear(); this.ch.onmessage = e => e.data.bye ? this.others.delete(e.data.id) : this.others.set(e.data.id, { p: e.data.p, t: Date.now() }); this.mine = {}; this.iv = setInterval(() => this.ch.postMessage({ id: this.id, p: this.mine }), 50); }
  set(p) { for (const k in p) p[k] === null ? delete this.mine[k] : this.mine[k] = p[k]; }
  peers() { return [{ id: this.id, me: true, p: this.mine }, ...[...this.others].filter(([, o]) => Date.now() - o.t < 8000).map(([id, o]) => ({ id, p: o.p }))]; }
  leave() { clearInterval(this.iv); this.ch?.postMessage({ id: this.id, bye: 1 }); this.ch?.close(); this.ch = null; this.others.clear(); }
}
// WebRTC star: the room creator relays everyone's state
class PeerNet {
  constructor() { this.kind = 'peer'; this.mine = {}; this.all = {}; this.id = 'me'; }
  lobby() { } lobbyPeers() { return []; }
  async join(code, create) {
    if (!window.Peer) await new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js'; s.onload = ok; s.onerror = () => no(Error('Could not load the connection library')); document.head.append(s); });
    const key = 'rubble1-' + code.toLowerCase(), opt = window.PEER_OPT || {}; this.mine = {}; this.all = {}; this.conns = new Map(); this.host = !!create;
    this.peer = create ? new Peer(key, opt) : new Peer(opt);
    await new Promise((ok, no) => { const to = setTimeout(() => no(Error('No answer from that room')), 15000); this.peer.on('error', e => { clearTimeout(to); no(Error(e.type === 'peer-unavailable' ? 'No room with that code' : e.type === 'unavailable-id' ? 'That code is taken' : 'Connection failed: ' + e.type)); });
      this.peer.on('open', id => { this.id = id; if (create) { clearTimeout(to); this.peer.on('connection', c => { this.conns.set(c.peer, c); c.on('data', p => { this.all[c.peer] = p; }); c.on('close', () => { this.conns.delete(c.peer); delete this.all[c.peer]; }); }); ok(); } else { const c = this.up = this.peer.connect(key, { reliable: true, serialization: 'json' }); c.on('open', () => { clearTimeout(to); ok(); }); c.on('data', a => { this.all = a; }); c.on('close', () => this.lost?.()); } }); });
    const out = new Map(), push = (c, d) => { if (!c?.open) return; const j = JSON.stringify(d), o = out.get(c) || { t: 0 }, now = Date.now(); if (j === o.j && now - o.t < 700) return; if ((c.dataChannel?.bufferedAmount || 0) > 20000) return; out.set(c, { j, t: now }); c.send(d); }; this.iv = setInterval(() => { if (this.host) { const a = { ...this.all, [this.id]: this.mine }; for (const c of this.conns.values()) push(c, a); } else push(this.up, this.mine); }, 45);
  }
  set(p) { for (const k in p) p[k] === null ? delete this.mine[k] : this.mine[k] = p[k]; }
  peers() { return [{ id: this.id, me: true, p: this.mine }, ...Object.entries(this.all).filter(([i]) => i !== this.id).map(([id, p]) => ({ id, p }))]; }
  leave() { clearInterval(this.iv); this.peer?.destroy(); this.peer = null; this.all = {}; }
}
