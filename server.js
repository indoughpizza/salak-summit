// SALAK SUMMIT — server online. Satu objek "Gunung" menyimpan semua pemain yang tersambung.
const MAKS_PEMAIN = 500, MAKS_ROOM = 16, MAKS_PESAN = 6000, MAKS_SIMPAN = 220000, JEDA = 180;
const LACI = new Set(['papan', 'buku', 'rombongan']);
const namaRoom = s => typeof s === 'string' && /^[a-z0-9][a-z0-9_.-]{0,47}$/.test(s);
const objek = d => d && typeof d === 'object' && !Array.isArray(d);

export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    if (u.pathname === '/ws') {
      if (req.headers.get('Upgrade') !== 'websocket') return new Response('websocket saja', { status: 426 });
      const o = req.headers.get('Origin');
      if (o && new URL(o).host !== u.host) return new Response('asal tidak dikenal', { status: 403 });
      return env.GUNUNG.get(env.GUNUNG.idFromName('salak')).fetch(req);
    }
    if (u.pathname === '/cek') { try { return await env.GUNUNG.get(env.GUNUNG.idFromName('salak')).fetch(new Request(u.origin + '/cek')); } catch (e) { return Response.json({ salah: String(e && e.message).slice(0, 300) }); } }
    return env.ASSETS.fetch(req);
  }
};

export class Gunung {
  constructor(state) {
    this.sql = state.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS dok (laci TEXT, id TEXT, isi TEXT, t INTEGER, PRIMARY KEY (laci, id))');
    this.P = new Map();   // id sambungan -> pemain
    this.R = new Map();   // nama room -> Map(id -> presence)
    this.ubah = new Map();// perubahan yang menunggu dikirim bersama
  }
  async fetch(req) {
    // pemeriksaan: laci yang aktif dan jumlah catatannya, tanpa data pemain
    if (req && new URL(req.url).pathname === '/cek') { try { return Response.json({ laci: [...LACI], isi: Object.fromEntries([...this.sql.exec('SELECT laci, COUNT(*) AS n FROM dok GROUP BY laci')].map(a => [a.laci, a.n])), online: this.P.size }); } catch (e) { return Response.json({ salahObjek: String(e && e.message).slice(0, 300), online: this.P.size }); } }
    const [klien, ws] = Object.values(new WebSocketPair());
    ws.accept();
    if (this.P.size >= MAKS_PEMAIN) { ws.close(4003, 'penuh'); return new Response(null, { status: 101, webSocket: klien }); }
    const p = { id: crypto.randomUUID().replace(/-/g, '').slice(0, 16), uid: null, ws, room: new Set(), n: 0, t: Date.now() };
    const tutup = () => this.keluarSemua(p);
    ws.addEventListener('message', e => { this.terima(p, e.data).catch(() => {}); });
    ws.addEventListener('close', tutup); ws.addEventListener('error', tutup);
    return new Response(null, { status: 101, webSocket: klien });
  }
  kirim(p, o) { try { p.ws.send(typeof o === 'string' ? o : JSON.stringify(o)); } catch (e) { this.keluarSemua(p); } }
  ke(room, o, kecuali) { const s = JSON.stringify(o), R = this.R.get(room); if (R) for (const id of R.keys()) if (id !== kecuali) { const q = this.P.get(id); if (q) this.kirim(q, s); } }
  keluar(p, room) {
    const R = this.R.get(room); if (!p.room.delete(room) || !R) return;
    R.delete(p.id); this.ubah.get(room)?.delete(p.id);
    if (R.size) this.ke(room, { t: 'x', r: room, id: p.id }); else { this.R.delete(room); this.ubah.delete(room); }
  }
  keluarSemua(p) { if (!this.P.delete(p.id)) return; for (const r of [...p.room]) this.keluar(p, r); try { p.ws.close(); } catch (e) {} }
  siarkan() {
    this.jam = null;
    for (const [room, U] of this.ubah) {
      const R = this.R.get(room); if (!R || !U.size) continue;
      const isi = [...U].filter(id => R.has(id)).map(id => [id, this.P.get(id)?.uid, R.get(id)]);
      U.clear(); if (isi.length) this.ke(room, { t: 'u', r: room, a: isi });
    }
  }
  tandai(room, id) { let U = this.ubah.get(room); if (!U) this.ubah.set(room, U = new Set()); U.add(id); if (!this.jam) this.jam = setTimeout(() => this.siarkan(), JEDA); }
  async terima(p, s) {
    if (typeof s !== 'string' || s.length > MAKS_SIMPAN) return;
    const k = Date.now(); if (k - p.t > 1000) { p.t = k; p.n = 0; } if (++p.n > 40) return; // terlalu cepat: abaikan
    let m; try { m = JSON.parse(s); } catch (e) { return; } if (!objek(m)) return;
    if (m.t === 'hai') {
      if (p.uid || typeof m.k !== 'string' || m.k.length < 20 || m.k.length > 80) return;
      // kunci rahasia tetap di HP pemain; yang dilihat orang lain hanya sidik jarinya
      const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('salak:' + m.k)));
      p.uid = 'u_' + [...h].slice(0, 11).map(b => b.toString(16).padStart(2, '0')).join('');
      this.P.set(p.id, p); return this.kirim(p, { t: 'hai', id: p.id, uid: p.uid });
    }
    if (m.t === 'ping') return this.kirim(p, { t: 'pong' });
    if (!this.P.has(p.id)) return;
    if (m.t === 'j' && namaRoom(m.r)) {
      if (!p.room.has(m.r) && p.room.size >= MAKS_ROOM) return this.kirim(p, { t: 'j', r: m.r, e: 'limit_reached' });
      let R = this.R.get(m.r); if (!R) this.R.set(m.r, R = new Map());
      p.room.add(m.r); R.set(p.id, objek(m.d) && s.length < MAKS_PESAN ? m.d : {}); this.tandai(m.r, p.id);
      return this.kirim(p, { t: 'j', r: m.r, a: [...R].filter(q => q[0] !== p.id).map(([id, d]) => [id, this.P.get(id)?.uid, d]) });
    }
    if (m.t === 'l') return this.keluar(p, m.r);
    if (m.t === 'p' && p.room.has(m.r) && objek(m.d) && s.length < MAKS_PESAN) { this.R.get(m.r).set(p.id, m.d); return this.tandai(m.r, p.id); }
    if (m.t === 'e' && p.room.has(m.r) && typeof m.k === 'string' && m.k.length < 49 && s.length < MAKS_PESAN) return this.ke(m.r, { t: 'e', r: m.r, k: m.k, id: p.id, uid: p.uid, d: m.d });
    // simpanan: tiap pemain hanya bisa menulis miliknya sendiri
    if (m.t === 'tulis' && objek(m.d)) {
      const pribadi = m.c === 'simpan'; if (!pribadi && (!LACI.has(m.c) || s.length > (m.c === 'rombongan' ? 15000 : MAKS_PESAN))) return this.kirim(p, { t: 'ok', n: m.n, e: 1 });
      this.sql.exec('INSERT OR REPLACE INTO dok VALUES (?, ?, ?, ?)', m.c, p.uid, JSON.stringify(m.d), k);
      if (!pribadi) for (const q of this.P.values()) if (q.ikut?.has(m.c)) this.kirim(q, { t: 'd', c: m.c, id: p.uid, d: m.d });
      return this.kirim(p, { t: 'ok', n: m.n });
    }
    if (m.t === 'baca') {
      if (m.c === 'simpan') { const a = [...this.sql.exec('SELECT isi FROM dok WHERE laci = ? AND id = ?', 'simpan', p.uid)]; return this.kirim(p, { t: 'ok', n: m.n, d: a[0] ? JSON.parse(a[0].isi) : null }); }
      if (!LACI.has(m.c)) return this.kirim(p, { t: 'ok', n: m.n, e: 1 });
      (p.ikut ||= new Set()).add(m.c);
      return this.kirim(p, { t: 'ok', n: m.n, d: [...this.sql.exec('SELECT id, isi FROM dok WHERE laci = ? AND t > ? ORDER BY t DESC LIMIT 2000', m.c, m.c === 'buku' ? k - 8 * 864e5 : 0)].map(a => [a.id, JSON.parse(a.isi)]) });
    }
  }
}
