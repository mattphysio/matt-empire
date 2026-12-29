/* =====================================================================
 * 《麥特帝國》 combat.js — 階段三：戰鬥、投射物、駐紮與操作指令
 * 依賴 config.js、world.js、economy.js、tech.js。
 * 傷害一律由 CONFIG.damage 計算：
 *   傷害 = max(1, 攻擊 × (1 + 相剋%) × 100 / (100 + 對應護甲))
 *   攻擊與護甲已含科技、民族、老兵與光環；近戰看 armor，遠程看 guard
 * 用法：const war = new COMBAT.Combat(world, eco); 每次 eco.tick() 後呼叫 war.tick()
 * ===================================================================== */
(function (root) {
'use strict';
const C = root.CONFIG || (typeof require !== 'undefined' ? require('./config.js') : null);
const W = root.WORLD || (typeof require !== 'undefined' ? require('./world.js') : null);
const R = C.RULES.combat, GR = R.garrison, DT = 1 / C.RULES.tick, GRID = 4;

class Combat {
  constructor(world, eco, opt) {
    this.w = world; this.eco = eco; this.handlers = {}; this.shots = []; this.volleys = []; this.effects = []; this.grid = new Map(); this.time = 0;
    this.teams = (opt && opt.teams) || eco.players.map((_, i) => i); this.dead = eco.players.map(() => false); this.treaty = (opt && opt.treaty) || 0;
    const remove = world.removeBuilding.bind(world);        // 建築消失前，先把駐軍放出來
    world.removeBuilding = b => { const crew = b.garrison || []; b.garrison = []; remove(b); crew.forEach(u => this.eject(b, u)); };
  }
  /* 事件：hit、death、razed、defeat、alarm、promoted、blocked */
  on(name, fn) { (this.handlers[name] = this.handlers[name] || []).push(fn); }
  emit(name, data) { (this.handlers[name] || []).forEach(fn => fn(data)); }
  foe(a, b) { return this.teams[a] !== this.teams[b] && !(this.w.pacts.size && this.w.pact(a, b)); }
  get peace() { return this.time < this.treaty; }
  find(id) { return this.w.units.get(id) || this.w.buildings.get(id) || null; }
  isB(t) { return t.size !== undefined; }
  pos(t) { return this.isB(t) ? this.w.center(t) : t; }
  dist(u, t) { return this.isB(t) ? this.w.gap(u, t) : Math.hypot(u.x - t.x, u.y - t.y); }
  soldier(u) { return C.UNITS[u.type].cls !== 'worker'; }

  /* ================= 能力值 ================= */
  attackStats(u) {
    const s = this.eco.stats(u.owner, u.type); let atk = s.atk * C.VETERAN[u.rank || 0].atk; if (u.aura > this.time) atk *= u.auraMul; const d = C.UNITS[u.type], m = C.PEOPLES[this.eco.players[u.owner].people].mechanic; if (d.fury && u.hp < u.maxHp * d.fury.below) atk *= d.fury.atk; if (m.id === 'ambush' && this.inWoods(u, m.range)) atk *= m.atk;
    return { cls: s.cls, hit: s.hit, pierce: s.pierce, vs: s.vs, atk };
  }
  inWoods(u, r) { const w = this.w, x = Math.floor(u.x), y = Math.floor(u.y); for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) if (w.inside(x + i, y + j)) { const n = w.nodeAt[w.cell(x + i, y + j)]; if (n && w.nodes.get(n).kind === 'forest') return true; } return false; }
  defenceStats(t) {
    if (this.isB(t)) { const p = this.eco.players[t.owner]; p.bcache = p.bcache || {}; return p.bcache[t.type] || (p.bcache[t.type] = C.buildingStats(this.eco.ctx(t.owner), t.type)); }
    let s = this.eco.stats(t.owner, t.type); const b = C.UNITS[t.type].brace; if (t.phalanx > this.time) s = Object.assign({}, s, { armor: s.armor + C.PEOPLES[this.eco.players[t.owner].people].mechanic.armor }); return b && (t.still || 0) >= b.after ? Object.assign({}, s, { guard: s.guard + b.guard }) : s;
  }
  /* 目標正和別人交戰，而攻擊者在它背後 */
  flanking(u, t) { if (this.isB(t) || !t.task || t.task.k !== 'attack' || t.task.id === u.id) return false; const z = this.find(t.task.id); if (!z) return false; const p = this.pos(z), ax = u.x - t.x, ay = u.y - t.y, bx = p.x - t.x, by = p.y - t.y; return (ax * bx + ay * by) / ((Math.hypot(ax, ay) * Math.hypot(bx, by)) || 1) < R.flankDot; }
  /* 久戰失修：建築承受傷害的倍率 */
  fatigue() { const f = C.RULES.fatigue, p = this.eco.pace.time; return 1 + Math.min(f.max, Math.max(0, this.time - this.treaty - f.start * p) / (60 * p) * f.perMinute); }
  hurt(t, a, src, owner, k) {
    if (!t || t.hp <= 0 || (owner !== undefined && owner !== t.owner && (this.peace || !this.foe(owner, t.owner)))) return; const flank = src && src.hp > 0 && !this.isB(src) && this.flanking(src, t), d = C.damage(a, this.defenceStats(t), (k || 1) * (flank ? C.COMBAT.flank : 1) * (this.isB(t) ? this.fatigue() : 1)); t.hp -= d; t.lastHit = this.time;
    const p = this.pos(t); this.effects.push({ k: this.isB(t) ? 'dust' : 'blood', x: p.x, y: p.y - 0.35, t: 0, life: 0.45 }); this.emit('hit', { target: t, damage: d, owner, flank });
    if (t.hp <= 0) { this.kill(t, src, owner); return; }
    if (this.isB(t) || !this.soldier(t)) { if (!(this.alarmAt > this.time - 8 && this.alarmOf === t.owner)) { this.alarmAt = this.time; this.alarmOf = t.owner; this.emit('alarm', { owner: t.owner, target: t }); } }
    else if (!t.task && src && src.hp > 0 && this.foe(t.owner, src.owner) && !t.hold) this.engage(t, src);
  }
  kill(t, src, owner) {
    const p = this.pos(t);
    if (this.isB(t)) { this.effects.push({ k: 'ruin', x: p.x, y: p.y, s: t.size, t: 0, life: 6 }); this.w.removeBuilding(t); this.eco.countPop(); this.emit('razed', { building: t, owner }); this.checkDefeat(t.owner); }
    else { this.w.units.delete(t.id); this.effects.push({ k: 'fallen', x: t.x, y: t.y, face: t.face, col: root.PALETTE.colors[t.owner], type: t.type, horse: C.UNITS[t.type].look.body === 'horse', t: 0, life: 9 }); this.eco.countPop(); this.emit('death', { unit: t, owner }); }
    if (t.type === 'caravan' && owner !== undefined && this.foe(owner, t.owner)) { const v = Math.round(C.PEOPLES[this.eco.players[t.owner].people].mechanic.silver * C.PEOPLES[this.eco.players[t.owner].people].mechanic.raid); this.eco.players[owner].res.silver += v; this.emit('raid', { owner, victim: t.owner, silver: v, x: t.x, y: t.y }); }
    if (!src || src.hp <= 0 || this.isB(src) || !this.w.units.has(src.id)) return;
    const d = C.UNITS[src.type]; if (d.onKill && d.onKill.heal) src.hp = Math.min(src.maxHp, src.hp + d.onKill.heal); src.kills = (src.kills || 0) + 1;
    const r = src.rank || 0, next = C.VETERAN[r + 1]; if (next && src.kills >= next.kills && this.soldier(src)) { src.rank = r + 1; const m = Math.round(this.eco.stats(src.owner, src.type).hp * next.hp); src.hp += m - src.maxHp; src.maxHp = m; const q = C.PEOPLES[this.eco.players[src.owner].people].mechanic; if (q.id === 'onshou' && q.cls.includes(d.cls)) this.eco.players[src.owner].res.silver += q.reward[src.rank]; this.emit('promoted', { unit: src }); }
  }
  checkDefeat(o) { if (this.dead[o] || [...this.w.buildings.values()].some(b => b.owner === o && b.progress === 1 && C.RULES.victory.buildings.includes(b.type))) return; this.dead[o] = true; this.emit('defeat', { owner: o, reason: 'razed' }); }
  /* 投降，或戰敗後清除殘部 */
  surrender(o) { if (this.dead[o]) return; this.dead[o] = true; this.emit('defeat', { owner: o, reason: 'surrender' }); }
  eliminate(o) { for (const b of [...this.w.buildings.values()]) if (b.owner === o) { b.garrison = []; const p = this.w.center(b); this.effects.push({ k: 'ruin', x: p.x, y: p.y, s: b.size, t: 0, life: 6 }); this.w.removeBuilding(b); } for (const u of [...this.w.units.values()]) if (u.owner === o) this.w.units.delete(u.id); }

  /* ================= 指令 ================= */
  mine(o, list) { return list.map(i => this.w.units.get(i)).filter(u => u && u.owner === o); }
  /* 為整隊分配不重疊的落腳格 */
  spread(units, x, y) { const used = new Set(), S = this.w.size; x = Math.max(0, Math.min(S - 1, x)); y = Math.max(0, Math.min(S - 1, y)); return units.map(() => { const q = this.w.freeNear(x, y, c => !used.has(c)); if (q) used.add(q.c); return q; }); }
  attack(o, list, id) { const t = this.find(id); if (!t || !this.foe(o, t.owner)) return; if (this.peace) { this.emit('blocked', { owner: o, reason: '和平條約期間不能交戰' }); return; } for (const u of this.mine(o, list)) { u.hold = false; u.stuck = 0; u.task = { k: 'attack', id, auto: false, resume: null }; } }
  attackMove(o, list, x, y) { const U = this.mine(o, list), P = this.spread(U, x, y); U.forEach((u, i) => { if (!P[i]) return; u.hold = false; u.stuck = 0; u.task = { k: 'amove', x: P[i].x, y: P[i].y, c: P[i].c, lead: (P.find(Boolean) || {}).c }; }); }
  patrol(o, list, x, y) { const U = this.mine(o, list), P = this.spread(U, x, y); U.forEach((u, i) => { if (!P[i]) return; const s = this.w.freeNear(u.x, u.y); u.hold = false; u.stuck = 0; u.task = { k: 'patrol', leg: 0, ends: [P[i], { x: s.x, y: s.y, c: s.c }] }; }); }
  stop(o, list) { for (const u of this.mine(o, list)) { u.task = null; u.hold = false; } }
  hold(o, list) { for (const u of this.mine(o, list)) { u.task = null; u.hold = true; } }
  move(o, list, x, y) { this.mine(o, list).forEach(u => { u.hold = false; }); this.eco.move(o, list, x, y); }

  /* 排隊形前進：近戰在前、遠程在後、器械殿後，而且走一樣快。kind：amove 遇敵開打、move 只管走 */
  march(o, list, x, y, kind) {
    const U = this.mine(o, list), n = U.length, S = this.w.size; if (!n) return; const lim = v => Math.max(0.5, Math.min(S - 0.5, v)); x = lim(x); y = lim(y);
    const cx = U.reduce((s, u) => s + u.x, 0) / n, cy = U.reduce((s, u) => s + u.y, 0) / n, L = Math.hypot(x - cx, y - cy), dx = L > 2 ? (x - cx) / L : 0, dy = L > 2 ? (y - cy) / L : -1, row = { spear: 0, blade: 0, heavycav: 1, lightcav: 1, javelin: 2, archer: 3 }, rank = u => { const r = row[C.UNITS[u.type].cls]; return r === undefined ? 4 : r; }, side = u => -(u.x - cx) * dy + (u.y - cy) * dx;
    const Q = U.slice().sort((a, b) => rank(a) - rank(b) || a.id - b.id), w = Math.max(3, Math.ceil(Math.sqrt(n * 2.2))), used = new Set(), mid = this.w.freeNear(x, y), V = U.map(u => this.eco.stats(o, u.type).speed).sort((a, b) => a - b), v = kind === 'amove' && n > 1 ? Math.max(V[0], V[n >> 1] * 0.7) : 0;
    for (let i = 0, r = 0; i < n; i += w, r++) Q.slice(i, i + w).sort((a, b) => side(a) - side(b)).forEach((u, k, R) => { const off = k - (R.length - 1) / 2, q = this.w.freeNear(lim(x - dy * off - dx * r), lim(y + dx * off - dy * r), c => !used.has(c)); if (!q) return; used.add(q.c); u.hold = false; u.stuck = 0; u.task = { k: kind, x: q.x, y: q.y, c: q.c, lead: mid ? mid.c : q.c }; if (v) u.task.v = v; });
  }

  /* ----- 駐紮 ----- */
  canGarrison(u, b) { return !!b && b.progress === 1 && this.w.friend(u.owner, b.owner) && u.type !== 'tradecart' && !!C.BUILDINGS[b.type].garrison && GR.cls.includes(C.UNITS[u.type].cls); }
  room(b) { return (C.BUILDINGS[b.type].garrison || 0) - (b.garrison || []).length; }
  garrison(o, list, id) { const b = this.w.buildings.get(id), U = this.mine(o, list).filter(u => this.canGarrison(u, b)); if (!U.length) { this.emit('blocked', { owner: o, reason: '只有農民、弓弩和標槍兵能駐紮' }); return; } U.forEach(u => { u.stuck = 0; u.task = { k: 'garrison', id, back: u.task && u.task.k !== 'garrison' ? u.task : null }; }); }
  eject(b, u) { const f = this.w.freeNear(b.x + b.size / 2, b.y + b.size), h = this.eco.hallFlow(u.owner), q = this.w.freeNear(b.x + b.size / 2, b.y + b.size, c => !h || h[c] < W.FAR) || f; u.x = q.x; u.y = q.y; u.task = u.back || null; u.back = null; this.w.units.set(u.id, u); }
  release(o, id) { const b = this.w.buildings.get(id); if (!b || !this.w.friend(o, b.owner) || !b.garrison) return; const crew = b.garrison; b.garrison = []; crew.forEach(u => this.eject(b, u)); }
  /* 警鐘：農民就近躲避，並記住原本的工作 */
  alarm(o) {
    const B = [...this.w.buildings.values()].filter(b => b.owner === o && b.progress === 1 && C.BUILDINGS[b.type].garrison), left = new Map(B.map(b => [b.id, this.room(b)]));
    for (const u of this.w.units.values()) { if (u.owner !== o || u.type !== 'peasant' || (u.task && u.task.k === 'garrison')) continue; const b = B.filter(b => left.get(b.id) > 0).sort((p, q) => this.w.gap(u, p) - this.w.gap(u, q))[0]; if (!b) break; left.set(b.id, left.get(b.id) - 1); u.task = { k: 'garrison', id: b.id, back: u.task }; }
  }
  allClear(o) { for (const b of this.w.buildings.values()) if (b.owner === o && b.garrison) { const out = b.garrison.filter(u => u.type === 'peasant'); b.garrison = b.garrison.filter(u => u.type !== 'peasant'); out.forEach(u => this.eject(b, u)); } for (const u of this.w.units.values()) if (u.owner === o && u.type === 'peasant' && u.task && u.task.k === 'garrison') u.task = u.task.back; }

  /* ================= 索敵 ================= */
  rebuild() { this.grid.clear(); for (const u of this.w.units.values()) { const k = Math.floor(u.x / GRID) + ',' + Math.floor(u.y / GRID), a = this.grid.get(k); if (a) a.push(u); else this.grid.set(k, [u]); } }
  around(x, y, r, fn) { for (let j = Math.floor((y - r) / GRID); j <= Math.floor((y + r) / GRID); j++) for (let i = Math.floor((x - r) / GRID); i <= Math.floor((x + r) / GRID); i++) for (const u of this.grid.get(i + ',' + j) || []) if (u.hp > 0 && this.w.units.has(u.id) && Math.hypot(u.x - x, u.y - y) <= r) fn(u); }
  /* 優先打威脅大的：軍隊 > 會射擊的建築 > 農民 > 其他建築；衝撞車只找建築 */
  seek(u, r) {
    if (this.peace) return null;
    const s = C.UNITS[u.type], min = s.minRange || 0, ram = s.cls === 'siege' && s.hit === 'melee'; let best = null, bs = 1e9; const put = (t, v) => { if (v < bs) { bs = v; best = t; } };
    if (!ram) this.around(u.x, u.y, r, t => { if (this.foe(u.owner, t.owner)) { const d = Math.hypot(t.x - u.x, t.y - u.y); if (d >= min) put(t, d + (this.soldier(t) ? 0 : 4)); } });
    for (const b of this.w.buildings.values()) if (this.foe(u.owner, b.owner) && C.BUILDINGS[b.type].cls !== 'wall') { const d = this.w.gap(u, b); if (d <= r && d >= min) put(b, d + (s.cls === 'siege' ? 0 : C.BUILDINGS[b.type].shoot ? 6 : 12)); }
    return best;
  }
  engage(u, t) { const old = u.task; u.task = { k: 'attack', id: t.id, auto: true, resume: old && old.k !== 'attack' ? old : old ? old.resume : null, post: old ? null : { x: u.x, y: u.y } }; u.stuck = 0; }

  /* ================= 模擬 ================= */
  tick() {
    const calm = this.peace; this.time += DT; if (!this.peace && this.w.barrier) { this.w.dropBarrier(); if (calm) this.emit('peace', {}); } const w = this.w, T = this.eco.ticks; if (T % 3 === 0) this.rebuild(); if (T % 10 === 0) this.auras();
    for (const u of [...w.units.values()]) {
      if (u.hp <= 0) continue; u.cd = Math.max(0, (u.cd || 0) - DT); if (u.pose > 0) u.pose--; u.vx = u.x - (u.px === undefined ? u.x : u.px); u.vy = u.y - (u.py === undefined ? u.y : u.py); u.px = u.x; u.py = u.y; u.still = Math.hypot(u.vx, u.vy) < 0.004 ? (u.still || 0) + DT : 0;
      const k = u.task ? u.task.k : null;
      if (k === 'attack') this.actAttack(u); else if (k === 'garrison') this.actGarrison(u);
      else if (k === 'amove' || k === 'patrol') this.actMarch(u);
      else if (!k && this.soldier(u) && (T + u.id) % 8 === 0) { const s = this.eco.stats(u.owner, u.type), t = this.seek(u, u.hold ? Math.max(0.95, s.range) : s.sight); if (t && !(this.isB(t) && !C.BUILDINGS[t.type].shoot)) this.engage(u, t); }
    }
    for (const b of [...w.buildings.values()]) if (b.progress === 1 && b.hp > 0) this.actBuilding(b);
    for (const v of this.volleys) { v.wait -= DT; if (v.wait <= 0) this.launch(v); } this.volleys = this.volleys.filter(v => v.wait > 0);
    for (const s of this.shots) { s.t += DT; if (s.t >= s.dur) this.land(s); } this.shots = this.shots.filter(s => s.t < s.dur);
    for (const e of this.effects) e.t += DT; this.effects = this.effects.filter(e => e.t < e.life);
  }
  auras() { for (const u of this.w.units.values()) { const m = C.PEOPLES[this.eco.players[u.owner].people].mechanic; if (m.id === 'phalanx' && C.UNITS[u.type].cls === 'spear') { let n = 0; this.around(u.x, u.y, m.radius, t => { if (t !== u && t.owner === u.owner && C.UNITS[t.type].cls === 'spear') n++; }); if (n >= m.near) u.phalanx = this.time + 0.8; } const a = C.UNITS[u.type].aura; if (a) this.around(u.x, u.y, a.radius, t => { if (t.owner === u.owner && a.cls.includes(C.UNITS[t.type].cls)) { t.aura = this.time + 0.8; t.auraMul = a.mul; } }); } }
  clear(u, p) { const d = Math.hypot(p.x - u.x, p.y - u.y), n = Math.ceil(d * 3); for (let i = 1; i < n; i++) if (this.w.solidOf(u.owner)[this.w.cell(u.x + (p.x - u.x) * i / n, u.y + (p.y - u.y) * i / n)]) return false; return true; }
  /* 走不到就打穿城牆：沿最短路線前進，下一步是敵方城牆就先拆那一段，拆完接著做原本的事 */
  breach(u, c, x, y, step) {
    if (this.peace || !this.soldier(u)) return false; const f = this.w.flowBreach(c, u.owner), R = this.eco.stats(u.owner, u.type).range, b = R > 2 ? this.ahead(u, f, R) : this.w.blocker(u, f); if (!b) return this.w.walk(u, f, x, y, step);
    u.task = { k: 'attack', id: b.id, auto: true, breach: true, ver: this.w.version, resume: u.task, post: null }; u.stuck = 0; return true;
  }
  /* 遠程單位：沿路線往前看，射程內有擋路的牆就停在原地打 */
  ahead(u, f, R) {
    const p = { x: u.x, y: u.y, owner: u.owner }, S = this.w.size; for (let i = 0; i < R + 2; i++) { const b = this.w.blocker(p, f); if (b) return this.w.gap(u, b) <= R - 0.3 ? b : null; const x = Math.floor(p.x), y = Math.floor(p.y); let bv = f[y * S + x], bx = -1, by = 0; for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) if (this.w.inside(x + k, y + j) && f[(y + j) * S + x + k] < bv) { bv = f[(y + j) * S + x + k]; bx = x + k; by = y + j; } if (bx < 0) return null; p.x = bx + 0.5; p.y = by + 0.5; } return null;
  }
  go(u, f, c, x, y, step) { const w = this.w, h = w.cell(u.x, u.y); if (f[h] === W.FAR && !w.solidOf(u.owner)[h]) return this.breach(u, c, x, y, step); return w.walk(u, f, x, y, step); }
  chase(u, t, step) {
    if (this.isB(t)) return this.go(u, this.w.flowBuilding(t, u.owner), this.w.cell(t.x, t.y), t.x, t.y, step); const d = Math.hypot(t.x - u.x, t.y - u.y);
    if (d < 3 && this.clear(u, t)) { const k = Math.min(step, d) / d, nx = u.x + (t.x - u.x) * k, ny = u.y + (t.y - u.y) * k; if (!this.w.solidOf(u.owner)[this.w.cell(nx, ny)]) { u.x = nx; u.y = ny; if (Math.abs(t.x - u.x) > 0.05) u.face = t.x > u.x ? 1 : -1; u.moving = 3; return true; } }
    return this.go(u, this.w.route(u, this.w.cell(t.x, t.y)), this.w.cell(t.x, t.y), t.x, t.y, step);
  }
  actAttack(u) {
    const k = u.task, t = this.find(k.id), s = this.eco.stats(u.owner, u.type), d = C.UNITS[u.type];
    if (!t || t.hp <= 0 || !this.foe(u.owner, t.owner)) { this.nextTarget(u); return; }
    /* 別人已經打出缺口，就不必再拆眼前這段 */
    if (k.breach && k.ver !== this.w.version) { k.ver = this.w.version; const r = k.resume, q = r && (r.id !== undefined ? this.find(r.id) : r.k === 'patrol' ? r.ends[r.leg] : r); if (q) { const f = this.isB(q) ? this.w.flowBuilding(q, u.owner) : this.w.flowCell(q.c === undefined ? this.w.cell(q.x, q.y) : q.c, u.owner); if (f[this.w.cell(u.x, u.y)] < W.FAR) { u.task = r; u.stuck = 0; return; } } }
    if (k.auto && k.post && Math.hypot(u.x - k.post.x, u.y - k.post.y) > R.leash) { this.nextTarget(u, true); return; }
    if (k.auto && (!this.isB(t) || k.breach) && (this.eco.ticks + u.id) % 15 === 0) { const n = this.seek(u, s.sight); if (n && n.id !== t.id && (k.breach ? !this.isB(n) && this.dist(u, n) < s.range + 0.4 : this.dist(u, n) + 1 < this.dist(u, t))) { k.id = n.id; return; } }
    const g = this.dist(u, t), reach = Math.max(this.isB(t) ? 0.95 : 0, s.range), p = this.pos(t);
    if (d.minRange && g < d.minRange && !k.breach) { if (k.auto) this.nextTarget(u, true); return; }
    if (g > reach) { if (u.hold) { u.task = null; return; } if (!this.chase(u, t, s.speed * DT) && u.task === k) { if (k.auto) this.nextTarget(u, true); else u.task = null; } return; }
    if (Math.abs(p.x - u.x) > 0.05) u.face = p.x > u.x ? 1 : -1; if (u.cd > 0) { if (u.cd < 0.4 && u.pose <= 0) { u.pose = 2; u.poseF = 2; } return; }
    u.cd = s.reload; u.pose = 6; u.poseF = 3; const a = this.attackStats(u);
    if (d.hit === 'missile') { this.launch({ from: u, owner: u.owner, x: u.x, y: u.y, h: d.look.body === 'horse' ? 0.9 : 0.5, target: t, a, kind: R.weaponShot[d.look.weapon] || 'arrow', speed: d.projectile || 9, splash: d.splash || 0 }); return; }
    this.hurt(t, a, u, u.owner); if (d.sweep) this.around(p.x, p.y, 1, v => { if (v !== t && this.foe(u.owner, v.owner)) this.hurt(v, a, u, u.owner, d.sweep); });
  }
  /* 目標倒下後：附近還有敵人就接著打，否則回到原本的行軍、巡邏或崗位 */
  nextTarget(u, giveUp) {
    const k = u.task, s = this.eco.stats(u.owner, u.type), t = !giveUp && this.soldier(u) && this.seek(u, u.hold ? s.range : s.sight);
    if (t && (k.resume || !this.isB(t) || C.BUILDINGS[t.type].shoot || C.UNITS[u.type].cls === 'siege')) { u.task = { k: 'attack', id: t.id, auto: true, resume: k.resume, post: k.post }; return; }
    if (k.resume) { u.task = k.resume; u.stuck = 0; return; } if (k.post) { const q = this.w.freeNear(k.post.x, k.post.y); u.task = q ? { k: 'move', x: q.x, y: q.y, c: q.c } : null; return; } u.task = null;
  }
  actMarch(u) {
    const k = u.task, s = this.eco.stats(u.owner, u.type); if (this.soldier(u) && (this.eco.ticks + u.id) % 6 === 0) { const t = this.seek(u, s.sight); if (t) { this.engage(u, t); return; } }
    const p = k.k === 'patrol' ? k.ends[k.leg] : k, ok = this.go(u, this.w.route(u, p.c, k.lead), p.c, p.x, p.y, Math.min(s.speed, k.v || 99) * DT); if (u.task !== k) return; const far = Math.hypot(u.x - p.x, u.y - p.y); if (ok && far > (this.w.solidOf(u.owner)[p.c] ? 1.5 : 0.15) && u.stuck < 60) return; u.stuck = 0; if (k.k === 'patrol' && ok) k.leg = 1 - k.leg; else u.task = null;
  }
  actGarrison(u) {
    const k = u.task, b = this.w.buildings.get(k.id); if (!this.canGarrison(u, b) || this.room(b) <= 0) { u.task = null; this.emit('blocked', { owner: u.owner, reason: '那裡已經滿了' }); return; }
    if (this.w.gap(u, b) > 0.95) { if (!this.w.walk(u, this.w.flowBuilding(b, u.owner), b.x, b.y, this.eco.stats(u.owner, u.type).speed * DT)) u.task = null; return; }
    u.back = k.back; u.task = null; b.garrison = b.garrison || []; b.garrison.push(u); this.w.units.delete(u.id);
  }
  /* 建築：治療駐軍，並依駐紮人數多射幾支箭 */
  arrows(b) { let n = 0; for (const u of b.garrison || []) n += GR.arrows[C.UNITS[u.type].cls] || 0; return 1 + Math.min(GR.maxExtra[b.type] || 0, Math.floor(n)); }
  actBuilding(b) {
    const d = C.BUILDINGS[b.type]; if (b.garrison) for (const u of b.garrison) u.hp = Math.min(u.maxHp, u.hp + GR.heal * DT); const mech = C.PEOPLES[this.eco.players[b.owner].people].mechanic; if (mech.id === 'stockade' && b.garrison && b.hp < b.maxHp) b.hp = Math.min(b.maxHp, b.hp + b.garrison.length * mech.repair * DT); if (!d.shoot || this.peace) return; b.cd = Math.max(0, (b.cd || 0) - DT); if (b.cd > 0 || (this.eco.ticks + b.id) % 4) return;
    const m = this.w.center(b), T = []; this.around(m.x, m.y, d.shoot.range + b.size / 2, t => { if (this.foe(b.owner, t.owner) && this.w.gap(t, b) <= d.shoot.range) T.push(t); }); if (!T.length) return;
    T.sort((p, q) => this.w.gap(p, b) - this.w.gap(q, b) || p.id - q.id); b.cd = d.shoot.reload; const n = this.arrows(b), atk = C.resolve(this.eco.ctx(b.owner), 'building', b.type, d, 'shot', d.shoot.atk);
    for (let i = 0; i < n; i++) this.volleys.push({ wait: i * R.volleyGap, from: b, owner: b.owner, x: m.x + ((i * 7) % 5 - 2) * 0.15 * b.size, y: m.y, h: 1 + b.size * 0.3, target: T[i % Math.min(T.length, 3)], a: { cls: 'building', hit: 'missile', atk, pierce: 0, vs: {} }, kind: 'arrow', speed: R.buildingShotSpeed, splash: 0 });
  }

  /* ----- 投射物：飛向預測落點，命中與否在落地時判定，所以走位能閃躲 ----- */
  launch(v) {
    const t = v.target; if (!t || t.hp <= 0) return; if (v.kind === 'bullet' || v.kind === 'ball') this.effects.push({ k: 'smoke', x: v.x, y: v.y - v.h, s: v.kind === 'ball' ? 1 : 0.45, dx: Math.sign(this.pos(t).x - v.x) || 1, t: 0, life: 1.1 }); const p = this.pos(t); let tx = p.x, ty = p.y, dur = Math.max(0.08, Math.hypot(tx - v.x, ty - v.y) / v.speed); if (!this.isB(t)) { tx += (t.vx || 0) / DT * dur; ty += (t.vy || 0) / DT * dur; dur = Math.max(0.08, Math.hypot(tx - v.x, ty - v.y) / v.speed); }
    const far = Math.hypot(tx - v.x, ty - v.y); this.shots.push({ kind: v.kind, x0: v.x, y0: v.y, h0: v.h, x1: tx, y1: ty, t: 0, dur, arc: R.projectiles[v.kind].arc * Math.min(1, far / 6), target: t, from: v.from, owner: v.owner, a: v.a, splash: v.splash });
  }
  at(s, q) { return { x: s.x0 + (s.x1 - s.x0) * q, y: s.y0 + (s.y1 - s.y0) * q, h: s.h0 + (0.3 - s.h0) * q + s.arc * 4 * q * (1 - q) }; }
  land(s) {
    const src = this.find(s.from.id) || null;
    if (s.splash) { this.effects.push({ k: 'blast', x: s.x1, y: s.y1, s: s.splash, t: 0, life: 0.6 }); const hit = []; this.around(s.x1, s.y1, s.splash, u => { if (this.foe(s.owner, u.owner)) hit.push([u, 1 - 0.5 * Math.hypot(u.x - s.x1, u.y - s.y1) / s.splash]); }); for (const b of this.w.buildings.values()) if (this.foe(s.owner, b.owner)) { const g = this.w.gap({ x: s.x1, y: s.y1 }, b); if (g < s.splash) hit.push([b, 1 - 0.5 * g / s.splash]); } hit.forEach(([t, k]) => this.hurt(t, s.a, src, s.owner, k)); return; }
    let t = s.target; if (t.hp <= 0 || !this.find(t.id) || (!this.isB(t) && Math.hypot(t.x - s.x1, t.y - s.y1) > R.hitRadius)) { t = null; let bd = R.hitRadius * 0.7; this.around(s.x1, s.y1, 1, u => { const d = Math.hypot(u.x - s.x1, u.y - s.y1); if (d < bd && this.foe(s.owner, u.owner)) { bd = d; t = u; } }); }
    if (t) this.hurt(t, s.a, src, s.owner); else this.effects.push({ k: 'stuck', x: s.x1, y: s.y1, dx: s.x1 - s.x0, t: 0, life: 2.5 });
  }

  /* ================= 繪圖：傳給 Renderer.draw 的 over ================= */
  draw(ren) {
    const g = ren.g, a = ren.cam, z = a.z, f = this.w.fogs[ren.player], vis = (x, y) => f.at(x, y) === W.FOG.VISIBLE; g.lineCap = 'round';
    for (const e of this.effects) {
      if (!vis(e.x, e.y)) continue; const X = a.sx(e.x), Y = a.sy(e.y), q = e.t / e.life; g.globalAlpha = Math.min(1, (1 - q) * 2);
      if (e.k === 'blood' || e.k === 'dust') { g.fillStyle = e.k === 'blood' ? '#8c2018' : '#cdb88c'; for (let i = 0; i < 5; i++) { const n = i * 1.3 + e.x * 7; g.beginPath(); g.arc(X + Math.cos(n) * q * 0.34 * z, Y + (Math.sin(n) * 0.22 + q * 0.3) * q * z, 0.035 * z, 0, 7); g.fill(); } }
      else if (e.k === 'smoke') { if (q < 0.12) { g.fillStyle = '#ffd36b'; g.beginPath(); g.arc(X + e.dx * 0.6 * z * e.s, Y, 0.22 * z * e.s, 0, 7); g.fill(); } g.fillStyle = '#ddd8cc'; g.globalAlpha *= 0.55; for (let i = 0; i < 4; i++) { g.beginPath(); g.arc(X + e.dx * (0.55 + i * 0.2 + q * 0.4) * z * e.s, Y - (q * 0.5 + i % 2 * 0.1) * z * e.s, (0.13 + q * 0.28) * z * e.s, 0, 7); g.fill(); } }
      else if (e.k === 'blast') { for (let i = 0; i < 12; i++) { const n = i * 0.55; g.fillStyle = i % 2 ? '#8d7a58' : '#5f5140'; g.beginPath(); g.arc(X + Math.cos(n) * q * e.s * z, Y + Math.sin(n) * q * e.s * 0.6 * z - Math.sin(q * 3.1) * 0.5 * z * (i % 3) / 2, (1 - q * 0.6) * 0.13 * z, 0, 7); g.fill(); } }
      else if (e.k === 'fallen' && e.type && W.Art.get('u_' + e.type + '_0_2', e.col)) { const s = W.Art.get('u_' + e.type + '_0_2', e.col), big = C.UNITS[e.type].look.body === 'wagon' || C.UNITS[e.type].look.body === 'frame', k = 1.2 * z, tip = Math.min(1, e.t / 0.35); g.fillStyle = '#4a120c66'; g.beginPath(); g.ellipse(X, Y, (e.horse ? 0.5 : 0.3) * z * tip, 0.17 * z * tip, 0, 0, 7); g.fill(); g.save(); g.translate(X, Y); if (e.face < 0) g.scale(-1, 1); g.rotate(-tip * (big ? 0.25 : e.horse ? 1.35 : 1.45)); g.filter = 'none'; g.drawImage(s, s.ox * k, s.oy * k, s.w * k, s.h * k); g.restore(); }
      else if (e.k === 'fallen') { g.globalAlpha *= 0.85; g.fillStyle = '#5a1a1455'; g.beginPath(); g.ellipse(X, Y, 0.3 * z, 0.14 * z, 0, 0, 7); g.fill(); g.fillStyle = e.horse ? '#6b4b30' : e.col; g.beginPath(); g.ellipse(X, Y - 0.05 * z, (e.horse ? 0.4 : 0.22) * z, 0.1 * z, 0, 0, 7); g.fill(); g.fillStyle = '#d9a77c'; g.beginPath(); g.arc(X + e.face * 0.27 * z, Y - 0.04 * z, 0.08 * z, 0, 7); g.fill(); }
      else if (e.k === 'ruin') { const s = W.Art.get('x_rubble'); if (s) { const k = z * e.s / 2; g.drawImage(s, X + s.ox * k, Y + s.oy * k, s.w * k, s.h * k); } else for (let i = 0; i < 14; i++) { const n = i * 2.4, r = Math.sqrt(i / 14) * e.s * 0.48; g.fillStyle = ['#7d6a4c', '#5e5040', '#98866a'][i % 3]; g.beginPath(); g.ellipse(X + Math.cos(n) * r * z, Y + Math.sin(n) * r * 0.7 * z, 0.22 * z, 0.14 * z, n, 0, 7); g.fill(); } g.fillStyle = '#4b433a'; for (let i = 0; i < 4; i++) { const k = (e.t * 0.5 + i / 4) % 1; g.globalAlpha = (1 - k) * 0.35 * (1 - q); g.beginPath(); g.arc(X + (i - 1.5) * 0.4 * z, Y - k * 1.8 * z, (0.2 + k * 0.4) * z, 0, 7); g.fill(); } }
      else if (e.k === 'stuck') { g.strokeStyle = '#d9c79c'; g.lineWidth = Math.max(1, 0.03 * z); g.beginPath(); g.moveTo(X, Y); g.lineTo(X - Math.sign(e.dx) * 0.14 * z, Y - 0.26 * z); g.stroke(); }
    }
    g.globalAlpha = 1;
    for (const s of this.shots) {
      const q = s.t / s.dur, p = this.at(s, q), n = this.at(s, Math.min(1, q + 0.04)); if (!vis(p.x, p.y)) continue; const X = a.sx(p.x), Y = a.sy(p.y - p.h); g.fillStyle = '#0004'; g.beginPath(); g.ellipse(X, a.sy(p.y), 0.09 * z, 0.045 * z, 0, 0, 7); g.fill();
      if (s.kind === 'ball') { g.fillStyle = '#1d1c1b'; g.beginPath(); g.arc(X, Y, 0.1 * z, 0, 7); g.fill(); continue; } if (s.kind === 'bullet') { g.fillStyle = '#2a2723'; g.beginPath(); g.arc(X, Y, Math.max(1.3, 0.035 * z), 0, 7); g.fill(); continue; }
      if (s.kind === 'stone') { g.fillStyle = '#5e5a52'; g.beginPath(); g.arc(X, Y, 0.17 * z, 0, 7); g.fill(); g.fillStyle = '#918c80'; g.beginPath(); g.arc(X - 0.05 * z, Y - 0.05 * z, 0.09 * z, 0, 7); g.fill(); continue; }
      const dx = a.sx(n.x) - X, dy = a.sy(n.y - n.h) - Y, d = Math.hypot(dx, dy) || 1, L = (s.kind === 'javelin' ? 0.5 : s.kind === 'bolt' ? 0.26 : 0.38) * z, ux = dx / d, uy = dy / d; g.strokeStyle = s.kind === 'bolt' ? '#3b3f42' : '#7a5a35'; g.lineWidth = Math.max(1.2, 0.035 * z); g.beginPath(); g.moveTo(X - ux * L, Y - uy * L); g.lineTo(X, Y); g.stroke(); g.fillStyle = '#e8edf0'; g.beginPath(); g.arc(X, Y, 0.04 * z, 0, 7); g.fill();
    }
    g.font = '700 13px system-ui, sans-serif'; g.textAlign = 'center'; for (const b of this.w.buildings.values()) if (b.owner === ren.player && b.garrison && b.garrison.length) { const X = a.sx(b.x + b.size / 2), Y = a.sy(b.y + b.size) - 10; g.fillStyle = '#1b130bcc'; g.fillRect(X - 30, Y - 13, 60, 18); g.fillStyle = '#ffe9b0'; g.fillText('駐 ' + b.garrison.length + '/' + C.BUILDINGS[b.type].garrison, X, Y); }
  }
}

/* =====================================================================
 * Commander：滑鼠與鍵盤操作
 * 左鍵 選取／框選   右鍵 移動、攻擊、採集、施工、駐紮（依目標判斷）
 * A 攻擊移動   S 停止   H 堅守   P 巡邏   G 駐紮   Esc 取消
 * Ctrl 或 Shift＋1–9 編隊；1–9 選取，連按兩下鏡頭跳過去
 * ===================================================================== */
class Commander {
  constructor(world, eco, war, tech, cam, player) { Object.assign(this, { w: world, eco, war, tech, cam, me: player }); this.dead = false; this.sel = new Set(); this.groups = {}; this.mode = null; this.place = null; this.deploy = null; this.marks = []; this.say = () => {}; this.lastKey = { n: 0, t: 0 }; cam.mode = 'box'; cam.wasd = false; this.bind(); }
  units() { return [...this.sel].map(i => this.w.units.get(i)).filter(u => u && u.owner === this.me); }
  ids(fn) { return this.units().filter(fn || (() => true)).map(u => u.id); }
  peasants() { return this.ids(u => u.type === 'peasant'); }
  building() { return [...this.sel].map(i => this.w.buildings.get(i)).find(Boolean) || null; }
  prune() { for (const i of this.sel) if (!this.w.units.has(i) && !this.w.buildings.has(i)) this.sel.delete(i); }
  mark(x, y, c) { this.marks.push({ x, y, c, t: 0 }); }
  /* 游標下的東西：單位優先，其次建築、資源；看不到的不會回傳 */
  pick(x, y) {
    const f = this.w.fogs[this.me], w = this.w; let u = null, bd = Math.max(0.5, 18 / this.cam.z); for (const v of w.units.values()) if (v.owner === this.me || f.at(v.x, v.y) === W.FOG.VISIBLE) { const d = Math.hypot(v.x - x, v.y - 0.4 - y); if (d < bd) { bd = d; u = v; } } if (u) return { unit: u }; if (!w.inside(x, y)) return {};
    const c = w.cell(x, y), b = w.buildings.get(w.buildAt[c]); if (b && (b.owner === this.me || f.ghosts.has(b.id))) return { building: b }; for (const n of w.animals.values()) if (f.at(n.x, n.y) === W.FOG.VISIBLE && Math.hypot(n.x - x, n.y - 0.3 - y) < Math.max(0.6, 18 / this.cam.z)) return { node: n }; const n = w.nodes.get(w.nodeAt[c]); return n && f.at(x, y) ? { node: n } : {};
  }
  spot(x, y) { const s = C.BUILDINGS[this.place].size; return [Math.round(x - s / 2), Math.round(y - s / 2)]; }
  ghost() { if (!this.place) return null; if (this.place === 'wall' && this.anchor) { const m = this.cam.mouse, e = m && !this.touchy ? [Math.floor(this.cam.wx(m.x)), Math.floor(this.cam.wy(m.y))] : this.anchor; return { cells: this.eco.wallCells(...this.anchor, ...e).map(([x, y]) => [x, y, this.eco.canBuild(this.me, 'wall', x, y, false).ok]) }; } if (!this.cam.mouse) return null; const [x, y] = this.spot(this.cam.wx(this.cam.mouse.x), this.cam.wy(this.cam.mouse.y)); return { type: this.place, x, y, ok: this.eco.canBuild(this.me, this.place, x, y, !this.deploy).ok }; }
  setMode(m) { if (m && !this.units().length) return; this.place = this.deploy = null; this.mode = this.mode === m ? null : m; }
  /* 集合點：id 為建築，null 為全軍 */
  startRally(id) { const same = this.mode === 'rally' && this.rallyFor === id; this.place = this.deploy = null; this.mode = same ? null : 'rally'; this.rallyFor = id; }
  setRally(x, y) { const all = this.rallyFor === null; if (all) { const n = this.eco.setMuster(this.me, x, y); this.say(n ? '全軍集合點已設定，' + n + ' 座軍事建築都會送到這裡' : '全軍集合點已設定'); } else { this.eco.setRally(this.me, this.rallyFor, x, y); this.say('集合點已設定，新訓練的人會走到這裡'); } this.mark(x, y, '#8ec3ff'); }
  cancel() { if (this.place || this.mode) this.place = this.mode = this.deploy = this.anchor = null; else this.sel.clear(); }
  startBuild(type) { this.mode = this.deploy = this.anchor = null; this.place = this.place === type ? null : type; }
  startDeploy(id) { const u = this.w.units.get(id); if (!u || !u.cargo) return; this.mode = null; this.deploy = id; this.place = u.cargo.type; }
  /* 手指點偏時，找最近的已知資源（約一個指頭寬） */
  nearNode(x, y) { const f = this.w.fogs[this.me]; let best = null, bd = Math.max(0.9, 30 / this.cam.z); for (const n of this.w.nodes.values()) { if (C.NODES[n.kind].animal ? f.at(n.x, n.y) !== W.FOG.VISIBLE : !f.at(n.x, n.y)) continue; const d = Math.hypot(n.x - x, n.y - (C.NODES[n.kind].animal ? 0.3 : 0) - y); if (d < bd) { bd = d; best = n; } } return best; }
  order(x, y, touch, twice) {
    if (this.place || this.mode) { this.place = this.mode = this.deploy = this.anchor = null; return; } const t = this.pick(x, y), all = this.ids(), P = this.peasants(), b = this.building(), me = this.me; if (touch && P.length && !t.unit && !t.building && !t.node) t.node = this.nearNode(x, y); if (!all.length) { if (b && b.owner === me && b.progress === 1) { this.eco.setRally(me, b.id, x, y); this.mark(x, y, '#8ec3ff'); this.say('集合點已設定'); } return; }
    const e = t.unit || t.building; if (e && this.war.foe(me, e.owner)) { this.war.attack(me, all, e.id); this.mark(x, y, '#ff6a48'); return; } this.mark(x, y, '#fff');
    if (t.building && t.building.owner !== me && this.w.friend(me, t.building.owner) && ['market', 'hall'].includes(t.building.type)) { const T = this.ids(u => u.type === 'tradecart'); if (T.length) { if (this.eco.startTrade(me, T, t.building.id)) this.say('開始往返貿易'); if (T.length === all.length) return; } }
    if (t.node && P.length) { this.eco.gather(me, P, t.node.id); const rest = this.ids(u => u.type !== 'peasant'); if (rest.length) this.war.march(me, rest, x, y, 'amove'); return; }
    if (t.building && t.building.owner === me) { const q = t.building, go = q.progress === 1 ? this.ids(u => this.war.canGarrison(u, q) && (u.type !== 'peasant' || (q.type !== 'hall' && q.hp >= q.maxHp))) : []; if (go.length) this.war.garrison(me, go, q.id); const work = P.filter(i => !go.includes(i)); if (work.length) this.eco.assign(me, work, q.id); const rest = this.ids(u => u.type !== 'peasant' && !go.includes(u.id)); if (rest.length) this.war.move(me, rest, x, y); return; }
    /* 軍隊預設邊走邊打；連點兩下＝急行，只管走，用來撤退 */
    if (P.length) this.eco.move(me, P, x, y); const A = this.ids(u => u.type !== 'peasant'); if (A.length) { this.war.march(me, A, x, y, twice ? 'move' : 'amove'); if (twice) this.say('急行：不還擊，直接過去'); }
  }
  tap(x, y, e) {
    const me = this.me; if (this.place === 'wall') { const p = [Math.floor(x), Math.floor(y)]; this.touchy = e.touch; if (!this.anchor) { this.anchor = p; this.say('再點終點，城牆會連成一線'); return; } if (this.eco.buildWall(me, this.peasants(), ...this.anchor, ...p)) { this.anchor = p; this.say('可以從這裡接著點下一段，或按「取消建造」結束'); } return; }
    if (this.place) { const [a, b] = this.spot(x, y); if (this.deploy) { if (this.tech.deploy(me, this.deploy, a, b)) this.place = this.deploy = null; return; } if (this.eco.build(me, this.peasants(), this.place, a, b) && !e.shift) { this.place = null; if (e.touch) this.peasants().forEach(i => this.sel.delete(i)); } return; } const t = this.pick(x, y);
    if (this.mode) { const m = this.mode, L = this.ids(), q = t.unit || t.building; this.mode = null; if (m === 'rally') this.setRally(x, y); else if (m === 'amove') { if (q && this.war.foe(me, q.owner)) this.war.attack(me, L, q.id); else this.war.march(me, L, x, y, 'amove'); this.mark(x, y, '#ff6a48'); } else if (m === 'run') { this.war.march(me, L, x, y, 'move'); this.mark(x, y, '#fff'); } else if (m === 'patrol') { this.war.patrol(me, L, x, y); this.mark(x, y, '#ffd766'); } else if (m === 'garrison') { if (t.building) this.war.garrison(me, L, t.building.id); else this.say('點一座可以駐紮的建築'); } return; }
    /* 觸控沒有右鍵：已選部隊時，點地面、資源、敵人或工地就是下指令 */
    /* 點到已選的自己人：隊伍裡就當作點地面（擠在一起時才指揮得動） */
    if (e.touch && t.unit && this.sel.size > 1 && this.sel.has(t.unit.id) && this.units().some(u => this.war.soldier(u))) { const A = this.ids(); this.mark(x, y, '#fff'); this.war.march(me, A, x, y, e.double ? 'move' : 'amove'); return; }
    if (e.touch && this.units().length && !(t.unit && t.unit.owner === me) && !(t.building && t.building.owner === me && !(this.peasants().length && (t.building.progress < 1 || t.building.type === 'field' || t.building.hp < t.building.maxHp)))) { const work = this.peasants(); this.order(x, y, true, e.double); if (work.length) { work.forEach(i => this.sel.delete(i)); if (!this.told) { this.told = true; this.say('農民去做了，已自動取消選取'); } } return; }
    if (e.touch && !e.double && t.unit && this.sel.size === 1 && this.sel.has(t.unit.id)) { this.sel.clear(); return; }   // 再點一次＝取消選取
    if (t.unit) { if (!e.shift) this.sel.clear(); if (e.double && t.unit.owner === me) { const c = this.cam; for (const u of this.w.units.values()) if (u.owner === me && u.type === t.unit.type && c.sx(u.x) > 0 && c.sx(u.x) < c.width && c.sy(u.y) > 0 && c.sy(u.y) < c.height) this.sel.add(u.id); } else if (e.shift && this.sel.has(t.unit.id)) this.sel.delete(t.unit.id); else this.sel.add(t.unit.id); return; } if (e.shift) return; this.sel.clear(); if (t.building) this.sel.add(t.building.id);
  }
  /* 框選：軍隊和農民混在一起時，選人數多的那種 */
  box(x0, y0, x1, y1, shift) { let U = [...this.w.units.values()].filter(u => u.owner === this.me && u.x > x0 - 0.2 && u.x < x1 + 0.2 && u.y > y0 && u.y < y1 + 0.6); const S = U.filter(u => this.war.soldier(u)), P = U.filter(u => u.type === 'peasant'); if (S.length && S.length >= P.length) U = S; else if (P.length) U = P; if (!shift) this.sel.clear(); U.forEach(u => this.sel.add(u.id)); }
  saveGroup(n) { const L = this.ids(); if (L.length) { this.groups[n] = L; this.say('第 ' + n + ' 隊：' + L.length + ' 位'); } }
  callGroup(n) { const L = (this.groups[n] || []).filter(i => this.w.units.has(i)); this.groups[n] = L; if (!L.length) return; const now = performance.now(), twice = this.lastKey.n === n && now - this.lastKey.t < 400; this.lastKey = { n, t: now }; this.sel = new Set(L); this.mode = this.place = null; if (twice) { const U = this.units(); this.cam.jump(U.reduce((s, u) => s + u.x, 0) / U.length, U.reduce((s, u) => s + u.y, 0) / U.length); } }
  command(k) { const L = this.ids(), b = this.building(); if (k === 'g' && !L.length && b && b.owner === this.me && b.progress === 1 && Object.values(C.UNITS).some(u => u.at === b.type)) { this.startRally(b.id); return; } if (k === 'a') this.setMode('amove'); else if (k === 'm') this.setMode('run'); else if (k === 'p') this.setMode('patrol'); else if (k === 'g') this.setMode('garrison'); else if (k === 's') { this.war.stop(this.me, L); this.mode = null; } else if (k === 'h') this.war.hold(this.me, L); }
  bind() {
    this.eco.on('built', b => { const m = this.eco.players[this.me].muster; if (b.owner === this.me && m && this.eco.trainsArmy(b.type)) this.eco.setRally(this.me, b.id, m.x, m.y); });
    this.cam.bind({ canBox: () => !this.place && !this.mode, tap: (x, y, e) => this.tap(x, y, e), order: (x, y, twice) => this.order(x, y, false, twice), box: (a, b, c, d, s) => { if (!this.place && !this.mode) this.box(a, b, c, d, s); } });
    root.addEventListener('keydown', e => {
      if (this.dead || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName || '')) return; const d = /^(?:Digit|Numpad)([1-9])$/.exec(e.code || ''); if (d) { e.preventDefault(); if (e.ctrlKey || e.metaKey || e.shiftKey) this.saveGroup(+d[1]); else this.callGroup(+d[1]); return; } if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Escape') { if (this.place || this.mode) this.place = this.mode = this.deploy = this.anchor = null; else this.sel.clear(); return; } const k = (e.code || '').startsWith('Key') ? e.code.slice(3).toLowerCase() : e.key.toLowerCase(); if ('asphgm'.includes(k) && k.length === 1) { e.preventDefault(); this.command(k); }
    });
  }
  flag(g, a, x, y, big) { const z = Math.max(26, a.z) * (big ? 1.15 : 0.95), X = a.sx(x), Y = a.sy(y); g.save(); g.globalAlpha = 1; g.fillStyle = '#0006'; g.beginPath(); g.ellipse(X, Y, z * 0.2, z * 0.09, 0, 0, 7); g.fill(); g.strokeStyle = '#3a2a1a'; g.lineWidth = Math.max(2.5, z * 0.07); g.beginPath(); g.moveTo(X, Y); g.lineTo(X, Y - z); g.stroke(); g.fillStyle = big ? '#ffd766' : '#8ec3ff'; g.strokeStyle = '#1b2a38'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(X, Y - z); g.lineTo(X + z * 0.62, Y - z * 0.8); g.lineTo(X, Y - z * 0.56); g.closePath(); g.fill(); g.stroke(); g.restore(); }
  /* 指令標記與巡邏路線 */
  draw(ren, dt) { const g = ren.g, a = ren.cam, M = this.eco.players[this.me].muster;
    /* 選取的隊伍要去哪裡：橘線＝邊走邊打，白線＝只走 */
    const T = this.units().filter(u => u.task && (u.task.k === 'amove' || u.task.k === 'move')); if (T.length) { const m = f => T.reduce((s, u) => s + f(u), 0) / T.length, x0 = a.sx(m(u => u.x)), y0 = a.sy(m(u => u.y)), x1 = a.sx(m(u => u.task.x)), y1 = a.sy(m(u => u.task.y)); if (Math.hypot(x1 - x0, y1 - y0) > a.z) { const col = T.filter(u => u.task.k === 'amove').length * 2 >= T.length ? '#ff8a5c' : '#ffffff'; g.strokeStyle = col + 'cc'; g.lineWidth = 2.5; g.setLineDash([8, 6]); g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); g.setLineDash([]); g.fillStyle = col; g.beginPath(); g.ellipse(x1, y1, 7, 4.5, 0, 0, 7); g.fill(); } } if (M) this.flag(g, a, M.x, M.y, true); for (const u of this.units()) { const k = u.task && (u.task.k === 'patrol' ? u.task : u.task.resume && u.task.resume.k === 'patrol' ? u.task.resume : null); if (k) { g.strokeStyle = '#ffd76688'; g.lineWidth = 1.5; g.setLineDash([5, 5]); g.beginPath(); g.moveTo(a.sx(k.ends[0].x), a.sy(k.ends[0].y)); g.lineTo(a.sx(k.ends[1].x), a.sy(k.ends[1].y)); g.stroke(); g.setLineDash([]); } } const b = this.building(); if (b && b.owner === this.me && b.rally) { const m = this.w.center(b); g.strokeStyle = '#8ec3ffaa'; g.lineWidth = 1.5; g.setLineDash([4, 5]); g.beginPath(); g.moveTo(a.sx(m.x), a.sy(m.y)); g.lineTo(a.sx(b.rally.x), a.sy(b.rally.y)); g.stroke(); g.setLineDash([]); if (!M || M.x !== b.rally.x || M.y !== b.rally.y) this.flag(g, a, b.rally.x, b.rally.y); } if (b && b.owner === this.me && C.BUILDINGS[b.type].shoot) { const m = this.w.center(b), r = C.BUILDINGS[b.type].shoot.range + b.size / 2; g.strokeStyle = '#ffe9b055'; g.setLineDash([6, 6]); g.beginPath(); g.arc(a.sx(m.x), a.sy(m.y), r * a.z, 0, 7); g.stroke(); g.setLineDash([]); } for (const m of this.marks) { m.t += dt * 2; g.globalAlpha = Math.max(0, 1 - m.t); g.strokeStyle = m.c; g.lineWidth = 2.5; g.beginPath(); g.ellipse(a.sx(m.x), a.sy(m.y), (0.2 + m.t * 0.5) * a.z, (0.12 + m.t * 0.3) * a.z, 0, 0, 7); g.stroke(); } g.globalAlpha = 1; this.marks = this.marks.filter(m => m.t < 1); }
}

const api = { Combat, Commander };
root.COMBAT = api; if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
