/* =====================================================================
 * 《麥特帝國》 config.js — 階段一：全部遊戲數據
 * 原創中世紀歷史 RTS。引擎只讀這個檔案，調平衡不必改程式。
 * 單位約定：時間＝秒、距離＝格、速度＝格/秒、加成＝倍率(mul)或加值(add)
 * 民族設計取材自史實；數值為遊戲平衡用，並非史料。
 * ===================================================================== */
(function (root) {
'use strict';

const VERSION = 9;

/* ---------- 1. 資源 ---------- */
const RESOURCES = {
  grain:  { name: '糧食', color: '#d9a93a', shape: 'sheaf',  use: '人口、訓練與行軍補給' },
  timber: { name: '木材', color: '#8a5a32', shape: 'log',    use: '建築、弓矢與器械' },
  iron:   { name: '鐵',   color: '#7d8b96', shape: 'ingot',  use: '兵器、甲冑與鍛造' },
  silver: { name: '銀',   color: '#cfd6dc', shape: 'coin',   use: '制度、研究與精銳' }
};
/* 採集點：rate＝一位農民每秒採集量；drop＝可交貨的建築
 * animal＝會走動的動物，要先獵殺：hp 生命、flee 受驚距離(0＝不逃)、speed 逃跑速度 */
const NODES = {
  orchard: { name: '果園',   res: 'grain',  amount: 280, rate: 0.62, drop: ['hall', 'granary'],    color: '#5f8f3e' },
  game:    { name: '鹿群',   res: 'grain',  amount: 160, rate: 0.74, drop: ['hall', 'granary'],    color: '#9a6b3f', animal: { hp: 9, flee: 2.6, speed: 1.9 } },
  flock:   { name: '山羊群', res: 'grain',  amount: 110, rate: 0.66, drop: ['hall', 'granary'],    color: '#e6dfcf', animal: { hp: 5, flee: 0, speed: 0.5 } },
  field:   { name: '田地',   res: 'grain',  amount: 260, rate: 0.50, drop: ['hall', 'granary'],    color: '#c9ab54' },
  forest:  { name: '林木',   res: 'timber', amount: 120, rate: 0.58, drop: ['hall', 'lumberyard'], color: '#33582f' },
  ironbed: { name: '鐵礦脈', res: 'iron',   amount: 600, rate: 0.46, drop: ['hall', 'minehouse'],  color: '#66727c' },
  silvein: { name: '銀礦脈', res: 'silver', amount: 520, rate: 0.40, drop: ['hall', 'minehouse'],  color: '#aeb9c2' }
};

/* ---------- 2. 發展階段 ---------- */
/* needs：升到此階段前，要先完成幾座「前一階段開放」的建築 */
const STAGE_ORDER = ['hamlet', 'town', 'city', 'realm', 'powder'];
const STAGES = {
  hamlet: { name: '聚落', cost: {},                                       time: 0,   needs: 0, hallHp: 1.00, wallHp: 1.0, badge: 1 },
  town:   { name: '市鎮', cost: { grain: 380, timber: 140 },              time: 70,  needs: 2, hallHp: 1.15, wallHp: 1.5, badge: 2 },
  city:   { name: '城邦', cost: { grain: 620, iron: 220, silver: 160 },   time: 95,  needs: 2, hallHp: 1.35, wallHp: 3.2, badge: 3 },
  realm:  { name: '王國', cost: { grain: 900, iron: 380, silver: 520 },   time: 125, needs: 2, hallHp: 1.60, wallHp: 4.0, badge: 4 },
  powder: { name: '火器', cost: { grain: 1100, iron: 620, silver: 700 },  time: 145, needs: 0, hallHp: 1.85, wallHp: 5.0, badge: 5 }
};

/* ---------- 3. 相剋 ---------- */
/* 傷害＝攻擊 × (1 + 額外傷害%) × 100 / (100 + 對應護甲)；再低也有 minDamage */
const COMBAT = { minDamage: 1, armorBase: 100, highGround: 1.15, lowGround: 0.90, flank: 1.20 };
const CLASSES = {
  worker: '平民', blade: '刀盾步兵', spear: '長矛步兵', archer: '弓弩', javelin: '標槍',
  lightcav: '輕騎', heavycav: '重騎', siege: '器械', building: '建築', wall: '城牆'
};
/* 額外傷害矩陣：BONUS[攻擊方類別][目標類別]＝百分比；沒列出＝0 */
const BONUS = {
  worker:   { building: -40, wall: -60 },
  blade:    { spear: 45, siege: 60, building: 10, wall: -40 },
  spear:    { lightcav: 90, heavycav: 130, siege: 20, building: -35, wall: -65 },
  archer:   { blade: 60, spear: 60, heavycav: -25, siege: -50, building: -75, wall: -90 },
  javelin:  { archer: 110, lightcav: 15, blade: -30, heavycav: -40, siege: -50, building: -75, wall: -90 },
  lightcav: { archer: 40, javelin: 45, worker: 30, siege: 50, spear: -20, building: -50, wall: -75 },
  heavycav: { archer: 45, javelin: 55, blade: 60, siege: 50, spear: -25, building: -30, wall: -60 },
  siege:    {},
  building: { siege: -60 }
};

/* ---------- 4. 兵種 ---------- */
/* armor＝近戰護甲、guard＝遠程護甲；hit：melee 或 missile
 * vs：該兵種自己的額外傷害%，會與 BONUS 相加；look：純幾何繪圖參數 */
const UNITS = {
  peasant:   { name: '農民',     cls: 'worker',   at: 'hall',      stage: 'hamlet', cost: { grain: 50 },                          time: 19, pop: 1, hp: 32,  atk: 3,  hit: 'melee',   reload: 1.8, range: 0.8, armor: 0,  guard: 0,  speed: 1.10, sight: 5, carry: 12, desc: '採集、建造、修理。',               look: { body: 'circle', size: 0.30, weapon: 'tool',     mark: 'straw' } },
  swordsman: { name: '刀盾兵',   cls: 'blade',    at: 'barracks',  stage: 'hamlet', cost: { grain: 55, iron: 20 },               time: 20, pop: 1, hp: 66,  atk: 8,  hit: 'melee',   reload: 1.8, range: 0.8, armor: 12, guard: 10, speed: 1.05, sight: 5, desc: '均衡的前排，壓制長矛並拆毀器械。', look: { body: 'square', size: 0.33, weapon: 'sword',    mark: 'roundShield' } },
  spearman:  { name: '長矛兵',   cls: 'spear',    at: 'barracks',  stage: 'town',   cost: { grain: 40, timber: 25 },             time: 18, pop: 1, hp: 60,  atk: 6,  hit: 'melee',   reload: 2.2, range: 1.3, armor: 5,  guard: 5,  speed: 1.05, sight: 5, desc: '便宜，專門克制騎兵。',             look: { body: 'triangle', size: 0.33, weapon: 'pike',   mark: 'band' } },
  archer:    { name: '弓手',     cls: 'archer',   at: 'range',     stage: 'town',   cost: { timber: 35, silver: 30 },            time: 25, pop: 1, hp: 38,  atk: 7,  hit: 'missile', reload: 2.1, range: 5.0, armor: 0,  guard: 0,  speed: 1.10, sight: 7, projectile: 9, desc: '遠程輸出，怕標槍與騎兵貼近。', look: { body: 'diamond', size: 0.31, weapon: 'bow',     mark: 'quiver' } },
  javelineer:{ name: '標槍手',   cls: 'javelin',  at: 'range',     stage: 'town',   cost: { grain: 35, timber: 30 },             time: 20, pop: 1, hp: 44,  atk: 5,  hit: 'missile', reload: 2.4, range: 4.2, armor: 0,  guard: 45, speed: 1.12, sight: 6, projectile: 8, desc: '擋得住箭雨，專門克制弓弩。',   look: { body: 'diamond', size: 0.31, weapon: 'javelin', mark: 'smallShield' } },
  outrider:  { name: '哨騎',     cls: 'lightcav', at: 'stable',    stage: 'hamlet', cost: { grain: 85 },                         time: 24, pop: 1, hp: 72,  atk: 6,  hit: 'melee',   reload: 1.9, range: 0.9, armor: 0,  guard: 20, speed: 1.75, sight: 9, desc: '偵察、襲擾農民與弓手。',           look: { body: 'horse', size: 0.40, weapon: 'sabre',     mark: 'pennon' } },
  lancer:    { name: '重騎兵',   cls: 'heavycav', at: 'stable',    stage: 'city',   cost: { grain: 70, iron: 45, silver: 40 },   time: 32, pop: 2, hp: 135, atk: 13, hit: 'melee',   reload: 1.9, range: 1.0, armor: 25, guard: 30, speed: 1.50, sight: 6, desc: '衝擊主力，避開長矛陣。',           look: { body: 'horse', size: 0.46, weapon: 'lance',     mark: 'barding' } },
  ram:       { name: '衝撞車',   cls: 'siege',    at: 'workshop',  stage: 'city',   cost: { timber: 170, iron: 60 },             time: 38, pop: 3, hp: 210, atk: 24, hit: 'melee',   reload: 4.5, range: 0.9, armor: -20, guard: 400, speed: 0.62, sight: 4, vs: { building: 420, wall: 320, blade: -80, spear: -80, archer: -80, javelin: -80, lightcav: -80, heavycav: -80, worker: -80 }, desc: '不怕箭，專拆建築；怕步兵近身。', look: { body: 'wagon', size: 0.60, weapon: 'log', mark: 'roof' } },
  trebuchet: { name: '拋石機',   cls: 'siege',    at: 'workshop',  stage: 'realm',  cost: { timber: 200, iron: 80, silver: 160 },time: 55, pop: 4, hp: 130, atk: 60, hit: 'missile', reload: 8.0, range: 11,  armor: 0,  guard: 150, speed: 0.50, sight: 8, projectile: 6, splash: 0.9, minRange: 4, vs: { building: 1100, wall: 900 }, desc: '射程最遠的攻城器械，近距離無法還手。', look: { body: 'frame', size: 0.72, weapon: 'arm', mark: 'counterweight' } },

  /* 火器時期：穿甲強、裝填慢，怕騎兵貼近 */
  gunner:    { name: '火銃兵',   cls: 'archer',   at: 'range',     stage: 'powder', cost: { grain: 50, iron: 35, silver: 40 },   time: 28, pop: 1, hp: 52,  atk: 25, hit: 'missile', reload: 4.4, range: 5.6, pierce: 0.6, armor: 5, guard: 5, speed: 1.02, sight: 7, projectile: 22, vs: { blade: -25, spear: -25, heavycav: 45, lightcav: 15 }, desc: '一發很重、能打穿重甲，但裝填慢，怕騎兵貼近。', look: { body: 'diamond', size: 0.32, weapon: 'gun', mark: 'quiver' } },
  fieldgun:  { name: '野戰砲',   cls: 'siege',    at: 'workshop',  stage: 'powder', cost: { timber: 120, iron: 180, silver: 180 }, time: 52, pop: 4, hp: 150, atk: 62, hit: 'missile', reload: 6.5, range: 9.0, pierce: 0.5, armor: 0, guard: 120, speed: 0.62, sight: 9, projectile: 17, splash: 0.7, minRange: 2, vs: { building: 640, wall: 1100 }, desc: '平射的火砲，打城牆、建築和密集的隊伍都很痛。', look: { body: 'wagon', size: 0.60, weapon: 'barrel', mark: 'roof' } },

  /* 民族精銳：在要塞訓練 */
  shenbi:    { name: '神臂弓手',   people: 'song',     cls: 'archer',   at: 'fortress', stage: 'city', cost: { timber: 45, iron: 25, silver: 35 }, time: 24, pop: 1, hp: 52,  atk: 21, hit: 'missile', reload: 3.4, range: 5.8, armor: 5,  guard: 10, speed: 0.95, sight: 7, projectile: 12, pierce: 0.5, vs: { heavycav: 45 }, desc: '踏張強弩。箭矢無視一半護甲，但上弦慢。', look: { body: 'diamond', size: 0.34, weapon: 'crossbow', mark: 'cap' } },
  keshig:    { name: '怯薛騎',     people: 'mongol',   cls: 'lightcav', at: 'fortress', stage: 'city', cost: { grain: 75, iron: 25, silver: 45 },  time: 27, pop: 2, hp: 118, atk: 13, hit: 'melee',   reload: 1.6, range: 1.0, armor: 12, guard: 28, speed: 1.72, sight: 8, onKill: { heal: 14 }, desc: '大汗的輪值親軍。擊倒敵人後回復生命。', look: { body: 'horse', size: 0.44, weapon: 'sabre', mark: 'plume' } },
  sohei:     { name: '薙刀僧兵',   people: 'kamakura', cls: 'spear',    at: 'fortress', stage: 'city', cost: { grain: 60, iron: 30, silver: 20 },  time: 22, pop: 1, hp: 82,  atk: 10, hit: 'melee',   reload: 1.9, range: 1.4, armor: 12, guard: 12, speed: 1.15, sight: 5, sweep: 0.35, vs: { blade: 15 }, desc: '寺院武裝僧。揮掃時波及旁邊的敵人。', look: { body: 'triangle', size: 0.36, weapon: 'glaive', mark: 'cowl' } },
  halqa:     { name: '哈勒卡騎兵', people: 'mamluk',   cls: 'heavycav', at: 'fortress', stage: 'city', cost: { grain: 50, iron: 40, silver: 58 },  time: 26, pop: 2, hp: 146, atk: 15, hit: 'melee',   reload: 1.7, range: 1.1, armor: 28, guard: 30, speed: 1.55, sight: 7, veteranStart: 1, desc: '久經操練的騎兵，一出場就是老兵。', look: { body: 'horse', size: 0.46, weapon: 'lance', mark: 'crescentShield' } },
  pavisier:  { name: '大盾弩手',   people: 'venice',   cls: 'archer',   at: 'fortress', stage: 'city', cost: { timber: 50, iron: 25, silver: 45 }, time: 27, pop: 1, hp: 64,  atk: 13, hit: 'missile', reload: 2.9, range: 5.2, armor: 5,  guard: 70, speed: 0.88, sight: 6, projectile: 11, brace: { after: 2.5, guard: 50 }, desc: '停下 2.5 秒後立起大盾，更擋得住箭。', look: { body: 'diamond', size: 0.35, weapon: 'crossbow', mark: 'pavise' } },
  farari:    { name: '法拉里騎將', people: 'mali',     cls: 'heavycav', at: 'fortress', stage: 'city', cost: { grain: 80, iron: 30, silver: 60 },  time: 30, pop: 2, hp: 152, atk: 14, hit: 'melee',   reload: 1.9, range: 1.0, armor: 18, guard: 34, speed: 1.48, sight: 7, aura: { radius: 4, stat: 'atk', mul: 1.08, cls: ['blade', 'spear', 'archer', 'javelin'] }, desc: '統兵騎將，提升附近步兵的攻擊。', look: { body: 'horse', size: 0.47, weapon: 'lance', mark: 'quilted' } },
  shenbu:    { name: '神步軍',     people: 'goryeo',   cls: 'spear',    at: 'fortress', stage: 'city', cost: { grain: 55, timber: 20, iron: 25 }, time: 21, pop: 1, hp: 80,  atk: 9,  hit: 'melee',   reload: 2.0, range: 1.3, armor: 10, guard: 30, speed: 1.08, sight: 5, vs: { heavycav: 30 }, desc: '別武班的步兵，擋箭能力好，專門對付騎兵。', look: { body: 'triangle', size: 0.35, weapon: 'pike', mark: 'roundShield' } },
  shengyi:   { name: '聖翊軍',     people: 'daiviet',  cls: 'blade',    at: 'fortress', stage: 'city', cost: { grain: 60, iron: 25, silver: 20 },  time: 20, pop: 1, hp: 72,  atk: 11, hit: 'melee',   reload: 1.6, range: 0.9, armor: 8,  guard: 18, speed: 1.28, sight: 7, desc: '腳程快的禁軍，適合繞道偷襲。', look: { body: 'square', size: 0.34, weapon: 'sword', mark: 'band' } },
  warbeast:  { name: '吳哥戰象',   people: 'angkor',   cls: 'heavycav', at: 'fortress', stage: 'city', cost: { grain: 130, iron: 35, silver: 60 }, time: 38, pop: 3, hp: 310, atk: 19, hit: 'melee',   reload: 2.4, range: 1.1, armor: 15, guard: 12, speed: 0.98, sight: 6, sweep: 0.3, vs: { building: 70, wall: 60 }, desc: '衝散人群、撞毀建築。走得慢，最怕長矛陣。', look: { body: 'horse', size: 0.62, weapon: 'none', mark: 'elephant' } },
  druzhina:  { name: '親兵隊',     people: 'novgorod', cls: 'heavycav', at: 'fortress', stage: 'city', cost: { grain: 70, iron: 50, silver: 40 },  time: 29, pop: 2, hp: 142, atk: 14, hit: 'melee',   reload: 1.8, range: 1.0, armor: 34, guard: 28, speed: 1.42, sight: 6, vs: { blade: 20 }, desc: '王公的重裝親兵，近戰護甲很厚。', look: { body: 'horse', size: 0.46, weapon: 'sabre', mark: 'barding' } },
  velai:     { name: '誓命衛士',   people: 'chola',    cls: 'blade',    at: 'fortress', stage: 'city', cost: { grain: 65, iron: 30, silver: 25 },  time: 22, pop: 1, hp: 88,  atk: 11, hit: 'melee',   reload: 1.8, range: 0.9, armor: 14, guard: 12, speed: 1.08, sight: 5, fury: { below: 0.5, atk: 1.4 }, desc: '立誓護主的衛士。生命低於一半時，攻擊 +40%。', look: { body: 'square', size: 0.35, weapon: 'sword', mark: 'roundShield' } },
  halberd:   { name: '山邦戟兵',   people: 'swiss',    cls: 'spear',    at: 'fortress', stage: 'city', cost: { grain: 60, iron: 35, silver: 10 },  time: 22, pop: 1, hp: 80,  atk: 13, hit: 'melee',   reload: 2.4, range: 1.4, armor: 16, guard: 6,  speed: 1.02, sight: 5, vs: { blade: 20 }, desc: '重擊沉、出手慢，跟長矛兵站在一起最強。', look: { body: 'triangle', size: 0.36, weapon: 'glaive', mark: 'helm' } }
};
/* 只由民族機制產生、不能訓練的特殊單位 */
Object.assign(UNITS, {
  tradecart:  { name: '貿易車',   cls: 'worker', at: 'market', stage: 'town', cost: { timber: 60, silver: 40 }, time: 24, pop: 1, hp: 70, atk: 0, hit: 'melee', reload: 9, range: 0.8, armor: 0, guard: 10, speed: 1.15, sight: 4, desc: '自動往返你的市場和盟國，每到一次雙方都得銀，路越遠賺越多。', look: { body: 'horse', size: 0.42, weapon: 'none', mark: 'pack' } },
  caravan:    { name: '鹽道商隊', cls: 'worker', at: 'hall', stage: 'hamlet', spawnOnly: true, cost: { silver: 35 }, time: 1, pop: 0, hp: 60,  atk: 0, hit: 'melee', reload: 9, range: 0.8, armor: 0, guard: 0, speed: 0.95, sight: 5, desc: '自動走向議事堂，抵達得銀；途中被劫，銀歸劫掠者。', look: { body: 'horse', size: 0.42, weapon: 'none', mark: 'pack' } },
  campwagon:  { name: '營帳車',   cls: 'worker', at: 'hall', stage: 'hamlet', spawnOnly: true, cost: { timber: 60 }, time: 1, pop: 0, hp: 240, atk: 0, hit: 'melee', reload: 9, range: 0.8, armor: 0, guard: 60, speed: 0.90, sight: 4, desc: '打包好的營帳。選「紮營」後點新位置。', look: { body: 'horse', size: 0.5, weapon: 'none', mark: 'yurt' } }
});
/* 老兵制度：擊倒數達標即升級，所有兵種通用 */
const VETERAN = [
  { name: '新兵', kills: 0, hp: 1.00, atk: 1.00 },
  { name: '老兵', kills: 3, hp: 1.10, atk: 1.08 },
  { name: '宿將', kills: 8, hp: 1.20, atk: 1.16 }
];

/* ---------- 5. 建築 ---------- */
/* size＝邊長(格)；drop＝可交付資源；shoot＝會自動射擊 */
const BUILDINGS = {
  hall:       { name: '議事堂', cls: 'building', stage: 'city',   cost: { timber: 320, iron: 180, silver: 120 }, time: 130, size: 4, hp: 2200, armor: 30, guard: 300, sight: 9, pop: 10, drop: ['grain', 'timber', 'iron', 'silver'], garrison: 15, shoot: { atk: 7, range: 6.5, reload: 2.0 }, start: true, desc: '聚落核心：訓練農民、推進階段、收納所有資源。', look: { shape: 'octagon', roof: 'tiered', color: '#a9805a' } },
  house:      { name: '民居',   cls: 'building', stage: 'hamlet', cost: { timber: 30 },                         time: 20,  size: 2, hp: 420,  armor: 0,  guard: 200, sight: 3, pop: 6,  desc: '提高人口上限。',                     look: { shape: 'square', roof: 'gable', color: '#b98f62' } },
  lumberyard: { name: '伐木場', cls: 'building', stage: 'hamlet', cost: { timber: 80 },                         time: 26,  size: 2, hp: 520,  armor: 0,  guard: 200, sight: 5, pop: 0,  drop: ['timber'], desc: '就近收木材，研究伐木技術。', look: { shape: 'square', roof: 'open', color: '#8c623a' } },
  granary:    { name: '糧倉',   cls: 'building', stage: 'hamlet', cost: { timber: 80 },                         time: 26,  size: 2, hp: 520,  armor: 0,  guard: 200, sight: 5, pop: 0,  drop: ['grain'],  desc: '就近收糧食，研究農耕技術。', look: { shape: 'circle', roof: 'cone', color: '#c8a45a' } },
  field:      { name: '田地',   cls: 'building', stage: 'hamlet', cost: { timber: 55 },                         time: 14,  size: 2, hp: 180,  armor: 0,  guard: 0,   sight: 1, pop: 0,  node: 'field', walkable: true, workers: 2, needs: ['granary'], desc: '會耗盡地力的糧食來源，每塊最多 2 位農民。可花木材重播，或休耕慢慢恢復。', look: { shape: 'square', roof: 'none', color: '#c9ab54' } },
  minehouse:  { name: '礦場',   cls: 'building', stage: 'hamlet', cost: { timber: 90 },                         time: 26,  size: 2, hp: 520,  armor: 0,  guard: 200, sight: 5, pop: 0,  drop: ['iron', 'silver'], desc: '就近收鐵與銀，研究採礦技術。', look: { shape: 'hexagon', roof: 'shaft', color: '#7c7f82' } },
  barracks:   { name: '步兵營', cls: 'building', stage: 'hamlet', cost: { timber: 150 },                        time: 40,  size: 3, hp: 1050, armor: 10, guard: 250, sight: 6, pop: 0,  desc: '訓練刀盾兵與長矛兵。',              look: { shape: 'square', roof: 'gable', color: '#96664a' } },
  range:      { name: '弓射場', cls: 'building', stage: 'town',   cost: { timber: 160 },                        time: 40,  size: 3, hp: 980,  armor: 5,  guard: 250, sight: 6, pop: 0,  needs: ['barracks'], desc: '訓練弓手與標槍手。', look: { shape: 'square', roof: 'open', color: '#7f8a4c' } },
  stable:     { name: '馬場',   cls: 'building', stage: 'hamlet', cost: { timber: 165 },                        time: 42,  size: 3, hp: 1000, armor: 5,  guard: 250, sight: 6, pop: 0,  needs: ['barracks'], desc: '訓練哨騎與重騎兵。', look: { shape: 'square', roof: 'long', color: '#a3784f' } },
  smithy:     { name: '鐵匠鋪', cls: 'building', stage: 'town',   cost: { timber: 120, iron: 40 },              time: 38,  size: 3, hp: 980,  armor: 10, guard: 250, sight: 5, pop: 0,  desc: '研究兵器與甲冑。',                  look: { shape: 'square', roof: 'chimney', color: '#6f6660' } },
  market:     { name: '市場',   cls: 'building', stage: 'town',   cost: { timber: 140 },                        time: 36,  size: 3, hp: 900,  armor: 5,  guard: 250, sight: 5, pop: 0,  desc: '交換資源、進貢給別國，並訓練往返盟國賺銀的貿易車。', look: { shape: 'square', roof: 'open', color: '#b98a4a' } },
  workshop:   { name: '匠作坊', cls: 'building', stage: 'city',   cost: { timber: 190, iron: 70 },              time: 48,  size: 3, hp: 1050, armor: 10, guard: 250, sight: 5, pop: 0,  needs: ['smithy'], desc: '製造衝撞車與拋石機。', look: { shape: 'square', roof: 'crane', color: '#84704f' } },
  tower:      { name: '箭樓',   cls: 'building', stage: 'town',   cost: { timber: 60, iron: 90 },               time: 55,  size: 2, hp: 950,  armor: 20, guard: 350, sight: 9, pop: 0,  garrison: 5, shoot: { atk: 7, range: 7.0, reload: 2.0 }, desc: '自動射擊，可駐紮 5 人，駐得越多箭越多。', look: { shape: 'square', roof: 'battlement', color: '#8f8c80' } },
  wall:       { name: '城牆',   cls: 'wall', stage: 'hamlet', cost: { timber: 6 },                          time: 5,   size: 1, hp: 300,  armor: 45, guard: 500, sight: 1, pop: 0,  desc: '先點起點、再點終點，會連成一線。一開始是木柵，到城邦時期自動變成石牆。', look: { shape: 'square', roof: 'battlement', color: '#8f8c80' } },
  gate:       { name: '城門',   cls: 'wall', stage: 'hamlet', cost: { timber: 45 },                         time: 18,  size: 2, hp: 700,  armor: 45, guard: 500, sight: 3, pop: 0,  desc: '自己人和盟友可以通過，敵人過不來。可以直接蓋在自己的城牆上。', look: { shape: 'square', roof: 'battlement', color: '#8f8c80' } },
  fortress:   { name: '要塞',   cls: 'building', stage: 'city',   cost: { timber: 150, iron: 340, silver: 140 },time: 150, size: 4, hp: 3600, armor: 60, guard: 500, sight: 10, pop: 15, garrison: 20, shoot: { atk: 14, range: 8.0, reload: 1.8 }, desc: '最強防禦工事，訓練民族精銳、研究民族制度。', look: { shape: 'cross', roof: 'battlement', color: '#8b8a82' } }
};

/* ---------- 6. 修正器 ---------- */
/* { on, ids|cls|'*', stat, op, v }；v 可為數字，或 {hamlet,town,city,realm} 隨階段變化
 * on：unit 兵種、building 建築、gather 採集(ids＝NODES)、tech 研究、stage 升級
 * stat 'cost' 可加 res 指定資源；'time' 為訓練/建造/研究秒數 */
const M = (on, who, stat, op, v, extra) => Object.assign({ on, stat, op, v }, who === '*' ? { all: true } : who, extra || {});
const ids = (...a) => ({ ids: a }), cls = (...a) => ({ cls: a });

/* ---------- 7. 科技 ---------- */
const TECHS = {
  crosscut:    { name: '雙人大鋸', at: 'lumberyard', stage: 'town',  cost: { grain: 90, timber: 60 },              time: 30, effects: [M('gather', ids('forest'), 'rate', 'mul', 1.18)], desc: '伐木 +18%' },
  sawmill:     { name: '水力鋸坊', at: 'lumberyard', stage: 'city',  cost: { grain: 160, iron: 110 },              time: 45, requires: ['crosscut'], effects: [M('gather', ids('forest'), 'rate', 'mul', 1.18)], desc: '伐木再 +18%' },
  rotation:    { name: '輪作',     at: 'granary',    stage: 'town',  cost: { grain: 80, timber: 90 },              time: 30, effects: [M('gather', ids('field'), 'rate', 'mul', 1.15)], desc: '田地產量 +15%' },
  irrigation:  { name: '灌溉渠',   at: 'granary',    stage: 'city',  cost: { timber: 170, silver: 90 },            time: 45, requires: ['rotation'], effects: [M('gather', ids('field'), 'rate', 'mul', 1.15)], desc: '田地產量再 +15%' },
  shafts:      { name: '豎井',     at: 'minehouse',  stage: 'town',  cost: { grain: 90, timber: 80 },              time: 32, effects: [M('gather', ids('ironbed', 'silvein'), 'rate', 'mul', 1.15)], desc: '採礦 +15%' },
  drainage:    { name: '排水坑道', at: 'minehouse',  stage: 'city',  cost: { grain: 180, timber: 140 },            time: 48, requires: ['shafts'], effects: [M('gather', ids('ironbed', 'silvein'), 'rate', 'mul', 1.15)], desc: '採礦再 +15%' },
  handcart:    { name: '獨輪車',   at: 'hall',       stage: 'town',  cost: { grain: 130, timber: 70 },             time: 48, effects: [M('unit', ids('peasant'), 'carry', 'add', 6), M('unit', ids('peasant'), 'speed', 'mul', 1.08)], desc: '農民多背 6、移動 +8%' },
  tempering:   { name: '淬火',     at: 'smithy',     stage: 'town',  cost: { grain: 110, iron: 60 },               time: 38, effects: [M('unit', cls('blade', 'spear', 'lightcav', 'heavycav'), 'atk', 'add', 1)], desc: '近戰攻擊 +1' },
  patternweld: { name: '花紋鋼',   at: 'smithy',     stage: 'city',  cost: { grain: 180, iron: 150 },              time: 55, requires: ['tempering'], effects: [M('unit', cls('blade', 'spear', 'lightcav', 'heavycav'), 'atk', 'add', 2)], desc: '近戰攻擊再 +2' },
  fletching:   { name: '鵰翎箭',   at: 'smithy',     stage: 'town',  cost: { timber: 90, silver: 50 },             time: 36, effects: [M('unit', cls('archer', 'javelin'), 'atk', 'add', 1), M('building', ids('hall', 'tower', 'fortress'), 'shot', 'add', 1)], desc: '遠程與建築箭矢攻擊 +1' },
  bodkin:      { name: '破甲錐',   at: 'smithy',     stage: 'city',  cost: { timber: 140, iron: 110 },             time: 52, requires: ['fletching'], effects: [M('unit', cls('archer', 'javelin'), 'atk', 'add', 1), M('unit', cls('archer'), 'range', 'add', 0.4), M('building', ids('hall', 'tower', 'fortress'), 'shot', 'add', 1)], desc: '遠程與建築箭矢攻擊再 +1、弓弩射程 +0.4' },
  gambeson:    { name: '絮甲',     at: 'smithy',     stage: 'town',  cost: { grain: 100, silver: 40 },             time: 36, effects: [M('unit', cls('blade', 'spear', 'archer', 'javelin'), 'guard', 'add', 12)], desc: '步兵與弓弩遠程護甲 +12' },
  lamellar:    { name: '札甲',     at: 'smithy',     stage: 'city',  cost: { grain: 170, iron: 160 },              time: 55, requires: ['gambeson'], effects: [M('unit', cls('blade', 'spear', 'archer', 'javelin'), 'armor', 'add', 14)], desc: '步兵與弓弩近戰護甲 +14' },
  horsearmor:  { name: '馬鎧',     at: 'smithy',     stage: 'city',  cost: { grain: 160, iron: 170 },              time: 55, effects: [M('unit', cls('lightcav', 'heavycav'), 'armor', 'add', 12), M('unit', cls('lightcav', 'heavycav'), 'guard', 'add', 12)], desc: '騎兵兩種護甲 +12' },
  remounts:    { name: '備馬',     at: 'stable',     stage: 'town',  cost: { grain: 180, silver: 60 },             time: 42, effects: [M('unit', cls('lightcav', 'heavycav'), 'speed', 'mul', 1.08)], desc: '騎兵移動 +8%' },
  drill:       { name: '操典',     at: 'barracks',   stage: 'town',  cost: { grain: 120, silver: 60 },             time: 40, effects: [M('unit', cls('blade', 'spear'), 'speed', 'mul', 1.08)], desc: '步兵移動 +8%' },
  masonry:     { name: '灰漿砌石', at: 'fortress',   stage: 'city',  cost: { timber: 150, iron: 120 },             time: 50, effects: [M('building', '*', 'hp', 'mul', 1.15)], desc: '建築生命 +15%' },
  coinage:     { name: '錢莊',     at: 'market',     stage: 'city',  cost: { grain: 160, silver: 160 },            time: 48, effects: [M('unit', ids('tradecart'), 'speed', 'mul', 1.12)], desc: '進貢稅從 20% 降到 5%，貿易車快 12%' },
  geometry:    { name: '測距術',   at: 'workshop',   stage: 'realm', cost: { iron: 180, silver: 220 },             time: 60, effects: [M('unit', ids('trebuchet'), 'range', 'add', 1.5), M('unit', cls('siege'), 'hp', 'mul', 1.15)], desc: '拋石機射程 +1.5、器械生命 +15%' },

  /* 民族制度：每族兩項，在要塞研究 */
  jiaozi:      { name: '交子',         people: 'song',     at: 'fortress', stage: 'city',  cost: { grain: 260, timber: 180 },  time: 50, effects: [M('tech', '*', 'cost', 'mul', 0.80, { res: 'silver' })], desc: '研究的銀花費 −20%' },
  bingxiang:   { name: '武經總要',     people: 'song',     at: 'fortress', stage: 'realm', cost: { iron: 240, silver: 320 },   time: 65, effects: [M('unit', ids('shenbi'), 'reload', 'mul', 0.85), M('unit', ids('trebuchet'), 'reload', 'mul', 0.85)], desc: '神臂弓手與拋石機裝填快 15%' },
  yam:         { name: '站赤驛傳',     people: 'mongol',   at: 'fortress', stage: 'city',  cost: { grain: 280, silver: 120 },  time: 48, effects: [M('unit', cls('lightcav', 'heavycav'), 'time', 'mul', 0.80), M('unit', cls('lightcav', 'heavycav'), 'sight', 'add', 2)], desc: '騎兵訓練快 20%、視野 +2' },
  tumen:       { name: '萬戶制',       people: 'mongol',   at: 'fortress', stage: 'realm', cost: { grain: 420, silver: 300 },  time: 65, effects: [M('unit', ids('keshig'), 'pop', 'mul', 0.5)], desc: '怯薛騎只佔 1 人口' },
  jito:        { name: '地頭制',       people: 'kamakura', at: 'fortress', stage: 'city',  cost: { timber: 200, silver: 140 }, time: 48, effects: [M('gather', ids('field'), 'rate', 'mul', 1.12)], desc: '田地產量 +12%' },
  gokenin:     { name: '御家人',       people: 'kamakura', at: 'fortress', stage: 'realm', cost: { grain: 380, iron: 260 },    time: 65, effects: [M('unit', cls('blade', 'spear'), 'hp', 'mul', 1.14)], desc: '步兵生命 +14%' },
  furusiyya:   { name: '騎藝操典',     people: 'mamluk',   at: 'fortress', stage: 'city',  cost: { grain: 240, silver: 180 },  time: 50, effects: [M('unit', cls('lightcav', 'heavycav'), 'reload', 'mul', 0.92)], desc: '騎兵攻擊快 8%' },
  iqta:        { name: '伊克塔封地',   people: 'mamluk',   at: 'fortress', stage: 'realm', cost: { grain: 360, silver: 280 },  time: 65, effects: [M('unit', ids('halqa'), 'cost', 'mul', 0.78, { res: 'silver' })], desc: '哈勒卡騎兵的銀花費 −22%' },
  arsenale:    { name: '兵工廠流水線', people: 'venice',   at: 'fortress', stage: 'city',  cost: { timber: 260, silver: 160 }, time: 50, effects: [M('unit', cls('siege'), 'time', 'mul', 0.65), M('unit', cls('siege'), 'cost', 'mul', 0.88)], desc: '器械製造快 35%、便宜 12%' },
  colleganza:  { name: '合夥契約',     people: 'venice',   at: 'fortress', stage: 'realm', cost: { grain: 300, timber: 300 },  time: 65, effects: [M('unit', ids('pavisier'), 'cost', 'mul', 0.75, { res: 'silver' }), M('unit', ids('pavisier'), 'hp', 'mul', 1.15)], desc: '大盾弩手的銀花費 −25%、生命 +15%' },
  gbara:       { name: '大議會',       people: 'mali',     at: 'fortress', stage: 'city',  cost: { grain: 220, timber: 180 },  time: 48, effects: [M('stage', '*', 'cost', 'mul', 0.80), M('building', '*', 'time', 'mul', 0.90)], desc: '升級階段便宜 20%、建造快 10%' },
  sofa:        { name: '索法軍',       people: 'mali',     at: 'fortress', stage: 'realm', cost: { grain: 360, iron: 240 },    time: 65, effects: [M('unit', cls('blade', 'spear', 'archer'), 'guard', 'add', 18)], desc: '步兵與弓手遠程護甲 +18' },
  mountainfort:{ name: '山城入保',   people: 'goryeo',   at: 'fortress', stage: 'city',  cost: { timber: 220, iron: 100 },   time: 48, effects: [M('building', ids('tower', 'fortress', 'hall'), 'hp', 'mul', 1.20)], desc: '議事堂、箭樓與要塞生命 +20%' },
  byeolmuban:  { name: '別武班',     people: 'goryeo',   at: 'fortress', stage: 'realm', cost: { grain: 360, silver: 240 },  time: 62, effects: [M('unit', cls('spear', 'lightcav'), 'atk', 'mul', 1.12)], desc: '長矛步兵與輕騎攻擊 +12%' },
  stakes:      { name: '木樁水戰',   people: 'daiviet',  at: 'fortress', stage: 'city',  cost: { timber: 260, silver: 90 },  time: 48, effects: [M('building', '*', 'time', 'mul', 0.80), M('building', ids('tower'), 'cost', 'mul', 0.80)], desc: '建造快 20%、箭樓便宜 20%' },
  sathat:      { name: '同仇敵愾',   people: 'daiviet',  at: 'fortress', stage: 'realm', cost: { grain: 400, silver: 220 },  time: 62, effects: [M('unit', cls('blade', 'archer', 'javelin'), 'atk', 'mul', 1.10)], desc: '刀盾、弓弩與標槍攻擊 +10%' },
  canals:      { name: '大運渠',     people: 'angkor',   at: 'fortress', stage: 'city',  cost: { grain: 180, timber: 220 },  time: 48, effects: [M('gather', ids('field'), 'rate', 'mul', 1.12)], desc: '田地產量 +12%' },
  mahouts:     { name: '馭象師',     people: 'angkor',   at: 'fortress', stage: 'realm', cost: { grain: 420, silver: 260 },  time: 65, effects: [M('unit', ids('warbeast'), 'speed', 'mul', 1.18), M('unit', ids('warbeast'), 'cost', 'mul', 0.88)], desc: '戰象移動 +18%、便宜 12%' },
  veche:       { name: '市民大會',   people: 'novgorod', at: 'fortress', stage: 'city',  cost: { grain: 240, timber: 160 },  time: 48, effects: [M('tech', '*', 'cost', 'mul', 0.85)], desc: '研究便宜 15%' },
  lamellarhorse:{ name: '冰原重甲',  people: 'novgorod', at: 'fortress', stage: 'realm', cost: { grain: 340, iron: 280 },    time: 65, effects: [M('unit', cls('heavycav'), 'armor', 'add', 14)], desc: '重騎近戰護甲 +14' },
  temples:     { name: '神廟捐獻',   people: 'chola',    at: 'fortress', stage: 'city',  cost: { grain: 260, timber: 140 },  time: 48, effects: [M('gather', ids('silvein'), 'rate', 'mul', 1.18)], desc: '採銀 +18%' },
  oath:        { name: '護主之誓',   people: 'chola',    at: 'fortress', stage: 'realm', cost: { grain: 360, silver: 260 },  time: 62, effects: [M('unit', cls('blade'), 'hp', 'mul', 1.15)], desc: '刀盾步兵生命 +15%' },
  cantons:     { name: '邦聯盟約',   people: 'swiss',    at: 'fortress', stage: 'city',  cost: { grain: 260, iron: 80 },     time: 48, effects: [M('unit', cls('spear', 'blade'), 'time', 'mul', 0.80)], desc: '步兵訓練快 20%' },
  reislauf:    { name: '傭兵契約',   people: 'swiss',    at: 'fortress', stage: 'realm', cost: { grain: 380, silver: 200 },  time: 62, effects: [M('unit', cls('spear'), 'cost', 'mul', 0.84)], desc: '長矛步兵便宜 16%' }
};

/* ---------- 8. 民族 ---------- */
/* mechanic：該族獨有規則，參數在此，邏輯由後續階段的引擎實作
 * start：開局調整(units 多出的單位、resources 增減的資源)；freeTechs：到達該科技的時期時自動完成
 * crest：幾何徽章；team：給所有盟友（含自己）的加成 */
const PEOPLES = {
  song: {
    name: '宋', region: '東亞・11–13 世紀', style: '科技與強弩', color: '#b5382f', accent: '#f0dfb4', difficulty: 2,
    history: '商稅與紙幣撐起龐大的職業軍隊，以強弩對抗北方騎兵。',
    modifiers: [M('tech', '*', 'time', 'mul', { hamlet: 0.92, town: 0.88, city: 0.84, realm: 0.80, powder: 0.78 }), M('gather', ids('field'), 'rate', 'mul', 1.05), M('unit', cls('lightcav', 'heavycav'), 'cost', 'mul', 1.15)],
    mechanic: { id: 'treasury', name: '市易', desc: '庫存每滿 100 銀，每 30 秒生息 1 銀，最多一次 6 銀。', per: 100, every: 30, gain: 1, max: 6 },
    team: [M('tech', '*', 'cost', 'mul', 0.95)], teamDesc: '盟友研究便宜 5%',
    bonusDesc: ['研究快 8%，每升一階再快 4%', '田地產量 +5%', '弱點：騎兵貴 15%'],
    unique: 'shenbi', uniqueTechs: ['jiaozi', 'bingxiang'], disabledTechs: ['remounts', 'horsearmor'], disabledUnits: [], crest: { field: 'circle', charge: 'square', lines: 4 }
  },
  mongol: {
    name: '蒙古', region: '歐亞草原・13 世紀', style: '機動襲擾', color: '#2f6b8f', accent: '#e8d9b0', difficulty: 3,
    history: '以十進制編組與驛站網，讓騎兵跨越整片大陸協同作戰。',
    modifiers: [M('building', ids('house', 'stable', 'barracks', 'range'), 'time', 'mul', 0.70), M('unit', ids('outrider'), 'cost', 'mul', 0.88), M('unit', cls('lightcav', 'heavycav'), 'time', 'mul', 0.85), M('unit', cls('lightcav'), 'hp', 'mul', 1.12), M('building', '*', 'hp', 'mul', 0.92)],
    mechanic: { id: 'nomad', name: '拔營', desc: '民居、步兵營、弓射場和馬場可以打包搬走。', buildings: ['house', 'barracks', 'range', 'stable'], pack: 8, unpack: 10, speed: 0.9 },
    team: [M('unit', cls('lightcav'), 'sight', 'add', 2)], teamDesc: '盟友輕騎視野 +2',
    bonusDesc: ['營帳類建築蓋得快 30%', '哨騎便宜 12%，騎兵訓練快 15%，輕騎生命 +12%', '開局多 1 名哨騎；進入市鎮時自動完成「備馬」', '弱點：建築生命 −8%'],
    start: { units: { outrider: 1 } }, freeTechs: ['remounts'],
    unique: 'keshig', uniqueTechs: ['yam', 'tumen'], disabledTechs: ['irrigation', 'masonry', 'lamellar'], disabledUnits: [], crest: { field: 'circle', charge: 'trident', lines: 3 }
  },
  kamakura: {
    name: '鎌倉日本', region: '日本列島・12–14 世紀', style: '精銳步兵', color: '#5b3f86', accent: '#f3ead7', difficulty: 2,
    history: '武士與寺院勢力並立，土地與戰功緊緊相連。',
    modifiers: [M('unit', cls('blade', 'spear'), 'atk', 'mul', { hamlet: 1.00, town: 1.03, city: 1.06, realm: 1.09, powder: 1.12 }), M('building', ids('granary', 'field'), 'cost', 'mul', 0.80), M('unit', cls('siege'), 'time', 'mul', 1.25)],
    mechanic: { id: 'onshou', name: '恩賞', desc: '步兵升上老兵時得 12 銀，升上宿將時得 25 銀。', reward: [0, 12, 25], cls: ['blade', 'spear'] },
    team: [M('unit', cls('spear'), 'time', 'mul', 0.90)], teamDesc: '盟友長矛步兵訓練快 10%',
    bonusDesc: ['市鎮起步兵攻擊 +3%，王國時達 +9%', '糧倉與田地便宜 20%', '弱點：器械製造慢 25%'],
    unique: 'sohei', uniqueTechs: ['jito', 'gokenin'], disabledTechs: ['drainage', 'horsearmor', 'geometry'], disabledUnits: [], crest: { field: 'circle', charge: 'triangles', lines: 3 }
  },
  mamluk: {
    name: '馬穆魯克', region: '埃及與敘利亞・13–15 世紀', style: '以銀養兵', color: '#c08a1e', accent: '#22392f', difficulty: 2,
    history: '自幼受訓的軍事菁英，靠尼羅河與香料貿易的財富維持。',
    modifiers: [M('gather', ids('silvein'), 'rate', 'mul', 1.18), M('unit', cls('blade', 'archer', 'lightcav'), 'hp', 'mul', 1.06), M('unit', cls('heavycav'), 'hp', 'mul', 1.12), M('gather', ids('forest'), 'rate', 'mul', 0.95)],
    mechanic: { id: 'purchase', name: '軍市', desc: '在馬場或步兵營多付銀，新兵直接以老兵身分出場。', silver: 18, rank: 1, at: ['stable', 'barracks'] },
    team: [M('gather', ids('silvein'), 'rate', 'mul', 1.04)], teamDesc: '盟友採銀 +4%',
    bonusDesc: ['採銀 +18%', '重騎生命 +12%，刀盾、弓弩與輕騎生命 +6%', '弱點：伐木 −5%'],
    unique: 'halqa', uniqueTechs: ['furusiyya', 'iqta'], disabledTechs: ['sawmill', 'bodkin'], disabledUnits: [], crest: { field: 'circle', charge: 'cup', lines: 3 }
  },
  venice: {
    name: '威尼斯', region: '亞得里亞海・13–15 世紀', style: '貿易與器械', color: '#8e2436', accent: '#e6c15a', difficulty: 1,
    history: '商人共和國，以契約、造船工坊與雇傭弩手立足。',
    modifiers: [M('building', ids('smithy', 'workshop', 'fortress'), 'cost', 'mul', 0.88), M('gather', ids('forest'), 'rate', 'mul', 1.05), M('unit', cls('blade', 'spear'), 'hp', 'mul', 0.92)],
    mechanic: { id: 'contracts', name: '商約', desc: '開局就能在議事堂換資源，損耗 15%（其他民族 35%），冷卻也較短。', lot: 100, loss: 0.15, cooldown: 4 },
    team: [M('building', ids('workshop'), 'cost', 'mul', 0.85)], teamDesc: '盟友匠作坊便宜 15%',
    bonusDesc: ['鐵匠鋪、匠作坊與要塞便宜 12%', '伐木 +5%', '弱點：步兵生命 −8%'],
    unique: 'pavisier', uniqueTechs: ['arsenale', 'colleganza'], disabledTechs: ['patternweld', 'remounts'], disabledUnits: [], crest: { field: 'lozenge', charge: 'wing', lines: 2 }
  },
  mali: {
    name: '馬利帝國', region: '西非・13–15 世紀', style: '財富與統御', color: '#2f7a4d', accent: '#f1c232', difficulty: 1,
    history: '掌握撒哈拉的金鹽貿易，以議會凝聚眾多部族。',
    modifiers: [M('gather', ids('orchard', 'game'), 'rate', 'mul', 1.12), M('unit', ids('peasant'), 'speed', 'mul', 1.06), M('unit', cls('blade', 'spear'), 'hp', 'mul', 1.05), M('building', ids('smithy'), 'cost', 'mul', 1.25)],
    mechanic: { id: 'caravan', name: '鹽道', desc: '每 90 秒有商隊從地圖邊緣走到議事堂，抵達得 35 銀，途中可被劫走。', every: 90, silver: 35, raid: 0.6 },
    team: [M('unit', ids('peasant'), 'carry', 'add', 2)], teamDesc: '盟友農民多背 2',
    bonusDesc: ['果園與獵場採集 +12%', '農民移動 +6%，步兵生命 +5%', '開局多 80 銀、少 40 木材', '弱點：鐵匠鋪貴 25%'],
    start: { resources: { silver: 80, timber: -40 } },
    unique: 'farari', uniqueTechs: ['gbara', 'sofa'], disabledTechs: ['patternweld', 'sawmill', 'geometry'], disabledUnits: [], crest: { field: 'square', charge: 'sun', lines: 8 }
  },
  goryeo: {
    name: '高麗', region: '朝鮮半島・10–14 世紀', style: '山城防禦', color: '#2f7d78', accent: '#eef0e2', difficulty: 1,
    history: '外敵來襲時，百姓帶著糧食退入山城，靠地勢與堅壁清野拖垮敵人。',
    modifiers: [M('building', ids('tower', 'fortress'), 'cost', 'mul', 0.85), M('unit', cls('archer'), 'range', 'add', 0.3), M('unit', cls('heavycav'), 'cost', 'mul', 1.12)],
    mechanic: { id: 'stockade', name: '入保山城', desc: '建築裡每駐紮 1 人，每秒自動修復 3 生命。', repair: 3 },
    team: [M('building', ids('tower'), 'hp', 'mul', 1.10)], teamDesc: '盟友箭樓生命 +10%',
    bonusDesc: ['箭樓與要塞便宜 15%', '弓弩射程 +0.3', '弱點：重騎貴 12%'],
    unique: 'shenbu', uniqueTechs: ['mountainfort', 'byeolmuban'], disabledTechs: ['horsearmor', 'geometry'], disabledUnits: [], crest: { field: 'circle', charge: 'peaks', lines: 3 }
  },
  daiviet: {
    name: '大越', region: '紅河流域・11–15 世紀', style: '伏擊游擊', color: '#7a3b2a', accent: '#f2d98c', difficulty: 3,
    history: '以密林與河道為盾，避開正面決戰，再趁敵軍疲憊時反攻。',
    modifiers: [M('gather', ids('forest'), 'rate', 'mul', 1.10), M('unit', cls('blade', 'spear', 'archer', 'javelin'), 'speed', 'mul', 1.05), M('unit', cls('heavycav'), 'hp', 'mul', 0.88)],
    mechanic: { id: 'ambush', name: '林間伏擊', desc: '單位在樹林旁 2 格內作戰時，攻擊 +15%。', range: 2, atk: 1.15 },
    team: [M('gather', ids('forest'), 'rate', 'mul', 1.03)], teamDesc: '盟友伐木 +3%',
    bonusDesc: ['伐木 +10%', '步兵與弓弩移動 +5%', '弱點：重騎生命 −12%'],
    unique: 'shengyi', uniqueTechs: ['stakes', 'sathat'], disabledTechs: ['lamellar', 'horsearmor'], disabledUnits: [], crest: { field: 'square', charge: 'leaf', lines: 5 }
  },
  angkor: {
    name: '吳哥', region: '湄公河流域・9–15 世紀', style: '水利與戰象', color: '#a8652b', accent: '#f5e6c0', difficulty: 2,
    history: '巨大的蓄水池與運渠養活了龐大都城，也養得起成群戰象。',
    modifiers: [M('gather', ids('field'), 'rate', 'mul', 1.06), M('building', ids('house'), 'cost', 'mul', 0.75), M('unit', cls('lightcav'), 'cost', 'mul', 1.12)],
    mechanic: { id: 'baray', name: '蓄水池', desc: '田地的地力多 50%，更久才需要重播。', fert: 1.5 },
    team: [M('building', ids('field'), 'cost', 'mul', 0.92)], teamDesc: '盟友田地便宜 8%',
    bonusDesc: ['田地產量 +6%', '民居便宜 25%', '弱點：輕騎貴 12%'],
    unique: 'warbeast', uniqueTechs: ['canals', 'mahouts'], disabledTechs: ['bodkin', 'remounts'], disabledUnits: [], crest: { field: 'lozenge', charge: 'lotus', lines: 5 }
  },
  novgorod: {
    name: '諾夫哥羅德', region: '東歐北方・12–15 世紀', style: '毛皮貿易與重甲', color: '#3d4f86', accent: '#e9e4d3', difficulty: 2,
    history: '沒有世襲君主的商業城邦，靠森林裡的毛皮與市民大會運作。',
    modifiers: [M('building', ids('lumberyard'), 'cost', 'mul', 0.70), M('gather', ids('forest'), 'rate', 'mul', 1.08), M('unit', cls('heavycav', 'blade'), 'armor', 'add', 6), M('unit', cls('archer'), 'cost', 'mul', 1.08)],
    mechanic: { id: 'fur', name: '毛皮商路', desc: '每座伐木場每 30 秒帶來 5 銀，最多計 6 座。', every: 30, silver: 5, max: 6 },
    team: [M('building', ids('lumberyard'), 'time', 'mul', 0.80)], teamDesc: '盟友伐木場蓋得快 20%',
    bonusDesc: ['伐木場便宜 30%、伐木 +8%', '刀盾與重騎近戰護甲 +6', '弱點：弓弩貴 8%'],
    unique: 'druzhina', uniqueTechs: ['veche', 'lamellarhorse'], disabledTechs: ['irrigation', 'geometry'], disabledUnits: [], crest: { field: 'square', charge: 'tower', lines: 3 }
  },
  chola: {
    name: '朱羅', region: '南印度・9–13 世紀', style: '商會與死士', color: '#c0552f', accent: '#ffe7a6', difficulty: 2,
    history: '商人行會把生意做到海外，國王身邊則有立誓同死的衛士。',
    modifiers: [M('unit', cls('blade'), 'cost', 'mul', 0.92), M('gather', ids('ironbed'), 'rate', 'mul', 1.08), M('unit', cls('heavycav'), 'time', 'mul', 1.15)],
    mechanic: { id: 'guild', name: '海商行會', desc: '每次在市集換資源，另外得到 12 銀。', silver: 12 },
    team: [M('gather', ids('ironbed'), 'rate', 'mul', 1.03)], teamDesc: '盟友採鐵 +3%',
    bonusDesc: ['刀盾步兵便宜 8%', '採鐵 +8%', '弱點：重騎訓練慢 15%'],
    unique: 'velai', uniqueTechs: ['temples', 'oath'], disabledTechs: ['horsearmor', 'masonry'], disabledUnits: [], crest: { field: 'circle', charge: 'conch', lines: 3 }
  },
  swiss: {
    name: '瑞士邦聯', region: '阿爾卑斯山區・13–15 世紀', style: '長矛方陣', color: '#9c2f2f', accent: '#f4f0e6', difficulty: 1,
    history: '山區農民與市民結盟自保，以密集方陣擊退騎士。',
    modifiers: [M('unit', cls('spear'), 'hp', 'mul', 1.10), M('unit', ids('peasant'), 'hp', 'mul', 1.30), M('unit', cls('lightcav', 'heavycav'), 'hp', 'mul', 0.90)],
    mechanic: { id: 'phalanx', name: '密集方陣', desc: '長矛步兵身旁有 2 位以上同袍時，近戰護甲 +25。', near: 2, radius: 1.3, armor: 25 },
    team: [M('unit', cls('spear'), 'cost', 'mul', 0.96)], teamDesc: '盟友長矛步兵便宜 4%',
    bonusDesc: ['長矛步兵生命 +10%', '農民生命 +30%', '弱點：騎兵生命 −10%'],
    unique: 'halberd', uniqueTechs: ['cantons', 'reislauf'], disabledTechs: ['remounts', 'horsearmor', 'geometry'], disabledUnits: [], crest: { field: 'square', charge: 'pikes', lines: 3 }
  }
};

/* ---------- 9. 開局與全域規則 ---------- */
const RULES = {
  tick: 20, maxPop: 160, queue: 30, refund: 1.0, repairCost: 0.4, maxPlayers: 8,
  start: { stage: 'hamlet', resources: { grain: 220, timber: 220, iron: 60, silver: 60 }, units: { peasant: 5, outrider: 1 }, buildings: { hall: 1 } },
  maps: { small: 72, medium: 96, large: 128 },
  /* 地圖種類：lake 湖泊門檻加值、forest 樹林門檻加值（越低越密）、stray 零星樹木、dry 乾草門檻 */
  mapTypes: {
    lakes:  { name: '湖泊草原', desc: '大小湖泊散布，林地平均，最均衡。' },
    plains: { name: '開闊平原', desc: '沒有湖、樹少，視野開闊，適合騎兵衝鋒。', lake: -1, forest: 0.12, stray: 0.012, dry: -0.08 },
    woods:  { name: '密林', desc: '樹林又密又廣，通道狹窄，適合防守和伏擊。', lake: -0.06, forest: -0.13, stray: 0.05, dry: 0.12 },
    river:  { name: '大河渡口', desc: '一條大河隔開你的陣營和敵國，只能從幾處淺灘過河。', lake: -1, water: 'river' },
    bay:    { name: '中央大湖', desc: '大湖佔住地圖中央，各國沿岸相爭。', lake: -1, water: 'bay' },
    oasis:  { name: '沙漠綠洲', desc: '黃沙遍地、樹木稀少，中央綠洲有大量木材和礦脈。', lake: -1, forest: 0.14, stray: 0.008, water: 'oasis', sand: true }
  },
  /* 你的視野：電腦一律照正常迷霧行動 */
  sights: {
    normal: { name: '未探索', desc: '要派人探路才看得到地形。' },
    known:  { name: '地形已知', desc: '一開始就看得到地形和資源，敵軍仍要偵察。' },
    open:   { name: '地圖全開', desc: '沒有迷霧，敵國的一舉一動都看得到。' }
  },
  /* 出生位置：同隊大致在同一區、兩隊之間空一點；wobble 讓間距與離中央的遠近不規則 */
  spacing: { ally: 0.85, foe: 1.2, wobble: 0.16, depth: 0.05 },
  mapNames: { small: '小（72 格）', medium: '中（96 格）', large: '大（128 格）' },
  startLevels: { lean: { name: '拮据', mul: 0.7 }, normal: { name: '標準', mul: 1 }, rich: { name: '富足', mul: 3 } },
  /* 議事堂市集：市鎮時期起人人可用，避免某種資源採光後整場僵住；威尼斯改用自己的商約 */
  market: { stage: 'town', lot: 100, loss: 0.35, cooldown: 6 },
  /* 久戰失修：打太久後，所有建築受到的傷害逐漸增加，讓對局會有結果。時間為標準節奏的秒數 */
  fatigue: { start: 1500, perMinute: 0.12, max: 3 },
  /* 勝負：這些建築全數失去即戰敗；AI 沒有議事堂且兵力低於 surrender(資源價值) 就投降 */
  victory: { buildings: ['hall', 'barracks', 'range', 'stable', 'workshop', 'fortress'], surrender: 420 },
  /* 和平條約：這段時間不能交戰，國界升起光牆；秒數不受節奏影響 */
  /* 外交：lot 每次進貢、tax 稅率、gift 進貢增加的好感、peace／ally 同意停戰與結盟的門檻、leave* 低於此值就毀約
   * fade 每秒回到原點的速度、kill／raze 打他們扣的好感、thanks 打到他們的敵人時得到的比例、shame 背刺盟友時別國的反感 */
  diplomacy: { lot: 200, tax: 0.2, taxLow: 0.05, poor: 120, gift: { silver: 16, other: 10 }, base: { easy: 40, normal: 30, hard: 20 }, peace: 50, ally: 75, leaveAlly: 45, leavePeace: 32, fade: 0.09, kill: 0.7, raze: 3, thanks: 0.35, shame: 15, offerRest: 60, aid: 150, aidMin: 260, aidCost: 5, minArmy: 5, guard: 70, rest: { aid: 90, attack: 60, defend: 60 }, tradeRate: 0.42, tradeShare: 0.5, tradeFavor: 0.8 },
  diplomacies: { open: { name: '可以談判' }, fixed: { name: '固定隊伍' } },
  treaties: { 0: '沒有', 300: '5 分鐘', 600: '10 分鐘', 1200: '20 分鐘' },
  /* 開局圍牆：ring＝離議事堂的格數；strong＝石牆比木柵堅固的倍率 */
  fort: { ring: 11, min: 8, strong: 4.5 },
  forts: { none: '沒有', stone: '石牆與城門' },
  /* 起始時期：較晚開始會多給農民與資源，先前時期的科技視為已完成；res＝固定資源 */
  opening: { hamlet: { name: '聚落' }, town: { name: '市鎮', units: { peasant: 4 }, houses: 1, mul: 1.6 }, city: { name: '城邦', units: { peasant: 9 }, houses: 2, mul: 3 }, realm: { name: '王國', units: { peasant: 14 }, houses: 3, mul: 5 }, powder: { name: '火器決戰', units: { peasant: 19 }, houses: 5, res: 10000 } },
  pace: { standard: { name: '標準', gather: 1, time: 1 }, quick: { name: '快速', gather: 1.7, time: 0.55 }, blitz: { name: '閃電', gather: 2.4, time: 0.36, start: { stage: 'town', units: { peasant: 5 }, resources: 1.6 } } },
  /* 階段四：電腦對手。三種難度的採集與戰鬥數值完全相同，差別只在決策；時間為標準節奏的秒數，會隨節奏縮短
   * think 思考間隔、peasants 各階段農民目標、advance 進入下一階段前的農民數、production 各階段兵營類建築上限
   * push：first 最早總攻時間、size 首波兵力(人口)、grow 每波增加、rest 兩波間隔、siege 所需攻城器械
   * counter 針對敵軍調整兵種的程度(0–1)、retreat 剩下多少兵力就撤退、techs 是否研究、towers 箭樓數 */
  ai: {
    levels: {
      easy:   { name: '簡單', think: 2.4, peasants: [12, 18, 24, 28, 30], advance: [11, 17, 24, 27], production: [1, 2, 3, 3, 3], push: { first: 900, size: 9,  grow: 4, rest: 200, siege: 1 }, counter: 0.15, retreat: 0,    techs: 0.4, towers: 0 },
      normal: { name: '普通', think: 1.0, peasants: [16, 28, 40, 48, 50], advance: [14, 25, 36, 44], production: [1, 3, 4, 6, 6], push: { first: 600, size: 14, grow: 7, rest: 120, siege: 2 }, counter: 0.6,  retreat: 0.25, techs: 0.8, towers: 1 },
      hard:   { name: '困難', think: 0.5, peasants: [20, 38, 56, 66, 68], advance: [17, 32, 46, 58], production: [2, 4, 6, 8, 8], push: { first: 430, size: 18, grow: 10, rest: 75, siege: 3 }, counter: 1.0,  retreat: 0.35, techs: 1.0, towers: 2 }
    },
    /* 兵種組合：數字是比例，還沒解鎖的會自動略過 */
    plans: {
      infantry: { name: '步兵推進', mix: { swordsman: 5, spearman: 3, archer: 2, UNIQUE: 4, gunner: 3 } },
      archers:  { name: '弓弩壓制', mix: { archer: 5, spearman: 4, javelineer: 1, UNIQUE: 5, gunner: 6 } },
      phalanx:  { name: '方陣推進', mix: { spearman: 6, swordsman: 2, archer: 3, UNIQUE: 6, gunner: 4 } },
      mixed:    { name: '諸兵種協同', mix: { swordsman: 3, archer: 3, lancer: 3, spearman: 2, UNIQUE: 5, gunner: 4 } },
      cavalry:  { name: '騎兵突襲', mix: { outrider: 2, lancer: 5, swordsman: 3, archer: 2, javelineer: 2, spearman: 2, UNIQUE: 6 } }
    },
    prefer: { song: 'archers', mongol: 'mixed', kamakura: 'infantry', mamluk: 'mixed', venice: 'archers', mali: 'mixed', goryeo: 'archers', daiviet: 'infantry', angkor: 'mixed', novgorod: 'infantry', chola: 'infantry', swiss: 'phalanx' },
    /* 決戰期：開打這麼久之後不再撤退、縮短休整，並多造器械與兵營 */
    late: { time: 1400, rest: 0.4, siege: 3, production: 3 },
    houseRoom: 2, horizon: 50, threatRadius: 13, bellRadius: 8, clearAfter: 5, memory: 150, maxMoves: 4
  },
  /* 階段三：戰鬥。arc＝拋物線高度(格)，0 附近為平射；dot＝背襲判定(越接近 -1 越要正後方) */
  combat: {
    projectiles: { arrow: { arc: 1.1 }, bolt: { arc: 0.2 }, javelin: { arc: 0.7 }, stone: { arc: 3.2 }, bullet: { arc: 0.02 }, ball: { arc: 0.35 } },
    weaponShot: { bow: 'arrow', crossbow: 'bolt', javelin: 'javelin', arm: 'stone', gun: 'bullet', barrel: 'ball' },
    hitRadius: 0.55, buildingShotSpeed: 10, volleyGap: 0.09, flankDot: -0.5, leash: 9,
    garrison: { cls: ['worker', 'archer', 'javelin'], heal: 2, arrows: { worker: 0.5, archer: 1, javelin: 1 }, maxExtra: { hall: 8, tower: 5, fortress: 12 } }
  },
  /* 升階計算「前一階段建築」時不算入的種類 */
  stageIgnore: ['hall', 'house', 'field', 'wall', 'gate'],
  /* 階段二：採集與建造 */
  economy: {
    reseed: { costRate: 0.6, time: 6, autoDefault: true, reserve: 0 }, // 重播花費＝田地造價×costRate；reserve＝自動重播時保留的木材
    fallow: 0.5,          // 休耕時每秒恢復的地力
    nextRadius: 18,       // 採完後往外找同類資源的步行距離(格)
    builderPower: 0.7,    // n 位農民的施工效率＝n^0.7
    throwRange: 3.2, throwReload: 1.2, // 打獵的投擲距離與間隔
    siteReach: 8          // 工地被圍住時，允許隔空施工的最遠距離(格)
  },
  /* 階段二：地圖生成；n＝數量、dist＝離議事堂中心的格數，每位玩家完全相同 */
  mapgen: {
    lake: 0.17, forest: 0.64, clear: 11,
    kit: [
      { node: 'flock', n: 4, dist: 5 }, { node: 'orchard', n: 6, dist: 7 }, { node: 'ironbed', n: 4, dist: 8.5 },
      { node: 'silvein', n: 4, dist: 9 }, { node: 'forest', n: 16, dist: 9 }, { node: 'forest', n: 14, dist: 10 }, { node: 'game', n: 4, dist: 12 }
    ],
    outer: [
      { node: 'ironbed', n: 5, dist: 20 }, { node: 'silvein', n: 5, dist: 22 }, { node: 'orchard', n: 6, dist: 19 }, { node: 'game', n: 5, dist: 21 }
    ]
  },
  /* 隊伍色看關係：自己固定藍色、盟友冷色系、敵國暖色系 */
  palette: {
    self: [['藍', '#2f6fc0']],
    ally: [['綠', '#3f9a4a'], ['青', '#1f9e98'], ['天藍', '#7dbde8'], ['黃綠', '#9cc04a'], ['白', '#d6d9d6'], ['墨綠', '#2f5f45'], ['灰藍', '#7488a0']],
    foe:  [['紅', '#c4342b'], ['橙', '#e07b2a'], ['黃', '#dcae22'], ['桃紅', '#cf3f86'], ['暗紅', '#7a2028'], ['粉', '#eb9a90'], ['棕', '#8a5630'], ['紫', '#7d4bb0']],
    families: [['紅', '暗紅', '粉'], ['橙', '黃', '棕'], ['桃紅', '紫']],   // 有好幾個敵對陣營時，同陣營用相近的顏色
    mark: { self: '#5aa2f0', ally: '#63d071', neutral: '#ffd24a', foe: '#ff4a38' }
  },
  /* 限時（秒，0＝不限）；時間到比每隊平均分數 */
  limits: { 0: '不限', 600: '10 分', 900: '15 分', 1800: '30 分' },
  score: { army: 0.5, building: 0.4, stage: 300, tech: 60, kill: 15 },
  /* 人數需要的最小地圖 */
  mapFor: { 5: 'medium', 7: 'large' }
};

/* ---------- 10. 計算函式：所有加成的唯一入口 ---------- */
const stageAt = s => STAGE_ORDER.indexOf(s);
function hits(m, on, id, def) {
  if (m.on !== on) return false;
  if (m.all) return true;
  if (m.ids) return m.ids.includes(id);
  return !!(m.cls && def && m.cls.includes(def.cls));
}
/* ctx = { people, stage, techs:[已研究], allies:[盟友民族] } */
function modifiersOf(ctx) {
  const p = PEOPLES[ctx.people], list = [];
  if (p) list.push(...p.modifiers, ...p.team);
  for (const a of ctx.allies || []) if (PEOPLES[a]) list.push(...PEOPLES[a].team);
  for (const t of ctx.techs || []) if (TECHS[t]) list.push(...TECHS[t].effects);
  return list;
}
/* 先套所有加值，再套所有倍率，順序不影響結果 */
function resolve(ctx, on, id, def, stat, base, res) {
  let add = 0, mul = 1;
  for (const m of modifiersOf(ctx)) {
    if (m.stat !== stat || !hits(m, on, id, def) || (m.res && m.res !== res)) continue;
    const v = typeof m.v === 'object' ? m.v[ctx.stage || 'hamlet'] : m.v;
    if (m.op === 'add') add += v; else mul *= v;
  }
  return (base + add) * mul;
}
const TABLE = { unit: UNITS, building: BUILDINGS, tech: TECHS, stage: STAGES };
function costOf(ctx, on, id) {
  const def = TABLE[on][id], out = {};
  for (const r in def.cost) out[r] = Math.max(0, Math.round(resolve(ctx, on, id, def, 'cost', def.cost[r], r)));
  return out;
}
const timeOf = (ctx, on, id) => resolve(ctx, on, id, TABLE[on][id], 'time', TABLE[on][id].time);
const gatherRate = (ctx, node) => resolve(ctx, 'gather', node, NODES[node], 'rate', NODES[node].rate);
const UNIT_STATS = ['hp', 'atk', 'reload', 'range', 'armor', 'guard', 'speed', 'sight', 'carry', 'pop'];
function unitStats(ctx, id) {
  const def = UNITS[id], out = { id, cls: def.cls, hit: def.hit, pierce: def.pierce || 0, vs: def.vs || {} };
  for (const s of UNIT_STATS) if (def[s] !== undefined) out[s] = resolve(ctx, 'unit', id, def, s, def[s]);
  out.hp = Math.round(out.hp); out.pop = def.pop === 0 ? 0 : Math.max(1, Math.round(out.pop));
  out.cost = costOf(ctx, 'unit', id); out.time = timeOf(ctx, 'unit', id);
  return out;
}
function buildingStats(ctx, id) {
  const def = BUILDINGS[id], out = { id, cls: def.cls, armor: def.armor, guard: def.guard };
  out.hp = Math.round(resolve(ctx, 'building', id, def, 'hp', def.hp) * (id === 'hall' ? STAGES[ctx.stage || 'hamlet'].hallHp : def.cls === 'wall' ? STAGES[ctx.stage || 'hamlet'].wallHp : 1));
  out.cost = costOf(ctx, 'building', id); out.time = timeOf(ctx, 'building', id);
  return out;
}
/* a、b 為 unitStats / buildingStats 的結果 */
function damage(a, b, terrain) {
  const pct = ((BONUS[a.cls] || {})[b.cls] || 0) + ((a.vs || {})[b.cls] || 0);
  let arm = a.hit === 'missile' ? b.guard : b.armor;
  if (arm > 0) arm *= 1 - (a.pierce || 0);
  return Math.max(COMBAT.minDamage, a.atk * Math.max(0, 1 + pct / 100) * COMBAT.armorBase / (COMBAT.armorBase + arm) * (terrain || 1));
}
function canTrain(ctx, id) {
  const u = UNITS[id];
  return !!u && !u.spawnOnly && (!u.people || u.people === ctx.people) && !PEOPLES[ctx.people].disabledUnits.includes(id) && stageAt(ctx.stage) >= stageAt(u.stage);
}
function canResearch(ctx, id) {
  const t = TECHS[id], done = ctx.techs || [];
  return !!t && !done.includes(id) && (!t.people || t.people === ctx.people) && !PEOPLES[ctx.people].disabledTechs.includes(id) && stageAt(ctx.stage) >= stageAt(t.stage) && (t.requires || []).every(r => done.includes(r));
}
/* 自我檢查：抓出打錯的代號、到不了的科技等問題；回傳錯誤清單 */
function validate() {
  const E = [], need = (ok, msg) => { if (!ok) E.push(msg); };
  const cost = (c, w) => { for (const r in c) need(RESOURCES[r] && c[r] >= 0, w + ' 的花費有誤：' + r); };
  const mods = (list, w) => list.forEach(m => {
    need(['unit', 'building', 'gather', 'tech', 'stage'].includes(m.on), w + ' 修正器對象有誤：' + m.on);
    const T = m.on === 'gather' ? NODES : TABLE[m.on];
    (m.ids || []).forEach(i => need(T && T[i], w + ' 指到不存在的 ' + i));
    (m.cls || []).forEach(c => need(CLASSES[c], w + ' 指到不存在的類別 ' + c));
    need(m.op === 'add' || m.op === 'mul', w + ' 運算方式有誤');
    if (typeof m.v === 'object') STAGE_ORDER.forEach(s => need(typeof m.v[s] === 'number', w + ' 缺少階段數值 ' + s)); else need(typeof m.v === 'number', w + ' 缺少數值');
  });
  STAGE_ORDER.forEach(s => { need(STAGES[s], '缺少階段 ' + s); cost(STAGES[s].cost, s); });
  for (const i in NODES) { need(RESOURCES[NODES[i].res], i + ' 資源有誤'); need(NODES[i].amount > 0, i + ' 儲量有誤'); NODES[i].drop.forEach(b => need(BUILDINGS[b] && (BUILDINGS[b].drop || []).includes(NODES[i].res), i + ' 無法在 ' + b + ' 交貨')); }
  for (const a in BONUS) { need(CLASSES[a], '相剋表類別有誤 ' + a); for (const b in BONUS[a]) need(CLASSES[b], '相剋表類別有誤 ' + b); }
  for (const i in UNITS) { const u = UNITS[i]; cost(u.cost, i); need(CLASSES[u.cls], i + ' 類別有誤'); need(BUILDINGS[u.at], i + ' 訓練建築有誤'); need(STAGES[u.stage], i + ' 階段有誤'); need(u.look && u.desc, i + ' 缺少外觀或說明'); if (u.people) need(PEOPLES[u.people] && PEOPLES[u.people].unique === i, i + ' 與民族對不上'); for (const c in u.vs || {}) need(CLASSES[c], i + ' vs 類別有誤 ' + c); if (BUILDINGS[u.at] && u.at !== 'hall') need(stageAt(BUILDINGS[u.at].stage) <= stageAt(u.stage), i + ' 比訓練建築更早開放'); }
  for (const i in BUILDINGS) { const b = BUILDINGS[i]; cost(b.cost, i); need(STAGES[b.stage], i + ' 階段有誤'); need(b.look && b.desc, i + ' 缺少外觀或說明'); if (b.garrison) need(RULES.combat.garrison.maxExtra[i] !== undefined, i + ' 缺少駐紮箭數'); (b.needs || []).forEach(n => need(BUILDINGS[n] && stageAt(BUILDINGS[n].stage) <= stageAt(b.stage), i + ' 前置建築有誤 ' + n)); }
  for (const i in TECHS) { const t = TECHS[i]; cost(t.cost, i); mods(t.effects, i); need(BUILDINGS[t.at], i + ' 研究建築有誤'); (t.requires || []).forEach(r => need(TECHS[r] && stageAt(TECHS[r].stage) <= stageAt(t.stage), i + ' 前置科技有誤 ' + r)); if (t.people) need(PEOPLES[t.people] && PEOPLES[t.people].uniqueTechs.includes(i), i + ' 與民族對不上'); }
  for (const i in PEOPLES) { const p = PEOPLES[i]; mods(p.modifiers, i); mods(p.team, i + ' 團隊'); need(UNITS[p.unique] && UNITS[p.unique].people === i, i + ' 精銳有誤'); p.uniqueTechs.forEach(t => need(TECHS[t] && TECHS[t].people === i, i + ' 制度有誤 ' + t)); p.disabledTechs.forEach(t => need(TECHS[t] && !TECHS[t].people, i + ' 禁用科技有誤 ' + t)); (p.freeTechs || []).forEach(t => need(TECHS[t] && !p.disabledTechs.includes(t), i + ' 免費科技有誤 ' + t)); for (const u in (p.start && p.start.units) || {}) need(UNITS[u], i + ' 開局單位有誤 ' + u); for (const r in (p.start && p.start.resources) || {}) need(RESOURCES[r], i + ' 開局資源有誤 ' + r); p.disabledUnits.forEach(u => need(UNITS[u], i + ' 禁用兵種有誤 ' + u)); for (const t in TECHS) (TECHS[t].requires || []).forEach(r => need(!p.disabledTechs.includes(r) || p.disabledTechs.includes(t), i + ' 禁用了 ' + r + '，後續的 ' + t + ' 也要禁用')); }
  RULES.victory.buildings.forEach(b => need(BUILDINGS[b], '勝負條件指到不存在的 ' + b));
  for (const p in PEOPLES) need(RULES.ai.plans[RULES.ai.prefer[p]], p + ' 缺少 AI 戰術');
  for (const k in RULES.ai.plans) for (const u in RULES.ai.plans[k].mix) need(u === 'UNIQUE' || UNITS[u], 'AI 戰術 ' + k + ' 指到不存在的 ' + u);
  [...RULES.mapgen.kit, ...RULES.mapgen.outer].forEach(k => need(NODES[k.node], '地圖生成指到不存在的 ' + k.node));
  return E;
}
const freeze = o => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(freeze); } return o; };
const CONFIG = freeze({ VERSION, RESOURCES, NODES, STAGE_ORDER, STAGES, COMBAT, CLASSES, BONUS, UNITS, VETERAN, BUILDINGS, TECHS, PEOPLES, RULES, modifiersOf, costOf, timeOf, gatherRate, unitStats, buildingStats, damage, canTrain, canResearch, resolve, validate });
/* 目前這一局每位玩家的顏色；teams[0] 是自己 */
const PALETTE = {
  colors: [], names: [], kind: [], side: [],
  assign(teams) {
    const size = t => teams.filter(q => q === t).length, foes = [...new Set(teams)].filter(t => t !== teams[0]), many = foes.length > 1 && foes.some(t => size(t) > 1), used = new Set(); let a = 0;
    const next = t => { const F = RULES.palette.foe, L = many ? RULES.palette.families[foes.indexOf(t) % 3] : []; const n = L.find(n => !used.has(n)); const q = F.find(p => p[0] === n) || F.find(p => !used.has(p[0])) || F[0]; used.add(q[0]); return q; };
    teams.forEach((t, i) => { const k = i === 0 ? 'self' : t === teams[0] ? 'ally' : 'foe', p = k === 'self' ? RULES.palette.self[0] : k === 'ally' ? RULES.palette.ally[a++] : next(t); this.kind[i] = k; this.names[i] = p[0]; this.colors[i] = p[1]; this.side[i] = k === 'foe' && many && size(t) > 1 && t < 4 ? '乙丙丁'[t - 1] : ''; });
  },
  mark(o) { return RULES.palette.mark[this.kind[o]]; }
};
PALETTE.assign([0, 1, 1, 1, 1, 1, 1, 1]);
root.PALETTE = PALETTE; root.CONFIG = CONFIG;
if (typeof module !== 'undefined' && module.exports) module.exports = CONFIG;
})(typeof window !== 'undefined' ? window : globalThis);
