/* =========================================================
   analytics.js ― アクセス解析の「受け口」
   ---------------------------------------------------------
   初期状態では何も計測・送信しません（config.js の analytics.enabled = false）。
   サイト内の主なボタンはすべて Analytics.track("イベント名", {…}) を呼んでいるので、
   将来、解析サービスを導入するときは下の PROVIDERS に送信処理を1つ追加するだけで済みます。

   【絶対に送らないもの】顔写真・顔の特徴点・顔型・年齢区分・自由入力の文字（市区町村など）
   → sanitize() で、許可したキー以外は自動的に削除されます。
   ========================================================= */
(function (global) {
  "use strict";
  const cfg = (global.APP_CONFIG && global.APP_CONFIG.analytics) || {};

  /* 計測できるイベントの一覧（営業資料に使いたい指標） */
  const EVENTS = {
    page_view: "サイト訪問",
    diagnosis_start: "診断開始",
    diagnosis_complete: "診断完了",
    photo_analyzed: "顔写真の分析を実行（結果は送らない）",
    image_save: "髪型画像の保存ボタン",
    prompt_copy: "ChatGPT用プロンプトのコピー",
    chatgpt_open: "ChatGPTへの遷移",
    order_copy: "オーダー文のコピー",
    salon_search: "美容室検索（Googleマップ）の実行",
    salon_detail_view: "掲載美容室の詳細閲覧",
    salon_reserve_click: "予約ページへの遷移",
    salon_site_click: "公式サイト・Instagramへの遷移",
    instagram_click: "運営Instagramへの遷移",
    history_clear: "診断履歴の削除"
  };

  /* 送ってよいパラメータのキー（個人を特定しない値だけ） */
  const ALLOWED_KEYS = ["style_id", "rank", "salon_id", "listing_type", "prefecture", "source", "has_image", "mode"];

  function sanitize(params) {
    const out = {};
    if (!params) return out;
    for (const k of ALLOWED_KEYS) if (params[k] != null) out[k] = String(params[k]).slice(0, 60);
    return out;
  }

  /* ---- 送信先（将来ここに追加する） ----
     例：Google アナリティクス 4 を使う場合（index.html に gtag を読み込んだうえで）
       PROVIDERS.push((name, params) => { if (global.gtag) global.gtag("event", name, params); });
     例：自前のサーバーに送る場合
       PROVIDERS.push((name, params) => navigator.sendBeacon("/api/event", JSON.stringify({ name, params })));
  */
  const PROVIDERS = [];

  function track(name, params) {
    if (!EVENTS[name]) { if (cfg.debug) console.warn("[analytics] unknown event", name); return; }
    const safe = sanitize(params);
    if (cfg.debug) console.debug("[analytics]", name, safe);
    if (!cfg.enabled) return;
    for (const send of PROVIDERS) { try { send(name, safe); } catch (e) { /* 解析の失敗でサイトを止めない */ } }
  }

  global.Analytics = { track, EVENTS, PROVIDERS, sanitize };
})(window);
