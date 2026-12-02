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

