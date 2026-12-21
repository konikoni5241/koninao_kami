/* 診断ロジックの自動テスト（Node.js 18 以上）
   使い方：サイトのフォルダで  node tests/diagnosis.test.js
   顔写真や画面は使わず、「回答 → TOP3」の計算だけを確認します。 */
"use strict";
globalThis.window = globalThis;
require("../hairstyles.js");
const D = require("../diagnosis.js");
let fail = 0;
const ok = (cond, name) => { console.log((cond ? "✅" : "❌") + " " + name); if (!cond) fail++; };
const top3 = (a, face) => D.diagnose(a, face || { shape: "unknown" }).slice(0, 3);
const ids = (rs) => rs.map(r => r.id).join(",");

const base = { q1: "C", q2: "A", q3: "B", q4: "B", q5: "B", q6: "C", q7: "C", q8: "C", q9: "D", q10: "A" };

// ケース3：校則が厳しい → 校則リスクが高い髪型（ツーブロック・ウルフ・コンマ）はTOP3に入らない
const strict = { q1: "B", q2: "B", q3: "C", q4: "D", q5: "C", q6: "B", q7: "B", q8: "A", q9: "B", q10: "B" };
ok(top3(strict).every(r => r.style.schoolRisk !== "high"), "ケース3 校則が厳しいとき、校則リスクが高い髪型はTOP3外");

// ケース4：セット時間0分 → TOP3はセット10分未満
const zero = { q1: "B", q2: "C", q3: "C", q4: "D", q5: "C", q6: "A", q7: "A", q8: "B", q9: "C", q10: "C" };
ok(top3(zero).every(r => r.style.setMinutes < 10), "ケース4 セット0分のとき、TOP3はセット10分未満の髪型");

// ケース5：短い髪で長めの髪型を希望 → 「伸ばしてから」フラグが付く
const grow = { q1: "A", q2: "B", q3: "B", q4: "B", q5: "B", q6: "C", q7: "D", q8: "D", q9: "D", q10: "D" };
const g = D.diagnose(grow, { shape: "unknown" });
const cp = g.find(r => r.id === "center-part");
ok(cp.lengthStatus === "grow" && cp.flags.some(f => f.type === "grow" && f.text.includes("伸ばしてから")), "ケース5 長さが足りない髪型に「伸ばしてから挑戦」が表示される");
const notGrow = Object.assign({}, grow, { q10: "A" });
{
  const rs = D.diagnose(notGrow, { shape: "unknown" });
  const firstGrow = rs.findIndex(r => r.lengthStatus === "grow");
  ok(rs.slice(firstGrow).every(r => r.lengthStatus === "grow"), "ケース5b 伸ばす気がない場合、今すぐできる髪型がすべて先に並ぶ");
}

// ケース6：回答を変えるとTOP3が変わる
const soft = { q1: "B", q2: "A", q3: "B", q4: "A", q5: "A", q6: "B", q7: "B", q8: "B", q9: "A", q10: "A" };
ok(ids(top3(base)) !== ids(top3(soft)) && ids(top3(soft)) !== ids(top3(strict)), "ケース6 回答が違えばTOP3が変わる");

// 顔型は参考：顔型だけ変えても大きくは変わらない／分からない場合は中立
const r1 = D.diagnose(base, { shape: "unknown" }), r2 = D.diagnose(base, { shape: "long", confidence: 1 });
ok(Math.abs(r1[0].score - r2.find(r => r.id === r1[0].id).score) <= 8, "顔型の影響は最大8点以内（参考要素）");
ok(D.diagnose(base, { shape: "unknown" }).every(r => r.parts.face === 0.5), "顔型が分からない場合はすべての髪型で同じ点（順位に影響しない）");

// 理由が3つ、回答とつながっている
ok(top3(base).every(r => r.reasons.length === 3), "TOP3すべてに理由が3つある");
ok(top3(base)[0].reasons.some(t => t.includes("大人っぽい")), "理由に回答内容（雰囲気）が含まれる");

// 同点ルール：同じ入力なら常に同じ順位
ok(ids(D.diagnose(base, {shape:"unknown"})) === ids(D.diagnose(base, {shape:"unknown"})), "同じ回答なら順位が毎回同じ");

// 回答不足はエラー
let threw = false; try { D.diagnose({ q1: "A" }); } catch (e) { threw = true; }
ok(threw, "回答がそろっていない場合はエラー（ダミー結果を出さない）");

console.log(fail ? `\n${fail}件 失敗` : "\nすべて成功");
process.exit(fail ? 1 : 0);
