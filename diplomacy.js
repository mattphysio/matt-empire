/* =====================================================================
 * 《麥特帝國》 diplomacy.js — 外交、進貢、好感度與盟友指令
 * 關係存在 world.pacts：沒有紀錄＝交戰、neutral＝停戰、ally＝同盟；同隊永遠是盟友。
 * 好感度是每個電腦國家對玩家(0)的分數，0–100。數值都在 CONFIG.RULES.diplomacy。
 * 用法：const dip = new DIPLOMACY.Diplomacy(world, eco, war, tech, rivals, { open, levels })
 *       每次模擬 tick 後呼叫 dip.tick()
 * ===================================================================== */
(function (root) {
'use strict';
const C = root.CONFIG || (typeof require !== 'undefined' ? require('./config.js') : null), D = C.RULES.diplomacy, DT = 1 / C.RULES.tick;

class Diplomacy {
  constructor(world, eco, war, tech, ais, opt) {
    Object.assign(this, { w: world, eco, war, tech, ais, open: !!(opt && opt.open) }); this.handlers = {}; this.time = 0; const L = (opt && opt.levels) || [];
    this.base = eco.players.map((_, i) => i ? D.base[L[i - 1]] || D.base.normal : 100); this.favor = this.base.slice(); this.offers = {}; this.cool = {}; this.warned = {};
    war.on('death', d => { if (d.owner !== undefined) this.blame(d.owner, d.unit.owner, D.kill); }); war.on('razed', d => { if (d.owner !== undefined) this.blame(d.owner, d.building.owner, d.building.type === 'wall' ? 0.3 : D.raze); });
  }
  /* 事件：pact{a,b,kind,by}、offer{from,kind}、tribute{…}、betray{by,of}、sour{from}、aid、answer */
  on(name, fn) { (this.handlers[name] = this.handlers[name] || []).push(fn); }
  emit(name, data) { (this.handlers[name] || []).forEach(fn => fn(data)); }
  ai(o) { return this.ais.find(a => a && a.o === o) || null; }
  alive(o) { return !this.war.dead[o]; }
  fixed(a, b) { return this.w.teams[a] === this.w.teams[b]; }
  stance(a, b) { return a === b || this.w.friend(a, b) ? 'ally' : this.w.pact(a, b) === 'neutral' ? 'neutral' : 'enemy'; }
  add(o, v) { if (o) this.favor[o] = Math.max(0, Math.min(100, this.favor[o] + v)); }
  /* 玩家打誰，誰就討厭你；打到別人的仇家，別人會高興一點 */
  blame(by, of, v) { if (by !== 0 || of === 0) return; this.add(of, -v); for (let i = 1; i < this.favor.length; i++) if (i !== of && this.alive(i) && this.war.foe(i, of)) this.add(i, v * D.thanks); }

  /* ----- 進貢 ----- */
  tax(o) { return this.eco.players[o].techs.includes('coinage') ? D.taxLow : D.tax; }
  tribute(from, to, res) {
    const p = this.eco.players[from], no = r => { this.eco.emit('blocked', { owner: from, reason: r }); return false; }; if (!this.alive(to) || from === to) return false;
    if (!this.tech.owned(from, 'market').length) return no('要先蓋市場才能進貢'); if (p.res[res] < D.lot) return no(C.RESOURCES[res].name + '不足 ' + D.lot);
    const got = Math.round(D.lot * (1 - this.tax(from))), q = this.eco.players[to], poor = q.res[res] < D.poor; p.res[res] -= D.lot; q.res[res] += got; const v = Math.round((res === 'silver' ? D.gift.silver : D.gift.other) * (poor ? 1.3 : 1)); if (from === 0) this.add(to, v); this.emit('tribute', { from, to, res, got, favor: v }); return true;
  }

  /* ----- 條約 ----- */
  /* 結盟後至少要還有一個不是盟友的國家活著，不然就沒得打了 */
  room(a, b) { return this.eco.players.some((_, i) => i !== a && i !== b && this.alive(i) && !this.w.friend(a, i)); }
  set(a, b, kind, by) { this.w.setPact(a, b, kind); if (a === 0 || b === 0) { const o = a || b; root.PALETTE.kind[o] = kind || 'foe'; delete this.offers[o]; delete this.warned[o]; } for (const x of [a, b]) { const ai = this.ai(x); if (ai) { ai.seen.clear(); if (ai.push && !this.war.foe(x, ai.push.prey)) ai.endPush(); } } this.emit('pact', { a, b, kind: kind || 'enemy', by }); }
  /* 玩家提出要求；回傳 { ok, text } */
  ask(o, kind) {
    const f = Math.round(this.favor[o]), say = (ok, text) => ({ ok, text }); if (!this.open || this.fixed(0, o) || !this.alive(o)) return say(false, '這一局的隊伍是固定的');
    if (kind === 'enemy') { this.breakWith(o); return say(true, '已宣戰'); }
    if (kind === 'neutral') { if (this.stance(0, o) === 'ally') { this.set(0, o, 'neutral', 0); this.add(o, -20); return say(true, '同盟降為停戰'); } if (f < D.peace) return say(false, '拒絕停戰：好感度 ' + f + '，要 ' + D.peace); this.set(0, o, 'neutral', 0); return say(true, '同意停戰'); }
    if (f < D.ally) return say(false, '拒絕結盟：好感度 ' + f + '，要 ' + D.ally); if (!this.room(0, o)) return say(false, '不能跟所有人結盟，總要留一個對手'); this.set(0, o, 'ally', 0); return say(true, '同意結盟');
  }
  breakWith(o) { const was = this.stance(0, o); if (was === 'enemy') return; this.set(0, o, null, 0); this.favor[o] = was === 'ally' ? 0 : Math.min(this.favor[o], 15); if (was === 'ally') { for (let i = 1; i < this.favor.length; i++) if (i !== o) this.add(i, -D.shame); this.emit('betray', { by: 0, of: o }); } }
  answer(o, yes) { const k = this.offers[o]; delete this.offers[o]; if (!k) return; if (yes && (k !== 'ally' || this.room(0, o))) this.set(0, o, k, o); else { this.add(o, -6); this.cool['offer' + o] = this.time + D.offerRest * 2; } }

  /* ----- 盟友指令 ----- */
  order(o, what, target) {
    const ai = this.ai(o), key = what + o, say = (ok, text) => ({ ok, text }); if (!ai || !this.alive(o) || !this.w.friend(0, o)) return say(false, '只有盟友會聽你的'); const left = (this.cool[key] || 0) - this.time; if (left > 0) return say(false, '再等 ' + Math.ceil(left) + ' 秒');
    if (what === 'aid') { const q = ai.me.res, mine = this.eco.players[0].res, r = Object.keys(q).filter(k => q[k] >= D.aidMin).sort((a, b) => mine[a] - mine[b])[0]; if (!r) return say(false, '我們自己也很缺，幫不上忙'); q[r] -= D.aid; mine[r] += D.aid; if (!this.fixed(0, o)) this.add(o, -D.aidCost); this.cool[key] = this.time + D.rest.aid; this.emit('aid', { from: o, res: r, got: D.aid }); return say(true, '送來 ' + D.aid + ' ' + C.RESOURCES[r].name); }
    if (this.war.peace) return say(false, '和平條約期間不能出兵'); ai.sense(); const pop = ai.armyPop(ai.army); if (pop < D.minArmy) return say(false, '兵力不夠（' + pop + ' 人口），等我們多練一點');
    if (what === 'defend') { const h = this.tech.owned(0, 'hall')[0], p = h ? this.w.center(h) : this.w.starts[0]; if (ai.push) ai.endPush(); ai.duty = { x: p.x, y: p.y + 4, until: this.time + D.guard }; this.war.attackMove(o, ai.army.map(u => u.id), p.x, p.y + 4); this.cool[key] = this.time + D.rest.defend; return say(true, '派 ' + ai.army.length + ' 位去幫你守家'); }
    if (what === 'attack') { if (!this.war.foe(o, target) || !this.alive(target)) return say(false, '他們不是我們的敵人'); if (![...ai.foes, ...ai.ramparts].some(b => b.owner === target)) return say(false, '還不知道他們在哪裡，先派人偵察'); ai.duty = null; if (ai.push) ai.push = null; ai.startPush(target); this.cool[key] = this.time + D.rest.attack; return say(true, '出動 ' + ai.army.length + ' 位，往' + C.PEOPLES[this.eco.players[target].people].name + '進攻'); }
    return say(false, '');
  }

  /* ----- 每秒一次：好感度慢慢回到原點，太低會毀約，夠高會主動示好 ----- */
  tick() {
    this.time += DT; if (this.eco.ticks % C.RULES.tick) return;
    for (let o = 1; o < this.favor.length; o++) {
      if (!this.alive(o)) { delete this.offers[o]; continue; } if (this.fixed(0, o)) { this.favor[o] = 100; continue; } const s = this.stance(0, o), b = this.base[o], d = D.fade * (s === 'ally' ? 0.5 : 1); this.favor[o] += Math.max(-d, Math.min(d, b - this.favor[o])); if (!this.open) continue; const f = this.favor[o];
      if (s !== 'enemy') { const low = s === 'ally' ? D.leaveAlly : D.leavePeace; if (f < low) { this.set(0, o, s === 'ally' ? 'neutral' : null, o); if (s === 'ally') this.favor[o] = Math.max(f, D.leavePeace + 8); } else if (f < low + 8 && !this.warned[o]) { this.warned[o] = true; this.emit('sour', { from: o, stance: s }); } else if (f > low + 14) delete this.warned[o]; }
      const want = f >= D.ally && s !== 'ally' && this.room(0, o) ? 'ally' : f >= D.ally && s === 'enemy' ? 'neutral' : null; if (want && !this.offers[o] && !((this.cool['offer' + o] || 0) > this.time)) { this.offers[o] = want; this.cool['offer' + o] = this.time + D.offerRest; this.emit('offer', { from: o, kind: want }); } else if (this.offers[o] && f < D.ally - 8) delete this.offers[o];
    }
  }
  save() { return { time: this.time, favor: this.favor, offers: this.offers, cool: this.cool, warned: this.warned, pacts: [...this.w.pacts] }; }
  load(d) { if (!d) return; for (const k of ['time', 'favor', 'offers', 'cool', 'warned']) this[k] = d[k]; this.w.pacts = new Map(d.pacts); this.w.touch(); for (let o = 1; o < this.favor.length; o++) { const s = this.stance(0, o); root.PALETTE.kind[o] = s === 'enemy' ? 'foe' : s; } }
}
const api = { Diplomacy };
root.DIPLOMACY = api; if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
