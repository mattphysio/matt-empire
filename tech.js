/* =====================================================================
 * 《麥特帝國》 tech.js — 階段三：階段演進、科技研究、可用清單與民族制度
 * 依賴 config.js、world.js、economy.js。
 * 用法：const tech = new TECH.TechTree(world, eco); 每次 eco.tick() 後呼叫 tech.tick()
 * ===================================================================== */
(function (root) {
'use strict';
const C = root.CONFIG || (typeof require !== 'undefined' ? require('./config.js') : null);
const DT = 1 / C.RULES.tick, ORDER = C.STAGE_ORDER;

class TechTree {
  constructor(world, eco) {
    this.w = world; this.eco = eco; this.handlers = {};
    eco.players.forEach(p => { p.trade = 0; p.interest = 0; p.caravan = 0; p.fur = 0; });
    eco.players.forEach((p, o) => { if (this.grantFree(o, true)) eco.refresh(o); });
  }
  /* 事件：advanced{owner,stage}、researched{owner,id}、blocked{owner,reason}、income{owner,amount} */
  on(name, fn) { (this.handlers[name] = this.handlers[name] || []).push(fn); }
  emit(name, data) { (this.handlers[name] || []).forEach(fn => fn(data)); }
  fail(o, reason) { this.emit('blocked', { owner: o, reason }); return false; }
  owned(o, type) { return [...this.w.buildings.values()].filter(b => b.owner === o && b.progress === 1 && (!type || b.type === type)); }
  atLeast(o, stage) { return ORDER.indexOf(this.eco.players[o].stage) >= ORDER.indexOf(stage); }

  /* ================= 民族過濾 ================= */
  /* 此民族永遠用不到的項目（禁用、或屬於別的民族）直接不列出 */
  allowsTech(o, id) { const P = this.eco.players[o].people, t = C.TECHS[id]; return !!t && (!t.people || t.people === P) && !C.PEOPLES[P].disabledTechs.includes(id); }
  allowsUnit(o, id) { const P = this.eco.players[o].people, u = C.UNITS[id]; return !!u && !u.spawnOnly && (!u.people || u.people === P) && !C.PEOPLES[P].disabledUnits.includes(id); }

  /* ================= 階段演進 ================= */
  /* 到達時期就自動完成的科技 */
  grantFree(o, quiet) { const p = this.eco.players[o]; let n = 0; for (const t of C.PEOPLES[p.people].freeTechs || []) if (this.atLeast(o, C.TECHS[t].stage) && !p.techs.includes(t)) { p.techs.push(t); n++; if (!quiet) this.emit('researched', { owner: o, id: t }); } return n; }
  nextStage(o) { const i = ORDER.indexOf(this.eco.players[o].stage) + 1; return i > this.eco.cap ? null : ORDER[i] || null; }
  /* 目前階段開放、且算入條件的完工建築數 */
  stageProgress(o) { const s = this.eco.players[o].stage; return this.owned(o).filter(b => C.BUILDINGS[b.type].stage === s && !C.RULES.stageIgnore.includes(b.type)).length; }
  stageInfo(o) {
    const id = this.nextStage(o); if (!id) return null; const ctx = this.eco.ctx(o), need = C.STAGES[id].needs, have = this.stageProgress(o), cost = C.costOf(ctx, 'stage', id);
    const list = Object.keys(C.BUILDINGS).filter(k => C.BUILDINGS[k].stage === ctx.stage && !C.RULES.stageIgnore.includes(k)).map(k => C.BUILDINGS[k].name);
    const why = this.busy(o, id) ? '演進中' : have < need ? '需要 ' + need + ' 座「' + C.STAGES[ctx.stage].name + '」建築（' + list.join('、') + '），目前 ' + have : !this.eco.afford(o, cost) ? '資源不足' : '';
    return { kind: 'stage', id, name: '演進到「' + C.STAGES[id].name + '」', desc: this.unlocks(o, id), cost, time: C.timeOf(ctx, 'stage', id) * this.eco.pace.time, ok: !why, why };
  }
  /* 該階段新開放的內容，給介面說明用 */
  unlocks(o, stage) {
    const b = Object.keys(C.BUILDINGS).filter(k => C.BUILDINGS[k].stage === stage).map(k => C.BUILDINGS[k].name), u = Object.keys(C.UNITS).filter(k => C.UNITS[k].stage === stage && this.allowsUnit(o, k)).map(k => C.UNITS[k].name), t = Object.keys(C.TECHS).filter(k => C.TECHS[k].stage === stage && this.allowsTech(o, k)).length;
    return [b.length ? '建築：' + b.join('、') : '', u.length ? '兵種：' + u.join('、') : '', t ? '科技 ' + t + ' 項' : ''].filter(Boolean).join('；');
  }
  advance(o, hallId) {
    const b = this.w.buildings.get(hallId), i = this.stageInfo(o); if (!b || b.owner !== o || b.type !== 'hall' || b.progress < 1) return false; if (!i) return this.fail(o, '已是最高階段'); if (!i.ok) return this.fail(o, i.why);
    return this.start(o, b, i);
  }

  /* ================= 研究 ================= */
  busy(o, id) { for (const b of this.w.buildings.values()) if (b.owner === o && (b.research || []).some(r => r.id === id)) return true; return false; }
  techInfo(o, id) {
    const t = C.TECHS[id], ctx = this.eco.ctx(o), cost = C.costOf(ctx, 'tech', id), miss = (t.requires || []).find(r => !ctx.techs.includes(r));
    const why = this.busy(o, id) ? '研究中' : !this.atLeast(o, t.stage) ? '需要「' + C.STAGES[t.stage].name + '」階段' : miss ? '需先研究「' + C.TECHS[miss].name + '」' : !this.eco.afford(o, cost) ? '資源不足' : '';
    return { kind: 'tech', id, name: t.name, desc: t.desc, cost, time: C.timeOf(ctx, 'tech', id) * this.eco.pace.time, unique: !!t.people, ok: !why, why };
  }
  research(o, buildingId, id) {
    const b = this.w.buildings.get(buildingId), t = C.TECHS[id]; if (!b || !t || b.owner !== o || b.progress < 1 || b.type !== t.at) return false;
    if (!this.allowsTech(o, id)) return this.fail(o, '此民族無法研究「' + t.name + '」'); if (this.eco.players[o].techs.includes(id)) return this.fail(o, '已經研究過了');
    const i = this.techInfo(o, id); if (!i.ok) return this.fail(o, i.why); return this.start(o, b, i);
  }
  start(o, b, i) { b.research = b.research || []; if (b.research.length >= C.RULES.queue) return this.fail(o, '佇列已滿'); this.eco.pay(o, i.cost); b.research.push({ kind: i.kind, id: i.id, name: i.name, p: 0, time: Math.max(DT, i.time), cost: i.cost }); return true; }
  cancel(o, buildingId) { const b = this.w.buildings.get(buildingId); if (b && b.owner === o && b.research && b.research.length) this.eco.pay(o, b.research.pop().cost, -1); }
  finish(o, r) {
    const p = this.eco.players[o]; if (r.kind === 'stage') { p.stage = r.id; this.grantFree(o); this.eco.refresh(o); this.emit('advanced', { owner: o, stage: r.id }); }
    else if (!p.techs.includes(r.id)) { p.techs.push(r.id); this.eco.refresh(o); this.emit('researched', { owner: o, id: r.id }); }
  }

  /* ================= 可用清單：介面與 AI 共用 ================= */
  unitInfo(o, id) {
    const u = C.UNITS[id], cost = C.costOf(this.eco.ctx(o), 'unit', id), p = this.eco.players[o], why = !this.atLeast(o, u.stage) ? '需要「' + C.STAGES[u.stage].name + '」階段' : !this.eco.afford(o, cost) ? '資源不足' : '';
    return { kind: 'unit', id, name: u.name, desc: u.desc, cost, time: C.timeOf(this.eco.ctx(o), 'unit', id) * this.eco.pace.time, unique: !!u.people, full: p.pop + this.eco.stats(o, id).pop > p.cap, ok: !why, why };
  }
  /* 某座建築目前能做的事；已完成的科技不再列出 */
  options(o, buildingId) {
    const b = this.w.buildings.get(buildingId), out = []; if (!b || b.owner !== o || b.progress < 1) return out;
    for (const id in C.UNITS) if (C.UNITS[id].at === b.type && this.allowsUnit(o, id) && ORDER.indexOf(C.UNITS[id].stage) <= this.eco.cap) out.push(this.unitInfo(o, id));
    if (b.type === 'hall') { const s = this.stageInfo(o); if (s) out.push(s); }
    for (const id in C.TECHS) if (C.TECHS[id].at === b.type && this.allowsTech(o, id) && !this.eco.players[o].techs.includes(id) && ORDER.indexOf(C.TECHS[id].stage) <= this.eco.cap) out.push(this.techInfo(o, id));
    return out;
  }
  buildList(o) {
    return Object.keys(C.BUILDINGS).filter(k => (k !== 'hall' || this.atLeast(o, 'city')) && ORDER.indexOf(C.BUILDINGS[k].stage) <= this.eco.cap).map(id => { const d = C.BUILDINGS[id], cost = C.costOf(this.eco.ctx(o), 'building', id), miss = (d.needs || []).find(n => !this.owned(o, n).length), why = !this.atLeast(o, d.stage) ? '需要「' + C.STAGES[d.stage].name + '」階段' : miss ? '需先蓋好' + C.BUILDINGS[miss].name : !this.eco.afford(o, cost) ? '資源不足' : ''; return { kind: 'building', id, name: d.name, desc: d.desc, cost, ok: !why, why }; });
  }
  /* 依選項類型執行 */
  run(o, buildingId, item) { return item.kind === 'unit' ? (item.ok ? this.eco.train(o, buildingId, item.id) : this.fail(o, item.why)) : item.kind === 'stage' ? this.advance(o, buildingId) : this.research(o, buildingId, item.id); }

  /* ================= 民族制度 ================= */
  mechanic(o) { return C.PEOPLES[this.eco.players[o].people].mechanic; }
  /* 馬穆魯克「軍市」：多付銀，新兵以老兵身分出場 */
  trainVeteran(o, buildingId, type) {
    const m = this.mechanic(o), b = this.w.buildings.get(buildingId), p = this.eco.players[o]; if (m.id !== 'purchase' || !b || !m.at.includes(b.type)) return false; const cost = C.costOf(this.eco.ctx(o), 'unit', type);
    if (p.res.silver < (cost.silver || 0) + m.silver) return this.fail(o, '銀不足'); if (!this.eco.train(o, buildingId, type)) return false;
    const q = b.queue[b.queue.length - 1]; p.res.silver -= m.silver; q.rank = m.rank; q.cost = Object.assign({}, q.cost, { silver: (q.cost.silver || 0) + m.silver }); return true;
  }
  /* 市集：在議事堂交換資源；威尼斯的「商約」條件較好 */
  marketRule(o) { const m = this.mechanic(o); return m.id === 'contracts' ? m : this.atLeast(o, C.RULES.market.stage) ? C.RULES.market : null; }
  exchange(o, from, to) {
    const m = this.marketRule(o), p = this.eco.players[o]; if (!m || from === to || !C.RESOURCES[from] || !C.RESOURCES[to]) return false; if (!this.owned(o, 'hall').length) return this.fail(o, '需要議事堂');
    if (p.trade > 0) return this.fail(o, '市集冷卻中，還要 ' + Math.ceil(p.trade) + ' 秒'); if (p.res[from] < m.lot) return this.fail(o, C.RESOURCES[from].name + '不足 ' + m.lot);
    p.res[from] -= m.lot; p.res[to] += Math.round(m.lot * (1 - m.loss)); p.trade = m.cooldown; const g = this.mechanic(o); if (g.id === 'guild') p.res.silver += g.silver; return true;
  }

  /* 蒙古「拔營」：建築打包成營帳車，換個地方再紮營 */
  canPack(o, buildingId) { const m = this.mechanic(o), b = this.w.buildings.get(buildingId); return m.id === 'nomad' && !!b && b.owner === o && b.progress === 1 && m.buildings.includes(b.type); }
  pack(o, buildingId) { const b = this.w.buildings.get(buildingId); if (!this.canPack(o, buildingId)) return false; if (b.queue.length || (b.research || []).length) return this.fail(o, '先取消佇列再拔營'); b.packing = b.packing ? 0 : DT; return true; }
  deploy(o, unitId, x, y) {
    const u = this.w.units.get(unitId); if (!u || u.owner !== o || !u.cargo) return false; const r = this.eco.canBuild(o, u.cargo.type, x, y, false); if (!r.ok) return this.fail(o, r.reason); const s = C.BUILDINGS[u.cargo.type].size, q = this.w.freeNear(x + s / 2, y + s / 2); u.site = { x, y, t: 0 }; this.eco.move(o, [unitId], q.x, q.y); return true;
  }
  tickNomad(o, m) {
    const pace = this.eco.pace.time;
    for (const b of [...this.w.buildings.values()]) if (b.owner === o && b.packing) { b.packing += DT; if (b.packing >= m.pack * pace) { const c = this.w.center(b), keep = b.hp / b.maxHp; this.w.removeBuilding(b); const q = this.w.freeNear(c.x, c.y), u = this.eco.spawn('campwagon', o, q.x, q.y); u.cargo = { type: b.type, hp: keep }; this.eco.countPop(); } }
    for (const u of [...this.w.units.values()]) if (u.owner === o && u.site && !u.task) {
      const s = u.site, d = C.BUILDINGS[u.cargo.type].size; if (Math.hypot(u.x - s.x - d / 2, u.y - s.y - d / 2) > d + 1.5) { u.site = null; continue; } s.t += DT; u.working = 3; if (s.t < m.unpack * pace) continue; const r = this.eco.canBuild(o, u.cargo.type, s.x, s.y, false); if (!r.ok) { u.site = null; this.fail(o, r.reason); continue; }
      this.w.units.delete(u.id); const b = this.w.addBuilding(u.cargo.type, o, s.x, s.y, true); this.eco.setHp(b); b.hp = b.maxHp * u.cargo.hp; this.eco.evict(b); this.eco.countPop();
    }
  }
  /* 馬利「鹽道」：商隊從地圖邊緣走到議事堂 */
  tickCaravan(o, m, p) {
    const hall = this.owned(o, 'hall')[0]; for (const u of [...this.w.units.values()]) if (u.owner === o && u.type === 'caravan') { if (!hall) { this.w.units.delete(u.id); continue; } if (this.w.gap(u, hall) < 1.6) { p.res.silver += m.silver; this.w.units.delete(u.id); this.emit('income', { owner: o, amount: m.silver }); continue; } if (!u.task || u.task.k !== 'move' || !u.route) { const c = this.w.center(hall); this.eco.move(o, [u.id], c.x, c.y); u.route = true; } }
    p.caravan += DT; if (!hall || p.caravan < m.every * this.eco.pace.time) return; p.caravan = 0; const f = this.w.flowBuilding(hall), S = this.w.size; let best = -1, bd = -1;
    for (let i = 0; i < 40; i++) { const e = Math.floor(this.w.random() * S), k = i % 4, x = k === 0 ? e : k === 1 ? S - 1 : k === 2 ? e : 0, y = k === 0 ? 0 : k === 1 ? e : k === 2 ? S - 1 : e, q = this.w.freeNear(x, y), v = f[q.c]; if (v < 65535 && v > 150 && v < 420 && v > bd) { bd = v; best = q.c; } } if (best >= 0) this.eco.spawn('caravan', o, best % S + 0.5, Math.floor(best / S) + 0.5);
  }

  tick() {
    for (const b of this.w.buildings.values()) { const r = b.research && b.research[0]; if (!r || b.progress < 1) continue; r.p += DT / r.time; if (r.p >= 1) { b.research.shift(); this.finish(b.owner, r); } }
    this.eco.players.forEach((p, o) => {
      if (p.trade > 0) p.trade -= DT; const m = this.mechanic(o);
      if (m.id === 'nomad') this.tickNomad(o, m); if (m.id === 'caravan') this.tickCaravan(o, m, p);
      if (m.id === 'fur') { p.fur = (p.fur || 0) + DT; if (p.fur >= m.every * this.eco.pace.time) { p.fur = 0; const v = Math.min(m.max, this.owned(o, 'lumberyard').length) * m.silver; if (v) { p.res.silver += v; this.emit('income', { owner: o, amount: v }); } } }
      if (m.id === 'treasury') { p.interest += DT; if (p.interest >= m.every) { p.interest = 0; const v = Math.min(m.max, Math.floor(p.res.silver / m.per) * m.gain); if (v > 0) { p.res.silver += v; this.emit('income', { owner: o, amount: v }); } } }
    });
  }
}

const api = { TechTree };
root.TECH = api; if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
