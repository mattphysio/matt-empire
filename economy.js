/* =====================================================================
 * 《麥特帝國》 economy.js — 階段二：採集、交貨、田地地力、建造、人口
 * 依賴 config.js、world.js。所有數值都讀 CONFIG，民族加成一律經由
 * CONFIG.gatherRate / costOf / timeOf / unitStats 計算。
 * 用法：const eco = new ECONOMY.Economy(world); 每 1/20 秒呼叫 eco.tick()
 * ===================================================================== */
(function (root) {
'use strict';
const C = root.CONFIG || (typeof require !== 'undefined' ? require('./config.js') : null);
const W = root.WORLD || (typeof require !== 'undefined' ? require('./world.js') : null);
const E = C.RULES.economy, FAR = W.FAR, DT = 1 / C.RULES.tick;

class Economy {
  constructor(world, opt) {
    this.w = world; this.time = 0; this.ticks = 0; this.handlers = {};
    this.pace = C.RULES.pace[(opt && opt.pace) || 'standard'];
    const O = C.STAGE_ORDER, late = (opt && opt.stage) || 'hamlet', open = C.RULES.opening[late], fast = Object.assign({}, this.pace.start), top = opt && opt.cap ? O.indexOf(opt.cap) : O.length - 1; if (O.indexOf(late) > O.indexOf(fast.stage || 'hamlet')) { fast.stage = late; fast.units = Object.assign({}, open.units); fast.resources = open.mul; } this.cap = Math.max(top, O.indexOf(fast.stage || 'hamlet')); this.w.eraOf = o => O.indexOf(this.players[o].stage);
    const st = Object.assign({}, C.RULES.start, { stage: fast.stage || C.RULES.start.stage, units: Object.assign({}, C.RULES.start.units) }); for (const k in fast.units || {}) st.units[k] = (st.units[k] || 0) + fast.units[k]; st.resources = {}; for (const r in C.RULES.start.resources) st.resources[r] = Math.round(C.RULES.start.resources[r] * (fast.resources || 1));
    this.players = world.players.map((p, i) => ({ id: i, people: p.people, stage: st.stage, techs: [], allies: p.allies || [], res: Object.assign({}, st.resources), autoReseed: E.reseed.autoDefault, reserve: E.reseed.reserve, pop: 0, cap: 0, gathered: { grain: 0, timber: 0, iron: 0, silver: 0 } }));
    this.players.forEach((p, i) => {
      const s = world.starts[i], size = C.BUILDINGS.hall.size, hall = world.addBuilding('hall', i, s.x - size / 2, s.y - size / 2, true);
      this.setHp(hall); let k = 0;
      const own = C.PEOPLES[p.people].start || {}, crew = Object.assign({}, st.units); for (const type in own.units || {}) crew[type] = (crew[type] || 0) + own.units[type]; for (const r in own.resources || {}) this.players[i].res[r] = Math.max(0, this.players[i].res[r] + own.resources[r]);   // 民族開局調整
      for (const type in crew) for (let n = 0; n < crew[type]; n++, k++) { const q = world.freeNear(s.x - 2 + k % 5, s.y + size / 2 + 1 + Math.floor(k / 5)); this.spawn(type, i, q.x, q.y); }
    });
    /* 較晚開始：先前時期的科技都已完成 */
    const from = O.indexOf(st.stage); if (O.indexOf(late) === from && from > 0) this.players.forEach((p, i) => { const P = C.PEOPLES[p.people]; for (const id in C.TECHS) { const t = C.TECHS[id]; if (O.indexOf(t.stage) < from && (!t.people || t.people === p.people) && !P.disabledTechs.includes(id)) p.techs.push(id); } if (open.res) for (const r in p.res) p.res[r] = open.res; this.refresh(i); });
    /* 較晚開始人比較多，先附幾座民居 */
    if (O.indexOf(late) === from && open.houses) this.players.forEach((p, i) => { const s = world.starts[i]; let n = open.houses; for (let r = 5; r < 10 && n; r++) for (let j = -r; j <= r && n; j += 1) for (let k = -r; k <= r && n; k += 1) { if (Math.max(Math.abs(j), Math.abs(k)) !== r || j > 1) continue; const x = Math.floor(s.x) + k, y = Math.floor(s.y) + j; let free = true; for (let b = -1; b < 3 && free; b++) for (let a = -1; a < 3; a++) if (!world.inside(x + a, y + b) || world.solid[world.cell(x + a, y + b)]) { free = false; break; } if (free) { this.setHp(world.addBuilding('house', i, x, y, true)); n--; } } });
    if (opt && opt.treaty) world.raiseBarrier(); if (opt && opt.fort === 'stone') this.fortify();
    this.countPop(); world.fogs.forEach(f => f.update());
  }
  /* ----- 事件：built、deposit、idle、spent、reseed、trained、blocked ----- */
  on(name, fn) { (this.handlers[name] = this.handlers[name] || []).push(fn); }
  emit(name, data) { (this.handlers[name] || []).forEach(fn => fn(data)); }
  ctx(o) { const p = this.players[o]; return { people: p.people, stage: p.stage, techs: p.techs, allies: p.allies }; }
  /* 能力值快取：研究科技或升級階段後呼叫 refresh() */
  stats(o, type) { const p = this.players[o]; p.cache = p.cache || {}; return p.cache[type] || (p.cache[type] = C.unitStats(this.ctx(o), type)); }
  rate(o, kind) { const p = this.players[o]; p.rates = p.rates || {}; return p.rates[kind] || (p.rates[kind] = C.gatherRate(this.ctx(o), kind) * this.pace.gather); }
  spawn(type, o, x, y) { const u = this.w.addUnit(type, o, x, y); u.maxHp = u.hp = this.stats(o, type).hp; u.kills = 0; u.rank = 0; return u; }
  /* 能力改變時，現有單位與建築保持原本的血量比例 */
  refresh(o) {
    const p = this.players[o]; p.cache = p.rates = p.bcache = null;
    const fix = u => { const m = Math.round(this.stats(o, u.type).hp * C.VETERAN[u.rank || 0].hp); if (m !== u.maxHp) { u.hp = u.hp / u.maxHp * m; u.maxHp = m; } };
    for (const u of this.w.units.values()) if (u.owner === o) fix(u);
    for (const b of this.w.buildings.values()) if (b.owner === o) { (b.garrison || []).forEach(fix); const m = this.hpOf(b); if (m !== b.maxHp) { b.hp = b.hp / b.maxHp * m; b.maxHp = m; } }
    this.countPop();
  }
  setHp(b) { b.maxHp = this.hpOf(b); b.hp = b.progress === 1 ? b.maxHp : b.maxHp * 0.1; if (b.type === 'field') { const m = C.PEOPLES[this.players[b.owner].people].mechanic; b.maxFert = C.NODES.field.amount * (m.id === 'baray' ? m.fert : 1); b.fert = b.maxFert; b.sow = 0; b.auto = this.players[b.owner].autoReseed; } }
  afford(o, cost) { return Object.keys(cost).every(r => this.players[o].res[r] >= cost[r]); }
  pay(o, cost, sign) { for (const r in cost) this.players[o].res[r] -= cost[r] * (sign || 1); }

  /* ----- 人口：完工建築的 pop 加總，不超過 maxPop ----- */
  countPop() {
    for (const p of this.players) { p.pop = 0; p.cap = 0; }
    for (const u of this.w.units.values()) this.players[u.owner].pop += this.stats(u.owner, u.type).pop;
    for (const b of this.w.buildings.values()) for (const u of b.garrison || []) this.players[u.owner].pop += this.stats(u.owner, u.type).pop;
    for (const b of this.w.buildings.values()) if (b.progress === 1) this.players[b.owner].cap += C.BUILDINGS[b.type].pop || 0;
    for (const p of this.players) p.cap = Math.min(C.RULES.maxPop, p.cap);
  }

  /* ================= 指令 ================= */
  mine(o, list) { return list.map(i => this.w.units.get(i)).filter(u => u && u.owner === o); }
  move(o, list, x, y) { const used = new Set(); let lead; for (const u of this.mine(o, list)) { const q = this.w.freeNear(Math.max(0, Math.min(this.w.size - 1, x)), Math.max(0, Math.min(this.w.size - 1, y)), c => !used.has(c)); if (!q) continue; used.add(q.c); if (lead === undefined) lead = q.c; u.task = { k: 'move', x: q.x, y: q.y, c: q.c, lead }; u.stuck = 0; } }
  stop(o, list) { for (const u of this.mine(o, list)) u.task = null; }
  gather(o, list, nodeId) { const n = this.w.nodes.get(nodeId); if (!n) return; for (const u of this.mine(o, list)) if (u.type === 'peasant') this.startGather(u, n); }
  startGather(u, n) { if (u.carry.res !== C.NODES[n.kind].res && u.carry.amt > 0) { const b = this.nearestDrop(u, u.carry.res); if (b) { u.task = { k: 'drop', id: b.id, back: { k: 'gather', id: n.id, kind: n.kind, x: n.x, y: n.y } }; return; } } u.task = { k: 'gather', id: n.id, kind: n.kind, x: n.x, y: n.y }; u.stuck = 0; }
  /* 指派到建築：未完工→施工；受損→修理；田地→耕作；存放建築→先交貨 */
  assign(o, list, id) {
    const b = this.w.buildings.get(id); if (!b || b.owner !== o) return;
    for (const u of this.mine(o, list)) { if (u.type !== 'peasant') continue; u.stuck = 0; if (b.progress < 1 || (b.hp < b.maxHp && b.type !== 'field')) u.task = { k: 'build', id }; else if (b.type === 'field') this.startFarm(u, b); else if (u.carry.amt > 0 && (C.BUILDINGS[b.type].drop || []).includes(u.carry.res)) u.task = { k: 'drop', id, back: null }; }
  }
  farmers(b) { let n = 0; for (const u of this.w.units.values()) if (u.task && ((u.task.k === 'farm' && u.task.id === b.id) || (u.task.k === 'drop' && u.task.back && u.task.back.k === 'farm' && u.task.back.id === b.id))) n++; return n; }
  startFarm(u, b) {
    u.task = null; const max = C.BUILDINGS.field.workers;
    if (this.farmers(b) >= max) { let best = null, bd = 12; for (const f of this.w.buildings.values()) if (f.owner === u.owner && f.type === 'field' && f.progress === 1 && this.farmers(f) < max) { const d = this.w.gap(u, f); if (d < bd) { bd = d; best = f; } } if (!best) { this.emit('blocked', { owner: u.owner, reason: '這塊田已有 ' + max + ' 位農民' }); return; } b = best; }
    const used = [...this.w.units.values()].filter(v => v.task && v.task.k === 'farm' && v.task.id === b.id).map(v => v.task.slot); u.task = { k: 'farm', id: b.id, slot: used.includes(0) ? 1 : 0 };
  }

  /* ----- 建造 ----- */
  /* 能否建造：回傳 { ok, reason }；checkCost=false 時只檢查位置 */
  canBuild(o, type, x, y, checkCost) {
    const d = C.BUILDINGS[type], w = this.w, p = this.players[o], f = w.fogs[o], no = reason => ({ ok: false, reason });
    if (!d) return no('沒有這種建築');
    if (C.STAGE_ORDER.indexOf(p.stage) < C.STAGE_ORDER.indexOf(d.stage)) return no('需要「' + C.STAGES[d.stage].name + '」階段');
    for (const n of d.needs || []) if (![...w.buildings.values()].some(b => b.owner === o && b.type === n && b.progress === 1)) return no('需先蓋好' + C.BUILDINGS[n].name);
    if (checkCost !== false && !this.afford(o, C.costOf(this.ctx(o), 'building', type))) return no('資源不足');
    for (let j = 0; j < d.size; j++) for (let i = 0; i < d.size; i++) { if (!w.inside(x + i, y + j)) return no('超出地圖'); const c = w.cell(x + i, y + j); if (f.state[c] === W.FOG.UNSEEN) return no('還沒探索到這裡'); if (w.terrain[c] === 0) return no('不能蓋在水上'); if (w.nodeAt[c]) return no('被資源擋住'); if (w.barrier && w.barrier[c]) return no('和平條約期間不能蓋在國界上'); const old = w.buildAt[c] && w.buildings.get(w.buildAt[c]); if (old && !(type === 'gate' && old.type === 'wall' && old.owner === o)) return no('和其他建築重疊'); }
    if (!this.reachable(o, x, y, d.size)) return no('農民走不到這裡');
    return { ok: true, reason: '' };
  }
  hallFlow(o) { for (const b of this.w.buildings.values()) if (b.owner === o && b.type === 'hall') return this.w.flowBuilding(b, o); return null; }
  reachable(o, x, y, s) { const f = this.hallFlow(o); if (!f) return true; for (let j = -1; j <= s; j++) for (let i = -1; i <= s; i++) if ((i < 0 || j < 0 || i === s || j === s) && this.w.inside(x + i, y + j) && f[this.w.cell(x + i, y + j)] < FAR) return true; return false; }
  build(o, list, type, x, y) {
    const r = this.canBuild(o, type, x, y); if (!r.ok) { this.emit('blocked', { owner: o, reason: r.reason }); return null; }
    this.pay(o, C.costOf(this.ctx(o), 'building', type)); if (type === 'gate') for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) { const old = this.w.buildings.get(this.w.buildAt[this.w.cell(x + i, y + j)]); if (old) this.w.removeBuilding(old); } const b = this.w.addBuilding(type, o, x, y, false); this.setHp(b); b.paid = C.costOf(this.ctx(o), 'building', type);
    if (!C.BUILDINGS[type].walkable) this.evict(b);
    this.assign(o, list, b.id); return b;
  }
  /* 城牆：轉角一次，沿直線一格一格放；擋到的格子跳過 */
  wallCells(x0, y0, x1, y1) { const L = [], put = (x, y) => { if (!L.some(q => q[0] === x && q[1] === y)) L.push([x, y]); }, sx = Math.sign(x1 - x0), sy = Math.sign(y1 - y0); let x = x0, y = y0; put(x, y); if (Math.abs(x1 - x0) >= Math.abs(y1 - y0)) { while (x !== x1) put(x += sx, y); while (y !== y1) put(x, y += sy); } else { while (y !== y1) put(x, y += sy); while (x !== x1) put(x += sx, y); } return L.slice(0, 60); }
  buildWall(o, list, x0, y0, x1, y1) { let n = 0, why = ''; for (const [x, y] of this.wallCells(x0, y0, x1, y1)) { const r = this.canBuild(o, 'wall', x, y); if (!r.ok) { why = r.reason; if (why === '資源不足') break; continue; } const crew = n ? [] : list; if (this.build(o, crew, 'wall', x, y)) n++; } if (!n) this.emit('blocked', { owner: o, reason: why || '這裡不能蓋' }); else if (why === '資源不足') this.emit('blocked', { owner: o, reason: '木材只夠蓋 ' + n + ' 段' }); return n; }
  hpOf(b) { return Math.round(C.buildingStats(this.ctx(b.owner), b.type).hp * (b.strong ? Math.max(1, C.RULES.fort.strong / C.STAGES[this.players[b.owner].stage].wallHp) : 1)); }
  /* 開局圍牆：在每座議事堂外圍立一圈石牆，四面各開一座門 */
  fortify() {
    const w = this.w, F = C.RULES.fort, S = w.size;
    w.starts.forEach((s, o) => {
      let R = F.ring; const sx = Math.floor(s.x), sy = Math.floor(s.y); w.starts.forEach((t, i) => { if (i !== o) R = Math.min(R, Math.floor(Math.max(Math.abs(t.x - s.x), Math.abs(t.y - s.y)) / 2) - 2); }); R = Math.max(F.min, R);
      const base = w.flow('fort' + o, w.cellsOf([...w.buildings.values()].find(b => b.owner === o && b.type === 'hall'))), land = (x, y) => w.inside(x, y) && w.terrain[w.cell(x, y)] !== 0 && !w.buildAt[w.cell(x, y)] && !(w.barrier && w.barrier[w.cell(x, y)]), clear = (x, y) => { const c = w.cell(x, y), n = w.nodeAt[c] && w.nodes.get(w.nodeAt[c]); if (n) w.removeNode(n); }, ok = (x, y) => land(x, y) && base[w.cell(x, y)] < FAR, doors = [];
      for (const [ax, sg] of [[0, -1], [0, 1], [1, -1], [1, 1]]) for (const k of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6]) {   // 每面找一處裡外都走得通的地方
        const at = (u, v) => ax ? [sx + sg * v, sy + u] : [sx + u, sy + sg * v], P = [at(k, R), at(k + 1, R), at(k, R + 1), at(k + 1, R + 1)]; if (!P.every(p => land(...p)) || ![at(k, R - 1), at(k + 1, R - 1), at(k, R + 2), at(k + 1, R + 2)].every(p => ok(...p))) continue;
        P.forEach(p => clear(...p)); doors.push([Math.min(...P.map(p => p[0])), Math.min(...P.map(p => p[1]))]); break;
      }
      if (!doors.length) return; const add = (t, x, y) => { const b = w.addBuilding(t, o, x, y, true); b.strong = true; this.setHp(b); };
      doors.forEach(d => add('gate', ...d)); for (let k = -R; k <= R; k++) for (const [x, y] of [[sx + k, sy - R], [sx + k, sy + R], [sx - R, sy + k], [sx + R, sy + k]]) if (land(x, y)) { clear(x, y); add('wall', x, y); }
    });
    /* 圍牆可能剛好封住唯一的通道：砍掉路上的樹；還是不通就在自己的牆上開口 */
    const halls = w.starts.map((s, o) => [...w.buildings.values()].find(b => b.owner === o && b.type === 'hall')), doorOf = o => [...w.buildings.values()].filter(b => b.owner === o && b.type === 'gate');
    const outer = (o, f) => doorOf(o).some(g => { for (let j = -1; j <= 2; j++) for (let i = -1; i <= 2; i++) if (w.inside(g.x + i, g.y + j) && f[w.cell(g.x + i, g.y + j)] < FAR) return true; return false; });
    w.starts.forEach((s, o) => w.starts.forEach((t, z) => {
      if (z === o || w.teams[z] === w.teams[o] || !doorOf(o).length || !doorOf(z).length) return; for (const mode of [0, 1]) {
        if (outer(z, w.flowBuilding(halls[o], o))) return; const a = w.solidOf(o).slice(); w.nodeAt.forEach((n, c) => { if (n && w.terrain[c]) a[c] = 0; }); if (mode) for (const b of w.buildings.values()) if (b.type === 'wall' && b.owner === o) a[w.cell(b.x, b.y)] = 0;
        if (w.barrier) w.barrier.forEach((b, c) => { if (b && w.terrain[c] && !w.buildAt[c]) a[c] = 0; }); const f = w.flow('dig' + mode + o, w.cellsOf(halls[o]), 0, o, a); let c = -1; for (const g of doorOf(z)) for (let j = -1; j <= 2; j++) for (let i = -1; i <= 2; i++) if (w.inside(g.x + i, g.y + j)) { const q = w.cell(g.x + i, g.y + j); if (f[q] < FAR && !w.buildAt[q] && (c < 0 || f[q] < f[c])) c = q; } if (c < 0) continue;
        const open = q => { const n = w.nodeAt[q] && w.nodes.get(w.nodeAt[q]); if (n) w.removeNode(n); const b = w.buildAt[q] && w.buildings.get(w.buildAt[q]); if (b && b.type === 'wall' && b.owner === o) w.removeBuilding(b); };
        for (let g = 0; f[c] > 0 && g < 999; g++) { open(c); const x = c % S, y = c / S | 0; let best = -1; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (w.inside(x + i, y + j) && f[w.cell(x + i, y + j)] < (best < 0 ? f[c] : f[best]) && !(i && j && (a[y * S + x + i] || a[(y + j) * S + x]))) best = w.cell(x + i, y + j); if (best < 0) break; const bx = best % S, by = best / S | 0; if (bx !== x && by !== y) { open(y * S + bx); open(by * S + x); } c = best; }
      }
    }));
    w.units.forEach(u => { const c = w.cell(u.x, u.y); if (w.solidOf(u.owner)[c]) { const s = w.starts[u.owner], q = w.freeNear(s.x, s.y + 3); u.x = q.x; u.y = q.y; } }); w.animals.forEach(n => { if (w.solid[w.cell(n.x, n.y)]) { const h = n.home || [n.x, n.y], q = w.freeNear(h[0], h[1]); n.x = n.tx = q.x; n.y = n.ty = q.y; } });
  }
  /* 把工地裡的單位和動物請到走得出去的空格 */
  evict(b) { const f = this.hallFlow(b.owner), out = q => { if (!this.w.solidOf(q.owner)[this.w.cell(q.x, q.y)]) return; const s = this.w.freeNear(q.x, q.y, c => !f || f[c] < FAR); if (s) { q.x = s.x; q.y = s.y; if (q.tx !== undefined) { q.tx = q.x; q.ty = q.y; } } }; this.w.units.forEach(out); this.w.nodes.forEach(n => { if (C.NODES[n.kind].animal) out(n); }); }
  /* 取消未完工建築：退回未使用的比例 */
  cancelBuild(o, id) { const b = this.w.buildings.get(id); if (!b || b.owner !== o || b.progress === 1) return; for (const r in b.paid) this.players[o].res[r] += Math.round(b.paid[r] * (1 - b.progress) * C.RULES.refund); this.w.removeBuilding(b); }
  demolish(o, id) { const b = this.w.buildings.get(id); if (b && b.owner === o && b.progress === 1 && b.type !== 'hall') { this.w.removeBuilding(b); this.countPop(); } }

  /* ----- 田地：耗盡後重播或休耕 ----- */
  reseedCost(o) { const c = C.costOf(this.ctx(o), 'building', 'field'), out = {}; for (const r in c) out[r] = Math.max(1, Math.round(c[r] * E.reseed.costRate)); return out; }
  setAutoReseed(o, on, fieldId) { if (fieldId) { const b = this.w.buildings.get(fieldId); if (b && b.owner === o) b.auto = on; return; } this.players[o].autoReseed = on; for (const b of this.w.buildings.values()) if (b.owner === o && b.type === 'field') b.auto = on; }
  /* 付木材開始重播，之後由田裡的農民完成；auto＝自動排程呼叫，會保留 reserve */
  reseed(o, id, auto) {
    const b = this.w.buildings.get(id); if (!b || b.owner !== o || b.type !== 'field' || b.progress < 1 || b.sow > 0) return false; const cost = this.reseedCost(o), p = this.players[o];
    if (!this.afford(o, cost) || (auto && p.res.timber - (cost.timber || 0) < p.reserve)) { if (!auto) this.emit('blocked', { owner: o, reason: '木材不足，無法重播' }); return false; }
    this.pay(o, cost); b.sow = 0.001; this.emit('reseed', b); return true;
  }

  /* ----- 訓練 ----- */
  train(o, id, type) {
    const b = this.w.buildings.get(id), u = C.UNITS[type]; if (!b || b.owner !== o || b.progress < 1 || !u || u.at !== b.type || !C.canTrain(this.ctx(o), type)) return false;
    const cost = C.costOf(this.ctx(o), 'unit', type), why = b.queue.length >= C.RULES.queue ? '佇列已滿' : !this.afford(o, cost) ? '資源不足' : ''; if (why) { this.emit('blocked', { owner: o, reason: why }); return false; }
    this.pay(o, cost); b.queue.push({ type, p: 0, cost, time: C.timeOf(this.ctx(o), 'unit', type) * this.pace.time }); return true;
  }
  /* 取消一位並退款；指定 type 就取消該兵種最後排的那位 */
  cancelTrain(o, id, type) { const b = this.w.buildings.get(id); if (!b || b.owner !== o) return; for (let i = b.queue.length - 1; i >= 0; i--) if (!type || b.queue[i].type === type) { this.pay(o, b.queue.splice(i, 1)[0].cost, -1); return; } }
  /* 把某兵種排到最前面；已經訓練的進度會保留 */
  prioritize(o, id, type) { const b = this.w.buildings.get(id); if (!b || b.owner !== o) return; b.queue = b.queue.filter(q => q.type === type).concat(b.queue.filter(q => q.type !== type)); }
  setRally(o, id, x, y) { const b = this.w.buildings.get(id); if (b && b.owner === o) b.rally = { x, y }; }
  clearRally(o, id) { const b = this.w.buildings.get(id); if (b && b.owner === o) delete b.rally; }
  /* 會訓練士兵的建築（議事堂除外） */
  trainsArmy(type) { return type !== 'hall' && Object.values(C.UNITS).some(u => u.at === type); }
  /* 全軍集合點：現有與之後蓋的兵營都套用 */
  setMuster(o, x, y) { this.players[o].muster = { x, y }; let n = 0; for (const b of this.w.buildings.values()) if (b.owner === o && this.trainsArmy(b.type)) { b.rally = { x, y }; n++; } return n; }

  /* ================= 搜尋 ================= */
  /* 最近的可用存放建築，以實際步行距離比較 */
  nearestDrop(u, res) {
    const f = this.w.flowCell(this.w.cell(u.x, u.y), u.owner); let best = null, bd = FAR;
    for (const b of this.w.buildings.values()) if (b.owner === u.owner && b.progress === 1 && (C.BUILDINGS[b.type].drop || []).includes(res)) { const d = this.w.gap(u, b) < 0.95 ? 0 : this.edge(f, b.x, b.y, b.size); if (d < bd) { bd = d; best = b; } }
    return best;
  }
  edge(f, x, y, s) { let m = FAR; for (let j = -1; j <= s; j++) for (let i = -1; i <= s; i++) if ((i < 0 || j < 0 || i === s || j === s) && this.w.inside(x + i, y + j)) m = Math.min(m, f[this.w.cell(x + i, y + j)]); return m; }
  /* 找最近的同種資源；找不到再找能給同樣資源的其他種類。玩家只會去已探索的地方 */
  nextNode(u, kind, x, y) {
    const w = this.w, near = w.freeNear(x, y); if (!near) return null; const f = w.flowNear(near.c, E.nextRadius * 10 + 20, u.owner), fog = w.fogs[u.owner], res = C.NODES[kind].res; let best = null, bd = E.nextRadius * 10;
    for (const same of [true, false]) {
      for (const n of w.nodes.values()) { if (same ? n.kind !== kind : C.NODES[n.kind].res !== res) continue; const c = w.cell(n.x, n.y); if (fog.state[c] === W.FOG.UNSEEN) continue; const d = (C.NODES[n.kind].animal ? f[c] : this.edge(f, Math.floor(n.x), Math.floor(n.y), 1)) - (n.alive === false ? 40 : 0); if (d < bd) { bd = d; best = n; } }
      if (best) return best;
    }
    return null;
  }

  /* ================= 模擬 ================= */
  tick() {
    this.ticks++; this.time += DT; const w = this.w, crew = new Map();
    w.tickAnimals(DT);
    for (const u of w.units.values()) { if (u.moving > 0) u.moving--; if (u.working > 0) u.working--; if (u.task) this.act(u, crew); }
    for (const [id, n] of crew) this.construct(w.buildings.get(id), n);
    for (const b of w.buildings.values()) { if (b.queue.length) this.produce(b); if (b.type === 'field' && b.progress === 1) this.soil(b); }
    this.separate(); if (this.ticks % 10 === 0) { this.countPop(); this.helpSites(); } w.fogs.forEach((f, i) => { if ((this.ticks + i) % 4 === 0) f.update(); });
  }
  act(u, crew) {
    const w = this.w, t = u.task, s = this.stats(u.owner, u.type), step = s.speed * DT;
    if (t.k === 'move') { if ((w.solidOf(u.owner)[t.c] && Math.hypot(u.x - t.x, u.y - t.y) < 1.5) || !w.walk(u, w.route(u, t.c, t.lead), t.x, t.y, Math.min(step, (t.v || 99) * DT)) || Math.hypot(u.x - t.x, u.y - t.y) < 0.1) u.task = null; return; }
    if (t.k === 'gather') return this.actGather(u, t, s, step); if (t.k === 'trade') return this.actTrade(u, t, step);
    if (t.k === 'drop') return this.actDrop(u, t, step);
    if (t.k === 'farm') return this.actFarm(u, t, s, step);
    if (t.k === 'build') return this.actBuild(u, t, step, crew);
  }
  /* 貿易：在自己的市場和盟國的市場（沒有就用議事堂）之間往返 */
  tradePost(o) { const B = [...this.w.buildings.values()].filter(b => b.owner === o && b.progress === 1); return B.find(b => b.type === 'market') || B.find(b => b.type === 'hall') || null; }
  startTrade(o, list, id) {
    const w = this.w; let n = 0; for (const u of this.mine(o, list)) { if (u.type !== 'tradecart') continue; const home = this.tradePost(o); let to = id && w.buildings.get(id); if (to && (to.owner === o || !w.friend(o, to.owner))) to = null;
      if (!to) for (const p of this.players) { if (p.id === o || !w.friend(o, p.id)) continue; const b = this.tradePost(p.id); if (b && (!to || w.gap(w.center(home), b) > w.gap(w.center(home), to))) to = b; } if (!to || !home) { u.task = null; continue; } u.task = { k: 'trade', home: home.id, to: to.id, out: true, sum: 0 }; u.stuck = 0; n++; } return n;
  }
  actTrade(u, t, step) {
    const w = this.w, D = C.RULES.diplomacy, home = w.buildings.get(t.home), to = w.buildings.get(t.to); if (!home || !to || !w.friend(u.owner, to.owner)) { if (!this.startTrade(u.owner, [u.id])) this.idle(u, '沒有可以貿易的盟國'); return; }
    const b = t.out ? to : home; if (w.gap(u, b) > 0.95) { if (!w.walk(u, w.flowBuilding(b, u.owner), b.x, b.y, step)) this.idle(u, '貿易車走不到'); return; }
    const a = w.center(home), z = w.center(to), v = Math.max(5, Math.round(Math.hypot(a.x - z.x, a.y - z.y) * D.tradeRate * this.pace.gather)); this.players[u.owner].res.silver += v; this.players[to.owner].res.silver += Math.round(v * D.tradeShare); this.players[u.owner].gathered.silver += v; t.out = !t.out; u.stuck = 0; this.emit('traded', { unit: u, building: b, owner: u.owner, with: to.owner, silver: v });
  }
  lookAt(u, x) { if (Math.abs(x - u.x) > 0.05) u.face = x > u.x ? 1 : -1; u.working = 3; }
  idle(u, reason) { u.task = null; this.emit('idle', { unit: u, reason }); }
  actGather(u, t, s, step) {
    const w = this.w, n = w.nodes.get(t.id);
    if (!n) { const q = this.nextNode(u, t.kind, t.x, t.y); if (q) this.startGather(u, q); else if (u.carry.amt >= 1) this.goDrop(u, null); else this.idle(u, '附近沒有' + C.NODES[t.kind].name); return; }
    const d = C.NODES[n.kind]; t.x = n.x; t.y = n.y;
    if (d.animal) {
      const dist = Math.hypot(u.x - n.x, u.y - n.y);
      if (n.alive) { if (dist < E.throwRange) { this.lookAt(u, n.x); u.cool = (u.cool || 0) - DT; if (u.cool <= 0) { u.cool = E.throwReload; n.hp -= s.atk; if (n.hp <= 0) { n.alive = false; n.run = 0; } } return; } if (!w.walk(u, w.route(u, w.cell(n.x, n.y)), n.x, n.y, step)) this.idle(u, '走不到'); return; }
      if (dist > 0.75) { if (!w.walk(u, w.route(u, w.cell(n.x, n.y)), n.x, n.y, step)) this.idle(u, '走不到'); return; }
    } else if (Math.abs(u.x - n.x) > 1.25 || Math.abs(u.y - n.y) > 1.25) { if (!w.walk(u, w.route(u, w.cell(n.x, n.y)), n.x, n.y, step)) { const q = this.nextNode(u, n.kind, u.x, u.y); if (q && q.id !== n.id) this.startGather(u, q); else this.idle(u, '走不到'); } return; }
    this.lookAt(u, n.x); if (u.carry.res !== d.res) u.carry = { res: d.res, amt: 0 };
    const got = Math.min(this.rate(u.owner, n.kind) * DT, n.amount, s.carry - u.carry.amt); u.carry.amt += got; n.amount -= got;
    if (n.amount <= 1e-6) w.removeNode(n); if (u.carry.amt >= s.carry - 1e-6) this.goDrop(u, { k: 'gather', id: n.id, kind: n.kind, x: n.x, y: n.y });
  }
  goDrop(u, back) { const b = this.nearestDrop(u, u.carry.res); if (b) { u.task = { k: 'drop', id: b.id, back }; u.stuck = 0; } else this.idle(u, '沒有可交貨的建築'); }
  actDrop(u, t, step) {
    const w = this.w, b = w.buildings.get(t.id); if (!b) { this.goDrop(u, t.back); return; }
    if (w.gap(u, b) > 0.95) { if (!w.walk(u, w.flowBuilding(b, u.owner), b.x, b.y, step)) this.idle(u, '走不到'); return; }
    const p = this.players[u.owner]; p.res[u.carry.res] += u.carry.amt; p.gathered[u.carry.res] += u.carry.amt; this.emit('deposit', { unit: u, building: b, res: u.carry.res, amt: Math.round(u.carry.amt) }); u.carry = { res: u.carry.res, amt: 0 }; u.task = t.back; u.stuck = 0;
  }
  actFarm(u, t, s, step) {
    const w = this.w, b = w.buildings.get(t.id); if (!b) { this.idle(u, '田地不見了'); return; }
    const gx = b.x + 0.55 + t.slot * 0.9, gy = b.y + 0.7 + t.slot * 0.7;
    if (Math.hypot(u.x - gx, u.y - gy) > 0.15) { if (!w.walk(u, w.route(u, w.cell(gx, gy)), gx, gy, step)) this.idle(u, '走不到'); return; }
    if (b.sow > 0) { u.working = 3; b.sow += DT / (E.reseed.time * this.pace.time); if (b.sow >= 1) { b.sow = 0; b.fert = b.maxFert; } return; }
    if (b.fert <= 1e-6) {                              // 地力耗盡：自動排程會等到付得起木材
      if (b.auto && this.reseed(u.owner, b.id, true)) return; if (u.carry.amt >= 1) { this.goDrop(u, { k: 'farm', id: b.id, slot: t.slot }); return; }
      if (!b.auto) this.idle(u, '田地地力耗盡'); return;
    }
    u.working = 3; if (u.carry.res !== 'grain') u.carry = { res: 'grain', amt: 0 }; const got = Math.min(this.rate(u.owner, 'field') * DT, b.fert, s.carry - u.carry.amt); u.carry.amt += got; b.fert -= got; b.rest = 0;
    if (b.fert <= 1e-6) { b.fert = 0; this.emit('spent', b); } if (u.carry.amt >= s.carry - 1e-6) this.goDrop(u, { k: 'farm', id: b.id, slot: t.slot });
  }
  soil(b) { b.rest = (b.rest || 0) + DT; if (b.rest > 3 && b.sow <= 0 && b.fert < b.maxFert && !(b.auto && this.farmers(b))) b.fert = Math.min(b.maxFert, b.fert + E.fallow * DT); }
  actBuild(u, t, step, crew) {
    const w = this.w, b = w.buildings.get(t.id); if (!b) { this.idle(u, '工地已取消'); return; }
    if (b.progress === 1 && b.hp >= b.maxHp) { this.afterBuild(u, b); return; }
    const spot = t.spot && t.ver === w.version ? t.spot : null, arrived = w.gap(u, b) < 0.95 || (spot && Math.hypot(u.x - spot.x, u.y - spot.y) < 0.2);
    if (arrived) { const m = w.center(b); this.lookAt(u, m.x); crew.set(b.id, (crew.get(b.id) || 0) + 1); return; }
    if (spot) { w.walk(u, w.route(u, spot.c), spot.x, spot.y, step); return; }
    if (!w.walk(u, w.flowBuilding(b, u.owner), b.x, b.y, step)) { const q = this.nearestSpot(u, b); if (q) { t.spot = q; t.ver = w.version; } else this.idle(u, '走不到工地'); }
  }
  /* 工地被圍住時，找走得到而且最靠近的落腳點 */
  nearestSpot(u, b) { const w = this.w, f = w.flowCell(w.cell(u.x, u.y), u.owner), R = E.siteReach; let best = null, bd = R; for (let y = b.y - R; y < b.y + b.size + R; y++) for (let x = b.x - R; x < b.x + b.size + R; x++) { if (!w.inside(x, y)) continue; const c = w.cell(x, y); if (f[c] === FAR) continue; const d = w.gap({ x: x + 0.5, y: y + 0.5 }, b) + f[c] / 1e5; if (d < bd) { bd = d; best = { x: x + 0.5, y: y + 0.5, c }; } } return best; }
  construct(b, n) {
    if (!b) return; const time = C.timeOf(this.ctx(b.owner), 'building', b.type) * this.pace.time, k = Math.pow(n, E.builderPower) * DT / time;
    if (b.progress < 1) { b.progress += k; b.hp = Math.min(b.maxHp, b.hp + b.maxHp * 0.9 * k); if (b.progress >= 1) { b.progress = 1; b.hp = b.maxHp; this.countPop(); this.emit('built', b); } return; }
    const cost = C.costOf(this.ctx(b.owner), 'building', b.type), part = {}; for (const r in cost) part[r] = cost[r] * C.RULES.repairCost * k; if (this.afford(b.owner, part)) { this.pay(b.owner, part); b.hp = Math.min(b.maxHp, b.hp + b.maxHp * k); }
  }
  /* 完工後：先蓋附近下一個工地，再依建築種類接著採集或耕作 */
  afterBuild(u, b) {
    if (b.type === 'field' && this.farmers(b) < C.BUILDINGS.field.workers) { this.startFarm(u, b); return; }
    let site = null, sd = 12; for (const q of this.w.buildings.values()) if (q.owner === u.owner && q.progress < 1) { const d = this.w.gap(u, q); if (d < sd) { sd = d; site = q; } } if (site) { u.task = { k: 'build', id: site.id }; return; }
    if (b.type === 'field') { this.startFarm(u, b); return; }
    const drop = b.type === 'hall' ? null : C.BUILDINGS[b.type].drop; if (drop) { let best = null, bd = 10; for (const kind in C.NODES) if (kind !== 'field' && drop.includes(C.NODES[kind].res)) { const n = this.nextNode(u, kind, u.x, u.y); if (n) { const d = Math.hypot(n.x - u.x, n.y - u.y); if (d < bd) { bd = d; best = n; } } } if (best) { this.startGather(u, best); return; } }
    this.idle(u, '完工');
  }
  /* 沒人施工的工地，由附近閒置農民接手 */
  helpSites() { const busy = new Set(); for (const u of this.w.units.values()) if (u.task && u.task.k === 'build') busy.add(u.task.id); for (const b of this.w.buildings.values()) { if (b.progress === 1 || busy.has(b.id)) continue; let best = null, bd = 12; for (const u of this.w.units.values()) if (u.owner === b.owner && u.type === 'peasant' && !u.task) { const d = this.w.gap(u, b); if (d < bd) { bd = d; best = u; } } if (best) best.task = { k: 'build', id: b.id }; } }
  produce(b) {
    const q = b.queue[0], p = this.players[b.owner], need = this.stats(b.owner, q.type).pop; q.p = Math.min(1, q.p + DT / q.time); if (q.p < 1) return;
    if (p.pop + need > p.cap) { if (!b.full) { b.full = true; this.emit('blocked', { owner: b.owner, reason: '人口已滿，先蓋民居' }); } return; }
    b.full = false; b.queue.shift(); const f = this.hallFlow(b.owner), s = this.w.freeNear(b.x + b.size / 2, b.y + b.size, c => !f || f[c] < FAR), u = this.spawn(q.type, b.owner, s.x, s.y); u.rank = Math.max(q.rank || 0, C.UNITS[q.type].veteranStart || 0); u.kills = C.VETERAN[u.rank].kills; u.maxHp = u.hp = Math.round(u.maxHp * C.VETERAN[u.rank].hp); p.pop += need; this.emit('trained', u); if (u.type === 'tradecart') { this.startTrade(b.owner, [u.id]); return; }
    if (b.rally) { const c = this.w.cell(b.rally.x, b.rally.y), n = this.w.nodeAt[c] || ([...this.w.animals.values()].find(a => Math.hypot(a.x - b.rally.x, a.y - b.rally.y) < 1) || {}).id, h = this.w.buildAt[c]; if (n && q.type === 'peasant') this.gather(b.owner, [u.id], n); else if (h && h !== b.id && q.type === 'peasant') this.assign(b.owner, [u.id], h); else this.move(b.owner, [u.id], b.rally.x, b.rally.y); }
  }
  /* 輕微推開重疊的單位 */
  separate() { const L = [...this.w.units.values()].sort((a, b) => a.x - b.x || a.id - b.id), w = this.w, push = (u, x, y) => { const solid = w.solidOf(u.owner); if (!solid[w.cell(u.x + x, u.y)] && w.inside(u.x + x, u.y)) u.x += x; if (!solid[w.cell(u.x, u.y + y)] && w.inside(u.x, u.y + y)) u.y += y; }; for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length && L[j].x - L[i].x < 0.36; j++) { const a = L[i], b = L[j]; if ((a.task && a.task.k === 'farm') || (b.task && b.task.k === 'farm')) continue; let dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy); if (d > 0.36) continue; if (d < 0.01) { dx = 0.1; dy = (a.id % 3 - 1) * 0.1; d = 0.14; } const k = (0.36 - d) * 0.12 / d; push(a, -dx * k, -dy * k); push(b, dx * k, dy * k); } }
}

const api = { Economy };
root.ECONOMY = api; if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
