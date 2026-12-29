/* =====================================================================
 * 《麥特帝國》 ai.js — 階段四：電腦對手（行為樹＋經濟與軍事調度）
 * 依賴 config.js、world.js、economy.js、tech.js、combat.js。
 * 公平原則：只用 eco／war／tech 的公開指令，只看自己迷霧裡看得到的東西，
 *           不額外獲得資源或視野。所有參數在 CONFIG.RULES.ai。
 * 用法：const ai = new AI.Opponent(world, eco, war, tech, 1, 'normal');
 *       每次模擬 tick 後呼叫 ai.tick()
 * ===================================================================== */
(function (root) {
'use strict';
const C = root.CONFIG || (typeof require !== 'undefined' ? require('./config.js') : null);
const W = root.WORLD || (typeof require !== 'undefined' ? require('./world.js') : null);
const A = C.RULES.ai, RES = Object.keys(C.RESOURCES), ORDER = C.STAGE_ORDER, FAR = W.FAR;
const WORTH = { grain: 1, timber: 1, iron: 1.25, silver: 1.45 };            // 估算兵力用的資源價值
const worth = type => Object.entries(C.UNITS[type].cost).reduce((s, [r, v]) => s + v * WORTH[r], 0);
const hyp = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/* ---------- 行為樹節點：函式回傳 true＝已處理、false＝不適用 ---------- */
const Selector = (...kids) => ai => kids.some(k => k(ai));                  // 依序嘗試，第一個成功就停
const Sequence = (...kids) => ai => kids.every(k => k(ai));                 // 全部成立才算成功
const Parallel = (...kids) => ai => { kids.forEach(k => k(ai)); return true; }; // 每個都執行

const TREE = Parallel(
  ai => ai.sense(),
  Selector(
    Sequence(ai => ai.threats.length > 0, Parallel(ai => ai.ringBell(), ai => ai.defend())),
    ai => ai.standDown()
  ),
  Parallel(ai => ai.chooseGoal(), ai => ai.trainPeasants(), ai => ai.buildHouses()),
  Selector(ai => ai.advanceStage(), ai => ai.buildNext()),
  Parallel(ai => ai.buildFields(), ai => ai.research(), ai => ai.trainArmy(), ai => ai.useMechanic(), ai => ai.repair()),
  Parallel(ai => ai.balance(), ai => ai.scout(), ai => ai.helpAlly()),
  Selector(
    Sequence(ai => ai.push !== null, ai => ai.runPush()),
    Sequence(ai => ai.threats.length === 0, ai => ai.readyToPush(), ai => ai.startPush()),
    ai => ai.gatherAtRally()
  )
);

class Opponent {
  constructor(world, eco, war, tech, owner, level) {
    Object.assign(this, { w: world, eco, war, tech, o: owner }); this.levelId = A.levels[level] ? level : 'normal'; this.L = A.levels[this.levelId]; this.pace = eco.pace.time;
    this.rng = world.seed * 31 + owner * 977; this.next = owner * 0.13; this.plan = A.plans[A.prefer[this.me.people]]; this.seen = new Map(); this.threats = []; this.push = null; this.wave = 0; this.restUntil = 0; this.bell = false; this.lastThreat = -99;
    this.goal = { name: '開局', reserve: {} }; this.scoutId = null; this.visited = []; this.want = {}; this.lastMove = -99; this.lastField = -99; this.home = { x: world.starts[owner].x, y: world.starts[owner].y }; this.badSpots = new Map();
  }
  get me() { return this.eco.players[this.o]; }
  get time() { return this.eco.time; }
  get late() { return this.levelId !== 'easy' && this.time - this.war.treaty > A.late.time * this.pace; }
  get stage() { return ORDER.indexOf(this.me.stage); }
  random() { let t = this.rng = (this.rng + 0x6D2B79F5) | 0; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; }
  tick() { if (this.war.dead[this.o] || this.time < this.next) return; this.next = this.time + this.L.think * Math.max(0.5, this.pace); TREE(this); }
  /* 給介面顯示用 */
  status() { const n = this.count; return { level: this.L.name, plan: this.plan.name, goal: this.goal.name, stage: C.STAGES[this.me.stage].name, peasants: n ? n.peasants : 0, army: this.army ? this.army.length : 0, workers: Object.assign({}, this.want), state: this.threats.length ? (this.bell ? '警鐘避難、迎戰' : '迎戰') : this.push ? { stage: '集結進軍', assault: '總攻', retreat: '撤退' }[this.push.phase] : '發展', enemy: this.enemyMix ? Object.keys(this.enemyMix).filter(k => this.enemyMix[k] > 0.15).map(k => C.CLASSES[k]) : [] }; }

  /* ================= 感知 ================= */
  sense() {
    const w = this.w, o = this.o, fog = w.fogs[o];
    this.peasants = []; this.army = []; this.mine = []; this.sites = [];
    for (const u of w.units.values()) if (u.owner === o && !C.UNITS[u.type].spawnOnly && u.type !== 'tradecart') (u.type === 'peasant' ? this.peasants : this.army).push(u);
    for (const b of w.buildings.values()) if (b.owner === o && C.BUILDINGS[b.type].cls !== 'wall') (b.progress === 1 ? this.mine : this.sites).push(b);
    this.hall = this.mine.find(b => b.type === 'hall') || null; if (this.hall) this.home = w.center(this.hall);
    const inside = this.mine.reduce((s, b) => s + (b.garrison || []).filter(u => u.type === 'peasant').length, 0);
    this.count = { peasants: this.peasants.length + inside + this.mine.reduce((s, b) => s + b.queue.filter(q => q.type === 'peasant').length, 0) };
    this.scoutUnit = this.scoutId && w.units.get(this.scoutId) || null; if (!this.scoutUnit) { const q = this.army.find(u => u.type === 'outrider'); if (q && (!this.lostScout || this.time > this.lostScout + 90 * this.pace)) { this.scoutId = q.id; this.scoutUnit = q; } else if (this.scoutId) { this.lostScout = this.time; this.scoutId = null; } }
    this.army = this.army.filter(u => u !== this.scoutUnit);
    /* 記住看過的敵軍，過一段時間就淡忘 */
    this.visible = []; for (const u of w.units.values()) if (this.war.foe(o, u.owner) && fog.at(u.x, u.y) === W.FOG.VISIBLE) { this.visible.push(u); if (C.UNITS[u.type].cls !== 'worker') this.seen.set(u.id, { type: u.type, x: u.x, y: u.y, t: this.time }); }
    for (const [id, s] of this.seen) if (this.time - s.t > A.memory || (fog.at(s.x, s.y) === W.FOG.VISIBLE && !w.units.has(id))) this.seen.delete(id);
    const mix = {}; let sum = 0; for (const s of this.seen.values()) { const v = worth(s.type), c = C.UNITS[s.type].cls; mix[c] = (mix[c] || 0) + v; sum += v; } for (const c in mix) mix[c] /= sum; this.enemyMix = mix; this.enemyWorth = sum;
    this.foes = []; this.ramparts = []; for (const b of fog.ghosts.values()) if (this.war.foe(o, b.owner)) (C.BUILDINGS[b.type].cls === 'wall' ? this.ramparts : this.foes).push(b);
    /* 靠近我方建築的敵軍算威脅；落單的哨騎不必大驚小怪 */
    this.threats = this.visible.filter(u => C.UNITS[u.type].cls !== 'worker' && this.mine.concat(this.sites).some(b => w.gap(u, b) < A.threatRadius)); if (this.threats.length === 1 && this.threats[0].type === 'outrider' && !this.peasants.some(p => hyp(p, this.threats[0]) < 3)) this.threats = []; if (this.war.peace) this.threats = []; if (this.threats.length) this.lastThreat = this.time;
    return true;
  }
  has(type) { return this.mine.filter(b => b.type === type).length; }
  planned(type) { return this.has(type) + this.sites.filter(b => b.type === type).length; }
  strength(list) { return list.reduce((s, u) => s + worth(u.type) * Math.max(0.2, u.hp / (u.maxHp || C.UNITS[u.type].hp)), 0); }
  /* 扣掉目標預留的資源後，還付得起嗎 */
  can(cost, urgent) { const r = this.goal.reserve; return RES.every(k => this.me.res[k] - (urgent ? 0 : r[k] || 0) >= (cost[k] || 0)); }

  /* ================= 防禦：警鐘與迎戰 ================= */
  ringBell() {
    const near = this.peasants.filter(p => (!p.task || p.task.k !== 'garrison') && this.threats.some(t => hyp(p, t) < A.bellRadius)); if (!near.length) return false;
    const guard = this.army.filter(u => this.threats.some(t => hyp(u, t) < 12)); if (this.strength(guard) > this.strength(this.threats) * 1.1) return false;
    const B = this.mine.filter(b => C.BUILDINGS[b.type].garrison), room = new Map(B.map(b => [b.id, this.war.room(b)])), go = new Map(); let n = 0;
    for (const p of near) { const b = B.filter(b => room.get(b.id) > 0).sort((a, c) => this.w.gap(p, a) - this.w.gap(p, c))[0]; if (!b) break; room.set(b.id, room.get(b.id) - 1); if (!go.has(b.id)) go.set(b.id, []); go.get(b.id).push(p.id); n++; }
    for (const [id, list] of go) this.war.garrison(this.o, list, id); if (n) this.bell = true; return n > 0;
  }
  defend() {
    const t = this.threats.slice().sort((a, b) => hyp(a, this.home) - hyp(b, this.home))[0], danger = this.strength(this.threats); let guard = this.army.filter(u => !this.push || !this.push.ids.has(u.id));
    if (this.push && this.push.phase !== 'retreat' && this.strength(guard) < danger * 0.8 && danger > 300) { this.endPush(); guard = this.army; }   // 老家危急，全軍回防
    if (!guard.length) return false; if (this.levelId !== 'easy' && this.strength(guard) < danger * 0.45 && this.hall) { const far = guard.filter(u => hyp(u, this.home) > 6 && (!u.task || u.task.k !== 'attack')); if (far.length) this.war.attackMove(this.o, far.map(u => u.id), this.home.x, this.home.y + 3); return true; } // 打不過就退到議事堂射程內
    const idle = guard.filter(u => !u.task || u.task.k === 'move' || (u.task.k === 'amove' && Math.hypot(u.task.x - t.x, u.task.y - t.y) > 6)); if (idle.length) this.war.attackMove(this.o, idle.map(u => u.id), t.x, t.y); return true;
  }
  /* 盟友的據點被打時，派閒著的部隊支援 */
  helpAlly() {
    if (this.levelId === 'easy' && this.random() < 0.6) return false; if (this.threats.length || this.push || this.armyPop(this.army) < 6) return false; const w = this.w, foe = this.visible.filter(u => C.UNITS[u.type].cls !== 'worker'); if (foe.length < 2) return false;
    for (const b of w.buildings.values()) { if (b.owner === this.o || !this.w.friend(this.o, b.owner) || b.progress < 1) continue; const t = foe.find(u => w.gap(u, b) < 9); if (!t) continue; const go = this.army.filter(u => !u.task || u.task.k === 'move'); if (go.length) this.war.attackMove(this.o, go.map(u => u.id), t.x, t.y); return true; } return false;
  }
  standDown() { if (this.bell && this.time - this.lastThreat > A.clearAfter) { this.war.allClear(this.o); this.bell = false; } return true; }

  /* ================= 目標：決定預留資源與採集需求 ================= */
  chooseGoal() {
    const next = this.tech.stageInfo(this.o), ctx = this.eco.ctx(this.o), limit = this.L.advance[this.stage]; this.stageGoal = null;
    if (next && this.count.peasants >= limit * 0.8 && next.why !== '演進中') { this.stageGoal = next; const near = this.count.peasants >= limit; this.goal = { name: next.name, reserve: near && this.tech.stageProgress(this.o) + this.sites.filter(b => C.BUILDINGS[b.type].stage === ctx.stage && !C.RULES.stageIgnore.includes(b.type)).length >= C.STAGES[next.id].needs && !this.threats.length ? next.cost : {} }; }
    else this.goal = { name: this.stage === 0 ? '擴充農民' : '練兵：' + this.plan.name, reserve: {} };
    this.shares = this.armyShares(); this.demand(next, ctx); return true;
  }
  /* 把未來一段時間要花的錢加總，扣掉庫存，再換算成各資源需要幾位農民 */
  demand(next, ctx) {
    const need = { grain: 0, timber: 0, iron: 0, silver: 0 }, add = (c, k) => { for (const r in c) need[r] += c[r] * k; }, H = A.horizon, cost = (on, id) => C.costOf(ctx, on, id), P = this.L.peasants[this.stage];
    if (this.count.peasants < P) add(cost('unit', 'peasant'), H / C.timeOf(ctx, 'unit', 'peasant'));
    add(cost('building', 'house'), 2); if (this.stageGoal) add(next.cost, 1); const b = this.nextBuilding(); if (b) add(cost('building', b), 1); if (this.has('granary')) add(cost('building', 'field'), 1.5);
    const makers = this.mine.filter(b => ['barracks', 'range', 'stable', 'fortress'].includes(b.type)).length; if (this.has('workshop') && this.army.filter(u => C.UNITS[u.type].cls === 'siege').length < this.siegeWanted()) add(cost('unit', 'ram'), 2); for (const id in this.shares) add(cost('unit', id), this.shares[id] * makers * H / C.timeOf(ctx, 'unit', id));
    if (this.stage > 0) { const t = this.nextTech(); if (t) add(t.cost, 0.8); }
    this.needs = need; /* 附近已經沒有礦可採，就別再派人空等 */
    if (!this.supply || this.time > this.supplyAt) { this.supplyAt = this.time + 8; this.supply = { iron: !!this.nearestNode(['ironbed'], this.home), silver: !!this.nearestNode(['silvein'], this.home), timber: !!this.nearestNode(['forest'], this.home), grain: true }; }
    const rate = { grain: this.eco.rate(this.o, 'field'), timber: this.eco.rate(this.o, 'forest'), iron: this.eco.rate(this.o, 'ironbed'), silver: this.eco.rate(this.o, 'silvein') }, weight = {}; let sum = 0;
    for (const r of RES) { weight[r] = Math.max(need[r] * 0.12, need[r] - this.me.res[r]) / rate[r]; if (r === 'grain') weight[r] += 12; if (r === 'timber') weight[r] += 14; if (!this.supply[r]) weight[r] = 0; sum += weight[r]; }
    const total = this.count.peasants; let left = total; this.want = {}; for (const r of ['iron', 'silver', 'timber']) { const n = Math.min(left, Math.round(total * Math.min(0.55, weight[r] / sum))); this.want[r] = total < 7 && r !== 'timber' ? 0 : n; left -= this.want[r]; } this.want.grain = left;
  }

  /* ================= 經濟 ================= */
  trainPeasants() { const h = this.hall; if (!h || this.count.peasants >= this.L.peasants[this.stage] || h.queue.length >= (this.levelId === 'hard' ? 2 : 1) || !this.can(C.costOf(this.eco.ctx(this.o), 'unit', 'peasant'), this.count.peasants < 12)) return false; return this.eco.train(this.o, h.id, 'peasant'); }
  /* 剩餘人口空間不足就蓋民居；兵營越多，提早量越大 */
  buildHouses() {
    const p = this.me, coming = this.sites.reduce((s, b) => s + (C.BUILDINGS[b.type].pop || 0), 0); if (p.cap + coming >= C.RULES.maxPop) return false;
    const queued = this.mine.reduce((s, b) => s + b.queue.reduce((q, x) => q + this.eco.stats(this.o, x.type).pop, 0), 0), room = p.cap + coming - p.pop - queued, makers = this.mine.filter(b => ['barracks', 'range', 'stable', 'fortress', 'workshop'].includes(b.type)).length;
    if (room > A.houseRoom + makers * (this.levelId === 'easy' ? 0 : 1.5)) return false; return this.construct('house', this.home, 5, 1, true);
  }
  /* 現在最該蓋的建築（null＝不缺） */
  nextBuilding() {
    const n = this.count.peasants, s = this.stage, miss = t => !this.planned(t) && ORDER.indexOf(C.BUILDINGS[t].stage) <= s && (C.BUILDINGS[t].needs || []).every(x => this.has(x));
    if (n >= 7 && miss('lumberyard')) return 'lumberyard'; if (n >= 8 && miss('granary')) return 'granary'; if (n >= 10 && miss('barracks')) return 'barracks'; if (n >= 11 && miss('minehouse')) return 'minehouse';
    if (s >= 1 && miss('smithy')) return 'smithy'; const makers = ['barracks', 'range', 'stable'].reduce((k, t) => k + this.planned(t), 0), cap = this.L.production[s] + (this.late ? A.late.production : 0);
    for (const id of Object.keys(this.shares || {}).sort((a, b) => this.shares[b] - this.shares[a])) { const at = C.UNITS[id].at; if (this.shares[id] > 0.12 && miss(at) && (makers < cap + 1 || at === 'fortress')) return at; }
    if (s >= 1 && n >= 20 && miss('market') && this.eco.players.some((_, i) => i !== this.o && !this.war.dead[i] && this.w.friend(this.o, i))) return 'market'; if (s >= 2 && miss('fortress')) return 'fortress'; if (s >= 2 && miss('workshop')) return 'workshop'; if (s >= 1 && this.planned('tower') < this.L.towers) return 'tower';
    const camp = this.campNeeded(); if (camp) return camp.type;
    if (this.stageGoal && this.tech.stageProgress(this.o) + this.sites.length < C.STAGES[this.stageGoal.id].needs) { const t = Object.keys(C.BUILDINGS).find(t => C.BUILDINGS[t].stage === this.me.stage && !C.RULES.stageIgnore.includes(t) && miss(t)); if (t) return t; }
    if (makers < cap && RES.filter(r => this.me.res[r] > 260 * this.eco.pace.gather).length >= 2) { const best = Object.keys(this.shares).filter(i => ['barracks', 'range', 'stable'].includes(C.UNITS[i].at)).sort((a, b) => this.shares[b] - this.shares[a])[0]; if (best) return C.UNITS[best].at; }
    return null;
  }
  /* 採集者走太遠時，在資源旁加蓋存放建築 */
  campNeeded() {
    if (this.count.peasants < 12) return null; for (const [type, kinds] of [['lumberyard', ['forest']], ['minehouse', ['ironbed', 'silvein']]]) {
      if (this.sites.some(b => b.type === type) || this.planned(type) > 5) continue; const far = this.peasants.filter(u => u.task && u.task.k === 'gather' && kinds.includes(u.task.kind) && this.w.nodes.has(u.task.id) && !this.mine.some(b => (C.BUILDINGS[b.type].drop || []).includes(C.NODES[u.task.kind].res) && this.w.gap(u.task, b) < 7)); if (far.length >= 3) return { type, at: { x: far[0].task.x, y: far[0].task.y } };
    }
    return null;
  }
  buildNext() {
    const heavy = this.sites.filter(b => b.type !== 'house' && b.type !== 'field').length; if (heavy >= (this.levelId === 'easy' ? 1 : 2) || this.threats.length > 3) return false; const t = this.nextBuilding(); if (!t) return false;
    let near = this.home, r = 6; const camp = this.campNeeded(), kind = { lumberyard: 'forest', granary: 'orchard', minehouse: 'ironbed' }[t];
    if (camp && camp.type === t && this.planned(t)) { near = camp.at; r = 1; } else if (kind) { const n = this.nearestNode([kind], this.home); if (n) { near = n; r = 1; } } else if (['tower', 'fortress'].includes(t)) near = this.front(8);
    const base = { smithy: 1, fortress: 1 }[t] || this.stageGoal ? true : false; return this.construct(t, near, r, kind ? 0 : 1, base || this.count.peasants < 14);
  }
  /* 有果園和牲畜就先採；快採完或人手太多時才開墾田地 */
  buildFields() {
    if (!this.has('granary') || this.sites.some(b => b.type === 'field') || this.time - this.lastField < 3) return false; const slots = this.mine.filter(b => b.type === 'field').length * C.BUILDINGS.field.workers, wild = this.wildGrain(), natural = Math.min(8, Math.floor(wild / 130)); if (slots + natural >= this.want.grain) return false;
    const g = this.mine.filter(b => b.type === 'granary' || b.type === 'hall').sort((a, b) => this.fieldsNear(a) - this.fieldsNear(b))[0]; if (this.construct('field', this.w.center(g), 2, 0, slots < 8)) { this.lastField = this.time; return true; } return false;
  }
  fieldsNear(b) { return this.mine.concat(this.sites).filter(f => f.type === 'field' && hyp(f, b) < 7).length; }
  wildGrain() { let s = 0; const fog = this.w.fogs[this.o]; for (const n of this.w.nodes.values()) if (C.NODES[n.kind].res === 'grain' && fog.at(n.x, n.y) !== W.FOG.UNSEEN && this.mine.some(b => (C.BUILDINGS[b.type].drop || []).includes('grain') && this.w.gap(n, b) < 11)) s += n.amount; return s; }
  repair() { if (this.threats.length) return false; const b = this.mine.find(b => b.type !== 'field' && b.hp < b.maxHp * 0.7); if (!b || this.peasants.some(u => u.task && u.task.k === 'build' && u.task.id === b.id)) return false; const u = this.builders(this.w.center(b), 2); if (u.length) this.eco.assign(this.o, u, b.id); return true; }

  /* 選工人：離得近、手上沒貨、不在蓋東西的優先 */
  builders(p, n) { return this.peasants.filter(u => !u.task || ['gather', 'farm', 'move'].includes(u.task.k)).map(u => [hyp(u, p) + (u.task ? (u.task.k === 'farm' ? 6 : 1.5) : 0) + u.carry.amt * 0.2, u.id]).sort((a, b) => a[0] - b[0]).slice(0, n).map(x => x[1]); }
  /* 由近到遠找位置；margin＝與其他建築保留的走道寬度 */
  construct(type, near, minR, margin, urgent) {
    const cost = C.costOf(this.eco.ctx(this.o), 'building', type); if (!this.can(cost, urgent) || !this.eco.afford(this.o, cost)) return false; if ((this.badSpots.get(type) || 0) > this.time) return false;
    const w = this.w, s = C.BUILDINGS[type].size, cx = Math.round(near.x - s / 2), cy = Math.round(near.y - s / 2);
    for (let r = Math.max(1, minR); r < minR + 13; r++) {
      const ring = []; for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) if (Math.max(Math.abs(i), Math.abs(j)) === r) ring.push([Math.hypot(i, j) + this.random() * 2, cx + i, cy + j]); ring.sort((a, b) => a[0] - b[0]);
      for (const [, x, y] of ring) {
        if (!w.inside(x, y) || !w.inside(x + s - 1, y + s - 1) || w.solid[w.cell(x, y)] || w.solid[w.cell(x + s - 1, y + s - 1)]) continue; let clear = true;
        if (margin) for (let j = -margin; j < s + margin && clear; j++) for (let i = -margin; i < s + margin; i++) if (!w.inside(x + i, y + j) || w.buildAt[w.cell(x + i, y + j)] || w.nodeAt[w.cell(x + i, y + j)]) { clear = false; break; }
        if (!clear || !this.eco.canBuild(this.o, type, x, y).ok) continue; const n = type === 'house' || type === 'field' ? 1 : type === 'fortress' ? 5 : this.count.peasants > 14 ? 3 : 2, crew = this.builders({ x: x + s / 2, y: y + s / 2 }, type === 'field' ? 2 : n); if (!crew.length) return false; return !!this.eco.build(this.o, crew, type, x, y);
      }
    }
    this.badSpots.set(type, this.time + 12); return false;
  }

  /* ----- 分工：閒置補位＋依需求換崗 ----- */
  jobOf(u) { const t = u.task && u.task.k === 'garrison' ? u.task.back : u.task; if (!t) return null; if (t.k === 'farm') return 'grain'; if (t.k === 'gather') return C.NODES[t.kind].res; if (t.k === 'drop') return t.back ? (t.back.k === 'farm' ? 'grain' : C.NODES[t.back.kind].res) : u.carry.res; return t.k; }
  balance() {
    const have = { grain: 0, timber: 0, iron: 0, silver: 0 }, idle = []; for (const u of this.peasants) { const j = this.jobOf(u); if (j === null) idle.push(u); else if (have[j] !== undefined) have[j]++; } this.have = have;
    const lack = () => RES.slice().sort((a, b) => (this.want[b] - have[b]) - (this.want[a] - have[a])); let moves = 0;
    for (const u of idle) { if (moves >= A.maxMoves) break; for (const r of lack()) if (this.sendTo(u, r)) { have[r]++; moves++; break; } }
    if (moves || this.time - this.lastMove < 4 * this.pace || this.bell) return true; const L = lack(), to = L[0], from = L[3];
    if (this.want[to] - have[to] >= 2 && have[from] - this.want[from] >= 2) { const pool = this.peasants.filter(u => this.jobOf(u) === from && u.task.k !== 'drop' && u.carry.amt < 4).sort((a, b) => (a.task.k === 'farm') - (b.task.k === 'farm')); for (const u of pool.slice(0, this.levelId === 'easy' ? 1 : 2)) if (this.sendTo(u, to)) this.lastMove = this.time; } return true;
  }
  sendTo(u, res) {
    if (res === 'grain') { const n = this.nearestNode(['flock', 'orchard', 'game'], u, 11); if (n && this.workersOn(['flock', 'orchard', 'game']) < Math.max(3, Math.min(9, this.wildGrain() / 110))) { this.eco.gather(this.o, [u.id], n.id); return true; } const f = this.mine.filter(b => b.type === 'field' && this.eco.farmers(b) < C.BUILDINGS.field.workers).sort((a, b) => hyp(a, u) - hyp(b, u))[0]; if (f) { this.eco.assign(this.o, [u.id], f.id); return !!u.task; } if (n) { this.eco.gather(this.o, [u.id], n.id); return true; } return false; }
    const n = this.nearestNode([{ timber: 'forest', iron: 'ironbed', silver: 'silvein' }[res]], u); if (!n) return false; this.eco.gather(this.o, [u.id], n.id); return true;
  }
  workersOn(kinds) { return this.peasants.filter(u => { const t = u.task && (u.task.k === 'drop' ? u.task.back : u.task); return t && t.k === 'gather' && kinds.includes(t.kind); }).length; }
  /* 已知、走得到、離存放建築最近的資源；避開敵方據點 */
  nearestNode(kinds, p, maxGap) {
    const w = this.w, fog = w.fogs[this.o], f = this.eco.hallFlow(this.o), danger = this.foes.filter(b => b.type === 'hall' || C.BUILDINGS[b.type].shoot); let best = null, bs = 1e9;
    for (const n of w.nodes.values()) {
      if (!kinds.includes(n.kind) || fog.at(n.x, n.y) === W.FOG.UNSEEN) continue; const drops = this.mine.filter(b => (C.BUILDINGS[b.type].drop || []).includes(C.NODES[n.kind].res)); let g = 1e9; for (const b of drops) g = Math.min(g, w.gap(n, b)); if (maxGap && g > maxGap) continue; const s = Math.min(g, 60) * 1.6 + hyp(n, p) * 0.5 + (n.alive === false ? -4 : 0); if (s >= bs) continue;
      if (f && (C.NODES[n.kind].animal ? f[w.cell(n.x, n.y)] : this.eco.edge(f, Math.floor(n.x), Math.floor(n.y), 1)) === FAR) continue; if (danger.some(b => w.gap(n, b) < 10)) continue; bs = s; best = n;
    }
    return best;
  }

  /* ================= 階段與科技 ================= */
  advanceStage() { const g = this.stageGoal; if (!g || !g.ok || !this.hall || this.count.peasants < this.L.advance[this.stage] || (this.threats.length > 2 && this.levelId !== 'easy')) return false; return this.tech.advance(this.o, this.hall.id); }
  /* 依目前兵種組合挑最有用的科技 */
  nextTech() {
    let best = null, bs = 0; const share = c => Object.keys(this.shares || {}).reduce((s, i) => s + (C.UNITS[i].cls === c ? this.shares[i] : 0), 0);
    for (const b of this.mine) { if (b.research && b.research.length) continue; for (const x of this.tech.options(this.o, b.id)) { if (x.kind !== 'tech' || (x.why && x.why !== '資源不足')) continue; let v = 0; for (const m of C.TECHS[x.id].effects) { if (m.on === 'gather') v += 0.9; else if (m.on === 'tech' || m.on === 'stage') v += 0.4; else if (m.on === 'building') v += 0.25; else if (m.ids && m.ids.includes('peasant')) v += 0.7; else if (m.ids) v += m.ids.reduce((s, i) => s + (this.shares && this.shares[i] || 0), 0); else if (m.cls) v += m.cls.reduce((s, c) => s + share(c), 0) * 1.3; } v /= 1 + RES.reduce((s, r) => s + (x.cost[r] || 0) * WORTH[r], 0) / 600; if (v > bs) { bs = v; best = Object.assign({ at: b.id }, x); } } }
    return best;
  }
  research() { if (this.stage < 1 || this.threats.length > 4 || this.me.techs.length >= Object.keys(C.TECHS).length * this.L.techs) return false; const t = this.nextTech(); if (!t || !this.can(t.cost) || !t.ok) return false; if (this.count.peasants < 14 && this.army.length < 6) return false; return this.tech.research(this.o, t.at, t.id); }

  /* ================= 練兵：戰術比例 × 相剋修正 ================= */
  /* 用 CONFIG 的真實傷害公式，算出一種兵對上敵軍組合的划算程度 */
  matchup(type) {
    if (!this.seen.size) return 1; const a = this.eco.stats(this.o, type), group = {}; for (const s of this.seen.values()) group[s.type] = (group[s.type] || 0) + worth(s.type); let score = 0, sum = 0;
    for (const e in group) { const d = C.UNITS[e], b = { cls: d.cls, hit: d.hit, atk: d.atk, armor: d.armor, guard: d.guard, vs: d.vs || {}, pierce: d.pierce || 0 }, mine = C.damage(a, b) / a.reload / (d.hp * worth(type)), theirs = C.damage(b, a) / d.reload / (a.hp * worth(e)); let k = mine / theirs; if (a.range > 2 && d.range < 2) k *= 1.5; if (d.range > 2 && a.range < 2 && a.speed < 1.3) k *= 0.7; score += Math.log(k) * group[e]; sum += group[e]; }
    return Math.exp(score / sum);
  }
  armyShares() {
    const mix = this.plan.mix, raw = {}, uu = C.PEOPLES[this.me.people].unique, power = this.L.counter * Math.min(1, this.seen.size / 4); let sum = 0;
    for (const id in C.UNITS) { const u = C.UNITS[id]; if (u.cls === 'worker' || u.cls === 'siege' || !C.canTrain(this.eco.ctx(this.o), id)) continue; if (this.stage === 0 && id === 'outrider' && !mix.outrider) continue; const base = (id === uu ? mix.UNIQUE : mix[id]) || 0.6; raw[id] = base * Math.pow(this.matchup(id), power * 1.4); sum += raw[id]; }
    const out = {}; for (const id in raw) if (raw[id] / sum > 0.05) out[id] = raw[id] / sum; return out;
  }
  siegeWanted() { return this.stage >= 2 ? this.L.push.siege + (this.stage > 2 ? 1 : 0) + (this.late ? A.late.siege : 0) : 0; }
  trainArmy() {
    const n = {}, all = this.army.map(u => u.type); this.mine.forEach(b => b.queue.forEach(q => { if (q.type !== 'peasant') all.push(q.type); })); all.forEach(t => { n[t] = (n[t] || 0) + 1; }); const depth = this.levelId === 'hard' ? 2 : 1;
    if (!this.scoutUnit && this.foes.length === 0 && this.has('stable') && !n.outrider) this.tryTrain('outrider', 1);
    if (this.count.peasants < this.L.advance[0] * 0.75 && !this.threats.length) return false;
    const siege = (n.ram || 0) + (n.trebuchet || 0) + (n.fieldgun || 0); if (this.has('workshop') && siege < this.siegeWanted()) { const t = C.canTrain(this.eco.ctx(this.o), 'trebuchet') && (n.trebuchet || 0) <= (n.ram || 0) ? 'trebuchet' : C.canTrain(this.eco.ctx(this.o), 'fieldgun') ? 'fieldgun' : 'ram'; if (!this.tryTrain(t, 1) && all.length >= 8) { const c = C.costOf(this.eco.ctx(this.o), 'unit', t); this.goal.reserve = Object.assign({}, this.goal.reserve); for (const r in c) this.goal.reserve[r] = Math.max(this.goal.reserve[r] || 0, c[r]); } } // 缺攻城器械時先存錢，不然拆不掉建築
    const total = Math.max(1, all.length - siege), order = Object.keys(this.shares).sort((a, b) => (this.shares[b] - (n[b] || 0) / total) - (this.shares[a] - (n[a] || 0) / total)); let made = 0;
    for (const id of order) { if (this.tryTrain(id, depth)) { made++; if (made >= 3) break; } } return made > 0;
  }
  tryTrain(id, depth) {
    const b = this.mine.filter(b => b.type === C.UNITS[id].at && b.queue.length < depth).sort((a, c) => a.queue.length - c.queue.length)[0], p = this.me; if (!b || p.pop + this.eco.stats(this.o, id).pop > p.cap || !this.can(C.costOf(this.eco.ctx(this.o), 'unit', id), this.threats.length > 0)) return false;
    const m = this.tech.mechanic(this.o); if (m.id === 'purchase' && m.at.includes(b.type) && p.res.silver > 190 && this.tech.trainVeteran(this.o, b.id, id)) return true; return this.eco.train(this.o, b.id, id);
  }
  /* 市集：拿過剩的資源換缺少的，資源點採光後也能繼續練兵 */
  useMechanic() { const m = this.tech.marketRule(this.o), p = this.me; if (!m || !this.hall || p.trade > 0 || !this.needs) return false; const spare = r => p.res[r] - this.needs[r] * 0.7, s = RES.slice().sort((a, b) => spare(b) - spare(a)), from = s[0], to = s[3]; if (p.res[from] > (m.loss > 0.2 ? 380 : 260) && p.res[to] < 110 && spare(from) > 160 && this.needs[to] > 40) return this.tech.exchange(this.o, from, to); return false; }

  /* ================= 偵察 ================= */
  scout() {
    const u = this.scoutUnit, w = this.w, fog = w.fogs[this.o]; if (!u || this.time < 1.5) return false; const danger = this.visible.filter(v => v.type !== 'peasant' && hyp(v, u) < 6);
    if ((u.hp < u.maxHp * 0.45 || danger.length > 1) && hyp(u, this.home) > 8) { this.eco.move(this.o, [u.id], this.home.x + 2, this.home.y + 3); return true; } if (u.task && u.task.k === 'move') return true;
    const found = this.foes.some(b => b.type === 'hall'); if (found && this.time < (this.rescout || 0)) return true;
    const f = w.flowCell(w.cell(u.x, u.y), this.o), S = w.size; let best = -1, bs = -1e9;
    for (let i = 0; i < 160; i++) { const x = Math.floor(this.random() * S), y = Math.floor(this.random() * S), c = w.cell(x, y); if (f[c] === FAR) continue; let fresh = 0; for (let j = -4; j <= 4; j += 2) for (let k = -4; k <= 4; k += 2) if (w.inside(x + k, y + j) && fog.state[w.cell(x + k, y + j)] === W.FOG.UNSEEN) fresh++; const home = Math.hypot(x - this.home.x, y - this.home.y), s = fresh * 3 - f[c] / 14 - (this.time < 45 * this.pace ? home * 1.2 : 0); if (fresh && s > bs) { bs = s; best = c; } }
    if (found) { const h = this.foes.find(b => b.type === 'hall'), a = this.random() * 6.283; this.rescout = this.time + 60 * this.pace; const q = w.freeNear(Math.max(1, Math.min(S - 2, h.x + 2 + Math.cos(a) * 10)), Math.max(1, Math.min(S - 2, h.y + 2 + Math.sin(a) * 10))); this.eco.move(this.o, [u.id], q.x, q.y); return true; }
    if (best < 0) { const q = { x: this.home.x, y: this.home.y + 4 }; if (hyp(u, q) > 5) this.eco.move(this.o, [u.id], q.x, q.y); return true; } this.eco.move(this.o, [u.id], best % S + 0.5, Math.floor(best / S) + 0.5); return true;
  }

  /* ================= 進攻 ================= */
  /* 主基地朝向敵人（未知時朝地圖中央）的前緣位置 */
  front(d) { const h = this.foes.find(b => b.type === 'hall'), t = h ? this.w.center(h) : { x: this.w.size / 2, y: this.w.size / 2 }, L = hyp(t, this.home) || 1; return { x: this.home.x + (t.x - this.home.x) / L * d, y: this.home.y + (t.y - this.home.y) / L * d }; }
  armyPop(list) { return list.reduce((s, u) => s + this.eco.stats(this.o, u.type).pop, 0); }
  pushSize() { return Math.min(C.RULES.maxPop * 0.34, this.L.push.size + this.wave * this.L.push.grow); }
  readyToPush() {
    if (this.duty) { if (this.time < this.duty.until) return false; this.duty = null; } if (!this.eco.players.some((_, i) => i !== this.o && !this.war.dead[i] && this.war.foe(this.o, i))) return false;   // 奉命守盟友家，或已經沒有敵人
    const P = this.L.push, size = this.armyPop(this.army); if (this.time < Math.max(P.first * this.pace, this.war.treaty ? this.war.treaty + 12 : 0)) return false;
    /* 剛打退敵軍、而且兵力明顯佔優，就趁勢反攻，不等休整 */
    if (this.levelId !== 'easy' && this.lastThreat > 0 && this.time - this.lastThreat < 25 && size >= P.size && this.strength(this.army) > this.enemyWorth * 1.5 + 400) return true;
    if (this.time < this.restUntil) return false; const siege = this.army.filter(u => C.UNITS[u.type].cls === 'siege').length; const waited = this.time - Math.max(this.restUntil, P.first * this.pace, this.war.treaty); if (size < this.pushSize() && !(waited > P.rest * 2 * this.pace && size >= Math.max(P.size, this.pushSize() * 0.55))) return false; // 等太久就用手上的兵力出擊
    if (siege >= Math.min(P.siege, this.siegeWanted())) return true; return size >= this.pushSize() * 1.5 || !this.has('workshop');       // 等攻城器械，但不會無限等
  }
  startPush(prey) { this.wave++; this.push = { phase: 'stage', ids: new Set(this.army.map(u => u.id)), started: this.time, power: this.strength(this.army), at: null }; this.me.raid = this.push.prey = prey === undefined ? this.pickPrey() : prey; const t = this.pushTarget(); this.push.goal = t; this.push.camp = this.campPoint(t); this.marchAll(this.push.camp); return true; }
  /* 選要打哪一國：近的優先，但已經有人在打的就先放過，避免全部圍攻同一國 */
  pickPrey() {
    const near = new Map(); for (const b of this.foes) { const d = this.targetScore(b, this.home); if (!near.has(b.owner) || d < near.get(b.owner)) near.set(b.owner, d); } let best = null, bs = 1e9;
    for (const [o, d] of [...near].sort((a, b) => a[0] - b[0])) { let busy = 0; this.eco.players.forEach((p, i) => { if (i !== this.o && p.raid === o && !this.war.dead[i]) busy++; }); const s = d + busy * 18 + this.random() * 14; if (s < bs) { bs = s; best = o; } } return best;
  }
  /* 沒找到敵人基地時，派大軍去還沒探索的地方 */
  pushTarget() {
    const from = this.pushCenter() || this.home; const mark = this.push && this.push.prey, only = this.foes.filter(b => b.owner === mark); const L = (only.length ? only : this.foes.slice()).sort((a, b) => this.targetScore(a, from) - this.targetScore(b, from)); if (L.length) { const b = L[0], c = this.w.center(b); return { id: b.id, x: c.x, y: c.y, size: b.size }; }
    /* 只看得到城牆、看不到裡面：先打那座城牆，優先找城門 */
    if (this.ramparts.length) { const near = this.ramparts.filter(b => !mark || b.owner === mark), b = (near.length ? near : this.ramparts).slice().sort((p, q) => hyp(p, from) + (p.type === 'gate' ? 0 : 6) - hyp(q, from) - (q.type === 'gate' ? 0 : 6))[0]; return { id: b.id, x: b.x + b.size / 2, y: b.y + b.size / 2, size: b.size }; }
    const w = this.w, f = this.eco.hallFlow(this.o), fog = w.fogs[this.o]; let best = null, bs = -1; for (let i = 0; i < 260; i++) { const c = Math.floor(this.random() * w.n); if ((f && f[c] === FAR) || fog.state[c] !== W.FOG.UNSEEN) continue; const p = { x: c % w.size + 0.5, y: Math.floor(c / w.size) + 0.5 }, d = hyp(p, this.home); if (d > bs) { bs = d; best = p; } }
    return best || { x: w.size - this.home.x, y: w.size - this.home.y };
  }
  targetScore(b, from) { return hyp(this.w.center(b), from) - (C.BUILDINGS[b.type].shoot ? 3 : 0) - (b.type === 'hall' ? 6 : 0) + (b.type === 'field' ? 40 : 0); }
  pushUnits() { return this.push ? this.army.filter(u => this.push.ids.has(u.id)) : []; }
  pushCenter() { const U = this.pushUnits(); return U.length ? { x: U.reduce((s, u) => s + u.x, 0) / U.length, y: U.reduce((s, u) => s + u.y, 0) / U.length } : null; }
  campPoint(t) { const L = hyp(t, this.home) || 1, d = Math.max(6, L - 15), q = this.w.freeNear(this.home.x + (t.x - this.home.x) / L * d, this.home.y + (t.y - this.home.y) / L * d, c => { const f = this.eco.hallFlow(this.o); return !f || f[c] < FAR; }); return q || this.home; }
  marchAll(p) { const U = this.pushUnits(); this.war.attackMove(this.o, U.map(u => u.id), p.x, p.y); }
  runPush() {
    const P = this.push, U = this.pushUnits(); if (!U.length) { this.endPush(); return true; } const power = this.strength(U), c = this.pushCenter();
    if (P.phase === 'retreat') { if (hyp(c, this.home) < 12 || this.time - P.at > 70) this.endPush(); return true; }
    const near = this.visible.filter(v => v.type !== 'peasant' && hyp(v, c) < 12); if (this.L.retreat && !this.late && power < P.power * this.L.retreat && this.strength(near) > power * 0.9) { P.phase = 'retreat'; P.at = this.time; const r = this.front(5); this.war.move(this.o, U.map(u => u.id), r.x, r.y); return true; }
    if (P.phase === 'stage') { const there = U.filter(u => hyp(u, P.camp) < 7).length; if (there >= U.length * 0.7 || this.time - P.started > 150 * this.pace || near.length > 3) { P.phase = 'assault'; P.at = this.time; P.goal = this.pushTarget(); } else { const lost = U.filter(u => !u.task && hyp(u, P.camp) > 7); if (lost.length) this.war.attackMove(this.o, lost.map(u => u.id), P.camp.x, P.camp.y); return true; } }
    /* 總攻：攻城器械拆最近的建築，其他部隊邊走邊打 */
    if (!P.goal || (P.goal.id && !this.foes.some(b => b.id === P.goal.id) && (this.foes.length || !this.ramparts.some(b => b.id === P.goal.id))) || (!P.goal.id && (this.foes.length || hyp(c, P.goal) < 5))) P.goal = this.pushTarget(); const g = P.goal;
    for (const u of U) { if (C.UNITS[u.type].cls !== 'siege' || (u.task && u.task.k === 'attack')) continue; const b = this.foes.filter(b => this.w.buildings.has(b.id)).sort((p, q) => this.targetScore(p, u) - this.targetScore(q, u))[0]; if (b) this.war.attack(this.o, [u.id], b.id); else if (!u.task) this.war.attackMove(this.o, [u.id], g.x, g.y); }
    const free = U.filter(u => !u.task && C.UNITS[u.type].cls !== 'siege'), close = free.filter(u => g.id && this.w.buildings.has(g.id) && this.w.gap(u, this.w.buildings.get(g.id)) < 6), far = free.filter(u => !close.includes(u)); if (close.length) this.war.attack(this.o, close.map(u => u.id), g.id); if (far.length) this.war.attackMove(this.o, far.map(u => u.id), g.x, g.y);
    /* 援軍：湊滿一小隊再上前線 */
    const back = this.army.filter(u => !P.ids.has(u.id)); if (this.armyPop(back) >= Math.max(5, this.pushSize() * 0.3) && power > P.power * 0.4) { back.forEach(u => P.ids.add(u.id)); P.power += this.strength(back) * 0.6; this.war.attackMove(this.o, back.map(u => u.id), g.x, g.y); } return true;
  }
  endPush() { const U = this.pushUnits(); this.push = null; this.me.raid = null; this.restUntil = this.time + this.L.push.rest * this.pace * (this.late ? A.late.rest : 1); const r = this.front(7); if (U.length) this.war.move(this.o, U.map(u => u.id), r.x, r.y); }
  gatherAtRally() { if (this.threats.length || this.duty) return false; const r = this.front(7), U = this.army.filter(u => !u.task && hyp(u, r) > 7 && !(this.push && this.push.ids.has(u.id))); if (U.length) this.war.attackMove(this.o, U.map(u => u.id), r.x, r.y); return true; }
}

const api = { Opponent, Selector, Sequence, Parallel };
root.AI = api; if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
