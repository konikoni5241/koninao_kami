/* =========================================================
   diagnosis.js ― 質問データ と 診断（スコアリング）ロジック
   ---------------------------------------------------------
   画面の処理は一切含まず、「回答 → おすすめ髪型ランキング」の計算だけを行います。
   （Node.js からも読み込めるので、tests/ の自動テストで検証できます）

   ■ スコアの考え方
     9つの評価項目それぞれに「最大点（WEIGHTS）」があり、
     髪型ごとの相性（0〜1、hairstyles.js の attrs）× 最大点 を合計します。
     さらに「校則」「長さ」「セット時間」「セット技術」で実現が難しい場合は
     減点（PENALTIES）を加えます。
     合計を最大点の合計で割って 0〜100 の「診断スコア」にします。

   ■ 顔型について
     顔型は参考要素として最大点を小さく（8点）しています。
     顔型が「分からない」「判定が難しい」場合は全髪型に同じ点を与えるので、順位に影響しません。
   ========================================================= */
(function (global) {
  "use strict";

  /* ---------- 質問（10問・すべて選択式） ---------- */
  const QUESTIONS = [
    { id: "q1", title: "今の髪の長さは？", hint: "前髪がどのくらいまであるかが目安", options: [
      { key: "A", label: "ベリーショート", sub: "前髪がおでこの上半分くらい" },
      { key: "B", label: "ショート", sub: "前髪が眉の上くらい" },
      { key: "C", label: "ミディアム", sub: "前髪が目〜鼻くらい" },
      { key: "D", label: "長め", sub: "前髪が口元より下・えり足が首にかかる" } ] },
    { id: "q2", title: "自分の髪質は？", hint: "乾かしただけの状態を思い出してみて", options: [
      { key: "A", label: "直毛", sub: "まっすぐでクセがない" },
      { key: "B", label: "少しクセがある", sub: "うねる・はねる部分がある" },
      { key: "C", label: "クセが強い", sub: "全体的にうねる・広がる" },
      { key: "D", label: "分からない", sub: "" } ] },
    { id: "q3", title: "髪の量は？", hint: "美容師さんに言われたことがあればそれでOK", options: [
      { key: "A", label: "少なめ", sub: "ボリュームが出にくい" },
      { key: "B", label: "普通", sub: "" },
      { key: "C", label: "多め", sub: "すぐ膨らむ・すいてもらうことが多い" },
      { key: "D", label: "分からない", sub: "" } ] },
    { id: "q4", title: "前髪はどうしたい？", hint: "", options: [
      { key: "A", label: "下ろしたい", sub: "" },
      { key: "B", label: "分けたい", sub: "" },
      { key: "C", label: "上げたい", sub: "おでこを出す" },
      { key: "D", label: "似合うなら何でもいい", sub: "" } ] },
    { id: "q5", title: "どんな雰囲気になりたい？", hint: "", options: [
      { key: "A", label: "優しそう・親しみやすい", sub: "" },
      { key: "B", label: "大人っぽい・色気がある", sub: "" },
      { key: "C", label: "爽やか・清潔感がある", sub: "" },
      { key: "D", label: "おしゃれ・個性的", sub: "" } ] },
    { id: "q6", title: "セットにかけられる時間は？", hint: "朝、髪にかけられる時間", options: [
      { key: "A", label: "ほぼ0分", sub: "" },
      { key: "B", label: "5分", sub: "" },
      { key: "C", label: "10〜15分", sub: "" },
      { key: "D", label: "20分以上", sub: "" } ] },
    { id: "q7", title: "セットの経験は？", hint: "", options: [
      { key: "A", label: "ほとんどない", sub: "" },
      { key: "B", label: "ドライヤーなら使える", sub: "" },
      { key: "C", label: "ワックスを使える", sub: "" },
      { key: "D", label: "ヘアアイロンも使える", sub: "" } ] },
    { id: "q8", title: "学校の髪型ルールは？", hint: "", options: [
      { key: "A", label: "かなり厳しい", sub: "刈り上げ・前髪の長さなどに細かい決まり" },
      { key: "B", label: "一部制限がある", sub: "" },
      { key: "C", label: "比較的自由", sub: "" },
      { key: "D", label: "校則を気にする必要がない", sub: "" } ] },
    { id: "q9", title: "今の髪型の悩みは？", hint: "いちばん近いものを1つ", options: [
      { key: "A", label: "似合っているか分からない", sub: "" },
      { key: "B", label: "髪が広がる・まとまらない", sub: "" },
      { key: "C", label: "セットが上手くできない", sub: "" },
      { key: "D", label: "なんとなく垢抜けない", sub: "" } ] },
    { id: "q10", title: "髪型を変えるなら？", hint: "", options: [
      { key: "A", label: "今の長さを活かしたい", sub: "" },
      { key: "B", label: "少しなら切ってもいい", sub: "" },
      { key: "C", label: "思い切って短くしたい", sub: "" },
      { key: "D", label: "時間をかけて伸ばしてもいい", sub: "" } ] }
  ];

  /* ---------- 顔型 ---------- */
  const FACE_SHAPES = {
    round:  { label: "丸顔", desc: "縦と横の長さが近く、頬やあごのラインが丸い" },
    long:   { label: "面長", desc: "横幅に対して縦が長め" },
    oval:   { label: "卵型", desc: "縦横のバランスがよく、あごに向かってゆるやかに細くなる" },
    base:   { label: "ベース型", desc: "エラ（あごの角）がしっかりしている" },
    invtri: { label: "逆三角形型", desc: "おでこ・頬が広めで、あごがシャープ" },
    unknown:{ label: "分からない", desc: "顔型を使わずに診断します" }
  };

  /* ---------- 回答キー → 内部の値 ---------- */
  const MAP = {
    length:  { A: 1, B: 2, C: 3, D: 4 },
    texture: { A: "straight", B: "wavy", C: "curly", D: null },
    volume:  { A: "thin", B: "normal", C: "thick", D: null },
    bangs:   { A: "down", B: "part", C: "up", D: null },
    minutes: { A: 0, B: 5, C: 12, D: 20 },
    skill:   { A: 1, B: 2, C: 3, D: 4 },
    school:  { A: "strict", B: "partial", C: "free", D: "none" },
    worry:   { A: "unsure", B: "spread", C: "setting", D: "dull" },
    change:  { A: "keep", B: "trim", C: "short", D: "grow" }
  };

  /* ---------- 評価項目と最大点（ここを変えると重みが変わる） ----------
     本人の好み・髪質・長さ・再現性・校則を重視し、顔型は参考程度。 */
  const WEIGHTS = {
    vibe: 20,     // ① 希望する雰囲気（Q5）
    bangs: 18,    // ② 前髪の好み（Q4）
    hairType: 16, // ③ 髪質（Q2 クセ 10点 + Q3 量 6点）
    length: 14,   // ④ 現在の長さ（Q1）× 変えたい方向（Q10）
    school: 12,   // ⑧ 校則（Q8）
    setTime: 10,  // ⑥ セットにかけられる時間（Q6）
    skill: 8,     // ⑦ セット技術（Q7）
    worry: 8,     // ⑨ 現在の悩み（Q9）
    face: 8       // ⑤ 顔写真 or 自己申告の輪郭（参考）
  };
  const HAIRTYPE_SPLIT = { texture: 10, volume: 6 };
  const MAX_TOTAL = Object.values(WEIGHTS).reduce((a, b) => a + b, 0);

  /* ---------- 制約による減点 ---------- */
  const PENALTIES = {
    schoolStrictNG: -30,   // 校則「かなり厳しい」× 校則リスクが高い髪型
    schoolPartialNG: -12,  // 校則「一部制限」× 校則リスクが高い髪型
    needGrowNotWanted: -18,// 長さが足りない & 伸ばす気がない
    needGrowWanted: -6,    // 長さが足りない & 伸ばしてもいい（今すぐは無理なので少し減点）
    noTimeHeavySet: -20,   // セット0分 × セットに10分以上かかる髪型
    noIronSkill: -12       // アイロン必須 × アイロン未経験（ドライヤーまで）
  };

  /* 「分からない」「何でもいい」などのときは、全髪型に同じ値を与えて順位に影響させない */
  const NEUTRAL = 0.7;

  function avg(obj) { const v = Object.values(obj); return v.reduce((a, b) => a + b, 0) / v.length; }
  function labelOf(qid, key) {
    const q = QUESTIONS.find(x => x.id === qid);
    const o = q && q.options.find(x => x.key === key);
    return o ? o.label : "";
  }

  /* 長さの判定：今の長さ（L）と髪型の必要な長さ（min〜max）と変えたい方向から
     fit（0〜1）と status（now / cut / grow）を返す */
  function lengthFit(style, L, change) {
    const { lengthMin: min, lengthMax: max } = style;
    if (L >= min && L <= max) {
      let fit = { keep: 1.0, trim: 0.95, short: max <= 2 ? 1.0 : 0.6, grow: max >= 3 ? 1.0 : 0.7 }[change];
      return { fit, status: "now", diff: 0 };
    }
    if (L > max) {
      const d = L - max;
      let fit = { keep: 0.2, trim: d === 1 ? 0.85 : 0.4, short: 1.0, grow: 0.25 }[change];
      return { fit, status: "cut", diff: d };
    }
    const d = min - L;
    let fit = change === "grow" ? (d === 1 ? 0.7 : 0.55) : 0.1;
    return { fit, status: "grow", diff: d };
  }

  /* 1つの髪型のスコアを計算する */
  function scoreStyle(style, ans, face) {
    const a = style.attrs;
    const parts = {};      // 項目ごとの fit（0〜1）
    const informative = {}; // その項目が「本人の回答に基づく理由」として使えるか
    const flags = [];
    let penalty = 0;

    // ① 雰囲気
    parts.vibe = a.vibe[ans.q5] ?? NEUTRAL; informative.vibe = true;

    // ② 前髪
    const bang = MAP.bangs[ans.q4];
    parts.bangs = bang ? a.bangs[bang] : 0.8; informative.bangs = !!bang;

    // ③ 髪質（クセ＋量）
    const tex = MAP.texture[ans.q2], vol = MAP.volume[ans.q3];
    const texFit = tex ? a.texture[tex] : avg(a.texture);
    const volFit = vol ? a.volume[vol] : avg(a.volume);
    parts.hairType = (texFit * HAIRTYPE_SPLIT.texture + volFit * HAIRTYPE_SPLIT.volume) / WEIGHTS.hairType;
    parts._texture = texFit; parts._volume = volFit;
    informative.texture = !!tex; informative.volume = !!vol;

    // ④ 長さ
    const L = MAP.length[ans.q1];
    const change = MAP.change[ans.q10];
    const lf = lengthFit(style, L, change);
    parts.length = lf.fit; informative.length = lf.status !== "grow";
    if (lf.status === "grow") {
      penalty += change === "grow" ? PENALTIES.needGrowWanted : PENALTIES.needGrowNotWanted;
      flags.push({ type: "grow", text: "今すぐではなく、髪を伸ばしてから挑戦する髪型です（必要な長さ：" + style.lengthNeeded + "）" });
    }

    // ⑧ 校則
    const sch = MAP.school[ans.q8];
    if (sch === "none") { parts.school = 1.0; informative.school = false; }
    else {
      parts.school = a.school[sch]; informative.school = sch !== "free";
      if (sch === "strict" && style.schoolRisk === "high") {
        penalty += PENALTIES.schoolStrictNG;
        flags.push({ type: "school", text: "校則が厳しい学校では、この髪型は違反になる可能性が高いです。" + style.schoolNote });
      } else if (sch === "partial" && style.schoolRisk === "high") {
        penalty += PENALTIES.schoolPartialNG;
        flags.push({ type: "school", text: "校則によってはNGの場合があります。" + style.schoolNote });
      } else if (sch === "strict" && style.schoolRisk === "medium") {
        flags.push({ type: "school-note", text: "前髪の長さの規定がある場合は注意。" + style.schoolNote });
      }
    }

    // ⑥ セット時間
    const mins = MAP.minutes[ans.q6];
    if (mins >= style.setMinutes) parts.setTime = 1.0;
    else if (mins === 0) parts.setTime = style.setMinutes <= 3 ? 0.8 : style.setMinutes <= 7 ? 0.35 : 0.0;
    else parts.setTime = Math.max(0.1, mins / style.setMinutes);
    informative.setTime = true;
    if (mins === 0 && style.setMinutes >= 10) {
      penalty += PENALTIES.noTimeHeavySet;
      flags.push({ type: "time", text: "毎朝のセットに約" + style.setMinutes + "分かかる髪型です。セット時間0分だと再現が難しいです。" });
    }

    // ⑦ セット技術
    const sk = MAP.skill[ans.q7];
    const gap = style.setLevel - sk;
    parts.skill = gap <= 0 ? 1.0 : gap === 1 ? 0.55 : gap === 2 ? 0.25 : 0.0;
    informative.skill = true;
    if (style.setLevel >= 4 && sk <= 2) {
      penalty += PENALTIES.noIronSkill;
      flags.push({ type: "skill", text: "ヘアアイロンを使う髪型です。まずは練習してから挑戦しよう（やけどに注意）。" });
    } else if (gap === 1) {
      flags.push({ type: "skill-note", text: SKILL_LABEL(style.setLevel) + "を使えるようになると再現しやすい髪型です。" });
    }

    // ⑨ 悩み
    const w = MAP.worry[ans.q9];
    parts.worry = a.worry[w] ?? NEUTRAL; informative.worry = true;

    // ⑤ 顔型（参考）
    let faceFit = 0.5, faceInfo = false;
    if (face && face.shape && face.shape !== "unknown" && a.face[face.shape] != null) {
      const conf = Math.max(0, Math.min(1, face.confidence ?? 1));
      faceFit = 0.5 + (a.face[face.shape] - 0.5) * conf; // 自信が低いほど中立に近づける
      faceInfo = conf >= 0.4 && a.face[face.shape] >= 0.8;
    }
    parts.face = faceFit; informative.face = faceInfo;

    let raw = 0;
    const contrib = {};
    for (const k of Object.keys(WEIGHTS)) { contrib[k] = WEIGHTS[k] * parts[k]; raw += contrib[k]; }
    const total = raw + penalty;
    // 100点は「完璧に似合う」と誤解されやすいので、表示の上限は99にする
    const score = Math.max(0, Math.min(99, Math.round(total / MAX_TOTAL * 100)));

    return {
      id: style.id, style, raw, penalty, total, score, parts, contrib, informative, flags,
      lengthStatus: lf.status,
      readyNow: lf.status !== "grow" && !flags.some(f => f.type === "school")
    };
  }
  function SKILL_LABEL(lv) { return (global.SKILL_LABELS || {})[lv] || ""; }

  /* 理由（回答とつながる文章）を最大3つ作る */
  function buildReasons(r, ans, face) {
    const s = r.style, w = s.why, list = [];
    const push = (key, value, text) => list.push({ key, value, text });
    if (r.parts.vibe >= 0.75) push("vibe", r.contrib.vibe, "「" + labelOf("q5", ans.q5) + "」雰囲気になりたいあなたに。" + w.vibe);
    if (r.informative.bangs && r.parts.bangs >= 0.75) push("bangs", r.contrib.bangs, "前髪は「" + labelOf("q4", ans.q4) + "」希望。" + w.bangs);
    if (r.informative.texture && r.parts._texture >= 0.8) push("texture", WEIGHTS.hairType * r.parts._texture * 0.62, "髪質が「" + labelOf("q2", ans.q2) + "」。" + w.texture);
    if (r.informative.volume && r.parts._volume >= 0.85) push("volume", WEIGHTS.hairType * r.parts._volume * 0.38, "髪の量が「" + labelOf("q3", ans.q3) + "」。" + w.volume);
    if (r.lengthStatus === "now" && r.parts.length >= 0.9) push("length", r.contrib.length, "今の長さ（" + labelOf("q1", ans.q1) + "）のまま挑戦できる。");
    if (r.lengthStatus === "cut" && r.parts.length >= 0.8) push("length", r.contrib.length, "今の長さ（" + labelOf("q1", ans.q1) + "）から切るだけで作れる。「" + labelOf("q10", ans.q10) + "」の希望にも合う。");
    if (r.parts.setTime >= 1 && r.style.setMinutes <= MAP.minutes[ans.q6]) push("setTime", r.contrib.setTime * (ans.q6 === "A" || ans.q6 === "B" ? 1.1 : 0.8), "セットにかけられる時間は「" + labelOf("q6", ans.q6) + "」。" + w.setTime);
    if (r.parts.skill >= 1) push("skill", r.contrib.skill * (ans.q7 === "A" || ans.q7 === "B" ? 1.1 : 0.7), "セット経験は「" + labelOf("q7", ans.q7) + "」。" + w.skill);
    if (r.informative.school && r.parts.school >= 0.8 && !r.flags.some(f => f.type === "school")) push("school", r.contrib.school * (ans.q8 === "A" ? 1.2 : 0.8), "校則は「" + labelOf("q8", ans.q8) + "」。" + w.school);
    if (r.parts.worry >= 0.8) push("worry", r.contrib.worry * 1.1, "悩みは「" + labelOf("q9", ans.q9) + "」。" + w.worry);
    if (r.informative.face) push("face", r.contrib.face * 0.5, "（参考）顔の輪郭の傾向（" + FACE_SHAPES[face.shape].label + "）とシルエットのバランスも取りやすい。");
    list.sort((x, y) => y.value - x.value);
    const out = [];
    const used = new Set();
    for (const it of list) { if (!used.has(it.key)) { out.push(it.text); used.add(it.key); } if (out.length === 3) break; }
    if (out.length < 3) out.push(w.general);
    if (out.length < 3) out.push(s.hairTypeNote);
    return out.slice(0, 3);
  }

  /* 同点時のルール：
     ① 合計点（小数まで）が高い
     ② 今すぐ挑戦できる（長さOK・校則の警告なし）
     ③ セット難易度が低い
     ④ セット時間が短い
     ⑤ hairstyles.js に書かれている順番が早い */
  function compare(a, b) {
    if (Math.abs(b.total - a.total) > 1e-6) return b.total - a.total;
    if (a.readyNow !== b.readyNow) return a.readyNow ? -1 : 1;
    if (a.style.difficulty !== b.style.difficulty) return a.style.difficulty - b.style.difficulty;
    if (a.style.setMinutes !== b.style.setMinutes) return a.style.setMinutes - b.style.setMinutes;
    return a.order - b.order;
  }

  function validateAnswers(ans) {
    return QUESTIONS.every(q => ans && q.options.some(o => o.key === ans[q.id]));
  }

  /* メイン：回答（{q1:"A",...}）と顔情報（{shape, confidence, source}）から全髪型の順位を返す */
  function diagnose(answers, face, styles) {
    styles = styles || global.HAIRSTYLES;
    if (!validateAnswers(answers)) throw new Error("回答がそろっていません");
    const results = styles.map((s, i) => Object.assign(scoreStyle(s, answers, face), { order: i }));
    results.sort(compare);
    results.forEach((r, i) => { r.rank = i + 1; r.reasons = buildReasons(r, answers, face); });
    return results;
  }

  const api = { QUESTIONS, FACE_SHAPES, MAP, WEIGHTS, PENALTIES, MAX_TOTAL, diagnose, scoreStyle, labelOf, validateAnswers, lengthFit };
  global.Diagnosis = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
