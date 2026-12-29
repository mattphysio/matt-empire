/* =====================================================================
 * 《麥特帝國》 main.js — 階段五：遊戲主迴圈、勝負判定與戰後統計
 * 依賴前面所有模組；介面由 ui.js 負責。
 * 模擬固定每秒 20 次；畫面依螢幕更新率繪製，並在兩次模擬之間內插，
 * 所以 60FPS 下單位移動是平滑的，也不影響模擬結果。
 * ===================================================================== */
(function (root) {
'use strict';
const C = root.CONFIG, STEP = 1 / C.RULES.tick;

class Game {
  /* opt = { people, rivals:[{ people, team, level }], size, start, pace, limit, seed }；玩家是第 0 隊，team 0＝盟友 */
  constructor(opt, canvas, minimap) {
    this.opt = opt; this.over = false; this.paused = false; this.speed = 1; this.acc = 0; this.alpha = 1;
    const list = [{ people: opt.people, team: 0 }, ...opt.rivals], teams = this.teams = list.map(p => p.team), players = list.map((p, i) => ({ people: p.people, allies: list.filter((q, j) => j !== i && q.team === p.team).map(q => q.people) }));
    root.PALETTE.assign(teams);
    this.world = new root.WORLD.World({ players, seats: root.WORLD.seating(teams, opt.layout ? opt.seed : undefined), teams, map: opt.map, sight: opt.sight, seed: opt.seed, size: C.RULES.maps[opt.size] });
    this.eco = new root.ECONOMY.Economy(this.world, { pace: opt.pace, stage: opt.stage, cap: opt.cap, treaty: opt.treaty, fort: opt.fort });
    const mul = C.RULES.startLevels[opt.start].mul; if (opt.stage !== 'powder') for (const p of this.eco.players) for (const r in p.res) p.res[r] = Math.round(p.res[r] * mul);
    this.war = new root.COMBAT.Combat(this.world, this.eco, { teams, treaty: opt.treaty });
    this.tech = new root.TECH.TechTree(this.world, this.eco);
    this.rivals = opt.rivals.map((r, i) => new root.AI.Opponent(this.world, this.eco, this.war, this.tech, i + 1, r.level));
    this.dip = new root.DIPLOMACY.Diplomacy(this.world, this.eco, this.war, this.tech, this.rivals, { open: opt.diplo === 'open', levels: opt.rivals.map(r => r.level) });
    this.camera = new root.WORLD.Camera(this.world, canvas); this.minimap = new root.WORLD.Minimap(this.world, minimap, this.camera, 0);
    this.renderer = new root.WORLD.Renderer(this.world, canvas, this.camera, 0);
    this.commander = new root.COMBAT.Commander(this.world, this.eco, this.war, this.tech, this.camera, 0);
    let drag = null; try { drag = localStorage.getItem('matt-empire-drag'); } catch (e) { /* 無法讀取就用預設 */ } const touch = root.matchMedia && root.matchMedia('(pointer: coarse)').matches; this.camera.mode = !touch && drag === 'box' ? 'box' : 'pan';
    const s = this.world.starts[0]; this.camera.jump(s.x, s.y + 1.5);
    this.stats = players.map(() => ({ kills: 0, lost: 0, razed: 0, trained: 0, built: 0, peak: 0, stages: [{ stage: this.eco.players[0].stage, time: 0 }], army: [], out: null }));
    this.record();
  }
  get time() { return this.eco.time; }

  /* ----- 戰後統計 ----- */
  record() {
    const S = this.stats, count = () => { for (let i = 0; i < S.length; i++) S[i].army.push([Math.round(this.time), this.armyValue(i)]); };
    this.war.on('death', d => { if (C.UNITS[d.unit.type].spawnOnly) return; S[d.unit.owner].lost++; if (d.owner !== undefined && d.owner !== d.unit.owner) S[d.owner].kills++; });
    this.war.on('razed', d => { if (d.owner !== undefined && d.owner !== d.building.owner) S[d.owner].razed++; });
    this.eco.on('trained', u => { S[u.owner].trained++; }); this.eco.on('built', b => { S[b.owner].built++; });
    this.tech.on('advanced', d => { S[d.owner].stages.push({ stage: d.stage, time: this.time }); });
    this.war.on('defeat', d => { S[d.owner].out = this.time; this.onDefeat(d); }); this.sample = count; count();
  }
  armyValue(o) { let v = 0; for (const u of this.world.units.values()) if (u.owner === o && this.war.soldier(u)) v += Object.values(C.UNITS[u.type].cost).reduce((a, b) => a + b, 0); this.stats[o].peak = Math.max(this.stats[o].peak, v); return v; }

  /* ----- 勝負：失去所有議事堂與軍事建築，或投降 ----- */
  onDefeat(d) {
    if (this.over) return;
    if (d.owner === 0) { this.finish(false, d.reason); return; }
    if (this.stats.every((s, i) => this.world.friend(0, i) || this.war.dead[i])) { this.finish(true, d.reason); return; }
    this.war.eliminate(d.owner); if (this.onRivalOut) this.onRivalOut(d);
  }
  /* 沒有議事堂、也沒有像樣兵力的電腦對手會投降 */
  checkSurrender() {
    for (const ai of this.rivals) { if (this.war.dead[ai.o]) continue; const hall = [...this.world.buildings.values()].some(b => b.owner === ai.o && b.type === 'hall' && b.progress === 1); if (!hall && this.armyValue(ai.o) < C.RULES.victory.surrender) this.war.surrender(ai.o); if (this.over) return; }
  }
  /* ----- 分數：限時對局與戰後統計共用 ----- */
  score(o) { const S = C.RULES.score, p = this.eco.players[o], sum = c => Object.values(c).reduce((a, b) => a + b, 0); let v = this.stats[o].kills * S.kill + C.STAGE_ORDER.indexOf(p.stage) * S.stage + p.techs.length * S.tech; if (this.war.dead[o]) return Math.round(this.stats[o].kills * S.kill); for (const u of this.world.units.values()) if (u.owner === o) v += sum(C.UNITS[u.type].cost) * S.army; for (const b of this.world.buildings.values()) if (b.owner === o && b.progress === 1) v += sum(C.BUILDINGS[b.type].cost) * S.building; return Math.round(v); }
  teamScore(t) { const L = this.teams.map((x, i) => i).filter(i => this.teams[i] === t); return Math.round(L.reduce((s, i) => s + this.score(i), 0) / L.length); }
  checkLimit() { if (!this.opt.limit || this.time < this.opt.limit + (this.opt.treaty || 0)) return; const mine = this.teamScore(0); this.finish([...new Set(this.teams)].every(t => t === 0 || this.teams.every((q, i) => q !== t || this.world.friend(0, i)) || this.teamScore(t) < mine), 'time'); }
  surrender() { if (!this.over) this.war.surrender(0); }
  finish(win, reason) { this.over = true; this.win = win; this.reason = reason; this.sample(); if (this.onEnd) this.onEnd(this); }

  /* ----- 模擬一步 ----- */
  tick() {
    for (const u of this.world.units.values()) { u.rx = u.x; u.ry = u.y; } for (const n of this.world.animals.values()) { n.rx = n.x; n.ry = n.y; }
    this.eco.tick(); this.war.tick(); this.tech.tick(); for (const ai of this.rivals) ai.tick(); this.dip.tick();
    if (this.eco.ticks % (C.RULES.tick * 2) === 0) this.checkSurrender(); if (!this.over && this.eco.ticks % 10 === 0) this.checkLimit(); if (this.eco.ticks % (C.RULES.tick * 10) === 0) this.sample();
  }
  /* 每個畫面呼叫一次；dt 為真實經過秒數 */
  frame(dt) {
    this.camera.tick(dt);
    /* 畫面持續偏慢就降低解析度，不來回切換 */
    if (!this.paused && dt < 0.5) { this.slow = (this.slow || 0) * 0.97 + dt * 0.03; if (this.slow > 0.03 && this.time > 5 && (this.eased || 0) < this.time - 6) { const R = this.renderer; if ((R.sharp || 2) > 1.1) { R.sharp = (R.sharp || 2) - 0.35; this.eased = this.time; } } }
    if (!this.paused && !this.over) { this.acc += Math.min(dt, 0.1) * this.speed; let n = 0; const limit = performance.now() + 28; while (this.acc >= STEP && !this.over) { this.acc -= STEP; this.tick(); if (++n > 12 || performance.now() > limit) { this.acc = Math.min(this.acc, STEP); break; } } }
    this.draw(dt);
  }
  /* 繪圖時暫時換成內插位置，畫完還原 */
  draw(dt) {
    const k = Math.min(1, this.acc / STEP), moved = [], shift = o => { if (o.rx === undefined || Math.abs(o.x - o.rx) + Math.abs(o.y - o.ry) > 1.5) return; moved.push(o, o.x, o.y); o.x = o.rx + (o.x - o.rx) * k; o.y = o.ry + (o.y - o.ry) * k; };
    this.world.units.forEach(shift); this.world.animals.forEach(shift); for (const s of this.war.shots) s.t += (k - 1) * STEP;
    this.renderer.draw({ selected: this.commander.sel, ghost: this.commander.ghost(), dt, over: r => { this.war.draw(r); this.commander.draw(r, dt); } });
    for (let i = 0; i < moved.length; i += 3) { moved[i].x = moved[i + 1]; moved[i].y = moved[i + 2]; } for (const s of this.war.shots) s.t -= (k - 1) * STEP;
  }
  dispose() { this.over = true; this.commander.dead = true; }
}

/* ---------- 啟動 ---------- */
let game = null, hud = null, last = 0, frames = 0, savedAt = 0;
/* 換新的畫布元素，順便移除上一局綁在上面的事件 */
function fresh(id) { const old = document.getElementById(id), n = old.cloneNode(false); old.replaceWith(n); return n; }
function start(opt, data) {
  if (game) game.dispose(); if (hud) hud.dispose();
  game = new Game(opt, fresh('cv'), fresh('mini')); if (data) root.SAVE.restore(game, data); savedAt = 0; hud = new root.UI.Hud(game, { onQuit: lobby, onSurrender: () => game.surrender() });
  game.onEnd = g => { root.SAVE.clear(); root.UI.report(g, { again: () => start(Object.assign({}, g.opt, { seed: Date.now() % 1e6, layout: 2 })), lobby }); }; game.onRivalOut = d => hud.rivalOut(d); root.GAME = game;
}
function resume() { const d = root.SAVE.read(); if (d) start(d.opt, d); }
function lobby() { if (game) { root.SAVE.write(game); game.dispose(); game = null; } if (hud) { hud.dispose(); hud = null; } root.UI.lobby(start, resume); }
function loop(now) {
  requestAnimationFrame(loop); const dt = Math.min(0.25, (now - last) / 1000 || 0); last = now; if (!game) return;
  game.frame(dt); if (hud && frames++ % 6 === 0) { hud.refresh(); game.minimap.draw(); }
  if (!game.paused && !game.over && now - savedAt > 20000) { if (savedAt) root.SAVE.write(game); savedAt = now; }   // 每 20 秒自動存檔
}
document.addEventListener('visibilitychange', () => { if (document.hidden && game && !game.over && hud) { root.SAVE.write(game); hud.pause(true); } });
root.addEventListener('pagehide', () => { if (game && !game.over) root.SAVE.write(game); });
const errors = C.validate(); if (errors.length) { document.body.textContent = 'config.js 有錯誤：' + errors.join('；'); } else { lobby(); requestAnimationFrame(loop); }
root.MAIN = { Game, start, lobby };
})(window);
