/**
 * 呪文書の勇者：エンジン（シリーズのどの作品でも共通）
 *  - 共通テスト用プログラム表記のインタプリタ（Lang）
 *  - 勇者の世界（World）と命令（makeFns）
 *  - ステージの仕組み（後処理・実行するランナー）
 * 作品ごとのステージは stages.js に書く。読み込む順は engine.js → stages.js → game.js。
 * 画面（DOM）には触らないので、Node からも読み込んでテストできる。
 */
// =====================================================================
//  共通テスト用プログラム表記インタプリタ
// =====================================================================
// 呪文書（プログラム）を読んで実行する仕組み。使い方は2段階：
//   1. prog = Lang.parse(ソース)   … 呪文書を「文の木」にする（書き方の誤りはここで見つける）
//   2. Lang.exec(prog, ctx)        … 文の木を1行ずつ実行する
// 全体を (() => { … })() で包み、外からは最後の return に並べたものだけを使えるようにしている。
const Lang = (() => {
  // 呪文書の誤り。何行目の誤りかを line に持たせ、画面でその行に印をつける
  class SpellError extends Error { constructor(message, line) { super(message); this.line = line; } }
  // 最初から使える命令・関数の名前（勇者を動かす命令、まわりを調べる関数、表示する など）
  const FN_NAMES = [
    '進む'
    ,'右を向く'
    ,'左を向く'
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
  const FN_SET = new Set(FN_NAMES);
  let USER = new Set(); // 呪文書の中で定義された関数の名前
  // 「〜 を返す」で関数をぬけるときに投げる合図。戻り値を v に入れて運ぶ
  class RetSig { constructor(v) { this.v = v; } }
  // よくある書き間違い → 正しい命令名。エラーで「もしかして 〇〇() ？」と教えるのに使う
  const ALIASES = {
    '前進': '進む'
    ,'前進する': '進む'
    ,'進め': '進む'
    ,'すすむ': '進む'
    ,'右': '右を向く'
    ,'左': '左を向く'
    ,'右回転': '右を向く'
    ,'左回転': '左を向く'
    ,'右に曲がる': '右を向く'
    ,'左に曲がる': '左を向く'
    ,'攻撃': '攻撃する'
    ,'たたかう': '攻撃する'
    ,'戦う': '攻撃する'
    ,'表示': '表示する'
    ,'print': '表示する'
    ,'前は壁': '前が壁'
    ,'魔物': '前に魔物がいる'
    ,'ゴール': 'ゴールにいる'
    ,'len': '要素数'
  };
  // 行頭の字下げに使える文字と、その幅（半角空白 = 1）。共通テストの縦線「｜」や「⎿」も字下げとして読む
  const IND = {
    ' ': 1
    ,'\t': 4
    ,'　': 2
    ,'|': 2
    ,'｜': 2
    ,'│': 2
    ,'┃': 2
    ,'⎿': 2
    ,'└': 2
    ,'┗': 2
  };
  // ことばで書く演算子と真偽値。字句解析でキーワードに変える
  const KW = {
    'かつ': 'and'
    ,'または': 'or'
    ,'でない': 'not'
    ,'真': 'true'
    ,'偽': 'false'
  };
  // エラーメッセージで、キーワードを元のことばに戻して見せるための表
  const KW_DISP = {
    and: 'かつ'
    ,or: 'または'
    ,not: 'でない'
    ,true: '真'
    ,false: '偽'
  };
  // 名前（変数・関数）に使える文字：英字・_・ひらがな・カタカナ・漢字（2文字目からは数字も）
  const ID_START = /[A-Za-z_぀-ゟ゠-ヿ㐀-鿿々]/;
  const ID_CHAR = /[A-Za-z0-9_぀-ゟ゠-ヿ㐀-鿿々]/;
  const ID_FULL = /^[A-Za-z_぀-ゟ゠-ヿ㐀-鿿々][A-Za-z0-9_぀-ゟ゠-ヿ㐀-鿿々]*$/;

  // 全角の英数字・記号を半角に、全角空白を半角空白にそろえる（全角で書いても読めるように）
  const toHalf = s => s.replace(/[！-～]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0)).replace(/　/g, ' ').replace(/−/g, '-');
  // 行の「#」から後ろをコメントとして取りのぞく。ただし文字列（"…" や「…」）の中の # はそのまま残す
  function stripComment(s) {
    let q = null;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (q) { if (ch === q) q = null; continue; }
      if (ch === '"') q = '"'; else if (ch === '「') q = '」';
      else if (ch === '#') return s.slice(0, i);
    }
    return s;
  }
  // 値を画面に出す文字列にする。小数は6桁までに丸め、真偽値は「真・偽」、配列は [1, 2, 3] の形
  function fmt(v) {
    if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(+v.toFixed(6));
    if (typeof v === 'boolean') return v ? '真' : '偽';
    if (Array.isArray(v)) return '[' + v.map(x => x === undefined ? '' : fmt(x)).join(', ') + ']';
    if (v === undefined || v === null) return '（なし）';
    return String(v);
  }

  // ---------- 字句解析 ----------
  // 1行の文字列をトークンの列に分ける。トークンは { t: 種類, v: 中身 } の形で、種類は次の5つ：
  //   num（数）・str（文字列）・op（記号）・id（名前）・kw（かつ・または などのキーワード）
  function lex(s, line) {
    const t = []; let i = 0;
    while (i < s.length) {
      const ch = s[i];
      // 空白は読み飛ばす
      if (ch === ' ' || ch === '\t') { i++; continue; }
      // 数（整数・小数）
      if (/[0-9]/.test(ch)) {
        const m = /^[0-9]+(?:\.[0-9]+)?/.exec(s.slice(i));
        t.push({
          t: 'num'
          ,v: parseFloat(m[0])
        }); i += m[0].length; continue;
      }
      // 文字列："…" または「…」
      if (ch === '"' || ch === '「') {
        const close = ch === '"' ? '"' : '」';
        const j = s.indexOf(close, i + 1);
        if (j < 0) throw new SpellError('文字列を閉じる ' + close + ' がありません', line);
        t.push({
          t: 'str'
          ,v: s.slice(i + 1, j)
        }); i = j + 1; continue;
      }
      // 2文字の記号（** == != >= <=）。!= は ≠、>= は ≧ のように1文字の記号にそろえる
      const two = s.substr(i, 2);
      const TWO = {
        '**': '**'
        ,'==': '=='
        ,'!=': '≠'
        ,'>=': '≧'
        ,'<=': '≦'
      };
      if (TWO[two]) { t.push({
        t: 'op'
        ,v: TWO[two]
      }); i += 2; continue; }
      // 1文字の記号とかっこ。× → *、≥ → ≧、、 → , のように読みかえる
      if ('+-*×/÷%=≠><≧≦≥≤()[],、'.includes(ch)) {
        let v = ch;
        if (v === '×') v = '*'; if (v === '≥') v = '≧'; if (v === '≤') v = '≦'; if (v === '、') v = ',';
        t.push({
          t: 'op'
          ,v
        }); i++; continue;
      }
      // 名前。かつ・または などのキーワードなら kw として扱う
      if (ID_START.test(ch)) {
        let j = i + 1;
        while (j < s.length && ID_CHAR.test(s[j])) j++;
        const w = s.slice(i, j);
        if (KW[w]) t.push({
          t: 'kw'
          ,v: KW[w]
        }); else t.push({
          t: 'id'
          ,v: w
        });
        i = j; continue;
      }
      throw new SpellError('使えない文字「' + ch + '」があります', line);
    }
    return t;
  }
  // トークンを、エラーメッセージ用に元の書き方へ戻す
  const tokDisp = t => t.t === 'kw' ? KW_DISP[t.v] : t.t === 'str' ? '"' + t.v + '"' : String(t.v);

  // ---------- 式の構文解析 ----------
  // トークンの列を「式の木」にする（再帰下降法）。
  // 優先順位の低いものから順に関数を分けていて、上の関数が下の関数を呼ぶ：
  //   または → かつ → でない → 比較（== != > < >= <=）→ + - → * / ÷ % → 符号の - → ** → 添字 [ ] → 値
  // 木の節は { k: 種類, … } の形。例：「x + 1 > 3」→ { k:'bin', op:'>', a:{ k:'bin', op:'+', … }, b:{ k:'lit', v:3 } }
  function parseTokens(tokens, line) {
    let p = 0;
    const fail = m => { throw new SpellError(m, line); };
    const isOp = v => tokens[p] && tokens[p].t === 'op' && tokens[p].v === v;
    const isKw = v => tokens[p] && tokens[p].t === 'kw' && tokens[p].v === v;
    const expect = v => { if (!isOp(v)) fail('「' + v + '」が足りません'); p++; };
    function or() { let a = and(); while (isKw('or')) { p++; a = {
      k: 'or'
      ,a
      ,b: and()
    }; } return a; }
    function and() { let a = not(); while (isKw('and')) { p++; a = {
      k: 'and'
      ,a
      ,b: not()
    }; } return a; }
    function not() { let a = cmp(); while (isKw('not')) { p++; a = {
      k: 'not'
      ,a
    }; } return a; }
    // 比較は1つの式に1回だけ。条件の中の「=」1つは、== の書き間違いとして知らせる。
    // 木の中では「等しい」を '=' で表す（代入は文の構文解析で別に扱うので、混ざらない）
    function cmp() {
      const a = add(); const t = tokens[p];
      if (t && t.t === 'op' && t.v === '=') fail('条件で「等しい」を調べるときは「==」を使います（「=」1つは代入の意味）');
      if (t && t.t === 'op' && [
        '=='
        ,'≠'
        ,'>'
        ,'<'
        ,'≧'
        ,'≦'
      ].includes(t.v)) { p++; return {
        k: 'bin'
        ,op: t.v === '==' ? '=' : t.v
        ,a
        ,b: add()
      }; }
      return a;
    }
    function add() { let a = mul(); while (isOp('+') || isOp('-')) { const op = tokens[p++].v; a = {
      k: 'bin'
      ,op
      ,a
      ,b: mul()
    }; } return a; }
    function mul() { let a = unary(); while (isOp('*') || isOp('/') || isOp('÷') || isOp('%')) { const op = tokens[p++].v; a = {
      k: 'bin'
      ,op
      ,a
      ,b: unary()
    }; } return a; }
    // 符号：-x や +x
    function unary() { if (isOp('-')) { p++; return {
      k: 'neg'
      ,a: unary()
    }; } if (isOp('+')) { p++; return unary(); } return pow(); }
    // べき乗 **。右から計算する（2 ** 3 ** 2 は 2 ** 9）
    function pow() { const a = postfix(); if (isOp('**')) { p++; return {
      k: 'bin'
      ,op: '**'
      ,a
      ,b: unary()
    }; } return a; }
    // 添字：Teki[1] や A[i][j] のように続けて書ける
    function postfix() { let a = primary(); while (isOp('[')) { p++; const index = or(); expect(']'); a = {
      k: 'idx'
      ,obj: a
      ,index
    }; } return a; }
    // いちばん小さい単位：数・文字列・真偽・変数・関数の呼び出し・( 式 )・[ 配列 ]
    function primary() {
      const t = tokens[p];
      if (!t) fail('式が途中で終わっています');
      p++;
      if (t.t === 'num' || t.t === 'str') return {
        k: 'lit'
        ,v: t.v
      };
      if (t.t === 'kw' && t.v === 'true') return {
        k: 'lit'
        ,v: true
      };
      if (t.t === 'kw' && t.v === 'false') return {
        k: 'lit'
        ,v: false
      };
      if (t.t === 'id') {
        if (isOp('(')) {
          // 知らない命令の名前なら、似た命令があれば教える
          if (!FN_SET.has(t.v) && !USER.has(t.v)) {
            const alt = ALIASES[t.v];
            fail('「' + t.v + '」という命令はありません' + (alt ? '。もしかして ' + alt + '() ？' : '。早見表の命令一覧を確認しましょう'));
          }
          p++; const args = [];
          if (!isOp(')')) { args.push(or()); while (isOp(',')) { p++; args.push(or()); } }
          expect(')');
          return {
            k: 'call'
            ,name: t.v
            ,args
          };
        }
        return {
          k: 'var'
          ,name: t.v
        };
      }
      if (t.t === 'op' && t.v === '(') { const e = or(); expect(')'); return e; }
      if (t.t === 'op' && t.v === '[') {
        const items = [];
        if (!isOp(']')) { items.push(or()); while (isOp(',')) { p++; items.push(or()); } }
        expect(']');
        return {
          k: 'arr'
          ,items
        };
      }
      fail('「' + tokDisp(t) + '」の位置がおかしいです');
    }
    if (!tokens.length) fail('式がありません');
    const e = or();
    // 式を読み終えたのにトークンが残っていたら、書き方の誤り
    if (p < tokens.length) {
      const t = tokens[p];
      if (t.t === 'op' && (t.v === '=' || t.v === '==')) fail('「=」や「==」の使い方を確かめましょう（代入は =、等しいかどうかは ==）');
      fail('「' + tokDisp(t) + '」のあたりの書き方を確認しましょう（スペースや演算子が抜けていませんか？）');
    }
    return e;
  }
  // 文字列 → 式の木（字句解析と式の構文解析をまとめて行う）
  const E = (s, line) => parseTokens(lex(s, line), line);

  // かっこの外にある「,」でトークンの列を区切る（a = 1, b = 2 のように並べた代入のため）
  function splitTop(tokens) {
    const parts = [
      []
    ]; let d = 0;
    for (const t of tokens) {
      if (t.t === 'op' && (t.v === '(' || t.v === '[')) d++;
      if (t.t === 'op' && (t.v === ')' || t.v === ']')) d--;
      if (d === 0 && t.t === 'op' && t.v === ',') { parts.push([]); continue; }
      parts[parts.length - 1].push(t);
    }
    return parts;
  }
  // かっこの外にある「=」の位置を返す。なければ -1（その行が代入文かどうかの判定に使う）
  function topEq(tokens) {
    let d = 0;
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      if (t.t === 'op' && (t.v === '(' || t.v === '[')) d++;
      if (t.t === 'op' && (t.v === ')' || t.v === ']')) d--;
      if (d === 0 && t.t === 'op' && t.v === '=') return i;
    }
    return -1;
  }

  // 外から使うもの
  return {
    parse
    ,exec
    ,fmt
    ,countLines
    ,SpellError
    ,FN_NAMES
  };
})();

