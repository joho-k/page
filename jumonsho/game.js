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

