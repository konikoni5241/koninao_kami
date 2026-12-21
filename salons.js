/* =========================================================
   salons.js ― 美容室検索（Googleマップ連携・掲載美容室の並べ替え）
   ---------------------------------------------------------
   ・Googleマップは「Google Maps URLs」（APIキー不要・無料）で検索リンクを作るだけです。
     検索結果の店舗を「おすすめ」「得意」とは表示しません。
   ・salons.json に登録された店舗だけを「掲載美容室」として表示します。
   ・スポンサー（有料）掲載は必ず「PR」を表示し、通常の掲載とは別の枠に出します。
   ========================================================= */
(function (global) {
  "use strict";

  const PREFECTURES = ["北海道","青森県","岩手県","宮城県","秋田県","山形県","福島県","茨城県","栃木県","群馬県","埼玉県","千葉県","東京都","神奈川県","新潟県","富山県","石川県","福井県","山梨県","長野県","岐阜県","静岡県","愛知県","三重県","滋賀県","京都府","大阪府","兵庫県","奈良県","和歌山県","鳥取県","島根県","岡山県","広島県","山口県","徳島県","香川県","愛媛県","高知県","福岡県","佐賀県","長崎県","熊本県","大分県","宮崎県","鹿児島県","沖縄県"];

  /* カット予算の選択肢（任意）。max は円。 */
  const BUDGETS = [
    { key: "", label: "指定しない", max: null },
    { key: "3000", label: "3,000円以下", max: 3000 },
    { key: "4000", label: "4,000円以下", max: 4000 },
    { key: "5000", label: "5,000円以下", max: 5000 },
    { key: "7000", label: "7,000円以下", max: 7000 }
  ];

  /* 得意な髪型の根拠の種類 */
  const EVIDENCE_LABELS = {
    salon_provided: "店舗からの情報",
    portfolio_verified: "施術事例を確認済み"
  };

  let cache = null;

  function cleanCity(s) {
    return String(s || "").replace(/[<>"'`\\]/g, "").replace(/\s+/g, " ").trim().slice(0, 30);
  }

  /* Googleマップ検索のキーワードとURLを作る（例：神戸市 メンズ美容室 センターパート） */
  function buildMapsQuery(pref, city, styleName) {
    const area = cleanCity(city) || pref || "";
    // 市区町村だけだと同名の地域があるため、都道府県も先頭に付ける（市区町村に都道府県名が含まれていれば省略）
    const areaFull = city && pref && !cleanCity(city).startsWith(pref) ? pref + " " + cleanCity(city) : area;
    return [areaFull, "メンズ美容室", styleName || ""].filter(Boolean).join(" ");
  }
  function buildMapsUrl(query) {
    return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(query);
  }

  async function loadSalons(path) {
    if (cache) return cache;
    try {
      const res = await fetch(path, { cache: "no-cache" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const json = await res.json();
      const list = Array.isArray(json.salons) ? json.salons : [];
      cache = list.filter(isValidSalon);
    } catch (e) {
      console.warn("[salons] salons.json を読み込めませんでした:", e.message);
      cache = [];
    }
    return cache;
  }

  const isHttps = (u) => typeof u === "string" && /^https:\/\/[^\s<>"']+$/.test(u);
  function isValidSalon(s) {
    if (!s || s.active === false) return false;
    if (!s.id || !s.name || !s.prefecture) return false;
    const l = s.listing || {};
    const today = new Date().toISOString().slice(0, 10);
    if (l.startDate && /^\d{4}-\d{2}-\d{2}$/.test(l.startDate) && l.startDate > today) return false;
    if (l.endDate && /^\d{4}-\d{2}-\d{2}$/.test(l.endDate) && l.endDate < today) return false;
    return true;
  }

  /* 表示順の考え方（根拠のある情報だけで並べる）
     ① 希望する髪型を得意としている（根拠：施術事例確認 > 店舗申告）
     ② 地域の一致（市区町村まで一致 > 都道府県のみ一致）
     ③ カット予算内
     ④ 施術事例画像がある
     同点なら店舗名の五十音順。スポンサー掲載はこの順位とは別枠で表示する。 */
  function rankSalons(salons, q) {
    const city = cleanCity(q.city);
    const budget = BUDGETS.find(b => b.key === q.budget);
    const rows = [];
    for (const s of salons) {
      if (s.prefecture !== q.prefecture) continue;
      const sp = (s.specialties || []).find(x => x.styleId === q.styleId);
      const cityMatch = !!(city && s.city && (s.city.includes(city) || city.includes(s.city)));
      const price = Number(s.mensCutPrice);
      const inBudget = !budget || !budget.max || (Number.isFinite(price) && price <= budget.max);
      const cases = (s.caseImages || []).filter(c => c && c.src);
      const caseForStyle = cases.some(c => c.styleId === q.styleId);
      let score = 0;
      if (sp) score += sp.evidence === "portfolio_verified" ? 40 : 30;
      if (cityMatch) score += 20; else if (!city) score += 10;
      if (inBudget) score += 10;
      if (caseForStyle) score += 8; else if (cases.length) score += 4;
      rows.push({ salon: s, score, styleMatch: !!sp, evidence: sp ? sp.evidence : null, cityMatch, inBudget, hasCases: cases.length > 0 });
    }
    const sorter = (a, b) => b.score - a.score || String(a.salon.name).localeCompare(String(b.salon.name), "ja");
    const sponsored = rows.filter(r => (r.salon.listing || {}).type === "sponsored").sort(sorter);
    const standard = rows.filter(r => (r.salon.listing || {}).type !== "sponsored").sort(sorter);
    return { sponsored, standard, total: rows.length };
  }

  global.Salons = { PREFECTURES, BUDGETS, EVIDENCE_LABELS, buildMapsQuery, buildMapsUrl, loadSalons, rankSalons, isHttps, cleanCity };
})(window);
