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

  // ---------- 文の構文解析 ----------
  // 呪文書全体を「文の木」にする。
  // 各行の字下げの幅を調べ、字下げが同じ行の並びを1つのブロック（もし・繰り返し・関数の中身）として読む。
  // 返す値：{ body: いちばん外側の文の並び, funcs: 定義された関数（名前 → 関数の文） }
  function parse(src) {
    const raw = src.replace(/\r/g, '').split('\n');
    const L = [];
    // 行ごとに、字下げの幅（ind）・コメントを除いた中身（text）・行番号（line）を取り出す。空行は捨てる
    raw.forEach((t, i) => {
      let w = 0, k = 0;
      while (k < t.length && IND[t[k]] !== undefined) { w += IND[t[k]]; k++; }
      const body = stripComment(toHalf(t.slice(k))).trim();
      if (body) L.push({
        ind: w
        ,text: body
        ,line: i + 1
      });
    });
    // 先に関数の定義だけを探しておく（定義より上の行で呼び出しても「そんな命令はない」と言わないように）
    USER = new Set(L.map(l => /^関数\s+([^\s(（]+)\s*[(（]/.exec(l.text)).filter(Boolean).map(m => m[1]));
    const funcs = {};
    let pos = 0;
    // 字下げが ind の行が続くあいだ、文を1つずつ読む。字下げが浅くなったらブロックの終わり
    function block(ind) {
      const out = [];
      while (pos < L.length) {
        const ln = L[pos];
        if (ln.ind < ind) break;
        if (ln.ind > ind) throw new SpellError('字下げ（行頭の空白）が上の行とそろっていません', ln.line);
        out.push(statement(ln));
      }
      return out;
    }
    // 「もし」「繰り返す」「関数」の行の次から始まる、1段深いブロックを読む
    function child(ln, what) {
      pos++;
      if (pos >= L.length || L[pos].ind <= ln.ind) throw new SpellError('「' + what + '」の中身がありません。次の行を字下げして（行頭に空白2つ）書きましょう', ln.line);
      return block(L[pos].ind);
    }
    // 行末の「:」を取りのぞく
    const head = text => text.replace(/\s*:\s*$/, '').trim();
    // 1行を見て、どの文かを決めて木の節にする。
    // 正しい形に近いのに少し違うときは、正しい書き方をエラーで教える。
    function statement(ln) {
      const h = head(ln.text);
      let m;
      // 関数の定義　例：関数 nidan_giri():　／　関数 baizou(x):
      if ((m = /^関数\s+([^\s(]+)\s*\((.*)\)$/.exec(h))) {
        const name = m[1], params = m[2].trim() ? m[2].split(',').map(x => x.trim()) : [];
        if (!ID_FULL.test(name) || FN_SET.has(name)) throw new SpellError('関数の名前「' + name + '」は使えません', ln.line);
        params.forEach(p => { if (!ID_FULL.test(p)) throw new SpellError('引数の名前「' + p + '」が正しくありません', ln.line); });
        const s = {
          k: 'func'
          ,line: ln.line
          ,name
          ,params
        };
        s.body = child(ln, '関数'); s.endLine = L[pos - 1].line;
        // 関数の中で使われる変数（引数と、中で代入される変数）を覚えておく
        s.locals = new Set(params);
        const walk = list => list.forEach(t => { if (t.k === 'assign') t.items.forEach(it => { if (it.lhs.k === 'var') s.locals.add(it.lhs.name); }); if (t.k === 'for') s.locals.add(t.v); [
          'body'
          ,'elseBody'
        ].forEach(k => t[k] && walk(t[k])); (t.branches || []).forEach(br => walk(br.body)); });
        walk(s.body);
        funcs[name] = s;
        return s;
      }
      if (/^関数/.test(h)) throw new SpellError('関数は「関数 名前(引数):」の形で書き、次の行から中身を字下げして書きます', ln.line);
      // 戻り値　例：x * 2 を返す
      if ((m = /^(.+?)\s*を返す$/.exec(h))) { pos++; return {
        k: 'ret'
        ,line: ln.line
        ,e: E(m[1], ln.line)
      }; }
      // 回数の繰り返し　例：i を 1 から 10 まで 1 ずつ増やしながら繰り返す:
      if ((m = /^(.+?)\s*を\s*(.+?)\s*から\s*(.+?)\s*まで\s*(.+?)\s*ずつ\s*(増やし|減らし)ながら\s*繰り返す$/.exec(h))) {
        const v = m[1].trim();
        if (!ID_FULL.test(v)) throw new SpellError('繰り返しで数える変数の名前「' + v + '」が正しくありません', ln.line);
        const s = {
          k: 'for'
          ,line: ln.line
          ,v
          ,from: E(m[2], ln.line)
          ,to: E(m[3], ln.line)
          ,step: E(m[4], ln.line)
          ,inc: m[5] === '増やし'
        };
        s.body = child(ln, '繰り返し'); s.endLine = L[pos - 1].line;
        return s;
      }
      // 条件の繰り返し　例：前が壁() でない の間繰り返す:
      if ((m = /^(.+?)\s*の間\s*,?\s*繰り返す$/.exec(h))) {
        const s = {
          k: 'while'
          ,line: ln.line
          ,cond: E(m[1], ln.line)
          ,condSrc: m[1].trim()
        };
        s.body = child(ln, '繰り返し'); s.endLine = L[pos - 1].line;
        return s;
      }
      // 条件分岐　例：もし 前に魔物がいる() ならば:
      // 同じ字下げで続く「そうでなくもし … ならば:」「そうでなければ:」も、ここでまとめて読む
      if ((m = /^もし\s*(.+?)\s*ならば$/.exec(h))) {
        const s = {
          k: 'if'
          ,line: ln.line
          ,branches: []
          ,elseBody: null
        };
        s.branches.push({
          cond: E(m[1], ln.line)
          ,condSrc: m[1].trim()
          ,line: ln.line
          ,body: child(ln, 'もし')
          ,endLine: L[pos - 1].line
        });
        while (pos < L.length && L[pos].ind === ln.ind) {
          const nx = L[pos]; const nh = head(nx.text); let mm;
          if ((mm = /^そうでなくもし\s*(.+?)\s*ならば$/.exec(nh))) {
            s.branches.push({
              cond: E(mm[1], nx.line)
              ,condSrc: mm[1].trim()
              ,line: nx.line
              ,body: child(nx, 'そうでなくもし')
              ,endLine: L[pos - 1].line
            });
          } else if (/^そうでなければ$/.test(nh)) {
            s.elseLine = nx.line; s.elseBody = child(nx, 'そうでなければ'); s.elseEnd = L[pos - 1].line; break;
          } else break;
        }
        return s;
      }
      if (/^そうでなくもし/.test(h) || /^そうでなければ/.test(h)) throw new SpellError('この「' + (h.startsWith('そうでなくもし') ? 'そうでなくもし' : 'そうでなければ') + '」に対応する「もし」が見つかりません。「もし」と字下げをそろえましょう', ln.line);
      if (/^もし/.test(h)) throw new SpellError('「もし 条件 ならば:」の形で書きましょう', ln.line);
      if (/繰り返す$/.test(h)) throw new SpellError('繰り返しの形が違います。「i を 1 から 10 まで 1 ずつ増やしながら繰り返す:」か「条件 の間繰り返す:」で書きましょう', ln.line);
      // 増やす・減らす　例：kazu を 1 増やす
      if ((m = /^(.+?)\s*を\s*(.+?)\s*(増やす|減らす)$/.exec(h)) && ID_FULL.test(m[1].trim())) {
        pos++;
        return {
          k: 'incr'
          ,line: ln.line
          ,name: m[1].trim()
          ,amount: E(m[2], ln.line)
          ,sign: m[3] === '増やす' ? 1 : -1
        };
      }
      // ここまでのどれでもなければ、代入文（kazu = 0 など）か、命令の呼び出し（進む() など）
      pos++;
      const tokens = lex(h, ln.line);
      const parts = splitTop(tokens);
      if (parts.some(pt => topEq(pt) >= 0)) {
        const items = parts.map(pt => {
          const k = topEq(pt);
          if (k < 0) throw new SpellError('「,」で区切った代入は、それぞれ「変数 = 値」の形にしましょう', ln.line);
          const lhs = parseTokens(pt.slice(0, k), ln.line);
          if (lhs.k !== 'var' && lhs.k !== 'idx') throw new SpellError('「=」の左側には変数名を書きます（代入）', ln.line);
          if (lhs.k === 'var' && FN_SET.has(lhs.name)) throw new SpellError('「' + lhs.name + '」は命令の名前なので変数には使えません', ln.line);
          return {
            lhs
            ,rhs: parseTokens(pt.slice(k + 1), ln.line)
          };
        });
        return {
          k: 'assign'
          ,line: ln.line
          ,items
        };
      }
      const e = parseTokens(tokens, ln.line);
      if (e.k === 'var' && (FN_SET.has(e.name) || USER.has(e.name))) throw new SpellError('命令には () をつけて「' + e.name + '()」と書きます', ln.line);
      if (e.k === 'var' && ALIASES[e.name]) throw new SpellError('「' + e.name + '」という命令はありません。もしかして ' + ALIASES[e.name] + '() ？', ln.line);
      if (e.k !== 'call') throw new SpellError('この行は値を計算するだけで、何もしません。代入（x = …）か命令（進む() など）を書きましょう', ln.line);
      return {
        k: 'expr'
        ,line: ln.line
        ,e
      };
    }
    // 1行目に字下げがあると、そのあと全体の字下げがずれてしまうので、先にエラーにする
    if (L.length && L[0].ind > 0) throw new SpellError('最初の行は字下げしないで書きましょう', L[0].line);
    const body = block(0);
    if (pos < L.length) throw new SpellError('字下げ（行頭の空白）がそろっていません', L[pos].line);
    return {
      body
      ,funcs
    };
  }

  // 空行とコメントだけの行を除いた、呪文の行数
  function countLines(src) {
    return src.replace(/\r/g, '').split('\n').filter(t => stripComment(toHalf(t)).replace(/^[\s|｜│┃⎿└┗]+/, '').trim()).length;
  }

  // ---------- 実行（1ステップごとに yield するジェネレータ） ----------
  // 文の木を実行する。ジェネレータなので、1行実行するたびに yield で止まり、画面はそのたびに1コマ進める。
  // yield する値：{ line: 実行した行,
  //                 loopEnd?: 繰り返しの終了・関数から戻ったことの知らせ（{ from, to, msg }）,
  //                 branch?: 条件分岐でどちらに進んだか・関数の呼び出しの知らせ（{ from, to, taken, msg }）}
  // ctx.vars は変数の箱、ctx.fns は命令（makeFns で作る）、ctx.steps は実行した回数。
  // 関数の中を実行しているあいだは、V（今使っている変数の箱）が関数用の箱に切りかわる。
  function* exec(prog, ctx) {
    let V = ctx.vars; const F = ctx.fns, U = prog.funcs || {};
    ctx.scope = V; ctx.depth = 0;
    // いま実行中の繰り返し（外側から順）。画面で仲間の妖精が回数を見せるのに使う。
    //   回数の繰り返し：{ v: 変数名, scope: 変数の箱 }　条件の繰り返し：{ count: 何回目か }
    ctx.loops = [];
    // ジェネレータを最後まで一気に進めて、戻り値だけを受け取る（式の途中で関数を呼んだとき用）
    const drain = g => { let r; while (!(r = g.next()).done); return r.value; };
    // 関数の呼び出し：引数だけが入った新しい変数の箱で中身を実行する。
    // 「〜 を返す」は RetSig を投げてくるので、それを受け止めて戻り値にする。終わったら元の箱に戻す。
    function* callUser(name, args, line) {
      const fn = U[name];
      if (args.length !== fn.params.length) throw new SpellError(name + '() には引数を ' + fn.params.length + ' 個わたします', line);
      if (ctx.depth > 20) throw new SpellError('関数の呼び出しが深くなりすぎました', line);
      const saved = V, local = Object.create(null);
      fn.params.forEach((p, i) => { local[p] = args[i]; });
      V = local; ctx.scope = local; ctx.depth++; ctx.fnName = name;
      try {
        tick(fn.line);
        yield {
          line: fn.line
          ,branch: {
            from: fn.line
            ,to: fn.endLine
            ,taken: true
            ,msg: '関数 ' + name + '(' + args.map(fmt).join(', ') + ') を呼び出す！'
          }
        };
        yield* block(fn.body); return undefined;
      }
      catch (err) { if (err instanceof RetSig) return err.v; throw err; }
      finally { V = saved; ctx.scope = saved; ctx.depth--; if (!ctx.depth) ctx.fnName = null; }
    }
    // 呪文書の中で定義した関数を呼んでいるか
    const isUserCall = e => e && e.k === 'call' && U[e.name];
    // 実行した回数を数え、多すぎたら止める（終わらない繰り返しへの対策）
    const tick = line => { if (++ctx.steps > ctx.maxSteps) throw new SpellError('処理の回数が ' + ctx.maxSteps + ' 回を超えました。繰り返しが終わらなくなっていませんか？', line); };
    // 計算に使う値が数かどうかを確かめる
    const num = (v, line) => { if (typeof v !== 'number') throw new SpellError('数ではない値（' + fmt(v) + '）で計算しようとしました', line); return v; };
    // 条件として使う値を、真か偽にする（数は 0 以外を真とする）
    const truth = (v, line) => {
      if (typeof v === 'boolean') return v;
      if (typeof v === 'number') return v !== 0;
      throw new SpellError('条件のところには「x > 3」や「前が壁()」のように、成り立つかどうかを調べる式を書きます', line);
    };
    // 式の木を計算して値を返す
    function ev(e, line) {
      switch (e.k) {
        case 'lit': return e.v;
        case 'var':
          if (!(e.name in V)) {
            if (ctx.depth && e.name in ctx.vars) throw new SpellError('関数の中では、外の変数「' + e.name + '」は使えません。引数でわたしましょう', line);
            if (U[e.name]) throw new SpellError('関数を呼び出すには () をつけて「' + e.name + '()」と書きます', line);
            const owner = Object.values(U).find(f => f.locals.has(e.name));
            if (owner && !ctx.depth) throw new SpellError('「' + e.name + '」は関数 ' + owner.name + ' の中だけで使える変数です。外からは使えません', line);
            throw new SpellError('変数「' + e.name + '」にはまだ値が入っていません（先に ' + e.name + ' = 0 などで値を入れましょう）', line);
          }
          return V[e.name];
        case 'arr': return e.items.map(x => ev(x, line));
        // 添字で配列の要素を取り出す。範囲の外ならエラー
        case 'idx': {
          const a = ev(e.obj, line), i = ev(e.index, line);
          const nm = e.obj.k === 'var' ? e.obj.name : '配列';
          if (!Array.isArray(a)) throw new SpellError('「' + nm + '」は配列ではないので [ ] で取り出せません', line);
          if (typeof i !== 'number' || !Number.isInteger(i)) throw new SpellError('添字（[ ] の中）は整数にしましょう', line);
          if (i < 0 || i >= a.length || a[i] === undefined) throw new SpellError(nm + '[' + i + '] はありません。' + nm + ' の添字は 0 から ' + (a.length - 1) + ' までです', line);
          return a[i];
        }
        // 関数の呼び出し。自分で定義した関数は callUser、最初からある命令は ctx.fns で実行する
        case 'call': if (U[e.name]) return drain(callUser(e.name, e.args.map(x => ev(x, line)), line)); return F[e.name](e.args.map(x => ev(x, line)), line);
        case 'neg': return -num(ev(e.a, line), line);
        case 'not': return !truth(ev(e.a, line), line);
        case 'and': return truth(ev(e.a, line), line) && truth(ev(e.b, line), line);
        case 'or': return truth(ev(e.a, line), line) || truth(ev(e.b, line), line);
        case 'bin': {
          const a = ev(e.a, line), b = ev(e.b, line);
          switch (e.op) {
            // + は、どちらかが文字列なら文字列をつなげる（"HP は" + 3 → "HP は3"）
            case '+': if (typeof a === 'string' || typeof b === 'string') return fmt(a) + fmt(b); return num(a, line) + num(b, line);
            case '-': return num(a, line) - num(b, line);
            case '*': return num(a, line) * num(b, line);
            // / は割り算（小数になる）、÷ は商（小数点以下を切り捨て）、% は余り。
            // 余りは x - (x ÷ b) * b で求める（7 % 2 → 1）
            case '/': if (num(b, line) === 0) throw new SpellError('0 で割ることはできません', line); return num(a, line) / b;
            case '÷': if (num(b, line) === 0) throw new SpellError('0 で割ることはできません', line); return Math.floor(num(a, line) / b);
            case '%': if (num(b, line) === 0) throw new SpellError('0 で割った余りは求められません', line); { const x = num(a, line); return x - Math.floor(x / b) * b; }
            case '**': return Math.pow(num(a, line), num(b, line));
            // 比較。'=' は == のこと（式の構文解析で読みかえている）、'≠' は !=
            case '=': return a === b;
            case '≠': return a !== b;
            case '>': return num(a, line) > num(b, line);
            case '<': return num(a, line) < num(b, line);
            case '≧': return num(a, line) >= num(b, line);
            case '≦': return num(a, line) <= num(b, line);
          }
        }
      }
      throw new SpellError('式を計算できませんでした', line);
    }
    // 代入。変数に配列を入れるときはコピーする（2つの変数が同じ配列を共有しないように）。
    // A[i] = 値 のような添字への代入もできる
    function assign(lhs, v, line) {
      if (lhs.k === 'var') { V[lhs.name] = Array.isArray(v) ? v.slice() : v; return; }
      let arr;
      if (lhs.obj.k === 'var') { if (!(lhs.obj.name in V)) V[lhs.obj.name] = []; arr = V[lhs.obj.name]; }
      else arr = ev(lhs.obj, line);
      if (!Array.isArray(arr)) throw new SpellError('配列ではない変数に [ ] で代入しようとしました', line);
      const i = ev(lhs.index, line);
      if (typeof i !== 'number' || !Number.isInteger(i) || i < 0) throw new SpellError('添字（[ ] の中）は 0 以上の整数にしましょう', line);
      arr[i] = v;
    }
    // 文の並びを順に実行する
    function* block(list) { for (const s of list) yield* stmt(s); }
    // 文を1つ実行する
    function* stmt(s) {
      const L = s.line;
      switch (s.k) {
        case 'assign':
          // 代入文。右辺で自分の関数を呼ぶときは、関数の中も1行ずつ見せてから、戻り値を左辺に入れる
          // （そのときは「〜が返ってきて、…に入った！」と知らせる）
          let called = false;
          for (const it of s.items) {
            if (isUserCall(it.rhs)) { called = true; const args = it.rhs.args.map(x => ev(x, L)); tick(L); yield {
              line: L
            }; const v = yield* callUser(it.rhs.name, args, L); assign(it.lhs, v, L); tick(L); yield {
              line: L
              ,loopEnd: {
                from: L
                ,to: L
                ,msg: '関数 ' + it.rhs.name + ' から ' + fmt(v) + ' が返ってきて、' + (it.lhs.k === 'var' ? it.lhs.name : '変数') + ' に入った！'
              }
            }; continue; }
            else {
              const v = ev(it.rhs, L);
              if (v === undefined && it.rhs.k === 'call') throw new SpellError('「' + it.rhs.name + '()」は値を返さない命令なので、変数に入れられません', L);
              assign(it.lhs, v, L);
            }
          }
          if (!called) { tick(L); yield {
            line: L
          }; }
          return;
        case 'expr':
          // 命令だけの行（進む() など）。自分の関数なら中身を1行ずつ実行して、呼び出した行に戻る
          if (isUserCall(s.e)) { const args = s.e.args.map(x => ev(x, L)); tick(L); yield {
            line: L
          }; yield* callUser(s.e.name, args, L); tick(L); yield {
            line: L
            ,loopEnd: {
              from: L
              ,to: L
              ,msg: '関数 ' + s.e.name + ' が終わり、呼び出した行に戻った'
            }
          }; return; }
          ev(s.e, L); tick(L); yield {
            line: L
          }; return;
        // 関数の定義そのものは、上から順に実行しても何もしない（呼ばれたときに中身を実行する）
        case 'func': return;
        case 'ret': {
          // 〜 を返す：値を計算して、RetSig を投げて関数をぬける
          if (!ctx.depth) throw new SpellError('「〜 を返す」は関数の中でだけ使えます', L);
          const v = ev(s.e, L); tick(L); yield {
            line: L
          }; throw new RetSig(v);
        }
        case 'incr':
          // 〜 を … 増やす／減らす
          if (!(s.name in V)) throw new SpellError('変数「' + s.name + '」にはまだ値が入っていません', L);
          V[s.name] = num(V[s.name], L) + s.sign * num(ev(s.amount, L), L);
          tick(L); yield {
            line: L
          }; return;
        case 'if':
          // もし：上の条件から順に調べ、最初に成り立ったところの中身だけを実行する。
          // 調べるたびに「成り立つので実行する／成り立たないので飛ばす」を知らせる
          for (const br of s.branches) {
            const c = truth(ev(br.cond, br.line), br.line);
            tick(br.line);
            yield {
              line: br.line
              ,branch: {
                from: br.line
                ,to: br.endLine
                ,taken: c
                ,msg: c ? '「' + br.condSrc + '」が成り立つので、この中身を実行する！' : '「' + br.condSrc + '」が成り立たないので、この中身は飛ばす'
              }
            };
            if (c) { yield* block(br.body); return; }
          }
          if (s.elseBody) { tick(s.elseLine); yield {
            line: s.elseLine
            ,branch: {
              from: s.elseLine
              ,to: s.elseEnd
              ,taken: true
              ,msg: 'どの条件も成り立たなかったので、「そうでなければ」の中身を実行する！'
            }
          }; yield* block(s.elseBody); }
          return;
        case 'for': {
          // 〜を … から … まで … ずつ増やしながら（減らしながら）繰り返す。
          // 変数が「… まで」を超えたら終了し、終わったときの変数の値も知らせる
          const from = num(ev(s.from, L), L), to = num(ev(s.to, L), L), step = num(ev(s.step, L), L);
          if (step <= 0) throw new SpellError('「〜ずつ」の値は正の数にしましょう（減らすときは「減らしながら」を使います）', L);
          V[s.v] = from;
          let last;
          const lp = {
            v: s.v
            ,scope: V
          }; ctx.loops.push(lp);
          try {
            while (s.inc ? V[s.v] <= to : V[s.v] >= to) {
              last = V[s.v];
              tick(L); yield {
                line: L
              };
              yield* block(s.body);
              V[s.v] = num(V[s.v], L) + (s.inc ? step : -step);
            }
            // 繰り返しが終わったら、変数は最後に中身を実行したときの値にもどす（「6 まで」なら 6。7 にしない）
            if (last !== undefined) V[s.v] = last;
            tick(L);
            yield {
              line: L
              ,loopEnd: {
                from: L
                ,to: s.endLine
                ,msg: '「' + s.v + ' を ' + fmt(from) + ' から ' + fmt(to) + ' まで」の繰り返しが、すべて終わった！'
              }
            };
          } finally { ctx.loops.splice(ctx.loops.indexOf(lp), 1); }
          return;
        }
        case 'while':
          // 〜 の間繰り返す：先に条件を調べ、成り立つあいだ中身を実行する
          {
            const lp = {
              count: 0
            }; ctx.loops.push(lp);
            try {
              while (true) {
                const c = truth(ev(s.cond, L), L);
                tick(L);
                if (!c) { yield {
                  line: L
                  ,loopEnd: {
                    from: L
                    ,to: s.endLine
                    ,msg: '「' + s.condSrc + '」が成り立たなくなったので、繰り返しを終了した！'
                  }
                }; return; }
                lp.count++;
                yield {
                  line: L
                };
                yield* block(s.body);
              }
            } finally { ctx.loops.splice(ctx.loops.indexOf(lp), 1); }
          }
      }
    }
    yield* block(prog.body);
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

// =====================================================================
//  勇者の世界
// =====================================================================
// マップは文字列の配列で、1文字が1マス。上から0行目、1行目…、左から0列目、1列目…と数える。
//   #：壁　.：道　S：スタート　G：ゴール（光の門）　1〜9：魔物（数字がHP）
//   -：空（壁と同じく進めない）　O：崖（進むと落ちる）
// 「variant（マップ）」は1つのマップの設定：{ map, dir: 最初の向き, vars: 最初から入っている変数, … }

// 向きの番号（0:上 1:右 2:下 3:左）ごとの、1マス進んだときの [行の変化, 列の変化]。
// 行の番号は下へ行くほど大きくなるので、下は [1, 0]、上は [-1, 0] になる。
// 右を向く＝番号を1増やす、左を向く＝番号を1減らす（4 で割った余りを使い、0〜3 におさめる）
const DIRS = [
  [-1,0]
  ,[0,1]
  ,[1,0]
  ,[0,-1]
];
// 上 右 下 左

// 道順の文字列からマップを作る。dir は最初の向き。
//   F：進む　R：右を向く　L：左を向く　数字：今いるマスにそのHPの魔物を置く
// 最後にいたマスがゴール（光の門）。通ったマスのまわりを壁（#）で囲んで返す
function routeMap(dir, ops) {
  let r = 0, c = 0, d = dir;
  const cells = new Map([
    [
      '0,0'
      ,'S'
    ]
  ]);
  for (const ch of ops) {
    if (ch === 'F') {
      r += DIRS[d][0]; c += DIRS[d][1];
      const key = r + ',' + c;
      if (cells.has(key)) throw new Error('route overlaps at ' + key);
      cells.set(key, '.');
    } else if (ch === 'R') d = (d + 1) % 4;
    else if (ch === 'L') d = (d + 3) % 4;
    else if (/[1-9]/.test(ch)) cells.set(r + ',' + c, ch);
  }
  cells.set(r + ',' + c, 'G');
  let r0 = Infinity, r1 = -Infinity, c0 = Infinity, c1 = -Infinity;
  for (const k of cells.keys()) { const [a, b] = k.split(',').map(Number); r0 = Math.min(r0, a); r1 = Math.max(r1, a); c0 = Math.min(c0, b); c1 = Math.max(c1, b); }
  const map = [];
  for (let i = r0 - 1; i <= r1 + 1; i++) {
    let row = '';
    for (let j = c0 - 1; j <= c1 + 1; j++) row += cells.get(i + ',' + j) || '#';
    map.push(row);
  }
  return {
    map
    ,dir
  };
}
// 横一列の通路のマップ（上下は壁）。右向きでスタート
const corr = row => ({
  map: [
    '#'.repeat(row.length)
    ,row
    ,'#'.repeat(row.length)
  ]
  ,dir: 1
});
// 配列 Hosuu の値の歩数ずつ進み、左・右と交互に曲がる道
function hosuuVariant(arr) {
  const ops = arr.map((n, i) => 'F'.repeat(n) + (i < arr.length - 1 ? (i % 2 === 0 ? 'L' : 'R') : '')).join('');
  return Object.assign(routeMap(1, ops), {
    vars: {
      Hosuu: arr
    }
  });
}
// 塔の高さの配列 Takasa。いちばん高い塔の前（target）で止まれば正解
function towerVariant(arr) {
  const n = arr.length, sky = '-'.repeat(n + 2);
  let best = 0; arr.forEach((h, i) => { if (h > arr[best]) best = i; });
  return {
    map: [
      sky
      ,sky
      ,sky
      ,'#S' + '.'.repeat(n - 1) + '#'
      ,'#'.repeat(n + 2)
    ]
    ,dir: 1
    ,vars: {
      Takasa: arr
    }
    ,towers: arr
    ,target: {
      r: 3
      ,c: 1 + best
    }
    ,answer: String(arr[best])
  };
}
// 魔物の隊列：HP[i] の魔物が 1 マスおきに並ぶ
function armyVariant(arr) {
  return Object.assign(corr('#S' + arr.map(h => '.' + h).join('') + 'G#'), {
    vars: {
      HP: arr
    }
    ,labels: arr.map((_, i) => ({
      c: 3 + i * 2
      ,text: 'HP[' + i + ']'
    }))
  });
}
// 配列 Teki：1 なら i 回目に進む先に魔物（最後の要素は出口なので 0）
function tekiVariant(arr) {
  const v = corr('#S' + arr.slice(0, -1).map(x => x ? '1' : '.').join('') + 'G#');
  v.vars = {
    Teki: arr
  }; v.labels = arr.map((_, i) => ({
    c: 2 + i
    ,text: '[' + i + ']'
  }));
  return v;
}
// HP hp のスライム kazu 匹が合体した魔物（HP は kazu * hp）。盤面では小さなスライムを匹数ぶん並べて描く
function calcVariant(kazu, hp) { return Object.assign(corr('#S.' + (kazu * hp) + '.G#'), {
  vars: {
    kazu
    ,hp
  }
  ,mon: 'slime'
  ,split: {
    n: kazu
    ,h: hp
  }
}); }
// 変数 namae が入った、まっすぐな短い道
function nameVariant(namae) { return Object.assign(corr('#S..G#'), {
  vars: {
    namae
  }
}); }
// n が偶数なら左、奇数なら右に曲がる道
function parityVariant(n) { return Object.assign(routeMap(1, n % 2 === 0 ? 'FFLFF' : 'FFRFF'), {
  vars: {
    n
  }
}); }
// 変数 kihon の2倍のHPの魔物がいる道
function doubleVariant(k) { return Object.assign(corr('#S.' + (2 * k) + '.G#'), {
  vars: {
    kihon: k
  }
}); }
// 変数 hp と同じHPの魔物がいる道
function hpVariant(hp) { return Object.assign(corr('#S.' + hp + '.G#'), {
  vars: {
    hp
  }
}); }

// スタートの後ろと、ゴールの先にある外側の壁を崖（O）に変える。崖に進むと落ちる。
// ゴールの先が崖になったときは、その向きを exitDir に入れておく
function openEnds(v) {
  const m = v.map.map(s => s.split('')), R = m.length, Cn = m[0].length;
  const at = (r, c) => (m[r] && m[r][c]) || '#';
  const border = (r, c) => r === 0 || c === 0 || r === R - 1 || c === Cn - 1;
  let S = null, G = null;
  m.forEach((row, r) => row.forEach((ch, c) => { if (ch === 'S') S = [
    r
    ,c
  ]; if (ch === 'G') G = [
    r
    ,c
  ]; }));
  if (S) { const b = [
    S[0] - DIRS[v.dir][0]
    ,S[1] - DIRS[v.dir][1]
  ]; if (at(...b) === '#' && border(...b)) m[b[0]][b[1]] = 'O'; }
  if (G) {
    const nb = DIRS.map((d, i) => [
      i
      ,at(G[0] + d[0], G[1] + d[1])
    ]).filter(([, ch]) => ch !== '#' && ch !== '-' && ch !== 'O');
    if (nb.length === 1) {
      const d = DIRS[(nb[0][0] + 2) % 4], b = [
        G[0] + d[0]
        ,G[1] + d[1]
      ];
      if (at(...b) === '#' && border(...b)) { m[b[0]][b[1]] = 'O'; v.exitDir = (nb[0][0] + 2) % 4; }
    }
  }
  v.map = m.map(r => r.join(''));
  return v;
}
// 1つのマップでの、勇者と魔物の今の状態。
//   r, c：勇者のいる行と列　d：向き（DIRS の番号）　mon："行,列" → 魔物の残りHP
//   output：表示する() で表示した文字列　ev：直前の動き（画面の演出と効果音に使う）
//   bumped・fell・hit：ぶつかった・落ちた・攻撃が当たったマス（失敗や攻撃の演出に使う）
class World {
  constructor(v) {
    this.map = v.map.map(s => s.split(''));
    this.rows = this.map.length;
    this.cols = Math.max(...v.map.map(s => s.length));
    this.mon = new Map(); this.maxHp = new Map(); this.goal = null; this.totalMon = 0; this.defeated = 0;
    this.map.forEach((row, r) => row.forEach((ch, c) => {
      if (ch === 'S') { this.r = r; this.c = c; }
      if (/[1-9]/.test(ch)) { this.mon.set(r + ',' + c, +ch); this.maxHp.set(r + ',' + c, +ch); this.totalMon++; }
      if (ch === 'G') this.goal = {
        r
        ,c
      };
    }));
    this.d = v.dir; this.output = []; this.moves = 0; this.attacks = 0; this.ev = null; this.bumped = false; this.hit = null;
  }
  // マスの文字。マップの外は壁として扱う
  cell(r, c) { return (this.map[r] && this.map[r][c]) || '#'; }
  // 壁か。空（-）も進めないので壁として扱う
  isWall(r, c) { const ch = this.cell(r, c); return ch === '#' || ch === '-'; }
  // 今の向きから k だけ回った方向の、となりのマス（k = 0：前、1：右、-1：左）
  ahead(k) { const d = (this.d + k + 4) % 4; return [
    this.r + DIRS[d][0]
    ,this.c + DIRS[d][1]
  ]; }
  atGoal() { return !!this.goal && this.r === this.goal.r && this.c === this.goal.c; }
  // 前のマスに魔物がいるか
  monAhead() { const [r, c] = this.ahead(0); return this.mon.has(r + ',' + c); }
  // 魔物の残りHPをまとめた文字列（無限ループの判定に使う）
  sig() { return [
    ...this.mon.values()
  ].join(','); }
}

// 呪文書から呼べる命令と関数。どれも (引数の配列, 行番号) を受け取る。
// 失敗（壁にぶつかる・崖から落ちる・空振り など）は SpellError を投げて、実行をそこで止める
function makeFns(w) {
  const E = Lang.SpellError;
  const noArg = (name, a, l) => { if (a.length) throw new E(name + '() のかっこの中には何も書きません', l); };
  return {
    // 前のマスへ進む。壁・崖・魔物があれば失敗
    '進む': (a, l) => {
      noArg('進む', a, l);
      const [r, c] = w.ahead(0);
      if (w.isWall(r, c)) { w.bumped = true; throw new E('壁にぶつかった！ 進む前に、向きと道を確かめよう', l); }
      if (w.cell(r, c) === 'O') { const past = w.atGoal(); w.r = r; w.c = c; w.fell = true; throw new E(past ? '光の門を通り過ぎて、崖から落ちてしまった！ 門の上で止まろう' : '崖から落ちてしまった！ 進む向きを確かめよう', l); }
      if (w.mon.has(r + ',' + c)) { w.bumped = true; throw new E('魔物に体当たりしてしまった！ 先に 攻撃する() で倒そう', l); }
      w.r = r; w.c = c; w.moves++; w.ev = 'move';
    }
    ,'右を向く': (a, l) => { noArg('右を向く', a, l); w.d = (w.d + 1) % 4; w.ev = 'turn'; }
    ,'左を向く': (a, l) => { noArg('左を向く', a, l); w.d = (w.d + 3) % 4; w.ev = 'turn'; }
    // 前の魔物のHPを1減らし、0 になったら倒す。前に魔物がいなければ空振りで失敗
    ,'攻撃する': (a, l) => {
      noArg('攻撃する', a, l);
      const [r, c] = w.ahead(0), key = r + ',' + c;
      w.attacks++;
      if (!w.mon.has(key)) { w.bumped = true; throw new E('前に魔物がいないのに攻撃した（空振り）！', l); }
      const hp = w.mon.get(key) - 1;
      w.hit = {
        r
        ,c
      };
      if (hp <= 0) { w.mon.delete(key); w.defeated++; w.ev = 'defeat'; } else { w.mon.set(key, hp); w.ev = 'attack'; }
    }
    // まわりを調べる関数。真か偽を返す
    ,'前が壁': (a, l) => { noArg('前が壁', a, l); return w.isWall(...w.ahead(0)); }
    ,'右が壁': (a, l) => { noArg('右が壁', a, l); return w.isWall(...w.ahead(1)); }
    ,'左が壁': (a, l) => { noArg('左が壁', a, l); return w.isWall(...w.ahead(-1)); }
    ,'前に魔物がいる': (a, l) => { noArg('前に魔物がいる', a, l); return w.monAhead(); }
    ,'ゴールにいる': (a, l) => { noArg('ゴールにいる', a, l); return w.atGoal(); }
    // 引数を順につなげて1つの文字列にし、勇者の吹き出しに出す
    ,'表示する': a => { w.output.push(a.map(Lang.fmt).join('')); w.ev = 'print'; }
    // 配列の要素の数
    ,'要素数': (a, l) => { if (a.length !== 1 || !Array.isArray(a[0])) throw new E('要素数() のかっこには配列を1つ書きます', l); return a[0].length; }
    // 小数点以下を切り捨てる
    ,'整数': (a, l) => { if (a.length !== 1 || typeof a[0] !== 'number') throw new E('整数() のかっこには数を1つ書きます', l); return Math.floor(a[0]); }
  };
}

// 呪文を最後まで実行したあとに、ステージのクリア条件を満たしたかを調べる。
// 満たしていれば null、だめなら理由の文章を返す（王様への報告がまちがっていれば「嘘をつけ！」）
function checkGoal(st, v, w) {
  const g = st.goal;
  if (g.target && !(w.r === v.target.r && w.c === v.target.c)) return '止まった場所が違う。いちばん高い塔の前で止まろう';
  if (w.mon.size) return '魔物があと ' + w.mon.size + ' 体残っている。すべて倒そう';
  if (g.reach && !w.atGoal()) return '呪文は最後まで実行されたけれど、光の門に着いていない';
  if (g.output) {
    const exp = g.output(v);
    const rp = st.report;
    if (!w.output.length) return rp ? rp.who + 'に' + rp.what + 'を報告していない！ 最後に 表示する() で報告しよう' : '表示する() で答えを表示しよう';
    const got = w.output[w.output.length - 1];
    if (got !== exp) return rp ? rp.who + 'に「' + got + '」と報告した。' + rp.who + '「嘘をつけ！ 正しくは「' + exp + '」じゃ！」' : '最後に表示されたのは「' + got + '」。このマップでは「' + exp + '」になるはず';
  }
  return null;
}
// =====================================================================
//  ステージの仕組み
// =====================================================================
// ステージの後処理。作品のデータ（stages.js）の最後で prepareStages(STAGES) を呼ぶ。
//  ・fixed の空欄は答えで埋め、残りの空欄を ア・イ… の順に付け直す
//  ・マップのスタートの後ろとゴールの先を崖にする（openEnds）
//  ・変数の欄を何行ぶん空けるか（varRows）を決める：配列を使うなら 2、変数を使うなら 1、使わなければ 0
//  ・ステージの番号（id、0 から）をつける。進み具合の保存や URL（#stage-番号）に使う
function prepareStages(stages) {
  for (const st of stages) {
    for (const k of st.fixed || []) { st.code = st.code.split('{' + k + '}').join(st.blanks[k].opts[st.blanks[k].ans]); delete st.blanks[k]; }
    const ks = Object.keys(st.blanks), NAMES = [
      'ア'
      ,'イ'
      ,'ウ'
    ], nb = {};
    ks.forEach((k, i) => { st.code = st.code.split('{' + k + '}').join('{#' + i + '}'); nb[NAMES[i]] = st.blanks[k]; });
    st.code = st.code.replace(/\{#(\d)\}/g, (m, i) => '{' + NAMES[+i] + '}');
    st.blanks = nb;
    st.variants.forEach(openEnds);
    st.varRows = st.variants.some(v => v.vars && Object.values(v.vars).some(Array.isArray)) || /\[/.test(st.code) ? 2 : (/ = |から/.test(st.code) || st.variants.some(v => v.vars) ? 1 : 0);
  }
  stages.forEach((st, i) => { st.id = i; });
}
// マップにいる魔物の数と、HP の合計
function gemCount(v) { return v.map.join('').replace(/[^1-9]/g, '').length; }
function hpSum(v) { return v.map.join('').replace(/[^1-9]/g, '').split('').reduce((s, d) => s + +d, 0); }
// 最後の章か（その作品の CHAPTERS の最後）
const isLastChapter = ch => ch === CHAPTERS.length - 1;
// ステージの表示名：「2-3」や、最後の章なら「FINAL-1」
const stageLabel = st => { const list = STAGES.filter(s => s.ch === st.ch); return (isLastChapter(st.ch) ? 'FINAL' : st.ch) + '-' + (list.indexOf(st) + 1); };

// 呪文書の中の空欄 {ア} を見つける正規表現
const BLANK_RE = /\{(ア|イ|ウ|エ)\}/g;
const blankKeys = st => Object.keys(st.blanks);
// 空欄を、選んだ選択肢で埋めた呪文書を作る（まだ選んでいない空欄は □）
function fillCode(st, picks) { return st.code.replace(BLANK_RE, (m, k) => picks[k] != null ? st.blanks[k].opts[picks[k]] : '□'); }

// 1つのマップを実行するランナー。step() を呼ぶたびに1行進め、何が起きたか（ev）を返す。
// 行・変数・勇者の位置と向き・魔物のHP・表示した数がすべて前と同じ状態に戻ったら、
// その先も同じことを繰り返すだけなので、無限ループとして止める。
function makeRunner(st, vi, src) {
  const v = st.variants[vi], prog = Lang.parse(src), w = new World(v);
  const ctx = {
    vars: JSON.parse(JSON.stringify(v.vars || {}))
    ,fns: makeFns(w)
    ,steps: 0
    ,maxSteps: 3000
  };
  const gen = Lang.exec(prog, ctx), seen = new Set();
  return {
    w
    ,ctx
    ,v
    ,step() {
      const r = gen.next();
      if (r.done) return {
        done: true
      };
      // 繰り返し終了の知らせ（loopEnd）は、同じ行の「繰り返しの始め」とは別の状態として数える
      const key = (r.value.loopEnd ? 'E' : '') + r.value.line + '|' + JSON.stringify(ctx.vars) + '|' + (ctx.depth ? JSON.stringify(ctx.scope) + ctx.depth : '') + '|' + w.r + ',' + w.c + ',' + w.d + '|' + w.sig() + '|' + w.output.length;
      if (seen.has(key)) throw new Lang.SpellError('同じ動きが終わらずに繰り返されている（無限ループ）。条件を見直そう', r.value.line);
      seen.add(key);
      const ev = w.ev; w.ev = null;
      return {
        done: false
        ,line: r.value.line
        ,ev
        ,loopEnd: r.value.loopEnd
        ,branch: r.value.branch
      };
    }
  };
}
