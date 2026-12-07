/**
 * 呪文書の勇者：画面・音・操作
 * engine.js と stages.js（作品のデータ）を先に読み込んでおくこと。
 */
// =====================================================================
//  UI
// =====================================================================
// よく使う道具：id で要素を取る／HTML に入れる文字をエスケープする
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, c => ({
  '&': '&amp;'
  ,'<': '&lt;'
  ,'>': '&gt;'
  ,'"': '&quot;'
}[c]));
// 進み具合を保存する localStorage のキー（作品ごとに分ける）
const KEY = GAME.id + '-v1';
// ゲームの状態。
//   prog：端末に保存するもの（stars：ステージごとの★の数、speed：速さ、sound：音、av：音のタイミング調整）
//   st：遊んでいるステージ　vi：表示中のマップ　picks：空欄ごとに選んだ選択肢の番号　cur：選択中の空欄
//   hintsShown・hintUsed・failed：見たヒントの数・ヒントを見たか・失敗したか（★の判定に使う）
const S = {
  prog: {
    stars: {}
    ,picks: {}
    ,sound: true
    ,speed: 2
  }
  ,st: null
  ,vi: 0
  ,picks: {}
  ,cur: 'ア'
  ,hintsShown: 0
  ,hintUsed: false
  ,failed: false
  ,speed: 2
};
// 保存してある進み具合を読みこむ（読めなければ最初から）
try { const saved = JSON.parse(localStorage.getItem(KEY) || 'null'); if (saved) Object.assign(S.prog, saved); } catch (e) { }
// 進み具合を保存する（プライベートブラウズなどで保存できなくても止まらないようにする）
function persist() { try { localStorage.setItem(KEY, JSON.stringify(S.prog)); } catch (e) { } }

// ---------- 効果音 ----------
// 効果音。音声ファイルは使わず、WebAudio の発振器でピコピコ音を作る。
// スマホは画面にさわるまで音を出せないので、最初のタップやキー入力で ensure() を呼んで準備する
const Sfx = {
  ac: null
  // 音を出す準備（AudioContext を作る・止まっていたら再開する）。latencyHint で遅れの少ない設定にする
  ,ensure() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!this.ac && AC) { try { this.ac = new AC({
      latencyHint: 'interactive'
    }); } catch (e) { try { this.ac = new AC(); } catch (e2) { } } }
    if (!this.ac) return;
    if (this.ac.state === 'suspended') this.ac.resume().catch(() => { });
    // スマホは無音が続くと音の出口を休ませ、次の音が遅れる。聞こえない音を流し続けて起こしておく
    if (!this.keep) {
      try {
        const o = this.ac.createOscillator(), g = this.ac.createGain();
        o.frequency.value = 30; g.gain.value = 0.00002;
        o.connect(g); g.connect(this.ac.destination); o.start(); this.keep = o;
      } catch (e) { }
    }
  }
  // 端末が知らせてくれる音の遅れ（秒）。わからなければ 0
  ,latency() { const a = this.ac; return a && S.prog.sound ? Math.min(0.25, (a.outputLatency || 0) + (a.baseLatency || 0)) : 0; }
  // 1つの音を鳴らす。f：高さ（Hz）、d：長さ（秒）、type：波の形、vol：音量、when：何秒後に鳴らすか
  ,tone(f, d, type = 'square', vol = 0.045, when = 0) {
    if (!S.prog.sound || !this.ac) return;
    try {
      const t = this.ac.currentTime + when, o = this.ac.createOscillator(), g = this.ac.createGain();
      o.type = type; o.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.connect(g); g.connect(this.ac.destination); o.start(t); o.stop(t + d + 0.03);
    } catch (e) { }
  }
  // 場面ごとの効果音。いくつかの音を少しずつずらして鳴らし、短いメロディにしている
  ,play(n) {
    switch (n) {
      case 'move': this.tone(523, 0.05); break;
      case 'turn': this.tone(392, 0.04, 'square', 0.035); break;
      case 'gameover': this.tone(220, 0.12, 'sawtooth', 0.07); [
        392
        ,370
        ,349
        ,330
        ,262
        ,196
      ].forEach((f, i) => this.tone(f, i === 5 ? 0.5 : 0.16, 'square', 0.05, 0.12 + i * 0.16)); break;
      case 'warp': [
        523
        ,784
        ,1047
        ,1568
        ,2093
      ].forEach((f, i) => this.tone(f, 0.12, 'triangle', 0.07, i * 0.07)); break;
      case 'fall': [
        880
        ,740
        ,587
        ,440
        ,330
        ,220
        ,147
      ].forEach((f, i) => this.tone(f, 0.1, 'square', 0.04, i * 0.08)); break;
      case 'attack': this.tone(180, 0.06, 'sawtooth', 0.06); this.tone(880, 0.05, 'square', 0.035, 0.03); break;
      case 'defeat': this.tone(180, 0.06, 'sawtooth', 0.06); [
        784
        ,988
        ,1319
      ].forEach((f, i) => this.tone(f, 0.07, 'square', 0.04, 0.06 + i * 0.06)); break;
      case 'pick': this.tone(988, 0.07); this.tone(1319, 0.12, 'square', 0.045, 0.07); break;
      case 'print': this.tone(659, 0.08, 'triangle', 0.09); break;
      case 'crash': this.tone(110, 0.25, 'sawtooth', 0.07); this.tone(73, 0.3, 'square', 0.05, 0.06); break;
      case 'ok': [
        523
        ,659
        ,784
      ].forEach((f, i) => this.tone(f, 0.09, 'square', 0.045, i * 0.07)); break;
      case 'clear': [
        523
        ,659
        ,784
        ,1047
        ,784
        ,1047
        ,1319
      ].forEach((f, i) => this.tone(f, 0.13, 'square', 0.045, i * 0.1)); break;
      case 'fail': [
        392
        ,330
        ,262
      ].forEach((f, i) => this.tone(f, 0.13, 'square', 0.045, i * 0.11)); break;
    }
  }
};
// 画面へのタッチやキー入力のたびに、音を出せる状態にしておく
window.addEventListener('pointerdown', () => Sfx.ensure(), {
  capture: true
});
window.addEventListener('keydown', () => Sfx.ensure(), {
  capture: true
});
document.addEventListener('visibilitychange', () => { if (!document.hidden && Sfx.ac && Sfx.ac.state !== 'running') Sfx.ac.resume().catch(() => { }); });

// ---------- 盤面の描画 ----------
// ドット絵（16×16）。1文字が1ドットで、文字ごとの色は PAL で決める。「.」は透明
const SPR = {
  hero: [ // 上向き（向きに合わせて回転）
    '..........s.....'
    ,'..........s.....'
    ,'.........sss....'
    ,'..........y.....'
    ,'.....kkkkkyk....'
    ,'....kHHHHHkk....'
    ,'...kHvvvvvHk....'
    ,'.bbkHHHHHHHkk...'
    ,'.bBkHHHHHHHkhk..'
    ,'.bBkHHHHHHHkk...'
    ,'.bbkkHHHHHkk....'
    ,'...rkkkkkkr.....'
    ,'...rrrrrrrr.....'
    ,'....rrrrrr......'
    ,'.....rrrr.......'
    ,'................'
  ]
  ,slime: [
    '................'
    ,'................'
    ,'................'
    ,'................'
    ,'......kkkk......'
    ,'....kkggggkk....'
    ,'...kgwggggggk...'
    ,'..kgwwgggggggk..'
    ,'..kggeggggeggk..'
    ,'.kgggeggggegggk.'
    ,'.kggggggggggggk.'
    ,'.kgggggmmgggggk.'
    ,'..kkggggggggkk..'
    ,'....kkkkkkkk....'
    ,'................'
    ,'................'
  ]
  ,goblin: [
    '................'
    ,'...k........k...'
    ,'...kk......kk...'
    ,'....kkkkkkkk....'
    ,'...kooooooook...'
    ,'..kooooooooook..'
    ,'..kooyyooyyook..'
    ,'..kooooooooook..'
    ,'..koottttttook..'
    ,'...kooooooook...'
    ,'..kkbbbbbbbbkk..'
    ,'.kobbbbbbbbbbok.'
    ,'.kobbbbbbbbbbok.'
    ,'..kkbbbkkbbbkk..'
    ,'...kkk....kkk...'
    ,'................'
  ]
  ,king: [
    '.k............k.'
    ,'.kk....yy....kk.'
    ,'..kk..yyyy..kk..'
    ,'...kkyyyyyykk...'
    ,'....kppppppk....'
    ,'...kppppppppk...'
    ,'..kpprrpprrppk..'
    ,'..kppppppppppk..'
    ,'..kppwkwwkwppk..'
    ,'...kppppppppk...'
    ,'.ccckddddddkccc.'
    ,'cccckddddddkcccc'
    ,'cc.kddddddddk.cc'
    ,'c..kddddddddk..c'
    ,'...kkkkkkkkkk...'
    ,'................'
  ]
  ,flagA: [
    '................'
    ,'....kffffff.....'
    ,'....kfgfffff....'
    ,'....kffffffff...'
    ,'....kfffffff....'
    ,'....kffffff.....'
    ,'....k...........'
    ,'....k...........'
    ,'....k...........'
    ,'....k...........'
    ,'....k...........'
    ,'....k...........'
    ,'...kkk..........'
    ,'..kkkkk.........'
    ,'................'
    ,'................'
  ]
  ,flagB: [
    '................'
    ,'....kfffff......'
    ,'....kfgffffff...'
    ,'....kffffffff...'
    ,'....kfffffffff..'
    ,'....kffffffff...'
    ,'....k...........'
    ,'....k...........'
    ,'....k...........'
    ,'....k...........'
    ,'....k...........'
    ,'....k...........'
    ,'...kkk..........'
    ,'..kkkkk.........'
    ,'................'
    ,'................'
  ]
};
// ドット絵の色。heroDown はやられたときの暗い色
const PAL = {
  heroDown: {
    s: '#7a7f8c'
    ,y: '#7d7560'
    ,k: '#120f26'
    ,H: '#5f6676'
    ,v: '#1b1840'
    ,b: '#3e4a66'
    ,B: '#5d6a86'
    ,h: '#8a7a6a'
    ,r: '#5e3a3a'
  }
  ,hero: {
    s: '#e8eef7'
    ,y: '#ffcc3d'
    ,k: '#120f26'
    ,H: '#a9bde0'
    ,v: '#1b1840'
    ,b: '#3b6fd8'
    ,B: '#8fb4ff'
    ,h: '#f1c18c'
    ,r: '#d9443a'
  }
  ,slime: {
    k: '#0d1830'
    ,g: '#4aa8ff'
    ,w: '#d6ecff'
    ,e: '#0d1830'
    ,m: '#0d1830'
  }
  ,goblin: {
    k: '#12200a'
    ,o: '#8cc84b'
    ,y: '#ffe14d'
    ,t: '#f4f1e0'
    ,b: '#8a5a3a'
  }
  ,king: {
    k: '#14081f'
    ,y: '#ffcc3d'
    ,p: '#9b5de5'
    ,r: '#ff3b3b'
    ,w: '#ffffff'
    ,c: '#5b2a86'
    ,d: '#2b1240'
  }
  ,flag: {
    k: '#ece6d0'
    ,f: '#ffcc3d'
    ,g: '#fff1b8'
  }
};
// 章ごとの盤面の配色。floorA・floorB は市松模様の床、wall は壁の絵の種類（木・岩・レンガ）
const THEMES = {
  grass: {
    floorA: '#3e7a3a'
    ,floorB: '#3a7336'
    ,dot: '#56974a'
    ,wall: 'tree'
    ,w1: '#1e4a28'
    ,w2: '#2f6e3a'
    ,w3: '#5b3a22'
    ,ground: '#2c5a2c'
  }
  ,cave: {
    floorA: '#5a4a3c'
    ,floorB: '#544536'
    ,dot: '#6e5c49'
    ,wall: 'rock'
    ,w1: '#3a3038'
    ,w2: '#5b4f5a'
    ,w3: '#241d24'
  }
  ,forest: {
    floorA: '#2f5a3a'
    ,floorB: '#2b5435'
    ,dot: '#3f7049'
    ,wall: 'tree'
    ,w1: '#0f2c1d'
    ,w2: '#1d4a2e'
    ,w3: '#4a2f1c'
    ,ground: '#1d3d26'
  }
  ,tower: {
    floorA: '#4a4f66'
    ,floorB: '#454a60'
    ,dot: '#5c627c'
    ,wall: 'brick'
    ,w1: '#6b7290'
    ,w2: '#8c93b3'
    ,w3: '#3a3f55'
  }
  ,castle: {
    floorA: '#2b255e'
    ,floorB: '#272156'
    ,dot: '#3b3479'
    ,wall: 'brick'
    ,w1: '#6a4fb6'
    ,w2: '#8b72df'
    ,w3: '#35286c'
  }
  ,temple: {
    floorA: '#3a4660'
    ,floorB: '#36415a'
    ,dot: '#4d5b78'
    ,wall: 'brick'
    ,w1: '#2f7d7a'
    ,w2: '#4fb3ad'
    ,w3: '#1a4846'
  }
  ,demon: {
    floorA: '#3a1a24'
    ,floorB: '#341720'
    ,dot: '#4d2330'
    ,wall: 'brick'
    ,w1: '#6a2030'
    ,w2: '#8f3346'
    ,w3: '#2a0c14'
  }
};
// 盤面で使うそのほかの色
const C = {
  sky: '#0e0b21'
  ,star: '#5a5296'
  ,gold: '#ffcc3d'
  ,pad: '#4a3a1a'
  ,tower: '#41d6be'
  ,towerDk: '#23907e'
  ,ink: '#f3eedc'
  ,hp: '#ff5470'
};

// ドット絵を描く。p は1ドットの大きさ（px）。
// 同じ色が横に続くところはまとめて1つの四角で塗る（すき間が出ないよう、少し大きめに塗る）
function drawSprite(ctx, spr, pal, x, y, p) {
  for (let r = 0; r < 16; r++) {
    const row = spr[r]; let c = 0;
    while (c < 16) {
      const ch = row[c];
      if (ch === '.' || ch === undefined) { c++; continue; }
      let e = c + 1; while (e < 16 && row[e] === ch) e++;
      ctx.fillStyle = pal[ch];
      ctx.fillRect(x + c * p, y + r * p, (e - c) * p + 0.35, p + 0.35);
      c = e;
    }
  }
}
// 作品で新しく使うドット絵・色・章の配色を追加する（stages.js の GAME）
Object.assign(SPR, GAME.sprites);
Object.assign(PAL, GAME.palettes);
Object.assign(THEMES, GAME.themes);
// 魔物の絵はHPで決める（作品ごとの GAME.monsters。1作目は 7 以上は魔王、2 以上はゴブリン、1 はスライム）。
// マップに mon（絵の名前）があれば、HPに関係なくその絵にする
const monSprite = (hp, name) => { const n = name || (GAME.monsters.find(([min]) => hp >= min) || GAME.monsters[GAME.monsters.length - 1])[1]; return [
  n
  ,PAL[n]
]; };

// 盤面（canvas）。動かないもの（床・壁・崖・塔）は layer に一度だけ描いておき、
// 毎フレーム、その上に門・魔物・勇者・演出を描き重ねる。
//   T：1マスの大きさ（px）　pose：勇者の今の位置と向き（a は向きを 90 度単位で表した数）
//   from・to・t0・dur：動きのアニメーション　〜T0：各演出が始まった時刻（-1 は演出なし）
const Board = {
  cv: $('board')
  ,ctx: $('board').getContext('2d')
  ,layer: document.createElement('canvas')
  ,T: 32
  ,dpr: 1
  ,w: null
  ,v: null
  ,theme: THEMES.grass
  ,pose: {
    r: 0
    ,c: 0
    ,a: 0
  }
  ,from: null
  ,to: null
  ,t0: 0
  ,dur: 1
  ,bumpT0: -1
  ,lungeT0: -1
  ,failT0: -1
  ,failTitle: ''
  ,failDown: false
  ,leaveT0: -1
  ,leaveDir: 1
  ,fallT0: -1
  ,parts: []
  ,flashes: new Map()
  ,slashes: []
  // 新しいマップを表示する（演出もすべて消す）
  ,set(world, variant, theme) { this.cpLast = undefined; this.cpT0 = 0; this.w = world; this.v = variant; if (theme) this.theme = THEMES[theme]; this.layout(); this.snap(); this.parts = []; this.slashes = []; this.failT0 = -1; this.leaveT0 = -1; this.fallT0 = -1; $('failBanner').hidden = true; this.say(null); }
  // 盤面の枠に入る、いちばん大きなマスの大きさを決める。高解像度の画面では dpr 倍で描いてくっきりさせる
  ,layout() {
    const w = this.w; if (!w) return;
    const area = $('boardArea');
    const W = Math.max(40, area.clientWidth), H = Math.max(40, area.clientHeight);
    this.T = Math.max(6, Math.min(64, Math.floor(Math.min(W / w.cols, H / w.rows))));
    this.dpr = Math.min(3, window.devicePixelRatio || 1);
    // canvas は盤面の枠いっぱいにする。マップは中央に置き（ox, oy だけずらす）、まわりの余白は壁のタイルで埋める
    const pw = W, ph = H;
    this.ox = Math.floor((W - w.cols * this.T) / 2); this.oy = Math.floor((H - w.rows * this.T) / 2);
    for (const c of [
      this.cv
      ,this.layer
    ]) { c.width = Math.round(pw * this.dpr); c.height = Math.round(ph * this.dpr); }
    this.cv.style.width = pw + 'px'; this.cv.style.height = ph + 'px';
    this.renderLayer();
  }
  // 動かないもの（床・壁・崖・空・塔・ラベル）を layer に描く
  ,renderLayer() {
    const w = this.w, T = this.T, p = T / 16, g = this.layer.getContext('2d'), th = this.theme;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.layer.width, this.layer.height);
    g.setTransform(this.dpr, 0, 0, this.dpr, this.ox * this.dpr, this.oy * this.dpr);
    // マップの外（余白）も、ずらした分だけ広げてタイルを描く
    const r0 = -Math.ceil(this.oy / T), r1 = w.rows - 1 + Math.ceil(this.oy / T) + 1, c0 = -Math.ceil(this.ox / T), c1 = w.cols - 1 + Math.ceil(this.ox / T) + 1;
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const inside = r >= 0 && r < w.rows && c >= 0 && c < w.cols, x = c * T, y = r * T, seed = (((r % 5) + 5) * 7 + ((c % 5) + 5) * 13) % 5;
      // マップの外で、崖（O）のまっすぐ先にあるマスは、谷の続き（暗い穴）にする
      // マップの外で、いちばん近いマスが空（-）なら空を続ける
      let ch = w.cell(r, c);
      if (!inside) { const rr = Math.max(0, Math.min(w.rows - 1, r)), cc = Math.max(0, Math.min(w.cols - 1, c)); if (w.cell(rr, cc) === 'O' && (r === rr || c === cc)) { g.fillStyle = '#05030c'; g.fillRect(x, y, T, T); continue; } if (w.cell(rr, cc) === '-') ch = '-'; }
      if (ch === '#') {
        // 壁：章の配色に合わせて、レンガ・岩・木のどれかを描く
        if (th.wall === 'brick') {
          g.fillStyle = th.w1; g.fillRect(x, y, T, T);
          for (let k = 0; k < 4; k++) {
            const y0 = y + k * 4 * p;
            g.fillStyle = th.w3; g.fillRect(x, y0, T, p);
            const o = k % 2 ? 0 : 4 * p;
            g.fillRect(x + o, y0, p, 4 * p); g.fillRect(x + o + 8 * p, y0, p, 4 * p);
            g.fillStyle = th.w2; g.fillRect(x, y0 + p, T, p * 0.7);
          }
        } else if (th.wall === 'rock') {
          g.fillStyle = th.w3; g.fillRect(x, y, T, T);
          g.fillStyle = th.w1; g.fillRect(x + p, y + p, 14 * p, 14 * p);
          g.fillStyle = th.w2; g.fillRect(x + (2 + seed) * p, y + 3 * p, 5 * p, 3 * p); g.fillRect(x + 8 * p, y + (8 + seed % 3) * p, 5 * p, 3 * p);
          g.fillStyle = th.w3; g.fillRect(x + (4 + seed) * p, y + 10 * p, 2 * p, p);
        } else {
          g.fillStyle = th.ground; g.fillRect(x, y, T, T);
          g.fillStyle = th.w3; g.fillRect(x + 7 * p, y + 11 * p, 2 * p, 4 * p);
          g.fillStyle = th.w1; g.fillRect(x + 3 * p, y + 2 * p, 10 * p, 10 * p); g.fillRect(x + 2 * p, y + 4 * p, 12 * p, 6 * p);
          g.fillStyle = th.w2; g.fillRect(x + 4 * p, y + 3 * p, 4 * p, 3 * p); g.fillRect(x + 3 * p, y + 5 * p, 2 * p, 2 * p);
        }
      } else if (ch === 'O') {
        // 崖：内側に地面のふち、外側は底の見えない谷
        const out = r === 0 ? [
          0
          ,-1
        ] : r === w.rows - 1 ? [
          0
          ,1
        ] : c === 0 ? [
          -1
          ,0
        ] : [
          1
          ,0
        ];
        g.fillStyle = '#05030c'; g.fillRect(x, y, T, T);
        const rim = (k, depth, col) => { g.fillStyle = col; for (let i = 0; i < 16; i++) { const d = (depth + ((i * 7 + r * 3 + c) % 3)) * p; if (out[0] === 1) g.fillRect(x, y + i * p, d, p + 0.3); else if (out[0] === -1) g.fillRect(x + T - d, y + i * p, d, p + 0.3); else if (out[1] === 1) g.fillRect(x + i * p, y, p + 0.3, d); else g.fillRect(x + i * p, y + T - d, p + 0.3, d); } };
        rim(0, 6, '#2a1f2a'); rim(0, 3, th.floorA);
        g.fillStyle = '#1a1424'; for (let i = 0; i < 3; i++) g.fillRect(x + ((i * 5 + r * 7 + c * 3) % 12 + 2) * p, y + ((i * 9 + r + c * 5) % 12 + 2) * p, p, p);
      } else if (ch === '-') {
        g.fillStyle = C.sky; g.fillRect(x, y, T, T);
        if (seed === 0) { g.fillStyle = C.star; g.fillRect(x + ((r * 5 + c * 3) % 12 + 2) * p, y + ((r * 3 + c * 7) % 12 + 2) * p, p, p); }
      } else {
        // 床：市松模様に、小さな点を散らす
        g.fillStyle = (r + c) % 2 ? th.floorA : th.floorB; g.fillRect(x, y, T, T);
        g.fillStyle = th.dot; g.fillRect(x + (2 + seed * 2) * p, y + (3 + seed) * p, p, p); g.fillRect(x + 12 * p, y + (11 - seed) * p, p, p);

      }
    }
    // 塔のステージ：配列 Takasa の高さの塔と、その値・添字を描く
    if (this.v && this.v.towers) {
      // 塔は、勇者が歩く行（下から2行目）の上に立てる。空の行の高さに合わせて大きさを決める
      const arr = this.v.towers, bottom = (w.rows - 2) * T, unit = (bottom - T * 0.75) / 10;
      g.textAlign = 'center'; g.textBaseline = 'bottom';
      arr.forEach((h, i) => {
        const cx = (1 + i) * T, bw = T * 0.62, bx = cx + (T - bw) / 2, bh = h * unit;
        g.fillStyle = C.towerDk; g.fillRect(bx, bottom - bh, bw, bh);
        g.fillStyle = C.tower; g.fillRect(bx, bottom - bh, bw - p * 2, bh);
        g.fillStyle = C.towerDk;
        for (let k = 1; k < h; k++) g.fillRect(bx, bottom - k * unit, bw, Math.max(1, p * 0.6));
        g.fillStyle = C.gold; g.font = Math.round(T * 0.5) + 'px DotGothic16, monospace';
        g.fillText(String(h), cx + T / 2, bottom - bh - 2);
        g.fillStyle = C.ink; g.font = Math.round(T * 0.34) + 'px DotGothic16, monospace';
        g.textBaseline = 'middle'; g.fillText('[' + i + ']', cx + T / 2, (w.rows - 0.5) * T); g.textBaseline = 'bottom';
      });
    }
    // 配列のステージ：マスの上に添字のラベル（[0] や HP[1]）を描く
    if (this.v && this.v.labels) {
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = Math.round(T * 0.3) + 'px DotGothic16, monospace';
      for (const lb of this.v.labels) {
        const tw = g.measureText(lb.text).width + T * 0.16;
        g.fillStyle = 'rgba(15,12,34,.75)'; g.fillRect(lb.c * T + T / 2 - tw / 2, 2.3 * T, tw, T * 0.4);
        g.fillStyle = C.ink; g.fillText(lb.text, lb.c * T + T / 2, 2.5 * T);
      }
    }
  }
  // アニメーションを打ち切り、勇者を今の位置にぴたりと置く
  ,snap() { const w = this.w; this.pose = {
    r: w.r
    ,c: w.c
    ,a: w.d
  }; this.to = null; }
  ,vd() { return Sfx.latency() * 1000 + (S.prog.av || 0); } // 音の遅れぶん、画面の動きも遅らせてそろえる
  // 今の位置から、World の新しい位置・向きへ dur ミリ秒かけて動かす。向きはなるべく近い回り方で回す
  ,animateTo(dur) {
    const now = performance.now(), cur = this.current(now - this.vd()), w = this.w;
    const base = Math.round(cur.a);
    let tgtA = base + (((w.d - base) % 4 + 4) % 4); if (tgtA - base === 3) tgtA = base - 1;
    this.from = cur; this.to = {
      r: w.r
      ,c: w.c
      ,a: tgtA
    }; this.t0 = now; this.dur = Math.max(1, dur);
  }
  // 時刻 now での勇者の位置と向き（動きの始めと終わりをゆっくりにする）
  ,current(now) {
    if (!this.to) return this.pose;
    const k = Math.min(1, (now - this.t0) / this.dur), e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
    const f = this.from, t = this.to;
    const p = {
      r: f.r + (t.r - f.r) * e
      ,c: f.c + (t.c - f.c) * e
      ,a: f.a + (t.a - f.a) * e
    };
    if (k >= 1) { this.pose = {
      ...t
    }; this.to = null; }
    return p;
  }
  // 壁や魔物にぶつかった演出／攻撃の演出（勇者が前に出る・魔物が光ってゆれる・倒したら光の粒が飛ぶ）
  ,bump() { this.bumpT0 = performance.now(); }
  ,attack(hit, killed) {
    const now = performance.now();
    this.lungeT0 = now;
    this.flashes.set(hit.r + ',' + hit.c, now);
    this.slashes.push({
      r: hit.r
      ,c: hit.c
      ,t0: now
    });
    if (killed) for (let i = 0; i < 12; i++) { const a = Math.PI * 2 * i / 12; this.parts.push({
      x: hit.c + 0.5
      ,y: hit.r + 0.5
      ,vx: Math.cos(a) * 2.4
      ,vy: Math.sin(a) * 2.4 - 0.8
      ,life: 1
      ,col: i % 2 ? '#ffffff' : '#c9b8ff'
    }); }
  }
  // 毎フレームの描画。now0 は今の時刻、dt は前のフレームからの秒数。
  // 音の遅れ（vd）のぶんだけ時刻を戻して描き、効果音と動きがそろって見えるようにする
  ,draw(now0, dt) {
    const now = now0 - this.vd();
    const w = this.w; if (!w) return;
    const ctx = this.ctx, T = this.T, p = T / 16;
    // 失敗した直後は、盤面を左右にゆらす
    const sh = this.failT0 >= 0 && now - this.failT0 < 420 ? Math.round(Math.sin((now - this.failT0) / 22) * 4 * (1 - (now - this.failT0) / 420)) : 0;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.cv.width, this.cv.height);
    ctx.drawImage(this.layer, sh * this.dpr, 0);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, (sh + this.ox) * this.dpr, this.oy * this.dpr);
    if (w.goal) {
      // 光の門：色がめぐる四角い輪
      const gx = w.goal.c * T, gy = w.goal.r * T, ph = Math.floor(now / 160);
      const cols = [
        '#ffffff'
        ,'#9ff3e4'
        ,'#41d6be'
        ,'#2a8fa0'
        ,'#ffcc3d'
      ];
      for (let k = 0; k < 5; k++) {
        const inset = (1 + k * 1.4) * p, sz = T - inset * 2;
        ctx.fillStyle = cols[(k + ph) % cols.length];
        ctx.fillRect(gx + inset, gy + inset, sz, p); ctx.fillRect(gx + inset, gy + inset + sz - p, sz, p);
        ctx.fillRect(gx + inset, gy + inset, p, sz); ctx.fillRect(gx + inset + sz - p, gy + inset, p, sz);
      }
      ctx.fillStyle = 'rgba(255,255,255,' + (0.35 + 0.25 * Math.sin(now / 200)) + ')';
      ctx.fillRect(gx + 7 * p, gy + 7 * p, 2 * p, 2 * p);
    }
    // 魔物（攻撃を受けた直後は白く光ってゆれる）と、右上のHP
    for (const [key, hp] of w.mon) {
      const [r, c] = key.split(',').map(Number);
      const [name, pal] = monSprite(w.maxHp.get(key), this.v && this.v.mon);
      const fl = this.flashes.get(key);
      const shake = fl && now - fl < 260 ? Math.round(Math.sin((now - fl) / 18) * 1.5) * p : 0;
      const bob = name === 'slime' ? Math.round(Math.sin(now / 260 + r + c) * 1) * p : 0;
      if (this.v && this.v.split) { // 合体スライム：小さなスライムを匹数ぶん並べ、1匹ずつHPを表示
        const { n, h } = this.v.split, s = T / 2, q = p / 2, off = n <= 2 ? T / 4 : 0;
        ctx.font = Math.max(7, Math.round(T * 0.26)) + 'px DotGothic16, monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        // HP は手前（勇者に近い左の列）のスライムから減らす：左上 → 左下 → 右上 → 右下 の順に消える
        const order = [
          ...Array(n).keys()
        ].sort((a, b) => (a % 2) - (b % 2) || a - b);
        for (let i = 0; i < n; i++) {
          const rank = order.indexOf(i), hi = Math.max(0, Math.min(h, hp - (n - 1 - rank) * h)); if (!hi) continue;
          const x = c * T + (i % 2) * s + shake, y = r * T + Math.floor(i / 2) * s + off + bob;
          drawSprite(ctx, SPR.slime, PAL.slime, x, y, q);
          ctx.fillStyle = '#120f26'; ctx.fillRect(x + s * 0.55, y, s * 0.45, s * 0.42);
          ctx.fillStyle = C.hp; ctx.fillText(String(hi), x + s * 0.775, y + s * 0.22);
        }
        if (fl && now - fl < 140) { ctx.fillStyle = 'rgba(255,255,255,.45)'; ctx.fillRect(c * T, r * T, T, T); }
        continue;
      }
      drawSprite(ctx, SPR[name], pal, c * T + shake, r * T + bob, p);
      if (fl && now - fl < 140) { ctx.fillStyle = 'rgba(255,255,255,.55)'; ctx.fillRect(c * T + 2 * p, r * T + 2 * p, 12 * p, 12 * p); }
      // HP表示
      const bw = Math.max(9 * p, 7), bh = Math.max(6 * p, 7), bx = c * T + T - bw - p * 0.5, by = r * T + p * 0.5;
      ctx.fillStyle = '#120f26'; ctx.fillRect(bx, by, bw, bh);
      ctx.fillStyle = C.hp; ctx.font = Math.max(7, Math.round(bh * 1.05)) + 'px DotGothic16, monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(hp), bx + bw / 2, by + bh / 2 + 0.5);
    }
    // 勇者：ぶつかる・攻撃する・ワープ・落下・やられた の演出を位置や回転、大きさ、色に反映して描く
    // labelVar があれば、その変数と同じ番号のラベル（マスの番号）を金色で囲む（例：i ＝ 勇者が立つマスの番号）
    if (this.v && this.v.labelVar && this.v.labels && R.runner && R.runner.w === w) {
      const val = R.runner.ctx.vars[this.v.labelVar], lb = this.v.labels.find(x => x.text === String(val));
      if (lb) { ctx.strokeStyle = C.gold; ctx.lineWidth = Math.max(2, p * 1.5); const bw = T * 0.62, bh = T * 0.5; ctx.strokeRect(lb.c * T + T / 2 - bw / 2, 2.25 * T, bw, bh); }
    }
    const ps = this.current(now);
    if (this.sayText != null) { if (this.sayHide && now > this.sayUntil) this.say(null); else this.placeSpeech(); }
    let ox = 0, oy = 0;
    const d = DIRS[((Math.round(ps.a) % 4) + 4) % 4];
    if (this.bumpT0 >= 0) {
      const k = (now - this.bumpT0) / 320;
      if (k >= 1) this.bumpT0 = -1; else { const s = Math.sin(k * Math.PI) * 0.28; ox = d[1] * s; oy = d[0] * s; }
    }
    if (this.lungeT0 >= 0) {
      const k = (now - this.lungeT0) / 220;
      if (k >= 1) this.lungeT0 = -1; else { const s = Math.sin(k * Math.PI) * 0.35; ox += d[1] * s; oy += d[0] * s; }
    }
    let alpha = 1, extraRot = 0, pal = PAL.hero, ang = ps.a;
    let scale = 1;
    if (this.leaveT0 >= 0) { // ワープ：回転しながら小さくなって光に消える
      const k = Math.min(1, (now - this.leaveT0) / 1000);
      ang = ps.a + k * k * 8; scale = 1 - k * 0.9; alpha = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3; oy -= k * 0.4;
    }
    if (this.fallT0 >= 0 && now >= this.fallT0) { // 崖から落ちる
      const k = Math.min(1, (now - this.fallT0) / 800);
      ang = ps.a + k * 3; scale = 1 - k * 0.85; alpha = 1 - k * 0.8; pal = PAL.heroDown;
    }
    if (this.failT0 >= 0 && this.failDown) {
      const k = Math.min(1, (now - this.failT0) / 350);
      extraRot = k * 0.5; pal = PAL.heroDown;
    }
    if (alpha > 0) {
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate((ps.c + 0.5 + ox) * T, (ps.r + 0.5 + oy) * T);
      ctx.rotate((ang + extraRot) * Math.PI / 2);
      ctx.scale(scale, scale);
      drawSprite(ctx, SPR.hero, pal, -T / 2, -T / 2, p);
      ctx.restore();
    }
    // 仲間の妖精：繰り返しを実行しているあいだ、繰り返し1つにつき1体が勇者のそばに浮かんで回数を見せる。
    // 外側の繰り返しはアイ（勇者の左上）、内側はジェイ（右上）。頭の上の札は「変数名 ｜ 値」、条件の繰り返しは「回数 ｜ 何回目」
    const cps = GAME.companions || [], loops = cps.length && R.runner && R.runner.w === w ? (R.runner.ctx.loops || []) : [];
    const tags = loops.map(l => l.v != null ? [
      l.v
      ,l.scope[l.v]
    ] : [
      '回数'
      ,l.count
    ]).filter(([, v]) => typeof v === 'number');
    if (tags.length && alpha > 0) {
      const s2 = T * 0.62, q = s2 / 16, fs = Math.max(8, Math.round(T * 0.3)), bh = fs * 1.2;
      this.cpLast = this.cpLast || {};
      tags.forEach(([nm, cv], k2) => {
        const cp = cps[k2 % cps.length]; if (!SPR[cp.sprite]) return;
        const bobA = Math.sin(now / 220 + k2 * 1.7) * T * 0.05;
        const fx = this.fairyX(ps.c + ox, k2), fy = Math.max(0, (ps.r + oy) * T - T * 0.42 + bobA);
        drawSprite(ctx, SPR[cp.sprite], PAL[cp.sprite], fx, fy, q);
        // 値が変わったら、札をはずませて、増えた分（+1 など）を浮かび上がらせる
        const key = k2 + ':' + nm, st = this.cpLast[key] || (this.cpLast[key] = {
          v: cv
          ,t0: 0
          ,d: 0
        });
        if (st.v !== cv) { st.d = cv - st.v; st.v = cv; st.t0 = now; }
        const k = st.t0 ? (now - st.t0) / 500 : 1, pop = k >= 0 && k < 1 ? 1 + 0.45 * Math.sin(k * Math.PI) : 1;
        // 札は変数の欄と同じ形：左に名前、右に値
        const tx = String(cv);
        ctx.font = fs + 'px DotGothic16, monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        const nw = ctx.measureText(nm).width + fs * 0.6, vw2 = ctx.measureText(tx).width + fs * 0.6, bw = nw + vw2;
        const cx = fx + s2 * 0.5, cy = Math.max(bh * pop / 2, fy - bh * 0.55);
        ctx.save(); ctx.translate(cx, cy); ctx.scale(pop, pop);
        ctx.fillStyle = '#1a1535'; ctx.fillRect(-bw / 2 - 1, -bh / 2 - 1, bw + 2, bh + 2);
        ctx.fillStyle = '#41d6be'; ctx.fillRect(-bw / 2, -bh / 2, nw, bh);
        ctx.fillStyle = k >= 0 && k < 1 ? '#ffcc3d' : '#fffdf2'; ctx.fillRect(-bw / 2 + nw, -bh / 2, vw2, bh);
        ctx.fillStyle = '#062a24'; ctx.fillText(nm, -bw / 2 + nw / 2, 0.5);
        ctx.fillStyle = '#1a1535'; ctx.fillText(tx, -bw / 2 + nw + vw2 / 2, 0.5);
        ctx.restore();
        if (k >= 0 && k < 1 && st.d) {
          const dt2 = (st.d > 0 ? '+' : '') + st.d, dx = cx + bw * 0.5 + fs * 1.1, dy = Math.max(fs, cy - k * T * 0.5);
          ctx.globalAlpha = 1 - k * k; ctx.font = Math.round(fs * 1.5) + 'px DotGothic16, monospace';
          ctx.lineWidth = Math.max(2, fs * 0.25); ctx.strokeStyle = '#1a1535'; ctx.strokeText(dt2, dx, dy);
          ctx.fillStyle = '#ffcc3d'; ctx.fillText(dt2, dx, dy); ctx.globalAlpha = 1;
        }
      });
    }
    // ワープの光の柱
    if (this.leaveT0 >= 0 && w.goal) {
      const k = Math.min(1, (now - this.leaveT0) / 1000), gx = w.goal.c * T, gy = w.goal.r * T;
      const a = k < 0.5 ? k * 2 : 2 - k * 2;
      ctx.fillStyle = 'rgba(200,255,245,' + (a * 0.55) + ')'; ctx.fillRect(gx + 3 * p, 0, 10 * p, gy + T);
      ctx.fillStyle = 'rgba(255,255,255,' + (a * 0.8) + ')'; ctx.fillRect(gx + 6 * p, 0, 4 * p, gy + T);
      for (let i = 0; i < 10; i++) { const yy = gy + T - ((now / 3 + i * 37) % (gy + T)); ctx.fillStyle = 'rgba(255,255,255,' + a + ')'; ctx.fillRect(gx + ((i * 5) % 12 + 2) * p, yy, p, p); }
    }
    // 攻撃の斬撃のあと
    this.slashes = this.slashes.filter(s => now - s.t0 < 240);
    for (const s of this.slashes) {
      const k = (now - s.t0) / 240;
      ctx.fillStyle = 'rgba(255,255,255,' + (1 - k) + ')';
      for (let i = 0; i < 10; i++) ctx.fillRect(s.c * T + (3 + i) * p, s.r * T + (12 - i) * p - k * 2 * p, p * 1.4, p * 1.4);
    }
    // 倒したときに飛び散る光の粒（重力で少しずつ落ちる）
    if (this.parts.length) {
      for (const q of this.parts) {
        q.x += q.vx * dt; q.y += q.vy * dt; q.vy += 4 * dt; q.life -= dt * 1.6;
        if (q.life > 0) { ctx.fillStyle = q.col || C.gold; ctx.fillRect(q.x * T - p, q.y * T - p, p * 2.2, p * 2.2); }
      }
      this.parts = this.parts.filter(q => q.life > 0);
    }
    // 失敗したときは、赤く光らせてから画面を暗くする
    if (this.failT0 >= 0) {
      const t = now - this.failT0, W = this.cv.width / this.dpr, H = this.cv.height / this.dpr;
      ctx.translate(-this.ox, -this.oy); // 失敗の色は、枠全体にかける
      if (t < 450) { ctx.fillStyle = 'rgba(255,40,70,' + (0.45 * (1 - t / 450)) + ')'; ctx.fillRect(0, 0, W, H); }
      ctx.fillStyle = 'rgba(10,4,20,' + Math.min(0.55, t / 700) + ')'; ctx.fillRect(0, 0, W, H);
    }
  }
  // 失敗の大きな表示を出す。down が真なら勇者を倒れた姿にする
  // 仲間のアイ（と頭の上の札）が画面のどこにいるか（チュートリアルで照らすため）。いなければ null
  // k2 番目の妖精の左端（マス座標の列 col は勇者のいる列）。0：勇者の左上、1：右上、2 以降はさらに左へ
  ,fairyX(col, k2) {
    const T = this.T, base = (col + 0.5) * T;
    const x = k2 === 1 ? base + T * 0.35 : base - T * 0.95 - Math.max(0, k2 - 1) * T * 0.7;
    return Math.max(0, x);
  }
  // マップ（壁で埋めた余白を除く）が画面のどこにあるか
  ,mapRect() {
    const c = this.cv.getBoundingClientRect(), w = this.w;
    if (!w) return c;
    const left = c.left + this.ox, top = c.top + this.oy, right = left + w.cols * this.T, bottom = top + w.rows * this.T;
    return {
      left
      ,top
      ,right
      ,bottom
      ,width: right - left
      ,height: bottom - top
    };
  }
  ,fairyRect() {
    const w = this.w, loops = w && R.runner && R.runner.w === w ? (R.runner.ctx.loops || []) : [];
    if (!(GAME.companions || []).length || !loops.length) return null;
    const T = this.T, ps = this.to || this.pose, c0 = this.cv.getBoundingClientRect();
    const xs = loops.map((_, k2) => this.fairyX(ps.c, k2)), fy = Math.max(0, ps.r * T - T * 0.42);
    const left = c0.left + this.ox + Math.max(0, Math.min(...xs) - T * 0.2), right = c0.left + this.ox + Math.max(...xs) + T * 1.0;
    return {
      left
      ,top: c0.top + this.oy + Math.max(0, fy - T * 0.5)
      ,right
      ,bottom: c0.top + this.oy + fy + T * 0.66
    };
  }
  ,fail(title, down) { this.failT0 = performance.now(); this.failTitle = title; this.failDown = down; const fb = $('failBanner'); fb.textContent = title; fb.hidden = false; }
  // 表示する() の吹き出しを勇者の上に出す（text が null なら消す）
  ,say(text) {
    const el = $('speech');
    this.sayText = text; this.sayHide = false;
    if (text == null) { el.hidden = true; return; }
    this.sayUntil = performance.now() + 2500; // 最低 2.5 秒は表示する
    el.textContent = text; el.hidden = false;
    el.style.animation = 'none'; void el.offsetWidth; el.style.animation = '';
    this.placeSpeech();
  }
  // 吹き出しを勇者の真上に置く。上に入りきらなければ下に置き、しっぽの位置も勇者に合わせる
  ,placeSpeech() {
    const el = $('speech');
    if (el.hidden || !this.w) return;
    const area = $('boardArea'), ar = area.getBoundingClientRect(), cr = this.cv.getBoundingClientRect();
    const ps = this.pose, T = this.T;
    const hx = cr.left - ar.left + this.ox + (ps.c + 0.5) * T, top = cr.top - ar.top + this.oy + ps.r * T;
    const w = el.offsetWidth, hgt = el.offsetHeight;
    let left = Math.max(6, Math.min(ar.width - w - 6, hx - w / 2));
    let y = top - hgt - 8, below = false;
    if (y < 4) { y = top + T + 8; below = true; }
    el.classList.toggle('below', below);
    el.style.left = left + 'px'; el.style.top = y + 'px';
    el.style.setProperty('--tail', Math.max(10, Math.min(w - 10, hx - left)) + 'px');
  }
  // 勇者が動いたら吹き出しを消す（ただし 2.5 秒たつまでは残す）
  ,sayDone() { if (this.sayText != null) this.sayHide = true; }
  // ゴールのワープ／崖からの落下（delay ミリ秒後に始める）
  ,leave() { this.snap(); this.leaveT0 = performance.now(); }
  ,fall(delay) { this.fallT0 = performance.now() + (delay || 0); }
};

// ---------- 構文の色分け ----------
// 呪文書の色分け。命令・キーワード・文字列・数・「を」をそれぞれ別の色で表示する
const CMD_HL = [
  '右を向く'
  ,'左を向く'
  ,'進む'
  ,'攻撃する'
  ,'前が壁'
  ,'右が壁'
  ,'左が壁'
  ,'前に魔物がいる'
  ,'ゴールにいる'
  ,'表示する'
  ,'要素数'
  ,'整数'
];
const KW_HL = [
  '関数'
  ,'返す'
  ,'そうでなくもし'
  ,'そうでなければ'
  ,'増やしながら'
  ,'減らしながら'
  ,'繰り返す'
  ,'もし'
  ,'ならば'
  ,'かつ'
  ,'または'
  ,'でない'
  ,'から'
  ,'まで'
  ,'ずつ'
  ,'の間'
];
const HL_RE = new RegExp('("[^"]*"?)|(' + CMD_HL.join('|') + ')(?=\\s*[(（])|(' + KW_HL.join('|') + ')|((?<![A-Za-z_0-9])[0-9]+(?:\\.[0-9]+)?)|((?<=\\s)を(?=\\s))', 'g');
// 1行の文字列を、色分けした HTML にする
function hlSeg(t) {
  let html = '', last = 0, m;
  HL_RE.lastIndex = 0;
  while ((m = HL_RE.exec(t))) {
    if (!m[0]) { HL_RE.lastIndex++; continue; }
    html += esc(t.slice(last, m.index));
    const cls = m[1] ? 'c-str' : m[2] ? 'c-cmd' : m[4] ? 'c-num' : 'c-kw';
    html += '<span class="' + cls + '">' + esc(m[0]) + '</span>';
    last = m.index + m[0].length;
  }
  return html + esc(t.slice(last));
}

// ---------- 進行状況 ----------
// クリアしたか（★が1つ以上）
const cleared = id => (S.prog.stars[id] || 0) > 0;
const ALL_OPEN = false; // true にすると、すべてのステージを最初から選べる（確認用）
// 遊べるか：最初のステージか、1つ前のステージをクリアしていれば遊べる
const unlocked = id => ALL_OPEN || id === 0 || cleared(id - 1);
// 章の最初のステージが遊べるなら、その章は開いている
const chapterUnlocked = ch => unlocked(STAGES.find(s => s.ch === ch).id);
// 遊べるステージがある、いちばん先の章
function maxChapter() { let m = 1; for (const st of STAGES) if (unlocked(st.id)) m = Math.max(m, st.ch); return m; }

// ---------- 呪文書（コード）と解答群 ----------
// 呪文書で印をつけている行（cur：実行中の行、err：エラーの行。0 は印なし）
const Ed = {
  cur: 0
  ,err: 0
};
// 空欄 k の選択肢のうち、いちばん長いもの（画面の大きさを決めるときに使う）
function longestOpt(k) { return S.st.blanks[k].opts.reduce((a, o) => o.length > a.length ? o : a, ''); }
// 空欄のボタン。選んだ選択肢を中に表示する（longest のときは、いちばん長い選択肢を入れて幅をはかる）
function blankHtml(k, longest) {
  const b = S.st.blanks[k], p = S.picks[k];
  const txt = longest ? longestOpt(k) : (p != null ? b.opts[p] : null);
  const sel = k === S.cur ? ' sel' : '';
  if (txt == null) return '<button class="blank empty' + sel + '" data-k="' + k + '" aria-label="空欄' + k + '"><span class="k">' + k + '</span></button>';
  return '<button class="blank' + sel + '" data-k="' + k + '" aria-label="空欄' + k + '"><span class="k">' + k + '</span><span>' + hlSeg(txt) + '</span></button>';
}
// 呪文書を表示する。1行ずつ、行番号・字下げの縦線・中身（空欄はボタン）を並べる。
// 字下げ1段（空白2つ）ごとに縦線を1本引き、ブロックの最後の行では線の下を折り曲げる（共通テストの ⎿ の形）
function renderCode(longest) {
  const lines = S.st.code.split('\n');
  const inds = lines.map(l => /^ */.exec(l)[0].length / 2);
  const cv = $('codeView'), sl = cv.scrollLeft;
  cv.innerHTML = '<div class="code-in">' + lines.map((l, i) => {
    const lv = inds[i], nx = i + 1 < lines.length ? inds[i + 1] : 0;
    let bars = '';
    for (let k = 0; k < lv; k++) bars += '<span class="ib' + (nx <= k ? ' end' : '') + '"></span>';
    const text = l.slice(lv * 2);
    let out = '', last = 0;
    text.replace(BLANK_RE, (m, k, off) => { out += hlSeg(text.slice(last, off)) + blankHtml(k, longest); last = off + m.length; return m; });
    out += hlSeg(text.slice(last));
    return '<div class="row" data-line="' + (i + 1) + '"><span class="ln">' + (i + 1) + '</span>' + bars + '<span class="txt">' + out + '</span></div>';
  }).join('') + '</div>';
  cv.scrollLeft = sl;
  markLine(Ed.cur, Ed.err);
  if (!longest) updateScrollNote();
}
// 呪文書が枠からはみ出しているときは「スクロールできます」と知らせる
function updateScrollNote() {
  const cv = $('codeView'), n = $('scrollNote');
  const h = cv.scrollWidth > cv.clientWidth + 2, v = cv.scrollHeight > cv.clientHeight + 2;
  n.hidden = !(h || v);
  n.textContent = h && v ? '呪文書は上下・左右にスクロールできます' : h ? '呪文書は左右にスクロールできます' : '呪文書は上下にスクロールできます';
}
// いちばん端までスクロールしたら、知らせの文を変える
$('codeView').addEventListener('scroll', () => {
  const cv = $('codeView'), n = $('scrollNote');
  if (!n.hidden && cv.scrollLeft + cv.clientWidth >= cv.scrollWidth - 2 && cv.scrollTop + cv.clientHeight >= cv.scrollHeight - 2) n.textContent = 'スクロールで全体が見られます';
});
const MARK = [
  '0'
  ,'1'
  ,'2'
  ,'3'
  ,'4'
  ,'5'
];
// 解答群を表示する。空欄が2つ以上あれば、上に空欄の切り替えボタンを出す
function renderChoices(forKey) {
  const st = S.st, k = forKey || S.cur, b = st.blanks[k], keys = blankKeys(st);
  $('chTitle').innerHTML = '空欄<span class="k">' + k + '</span>の解答群';
  $('chNav').innerHTML = keys.length > 1 ? keys.map(x => '<button data-k="' + x + '" class="' + (x === S.cur ? 'cur ' : '') + (S.picks[x] != null ? 'done' : '') + '" aria-label="空欄' + x + 'へ">' + x + '</button>').join('') : '';
  $('opts').innerHTML = b.opts.map((o, i) => '<button class="opt' + (S.picks[k] === i ? ' on' : '') + '" data-i="' + i + '"><span class="mk">' + MARK[i] + '</span><code>' + hlSeg(o) + '</code></button>').join('');
  // 選択肢の文字が欄に入りきらなければ1列にする（「…」で切らない）
  const box = $('opts'); box.classList.remove('one');
  if ([
    ...box.querySelectorAll('.opt code')
  ].some(c => c.scrollWidth > c.clientWidth + 1)) box.classList.add('one');
}
// 実行中の行・エラーの行に印をつけ、見えていなければそこまでスクロールする
function markLine(cur, err) {
  Ed.cur = cur || 0; Ed.err = err || 0;
  const cv = $('codeView');
  let target = null;
  for (const row of cv.querySelectorAll('.row')) {
    const n = +row.dataset.line;
    row.classList.toggle('err', n === Ed.err);
    row.classList.toggle('cur', n === Ed.cur && n !== Ed.err);
    if (n === (Ed.err || Ed.cur)) target = row;
  }
  if (target) revealInCode(target);
}
// 呪文書の中の要素が見えていなければ、その位置までスクロールする
function revealInCode(el) {
  const cv = $('codeView');
  if (!cv.contains(el)) return;
  const r = el.getBoundingClientRect(), c = cv.getBoundingClientRect();
  if (r.top < c.top + 2 || r.bottom > c.bottom - 2) cv.scrollTop += r.top - c.top - (c.height - r.height) / 2;
  if (r.left < c.left || r.right > c.right) cv.scrollLeft += r.left - c.left - 8;
}
// from 行から to 行までを枠で囲む（繰り返しの終了・条件分岐の知らせのとき）。
// kind：'loop' 繰り返し、'yes' 条件が成り立った、'no' 成り立たなかった。from が 0 なら枠を消す
function markLoop(from, to, kind) {
  for (const row of $('codeView').querySelectorAll('.row')) {
    const n = +row.dataset.line, on = !!from && n >= from && n <= to;
    row.classList.toggle('bx', on); row.classList.toggle('top', on && n === from); row.classList.toggle('bot', on && n === to);
    row.classList.toggle('yes', on && kind === 'yes'); row.classList.toggle('no', on && kind === 'no');
  }
}
// 空欄 k を選ぶ
function selectBlank(k) {
  S.cur = k; renderCode(); renderChoices();
  Coach.notify('blank');
}
// 解答群の i 番目を、選んでいる空欄に入れる。選択肢は消さず、何度でも選び直せる。
// 入れたら、まだ埋まっていない次の空欄へ移る
function pick(i) {
  const st = S.st, k = S.cur;
  if (i >= st.blanks[k].opts.length) return;
  Sfx.ensure();
  S.picks[k] = i;
  S.prog.picks[st.id] = Object.assign({}, S.picks); persist();
  if (R.running || R.finished) stopRun(true);
  Sfx.play('turn');
  const keys = blankKeys(st), idx = keys.indexOf(k);
  const nextEmpty = keys.slice(idx + 1).concat(keys.slice(0, idx)).find(x => S.picks[x] == null);
  if (nextEmpty) S.cur = nextEmpty;
  Ed.err = 0;
  renderCode(); renderChoices();
  if (nextEmpty) setMsg('つぎは空欄 <b>' + nextEmpty + '</b> を選ぼう。', 'info');
  else setMsg('空欄がすべて埋まった。「実行」で確かめよう。', 'info');
  Coach.notify('pick');
}
$('codeView').addEventListener('click', e => { const b = e.target.closest('.blank'); if (b) selectBlank(b.dataset.k); });
$('chNav').addEventListener('click', e => { const b = e.target.closest('button[data-k]'); if (b) selectBlank(b.dataset.k); });
$('opts').addEventListener('click', e => { const b = e.target.closest('.opt'); if (b) pick(+b.dataset.i); });

// ---------- 画面に収める（ページはスクロールしない） ----------
// PC・横向きの画面か（盤面と呪文書を左右に並べるレイアウト）
const deskMQ = window.matchMedia('(min-width: 760px) and (orientation: landscape)');
// ページをスクロールさせずに1画面に収める。
// 呪文書の文字（--cfs）を大きいほうから 0.5px ずつ小さくしていき、
// 盤面が十分な高さ（minB）を保ったまま、呪文書と解答群が入りきる大きさを探す。
// 空欄にはいちばん長い選択肢を入れた状態ではかるので、どれを選んでも画面がはみ出さない。
function fit() {
  if ($('viewPlay').hidden || !S.st) return;
  const desk = deskMQ.matches;
  const pm = document.querySelector('.pmain'), ba = $('boardArea'), cp = $('codePanel'), cv = $('codeView'), pr = document.querySelector('.pright');
  const keys = blankKeys(S.st);
  const bigKey = keys.reduce((a, k) => S.st.blanks[k].opts.join('').length > S.st.blanks[a].opts.join('').length ? k : a, keys[0]);
  renderCode(true); renderChoices(bigKey);
  Board.cv.style.width = '0px'; Board.cv.style.height = '0px';
  cv.style.maxHeight = 'none';
  const minB = desk ? 200 : Math.max(110, window.innerHeight * 0.2);
  let fs = desk ? 18 : 16;
  const chp = $('choicePanel');
  // 解答群の欄の高さを、どの空欄の解答群でも入る高さにそろえる（空欄を切り替えても画面が動かないように）
  const sizeChoices = () => { chp.style.minHeight = ''; let mh = 0; for (const k of keys) { renderChoices(k); mh = Math.max(mh, chp.offsetHeight); } chp.style.minHeight = mh + 'px'; };
  for (; fs > 12; fs -= 0.5) {
    document.documentElement.style.setProperty('--cfs', fs + 'px');
    sizeChoices();
    const over = pm.scrollHeight > pm.clientHeight + 1 || (desk && (pr.scrollHeight > pr.clientHeight + 1 || cp.scrollHeight > cp.clientHeight + 1));
    const wide = cv.scrollWidth > cv.clientWidth + 1;
    if (!over && !wide && ba.clientHeight >= minB) break;
  }
  document.documentElement.style.setProperty('--cfs', fs + 'px');
  sizeChoices();
  // 12px でも入りきらないときは、呪文書の中だけをスクロールさせる
  cv.style.maxHeight = '';
  renderCode(); renderChoices();
  if (!desk) {
    const minCode = 3 * fs * 1.5;
    for (let k = 0; k < 4 && ba.clientHeight < minB; k++) {
      const extra = minB - ba.clientHeight + Math.max(0, pm.scrollHeight - pm.clientHeight);
      const next = Math.max(minCode, cv.offsetHeight - extra);
      if (next >= cv.offsetHeight - 1) break;
      cv.style.maxHeight = next + 'px';
    }
  }
  Board.layout();
  updateScrollNote();
}
// 盤面の枠の大きさが変わったら、マスの大きさを決め直す
if (window.ResizeObserver) new ResizeObserver(() => { if (Board.w && !$('viewPlay').hidden) Board.layout(); }).observe($('boardArea'));

// ---------- 実行 ----------
// 速さごとの、1行を実行する間隔（ミリ秒）
const SPEEDS = [
  0
  ,650
  ,320
  ,130
  ,0
]; // 0 は手動（1行ずつ自分で進める）、4 は一瞬
// 実行の状態。running：実行中　paused：一時停止中　finished：終わった　runner：makeRunner のランナー
//   src：空欄を埋めた呪文書　vi：実行中のマップ　nextAt：次の行を実行する時刻　waiting：次のマップへ移る待ち
//   results：マップごとの結果（true 突破・false 失敗）　prev：変数の前の値（変わった変数を光らせる）
const R = {
  running: false
  ,paused: false
  ,finished: false
  ,runner: null
  ,src: ''
  ,vi: 0
  ,nextAt: 0
  ,waiting: false
  ,results: []
  ,prev: {}
};
// メッセージ欄に表示する。kind：info・ok・err・loop・yes・no（枠の色が変わる）
function setMsg(html, kind) {
  const m = $('msg'), sp = m.firstElementChild;
  m.className = 'msg ' + (kind || 'info'); sp.innerHTML = html;
  // 全文が入るまで文字を小さくする
  sp.style.fontSize = '';
  let fs = parseFloat(getComputedStyle(sp).fontSize);
  while (sp.scrollHeight > m.clientHeight - 4 && fs > 10) { fs -= 0.5; sp.style.fontSize = fs + 'px'; }
}
// 盤面の右上の小さな状態表示（マップ1・一時停止中・クリア など）
function setStatus(t) { $('status').textContent = t; }
// 変数の欄。実行前は最初から入っている変数、実行中は今の変数の値を表示する。
// 値が変わった変数は光らせ、関数の中では関数の変数（引数など）も並べる。表示する() の結果も出す
function renderIO() {
  const box = $('vars'), st = S.st;
  box.classList.toggle('off', !st.varRows);
  box.style.setProperty('--vr', st.varRows || 1);
  if (!st.varRows) { box.innerHTML = ''; return; }
  const chip = (n, x, cls) => '<span class="var ' + (cls || '') + '"><span class="n">' + esc(n) + '</span><span class="x">' + esc(x) + '</span></span>';
  if (!R.runner) {
    const v = st.variants[S.vi];
    box.innerHTML = v.vars ? Object.entries(v.vars).map(([k, x]) => chip(k, Lang.fmt(x))).join('') + '<span class="none">（はじめから用意された変数）</span>' : '<span class="none">変数の中身：実行すると、ここに変数の値が表示されます</span>';
    return;
  }
  const V = R.runner.ctx.vars, w = R.runner.w;
  const keys = Object.keys(V).sort((a, b) => Array.isArray(V[a]) - Array.isArray(V[b]));
  let h = keys.map(k => { const s = Lang.fmt(V[k]); const chg = R.prev[k] !== s && R.runner.ctx.steps > 0; R.prev[k] = s; return chip(k, s, chg ? 'chg' : ''); }).join('');
  const ctx = R.runner.ctx;
  if (ctx.depth && ctx.scope && ctx.scope !== V) for (const k of Object.keys(ctx.scope)) { const s = Lang.fmt(ctx.scope[k]); const pk = 'f:' + k; const chg = R.prev[pk] !== s; R.prev[pk] = s; h += chip(k + '（関数の中）', s, 'loc' + (chg ? ' chg' : '')); }
  if (w.output.length) h += chip('表示', w.output.join(' / '), 'out');
  box.innerHTML = h || '<span class="none">変数はまだありません</span>';
}
// 実行・1行ずつ・停止・速さのボタンの表示を、今の状態に合わせる（速さ 0 は「次の行」ボタンで1行ずつ進める）
function renderButtons() {
  const manual = S.speed === 0;
  $('runBtn').innerHTML = R.running && manual ? '<span class="tri"></span>次の行' : R.running && R.paused ? '<span class="tri"></span>続ける' : '<span class="tri"></span>実行';
  $('runBtn').disabled = R.running && !R.paused && !manual;
  $('stepBtn').hidden = manual;
  $('stopBtn').disabled = !R.running && !R.finished;
  $('stepBtn').textContent = R.running && !R.paused ? '一時停止' : '1行ずつ';
  $('speedBtn').textContent = manual ? '速さ 0 手動' : '速さ ' + S.speed;
}
// マップのタブ。マップが2つ以上あるときは、突破したら ○、失敗したら × をつける
function renderTabs() {
  const st = S.st;
  $('variantTabs').innerHTML = st.variants.length > 1 ? st.variants.map((_, i) => {
    const res = R.results[i];
    return '<button class="tab' + (i === S.vi ? ' cur' : '') + (res === true ? ' pass' : res === false ? ' fail' : '') + '" data-i="' + i + '">マップ' + (i + 1) + '</button>';
  }).join('') : '<span class="tab cur" style="cursor:default">マップ</span>';
}
$('variantTabs').addEventListener('click', e => {
  const b = e.target.closest('.tab[data-i]'); if (!b || R.running) return;
  stopRun(true); showVariant(+b.dataset.i);
});
// i 番目のマップを、実行前の状態で表示する
function showVariant(i) {
  S.vi = i;
  const v = S.st.variants[i];
  Board.set(new World(v), v, CHAPTERS[S.st.ch].theme);
  renderTabs(); renderIO();
}
// 実行ボタン・1行ずつボタンが押されたとき。
//   実行中なら：一時停止・再開・1行だけ進める
//   実行前なら：空欄がすべて埋まっているか・書き方に誤りがないかを確かめてから、マップ1から実行を始める
function startRun(stepMode) {
  Sfx.ensure();
  if (R.running) {
    if (!stepMode && S.speed === 0) { if (!R.waiting) { doStep(); Coach.notify('step'); } return; }
    if (stepMode) { if (!R.paused) { R.paused = true; renderButtons(); setStatus('一時停止中'); return; } if (!R.waiting) doStep(); }
    else { R.paused = false; R.nextAt = 0; }
    renderButtons(); return;
  }
  const miss = blankKeys(S.st).find(k => S.picks[k] == null);
  if (miss) { S.cur = miss; renderCode(); renderChoices(); setMsg('空欄 <b>' + miss + '</b> がまだ選ばれていない。', 'err'); return; }
  R.src = fillCode(S.st, S.picks);
  try { Lang.parse(R.src); } catch (e) { S.failed = true; showError(e); Sfx.play('fail'); return; }
  if (S.speed === 0) stepMode = true;
  R.running = true; R.finished = false; R.paused = stepMode; R.results = []; R.nextAt = 0; R.waiting = false;
  R.tutRun = Coach.on; // チュートリアル中に始めた実行か（失敗したら、チュートリアルでもう一度挑戦させる）
  startVariant(0);
  if (stepMode) { setMsg('<b>1行ずつ</b>　押すたびに1行実行する。光っている行が、いま実行した行。', 'info'); doStep(); }
  else setMsg('呪文を実行中…', 'info');
  renderButtons();
  Coach.notify('run');
}
// i 番目のマップの実行を始める
function startVariant(i) {
  R.vi = i; S.vi = i;
  R.runner = makeRunner(S.st, i, R.src); R.prev = {};
  Board.set(R.runner.w, R.runner.v, CHAPTERS[S.st.ch].theme);
  renderTabs(); renderIO(); markLine(0, 0); markLoop(0);
  setStatus(S.st.variants.length > 1 ? 'マップ' + (i + 1) : '');
}
// 1行実行して、画面に反映する（効果音・行の印・繰り返しや条件分岐の知らせ・勇者の動き・変数の欄）。
// silent のとき（速さ 4）は、画面の反映を省いて速く進める。戻り値は、次の行までの待ち時間を決めるのに使う
function doStep(silent) {
  const w = R.runner.w;
  let r;
  try { r = R.runner.step(); } catch (e) { return failRun(e); }
  if (r.done) return finishVariant();
  if (r.ev === 'print') Board.say(w.output[w.output.length - 1]);
  else if (r.ev === 'move' || r.ev === 'turn') Board.sayDone();
  if ((r.ev === 'attack' || r.ev === 'defeat') && w.hit) { Board.attack(w.hit, r.ev === 'defeat'); w.hit = null; }
  if (!silent) {
    if (r.ev === 'defeat') Sfx.play('defeat');
    else if (r.ev === 'attack') Sfx.play('attack');
    else if (r.ev === 'move') Sfx.play('move');
    else if (r.ev === 'turn') Sfx.play('turn');
    else if (r.ev === 'print') Sfx.play('print');
    markLine(r.line, 0);
    if (r.loopEnd) { markLoop(r.loopEnd.from, r.loopEnd.to, 'loop'); setMsg(esc(r.loopEnd.msg), 'loop'); Sfx.play('print'); }
    else if (r.branch) { const k = r.branch.taken ? 'yes' : 'no'; markLoop(r.branch.from, r.branch.to, k); setMsg(esc(r.branch.msg), k); }
    else if (!R.keepBox) markLoop(0);
    R.keepBox = false;
    // 勇者の動きのアニメーション。速さ0（手動で1行ずつ）でも、ゆっくり動いて見えるようにする
    Board.animateTo(S.speed === 4 ? 1 : S.speed === 0 ? 320 : Math.min(SPEEDS[S.speed] * 0.85, 320));
    renderIO();
    Coach.check(r.line);
  }
  if (r.branch && r.branch.taken) R.keepBox = true;
  return r.loopEnd ? 'loopend' : r.branch ? 'branch' : r.ev;
}
// エラーの文から、失敗の大きな表示の文と、勇者を倒れた姿にするかを決める
function failInfo(msg) {
  if (/嘘をつけ/.test(msg)) return [
    (S.st.report ? S.st.report.who : GAME.king) + '「嘘をつけ！」'
    ,true
  ];
  if (/報告していない/.test(msg)) return [
    '報告を忘れた…'
    ,false
  ];
  if (/崖から落ち/.test(msg)) return [
    '崖から落ちてしまった…'
    ,false
  ];
  if (/体当たり/.test(msg)) return [
    '勇者は倒れた…'
    ,true
  ];
  if (/壁にぶつかった/.test(msg)) return [
    '壁に激突してしまった…'
    ,true
  ];
  if (/空振り/.test(msg)) return [
    '空振り！ 反撃をうけた…'
    ,true
  ];
  if (/無限ループ|回数が/.test(msg)) return [
    '同じ場所をさまよい続けた…'
    ,false
  ];
  if (/光の門に着いていない|止まった場所/.test(msg)) return [
    'たどり着けなかった…'
    ,false
  ];
  if (/魔物があと/.test(msg)) return [
    '魔物を倒しきれなかった…'
    ,false
  ];
  if (/表示/.test(msg)) return [
    '答えをまちがえた…'
    ,false
  ];
  return [
    '呪文が暴発した！'
    ,true
  ];
}
// 実行の途中で失敗したとき（壁にぶつかった・崖から落ちた・書き方の誤り など）
function failRun(e) {
  if (Coach.on) Coach.end(); // 実行が終わったら、チュートリアルも終える
  coachRetryLater();
  const w = R.runner.w;
  R.running = false; R.finished = true; R.paused = false; S.failed = true;
  R.results[R.vi] = false;
  if (w.fell) { Board.animateTo(260); Board.fall(260); } else Board.snap();
  if (w.bumped) Board.bump();
  const [ft, down] = failInfo(String(e && e.message || ''));
  Board.fail(ft, down);
  Sfx.play(w.fell ? 'fall' : 'gameover');
  renderIO(); renderTabs(); renderButtons();
  showError(e, S.st.variants.length > 1 ? 'マップ' + (R.vi + 1) + '：' : '');
  setStatus('失敗');
}
// エラーをメッセージ欄に出し、その行に印をつける
function showError(e, where) {
  if (e instanceof Lang.SpellError) {
    markLine(0, e.line || 0);
    setMsg((where || '') + (e.line ? '<b>' + e.line + '行目</b>　' : '') + esc(e.message), 'err');
  } else {
    setMsg('うまく実行できなかった：' + esc(String(e && e.message || e)), 'err');
    console.error(e);
  }
}
// 1つのマップの呪文を最後まで実行したとき。クリア条件を満たしていれば、次のマップへ進むか、
// すべてのマップを突破していればステージクリア。満たしていなければ失敗
function finishVariant() {
  if (Coach.on) Coach.end(); // 実行が終わったら、チュートリアルも終える
  const st = S.st, v = st.variants[R.vi], w = R.runner.w;
  Board.snap(); renderIO(); markLine(0, 0); markLoop(0);
  const why = checkGoal(st, v, w);
  if (why) {
    R.results[R.vi] = false; R.running = false; R.finished = true; S.failed = true;
    renderTabs(); renderButtons(); setStatus('失敗');
    setMsg((st.variants.length > 1 ? 'マップ' + (R.vi + 1) + '：' : '') + esc(why), 'err');
    const [ft, down] = failInfo(why);
    Board.fail(ft, down);
    Sfx.play('gameover');
    coachRetryLater();
    return;
  }
  R.results[R.vi] = true; renderTabs();
  if (w.goal) { Board.leave(); Sfx.play('warp'); }
  if (R.vi < st.variants.length - 1) {
    Sfx.play('ok');
    setMsg('マップ' + (R.vi + 1) + ' 突破！ 次のマップでも確かめる…', 'ok');
    R.waiting = true;
    setTimeout(() => { if (!R.running) return; R.waiting = false; startVariant(R.vi + 1); renderButtons(); if (R.paused) doStep(); }, Board.sayText != null ? 1900 : 1000);
    return;
  }
  R.running = false; R.finished = true; renderButtons(); setStatus('クリア');
  setMsg('すべてのマップを突破した！', 'ok');
  const cst = S.st;
  setTimeout(() => { if (S.st === cst && R.finished) stageClear(); }, (w.goal ? 1100 : 300) + (Board.sayText != null ? 800 : 0));
}
// 実行をやめて、マップを実行前の状態に戻す
function stopRun(quiet) {
  markLoop(0);
  const was = R.running || R.finished;
  R.running = false; R.finished = false; R.paused = false; R.waiting = false; R.runner = null;
  if (S.st) showVariant(S.vi);
  markLine(0, quiet ? Ed.err : 0); renderButtons(); setStatus('');
  if (was && !quiet) setMsg('停止した。', 'info');
}
$('runBtn').addEventListener('click', () => startRun(false));
$('stepBtn').addEventListener('click', () => startRun(true));
$('stopBtn').addEventListener('click', () => stopRun(false));
// 速さは 0（手動）→ 1 → 2 → 3 → 4（一瞬）→ 0 … の順に切りかわる
$('speedBtn').addEventListener('click', () => { S.speed = (S.speed + 1) % 5; S.prog.speed = S.speed; persist(); renderButtons(); });

let lastT = performance.now();
// 毎フレーム呼ばれる。実行中で、次の行の時刻になっていたら1行進め、盤面を描く。
// 繰り返しの終了・条件分岐・表示する のあとは、知らせを読めるように長めに待つ
function frame(now) {
  const dt = Math.min(0.05, (now - lastT) / 1000); lastT = now;
  if (R.running && !R.paused && S.speed !== 0 && !R.waiting && now >= R.nextAt) {
    if (S.speed === 4) {
      let n = 0;
      while (R.running && !R.waiting && n < 60) { doStep(true); n++; }
      if (R.running && R.runner) { Board.snap(); renderIO(); }
    } else {
      const ev = doStep(false);
      R.nextAt = now + (ev === 'loopend' ? Math.max(S.speed >= 3 ? 250 : 700, SPEEDS[S.speed] * 2) : ev === 'branch' ? SPEEDS[S.speed] * 0.8 : ev === 'print' ? 900 : 0) + (ev === 'move' || ev === 'turn' || ev === 'attack' || ev === 'defeat' ? SPEEDS[S.speed] : SPEEDS[S.speed] * 0.45);
    }
  }
  Board.draw(now, dt);
  requestAnimationFrame(frame);
}

// ---------- モーダル ----------
// ダイアログ（クリア・ヒント・呪文の一覧・音のタイミング調整）が開いているか／すべて閉じる
const anyModal = () => !$('clearModal').hidden || !$('hintModal').hidden || !$('refModal').hidden || !$('avModal').hidden;
function closeModals() { [
  'clearModal'
  ,'hintModal'
  ,'refModal'
].forEach(id => $(id).hidden = true); closeAv(); }
// ステージクリアのダイアログ。★は3つ：すべてのマップを突破・一度も失敗しない・ヒントを見ない。
// 前より多く★をとったときだけ記録を更新する。章の最後なら、次の章が開いたことも知らせる
function stageClear() {
  const st = S.st, idx = st.id, last = idx >= STAGES.length - 1;
  const wasNew = !cleared(st.id);
  const got = [
    true
    ,!S.failed
    ,!S.hintUsed
  ];
  const n = got.filter(Boolean).length;
  if (n > (S.prog.stars[st.id] || 0)) S.prog.stars[st.id] = n;
  persist();
  Sfx.play('clear');
  // とれた星は ★、とれなかった星は ☆ で表す（どの条件の星かは、左から下の一覧と同じ順）
  $('bigStars').innerHTML = got.map(g => '<span class="' + (g ? 'on' : '') + '">' + (g ? '★' : '☆') + '</span>').join('');
  $('starList').innerHTML = [
    '<li class="on">すべてのマップを突破</li>'
    ,'<li class="' + (got[1] ? 'on' : '') + '">一度も失敗せずにクリア</li>'
    ,'<li class="' + (got[2] ? 'on' : '') + '">ヒントを見ずにクリア</li>'
  ].join('');
  $('clearPoint').textContent = st.point;
  const next = STAGES[idx + 1];
  const chEnd = !next || next.ch !== st.ch;
  $('clearTitle').textContent = last ? GAME.lastTitle : chEnd ? 'CHAPTER CLEAR!' : 'STAGE CLEAR!';
  const rp = st.report, outs = R.runner ? R.runner.w.output : [], lastOut = outs.length ? outs[outs.length - 1] : '';
  $('clearStory').textContent = rp ? rp.who + '「「' + lastOut + '」…うむ、たしかに聞いたぞ！ よくやった、勇者よ！」' + (last ? '　' + GAME.endingAfterReport : '') : last ? GAME.ending : chEnd ? CHAPTERS[st.ch].name + 'を突破した！' : '';
  $('clearStory').hidden = !$('clearStory').textContent;
  const un = $('clearUnlock');
  if (wasNew && next && next.ch !== st.ch) { un.hidden = false; un.textContent = '新しい地方「' + CHAPTERS[next.ch].name + '」へ行けるようになった！ 新しい呪文「' + CHAPTERS[next.ch].skill + '」を覚えにいこう'; }
  else un.hidden = true;
  $('nextBtn').hidden = last;
  $('clearModal').hidden = false;
  (last ? $('toListBtn') : $('nextBtn')).focus();
}
$('againBtn').addEventListener('click', () => { closeModals(); stopRun(true); });
$('nextBtn').addEventListener('click', () => { closeModals(); go(S.st.id + 1); });
$('toListBtn').addEventListener('click', () => { closeModals(); showSelect(); });
for (const id of [
  'clearModal'
  ,'hintModal'
  ,'refModal'
]) $(id).addEventListener('click', e => { if (e.target === $(id) && id !== 'clearModal') $(id).hidden = true; });

// ヒントのダイアログ。ヒントは1つずつ開き、1つでも見ると「ヒントを見ずにクリア」の★はもらえない
function renderHint() {
  const st = S.st;
  $('hintBrief').textContent = st.brief;
  $('hintTitle').textContent = st.learn.title;
  $('hintLearn').textContent = st.learn.text;
  let h = '';
  for (let i = 0; i < S.hintsShown; i++) h += '<div class="hint-box"><span class="eyebrow">ヒント ' + (i + 1) + '</span>' + esc(st.hints[i]) + '</div>';
  if (S.hintsShown < st.hints.length) h += '<div style="margin-top:10px"><button class="btn small" id="showHint">ヒント ' + (S.hintsShown + 1) + ' を見る</button></div>';
  if (!S.hintUsed) h += '<p class="note-sm">ヒントを見ると「ヒントを見ずにクリア」の★はもらえない。上の説明は自由に読める。</p>';
  $('hintList').innerHTML = h;
  $('replayBtn').hidden = !st.coach;
  const b = $('showHint');
  if (b) b.addEventListener('click', () => { S.hintsShown++; S.hintUsed = true; renderHint(); });
}
$('hintBtn').addEventListener('click', () => { renderHint(); $('hintModal').hidden = false; $('hintClose').focus(); });
$('hintClose').addEventListener('click', () => { $('hintModal').hidden = true; });
// 「チュートリアルをもう一度」：空欄と実行を最初の状態に戻して、操作を待つ手順もふくめて最初からやり直す
$('replayBtn').addEventListener('click', () => {
  $('hintModal').hidden = true;
  stopRun(true); S.picks = {}; S.cur = blankKeys(S.st)[0]; Ed.err = 0;
  renderCode(); renderChoices(); setMsg('<b>ミッション</b> ' + esc(S.st.brief), 'info');
  Coach.start(S.st);
});
// 呪文の一覧（書き方の早見表）：[覚える章, 見出し, 書き方, 説明]。
// まだ行っていない章の呪文は「？？？」で隠す
const REF = [
  [
    1
    ,'移動'
    ,'進む()  右を向く()  左を向く()'
    ,'向いている方へ1マス／その場で90度回る'
  ]
  ,[
    1
    ,'攻撃'
    ,'攻撃する()'
    ,'目の前の魔物のHPを1減らす'
  ]
  ,[
    2
    ,'繰り返し（回数）'
    ,'i を 1 から 10 まで 1 ずつ増やしながら繰り返す:'
    ,'線（| と ⎿）で囲まれた中身を繰り返す'
  ]
  ,[
    3
    ,'条件分岐'
    ,'もし 前に魔物がいる() ならば:\nそうでなくもし 前が壁() でない ならば:\nそうでなければ:'
    ,'上から順に調べ、成り立った1つだけ実行'
  ]
  ,[
    4
    ,'比較'
    ,'a == b   a != b\na > b   a >= b   a < b   a <= b'
    ,'== は等しい、!= は等しくない。「=」1つは代入なので条件には使わない'
  ]
  ,[
    3
    ,'繰り返し（条件）'
    ,'前が壁() でない の間繰り返す:'
    ,'条件が成り立つ間くり返す'
  ]
  ,[
    3
    ,'調べる'
    ,'前が壁()  右が壁()  左が壁()\n前に魔物がいる()  ゴールにいる()'
    ,'成り立てば真、そうでなければ偽。「でない」で反対'
  ]
  ,[
    4
    ,'変数・代入'
    ,'kazu = 0\nkazu = kazu + 1'
    ,'右の値を左の変数に入れる'
  ]
  ,[
    4
    ,'表示'
    ,'表示する(kazu)'
    ,'値を表示する'
  ]
  ,[
    5
    ,'配列'
    ,'Teki = [0, 1, 0]\nTeki[1]  要素数(Teki)'
    ,'添字は 0 から。Teki[1] は 1、要素数(Teki) は 3'
  ]
  ,[
    4
    ,'計算'
    ,'+  -  *  /\n÷  %'
    ,'足す・引く・かける・割る。÷ は商の整数部分、% はあまり（7 ÷ 2 は 3、7 % 2 は 1）'
  ]
  ,[
    6
    ,'関数'
    ,'関数 nidan_giri():\n  攻撃する()\nnidan_giri()'
    ,'呪文のまとまりに名前をつけ、名前() で呼び出す'
  ]
  ,[
    6
    ,'引数・戻り値'
    ,'関数 baizou(x):\n  x * 2 を返す\nhp = baizou(3)'
    ,'( ) の値が引数 x に入り、「〜 を返す」の値が戻ってくる'
  ]
  ,[
    7
    ,'二重ループ'
    ,'k を 1 から 3 まで 1 ずつ増やしながら繰り返す:\n  j を 1 から k まで 1 ずつ増やしながら繰り返す:'
    ,'内側の繰り返しは、外側が1回まわるたびに最初からやり直す'
  ]
];
function renderRef() {
  const mc = maxChapter();
  $('refBody').innerHTML = '<table class="ref"><tbody>' + REF.map(([ch, a, c, d]) => ch <= mc
    ? '<tr><th>' + a + '</th><td><code>' + c.split('\n').map(hlSeg).join('<br>') + '</code><div class="note-sm" style="margin-top:2px!important">' + esc(d) + '</div></td></tr>'
    : '<tr class="lock"><th>？？？</th><td>' + esc(CHAPTERS[ch].name) + 'で覚える</td></tr>').join('') + '</tbody></table>';
}
function openRef() { renderRef(); closeModals(); $('refModal').hidden = false; $('refClose').focus(); }
$('bookBtn1').addEventListener('click', openRef);
$('bookBtn2').addEventListener('click', openRef);
$('refClose').addEventListener('click', () => { $('refModal').hidden = true; });

// ---------- 音のタイミング調整 ----------
// 音のタイミング調整。0.9 秒ごとに音を鳴らして四角を光らせ、
// 光るのが音とそろうように、絵の動きを遅らせる量（S.prog.av ミリ秒）をスライダーで決める
let avTimer = 0;
function renderAv() { const v = S.prog.av || 0; $('avRange').value = v; $('avVal').textContent = v + ' ms'; }
function openAv() {
  Sfx.ensure(); closeModals(); renderAv(); $('avModal').hidden = false;
  clearInterval(avTimer);
  avTimer = setInterval(() => {
    Sfx.tone(1047, 0.08, 'square', 0.07);
    const d = (S.prog.av || 0) + Sfx.latency() * 1000;
    setTimeout(() => { const f = $('avFlash'); f.style.background = 'var(--gold)'; setTimeout(() => { f.style.background = 'var(--code-bg)'; }, 110); }, d);
  }, 900);
}
function closeAv() { clearInterval(avTimer); avTimer = 0; $('avModal').hidden = true; }
$('avRange').addEventListener('input', () => { S.prog.av = +$('avRange').value; persist(); renderAv(); });
$('avReset').addEventListener('click', () => { S.prog.av = 0; persist(); renderAv(); });
$('avClose').addEventListener('click', closeAv);
$('avBtn1').addEventListener('click', openAv);
$('avBtn2').addEventListener('click', openAv);
$('avModal').addEventListener('click', e => { if (e.target === $('avModal')) closeAv(); });

// ---------- チュートリアル（コーチマーク） ----------
// チュートリアル（コーチマーク）。ステージの coach の手順を1つずつ、場所を照らして吹き出しで説明する。
// wait のある手順は、その操作（空欄をタップ・選ぶ・実行）を Coach.notify で受けるまで次へ進まない。
// STORY_TAGS の見出しは物語の場面として、それ以外は「新しい呪文」として表示する
const STORY_TAGS = GAME.storyTags;
// 呪文書の line 行目の中の文字列 text を、光らせる枠（.coach-code）で囲む。見つかれば true
function markCodeText(line, text) {
  const row = document.querySelector('#codeView .row[data-line="' + line + '"] .txt'); if (!row) return false;
  const full = row.textContent, at = full.indexOf(text); if (at < 0) return false;
  // 文字の位置から、その文字が入っているテキストノードと、その中の位置を求める
  const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT); const pos = []; let n, k = 0;
  while ((n = walker.nextNode())) { pos.push([
    n
    ,k
  ]); k += n.length; }
  const find = i => { for (const [node, st] of pos) if (i <= st + node.length && i >= st) return [
    node
    ,i - st
  ]; return null; };
  const a = find(at), b = find(at + text.length); if (!a || !b) return false;
  const range = document.createRange(); range.setStart(a[0], a[1]); range.setEnd(b[0], b[1]);
  // 空欄のボタンの途中で切らないよう、空欄はボタンごと囲む
  const ba = a[0].parentElement.closest('.blank'), bb = b[0].parentElement.closest('.blank');
  if (ba) range.setStartBefore(ba); if (bb) range.setEndAfter(bb);
  const wrap = document.createElement('span'); wrap.className = 'coach-code';
  wrap.appendChild(range.extractContents()); range.insertNode(wrap);
  return true;
}
function clearCodeMark() {
  document.querySelectorAll('#codeView .coach-code').forEach(w => { const p = w.parentNode; while (w.firstChild) p.insertBefore(w.firstChild, w); p.removeChild(w); });
}
// チュートリアルの文章や条件で使う、今の状態（変数・選んだ空欄の数）
function coachCtx() {
  const st = S.st, k = st && blankKeys(st)[0];
  const pick = k != null && S.picks[k] != null ? Number(st.blanks[k].opts[S.picks[k]]) : null;
  return {
    vars: R.runner ? R.runner.ctx.vars : {}
    ,pick
    ,running: R.running
    ,atGoal: !!(R.runner && R.runner.w.atGoal())
    ,retry: Coach.retry
  };
}
// チュートリアル中の実行が失敗したら、少し待ってから（失敗の演出を見せてから）、
// マップを最初に戻し、選び直す手順からチュートリアルをやり直す
function coachRetryLater() {
  const st = S.st;
  if (!R.tutRun || !st || !st.coach || cleared(st.id)) return;
  R.tutRun = false;
  setTimeout(() => { if (S.st === st && !R.running) Coach.restartAt(st, 'pick'); }, 2600);
}
const Coach = {
  on: false
  ,i: 0
  ,steps: []
  // チュートリアルを始める（replay のとき＝ヒントから見直すときは、操作を待つ手順を飛ばす）。速さは 1 にする
  ,start(st, replay) {
    if (!st.coach) return;
    st.coach.forEach(s => { delete s.reached; });
    this.retry = false;
    // replay（ヒントから見直すとき）は、操作を待つ手順と、実行中だけの説明（walk）を飛ばす
    this.steps = st.coach.filter(s => !replay || (!s.wait && !s.walk));
    this.on = true; this.i = 0;
    // ふだんは速さ1。ステージに tutSpeed があればその速さ（0 なら手動で1行ずつ）
    S.speed = !replay && st.tutSpeed != null ? st.tutSpeed : 1; renderButtons();
    $('coach').hidden = false;
    this.show();
  }
  // 「wait」が name の手順からやり直す（もう一度挑戦するとき）。空欄も選び直す
  ,restartAt(st, name) {
    const k = st.coach.findIndex(s => s.wait === name);
    if (k < 0) return;
    stopRun(true); S.picks = {}; S.cur = blankKeys(st)[0]; Ed.err = 0; renderCode(); renderChoices();
    setMsg('<b>ミッション</b> ' + esc(st.brief), 'info'); $('failBanner').hidden = true;
    this.start(st); this.retry = true; this.i = k; this.show();
  }
  ,end() { clearCodeMark(); this.on = false; $('coach').hidden = true; $('runBtn').classList.remove('coach-go'); document.querySelectorAll('#vars .coach-var').forEach(e => e.classList.remove('coach-var')); }
  ,next() {
    // auto のある手順を終えたら、その速さで自動の実行にもどす（手動で1行ずつ見せたあと、残りを自動で進める）
    const cur = this.steps[this.i];
    if (cur && cur.auto) { S.speed = cur.auto; if (R.running) { R.paused = false; R.nextAt = 0; } renderButtons(); }
    this.i++; if (this.i >= this.steps.length) this.end(); else this.show();
  }
  // 操作が行われたことを知らせてもらい、待っていた操作なら次の手順へ
  // until のある手順は、自動で実行しているあいだ吹き出しを隠して待ち、
  // 決めた行で変数が決めた値になったら実行を止めて説明を出す（例：i が 6 になった＝最後の繰り返し）
  ,check(line) {
    const s = this.on && this.steps[this.i];
    if (!s || !s.until || s.reached) return;
    const u = s.until, v = R.runner && R.runner.ctx.vars[u.name];
    const eq = u.eqPick ? coachCtx().pick : u.eq;
    // orGoal：勇者が門の上に着いたときも止める（その先へ進むと門を通り過ぎてしまうので、直前で止める）
    if (line === u.line && (v === eq || (u.orGoal && R.runner.w.atGoal()))) { s.reached = true; R.paused = true; renderButtons(); $('coach').hidden = false; this.show(); }
  }
  ,notify(ev) {
    if (!this.on) return;
    const s = this.steps[this.i];
    if (s.wait !== ev) return;
    // need があれば、決められた選択肢を選んだときだけ次へ進む（ちがうときは、そのことを知らせる）
    // needMsg があれば、選んだ選択肢ごとに、なぜちがうのかを吹き出しで説明する
    if (s.need && Object.keys(s.need).some(k => S.picks[k] !== s.need[k])) {
      const k = Object.keys(s.need)[0], why = s.needMsg && s.needMsg[S.picks[k]];
      if (why) $('coachText').textContent = why;
      $('coachWait').innerHTML = '<span class="tri"></span>' + esc(s.needText || s.waitText); setMsg(esc(why || s.needText || s.waitText), 'err');
      this.show(true); return;
    }
    this.next();
  }
  // 今の手順を表示する。照らす場所（spot）と吹き出し（bubble）の位置を決める
  ,show(keepText) {
    if (!this.on) return;
    const s = this.steps[this.i], el = s.target ? document.querySelector(s.target) : null;
    // cond を満たさない手順は飛ばす（選んだ数によって、その場面が来ないとき）
    if (s.cond && !s.cond(coachCtx())) { this.next(); return; }
    // until の手順は、条件を満たすまで吹き出しを出さない（自動で実行中）
    if (s.until && !s.reached) { $('coach').hidden = true; return; }
    $('coach').hidden = false;
    // hiVar があれば、変数の欄のその変数を光らせる
    document.querySelectorAll('#vars .var').forEach(e => { const n = e.querySelector('.n'); e.classList.toggle('coach-var', !!s.hiVar && !!n && n.textContent === s.hiVar); });
    $('coachStep').textContent = 'チュートリアル ' + (this.i + 1) + ' / ' + this.steps.length;
    const sk = $('coachSkill');
    if (s.skill) { const story = STORY_TAGS.includes(s.skill); sk.hidden = false; sk.className = 'skill' + (story ? ' story' : ''); sk.textContent = story ? '― ' + s.skill + ' ―' : '★ 新しい呪文：' + s.skill; }
    else sk.hidden = true;
    if (!keepText) $('coachText').textContent = typeof s.text === 'function' ? s.text(coachCtx()) : s.text;
    $('coachNext').hidden = !!s.wait;
    $('coachNext').textContent = s.auto ? '続ける' : this.i === this.steps.length - 1 ? 'はじめる' : '次へ';
    $('coachWait').innerHTML = s.wait ? '<span class="tri"></span>' + esc(s.waitText) : '';
    const spot = $('spot'), bub = $('bubble'), vw = window.innerWidth, vh = window.innerHeight, pad = 5;
    // 変数を光らせる手順（hiVar）では、その変数だけを照らして、ほかは暗くする
    // ただし、自動で進めて止めた場面（until）は、勇者の位置も大事なので、盤面とその変数をいっしょに照らす
    const hvOn = s.hiVar && document.querySelector('#vars .var.coach-var');
    // hiCode があれば、呪文書のその部分（例：「1 ずつ増やしながら」）も光らせる（i が増えた理由）
    clearCodeMark();
    const hcOn = s.hiCode && markCodeText(s.hiCode.line, typeof s.hiCode.text === 'function' ? s.hiCode.text(coachCtx()) : s.hiCode.text);
    // 照らす場所は、いくつかのまとまり（穴）に分けられる。まとまりごとに、その範囲をまとめて照らす
    // withBoard のときも、盤面とその変数をいっしょに照らす（マスの番号と見くらべたいとき）
    const holes = hvOn ? [
      s.until || s.withBoard ? [
        '#boardArea'
        ,'#vars .var.coach-var'
      ] : [
        '#vars .var.coach-var'
      ]
    ] : [
      s.target ? [].concat(s.target) : []
    ];
    if (hcOn) holes.push([
      '#codeView .coach-code'
    ]);
    // 仲間の変数（i）を光らせるときは、盤面のアイも照らす
    if (hvOn && (GAME.companions || []).length && !(s.until || s.withBoard)) holes.push([
      '@fairy'
    ]);
    const sels = [].concat(...holes);
    for (const sel of sels) { if (sel[0] === '@') continue; const e = document.querySelector(sel); if (e) revealInCode(e); }
    // 要素の画面上の範囲。呪文書の中の要素は、呪文書の見えている範囲に切りそろえる
    const rectOf = sel => {
      if (sel === '@fairy') { const f = Board.fairyRect(); return f && {
        ...f
        ,width: f.right - f.left
        ,height: f.bottom - f.top
      }; }
      const e = document.querySelector(sel); if (!e) return null;
      const r = e.getBoundingClientRect(), cv = $('codeView');
      if (!cv.contains(e)) return r;
      const c = cv.getBoundingClientRect(); // 呪文書の見えている範囲に切りそろえる
      const top = Math.max(r.top, c.top), bottom = Math.min(r.bottom, c.bottom), left = Math.max(r.left, c.left), right = Math.min(r.right, c.right);
      return {
        top
        ,bottom
        ,left
        ,right
        ,width: right - left
        ,height: bottom - top
      };
    };
    const union = list => list.length ? {
      left: Math.min(...list.map(x => x.left))
      ,top: Math.min(...list.map(x => x.top))
      ,right: Math.max(...list.map(x => x.right))
      ,bottom: Math.max(...list.map(x => x.bottom))
    } : null;
    // 呪文書の中の一部を照らす穴は、となりの文字にかからないよう余白を小さくする
    const padOf = h => h.length === 1 && h[0] === '#codeView .coach-code' ? 1 : pad;
    const hr = holes.map(h => { const x = union(h.map(rectOf).filter(Boolean)), q = padOf(h); return x && {
      left: x.left - q
      ,top: x.top - q
      ,right: x.right + q
      ,bottom: x.bottom + q
    }; }).filter(Boolean);
    let r = union(holes.map(h => union(h.map(rectOf).filter(Boolean))).filter(Boolean));
    if (r) { r.width = r.right - r.left; r.height = r.bottom - r.top; }
    // まわりを暗くし、照らす場所だけ穴をあける（穴はいくつでもよい）
    $('dim').style.clipPath = 'path(evenodd, "M0 0H' + vw + 'V' + vh + 'H0Z' + hr.map(x => 'M' + x.left + ' ' + x.top + 'H' + x.right + 'V' + x.bottom + 'H' + x.left + 'Z').join('') + '")';
    [
      spot
      ,$('spot2')
      ,$('spot3')
    ].forEach((e, k) => { const x = hr[k]; e.hidden = !x; if (x) { e.style.left = x.left + 'px'; e.style.top = x.top + 'px'; e.style.width = (x.right - x.left) + 'px'; e.style.height = (x.bottom - x.top) + 'px'; } });
    const bw = bub.offsetWidth, bh = bub.offsetHeight;
    let top, left;
    if (!r) { top = (vh - bh) / 2; left = (vw - bw) / 2; }
    else {
      // 吹き出しは、照らしている場所と呪文書・解答群を隠さない位置に置く（なるべくマップの上）
      const avoid = [
        r
      ];
      if (s.wait || !sels.includes('#codePanel')) for (const id of [
        '#codePanel'
        ,'#choicePanel'
        ,'#runBtn'
      ]) { if (!sels.includes(id) || id === '#runBtn') { const x = rectOf(id); if (x && x.width) avoid.push(x); } }
      const hits = (t, l) => avoid.some(a => l < a.right + 4 && l + bw > a.left - 4 && t < a.bottom + 4 && t + bh > a.top - 4);
      const bp = rectOf('#boardPanel');
      const cands = [];
      if (bp) cands.push([
        bp.top + 8
        ,bp.left + (bp.width - bw) / 2
      ], [
        bp.bottom - bh - 8
        ,bp.left + (bp.width - bw) / 2
      ]);
      cands.push([
        r.bottom + pad + 10
        ,r.left + r.width / 2 - bw / 2
      ], [
        r.top - pad - 10 - bh
        ,r.left + r.width / 2 - bw / 2
      ], [
        8
        ,(vw - bw) / 2
      ], [
        vh - bh - 8
        ,(vw - bw) / 2
      ]);
      const fitV = ([t, l]) => [
        Math.max(8, Math.min(vh - bh - 8, t))
        ,Math.max(8, Math.min(vw - bw - 8, l))
      ];
      let best = cands.map(fitV).find(([t, l]) => !hits(t, l));
      // 入りきらなければ、照らしている場所と「実行」ボタンだけを避ける（ボタンを隠すと次へ進めない）
      if (!best) { const rb = rectOf('#runBtn'); avoid.length = 1; if (rb && rb.width && !sels.includes('#runBtn')) avoid.push(rb); best = cands.map(fitV).find(([t, l]) => !hits(t, l)); }
      // それでもだめなら、照らしている場所に重なってもよいので「実行」ボタンだけを避ける
      if (!best) { const rb = rectOf('#runBtn'); if (rb && rb.width && !sels.includes('#runBtn')) { avoid.length = 0; avoid.push(rb); best = cands.map(fitV).find(([t, l]) => !hits(t, l)); } }
      if (!best) { avoid.length = 1; best = cands.map(fitV).find(([t, l]) => !hits(t, l)) || fitV(cands[0]); }
      [top, left] = best;
    }
    // bubbleAt があるときは、マップの絵（勇者・通路・門）に重ならない場所に吹き出しを置く。
    // 絵の上の空き（画面上の見出しも使ってよい）→ 絵の下の空き（変数の欄の上まで）の順に探し、
    // 入らなければ吹き出しの文字を小さくして、もう一度探す
    bub.classList.remove('compact');
    if (s.bubbleAt) {
      const place = () => {
        const c = Board.mapRect(), a = rectOf(s.bubbleAt), h = bub.offsetHeight, w = bub.offsetWidth;
        const lx = Math.max(8, Math.min(vw - w - 8, (a && a.width ? a.left + (a.width - w) / 2 : (vw - w) / 2)));
        if (c.top - 6 - h >= 4) return [
          c.top - 6 - h
          ,lx
        ]; // 絵の上
        const lim = a && a.width ? a.bottom : vh;
        if (c.bottom + 6 + h <= lim) return [
          c.bottom + 6
          ,lx
        ]; // 絵の下（盤面の枠の中）
        return null;
      };
      let at = place();
      if (!at) { bub.classList.add('compact'); at = place(); }
      if (!at) { const c = Board.mapRect(); at = [
        Math.max(4, c.top - 6 - bub.offsetHeight)
        ,Math.max(8, (vw - bub.offsetWidth) / 2)
      ]; }
      [top, left] = at;
    }
    // 「実行」「次の行」を待つ手順では、そのボタンを暗くせずに浮かび上がらせて点滅させる
    $('runBtn').classList.toggle('coach-go', s.wait === 'run' || s.wait === 'step');
    bub.style.top = top + 'px'; bub.style.left = left + 'px';
    if (!s.wait) $('coachNext').focus();
  }
};
$('coachNext').addEventListener('click', () => Coach.next());
// チュートリアル中は、吹き出しと、照らしている場所（その手順で押すボタンを含む）のほかは押せないようにする
function coachAllows(el) {
  if (!Coach.on || !el) return true;
  if (el.closest && el.closest('#bubble')) return true;
  const s = Coach.steps[Coach.i];
  if (!s || !s.wait) return false; // 説明だけの手順は「次へ」しか押せない
  const sels = [].concat(s.target || []);
  if (s.wait === 'run' || s.wait === 'step') sels.push('#runBtn'); // 実行・次の行を待つ手順では、そのボタンも押せる
  return sels.some(sel => [
    ...document.querySelectorAll(sel)
  ].some(t => t.contains(el)));
}
for (const type of [
  'pointerdown'
  ,'mousedown'
  ,'touchstart'
  ,'click'
]) {
  document.addEventListener(type, e => { if (!coachAllows(e.target)) { e.preventDefault(); e.stopPropagation(); } }, {
    capture: true
    ,passive: false
  });
}

// ---------- ステージ地図 ----------
// ステージ地図で表示している章
let viewCh = 1;
// とった★の合計
function totalStars() { return STAGES.reduce((s, st) => s + (S.prog.stars[st.id] || 0), 0); }
// ステージ地図。章の名前・あらすじと、その章のステージを、ドット絵の地図の上に道でつないで並べる。
// 次に遊ぶステージには NEXT、新しい呪文を覚えるステージには「新呪文」の印をつける
function renderSelect() {
  $('totalStars').textContent = '★ ' + totalStars() + ' / ' + STAGES.length * 3;
  const C2 = CHAPTERS[viewCh];
  $('chNo').textContent = (isLastChapter(viewCh) ? '最終章' : '第' + viewCh + '章') + ' ・ ' + C2.skill;
  $('chName').textContent = C2.name;
  $('chStory').textContent = C2.story;
  $('chDots').innerHTML = CHAPTERS.slice(1).map((_, i) => i + 1).map(c => '<span class="' + (c === viewCh ? 'on' : chapterUnlocked(c) ? '' : 'lock') + '"></span>').join('');
  $('chPrev').disabled = viewCh === 1;
  $('chNext').disabled = isLastChapter(viewCh) || !chapterUnlocked(viewCh + 1);
  renderWorld();
}

// ---------- ステージ地図の地図 ----------
// 背景はマス目（1マス T px）の床と飾り。ステージはジグザグに並べ、となりのステージとは L 字に曲がる道でつなぐ。
//   縦長の画面（スマホ）：上から下へ、左右に振りながら並べる。名前の札は印の内側（右か左）に出す
//   横長の画面（PC）：左から右へ、上下に振りながら並べる。名前の札は印の下に出す
// 札が重ならないよう、ステージの間隔は札の高さより広くとる（位置はマス目にそろえない）
function worldLayout(n, W, H) {
  const tall = H > W * 0.9;
  const T = Math.max(28, Math.min(56, Math.floor(tall ? W / 7 : Math.min(W / 16, H / 6))));
  const pts = [];
  for (let i = 0; i < n; i++) {
    const k = n > 1 ? i / (n - 1) : 0.5;
    if (tall) pts.push({
      x: i % 2 ? W - T * 1.5 : T * 1.5
      ,y: T * 1.05 + k * (H - T * 1.85)
      ,side: i % 2 ? 'l' : 'r'
    });
    else pts.push({
      x: T * 1.5 + k * (W - T * 3)
      ,y: i % 2 ? H * 0.62 : H * 0.26
      ,side: 'b'
    });
  }
  // 道：となりのステージまで、まんなかで曲がる L 字（縦長は 縦→横→縦、横長は 横→縦→横）。[x1, y1, x2, y2, 何番目の道か]
  const segs = [];
  for (let i = 0; i + 1 < n; i++) {
    const a = pts[i], b = pts[i + 1];
    if (tall) { const m = (a.y + b.y) / 2; segs.push([
      a.x
      ,a.y
      ,a.x
      ,m
      ,i
    ], [
      a.x
      ,m
      ,b.x
      ,m
      ,i
    ], [
      b.x
      ,m
      ,b.x
      ,b.y
      ,i
    ]); }
    else { const m = (a.x + b.x) / 2; segs.push([
      a.x
      ,a.y
      ,m
      ,a.y
      ,i
    ], [
      m
      ,a.y
      ,m
      ,b.y
      ,i
    ], [
      m
      ,b.y
      ,b.x
      ,b.y
      ,i
    ]); }
  }
  return {
    tall
    ,T
    ,pts
    ,segs
  };
}

// 地図を描く：床（章の配色の市松模様）・飾り（木・岩・レンガ）・道・ステージの印（旗・勇者・石）
function drawWorld(cv, L, list, nextId) {
  const dpr = Math.min(3, window.devicePixelRatio || 1), W = cv.clientWidth, H = cv.clientHeight;
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  const g = cv.getContext('2d'), th = THEMES[CHAPTERS[viewCh].theme], T = L.T, p = T / 16, rw = Math.round(T * 0.42);
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  // 道の帯（横か縦の長方形）
  const rects = L.segs.map(([x1, y1, x2, y2, i]) => ({
    x: Math.min(x1, x2) - rw / 2
    ,y: Math.min(y1, y2) - rw / 2
    ,w: Math.abs(x2 - x1) + rw
    ,h: Math.abs(y2 - y1) + rw
    ,i
  }));
  const hit = (x, y, w, h, m) => rects.some(r => x < r.x + r.w + m && r.x - m < x + w && y < r.y + r.h + m && r.y - m < y + h) || L.pts.some(q => Math.abs(q.x - (x + w / 2)) < T * 1.2 && Math.abs(q.y - (y + h / 2)) < T * 1.2);
  const cols = Math.ceil(W / T), rows = Math.ceil(H / T);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const x = c * T, y = r * T, seed = (((r + 1) * 73856093 ^ (c + 1) * 19349663 ^ viewCh * 83492791) >>> 0) % 9; // マスごとに決まった乱数
    g.fillStyle = (r + c) % 2 ? th.floorA : th.floorB; g.fillRect(x, y, T, T);
    g.fillStyle = th.dot; g.fillRect(x + (2 + seed) * p, y + (3 + seed % 5) * p, p, p);
    // 飾り：道とステージのまわりを避けて、ところどころに置く
    if (seed < 3 && !hit(x, y, T, T, 2)) {
      if (th.wall === 'brick') {
        g.fillStyle = th.w3; g.fillRect(x + 3 * p, y + 6 * p, 10 * p, 8 * p);
        g.fillStyle = th.w1; g.fillRect(x + 4 * p, y + 7 * p, 8 * p, 6 * p);
        g.fillStyle = th.w2; g.fillRect(x + 4 * p, y + 7 * p, 8 * p, p); g.fillRect(x + 7 * p, y + 9 * p, p, 4 * p);
      } else if (th.wall === 'rock') {
        g.fillStyle = th.w3; g.fillRect(x + 3 * p, y + 6 * p, 10 * p, 8 * p);
        g.fillStyle = th.w1; g.fillRect(x + 4 * p, y + 7 * p, 8 * p, 6 * p);
        g.fillStyle = th.w2; g.fillRect(x + 5 * p, y + 8 * p, 3 * p, 2 * p);
      } else {
        g.fillStyle = th.w3; g.fillRect(x + 7 * p, y + 11 * p, 2 * p, 4 * p);
        g.fillStyle = th.w1; g.fillRect(x + 3 * p, y + 2 * p, 10 * p, 10 * p); g.fillRect(x + 2 * p, y + 4 * p, 12 * p, 6 * p);
        g.fillStyle = th.w2; g.fillRect(x + 4 * p, y + 3 * p, 4 * p, 3 * p);
      }
    }
  }
  // 道：行けるところまでは土の色（ふちを濃く）、その先は暗くする
  const openUpTo = list.reduce((m, st, i) => unlocked(st.id) ? i : m, -1);
  for (const pass of [
    0
    ,1
  ]) for (const r of rects) {
    const open = r.i < openUpTo, e = pass ? 2 : 0;
    g.fillStyle = pass ? (open ? '#9a7a4a' : '#2c2550') : (open ? '#5a4128' : '#151128');
    g.fillRect(r.x + e, r.y + e, r.w - e * 2, r.h - e * 2);
  }
  for (const r of rects) if (r.i < openUpTo) { // 土の小石
    g.fillStyle = '#b89460';
    for (let k = 0; k < Math.max(r.w, r.h) / 14; k++) g.fillRect(r.x + (r.w > r.h ? k * 14 + 5 : r.w / 2 - 2), r.y + (r.w > r.h ? r.h / 2 - 2 : k * 14 + 5), 2, 2);
  }
  // ステージの印
  L.pts.forEach((q, i) => {
    const st = list[i], x = q.x - T / 2, y = q.y - T / 2, open = unlocked(st.id), done = cleared(st.id);
    g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(x + 2 * p, y + 12 * p, 12 * p, 3 * p);
    g.fillStyle = open ? '#3a2f5e' : '#1a1530'; g.fillRect(x + p, y + 4 * p, 14 * p, 10 * p);
    g.fillStyle = open ? '#6b5fa8' : '#2c2550'; g.fillRect(x + 2 * p, y + 5 * p, 12 * p, 8 * p);
    if (st.id === nextId) {
      g.fillStyle = C.gold; for (const [a, b2] of [
        [
          0
          ,3
        ]
        ,[
          15
          ,3
        ]
        ,[
          0
          ,14
        ]
        ,[
          15
          ,14
        ]
      ]) g.fillRect(x + a * p, y + b2 * p, p, p);
      drawSprite(g, SPR.hero, PAL.hero, x, y - 6 * p, p);
    } else if (done) drawSprite(g, SPR.flagA, PAL.flag, x + 2 * p, y - 6 * p, p);
  });
}

function renderWorld() {
  const box = $('tiles'), list = STAGES.filter(st => st.ch === viewCh);
  const nextId = STAGES.findIndex(st => !cleared(st.id));
  const W = box.clientWidth, H = box.clientHeight;
  const L = worldLayout(list.length, W, H), T = L.T;
  box.innerHTML = '<canvas class="wm-bg" aria-hidden="true"></canvas>' + list.map((st, i) => {
    const q = L.pts[i], n = S.prog.stars[st.id] || 0, open = unlocked(st.id);
    // 札の位置：r は印の右、l は印の左、b は印の下
    const pos = q.side === 'r' ? 'left:' + (q.x + T * 0.6) + 'px;top:' + q.y + 'px'
      : q.side === 'l' ? 'right:' + (W - q.x + T * 0.6) + 'px;top:' + q.y + 'px'
        : 'left:' + q.x + 'px;top:' + (q.y + T * 0.55) + 'px';
    return '<button class="tile side-' + q.side + (st.id === nextId ? ' next' : '') + '" style="' + pos + '" data-i="' + st.id + '"' + (open ? '' : ' disabled') + ' aria-label="' + esc(stageLabel(st) + ' ' + (open ? st.title : 'まだ行けない')) + '">' +
      '<span class="lbl">' +
      '<span class="no">' + stageLabel(st) + '<span class="stars" aria-label="星 ' + n + ' 個">' + [
        0
        ,1
        ,2
      ].map(k => '<span class="' + (k < n ? 'on' : '') + '">' + (k < n ? '★' : '☆') + '</span>').join('') + '</span>' +
      (st.id === nextId ? '<span class="badge">NEXT</span>' : st.tut ? '<span class="badge tut">新呪文</span>' : '') + '</span>' +
      '<span class="ttl">' + (open ? esc(st.title) : '？？？') + '</span>' +
      '</span></button>' +
      // 地図の四角い印（旗・勇者・石）の上にも、同じステージを開くボタンを重ねる
      '<button class="pin" style="left:' + (q.x - T / 2) + 'px;top:' + (q.y - T / 2) + 'px;width:' + T + 'px;height:' + T + 'px" data-i="' + st.id + '"' + (open ? '' : ' disabled') + ' tabindex="-1" aria-hidden="true"></button>';
  }).join('');
  drawWorld(box.firstChild, L, list, nextId);
}
$('tiles').addEventListener('click', e => { const b = e.target.closest('.tile, .pin'); if (b && !b.disabled) go(+b.dataset.i); });
$('chPrev').addEventListener('click', () => { if (viewCh > 1) { viewCh--; renderSelect(); } });
$('chNext').addEventListener('click', () => { if (!isLastChapter(viewCh) && chapterUnlocked(viewCh + 1)) { viewCh++; renderSelect(); } });
// 「記録を消す」は、2.5 秒以内にもう一度押したときだけ消す（押しまちがい対策）
let resetArm = 0;
$('resetBtn').addEventListener('click', () => {
  const b = $('resetBtn');
  if (!resetArm) { b.textContent = '本当に消す？'; b.classList.add('warn'); resetArm = setTimeout(() => { resetArm = 0; b.textContent = '記録を消す'; b.classList.remove('warn'); }, 2500); return; }
  clearTimeout(resetArm); resetArm = 0; b.textContent = '記録を消す'; b.classList.remove('warn');
  S.prog.stars = {}; S.prog.picks = {}; persist(); viewCh = 1; renderSelect();
});
// ステージ地図の画面にする
function showSelect() {
  if (Coach.on) Coach.end();
  stopRun(true); closeModals();
  if (S.st) viewCh = S.st.ch;
  S.st = null;
  $('viewPlay').hidden = true; $('viewSelect').hidden = false;
  renderSelect();
  if (location.hash) { try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { location.hash = ''; } }
}
// ステージ i へ行く。URL を #stage-i にして、route() で開く（ブラウザの「戻る」で地図に戻れる）
function go(i) {
  if (i < 0 || i >= STAGES.length || !unlocked(i)) return;
  const h = '#stage-' + i;
  if (location.hash !== h) location.hash = h; else openStage(i);
}
// ステージ i を開く。クリア済みのステージでも、空欄は空にしてはじめる。
// まだクリアしていないステージにチュートリアルがあれば、自動で始める
function openStage(i) {
  const st = STAGES[i];
  if (Coach.on) Coach.end();
  R.running = false; R.finished = false; R.runner = null; R.results = [];
  S.st = st; S.vi = 0; S.hintsShown = 0; S.hintUsed = false; S.failed = false;
  S.speed = S.prog.speed != null ? S.prog.speed : 2;
  S.picks = {}; // 解き直すときも空欄から
  S.cur = blankKeys(st).find(k => S.picks[k] == null) || blankKeys(st)[0];
  Ed.cur = 0; Ed.err = 0;
  $('viewSelect').hidden = true; $('viewPlay').hidden = false;
  $('stEyebrow').textContent = stageLabel(st) + ' ・ ' + CHAPTERS[st.ch].name;
  $('stTitle').textContent = st.title;
  $('brief').textContent = st.brief;
  renderTabs();
  showVariant(0);
  setStatus('');
  setMsg('<b>ミッション</b> ' + esc(st.brief), 'info');
  $('codeView').scrollTop = 0; $('codeView').scrollLeft = 0;
  fit();
  if (st.tut) S.speed = 1;
  renderButtons();
  if (st.coach && !cleared(st.id)) setTimeout(() => { if (S.st === st) Coach.start(st); }, 80);
}
// URL の #stage-番号 に合わせて、ステージか地図を表示する
function route() {
  const m = /^#stage-(\d+)$/.exec(location.hash);
  const i = m ? +m[1] : -1;
  if (i >= 0 && i < STAGES.length && unlocked(i)) { closeModals(); stopRun(true); openStage(i); }
  else if (S.st || m) showSelect();
}
window.addEventListener('hashchange', route);
$('backBtn').addEventListener('click', showSelect);
// 音のオン・オフ
function renderSound() { for (const id of [
  'soundBtn1'
  ,'soundBtn2'
]) { const b = $(id); b.textContent = S.prog.sound ? '音 ON' : '音 OFF'; b.setAttribute('aria-pressed', String(S.prog.sound)); } }
for (const id of [
  'soundBtn1'
  ,'soundBtn2'
]) $(id).addEventListener('click', () => { S.prog.sound = !S.prog.sound; persist(); renderSound(); Sfx.ensure(); if (S.prog.sound) Sfx.play('ok'); });

// キーボード操作（PC）：0〜5 で選択肢を選ぶ、矢印キーで空欄を切り替える、Enter で実行、Esc でダイアログを閉じる
document.addEventListener('keydown', e => {
  // チュートリアル中は、待っている操作のキー（実行・次の行は Enter、選ぶ手順は 0〜5）と、吹き出しのボタンだけ受けつける
  if (Coach.on && !(e.target.closest && e.target.closest('#bubble'))) {
    const s = Coach.steps[Coach.i] || {};
    const ok = (e.key === 'Enter' && (s.wait === 'run' || s.wait === 'step')) || (/^[0-5]$/.test(e.key) && s.wait === 'pick');
    if (!ok) { if (e.key !== 'Tab') e.preventDefault(); return; }
  }
  if (e.key === 'Escape') { if (anyModal()) closeModals(); return; }
  if ($('viewPlay').hidden || anyModal() || e.ctrlKey || e.metaKey || e.altKey) return;
  if (/^[0-5]$/.test(e.key)) { e.preventDefault(); pick(+e.key); return; }
  const keys = blankKeys(S.st), idx = keys.indexOf(S.cur);
  if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); selectBlank(keys[(idx + 1) % keys.length]); return; }
  if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); selectBlank(keys[(idx - 1 + keys.length) % keys.length]); return; }
  if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); startRun(false); }
});

// 画面の大きさが変わったとき・フォントを読みこんだときは、1画面に収め直す
let rzT = 0;
window.addEventListener('resize', () => { clearTimeout(rzT); rzT = setTimeout(() => { fit(); if (!$('viewSelect').hidden) renderWorld(); if (Coach.on) Coach.show(); }, 120); });
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { fit(); if (Board.w) Board.renderLayer(); if (!$('viewSelect').hidden) renderWorld(); if (Coach.on) Coach.show(); });

renderSound();
// 起動：いちばん先の章の地図を表示する。URL でステージが指定されていればそれを開き、
// はじめて遊ぶときは最初のステージ（プロローグのチュートリアル）を開く
viewCh = maxChapter();
renderSelect();
if (/^#stage-\d+$/.test(location.hash)) route();
else if (!cleared(0) && !ALL_OPEN) go(0); // 確認用（ALL_OPEN）のときは、プロローグを自動では始めない
requestAnimationFrame(frame);
