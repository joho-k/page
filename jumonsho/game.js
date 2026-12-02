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

