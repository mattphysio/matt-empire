/* =====================================================================
 * 《麥特帝國》 save.js — 存檔與讀檔
 * 地形由種子重新生成，只存會變動的內容；飛行中的箭矢不保存。
 * 存在瀏覽器的 localStorage，同一時間保留一局。
 * ===================================================================== */
(function (root) {
'use strict';
const C = root.CONFIG || require('./config.js'), KEY = 'matt-empire-save', FORMAT = 1;
const AI_KEYS = ['rng', 'next', 'wave', 'restUntil', 'bell', 'lastThreat', 'scoutId', 'lostScout', 'rescout', 'duty', 'lastMove', 'lastField'];
/* 重複的數字壓成「值x次數」，迷霧資料可縮到很小 */
const pack = a => { const out = []; let v = a[0], n = 0; for (const x of a) { if (x === v) n++; else { out.push(n > 1 ? v + 'x' + n : v); v = x; n = 1; } } out.push(n > 1 ? v + 'x' + n : v); return out.join(','); };
const unpack = (s, a) => { let i = 0; for (const p of s.split(',')) { const [v, n] = p.split('x'), c = n ? +n : 1; a.fill(+v, i, i + c); i += c; } };
const clean = o => { const c = Object.assign({}, o); for (const k of ['rx', 'ry']) delete c[k]; return c; };

function snapshot(g) {
  const w = g.world, e = g.eco;
  return {
    format: FORMAT, version: C.VERSION, opt: g.opt, saved: Date.now(), camera: { x: g.camera.x, y: g.camera.y, z: g.camera.z }, groups: g.commander.groups, stats: g.stats,
    world: { rng: w.rng, beat: w.beat, nextId: w.nextId, nodes: [...w.nodes.values()].map(clean), units: [...w.units.values()].map(clean), buildings: [...w.buildings.values()], fogs: w.fogs.map(f => ({ state: pack(f.state), memory: pack(f.memory), ghosts: [...f.ghosts.values()].map(b => ({ id: b.id, type: b.type, owner: b.owner, x: b.x, y: b.y, size: b.size, era: b.era, strong: b.strong, progress: b.progress, hp: b.hp, maxHp: b.maxHp })) })) },
    eco: { time: e.time, ticks: e.ticks, players: e.players.map(p => { const c = Object.assign({}, p); delete c.cache; delete c.rates; delete c.bcache; return c; }) },
    war: { time: g.war.time, dead: g.war.dead },
    dip: g.dip && g.dip.save(),
    ai: g.rivals.map(a => { const o = {}; for (const k of AI_KEYS) if (a[k] !== undefined) o[k] = a[k]; o.seen = [...a.seen]; o.badSpots = [...a.badSpots]; o.goal = { name: a.goal.name, reserve: a.goal.reserve }; o.push = a.push ? Object.assign({}, a.push, { ids: [...a.push.ids] }) : null; return o; })
  };
}
/* 把資料套回一局剛建立好的遊戲 */
function restore(g, d) {
  const w = g.world, e = g.eco; w.rng = d.world.rng; w.beat = d.world.beat || 0; w.nextId = d.world.nextId;
  w.nodes.clear(); w.animals.clear(); w.kindAt.fill(0); w.units.clear(); w.buildings.clear(); w.nodeAt.fill(0); w.buildAt.fill(0);
  for (const n of d.world.nodes) { w.nodes.set(n.id, n); if (C.NODES[n.kind].animal) w.animals.set(n.id, n); else { const c = w.cell(n.x, n.y); w.nodeAt[c] = n.id; w.kindAt[c] = root.WORLD.KINDS.indexOf(n.kind) + 1; } }
  for (const u of d.world.units) w.units.set(u.id, u); for (const b of d.world.buildings) { w.buildings.set(b.id, b); for (const c of w.cellsOf(b)) w.buildAt[c] = b.id; }
  for (let c = 0; c < w.n; c++) w.refresh(c); w.touch(); d.world.fogs.forEach((f, i) => { unpack(f.state, w.fogs[i].state); unpack(f.memory, w.fogs[i].memory); w.fogs[i].ghosts = new Map(f.ghosts.map(b => [b.id, b])); });
  e.time = d.eco.time; e.ticks = d.eco.ticks; d.eco.players.forEach((p, i) => { const q = e.players[i]; for (const k of Object.keys(q)) delete q[k]; Object.assign(q, p); }); e.countPop();
  g.war.time = d.war.time; g.war.dead = d.war.dead.slice(); g.war.shots = []; g.war.volleys = []; g.war.effects = []; g.war.rebuild(); if (!g.war.peace) w.dropBarrier();
  d.ai.forEach((o, i) => { const a = g.rivals[i]; for (const k of AI_KEYS) if (o[k] !== undefined) a[k] = o[k]; a.seen = new Map(o.seen); a.badSpots = new Map(o.badSpots); a.goal = o.goal; a.push = o.push ? Object.assign({}, o.push, { ids: new Set(o.push.ids) }) : null; });
  if (g.dip) g.dip.load(d.dip); g.stats.length = 0; g.stats.push(...d.stats); g.commander.groups = d.groups || {}; g.camera.jump(d.camera.x, d.camera.y); g.camera.z = d.camera.z; return g;
}
function write(g) { if (!g || g.over) return false; try { localStorage.setItem(KEY, JSON.stringify(snapshot(g))); return true; } catch (err) { return false; } }
/* 舊版存檔只有 foes 與單一難度，換成新的對手格式 */
function upgrade(d) { const o = d && d.opt; if (o && o.foes && !o.rivals) { o.rivals = o.foes.map((people, i) => ({ people, team: i + 1, level: o.level || 'normal' })); o.limit = 0; delete o.foes; } return d; }
function read() { try { const d = upgrade(JSON.parse(localStorage.getItem(KEY))); return d && d.format === FORMAT && d.opt && C.PEOPLES[d.opt.people] ? d : null; } catch (err) { return null; } }
function clear() { try { localStorage.removeItem(KEY); } catch (err) { /* 無法使用儲存空間時略過 */ } }

const api = { snapshot, restore, write, read, clear };
root.SAVE = api; if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
