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

