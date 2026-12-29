/* =====================================================================
 * 《麥特帝國》 world.js — 階段二：地圖、尋路、三態迷霧、鏡頭與繪圖
 * 依賴 config.js。座標單位為「格」，左上角 (0,0)。
 * 模擬部分只用種子亂數，同樣的種子必定產生同樣的地圖。
 * ===================================================================== */
(function (root) {
'use strict';
const C = root.CONFIG || (typeof require !== 'undefined' ? require('./config.js') : null);
const G = C.RULES.mapgen;
const KINDS = Object.keys(C.NODES);                 // 節點種類 ↔ 數字代碼(索引+1)
const DX = [1, -1, 0, 0, 1, 1, -1, -1], DY = [0, 0, 1, -1, 1, -1, 1, -1];
const FAR = 65535;
const FOG = { UNSEEN: 0, SEEN: 1, VISIBLE: 2 };

function makeNoise(seed) {
  const g = new Float32Array(1024); let r = seed | 0;
  for (let i = 0; i < 1024; i++) { r = Math.imul(r ^ r >>> 15, 2246822519) + i * 3266489917 | 0; g[i] = ((r ^ r >>> 13) >>> 0) / 4294967296; }
  const at = (x, y) => g[(x & 31) + (y & 31) * 32];
  return (x, y, s) => { x /= s; y /= s; const a = Math.floor(x), b = Math.floor(y), u = x - a, v = y - b, m = u * u * (3 - 2 * u), n = v * v * (3 - 2 * v); return (at(a, b) * (1 - m) + at(a + 1, b) * m) * (1 - n) + (at(a, b + 1) * (1 - m) + at(a + 1, b + 1) * m) * n; };
}

/* 抽籤決定每位玩家的出生位置，自己和電腦用同一套規則 */
function seating(teams, seed) {
  if (seed === undefined) { const seats = []; teams.map((_, i) => i).sort((x, y) => teams[x] - teams[y] || x - y).forEach((p, i) => { seats[p] = i; }); return seats; }   // 舊存檔的排法，地形才對得上
  let r = (seed * 2654435761) >>> 0; const rnd = () => { r = (Math.imul(r ^ r >>> 15, 2246822519) + 0x9E3779B9) >>> 0; return (r >>> 8) / 16777216; }, mix = L => { for (let i = L.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [L[i], L[j]] = [L[j], L[i]]; } return L; };
  const all = teams.map((_, i) => i), block = t => mix(all.filter(i => teams[i] === t)), mine = block(teams[0]), order = [...mine, ...mix([...new Set(teams)].filter(t => t !== teams[0])).flatMap(block)], P = order.length, X = C.RULES.spacing;
  const gap = order.map((p, k) => (teams[p] !== teams[order[(k + 1) % P]] ? X.foe : X.ally) * (1 + (rnd() - 0.5) * 2 * X.wobble)), sum = gap.reduce((a, b) => a + b, 0), angles = [], depth = all.map(() => 1 + (rnd() - 0.5) * 2 * X.depth); let a = 0; order.forEach((p, k) => { angles[p] = a / sum; a += gap[k]; });
  const last = mine.length - 1; return { angles, depth, banks: [-gap[P - 1] / 2 / sum, angles[mine[last]] + gap[last] / 2 / sum] };   // angles：圓周位置 0–1；banks：大河地圖的河道方向
}

/* ---------- 世界 ---------- */
class World {
  constructor(opt) {
    this.players = opt.players; this.seats = opt.seats || null; this.ringOf = this.seats && this.seats.angles ? this.seats : null; this.teams = opt.teams || opt.players.map((_, i) => i); this.size = opt.size || C.RULES.maps.small; this.map = C.RULES.mapTypes[opt.map] || C.RULES.mapTypes.lakes; this.sight = opt.sight || 'normal';
    this.n = this.size * this.size;
    for (let tries = 0; ; tries++) {
      if (tries > 60) throw new Error('地圖生成失敗，請換一個種子');
      this.seed = (opt.seed | 0) + tries; this.rng = this.seed;
      this.reset(); this.generate();
      if (this.fair()) break;
    }
    this.fogs = this.players.map((_, i) => new Fog(this, i, i === 0 ? this.sight : 'normal'));
  }
  reset() {
    this.nextId = 1; this.version = 0; this.fields = new Map();
    this.terrain = new Uint8Array(this.n);          // 0 水、1 沙岸、2 草地、3 乾草
    this.nodeAt = new Int32Array(this.n);           // 固定資源的 id
    this.buildAt = new Int32Array(this.n);          // 建築的 id
    this.solid = new Uint8Array(this.n);
    this.kindAt = new Uint8Array(this.n);           // 固定資源的種類編號，0＝沒有
    this.animals = new Map();                       // 只有動物，省得每次掃過所有樹木
    this.pacts = new Map(); this.gates = new Map(); this.shut = new Map(); this.barrier = null;   // 城門格子→主人；各隊的通行圖；和平條約的光牆
    this.nodes = new Map(); this.units = new Map(); this.buildings = new Map(); this.starts = [];
  }
  random() { let t = this.rng = (this.rng + 0x6D2B79F5) | 0; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; }
  inside(x, y) { return x >= 0 && y >= 0 && x < this.size && y < this.size; }
  cell(x, y) { return Math.floor(y) * this.size + Math.floor(x); }
  refresh(c) { const b = this.buildAt[c] && this.buildings.get(this.buildAt[c]), gate = b && b.type === 'gate'; if (gate) this.gates.set(c, b.owner); else this.gates.delete(c); this.solid[c] = this.terrain[c] === 0 || this.nodeAt[c] || (this.barrier && this.barrier[c]) || (b && !gate && !C.BUILDINGS[b.type].walkable) ? 1 : 0; }
  touch() { this.version++; this.fields.clear(); this.shut.clear(); }
  /* 國與國的約定：ally 同盟、neutral 停戰；沒有紀錄就看隊伍 */
  pact(a, b) { return this.pacts.get(Math.min(a, b) * 64 + Math.max(a, b)); }
  setPact(a, b, k) { const i = Math.min(a, b) * 64 + Math.max(a, b); if (k) this.pacts.set(i, k); else this.pacts.delete(i); this.touch(); }
  friend(a, b) { return this.teams[a] === this.teams[b] || (this.pacts.size > 0 && this.pact(a, b) === 'ally'); }
  /* 通行圖的代號：有私下約定時每國各算各的 */
  side(o) { return this.pacts.size ? 'p' + o : this.teams[o]; }
  /* 城門只有自己人能過：對敵隊來說，那幾格是實心的 */
  solidOf(o) {
    if (o === undefined || !this.gates.size) return this.solid; const t = this.side(o); let a = this.shut.get(t);
    if (!a) { a = this.solid; for (const [c, g] of this.gates) if (!this.friend(g, o)) { if (a === this.solid) a = this.solid.slice(); a[c] = 1; } this.shut.set(t, a); } return a;
  }
  /* 國界：每一格屬於最近的出生點；兩隊交界處立起光牆 */
  raiseBarrier() {
    const S = this.size, own = new Int16Array(this.n), B = this.barrier = new Uint8Array(this.n);
    for (let c = 0; c < this.n; c++) { const x = c % S + 0.5, y = (c / S | 0) + 0.5; let best = 0, bd = 1e9; this.starts.forEach((s, i) => { const d = Math.hypot(s.x - x, s.y - y); if (d < bd) { bd = d; best = i; } }); own[c] = this.teams[best]; }
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const c = y * S + x, o = own[c]; if ((x < S - 1 && own[c + 1] !== o) || (y < S - 1 && (own[c + S] !== o || (x < S - 1 && own[c + S + 1] !== o) || (x > 0 && own[c + S - 1] !== o)))) B[c] = 1; }
    this.owns = own; for (let c = 0; c < this.n; c++) if (B[c]) this.refresh(c); this.touch();
  }
  dropBarrier() { const B = this.barrier; if (!B) return; this.barrier = null; for (let c = 0; c < this.n; c++) if (B[c]) this.refresh(c); this.touch(); }

  /* ----- 生成 ----- */
  generate() {
    const S = this.size, h = (S - 1) / 2, P = this.players.length, n1 = makeNoise(this.seed), n2 = makeNoise(this.seed * 3 + 7), n3 = makeNoise(this.seed * 7 + 13);
    const spin = this.random() * Math.PI * 2, ring = S * 0.33;
    for (let i = 0; i < P; i++) { const a = spin + (this.ringOf ? this.ringOf.angles[i] * P : this.seats ? this.seats[i] : i) * Math.PI * 2 / P; const R = ring * (this.ringOf ? this.ringOf.depth[i] : 1); this.starts.push({ x: Math.round(h + Math.cos(a) * R), y: Math.round(h + Math.sin(a) * R) }); }
    const M = this.map, wet = M.water ? this.basin(M.water, spin, ring, n1) : null, lake = G.lake + (M.lake || 0), dry = 0.55 + (M.dry || 0), wood = G.forest + (M.forest || 0), stray = M.stray || 0.018;
    const near = (x, y) => Math.min(...this.starts.map(s => Math.hypot(x - s.x, y - s.y)));
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const v = n1(x, y, 9) * 0.75 + n1(x + 50, y, 4) * 0.25, d = near(x, y), c = this.cell(x, y);
      const land = n3(x, y, 12) > dry ? 3 : 2, k = wet && d > 11.5 ? wet(x, y) : -1;
      this.terrain[c] = k >= 0 ? k : d > 13 && v < lake + 0.08 ? 0 : d > 12 && v < lake + 0.13 ? 1 : M.sand ? (n3(x, y, 9) > 0.6 ? 3 : 1) : land;
      this.refresh(c);
    }
    for (const s of this.starts) {                  // 每位玩家同樣的一套資源，只有方位不同
      const turn = this.random() * Math.PI * 2, flip = this.random() < 0.5 ? 1 : -1;
      G.kit.forEach((k, i) => this.patch(k, s, turn + flip * i * Math.PI * 2 / G.kit.length));
      G.outer.forEach((k, i) => this.patch(k, s, turn + 0.5 + flip * i * Math.PI * 2 / G.outer.length));
    }
    if (M.water === 'oasis') this.grove(h, ring);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const c = this.cell(x, y); if (this.solid[c] || near(x, y) < G.clear) continue;
      let crowd = false; for (let k = 0; k < 8 && !crowd; k++) { const a = x + DX[k], b = y + DY[k], q = this.inside(a, b) && this.nodes.get(this.nodeAt[this.cell(a, b)]); crowd = !!q && q.kind !== 'forest'; }
      if (!crowd && (n2(x, y, 7) > wood || this.random() < stray)) this.addNode('forest', x, y);
    }
    this.touch();
  }
  /* 特殊水域：回傳函式，-1＝照一般地形、0 水、1 沙、2 草 */
  basin(kind, spin, ring, n) {
    const h = (this.size - 1) / 2, P = this.players.length;
    if (kind === 'river') {   // 兩段河道從中央流向邊界，剛好隔開第 0 隊與其他人
      const mates = Math.max(1, Math.min(P - 1, this.teams.filter(t => t === this.teams[0]).length)), rays = this.ringOf ? this.ringOf.banks.map(q => spin + q * Math.PI * 2) : [-0.5, mates - 0.5].map(i => spin + i * Math.PI * 2 / P), first = 5 + this.random() * 3, gap = ring * 0.72;
      return (x, y) => { let d = 99, t = 0; for (const a of rays) { const X = x - h, Y = y - h, c = Math.cos(a), s = Math.sin(a), u = Math.max(0, X * c + Y * s), bend = Math.sin(u * 0.16 + a) * Math.min(1.8, u * 0.12), q = u > 0 ? Math.abs(-X * s + Y * c - bend) : Math.hypot(X, Y); if (q < d) { d = q; t = u; } } d += (n(x, y, 3) - 0.5) * 1.3; const ford = Math.abs(((t - first) % gap + gap) % gap - 2.4) < 2.4 && t > first - 1; return d < 2.7 ? (ford ? 1 : 0) : d < 3.9 ? 1 : -1; };
    }
    const r = kind === 'bay' ? Math.max(8, ring - 13) : Math.max(3, ring * 0.16);
    return (x, y) => { const d = Math.hypot(x - h, y - h) + (n(x, y, 6) - 0.5) * (kind === 'bay' ? 7 : 2.5); return d < r ? 0 : d < r + 1.4 ? 1 : kind === 'oasis' && d < r + 6 ? 2 : -1; };
  }
  /* 沙漠中央的綠洲：樹林環繞，夾雜鐵礦與銀礦 */
  grove(h, ring) {
    const r = Math.max(3, ring * 0.16), P = this.players.length, S = this.size;
    for (let i = 0; i < P * 2; i++) { const a = i * Math.PI / P + 0.3, kind = i % 2 ? 'ironbed' : 'silvein'; for (let k = 0; k < 3; k++) { const x = Math.round(h + Math.cos(a + k * 0.12) * (r + 4.2 + k % 2)), y = Math.round(h + Math.sin(a + k * 0.12) * (r + 4.2 + k % 2)); if (this.inside(x, y) && !this.solid[this.cell(x, y)]) this.addNode(kind, x, y); } }
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const d = Math.hypot(x - h, y - h); if (d < r + 9 && d > r + 1 && !this.solid[this.cell(x, y)] && this.random() < 0.3) this.addNode('forest', x, y); }
  }
  patch(k, s, angle) {
    const S = this.size, ox = Math.max(3, Math.min(S - 4, s.x + Math.cos(angle) * k.dist)), oy = Math.max(3, Math.min(S - 4, s.y + Math.sin(angle) * k.dist)), animal = !!C.NODES[k.node].animal, spots = [];
    for (let y = Math.floor(oy) - 7; y <= oy + 7; y++) for (let x = Math.floor(ox) - 7; x <= ox + 7; x++) {
      if (!this.inside(x, y) || this.solid[this.cell(x, y)] || Math.max(Math.abs(x - s.x), Math.abs(y - s.y)) < 4) continue;
      spots.push([Math.hypot(x - ox, y - oy) + this.random() * 0.9, x, y]);
    }
    spots.sort((a, b) => a[0] - b[0]);
    for (let i = 0; i < k.n && i < spots.length; i++) { const n = this.addNode(k.node, spots[i][1], spots[i][2]); n.home = animal ? [ox, oy] : null; }
  }
  /* 檢查每位玩家：起始資源數量正確、走得到，而且彼此連通 */
  fair() {
    const f = this.flow('fair', [this.cell(this.starts[0].x, this.starts[0].y)]);
    const open = (x, y) => { for (let k = 0; k < 8; k++) if (this.inside(x + DX[k], y + DY[k]) && f[this.cell(x + DX[k], y + DY[k])] < FAR) return true; return false; };
    const want = {}; G.kit.forEach(k => { want[k.node] = (want[k.node] || 0) + k.n; });
    for (const s of this.starts) {
      if (f[this.cell(s.x, s.y)] === FAR) return false;
      const got = {}; for (const n of this.nodes.values()) if (Math.hypot(n.x - s.x, n.y - s.y) < 18 && open(Math.floor(n.x), Math.floor(n.y))) got[n.kind] = (got[n.kind] || 0) + 1;
      for (const k in want) if ((got[k] || 0) < want[k] * 0.6) return false;
    }
    return true;
  }

  /* ----- 物件 ----- */
  addNode(kind, x, y) {
    const d = C.NODES[kind], n = { id: this.nextId++, kind, x: Math.floor(x) + 0.5, y: Math.floor(y) + 0.5, amount: d.amount, max: d.amount };
    if (d.animal) Object.assign(n, { alive: true, hp: d.animal.hp, face: 1, calm: 0, run: 0, tx: n.x, ty: n.y }), this.animals.set(n.id, n); else { const c = this.cell(x, y); this.nodeAt[c] = n.id; this.kindAt[c] = KINDS.indexOf(kind) + 1; this.refresh(c); }
    this.nodes.set(n.id, n); return n;
  }
  removeNode(n) { this.nodes.delete(n.id); this.animals.delete(n.id); if (!C.NODES[n.kind].animal) { const c = this.cell(n.x, n.y); this.nodeAt[c] = this.kindAt[c] = 0; this.refresh(c); this.touch(); } }
  addBuilding(type, owner, x, y, done) {
    const d = C.BUILDINGS[type], b = { id: this.nextId++, type, owner, x, y, size: d.size, progress: done ? 1 : 0, hp: 1, maxHp: 1, queue: [] };
    this.buildings.set(b.id, b); for (const c of this.cellsOf(b)) { this.buildAt[c] = b.id; this.refresh(c); } this.touch(); return b;
  }
  removeBuilding(b) { this.buildings.delete(b.id); for (const c of this.cellsOf(b)) { this.buildAt[c] = 0; this.refresh(c); } this.touch(); }
  addUnit(type, owner, x, y) { const u = { id: this.nextId++, type, owner, x, y, hp: C.UNITS[type].hp, task: null, carry: { res: null, amt: 0 }, face: 1, stuck: 0, moving: 0, working: 0 }; this.units.set(u.id, u); return u; }
  cellsOf(b) { const a = []; for (let j = 0; j < b.size; j++) for (let i = 0; i < b.size; i++) a.push(this.cell(b.x + i, b.y + j)); return a; }
  center(b) { return { x: b.x + b.size / 2, y: b.y + b.size / 2 }; }
  /* 點到建築外緣的距離 */
  gap(p, b) { const dx = Math.max(b.x - p.x, 0, p.x - b.x - b.size), dy = Math.max(b.y - p.y, 0, p.y - b.y - b.size); return Math.hypot(dx, dy); }

  /* ----- 尋路：以目標為起點的距離場，同目標的單位共用 ----- */
  /* limit：只算到這個距離為止（10＝一格），近距離追擊和採集用，省下整張地圖的運算 */
  flow(key, seeds, limit, o, through) {
    const wall = through || this.solidOf(o); if (wall !== this.solid) key += '|' + this.side(o); const hit = this.fields.get(key); if (hit) return hit;
    const f = new Uint16Array(this.n).fill(FAR), S = this.size, solid = wall, Q = this.buckets || (this.buckets = Array.from({ length: 15 }, () => [])), top = limit || FAR - 20; let left = seeds.length;
    for (let i = 0; i < 15; i++) Q[i].length = 0; for (const s of seeds) { f[s] = 0; Q[0].push(s); }
    for (let d = 0; left > 0; d++) {
      const q = Q[d % 15];
      while (q.length) {
        const c = q.pop(); left--; if (f[c] !== d || d > top) continue;
        const x = c % S, L = x > 0, R = x < S - 1, U = c >= S, D = c < this.n - S, free = !solid[c], a = d + 10, b = d + 14; let n;
        const l = L && !solid[c - 1], r = R && !solid[c + 1], u = U && !solid[c - S], w = D && !solid[c + S];
        if (l && a < f[n = c - 1]) { f[n] = a; Q[a % 15].push(n); left++; } if (r && a < f[n = c + 1]) { f[n] = a; Q[a % 15].push(n); left++; }
        if (u && a < f[n = c - S]) { f[n] = a; Q[a % 15].push(n); left++; } if (w && a < f[n = c + S]) { f[n] = a; Q[a % 15].push(n); left++; }
        if (L && U && (!free || (l && u)) && !solid[n = c - S - 1] && b < f[n]) { f[n] = b; Q[b % 15].push(n); left++; } if (R && U && (!free || (r && u)) && !solid[n = c - S + 1] && b < f[n]) { f[n] = b; Q[b % 15].push(n); left++; }
        if (L && D && (!free || (l && w)) && !solid[n = c + S - 1] && b < f[n]) { f[n] = b; Q[b % 15].push(n); left++; } if (R && D && (!free || (r && w)) && !solid[n = c + S + 1] && b < f[n]) { f[n] = b; Q[b % 15].push(n); left++; }
      }
    }
    if (this.fields.size > 260) this.fields.delete(this.fields.keys().next().value);
    this.fields.set(key, f); return f;
  }
  flowCell(c, o) { return this.flow('c' + c, [c], 0, o); }
  flowNear(c, limit = 130, o) { return (!this.gates.size && this.fields.get('c' + c)) || this.flow('n' + limit + ':' + c, [c], limit, o); }
  flowBuilding(b, o) { return this.flow('b' + b.id, this.cellsOf(b), 0, o); }
  /* 被城牆擋死時用的路線：把敵方城牆當成可以打穿的路 */
  flowBreach(c, o) { const t = this.side(o); let a = this.shut.get('x' + t); if (!a) { a = this.solidOf(o).slice(); for (const b of this.buildings.values()) if (C.BUILDINGS[b.type].cls === 'wall' && this.teams[b.owner] !== this.teams[o] && !this.pact(b.owner, o)) for (const q of this.cellsOf(b)) a[q] = 0; this.shut.set('x' + t, a); } return this.flow('x' + c, [c], 0, o, a); }
  /* 單位往 f 走的下一步如果是敵方城牆，回傳那段牆 */
  blocker(u, f) {
    const S = this.size, x = Math.floor(u.x), y = Math.floor(u.y), a = this.shut.get('x' + this.side(u.owner)), S0 = this.solidOf(u.owner); let best = -1, bv = f[y * S + x];
    for (let k = 0; k < 8; k++) { const i = x + DX[k], j = y + DY[k]; if (!this.inside(i, j)) continue; const n = j * S + i; if (f[n] >= bv) continue; if (k > 3 && a && (a[y * S + i] || a[j * S + x] || S0[y * S + i] || S0[j * S + x])) continue; bv = f[n]; best = n; }
    const b = best >= 0 && S0[best] && this.buildings.get(this.buildAt[best]); return b && this.teams[b.owner] !== this.teams[u.owner] && !this.pact(b.owner, u.owner) ? b : null;
  }
  /* 走向格子 c：夠近就只算附近；遠的話整隊共用帶頭格子 lead 的路線 */
  route(u, c, lead) {
    const S = this.size, x = Math.floor(u.x), y = Math.floor(u.y), here = y * S + x, dx = Math.abs(x - c % S), dy = Math.abs(y - (c / S | 0));
    if (dx < 9 && dy < 9) { const f = this.flowNear(c, 130, u.owner); if (f[here] < FAR || (this.solidOf(u.owner)[here] && [here - 1, here + 1, here - S, here + S].some(n => f[n] < FAR))) { if (lead !== undefined && u.task) u.task.solo = true; return f; } }
    /* 一旦改走自己的路線就不再切回帶頭路線，否則會在兩條路線的交界來回抖動 */
    const k = u.task || {}; if (lead !== undefined && lead !== c && !k.solo) { const f = this.flowCell(lead, u.owner); if (f[here] > 60 && f[here] < FAR) return f; k.solo = true; }
    return this.flowCell(c, u.owner);
  }
  /* 往目標走一步；回傳 false 代表走不到 */
  walk(u, f, gx, gy, step) {
    const solid = this.solidOf(u.owner), S = this.size, x = Math.floor(u.x), y = Math.floor(u.y), c = y * S + x; let tx = gx, ty = gy;
    if (f[c] === FAR && !solid[c]) return false;
    if (f[c] !== 0 || solid[c]) {
      let best = -1, bv = solid[c] ? FAR : f[c];
      for (let k = 0; k < 8; k++) { const a = x + DX[k], b = y + DY[k]; if (!this.inside(a, b)) continue; const n = b * S + a; if (f[n] >= bv || (solid[n] && f[n])) continue; if (k > 3 && !solid[n] && (solid[y * S + a] || solid[b * S + x])) continue; bv = f[n]; best = n; }
      if (best < 0) return false;
      tx = best % S + 0.5; ty = ((best / S) | 0) + 0.5;
      if (u.stuck > 12) { tx = x + 0.5; ty = y + 0.5; if (Math.hypot(u.x - tx, u.y - ty) < 0.1) u.stuck = 0; }
    }
    const dx = tx - u.x, dy = ty - u.y, d = Math.hypot(dx, dy); if (d < 0.02) return true;
    const k = Math.min(step, d) / d, nx = u.x + dx * k, ny = u.y + dy * k, ox = u.x, oy = u.y;
    if (Math.abs(dx) > 0.05) u.face = dx > 0 ? 1 : -1;
    if (!solid[this.cell(nx, ny)] || solid[c]) { u.x = nx; u.y = ny; } else if (!solid[this.cell(nx, u.y)]) u.x = nx; else if (!solid[this.cell(u.x, ny)]) u.y = ny;
    if (Math.abs(u.x - ox) + Math.abs(u.y - oy) < step * 0.2) u.stuck++;
    u.moving = 3; return true;
  }
  /* 由近到遠找一個空格；ok(c) 可加條件 */
  freeNear(x, y, ok) {
    x = Math.floor(x); y = Math.floor(y);
    for (let r = 0; r < this.size; r++) for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) if (Math.max(Math.abs(i), Math.abs(j)) === r && this.inside(x + i, y + j)) { const c = this.cell(x + i, y + j); if (!this.solid[c] && (!ok || ok(c))) return { x: x + i + 0.5, y: y + j + 0.5, c }; }
    return null;
  }
  tickAnimals(dt) {
    let people = null; this.beat = (this.beat || 0) + 1;
    for (const n of this.animals.values()) {
      const a = C.NODES[n.kind].animal; if (!a || !n.alive) continue;
      n.calm -= dt; n.run -= dt;
      if (a.flee && n.run <= 0 && n.calm <= 0 && (this.beat + n.id) % 5 === 0) { if (!people) people = [...this.units.values()]; const u = people.find(p => Math.hypot(p.x - n.x, p.y - n.y) < a.flee); if (u) { const d = Math.hypot(n.x - u.x, n.y - u.y) || 1; n.tx = n.x + (n.x - u.x) / d * 3; n.ty = n.y + (n.y - u.y) / d * 3; n.run = 1.3; n.calm = 5; } }
      if (n.run <= 0 && this.random() < dt * 0.22) { const h = n.home || [n.x, n.y]; n.tx = h[0] + (this.random() - 0.5) * 5; n.ty = h[1] + (this.random() - 0.5) * 5; }
      const dx = n.tx - n.x, dy = n.ty - n.y, d = Math.hypot(dx, dy); if (d < 0.1) continue;
      const v = Math.min(d, (n.run > 0 ? a.speed : 0.35) * dt) / d, nx = n.x + dx * v, ny = n.y + dy * v;
      if (this.inside(nx, ny) && !this.solid[this.cell(nx, ny)]) { n.x = nx; n.y = ny; n.face = dx > 0 ? 1 : -1; } else { n.tx = n.x; n.ty = n.y; }
    }
  }
}

/* ---------- 三態迷霧 ---------- */
class Fog {
  constructor(world, player, sight) {
    this.w = world; this.player = player; this.sight = sight || 'normal'; this.state = new Uint8Array(world.n); this.memory = new Uint8Array(world.n); this.ghosts = new Map();
    if (this.sight !== 'normal') { this.state.fill(FOG.SEEN); for (let c = 0; c < world.n; c++) { const n = world.nodeAt[c] && world.nodes.get(world.nodeAt[c]); this.memory[c] = n ? KINDS.indexOf(n.kind) + 1 : 0; } }
  }
  at(x, y) { return this.w.inside(x, y) ? this.state[this.w.cell(x, y)] : FOG.UNSEEN; }
  update() {
    const w = this.w, st = this.state, S = w.size;
    if (this.sight === 'open') st.fill(FOG.VISIBLE); else for (let c = 0; c < w.n; c++) if (st[c] === FOG.VISIBLE) st[c] = FOG.SEEN;
    const look = (x, y, r) => { const r2 = r * r, y1 = Math.min(S - 1, Math.floor(y + r)), x1 = Math.min(S - 1, Math.floor(x + r)); for (let j = Math.max(0, Math.floor(y - r)); j <= y1; j++) for (let i = Math.max(0, Math.floor(x - r)); i <= x1; i++) if ((i + 0.5 - x) ** 2 + (j + 0.5 - y) ** 2 <= r2) st[j * S + i] = FOG.VISIBLE; };
    const us = o => w.friend(o, this.player);   // 盟友共享視野
    for (const u of w.units.values()) if (us(u.owner)) look(u.x, u.y, C.UNITS[u.type].sight);
    for (const b of w.buildings.values()) if (b.type !== 'wall' && us(b.owner)) { const m = w.center(b); look(m.x, m.y, b.progress < 1 ? b.size / 2 + 1.5 : C.BUILDINGS[b.type].sight + b.size / 2); }
    /* 看得到的格子才更新記憶：樹被別人砍掉，沒去看就不會知道 */
    for (let c = 0; c < w.n; c++) if (st[c] === FOG.VISIBLE) this.memory[c] = w.kindAt[c]; this.version = (this.version || 0) + 1;
    for (const b of w.buildings.values()) if (b.owner !== this.player && (b.size === 1 ? st[b.y * S + b.x] === FOG.VISIBLE : w.cellsOf(b).some(c => st[c] === FOG.VISIBLE))) this.ghosts.set(b.id, { id: b.id, era: w.eraOf ? w.eraOf(b.owner) : 0, strong: b.strong, type: b.type, owner: b.owner, x: b.x, y: b.y, size: b.size, progress: b.progress, hp: b.hp, maxHp: b.maxHp });
    for (const g of [...this.ghosts.values()]) if (!w.buildings.has(g.id) && w.cellsOf(g).some(c => st[c] === FOG.VISIBLE)) this.ghosts.delete(g.id);
  }
}

/* ---------- 鏡頭與輸入 ---------- */
class Camera {
  constructor(world, canvas) { this.w = world; this.cv = canvas; this.x = world.size / 2; this.y = world.size / 2; this.z = 42; this.keys = {}; this.mode = 'pan'; this.wasd = true; this.box = null; this.pts = new Map(); this.drag = null; }
  get width() { return this.cv.clientWidth; }
  get height() { return this.cv.clientHeight; }
  sx(x) { return (x - this.x) * this.z + this.width / 2; }
  sy(y) { return (y - this.y) * this.z + this.height / 2; }
  wx(px) { return (px - this.width / 2) / this.z + this.x; }
  wy(py) { return (py - this.height / 2) / this.z + this.y; }
  /* 鏡頭不離開地圖：四周最多露出一格半；地圖比畫面小時就置中 */
  jump(x, y) {
    const S = this.w.size, W = this.width, H = this.height, lim = (v, px) => { const h = px / this.z / 2, a = h - 1.5, b = S - h + 1.5; return a > b ? S / 2 : Math.max(a, Math.min(b, v)); };
    this.x = W ? lim(x, W) : Math.max(0, Math.min(S, x)); this.y = H ? lim(y, H) : Math.max(0, Math.min(S, y));
  }
  /* 最小縮放：整張地圖剛好塞進畫面就停 */
  least() { return Math.max(9, Math.min(24, Math.max(this.width, this.height) / (this.w.size + 3))); }
  zoomAt(px, py, k) { const x = this.wx(px), y = this.wy(py); this.z = Math.max(this.least(), Math.min(80, this.z * k)); this.jump(this.x + x - this.wx(px), this.y + y - this.wy(py)); }
  /* on = { tap(x,y,{shift,double}), order(x,y), box(x0,y0,x1,y1,shift) }
   * 左鍵拖曳：依 mode 移動畫面(pan)或框選(box)，按住 Shift 一律框選；右鍵拖曳一律移動 */
  bind(on) {
    const cv = this.cv, pos = e => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }; let last = 0, lx = 0, ly = 0;
    cv.addEventListener('contextmenu', e => e.preventDefault());
    /* 手機：不讓瀏覽器或外層頁面搶走手勢 */
    for (const n of ['touchstart', 'touchmove']) cv.addEventListener(n, e => e.preventDefault(), { passive: false });
    const still = () => { clearTimeout(this.press); this.press = 0; };
    cv.addEventListener('pointerdown', e => {
      const p = pos(e), touch = e.pointerType === 'touch', gliding = !!this.fling && Math.hypot(this.fling.x, this.fling.y) > 200; this.fling = null; still(); if (e.isPrimary) { this.pts.clear(); this.drag = null; this.box = null; }   // 漏掉的放手訊號不要留著，否則之後無法兩指縮放
      cv.setPointerCapture(e.pointerId); this.pts.set(e.pointerId, p);
      if (this.pts.size === 2) { const [a, b] = [...this.pts.values()]; this.box = null; this.drag = { pinch: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 }; return; } if (this.pts.size > 2) return;
      const d = this.drag = { x: p.x, y: p.y, cx: this.x, cy: this.y, moved: false, halt: gliding, touch, button: e.button, shift: e.shiftKey, box: e.button === 0 && (e.shiftKey || this.mode === 'box'), vx: 0, vy: 0, lx: p.x, ly: p.y, t: performance.now() };
      /* 長按再拖＝框選，不必切換模式 */
      if (e.button === 0 && !d.box && (!on.canBox || on.canBox())) this.press = setTimeout(() => { if (this.drag !== d || d.moved) return; d.box = d.held = true; this.box = { x0: d.x - 16, y0: d.y - 16, x1: d.x + 16, y1: d.y + 16 }; if (root.navigator && navigator.vibrate) navigator.vibrate(15); }, touch ? 380 : 300);
    });
    cv.addEventListener('pointermove', e => {
      const p = pos(e); this.mouse = p; if (!this.pts.has(e.pointerId) || !this.drag) return; this.pts.set(e.pointerId, p); const d = this.drag;
      if (d.pinch) {   // 雙指：縮放，同時跟著兩指中點平移
        if (this.pts.size < 2) return; const [a, b] = [...this.pts.values()], q = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2; this.jump(this.x - (mx - d.mx) / this.z, this.y - (my - d.my) / this.z); this.zoomAt(mx, my, q / d.pinch); d.pinch = q; d.mx = mx; d.my = my; return;
      }
      if (!d.moved) { if (Math.hypot(p.x - d.x, p.y - d.y) < (d.touch ? 12 : 6)) return; d.moved = true; still(); if (!d.box) cv.style.cursor = 'grabbing'; if (d.touch && !d.box) { d.x = d.lx = p.x; d.y = d.ly = p.y; } }
      if (d.box) { this.box = { x0: Math.min(d.x, p.x), y0: Math.min(d.y, p.y), x1: Math.max(d.x, p.x), y1: Math.max(d.y, p.y) }; return; }
      const now = performance.now(), dt = Math.max(1, now - d.t), k = Math.min(1, dt / 40); d.vx += ((p.x - d.lx) / dt - d.vx) * k; d.vy += ((p.y - d.ly) / dt - d.vy) * k; d.lx = p.x; d.ly = p.y; d.t = now; this.jump(d.cx - (p.x - d.x) / this.z, d.cy - (p.y - d.y) / this.z);
    });
    const end = e => {
      if (!this.pts.delete(e.pointerId)) return; still(); cv.style.cursor = ''; const d = this.drag, p = pos(e);
      if (!d || d.pinch) { const q = [...this.pts.values()][0]; this.drag = q ? { x: q.x, y: q.y, cx: this.x, cy: this.y, moved: true, touch: true, vx: 0, vy: 0, lx: q.x, ly: q.y, t: performance.now() } : null; return; }   // 放開一指後，另一指可以接著拖
      this.drag = null; if (e.type === 'pointercancel') { this.box = null; return; }
      if (d.held && !d.moved) this.box = null;   // 按得久一點但沒有拖，仍然算點擊
      if (this.box) { const b = this.box; this.box = null; on.box(this.wx(b.x0), this.wy(b.y0), this.wx(b.x1), this.wy(b.y1), d.shift); if (d.touch && !d.held) this.mode = 'pan'; }
      else if (d.moved) { if (d.touch && performance.now() - d.t < 90 && Math.hypot(d.vx, d.vy) > 0.15) this.fling = { x: d.vx * 1000, y: d.vy * 1000 }; }
      else if (!d.halt) { if (d.button === 2) { const now = performance.now(), dbl = now - (this.lastOrder || -1e9) < 350; this.lastOrder = now; on.order(this.wx(p.x), this.wy(p.y), dbl); } else if (d.button === 0) { const now = performance.now(), dbl = now - last < 350 && Math.hypot(p.x - lx, p.y - ly) < 24; last = now; lx = p.x; ly = p.y; on.tap(this.wx(p.x), this.wy(p.y), { shift: d.shift, double: dbl, touch: d.touch }); } }
    };
    cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
    /* 上下捲動一律縮放（滑鼠滾輪、觸控板、兩指開合都行）；左右滑動才平移 */
    cv.addEventListener('wheel', e => { e.preventDefault(); const p = pos(e), u = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 100 : 1, dx = e.deltaX * u, dy = e.deltaY * u; this.fling = null;
      if (!e.ctrlKey && Math.abs(dx) > Math.abs(dy)) { this.jump(this.x + dx / this.z, this.y); return; }
      this.zoomAt(p.x, p.y, Math.exp(-Math.max(-0.16, Math.min(0.16, dy * (e.ctrlKey ? 0.01 : Math.abs(dy) < 40 ? 0.004 : 0.0013))))); }, { passive: false });
    /* iPhone：不讓瀏覽器把兩指手勢拿去縮放整個網頁 */
    if (!root.camGesture && root.document) { root.camGesture = true; for (const n of ['gesturestart', 'gesturechange']) document.addEventListener(n, e => { if (!document.getElementById('game').hidden) e.preventDefault(); }, { passive: false }); document.addEventListener('touchmove', e => { if (e.touches.length > 1 && !document.getElementById('game').hidden) e.preventDefault(); }, { passive: false }); }
    root.addEventListener('keydown', e => { if (!/INPUT|SELECT|TEXTAREA/.test(e.target.tagName || '')) this.keys[e.key.toLowerCase()] = true; });
    root.addEventListener('keyup', e => { delete this.keys[e.key.toLowerCase()]; }); root.addEventListener('blur', () => { this.keys = {}; });
  }
  /* edge＝滑鼠在視窗中的位置；靠近邊緣時捲動畫面 */
  tick(dt) { const F = this.fling; if (F) { const k = Math.exp(-dt * 4.5); this.jump(this.x - F.x * dt / this.z, this.y - F.y * dt / this.z); F.x *= k; F.y *= k; if (Math.hypot(F.x, F.y) < 25) this.fling = null; } const k = (a, b) => (this.keys[a] || (this.wasd && this.keys[b]) ? 1 : 0), e = this.drag ? null : this.edge, x = k('arrowright', 'd') - k('arrowleft', 'a') + (e ? (e[0] > root.innerWidth - 14) - (e[0] < 14) : 0), y = k('arrowdown', 's') - k('arrowup', 'w') + (e ? (e[1] > root.innerHeight - 10) - (e[1] < 5) : 0); if (x || y) this.jump(this.x + x * 640 * dt / this.z, this.y + y * 640 * dt / this.z); }
}

/* ---------- 小地圖：點擊或拖曳跳轉鏡頭 ---------- */
class Minimap {
  constructor(world, canvas, camera, player) {
    this.w = world; this.cv = canvas; this.cam = camera; this.player = player; canvas.width = canvas.height = world.size * 2;
    const go = e => { const r = canvas.getBoundingClientRect(); camera.fling = null; camera.jump((e.clientX - r.left) / r.width * world.size, (e.clientY - r.top) / r.height * world.size); };
    for (const n of ['touchstart', 'touchmove']) canvas.addEventListener(n, e => e.preventDefault(), { passive: false });
    canvas.addEventListener('pointerdown', e => { canvas.setPointerCapture(e.pointerId); go(e); }); canvas.addEventListener('pointermove', e => { if (e.buttons) go(e); });
    this.buf = document.createElement('canvas'); this.buf.width = this.buf.height = world.size; this.img = this.buf.getContext('2d').createImageData(world.size, world.size);
  }
  draw() {
    const w = this.w, f = w.fogs[this.player], d = this.img.data, g = this.cv.getContext('2d'), T = [[37, 84, 104], [200, 176, 126], [96, 122, 62], [128, 136, 72]], N = KINDS.map(k => hex(C.NODES[k].color));
    for (let c = 0; c < w.n; c++) { const s = f.state[c], q = s ? (f.memory[c] ? N[f.memory[c] - 1] : T[w.terrain[c]]) : [0, 0, 0], k = s === FOG.SEEN ? 0.55 : 1; d[c * 4] = q[0] * k; d[c * 4 + 1] = q[1] * k; d[c * 4 + 2] = q[2] * k; d[c * 4 + 3] = 255; }
    this.buf.getContext('2d').putImageData(this.img, 0, 0); g.imageSmoothingEnabled = false; g.drawImage(this.buf, 0, 0, w.size * 2, w.size * 2);
    const dot = (o, x, y, s) => { if (s > 3) { g.fillStyle = o === this.player ? '#fff' : root.PALETTE.kind[o] === 'foe' ? '#2a0603' : '#eaffea'; g.fillRect(x * 2 - s / 2 - 1, y * 2 - s / 2 - 1, s + 2, s + 2); } g.fillStyle = root.PALETTE.colors[o]; g.fillRect(x * 2 - s / 2, y * 2 - s / 2, s, s); };
    for (const b of [...w.buildings.values()].filter(b => b.owner === this.player).concat([...f.ghosts.values()])) dot(b.owner, b.x + b.size / 2, b.y + b.size / 2, b.size * 2 + 1);
    for (const u of w.units.values()) if (u.owner === this.player || f.at(u.x, u.y) === FOG.VISIBLE) dot(u.owner, u.x, u.y, 3);
    if (w.barrier) { g.fillStyle = '#9fe0ff'; for (let c = 0; c < w.n; c++) if (w.barrier[c]) g.fillRect(c % w.size * 2, (c / w.size | 0) * 2, 2, 2); }
    const a = this.cam; g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.strokeRect(a.wx(0) * 2, a.wy(0) * 2, a.width / a.z * 2, a.height / a.z * 2);
  }
}
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const shade = (h, k) => 'rgb(' + hex(h).map(v => Math.max(0, Math.min(255, Math.round(v * k)))).join(',') + ')';

/* ---------- 繪圖：全部是程式畫的幾何圖形，光源在左上 ---------- */
/* ---------- 3D 算圖素材（art-units.js、art-world.js）。還沒載入完時，先用下面的向量圖代替 ---------- */
const Art = {
  data: root.ART || null, pages: new Map(), sheets: new Map(), waiting: new Set(), listeners: new Set(),
  style: { song: 0, kamakura: 0, goryeo: 0, daiviet: 0, mamluk: 1, mali: 1, chola: 4, angkor: 4, venice: 2, novgorod: 2, swiss: 2, mongol: 3 },
  /* 圖頁用到才解碼，省手機記憶體 */
  page(k) {
    if (!this.data || typeof Image === 'undefined') return null; const p = this.pages.get(k); if (p) return p.ok ? p : null; const src = this.data.PAGES[k]; if (!src) return null;
    const q = { ok: false }; this.pages.set(k, q); Promise.all(src.map(d => d ? new Promise((yes, no) => { const i = new Image(); i.onload = () => yes(i); i.onerror = no; i.src = 'data:image/webp;base64,' + d; }) : null)).then(([a, m]) => { q.img = a; q.mask = m; q.ok = true; this.listeners.forEach(f => f(k)); }, () => { q.failed = true; }); return null;
  },
  /* 一張去背圖；有隊伍色的部位套上 color */
  get(name, color) {
    const f = this.data && this.data.FR[name]; if (!f) return null; const key = name + (f[8] ? color : ''); let c = this.sheets.get(key); if (c) return c; const p = this.page(f[0]); if (!p) return null;
    const [, x, y, w, h, ox, oy, px, team] = f; c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.drawImage(p.img, x, y, w, h, 0, 0, w, h);
    if (team && p.mask && color) { const m = this.tmp || (this.tmp = document.createElement('canvas')); m.width = w; m.height = h; const q = m.getContext('2d'); q.drawImage(p.mask, x, y, w, h, 0, 0, w, h); q.globalCompositeOperation = 'source-in'; q.fillStyle = color; q.fillRect(0, 0, w, h); g.globalCompositeOperation = 'multiply'; g.drawImage(m, 0, 0); g.globalCompositeOperation = 'destination-in'; g.drawImage(p.img, x, y, w, h, 0, 0, w, h); }
    c.w = w / px; c.h = h / px; c.ox = ox; c.oy = oy; c.k = 1; c.art = true; this.sheets.set(key, c); if (this.sheets.size > 2600) this.sheets.delete(this.sheets.keys().next().value); return c;
  },
  want(names) { for (const n of names) { const f = this.data && this.data.FR[n]; if (f) this.page(f[0]); } }
};
const UNIT_K = 1.2;                                  // 單位放大一點，手機上才看得清楚
const pick = (x, y, n) => ((Math.imul(x * 73856093 ^ y * 19349663, 2654435761) >>> 8) & 0xffff) % n;

class Renderer {
  constructor(world, canvas, camera, player) { this.w = world; this.cv = canvas; this.cam = camera; this.player = player; this.floaters = []; this.ground = this.paintGround(); this.fogC = document.createElement('canvas'); this.fogC.width = this.fogC.height = world.size + 2; this.sprites = new Map(); this.dirs = new Map(); this.decor = this.scatter(); if (Art.data) Art.want(['n_forest_0', 'u_peasant_0_0', 'a_game_0_0', ...new Set(world.players.map(p => 'b_hall_' + (Art.style[p.people] || 0)))]); }
  /* 草叢、小花、碎石 */
  scatter() { const w = this.w, m = new Map(); for (let y = 0; y < w.size; y++) for (let x = 0; x < w.size; x++) { const c = y * w.size + x, k = w.terrain[c], v = pick(x, y, 100); if (k >= 2 && v < (k === 3 ? 16 : 24)) m.set(c, k === 3 || v % 9 === 0 ? 3 : v % 3); } return m; }
  /* 地面：地形高低決定種類，再用可重複的質感圖上色 */
  paintGround() {
    const w = this.w, S = w.size, T = S > 100 ? 16 : S > 80 ? 20 : 24, W = S * T, c = document.createElement('canvas'); c.width = c.height = W; const g = c.getContext('2d'), im = g.createImageData(W, W), D = im.data, n = makeNoise(w.seed + 99), L = [0, 1, 2, 2.6];
    const R = [[[18, 52, 66], [26, 74, 88], [38, 92, 104]], [[44, 98, 104], [70, 128, 126], [120, 156, 138]], [[150, 126, 84], [184, 160, 114], [208, 186, 142]], [[50, 66, 28], [84, 100, 44], [122, 130, 68]], [[92, 84, 48], [128, 118, 70], [160, 146, 96]]], raw = Art.data && Art.data.TEX ? atob(Art.data.TEX) : null, X4 = [0, 0, 1, 2, 3], TX = raw && Uint8Array.from(raw, q => q.charCodeAt(0));
    const H = (x, y) => { const a = Math.max(0, Math.min(S - 1.001, x - 0.5)), b = Math.max(0, Math.min(S - 1.001, y - 0.5)), i = a | 0, j = b | 0, u = a - i, v = b - j, q = (p, r) => L[w.terrain[Math.min(S - 1, r) * S + Math.min(S - 1, p)]]; return (q(i, j) * (1 - u) + q(i + 1, j) * u) * (1 - v) + (q(i, j + 1) * (1 - u) + q(i + 1, j + 1) * u) * v; };
    const G = 4, N = S * G + 2, A = new Float32Array(N * N), B = new Float32Array(N * N); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { A[y * N + x] = n(x / G, y / G, 0.45); B[y * N + x] = n(x / G, y / G, 0.13); }
    const lerp = (F, x, y) => { const a = x * G, b = y * G, i = a | 0, j = b | 0, u = a - i, v = b - j, p = j * N + i; return (F[p] * (1 - u) + F[p + 1] * u) * (1 - v) + (F[p + N] * (1 - u) + F[p + N + 1] * u) * v; }, E = [0.32, 0.55, 1.55, 2.3];
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
      const X = x / T, Y = y / T, f = lerp(A, X, Y), big = lerp(B, X, Y), tx = TX ? k => TX[X4[k] * 16384 + ((y + k * 31) & 127) * 128 + ((x + k * 57) & 127)] / 255 : () => 0.5, h = H(X, Y) + (f - 0.5) * 0.36 + (tx(3) - 0.5) * 0.22; let k = 0; while (k < 4 && h >= E[k]) k++;
      const t = Math.max(0, Math.min(1.999, (tx(k) * 0.8 + f * 0.35 + (big - 0.5) * 0.5) * 1.8)), q = t | 0, m = t - q, P = R[k], wet = k === 2 ? Math.min(1, 0.72 + (h - 0.55) * 1.2) : k === 1 ? 1 + Math.max(0, h - 0.47) * 2.4 : 1, p = (y * W + x) * 4, lit = (0.9 + big * 0.2) * wet;
      for (let z = 0; z < 3; z++) D[p + z] = (P[q][z] * (1 - m) + P[q + 1][z] * m) * lit; D[p + 3] = 255;
    }
    g.putImageData(im, 0, 0); return c;
  }
  /* 靜態圖形先畫到快取畫布，再依縮放貼上 */
  sprite(key, w, h, fn) { let s = this.sprites.get(key); if (!s) { const R = 64; s = document.createElement('canvas'); s.width = w * R; s.height = h * R; const g = s.getContext('2d'); g.scale(R, R); g.translate(w / 2, h - 0.3); g.lineJoin = g.lineCap = 'round'; fn(g); s.w = w; s.h = h; s.ox = -w / 2; s.oy = 0.3 - h; s.k = 1; this.sprites.set(key, s); } return s; }
blit(s, x, y, flip, k = 1, dy = 0) { const g = this.g, a = this.cam, z = a.z * k, X = a.sx(x), Y = a.sy(y) + (s.oy + dy) * z, w = s.w * z, h = s.h * z; if (flip) { g.save(); g.translate(X, 0); g.scale(-1, 1); g.drawImage(s, s.ox * z, Y, w, h); g.restore(); } else g.drawImage(s, X + s.ox * z, Y, w, h); }
  node(kind, v) {
    const q = Art.get('n_' + kind + '_' + v % (kind === 'forest' ? 8 : 3)); if (q) return q;
    return this.sprite('n' + kind + v, 1.8, 2.1, g => {
      const e = (x, y, r, s, c) => { g.fillStyle = c; g.beginPath(); g.ellipse(x, y, r, s, 0, 0, 7); g.fill(); }, p = (c, ...q) => { g.fillStyle = c; g.beginPath(); for (let i = 0; i < q.length; i += 2) g.lineTo(q[i], q[i + 1]); g.closePath(); g.fill(); };
      e(0.12, 0, 0.42, 0.16, '#0004');
      if (kind === 'forest') { p('#4a3220', -0.07, 0, 0.07, 0, 0.05, -0.5, -0.05, -0.5); if (v % 2) for (let i = 0; i < 3; i++) { const y = -0.25 - i * 0.36, r = 0.46 - i * 0.11; p('#2c5031', -r, y, 0, y - 0.62, r, y); p('#3f6d3d', -r, y, 0, y - 0.62, -0.05, y); } else { e(0.08, -0.72, 0.42, 0.44, '#2f5a30'); e(-0.06, -0.82, 0.36, 0.36, '#437a3c'); e(-0.14, -0.94, 0.19, 0.17, '#659a50'); } }
      else if (kind === 'orchard') { e(0, -0.26, 0.42, 0.32, '#36602e'); e(-0.08, -0.34, 0.3, 0.22, '#588a41'); for (let i = 0; i < 8; i++) { const a = i * 2.4 + v; e(Math.cos(a) * 0.29, -0.28 + Math.sin(a) * 0.2, 0.06, 0.06, i % 3 ? '#c8472f' : '#e58a3a'); } }
      else { const [A, B, D, shine] = kind === 'ironbed' ? ['#565f66', '#7c8890', '#3d444a', '#b06a3e'] : ['#7f8a94', '#c3ccd4', '#5b656e', '#f4f7fa']; p(D, -0.44, 0.04, -0.36, -0.3, -0.05, -0.5, 0.3, -0.38, 0.46, 0.02, 0, 0.14); p(A, -0.44, 0.04, -0.36, -0.3, -0.05, -0.5, 0.08, -0.12, -0.1, 0.12); p(B, -0.36, -0.3, -0.05, -0.5, 0.08, -0.12, -0.18, -0.12); for (let i = 0; i < 4; i++) p(shine, -0.22 + i * 0.15, -0.16 + (i % 2) * 0.1, -0.16 + i * 0.15, -0.24 + (i % 2) * 0.1, -0.1 + i * 0.15, -0.15 + (i % 2) * 0.1); }
    });
  }
  animal(n) {
    return this.sprite('a' + n.kind + (n.alive ? 1 : 0), 1.6, 1.5, g => {
      const col = C.NODES[n.kind].color, e = (x, y, r, s, c) => { g.fillStyle = c; g.beginPath(); g.ellipse(x, y, r, s, 0, 0, 7); g.fill(); }, l = (c, w, ...q) => { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); for (let i = 0; i < q.length; i += 2) g.lineTo(q[i], q[i + 1]); g.stroke(); };
      e(0.05, 0, 0.36, 0.11, '#0004'); if (!n.alive) { e(0, -0.1, 0.32, 0.14, shade(col, 0.8)); e(0.3, -0.06, 0.11, 0.08, col); l('#8c2f22', 0.05, -0.1, -0.14, 0.12, -0.1); return; }
      for (const x of [-0.2, -0.1, 0.12, 0.22]) l(shade(col, 0.6), 0.055, x, -0.2, x, 0); e(0, -0.32, 0.32, 0.17, shade(col, 0.85)); e(-0.04, -0.37, 0.26, 0.11, col); l(col, 0.12, 0.24, -0.38, 0.35, -0.58); e(0.42, -0.62, 0.12, 0.08, col); e(0.46, -0.64, 0.018, 0.02, '#1c130c');
      if (n.kind === 'game') { l('#e3d3ae', 0.035, 0.36, -0.68, 0.28, -0.88, 0.34, -1.02); l('#e3d3ae', 0.035, 0.4, -0.68, 0.46, -0.9, 0.42, -1.04); l('#e3d3ae', 0.03, 0.29, -0.86, 0.2, -0.94); } else { l('#8b7a5a', 0.04, 0.36, -0.68, 0.26, -0.78); l('#cfc5af', 0.05, 0.43, -0.56, 0.42, -0.47); }
    });
  }
  /* 面向：0 朝下、1 右下、2 右、3 右上、4 上；朝左時左右翻轉 */
  heading(id, x, y, aim, face) {
    let h = this.dirs.get(id); if (!h) this.dirs.set(id, h = { x, y, a: face < 0 ? -0.8 : 0.8, n: 0 }); let dx = x - h.x, dy = y - h.y; h.x = x; h.y = y; if (Math.abs(dx) > 3 || Math.abs(dy) > 3) dx = dy = 0;
    if (aim) { dx = aim.x - x; dy = aim.y - y; } if (Math.hypot(dx, dy) > 0.003) { const to = Math.atan2(dx, dy); let d = to - h.a; d = Math.atan2(Math.sin(d), Math.cos(d)); h.a += Math.abs(d) > 2.4 ? d : d * 0.35; h.a = Math.atan2(Math.sin(h.a), Math.cos(h.a)); }
    const s = h.d === undefined ? 9 : Math.abs(Math.abs(h.a) / (Math.PI / 4) - h.d); if (s > 0.62) h.d = Math.round(Math.abs(h.a) / (Math.PI / 4)); if (Math.abs(Math.sin(h.a)) > 0.12) h.flip = h.a < 0; return h;
  }
  artUnit(u, t) {
    if (!Art.data) return null; let aim = null; const k = u.task; if ((u.pose > 0 || u.working) && k) { const o = k.id !== undefined && (this.w.units.get(k.id) || this.w.buildings.get(k.id)); aim = o ? { x: o.x + (o.size || 0) / 2, y: o.y + (o.size || 0) / 2 } : k.x !== undefined && u.working ? k : null; }
    const h = this.heading(u.id, u.x, u.y, aim, u.face), swing = [5, 5, 5, 6, 7, 7], f = u.pose > 0 ? (u.poseF === 2 ? 5 : u.pose > 4 ? 6 : 7) : u.working ? swing[Math.floor(t * 7) % 6] : u.moving ? 1 + Math.floor(t * 8) % 4 : 0;
    const q = Art.get('u_' + u.type + '_' + (C.UNITS[u.type].spawnOnly && f > 4 ? 0 : f) + '_' + h.d, root.PALETTE.colors[u.owner]); return q && { s: q, flip: h.flip };
  }
  /* 時期外觀：聚落＝茅草木屋；市鎮起換成民族風格，之後每個時期外圍再升級 */
  building(type, owner, people, era) {
    const nation = people || (this.w.players[owner] || {}).people, style = Art.style[nation] || 0, team = root.PALETTE.colors[owner]; if (era === undefined) era = this.w.eraOf && !people ? this.w.eraOf(owner) : 1;
    if (type === 'wall' || type === 'gate') { const k = era < 2 ? 0 : era < 4 ? 1 : 2, q = Art.get('b_' + type + (type === 'wall' ? 'p' : 'h') + '_w' + k, team); if (q) return Object.assign(q, { mid: true }); }
    const hut = era === 0 && !(style === 3 && (type === 'hall' || type === 'house')) && Art.data && Art.data.FR['b_' + type + '_5'], A = type === 'field' ? Art.get('b_field_0') : Art.get('b_' + type + '_' + (hut ? 5 : style), team); if (A) { if (!A.shifted) { A.oy -= C.BUILDINGS[type].size / 2; A.shifted = true; } return A; }
    const d = C.BUILDINGS[type], S = d.size, k = d.look;
    return this.sprite('b' + type + owner, S + 1, S + 2.2, g => {
      const team = root.PALETTE.colors[owner], p = (c, ...q) => { g.fillStyle = c; g.beginPath(); for (let i = 0; i < q.length; i += 2) g.lineTo(q[i], q[i + 1]); g.closePath(); g.fill(); }, r = S / 2, wall = '#d9c8a2', dark = '#a8936a';
      if (type === 'field') { p('#7a5634', -r + 0.05, 0, r - 0.05, 0, r - 0.05, -S + 0.05, -r + 0.05, -S + 0.05); for (let i = 0; i < 6; i++) { g.strokeStyle = i % 2 ? '#8f6b40' : '#65452a'; g.lineWidth = 0.12; g.beginPath(); g.moveTo(-r + 0.15, -0.2 - i * 0.32); g.lineTo(r - 0.15, -0.2 - i * 0.32); g.stroke(); } return; }
      g.fillStyle = '#0004'; g.beginPath(); g.ellipse(0.25, -r * 0.55, r * 1.08, r * 0.62, 0, 0, 7); g.fill(); p('#a58d5e', -r + 0.04, 0, r - 0.04, 0, r - 0.04, -S * 0.72, -r + 0.04, -S * 0.72);
      const h = type === 'fortress' ? 1.5 : type === 'hall' ? 1.1 : 0.62, b = -0.16, W = r - 0.18;
      p(wall, -W, b, W, b, W, b - h, -W, b - h); p(dark, W * 0.35, b, W, b, W, b - h, W * 0.35, b - h); const top = b - h, depth = S * 0.46;
      if (k.roof === 'battlement') { p('#8f8d83', -W, b, W, b, W, top - depth, -W, top - depth); p('#6d6b62', W * 0.35, b, W, b, W, top - depth, W * 0.35, top - depth); p('#aaa89c', -W, top, W, top, W, top - depth, -W, top - depth); for (const x of [-W, W - 0.62]) { p('#9b998e', x, b, x + 0.62, b, x + 0.62, top - 0.5, x, top - 0.5); p('#77756b', x + 0.38, b, x + 0.62, b, x + 0.62, top - 0.5, x + 0.38, top - 0.5); for (let i = 0; i < 3; i++) p('#b9b7aa', x + i * 0.24, top - 0.5, x + i * 0.24 + 0.14, top - 0.5, x + i * 0.24 + 0.14, top - 0.68, x + i * 0.24, top - 0.68); } }
      else if (k.roof === 'cone') { p(k.color, -W - 0.1, top + 0.05, W + 0.1, top + 0.05, 0, top - depth - 0.35); p(shade(k.color, 0.72), W * 0.2, top + 0.05, W + 0.1, top + 0.05, 0, top - depth - 0.35); }
      else if (k.roof === 'open') { p(shade(k.color, 1.15), -W - 0.12, top, W + 0.12, top, W - 0.1, top - depth, -W + 0.1, top - depth); for (let i = 0; i < 5; i++) p('#7d5532', -W + i * 0.24, b - 0.02, -W + 0.18 + i * 0.24, b - 0.02, -W + 0.18 + i * 0.24, b - 0.2, -W + i * 0.24, b - 0.2); }
      else { const n = k.roof === 'tiered' ? 2 : 1; for (let i = 0; i < n; i++) { const q = 1 - i * 0.34, y = top - i * depth * 0.62; p(shade(k.color, 0.7), -W * q - 0.14, y + 0.06, W * q + 0.14, y + 0.06, W * q - 0.15, y - depth * 0.55, -W * q + 0.15, y - depth * 0.55); p(shade(k.color, 1.12), -W * q + 0.15, y - depth * 0.55, W * q - 0.15, y - depth * 0.55, W * q - 0.05, y - depth * 0.62, -W * q + 0.05, y - depth * 0.62); g.strokeStyle = shade(k.color, 0.55); g.lineWidth = 0.03; for (let j = 1; j < 7; j++) { const x = -W * q + j * W * q * 2 / 7; g.beginPath(); g.moveTo(x, y + 0.04); g.lineTo(x * 0.88, y - depth * 0.54); g.stroke(); } } if (k.roof === 'chimney') p('#5a4a40', W * 0.4, top - 0.2, W * 0.4 + 0.3, top - 0.2, W * 0.4 + 0.3, top - depth - 0.5, W * 0.4, top - depth - 0.5); if (k.roof === 'crane') { g.strokeStyle = '#5b4028'; g.lineWidth = 0.1; g.beginPath(); g.moveTo(-W * 0.5, top); g.lineTo(-W * 0.2, top - depth - 0.6); g.lineTo(W * 0.5, top - depth - 0.35); g.stroke(); } }
      p('#3e2a1a', -0.17, b, 0.17, b, 0.17, b - 0.42, -0.17, b - 0.42); p(team, -W, b - 0.5, -W + 0.26, b - 0.5, -W + 0.26, b - 0.06, -W + 0.13, b - 0.16, -W, b - 0.06);
      if (S > 2) { g.strokeStyle = '#4a3826'; g.lineWidth = 0.05; g.beginPath(); g.moveTo(W - 0.1, top - depth * 0.3); g.lineTo(W - 0.1, top - depth - 0.75); g.stroke(); p(team, W - 0.1, top - depth - 0.75, W - 0.72, top - depth - 0.6, W - 0.1, top - depth - 0.42); }
    });
  }
  /* 姿勢：0 站立、1 邁步、2 蓄力、3 出手 */
  unit(u, t) {
    const d = C.UNITS[u.type], k = d.look, f = u.pose > 0 ? u.poseF : u.working ? 2 + (Math.floor(t * 5) % 2) : u.moving ? Math.floor(t * 6) % 2 : 0;
    return this.sprite('u' + u.type + u.owner + f, 2.4, 2.4, g => {
      const col = root.PALETTE.colors[u.owner], e = (x, y, r, s, c) => { g.fillStyle = c; g.beginPath(); g.ellipse(x, y, r, s, 0, 0, 7); g.fill(); }, l = (c, w, ...q) => { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); for (let i = 0; i < q.length; i += 2) g.lineTo(q[i], q[i + 1]); g.stroke(); }, p = (c, ...q) => { g.fillStyle = c; g.beginPath(); for (let i = 0; i < q.length; i += 2) g.lineTo(q[i], q[i + 1]); g.closePath(); g.fill(); }, arc = (c, w, x, y, r, a, b) => { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.arc(x, y, r, a, b); g.stroke(); };
      const s = f === 1 ? 0.08 : 0, wood = '#6b4a2c', steel = '#c3ccd1', wheel = (x, r) => { e(x, -r, r, r, '#4a3221'); e(x, -r, r * 0.68, r * 0.68, '#9a7146'); l('#4a3221', 0.045, x - r, -r, x + r, -r); l('#4a3221', 0.045, x, -r * 2, x, 0); e(x, -r, r * 0.2, r * 0.2, '#2e1f14'); };
      if (k.body === 'wagon') { e(0.1, 0, 0.75, 0.2, '#0005'); const q = f === 3 ? 0.3 : f === 2 ? -0.12 : 0; l('#5d4027', 0.17, -0.5 + q, -0.36, 0.72 + q, -0.36); e(0.76 + q, -0.36, 0.1, 0.11, '#6e767b'); p('#7a5a38', -0.62, -0.42, 0.5, -0.42, 0.34, -0.95, -0.46, -0.95); p('#5e4329', 0.1, -0.42, 0.5, -0.42, 0.34, -0.95, 0.06, -0.95); for (let i = 0; i < 4; i++) l('#48321f', 0.03, -0.5 + i * 0.27, -0.44, -0.4 + i * 0.22, -0.93); p(col, -0.3, -0.95, 0.12, -0.95, 0.12, -0.68, -0.09, -0.6, -0.3, -0.68); wheel(-0.4, 0.17); wheel(0.32, 0.17); return; }
      if (k.body === 'frame') { e(0.1, 0, 0.8, 0.22, '#0005'); l(wood, 0.12, -0.6, -0.14, 0.6, -0.14); l(wood, 0.1, -0.35, -0.14, 0, -1.02); l(shade('#6b4a2c', 0.75), 0.1, 0.35, -0.14, 0, -1.02); const q = f === 3 ? [0.62, -1.75, -0.24, -0.72] : f === 2 ? [-0.85, -0.35, 0.36, -1.28] : [-0.78, -0.5, 0.34, -1.24]; l('#8a6238', 0.08, q[0], q[1], q[2], q[3]); p('#555b5e', q[2] - 0.17, q[3], q[2] + 0.17, q[3], q[2] + 0.13, q[3] + 0.32, q[2] - 0.13, q[3] + 0.32); if (f !== 3) e(q[0], q[1] + 0.05, 0.12, 0.11, '#8f8b80'); p(col, 0, -1.02, 0.3, -0.94, 0, -0.82); wheel(-0.5, 0.15); wheel(0.5, 0.15); return; }
      if (k.mark === 'elephant') { const c = '#7d766d', q = f === 3 ? 0.12 : f === 2 ? -0.08 : 0; e(0.08, 0, 0.8, 0.2, '#0005'); for (const x of [-0.42, -0.2, 0.22, 0.42]) l(shade(c, 0.72), 0.19, x, -0.5, x + (x < 0 ? s : -s), -0.06); e(0, -0.78, 0.62, 0.42, shade(c, 0.85)); e(-0.05, -0.86, 0.54, 0.32, c); e(0.6 + q, -0.92, 0.28, 0.29, c); e(0.47 + q, -0.9, 0.16, 0.25, shade(c, 0.78)); l(c, 0.13, 0.82 + q, -0.82, 0.94 + q, -0.5, 0.88 + q * 2, f === 3 ? -0.62 : -0.22); l('#f0e6cc', 0.07, 0.76 + q, -0.7, 1.0 + q, -0.6); e(0.72 + q, -0.98, 0.025, 0.03, '#17120d'); p(col, -0.42, -1.14, 0.3, -1.14, 0.36, -0.6, -0.48, -0.6); l('#f0d27a', 0.04, -0.47, -0.63, 0.35, -0.63); p('#7a4f2c', -0.34, -1.4, 0.2, -1.4, 0.24, -1.12, -0.38, -1.12); e(-0.06, -1.56, 0.12, 0.12, '#b9835a'); p(shade(col, 0.8), -0.2, -1.4, 0.08, -1.4, 0.04, -1.48, -0.16, -1.48); return; }
      const horse = k.body === 'horse', y = horse ? -0.36 : 0;
      e(0.05, 0, horse ? 0.46 : 0.24, 0.11, '#0005');
      if (horse) { const h = k.mark === 'plume' ? '#5f4632' : '#7a5536'; for (const x of [-0.28, -0.15, 0.17, 0.3]) l(shade(h, 0.65), 0.075, x, -0.28, x + (x < 0 ? s : -s), 0); l(shade(h, 0.5), 0.07, -0.38, -0.42, -0.5, -0.2); e(0, -0.38, 0.4, 0.18, h); l(h, 0.16, 0.28, -0.44, 0.45, -0.7); e(0.54, -0.72, 0.14, 0.085, h); l(shade(h, 0.5), 0.05, 0.24, -0.6, 0.4, -0.84); if (k.mark === 'pack' || k.mark === 'yurt') { if (k.mark === 'pack') { p('#d9c9a2', -0.36, -0.62, -0.06, -0.62, -0.02, -0.3, -0.4, -0.3); p('#efe7d2', 0, -0.6, 0.24, -0.6, 0.28, -0.32, -0.02, -0.32); l(col, 0.05, -0.38, -0.46, 0.27, -0.46); } else { p('#e6dcc4', -0.46, -0.42, 0.26, -0.42, 0.18, -0.82, -0.1, -0.98, -0.38, -0.82); p(col, -0.42, -0.62, 0.22, -0.62, 0.2, -0.72, -0.4, -0.72); } return; } if (k.mark === 'barding' || k.mark === 'quilted' || k.mark === 'crescentShield') { p(col, -0.36, -0.5, 0.34, -0.5, 0.38, -0.2, -0.38, -0.2); if (k.mark === 'quilted') for (let i = 0; i < 5; i++) l('#ffffff66', 0.025, -0.3 + i * 0.14, -0.48, -0.24 + i * 0.14, -0.22); else l('#ffffff55', 0.03, -0.36, -0.26, 0.37, -0.26); } }
      else { l('#4a3524', 0.08, -0.07, -0.16, -0.08 - s, 0); l('#4a3524', 0.08, 0.07, -0.16, 0.08 + s, 0); }
      p(shade(col, 0.72), -0.2, y - 0.14, 0.2, y - 0.14, 0.13, y - 0.5, -0.13, y - 0.5); p(col, -0.2, y - 0.14, 0.03, y - 0.14, 0.03, y - 0.5, -0.13, y - 0.5); if (d.armor >= 12) { l('#aab3b8', 0.035, -0.14, y - 0.4, 0.13, y - 0.4); l('#aab3b8', 0.035, -0.16, y - 0.3, 0.15, y - 0.3); }
      e(0.01, y - 0.6, 0.12, 0.12, '#d9a77c');
      if (k.mark === 'straw') { e(0, y - 0.66, 0.2, 0.05, '#e4cf94'); e(0, y - 0.71, 0.1, 0.07, '#d2ba78'); } else if (k.mark === 'cowl') { e(-0.01, y - 0.65, 0.14, 0.12, '#efe9da'); e(0.05, y - 0.59, 0.07, 0.07, '#d9a77c'); } else if (k.mark === 'cap' || k.mark === 'quiver' || k.mark === 'band') { e(0, y - 0.67, 0.13, 0.07, k.mark === 'band' ? '#5a4632' : shade(col, 0.6)); } else { e(0, y - 0.67, 0.125, 0.09, '#8d979d'); l('#6d767b', 0.03, 0.02, y - 0.75, 0.02, y - 0.84); }
      if (k.mark === 'plume') l('#b03a2c', 0.06, 0.02, y - 0.8, -0.12, y - 0.92); if (k.mark === 'quiver') { p('#6b4a2c', -0.2, y - 0.5, -0.1, y - 0.54, -0.04, y - 0.26, -0.14, y - 0.22); l('#efe9da', 0.02, -0.17, y - 0.52, -0.2, y - 0.62); }
      const H = y - 0.36, W = k.weapon;
      if (W === 'tool') { if (f === 2) { l(wood, 0.045, 0.12, H - 0.04, 0.26, y - 0.86); l('#aeb8bd', 0.07, 0.17, y - 0.88, 0.36, y - 0.82); } else if (f === 3) { l(wood, 0.045, 0.12, H, 0.48, y - 0.18); l('#aeb8bd', 0.07, 0.44, y - 0.28, 0.52, y - 0.08); } }
      else if (W === 'sword' || W === 'sabre') { const q = f === 2 ? [0.02, y - 1.02] : f === 3 ? [0.66, y - 0.28] : [0.3, y - 0.78]; l(steel, 0.055, 0.16, H, q[0], q[1]); e(0.16, H, 0.04, 0.04, '#5a3f28'); }
      else if (W === 'pike' || W === 'lance' || W === 'glaive') { const L = W === 'pike' ? 1.15 : 0.95, q = f === 3 ? [1, -0.05] : f === 2 ? [0.94, -0.3] : horse ? [0.62, -0.78] : [0.12, -0.99], m = f === 3 ? 0.18 : 0; l(wood, 0.045, 0.14 + m - q[0] * 0.35, H - q[1] * 0.35, 0.14 + m + q[0] * L, H + q[1] * L); const tx = 0.14 + m + q[0] * L, ty = H + q[1] * L; l(steel, W === 'glaive' ? 0.09 : 0.065, tx, ty, tx + q[0] * (W === 'glaive' ? 0.3 : 0.18), ty + q[1] * (W === 'glaive' ? 0.3 : 0.18)); if (W === 'lance') p(col, tx - q[0] * 0.05, ty, tx - q[0] * 0.3 - 0.05, ty + 0.16, tx - q[0] * 0.3, ty - q[1] * 0.3); }
      else if (W === 'bow') { arc('#7a5230', 0.05, 0.12, H - 0.04, 0.27, -1.2, 1.2); const q = f === 2 ? 0.02 : 0.21; l('#efe9da', 0.018, 0.22, H - 0.29, q, H - 0.04, 0.22, H + 0.21); if (f === 2) l('#d8c79b', 0.025, q, H - 0.04, 0.48, H - 0.04); }
      else if (W === 'crossbow') { l(wood, 0.07, 0.06, H, 0.46, H - 0.04); arc('#4b4f52', 0.05, 0.3, H - 0.03, 0.2, -1.3, 1.3); l('#efe9da', 0.018, 0.35, H - 0.22, f === 2 ? 0.18 : 0.38, H - 0.03, 0.35, H + 0.17); }
      else if (W === 'javelin') { const q = f === 3 ? null : f === 2 ? [-0.3, H - 0.3, 0.46, H - 0.42] : [0.1, H + 0.3, 0.26, H - 0.52]; if (q) { l(wood, 0.035, ...q); e(q[2], q[3], 0.035, 0.035, steel); } }
      if (k.mark === 'roundShield' || k.mark === 'smallShield' || k.mark === 'crescentShield') { const r = k.mark === 'roundShield' ? 0.18 : 0.13; e(-0.07, y - 0.32, r, r * 1.08, '#e9dcb9'); e(-0.07, y - 0.32, r * 0.72, r * 0.78, col); e(-0.07, y - 0.32, r * 0.24, r * 0.26, steel); }
      if (k.mark === 'pavise') { p('#e9dcb9', 0.3, y + 0.02, 0.56, y + 0.02, 0.56, y - 0.62, 0.43, y - 0.7, 0.3, y - 0.62); p(col, 0.34, y - 0.03, 0.52, y - 0.03, 0.52, y - 0.58, 0.43, y - 0.64, 0.34, y - 0.58); }
    });
  }
  shadow(x, y, r) { const g = this.g, z = this.cam.z; g.fillStyle = '#0b0f0655'; g.beginPath(); g.ellipse(this.cam.sx(x + r * 0.35), this.cam.sy(y - r * 0.12), r * z, r * 0.45 * z, -0.25, 0, 7); g.fill(); }
  bar(x, y, w, v, c) { const g = this.g; g.fillStyle = '#120d08cc'; g.fillRect(x - w / 2 - 1, y - 1, w + 2, 6); g.fillStyle = c; g.fillRect(x - w / 2, y, w * Math.max(0, Math.min(1, v)), 4); }
  float(x, y, text) { this.floaters.push({ x, y, text, t: 0 }); }
  /* view = { selected:Set, ghost:{type,x,y,ok}, econ, dt } */
  draw(view) {
    const cv = this.cv, dpr = Math.min(this.sharp || 2, root.devicePixelRatio || 1), W = cv.clientWidth, H = cv.clientHeight; if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const g = this.g = cv.getContext('2d'), a = this.cam, z = a.z, w = this.w, S = w.size, f = w.fogs[this.player], t = performance.now() / 1000, list = [];
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = '#000'; g.fillRect(0, 0, W, H); g.drawImage(this.ground, a.sx(0), a.sy(0), S * z, S * z);
    const x0 = Math.max(0, Math.floor(a.wx(0)) - 1), x1 = Math.min(S - 1, Math.ceil(a.wx(W)) + 1), y0 = Math.max(0, Math.floor(a.wy(0)) - 1), y1 = Math.min(S - 1, Math.ceil(a.wy(H)) + 3);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const c = y * S + x, m = f.state[c] && f.memory[c], dc = this.decor.get(c); if (dc !== undefined && !m && f.state[c] && !w.solid[c]) { const s = Art.get('d_' + dc); if (s) this.blit(s, x + 0.2 + pick(x, y, 7) * 0.1, y + 0.2 + pick(y, x, 7) * 0.1); } if (m) { const v = (Math.imul(c, 2654435761) >>> 0) % 97; list.push({ y: y + 0.78, d: () => this.blit(this.node(KINDS[m - 1], v), x + 0.5 + (v % 7 - 3) * 0.04, y + 0.70 + (v % 5) * 0.03, false, KINDS[m - 1] === 'forest' ? 0.92 + (v % 9) * 0.03 : 1) }); } }
    for (const n of w.animals.values()) if (f.at(n.x, n.y) === FOG.VISIBLE) list.push({ y: n.y, d: () => { const h = this.heading('n' + n.id, n.x, n.y, null, n.face), mv = n.alive && (Math.abs(h.x - (h.px || 0)) + Math.abs(h.y - (h.py || 0)) > 0.002); if (mv) h.still = 0; else h.still = (h.still || 0) + 1; h.px = n.x; h.py = n.y; const s = Art.get('a_' + n.kind + '_' + (!n.alive ? 5 : h.still < 6 ? 1 + Math.floor(t * 7) % 4 : 0) + '_' + (n.alive ? h.d : 2)); if (s) { this.shadow(n.x, n.y, 0.3); this.blit(s, n.x, n.y, h.flip, 1.15); } else this.blit(this.animal(n), n.x, n.y, n.face < 0); } });
    /* 城牆：依左右上下有沒有相連，選直段或轉角 */
    const line = (b, era) => {
      const k = b.strong && era < 2 ? 1 : era < 2 ? 0 : era < 4 ? 1 : 2, col = root.PALETTE.colors[b.owner], on = (x, y) => { const q = w.inside(x, y) && w.buildings.get(w.buildAt[w.cell(x, y)]); return !!q && q.owner === b.owner && C.BUILDINGS[q.type].cls === 'wall'; };
      if (b.type === 'gate') { const l = [on(b.x - 1, b.y) || on(b.x + 2, b.y), on(b.x - 1, b.y + 1) || on(b.x + 2, b.y + 1)], u = [on(b.x, b.y - 1) || on(b.x, b.y + 2), on(b.x + 1, b.y - 1) || on(b.x + 1, b.y + 2)], v = !(l[0] || l[1]) && (u[0] || u[1]), off = q => q[0] && !q[1] ? -0.5 : q[1] && !q[0] ? 0.5 : 0, s = Art.get('b_gate' + (v ? 'v' : 'h') + '_w' + k, col); return s && [s, b.x + 1 + (v ? off(u) : 0), b.y + 1 + (v ? 0 : off(l))]; }
      const h = on(b.x - 1, b.y) || on(b.x + 1, b.y), v = on(b.x, b.y - 1) || on(b.x, b.y + 1), s = Art.get('b_wall' + (h === v ? 'p' : h ? 'h' : 'v') + '_w' + k, col); return s && [s, b.x + 0.5, b.y + 0.5];
    };
    const house = (b, old) => (b.x + b.size < x0 - 1 || b.x > x1 + 1 || b.y + b.size < y0 - 1 || b.y > y1 + 4) || list.push({ y: C.BUILDINGS[b.type].walkable ? b.y : b.type === 'gate' ? b.y + 1.05 : b.type === 'wall' ? b.y + 0.6 : b.y + b.size - 0.15, d: () => {
      const X = a.sx(b.x), Y = a.sy(b.y), q = b.size * z, sel = view.selected.has(b.id);
      if (sel) { g.strokeStyle = '#fff'; g.lineWidth = 2; g.strokeRect(X + 1, Y + 1, q - 2, q - 2); }
      const site = b.progress < 1 && b.type !== 'field' && Art.get('x_site' + b.size); if (site) { this.blit(site, b.x + b.size / 2, b.y + b.size / 2); } else  if (b.progress < 1) { g.fillStyle = '#6b513399'; g.fillRect(X + 3, Y + 3, q - 6, q - 6); g.strokeStyle = '#d0ad72'; g.lineWidth = Math.max(1.5, z * 0.06); g.strokeRect(X + 5, Y + 5, q - 10, q - 10); g.beginPath(); g.moveTo(X + 5, Y + 5); g.lineTo(X + q - 5, Y + q - 5); g.moveTo(X + q - 5, Y + 5); g.lineTo(X + 5, Y + q - 5); g.stroke(); g.globalAlpha = 0.25 + b.progress * 0.65; }
      const era = old && b.era !== undefined ? b.era : w.eraOf ? w.eraOf(b.owner) : 1, seg = C.BUILDINGS[b.type].cls === 'wall' && line(b, era), yard = era > 0 && b.progress === 1 && b.type !== 'field' && !C.BUILDINGS[b.type].needsNoYard && C.BUILDINGS[b.type].cls !== 'wall' && (p => Art.get('b_yard' + b.size + p + '_y' + era, root.PALETTE.colors[b.owner]));
      if (seg) { if (b.progress < 1) g.globalAlpha = 0.35 + b.progress * 0.5; this.blit(...seg); g.globalAlpha = 1; } else { if (yard) { const q = yard('b'); if (q) this.blit(q, b.x + b.size / 2, b.y + b.size / 2); }
      const s = this.building(b.type, b.owner, undefined, era); if (b.progress < 1) { const v = s.art ? Math.max(0, b.progress * 1.12 - 0.12) : Math.max(0.12, b.progress), h = s.h * z; if (site) g.globalAlpha = 1; g.save(); g.beginPath(); g.rect(X - z, a.sy(b.y + b.size) + (s.oy + s.h) * z - h * v, q + 2.5 * z, h * v + z); g.clip(); this.blit(s, b.x + b.size / 2, b.y + b.size); g.restore(); } else this.blit(s, b.x + b.size / 2, b.y + (s.mid ? b.size / 2 : b.size)); g.globalAlpha = 1; if (yard) { const q = yard('f'); if (q) this.blit(q, b.x + b.size / 2, b.y + b.size / 2); } }
      const crop = b.type === 'field' && b.progress === 1 && b.fert !== undefined && Art.get('c_' + Math.max(0, Math.min(3, Math.ceil(b.fert / b.maxFert * 4) - 1))); if (crop) { if (b.fert > 0) this.blit(crop, b.x + b.size / 2, b.y + b.size / 2); }
      else if (b.type === 'field' && b.progress === 1 && b.fert !== undefined) { const v = b.fert / b.maxFert; for (let j = 0; j < 5; j++) for (let i = 0; i < 6; i++) if ((i * 5 + j * 7) % 30 < v * 30) { const fx = a.sx(b.x + 0.25 + i * 0.3), fy = a.sy(b.y + 0.32 + j * 0.35); g.fillStyle = '#7f9a3c'; g.fillRect(fx - z * 0.02, fy - z * 0.16, z * 0.05, z * 0.18); g.fillStyle = '#e2bf57'; g.beginPath(); g.ellipse(fx, fy - z * 0.18, z * 0.055, z * 0.09, 0, 0, 7); g.fill(); } }
      if (old) return; const bx = a.sx(b.x + b.size / 2), by = Y - z * 0.35;
      if (b.progress < 1) this.bar(bx, by, q * 0.75, b.progress, '#f0c04a'); else if (b.sow > 0) this.bar(bx, by, q * 0.75, b.sow, '#8fc25a'); else if (sel || b.hp < b.maxHp * (seg ? 0.98 : 1)) this.bar(bx, by, q * 0.75, b.type === 'field' ? b.fert / b.maxFert : b.hp / b.maxHp, b.type === 'field' ? '#e2bf57' : root.PALETTE.mark(b.owner)); if (b.queue && b.queue.length) this.bar(bx, by - 8, q * 0.75, b.queue[0].p, '#8ec3ff'); if (b.research && b.research.length) this.bar(bx, by - 16, q * 0.75, b.research[0].p, '#d9a8ff');
    } });
    for (const b of w.buildings.values()) if (b.owner === this.player) house(b, false);
    for (const b of f.ghosts.values()) { const live = w.buildings.get(b.id), vis = live && w.cellsOf(b).some(c => f.state[c] === FOG.VISIBLE); house(vis ? live : b, !vis); }
    for (const u of w.units.values()) if (u.owner === this.player || f.at(u.x, u.y) === FOG.VISIBLE) list.push({ y: u.y, d: () => {
      if (u.owner !== this.player) { const F = root.PALETTE.kind[u.owner] === 'foe', big = C.UNITS[u.type].look.body, r = C.UNITS[u.type].look.mark === 'elephant' ? 0.72 : big === 'horse' ? 0.5 : big === 'frame' || big === 'wagon' ? 0.66 : 0.3; g.fillStyle = root.PALETTE.mark(u.owner) + '3d'; g.strokeStyle = root.PALETTE.mark(u.owner); g.lineWidth = Math.max(1.5, z * 0.045); if (!F) g.setLineDash([z * 0.14, z * 0.09]); g.beginPath(); g.ellipse(a.sx(u.x), a.sy(u.y), z * r, z * r * 0.52, 0, 0, 7); g.fill(); g.stroke(); g.setLineDash([]); }
      if (view.selected.has(u.id)) { g.strokeStyle = '#fff'; g.lineWidth = 2; g.beginPath(); g.ellipse(a.sx(u.x), a.sy(u.y), z * 0.32, z * 0.17, 0, 0, 7); g.stroke(); }
      const A = this.artUnit(u, t + u.id * 0.13), form = C.UNITS[u.type].look; if (A) { this.shadow(u.x, u.y, form.mark === 'elephant' ? 0.75 : form.body === 'horse' ? 0.5 : form.body === 'wagon' || form.body === 'frame' ? 0.7 : 0.27); this.blit(A.s, u.x, u.y, A.flip, UNIT_K); } else this.blit(this.unit(u, t + u.id * 0.13), u.x, u.y, u.face < 0); if (u.carry.amt >= 1) { g.fillStyle = C.RESOURCES[u.carry.res].color; g.strokeStyle = '#0006'; g.lineWidth = 1; g.beginPath(); g.arc(a.sx(u.x - u.face * 0.2), a.sy(u.y - 0.36), z * 0.1, 0, 7); g.fill(); g.stroke(); }
      const big = C.UNITS[u.type].look.body, m = u.maxHp || C.UNITS[u.type].hp; if (view.selected.has(u.id) || u.hp < m - 0.5) this.bar(a.sx(u.x), a.sy(u.y - (C.UNITS[u.type].look.mark === 'elephant' ? 2.5 : big === 'horse' ? 1.6 : big === 'frame' ? 1.9 : big === 'wagon' ? 1.35 : 1.12)), z * 0.55, u.hp / m, root.PALETTE.mark(u.owner)); if (u.rank) { g.fillStyle = '#ffd766'; for (let i = 0; i < u.rank; i++) { g.beginPath(); g.arc(a.sx(u.x) + (i - (u.rank - 1) / 2) * z * 0.16, a.sy(u.y + 0.16), z * 0.05, 0, 7); g.fill(); } }
    } });
    list.sort((p, q) => p.y - q.y); for (const o of list) o.d(); if (view.over) view.over(this);
    this.paintFog(f); g.imageSmoothingEnabled = true; g.drawImage(this.fogC, 0.5, 0.5, S + 1, S + 1, a.sx(-0.5), a.sy(-0.5), (S + 1) * z, (S + 1) * z);
    this.badges(f, W, H);
    /* 和平條約的光牆 */
    if (w.barrier) { const B = w.barrier, pulse = 0.5 + 0.5 * Math.sin(t * 2.2); for (let y = y0; y <= Math.min(S - 1, y1); y++) for (let x = x0; x <= x1; x++) { const c = y * S + x; if (!B[c] || f.state[c] === FOG.UNSEEN) continue; const X = a.sx(x), Y = a.sy(y); g.fillStyle = 'rgba(120,205,255,' + (0.16 + pulse * 0.08) + ')'; const up = y > 0 && B[c - S]; g.fillRect(X, up ? Y : Y - z * 0.7, z + 0.6, up ? z : z * 1.7); g.fillStyle = 'rgba(190,235,255,' + (0.35 + pulse * 0.25) + ')'; if (!up) g.fillRect(X, Y - z * 0.72, z + 0.6, Math.max(1.5, z * 0.06)); if ((x + y) % 2 === 0) { const h = ((t * 0.35 + (x * 7 + y * 3) % 10 / 10) % 1); g.globalAlpha = 1 - h; g.beginPath(); g.arc(X + z * 0.5, Y + z * 0.9 - h * z * 1.5, z * 0.06, 0, 7); g.fill(); g.globalAlpha = 1; } } }
    if (view.ghost && view.ghost.cells) { for (const [x, y, ok] of view.ghost.cells) { g.globalAlpha = 0.6; g.fillStyle = ok ? '#8fd06a' : '#e0533c'; g.fillRect(a.sx(x), a.sy(y), z, z); g.globalAlpha = 1; } }
    else if (view.ghost) { const q = view.ghost, s = C.BUILDINGS[q.type].size; g.globalAlpha = 0.5; g.fillStyle = q.ok ? '#8fd06a' : '#e0533c'; g.fillRect(a.sx(q.x), a.sy(q.y), s * z, s * z); g.globalAlpha = 0.8; const im = this.building(q.type, this.player); this.blit(im, q.x + s / 2, q.y + (im.mid ? s / 2 : s)); g.globalAlpha = 1; }
    g.textAlign = 'center'; g.font = '700 14px system-ui, sans-serif'; g.lineWidth = 3; g.strokeStyle = '#1b130b'; for (const o of this.floaters) { o.t += view.dt; g.globalAlpha = Math.max(0, 1 - o.t); g.strokeText(o.text, a.sx(o.x), a.sy(o.y) - o.t * 28); g.fillStyle = '#fff'; g.fillText(o.text, a.sx(o.x), a.sy(o.y) - o.t * 28); } g.globalAlpha = 1; this.floaters = this.floaters.filter(o => o.t < 1);
    if (a.box) { const b = a.box; g.fillStyle = '#ffffff22'; g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0); g.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0); }
  }
  /* 別國建築左下角的「敵／友」牌；議事堂加上國名 */
  badges(f, W, H) {
    const g = this.g, a = this.cam, z = a.z; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const b of f.ghosts.values()) {
      const live = this.w.buildings.get(b.id) || b, kind = root.PALETTE.kind[b.owner], foe = kind === 'foe', calm = kind === 'neutral', X = a.sx(b.x + b.size / 2), Y = a.sy(b.y + b.size) + 2; if (b.type === 'field' || b.type === 'wall' || X < -80 || X > W + 80 || Y < -20 || Y > H + 30 || (z < 22 && b.type !== 'hall')) continue;
      const text = (foe ? '敵' + root.PALETTE.side[b.owner] : calm ? '和' : '友') + (live.type === 'hall' ? '・' + C.PEOPLES[this.w.players[b.owner].people].name : ''), s = Math.max(11, Math.min(15, z * 0.3)); g.font = '700 ' + s + 'px system-ui, "PingFang TC", "Noto Sans TC", sans-serif'; const w = g.measureText(text).width + s * 0.9, h = s * 1.55;
      g.fillStyle = foe ? '#b3261ee6' : calm ? '#8a6a12e6' : '#23793be6'; g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.beginPath(); if (g.roundRect) g.roundRect(X - w / 2, Y - h / 2, w, h, foe ? 2 : h / 2); else g.rect(X - w / 2, Y - h / 2, w, h); g.fill(); g.stroke(); g.fillStyle = '#fff'; g.fillText(text, X, Y + s * 0.06);
    } g.textBaseline = 'alphabetic';
  }
  paintFog(f) {
    if (this.fogV === f.version && f.version !== undefined) return; this.fogV = f.version;
    const S = this.w.size, W = S + 2, g = this.fogC.getContext('2d'), im = this.fogI || (this.fogI = g.createImageData(W, W)), d = im.data;
    for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) { const s = i && j && i <= S && j <= S ? f.state[(j - 1) * S + i - 1] : 0; d[(j * W + i) * 4 + 3] = s === FOG.VISIBLE ? 0 : s === FOG.SEEN ? 125 : 255; } g.putImageData(im, 0, 0);
  }
}

const api = { World, KINDS, Fog, FOG, Camera, Minimap, Renderer, Art, FAR, seating };
root.WORLD = api; if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
