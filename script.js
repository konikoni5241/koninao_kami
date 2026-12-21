/* =========================================================
   script.js ― 画面の動き（画面遷移・写真・質問・結果・保存・コピー・美容室検索）
   ---------------------------------------------------------
   データ：hairstyles.js / salons.json
   計算　：diagnosis.js（スコアリング） / face-analyzer.js（顔分析） / salons.js（検索）
   設定　：config.js
   ========================================================= */
(function () {
  "use strict";

  const CFG = window.APP_CONFIG;
  const D = window.Diagnosis;
  const S = window.Salons;
  const A = window.Analytics;
  const STYLES = window.HAIRSTYLES;
  const styleById = (id) => STYLES.find(s => s.id === id);

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const isMobile = () => /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));

  /* ---------------- 状態 ----------------
     photo … 写真と特徴点。メモリ上だけ。保存しない。 */
  const state = {
    answers: {},
    qIndex: 0,
    face: { shape: "unknown", confidence: 0, source: "none" },
    results: null,
    selected: null,
    age: sessionStorage.getItem("akanuke-age") || null,
    consent: false
  };
  const photo = { url: null, img: null, analysis: null };

  /* ---------------- 保存（localStorage） ----------------
     保存するのは：回答・顔型の区分（例：卵型 / 不明）・選んだ髪型・保存日時だけ */
  const store = {
    read() { try { return JSON.parse(localStorage.getItem(CFG.storageKey) || "null"); } catch (e) { return null; } },
    write(data) { try { localStorage.setItem(CFG.storageKey, JSON.stringify(data)); } catch (e) { /* 容量不足・プライベートモードは無視 */ } },
    saveResult() {
      this.write({ v: 1, savedAt: new Date().toISOString(), answers: state.answers,
        face: { shape: state.face.shape, confidence: Math.round(state.face.confidence * 100) / 100, source: state.face.source },
        selected: state.selected, completed: true });
    },
    saveDraft() {
      const cur = this.read();
      if (cur && cur.completed) { cur.draft = { answers: state.answers, qIndex: state.qIndex, face: { shape: state.face.shape, confidence: state.face.confidence, source: state.face.source } }; this.write(cur); }
      else this.write({ v: 1, completed: false, draft: { answers: state.answers, qIndex: state.qIndex, face: { shape: state.face.shape, confidence: state.face.confidence, source: state.face.source } } });
    },
    clear() { try { localStorage.removeItem(CFG.storageKey); } catch (e) {} }
  };

  /* ---------------- 画面遷移（#/start 形式のハッシュで管理。戻るボタンにも対応） ---------------- */
  const SCREENS = ["start", "photo", "quiz", "loading", "result", "salon"];
  function show(name, opts) {
    opts = opts || {};
    SCREENS.forEach(n => { const el = $("#screen-" + n); if (el) el.classList.toggle("is-active", n === name); });
    document.body.dataset.screen = name;
    if (!opts.noHash && name !== "loading") {
      const h = "#/" + name;
      if (location.hash !== h) history.pushState(null, "", h);
    }
    if (!opts.keepScroll) window.scrollTo({ top: 0, left: 0, behavior: "instant" });
    updateTopbar();
  }
  function route() {
    const h = location.hash;
    if (!h.startsWith("#/")) return;
    const name = h.slice(2);
    if (name === "result") { if (ensureResult()) show("result", { noHash: true }); else show("start", { noHash: true }); return; }
    if (name === "quiz") { if (!state.answers || state.qIndex == null) state.qIndex = 0; renderQuestion(); show("quiz", { noHash: true }); return; }
    if (SCREENS.includes(name) && name !== "loading") show(name, { noHash: true });
  }
  window.addEventListener("popstate", route);

  function updateTopbar() {
    const saved = store.read();
    const b = $("#btn-topbar-result");
    b.hidden = !(saved && saved.completed) || document.body.dataset.screen === "result";
    $("#btn-show-last").hidden = !(saved && saved.completed);
  }

  /* ---------------- トースト ---------------- */
  let toastTimer = null;
  function toast(msg) {
    const t = $("#toast"); t.textContent = msg; t.classList.add("is-show");
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("is-show"), 2600);
  }

  /* ---------------- キャラ画像が無い場合は非表示 ---------------- */
  $$(".js-char").forEach(img => img.addEventListener("error", () => { img.hidden = true; }));

  /* =========================================================
     トップ
     ========================================================= */
  $("#btn-start").addEventListener("click", () => {
    A.track("diagnosis_start");
    resetDiagnosis();
    show("photo");
  });
  $("#btn-salon-only").addEventListener("click", () => { show("salon"); });
  $("#btn-show-last").addEventListener("click", () => { if (ensureResult()) { renderResult(); show("result"); } });
  $("#btn-topbar-result").addEventListener("click", () => { if (ensureResult()) { renderResult(); show("result"); } });
  $$("[data-go]").forEach(b => b.addEventListener("click", () => show(b.dataset.go)));
  $("#btn-salon-to-diag").addEventListener("click", () => { A.track("diagnosis_start", { source: "salon" }); resetDiagnosis(); show("photo"); });

  function resetDiagnosis() {
    state.answers = {}; state.qIndex = 0; state.results = null;
    state.face = { shape: "unknown", confidence: 0, source: "none" };
    deletePhoto(true);
    $("#self-face").hidden = true;
    $$("#self-face-options .choice").forEach(c => c.setAttribute("aria-checked", "false"));
  }

  /* =========================================================
     STEP 1：顔写真
     ========================================================= */
  const ACCEPT = ["image/jpeg", "image/png", "image/webp"];
  $("#photo-input").addEventListener("change", (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = ""; // 同じ写真を選び直しても反応するように
    if (!file) return;
    const okType = ACCEPT.includes(file.type) || /\.(jpe?g|png|webp)$/i.test(file.name);
    if (!okType) { showPhotoError("JPG・PNG・WebP の画像を選んでください。（iPhoneのHEIC写真は、スクリーンショットを撮ってから選ぶと使えます）", false); return; }
    if (file.size > 25 * 1024 * 1024) { showPhotoError("画像が大きすぎます（25MBまで）。スクリーンショットなど小さめの画像で試してください。", false); return; }
    loadPhoto(file);
  });

  function loadPhoto(file) {
    deletePhoto(true);
    $("#self-face").hidden = true;
    photo.url = URL.createObjectURL(file);
    const img = new Image();
    img.decoding = "async";
    img.onload = () => { photo.img = img; drawPreview(); runAnalysis(); };
    img.onerror = () => { showPhotoError("画像を読み込めませんでした。別の写真で試してください。", false); };
    img.src = photo.url;
    $("#upload-box").hidden = true;
    $("#analyze-box").hidden = false;
  }

  function drawPreview() {
    const c = $("#photo-canvas");
    const img = photo.img; if (!img) return;
    const max = 900;
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  }

  function setPhotoButtons(mode) {
    // mode: loading / ok / difficult / error
    $("#btn-photo-next").hidden = !(mode === "ok" || mode === "difficult");
    $("#btn-photo-next").textContent = mode === "difficult" ? "顔型なしで10問に進む →" : "この結果で10問に進む →";
    $("#btn-photo-retry").hidden = mode !== "error";
    $("#btn-photo-reselect").classList.toggle("is-disabled", mode === "loading");
  }

  async function runAnalysis() {
    const res = $("#analyze-result");
    res.innerHTML = "";
    $("#analyze-loading").hidden = false;
    $("#analyze-loading-text").textContent = window.FaceAnalyzer.isLoaded() ? "顔の特徴点を分析中…" : "顔分析モデルを読み込み中…（初回は数秒〜数十秒かかります）";
    setPhotoButtons("loading");
    try {
      await window.FaceAnalyzer.load();
      $("#analyze-loading-text").textContent = "顔の特徴点を分析中…";
      await new Promise(r => setTimeout(r, 30));
      if (!photo.img) return; // 途中で削除された
      const r = await window.FaceAnalyzer.analyze(photo.img);
      if (!photo.img) return;
      photo.analysis = r;
      $("#analyze-loading").hidden = true;
      if (!r.ok) { showPhotoError(r.message, true, "no-face"); return; }
      A.track("photo_analyzed");
      // 特徴点をプレビューに重ねて表示（分析した証拠）
      const c = $("#photo-canvas");
      const ctx = c.getContext("2d");
      ctx.drawImage(r.canvas, 0, 0, c.width, c.height);
      const tmp = document.createElement("canvas"); tmp.width = c.width; tmp.height = c.height;
      window.FaceAnalyzer.drawOverlay(tmp, r); ctx.drawImage(tmp, 0, 0);
      r.canvas = null; // 縮小コピーも破棄
      renderAnalysis(r);
    } catch (err) {
      console.error(err);
      $("#analyze-loading").hidden = true;
      photo.analysis = null;
      showPhotoError("この端末・ブラウザでは顔分析を実行できませんでした。（" + esc(err && err.message || "読み込みエラー") + "）<br>通信状況を確認して「もう一度分析する」を押すか、写真を使わずに診断できます。", true, "load");
    }
  }

  function confText(conf) {
    if (conf >= 0.75) return "傾向がはっきり出ています";
    if (conf >= 0.5) return "やや傾向があります";
    return "傾向は弱めです（参考程度に）";
  }
  function balanceText(b) {
    if (b < 0.03) return "ほぼ均等";
    if (b < 0.07) return "わずかに差あり";
    return "差あり（写真の向きの影響が大きい可能性）";
  }

  function renderAnalysis(r) {
    const box = $("#analyze-result");
    const m = r.metrics;
    const fx = (v, d) => v.toFixed(d == null ? 2 : d);
    const metricsHtml = `
      <dl class="metrics">
        <div><dt>顔の縦横比</dt><dd>${fx(m.ratio)}</dd></div>
        <div><dt>おでこ幅 ÷ 頬の幅</dt><dd>${fx(m.foreheadRatio)}</dd></div>
        <div><dt>エラ幅 ÷ 頬の幅</dt><dd>${fx(m.jawRatio)}</dd></div>
        <div><dt>あご先の細さ</dt><dd>${fx(m.chinTaper)}</dd></div>
        <div><dt>左右の幅のバランス</dt><dd>${balanceText(m.balance)}</dd></div>
      </dl>
      <p class="tiny">※縦横比は「おでこ上部〜あご先」と「頬の最大幅」の比率です。写真の角度やレンズで数値は変わります。</p>`;
    if (r.shape === "difficult") {
      state.face = { shape: "unknown", confidence: 0, source: "photo-difficult" };
      box.innerHTML = `
        <div class="face-result face-result--warn">
          <p class="face-result__label">分析結果</p>
          <p class="face-result__shape">判定が難しい</p>
          <ul class="face-result__issues">${r.issues.map(i => `<li>${esc(i)}</li>`).join("")}</ul>
          <p>顔の特徴点は検出できましたが、写真の条件により顔型の傾向を正しく推定できません。別の写真を選ぶか、顔型を使わずに診断できます。</p>
        </div>${metricsHtml}`;
      setPhotoButtons("difficult");
      return;
    }
    const F = D.FACE_SHAPES;
    state.face = { shape: r.shape, confidence: r.confidence, source: "photo" };
    const near = r.confidence < 0.6 ? `<p class="face-result__near">（${esc(F[r.second].label)}寄りの特徴もあります）</p>` : "";
    box.innerHTML = `
      <div class="face-result">
        <p class="face-result__label">顔の輪郭の傾向（参考）</p>
        <p class="face-result__shape">${esc(F[r.shape].label)}<small>の傾向</small></p>
        ${near}
        <p class="face-result__conf"><span class="meter"><span class="meter__fill js-meter" data-w="${Math.round(r.confidence * 100)}"></span></span>${confText(r.confidence)}</p>
        ${r.issues.length ? `<ul class="face-result__issues">${r.issues.map(i => `<li>${esc(i)}</li>`).join("")}</ul>` : ""}
        <p class="tiny">顔型は髪型選びの「参考要素の1つ」です。顔型だけでおすすめを決めることはありません。</p>
      </div>${metricsHtml}`;
    $$(".js-meter", box).forEach(el => { el.style.width = el.dataset.w + "%"; });
    setPhotoButtons("ok");
  }

  function showPhotoError(msg, keepPreview, kind) {
    $("#analyze-loading").hidden = true;
    if (!keepPreview) { deletePhoto(true); }
    const box = keepPreview ? $("#analyze-result") : null;
    const html = `<div class="face-result face-result--error" role="alert"><p class="face-result__label">${kind === "no-face" ? "顔が見つかりませんでした" : "エラー"}</p><p>${msg}</p></div>`;
    if (box) { box.innerHTML = html; setPhotoButtons(kind === "load" ? "error" : "none"); state.face = { shape: "unknown", confidence: 0, source: "none" }; }
    else { const u = $("#upload-box"); let e = $(".upload__error", u); if (!e) { e = document.createElement("div"); e.className = "upload__error"; u.appendChild(e); } e.innerHTML = html; }
  }

  function deletePhoto(silent) {
    if (photo.url) URL.revokeObjectURL(photo.url);
    photo.url = null; photo.img = null; photo.analysis = null;
    const c = $("#photo-canvas"); c.getContext("2d").clearRect(0, 0, c.width, c.height); c.width = 1; c.height = 1;
    $("#analyze-result").innerHTML = "";
    $("#analyze-box").hidden = true;
    $("#upload-box").hidden = false;
    const e = $(".upload__error"); if (e) e.remove();
    if (state.face.source && state.face.source.startsWith("photo")) state.face = { shape: "unknown", confidence: 0, source: "none" };
    if (!silent) toast("写真を削除しました");
  }

  $("#btn-photo-delete").addEventListener("click", () => deletePhoto(false));
  $("#btn-photo-retry").addEventListener("click", () => { if (photo.img) { drawPreview(); runAnalysis(); } });
  $("#btn-photo-next").addEventListener("click", () => { startQuiz(); });

  /* 写真なし：顔型の自己申告 */
  (function renderSelfFace() {
    const box = $("#self-face-options");
    const keys = ["round", "long", "oval", "base", "invtri", "unknown"];
    box.innerHTML = keys.map(k => `
      <button type="button" class="choice" role="radio" aria-checked="false" data-face="${k}">
        <span class="choice__shape choice__shape--${k}" aria-hidden="true"></span>
        <span class="choice__label">${esc(D.FACE_SHAPES[k].label)}</span>
        <span class="choice__sub">${esc(D.FACE_SHAPES[k].desc)}</span>
      </button>`).join("");
    box.addEventListener("click", (e) => {
      const b = e.target.closest("[data-face]"); if (!b) return;
      $$(".choice", box).forEach(c => c.setAttribute("aria-checked", String(c === b)));
      const k = b.dataset.face;
      state.face = k === "unknown" ? { shape: "unknown", confidence: 0, source: "self-unknown" } : { shape: k, confidence: 0.6, source: "self" };
      setTimeout(startQuiz, 220);
    });
  })();
  $("#btn-no-photo").addEventListener("click", () => {
    deletePhoto(true);
    $("#self-face").hidden = false;
    $("#self-face").scrollIntoView({ behavior: "smooth", block: "start" });
  });

  /* =========================================================
     STEP 2：10問
     ========================================================= */
  function startQuiz() {
    state.qIndex = 0; state.answers = state.answers || {};
    // 写真は次の画面では使わないので、ここでメモリから消す（顔型の区分だけ残す）
    if (photo.url) { URL.revokeObjectURL(photo.url); }
    photo.url = null; photo.img = null; photo.analysis = null;
    renderQuestion(); show("quiz");
  }

  function renderQuestion() {
    const qs = D.QUESTIONS;
    const i = Math.max(0, Math.min(qs.length - 1, state.qIndex));
    const q = qs[i];
    $("#quiz-count").textContent = (i + 1) + "/" + qs.length;
    $("#progress").setAttribute("aria-valuenow", String(i + 1));
    $("#progress-fill").style.width = ((i + 1) / qs.length * 100) + "%";
    const cur = state.answers[q.id];
    $("#quiz-body").innerHTML = `
      <div class="q is-enter">
        <p class="q__num">Q${i + 1}</p>
        <h2 class="q__title">${esc(q.title)}</h2>
        ${q.hint ? `<p class="q__hint">${esc(q.hint)}</p>` : ""}
        <div class="q__options" role="radiogroup" aria-label="${esc(q.title)}">
          ${q.options.map(o => `
            <button type="button" class="opt${cur === o.key ? " is-selected" : ""}" role="radio" aria-checked="${cur === o.key}" data-key="${o.key}">
              <span class="opt__key">${o.key}</span>
              <span class="opt__text">${esc(o.label)}${o.sub ? `<small>${esc(o.sub)}</small>` : ""}</span>
            </button>`).join("")}
        </div>
      </div>`;
    requestAnimationFrame(() => { const el = $(".q", $("#quiz-body")); if (el) el.classList.remove("is-enter"); });
  }

  let answering = false;
  $("#quiz-body").addEventListener("click", (e) => {
    const b = e.target.closest(".opt"); if (!b || answering) return;
    answering = true;
    const q = D.QUESTIONS[state.qIndex];
    state.answers[q.id] = b.dataset.key;
    $$(".opt", $("#quiz-body")).forEach(o => { const on = o === b; o.classList.toggle("is-selected", on); o.setAttribute("aria-checked", String(on)); });
    store.saveDraft();
    setTimeout(() => {
      answering = false;
      if (state.qIndex < D.QUESTIONS.length - 1) { state.qIndex++; renderQuestion(); window.scrollTo({ top: 0 }); }
      else finishQuiz();
    }, 230);
  });
  $("#btn-quiz-back").addEventListener("click", () => {
    if (state.qIndex > 0) { state.qIndex--; renderQuestion(); }
    else show("photo");
  });

  function finishQuiz() {
    if (!D.validateAnswers(state.answers)) {
      const missing = D.QUESTIONS.findIndex(q => !state.answers[q.id]);
      state.qIndex = Math.max(0, missing); renderQuestion(); toast("未回答の質問があります"); return;
    }
    show("loading");
    setTimeout(() => {
      computeResults();
      state.selected = state.results[0].id;
      store.saveResult();
      A.track("diagnosis_complete", { style_id: state.selected, mode: state.face.source });
      renderResult();
      show("result");
    }, 1100);
  }

  function computeResults() {
    state.results = D.diagnose(state.answers, state.face);
  }

  /* 保存済みの結果から復元（再読み込み・ChatGPTから戻った時） */
  function ensureResult() {
    if (state.results) return true;
    const saved = store.read();
    if (!saved || !saved.completed || !D.validateAnswers(saved.answers)) return false;
    state.answers = saved.answers;
    state.face = saved.face || { shape: "unknown", confidence: 0, source: "none" };
    computeResults();
    state.selected = saved.selected && state.results.slice(0, 3).some(r => r.id === saved.selected) ? saved.selected : state.results[0].id;
    renderResult();
    return true;
  }

  /* =========================================================
     画像（参考画像 / プレースホルダー）
     ========================================================= */
  const imageCache = {};
  function checkImage(src) {
    if (!src) return Promise.resolve(false);
    if (imageCache[src] != null) return Promise.resolve(imageCache[src]);
    return new Promise(res => {
      const im = new Image();
      im.onload = () => { imageCache[src] = im.naturalWidth > 0; res(imageCache[src]); };
      im.onerror = () => { imageCache[src] = false; res(false); };
      im.src = src;
    });
  }
  const PLACEHOLDER_SVG = `<svg viewBox="0 0 120 120" aria-hidden="true"><defs><linearGradient id="ph" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3a3a3e"/><stop offset="1" stop-color="#1c1c1f"/></linearGradient></defs><path d="M60 18c-22 0-36 14-36 34 0 6 1 11 3 15 2-10 9-17 18-20 7 6 22 8 33 4 4 4 7 10 8 16 2-4 3-9 3-15 0-20-12-34-29-34z" fill="url(#ph)"/><ellipse cx="60" cy="66" rx="22" ry="27" fill="#2a2a2d"/><path d="M28 120c3-18 16-27 32-27s29 9 32 27z" fill="#232326"/></svg>`;
  function hairImageHtml(style, size) {
    return `<div class="hairimg hairimg--${size || "m"}" data-img="${esc(style.id)}"><div class="hairimg__ph">${PLACEHOLDER_SVG}<span class="hairimg__en">${esc(style.en)}</span><span class="hairimg__note">参考画像は準備中です</span></div></div>`;
  }
  /* 描画後に画像があるか確認して差し替える */
  function hydrateImages(root) {
    $$(".hairimg[data-img]", root).forEach(async (el) => {
      const s = styleById(el.dataset.img); if (!s) return;
      const ok = await checkImage(s.image);
      if (ok && !el.querySelector("img")) {
        el.innerHTML = `<img src="${esc(s.image)}" alt="${esc(s.name)}の参考画像" loading="lazy">`;
        el.classList.add("has-img");
      }
    });
  }

  /* =========================================================
     STEP 3：結果
     ========================================================= */
  const MEDALS = ["🥇", "🥈", "🥉"];
  const stars = (n) => "★".repeat(n) + "☆".repeat(5 - n);

  function lengthBadge(r) {
    if (r.lengthStatus === "now") return { cls: "ok", text: "◎ 今の長さで挑戦できる" };
    if (r.lengthStatus === "cut") return { cls: "ok", text: "○ 今の長さから切れば今すぐできる" };
    return { cls: "warn", text: "△ 今すぐではなく、髪を伸ばしてから挑戦する髪型" };
  }
  function faceBasisText() {
    const f = state.face, F = D.FACE_SHAPES;
    if (f.source === "photo" && f.shape !== "unknown") return "顔写真の分析（" + F[f.shape].label + "の傾向・参考）";
    if (f.source === "photo-difficult") return "顔写真は「判定が難しい」ため顔型なし";
    if (f.source === "self" && f.shape !== "unknown") return "顔型の自己申告（" + F[f.shape].label + "・参考）";
    return "顔型なし";
  }

  function renderResult() {
    const rs = state.results; if (!rs) return;
    const top = rs.slice(0, 3);
    if (!state.selected || !top.some(r => r.id === state.selected)) state.selected = top[0].id;

    $("#result-bubble").innerHTML = `回答的に<strong>${esc(top[0].style.name)}</strong>がイチオシやで！<br>まずは画像で確認してみ。`;
    $("#podium").innerHTML = top.map((r, i) => `
      <li class="podium__item podium__item--${i + 1}">
        <span class="podium__medal">${MEDALS[i]}</span>
        <span class="podium__rank">${i + 1}位</span>
        <span class="podium__name">${esc(r.style.name)}</span>
        <span class="podium__score">${r.score}<small>pt</small></span>
      </li>`).join("");
    $("#result-basis").textContent = "診断の材料：10問の回答 ＋ " + faceBasisText() + "。スコアは回答との相性の目安で、似合うことを保証するものではありません。";

    $("#top-cards").innerHTML = top.map((r, i) => cardHtml(r, i)).join("") + othersHtml(rs.slice(3));
    hydrateImages($("#top-cards"));

    // 全部「伸ばしてから」の場合は、今すぐできる髪型も案内
    const interim = $("#interim-note");
    if (top.every(r => !r.readyNow)) {
      const now = rs.find(r => r.readyNow);
      interim.innerHTML = now ? `<div class="notice notice--soft"><p class="notice__title">⏳ 伸ばしている間のおすすめ</p><p>TOP3は今すぐには作れない髪型です。伸ばしている間は「<strong>${esc(now.style.name)}</strong>」（${now.score}pt）がおすすめ。美容師さんに「${esc(top[0].style.name)}を目指して伸ばしたい」と伝えると、伸ばしやすい切り方にしてもらえます。</p></div>` : "";
    } else interim.innerHTML = "";

    renderStyleTabs();
    renderAgeGate();
    renderAI();
    renderOrder();
    renderSet();
    setSalonDefaultStyle(state.selected === top[0].id ? top[0].id : state.selected);
  }

  function cardHtml(r, i) {
    const s = r.style, lb = lengthBadge(r);
    const cautions = r.flags.filter(f => f.type !== "skill-note" || i === 0);
    return `
      <article class="card card--rank${i + 1}" id="card-${esc(s.id)}" aria-label="${i + 1}位 ${esc(s.name)}">
        <div class="card__media">
          <span class="card__rank">${MEDALS[i]} <b>${i + 1}位</b></span>
          <button type="button" class="card__zoom js-zoom" data-id="${esc(s.id)}" aria-label="${esc(s.name)}の画像を拡大">${hairImageHtml(s, i === 0 ? "l" : "m")}<span class="card__zoom-hint">🔍 タップで拡大</span></button>
        </div>
        <div class="card__body">
          <p class="card__en">${esc(s.en)}</p>
          <h3 class="card__name">${esc(s.name)}</h3>
          <p class="card__score"><span class="meter meter--light"><span class="meter__fill js-meter" data-w="${r.score}"></span></span><b>${r.score}</b>pt</p>
          <p class="card__desc">${esc(s.description)}</p>
          <p class="card__sub">おすすめする理由</p>
          <ul class="reasons">${r.reasons.map(t => `<li>${esc(t)}</li>`).join("")}</ul>
          <dl class="spec">
            <div><dt>セット難易度</dt><dd class="stars" aria-label="5段階中${s.difficulty}">${stars(s.difficulty)}</dd></div>
            <div><dt>セット時間</dt><dd>約${s.setMinutes}分</dd></div>
            <div><dt>必要な髪の長さ</dt><dd>${esc(s.lengthNeeded)}</dd></div>
            <div><dt>校則</dt><dd>${esc(s.schoolNote)}</dd></div>
          </dl>
          <p class="badge badge--${lb.cls}">${lb.text}</p>
          ${cautions.length ? `<ul class="cautions">${cautions.map(f => `<li>${esc(f.text)}</li>`).join("")}</ul>` : ""}
          <div class="card__actions">
            <button type="button" class="btn btn--primary btn--block js-save" data-id="${esc(s.id)}" data-rank="${i + 1}">📥 この髪型の画像を保存</button>
            <button type="button" class="btn btn--outline btn--block js-choose" data-id="${esc(s.id)}">この髪型でAI・美容室に進む</button>
          </div>
        </div>
      </article>`;
  }

  function othersHtml(rest) {
    return `
      <details class="others">
        <summary>4位〜10位の髪型も見る</summary>
        <ol class="others__list" start="4">
          ${rest.map(r => `<li><span class="others__name">${esc(r.style.name)}</span><span class="others__score">${r.score}pt</span><span class="others__feat">${esc(r.style.feature)}</span>${r.flags.filter(f => f.type === "school" || f.type === "grow").map(f => `<span class="others__flag">${f.type === "school" ? "校則注意" : "要・伸ばす"}</span>`).join("")}</li>`).join("")}
        </ol>
      </details>`;
  }

  // 結果ページ内のクリック
  $("#screen-result").addEventListener("click", (e) => {
    const save = e.target.closest(".js-save");
    if (save) { saveStyleImage(styleById(save.dataset.id), save.dataset.rank); return; }
    const zoom = e.target.closest(".js-zoom");
    if (zoom) { openLightbox(styleById(zoom.dataset.id)); return; }
    const choose = e.target.closest(".js-choose");
    if (choose) { selectStyle(choose.dataset.id); scrollToId("sec-ai"); return; }
    const tab = e.target.closest(".js-style-tab");
    if (tab) { selectStyle(tab.dataset.id); return; }
  });
  // ページ内リンク（ハッシュを書き換えずにスクロール）
  document.addEventListener("click", (e) => {
    const a = e.target.closest('a[href^="#sec-"]'); if (!a) return;
    e.preventDefault(); scrollToId(a.getAttribute("href").slice(1));
  });
  function scrollToId(id) { const el = document.getElementById(id); if (el) el.scrollIntoView({ behavior: "smooth", block: "start" }); }

  function selectStyle(id) {
    if (!state.results.slice(0, 3).some(r => r.id === id)) return;
    state.selected = id; store.saveResult();
    renderStyleTabs(); renderAI(); renderOrder(); renderSet();
  }

  function renderStyleTabs() {
    const top = state.results.slice(0, 3);
    $$(".js-style-tabs").forEach(box => {
      box.innerHTML = top.map((r, i) => `<button type="button" role="tab" class="tab js-style-tab${r.id === state.selected ? " is-active" : ""}" aria-selected="${r.id === state.selected}" data-id="${esc(r.id)}">${MEDALS[i]} ${esc(r.style.name)}</button>`).join("");
    });
    $$(".js-meter").forEach(el => { el.style.width = el.dataset.w + "%"; });
  }

  /* =========================================================
     画像の保存・拡大
     ========================================================= */
  async function saveStyleImage(style, rank) {
    if (!style) return;
    const hasImg = await checkImage(style.image);
    A.track("image_save", { style_id: style.id, rank, has_image: hasImg ? 1 : 0 });
    let blob, filename;
    try {
      if (hasImg) {
        const res = await fetch(style.image);
        blob = await res.blob();
        const ext = (style.image.split(".").pop() || "jpg").toLowerCase();
        filename = "hairstyle-" + style.id + "." + ext;
      } else {
        blob = await makeOrderCard(style);
        filename = "order-card-" + style.id + ".png";
      }
    } catch (e) {
      openLightbox(style, true); return;
    }
    // ① スマホ：共有シート（「画像を保存」が選べる）
    if (isMobile() && navigator.canShare) {
      try {
        const file = new File([blob], filename, { type: blob.type || "image/png" });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: style.name });
          toast("共有メニューから「画像を保存」を選んでね");
          return;
        }
      } catch (e) {
        if (e && e.name === "AbortError") return; // ユーザーがキャンセル
      }
    }
    // ② PC など：ダウンロード
    try {
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a"); a.href = url; a.download = filename;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast(hasImg ? "画像を保存しました" : "参考画像が未設定のため、オーダーカード画像を保存しました");
      if (isMobile()) openLightbox(style, true, blob);
    } catch (e) {
      openLightbox(style, true, blob);
    }
  }

  function openLightbox(style, saveHelp, blob) {
    if (!style) return;
    const box = $("#lightbox");
    $("#lightbox-title").textContent = style.name;
    const holder = $("#lightbox-img");
    checkImage(style.image).then(async (ok) => {
      if (ok) holder.innerHTML = `<img src="${esc(style.image)}" alt="${esc(style.name)}の参考画像">`;
      else {
        const b = blob || await makeOrderCard(style);
        const url = URL.createObjectURL(b);
        holder.innerHTML = `<img src="${url}" alt="${esc(style.name)}のオーダーカード">`;
        holder.dataset.url = url;
      }
    });
    $("#lightbox-hint").innerHTML = (saveHelp ? "<b>保存できなかった場合は：</b><br>" : "") +
      "📱 iPhone：画像を長押し →「“写真”に保存」<br>📱 Android：画像を長押し →「画像をダウンロード」<br>📸 それでもダメなら、この画面のスクリーンショットを撮ってね";
    openModal(box);
  }

  /* 参考画像が無いときの「オーダーカード」画像（端末内で生成） */
  function makeOrderCard(style) {
    return new Promise((resolve, reject) => {
      const W = 1080, H = 1350, c = document.createElement("canvas"); c.width = W; c.height = H;
      const x = c.getContext("2d");
      x.fillStyle = "#0b0b0c"; x.fillRect(0, 0, W, H);
      x.strokeStyle = "#c9b48a"; x.lineWidth = 3; x.strokeRect(48, 48, W - 96, H - 96);
      const font = (w, s) => `${w} ${s}px "Hiragino Sans","Hiragino Kaku Gothic ProN","Noto Sans JP","Yu Gothic",Meiryo,sans-serif`;
      x.fillStyle = "#c9b48a"; x.font = font(600, 30); x.fillText("HAIR ORDER CARD", 100, 140);
      x.fillStyle = "#8a8a90"; x.font = font(400, 26); x.fillText(style.en, 100, 186);
      x.fillStyle = "#ffffff"; x.font = font(800, 76); x.fillText(style.name, 100, 290);
      const wrap = (text, y, size, color, lh, maxW) => {
        x.font = font(500, size); x.fillStyle = color;
        let line = "";
        for (const ch of text) {
          if (x.measureText(line + ch).width > maxW) { x.fillText(line, 100, y); y += lh; line = ch; } else line += ch;
        }
        if (line) { x.fillText(line, 100, y); y += lh; }
        return y;
      };
      let y = wrap(style.feature, 370, 34, "#d8d8dc", 52, W - 200);
      y += 30; x.fillStyle = "#c9b48a"; x.font = font(700, 30); x.fillText("美容師さんへ", 100, y); y += 56;
      y = wrap(style.order, y, 36, "#ffffff", 58, W - 200);
      y += 24; x.fillStyle = "#c9b48a"; x.font = font(700, 30); x.fillText("必要な長さ", 100, y); y += 52;
      y = wrap(style.lengthNeeded, y, 32, "#d8d8dc", 48, W - 200);
      x.fillStyle = "#6c6c72"; x.font = font(400, 24);
      x.fillText("※参考画像が未設定のため文字のカードです", 100, H - 130);
      x.fillText(CFG.serviceName, 100, H - 90);
      c.toBlob(b => b ? resolve(b) : reject(new Error("canvas")), "image/png");
    });
  }

  /* ---------------- モーダル共通 ---------------- */
  let lastFocus = null;
  function openModal(m) { lastFocus = document.activeElement; m.hidden = false; document.body.classList.add("no-scroll"); const c = $("[data-close]", m); if (c) c.focus(); }
  function closeModal(m) {
    m.hidden = true; document.body.classList.remove("no-scroll");
    const h = $("#lightbox-img"); if (h.dataset.url) { URL.revokeObjectURL(h.dataset.url); delete h.dataset.url; }
    if (lastFocus) lastFocus.focus();
  }
  $$(".modal").forEach(m => m.addEventListener("click", (e) => { if (e.target === m || e.target.closest("[data-close]")) closeModal(m); }));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") $$(".modal").forEach(m => { if (!m.hidden) closeModal(m); }); });

  /* =========================================================
     STEP 4–5：ChatGPTで試す
     ========================================================= */
  function renderAgeGate() {
    $$("#age-gate .seg__btn").forEach(b => b.classList.toggle("is-active", b.dataset.age === state.age));
    $("#ai-under13").hidden = state.age !== "under13";
    $("#ai-flow").hidden = !(state.age === "13to18" || state.age === "over18");
    $("#ai-consent").hidden = state.age !== "13to18";
    $("#consent-check").checked = state.consent;
    updateConsentButtons();
  }
  $("#age-gate").addEventListener("click", (e) => {
    const b = e.target.closest("[data-age]"); if (!b) return;
    state.age = b.dataset.age;
    try { sessionStorage.setItem("akanuke-age", state.age); } catch (err) {}
    if (state.age !== "13to18") state.consent = false;
    renderAgeGate();
  });
  $("#consent-check").addEventListener("change", (e) => { state.consent = e.target.checked; updateConsentButtons(); });
  function updateConsentButtons() {
    const ok = state.age === "over18" || (state.age === "13to18" && state.consent);
    $$(".js-need-consent").forEach(b => { b.disabled = !ok; b.title = ok ? "" : "保護者の同意にチェックしてください"; });
  }

  function buildPrompt(style, hasImage) {
    const intro = hasImage
      ? "添付した2枚の画像を使って、髪型シミュレーション画像を生成してください。\n画像1：自分の顔写真\n画像2：希望する髪型の参考画像\n画像1の人物の顔をできる限り忠実に維持しながら、髪型だけを画像2の髪型に変更してください。"
      : "添付した画像（自分の顔写真）を使って、髪型シミュレーション画像を生成してください。\n画像1：自分の顔写真\n（髪型の参考画像はありません。下の【髪型の特徴】の説明を参考にしてください）\n画像1の人物の顔をできる限り忠実に維持しながら、髪型だけを下の髪型に変更してください。";
    return [
      intro, "",
      "【希望する髪型】", style.name, "",
      "【髪型の特徴】", style.description + " " + style.feature, "",
      "【重要な条件】",
      "・目の形や大きさを変更しない",
      "・眉毛の形を変更しない",
      "・鼻の形を変更しない",
      "・口の形を変更しない",
      "・顔の輪郭を変更しない",
      "・顔のパーツの位置や比率を変更しない",
      "・肌の色や質感を変更しない",
      "・美肌加工や小顔加工をしない",
      "・表情を変更しない",
      "・顔の角度を変更しない",
      "・服装や背景を変更しない",
      "・髪色は元の写真を基本的に維持する",
      hasImage ? "・髪型は参考画像にできる限り忠実に再現する" : "・髪型は【髪型の特徴】の説明にできる限り忠実に再現する",
      "・自然な写真として仕上げる", "",
      "最優先するのは、元の人物の顔の再現性です。",
      "元の顔の特徴を変えてまで、髪型を再現することは避けてください。"
    ].join("\n");
  }

  async function renderAI() {
    const s = styleById(state.selected); if (!s) return;
    const r = state.results.find(x => x.id === s.id);
    const has = await checkImage(s.image);
    $("#ai-image").innerHTML = `
      <div class="ai-image">
        <button type="button" class="ai-image__thumb js-zoom" data-id="${esc(s.id)}" aria-label="拡大">${hairImageHtml(s, "s")}</button>
        <div>
          <p class="ai-image__name">${esc(s.name)}</p>
          <p class="tiny">${has ? "参考画像をスマホに保存しておこう。" : "参考画像が未設定のため、髪型の説明入りカードを保存できます。プロンプトも説明文だけで生成する内容に切り替わります。"}</p>
          <button type="button" class="btn btn--light btn--small js-save" data-id="${esc(s.id)}" data-rank="${r ? r.rank : ""}">📥 この髪型の画像を保存</button>
        </div>
      </div>`;
    hydrateImages($("#ai-image"));
    $("#prompt-text").textContent = buildPrompt(s, has);
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; }
    } catch (e) { /* フォールバックへ */ }
    const ta = document.createElement("textarea");
    ta.value = text; ta.setAttribute("readonly", ""); ta.className = "copy-buffer";
    document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, text.length);
    let ok = false; try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    ta.remove();
    return ok;
  }

  $("#btn-copy-prompt").addEventListener("click", async () => {
    const ok = await copyText($("#prompt-text").textContent);
    A.track("prompt_copy", { style_id: state.selected });
    if (ok) toast("📋 プロンプトをコピーしました");
    else { $(".prompt-box").open = true; selectText($("#prompt-text")); toast("自動コピーできませんでした。表示された文章を長押ししてコピーしてね"); }
  });
  function selectText(el) { const r = document.createRange(); r.selectNodeContents(el); const s = window.getSelection(); s.removeAllRanges(); s.addRange(r); }

  $("#btn-open-chatgpt").addEventListener("click", () => {
    A.track("chatgpt_open", { style_id: state.selected });
    store.saveResult(); // 戻ってきた時のために念のため保存
    // 新しいタブで開く（noopener 付きの window.open は戻り値が null になるため、リンクを作ってクリックする）
    const a = document.createElement("a");
    a.href = CFG.chatgptUrl; a.target = "_blank"; a.rel = "noopener noreferrer";
    document.body.appendChild(a); a.click(); a.remove();
  });

  /* =========================================================
     STEP 7：オーダー文
     ========================================================= */
  function orderNotes(style, r) {
    const a = state.answers, notes = [];
    if (a.q8 === "A") notes.push("校則が厳しいので、校則の範囲（前髪・耳・えり足の長さ、刈り上げなど）に収まるようにしてほしいです。");
    else if (a.q8 === "B" && style.schoolRisk !== "low") notes.push("学校の校則に一部制限があるので、目立ちすぎないように調整してほしいです。");
    if (a.q2 === "C") notes.push("クセが強いので、クセを活かせるか、縮毛矯正などが必要か相談したいです。");
    else if (a.q2 === "B") notes.push("少しクセがあるので、クセが出ても形がくずれにくい切り方にしてほしいです。");
    if (a.q3 === "C") notes.push("髪が多いので、量を減らして軽くしてほしいです。");
    if (a.q3 === "A") notes.push("髪が少なめなので、すきすぎないでほしいです。");
    if (a.q6 === "A") notes.push("朝セットする時間がほぼないので、乾かすだけで形になるようにしてほしいです。");
    else if (a.q7 === "A" || a.q7 === "B") notes.push("セットに慣れていないので、ドライヤーだけでも再現しやすいようにしてほしいです。");
    if (r && r.lengthStatus === "grow") notes.push("今は長さが足りないので、" + style.name + "を目指して伸ばしやすい切り方を相談したいです。");
    if (r && r.lengthStatus === "cut" && a.q10 === "A") notes.push("できるだけ長さは残したいので、切る長さを相談したいです。");
    notes.push("家でのセット方法も教えてもらえるとうれしいです。");
    return notes;
  }
  function orderFullText(style, r) {
    const notes = orderNotes(style, r);
    return "【" + style.name + "】\n" + style.order + (notes.length ? "\n\n【伝えておきたいこと】\n" + notes.map(n => "・" + n).join("\n") : "");
  }

  function renderOrder() {
    const s = styleById(state.selected); if (!s) return;
    const r = state.results.find(x => x.id === s.id);
    const notes = orderNotes(s, r);
    $("#order-body").innerHTML = `
      <div class="order">
        <button type="button" class="order__img js-zoom" data-id="${esc(s.id)}" aria-label="拡大">${hairImageHtml(s, "m")}</button>
        <div class="order__card">
          <p class="order__label">【${esc(s.name)}】</p>
          <p class="order__text">「${esc(s.order)}」</p>
          <p class="order__label order__label--sub">伝えておきたいこと（あなたの回答から）</p>
          <ul class="order__notes">${notes.map(n => `<li>${esc(n)}</li>`).join("")}</ul>
        </div>
        <div class="order__actions">
          <button type="button" class="btn btn--primary btn--block" id="btn-copy-order">📋 オーダー文をコピー</button>
          <button type="button" class="btn btn--outline btn--block" id="btn-show-mode">👀 美容師さんに見せる画面にする</button>
        </div>
        <ul class="tips">
          <li>💡 予約サイトの「要望欄」にコピーして貼り付けてもOK。</li>
          <li>💡 当日は参考画像を見せながら「この写真みたいにしたいです」と伝えるとズレにくい。</li>
          <li>💡 学割があるか、予約のときに確認してみよう。</li>
        </ul>
      </div>`;
    hydrateImages($("#order-body"));
    $("#btn-copy-order").addEventListener("click", async () => {
      const ok = await copyText(orderFullText(s, r));
      A.track("order_copy", { style_id: s.id });
      toast(ok ? "📋 オーダー文をコピーしました" : "コピーできませんでした。文章を長押ししてコピーしてね");
    });
    $("#btn-show-mode").addEventListener("click", () => openShowMode(s, notes));
  }

  function openShowMode(s, notes) {
    $("#showmode-title").textContent = s.name;
    $("#showmode-img").innerHTML = hairImageHtml(s, "l");
    hydrateImages($("#showmode-img"));
    $("#showmode-text").textContent = s.order;
    $("#showmode-notes").innerHTML = notes.slice(0, -1).map(n => `<li>${esc(n)}</li>`).join("");
    openModal($("#showmode"));
  }

  /* =========================================================
     STEP 8：セット方法
     ========================================================= */
  function renderSet() {
    const s = styleById(state.selected); if (!s) return;
    $("#set-body").innerHTML = `
      <div class="setguide">
        <dl class="spec spec--row">
          <div><dt>セット時間</dt><dd>約${s.setMinutes}分</dd></div>
          <div><dt>難易度</dt><dd class="stars">${stars(s.difficulty)}</dd></div>
          <div><dt>必要な技術</dt><dd>${esc(window.SKILL_LABELS[s.setLevel])}</dd></div>
        </dl>
        <p class="setguide__label">① 必要な道具</p>
        <ul class="tools">${s.tools.map(t => `<li>${esc(t)}</li>`).join("")}</ul>
        <p class="setguide__label">② セットの手順</p>
        <ol class="steps">${s.setSteps.map((t, i) => `<li><span class="steps__num">STEP ${i + 1}</span><span>${esc(t)}</span></li>`).join("")}</ol>
        <p class="setguide__label">③ 初心者が失敗しやすいポイント</p>
        <ul class="mistakes">${s.mistakes.map(t => `<li>${esc(t)}</li>`).join("")}</ul>
        <p class="tiny">${esc(s.hairTypeNote)}</p>
      </div>`;
  }

  /* =========================================================
     STEP 6：美容室検索（結果画面と「美容室だけ探す」の両方で使う）
     ========================================================= */
  let salonData = [];
  S.loadSalons(CFG.salonsPath).then(list => { salonData = list; });

  function styleOptions(firstIds) {
    const ids = (firstIds || []).filter(Boolean);
    const ordered = ids.map(styleById).filter(Boolean).concat(STYLES.filter(s => !ids.includes(s.id)));
    return ordered.map((s, i) => `<option value="${esc(s.id)}">${i < ids.length ? MEDALS[i] + " " : ""}${esc(s.name)}</option>`).join("");
  }

  function renderSalonSearch(box) {
    const p = box.dataset.prefix;
    box.innerHTML = `
      <form class="salon-form" novalidate>
        <div class="field">
          <label for="${p}-pref">① 都道府県 <span class="req">必須</span></label>
          <select id="${p}-pref" required>
            <option value="">選んでください</option>
            ${S.PREFECTURES.map(x => `<option>${x}</option>`).join("")}
          </select>
        </div>
        <div class="field">
          <label for="${p}-city">② 市区町村 <span class="opt-label">任意</span></label>
          <input id="${p}-city" type="text" inputmode="text" autocomplete="off" maxlength="30" placeholder="例：神戸市、梅田、渋谷区">
          <p class="field__hint">住所ではなく、通える地域・駅名でOK</p>
        </div>
        <div class="field">
          <label for="${p}-style">③ 希望する髪型</label>
          <select id="${p}-style" class="js-salon-style">${styleOptions([])}</select>
        </div>
        <div class="field">
          <label for="${p}-budget">④ カット予算 <span class="opt-label">任意</span></label>
          <select id="${p}-budget">${S.BUDGETS.map(b => `<option value="${b.key}">${b.label}</option>`).join("")}</select>
        </div>
        <p class="salon-form__error" role="alert" hidden>都道府県を選んでください</p>
        <button type="submit" class="btn btn--primary btn--block btn--xl">📍 この地域の美容室を探す</button>
        <p class="tiny">🔒 位置情報は使いません。入力した地域だけを検索に使います。</p>
      </form>
      <div class="salon-results" aria-live="polite"></div>`;
    $("form", box).addEventListener("submit", (e) => { e.preventDefault(); runSalonSearch(box); });
  }
  $$(".js-salon-search").forEach(renderSalonSearch);

  function setSalonDefaultStyle(id) {
    const top = state.results ? state.results.slice(0, 3).map(r => r.id) : [];
    $$(".js-salon-style").forEach(sel => {
      const cur = sel.value;
      sel.innerHTML = styleOptions(top);
      sel.value = state.results ? (state.results[0].id) : cur;
    });
  }

  function runSalonSearch(box) {
    const p = box.dataset.prefix;
    const pref = $("#" + p + "-pref").value;
    const city = S.cleanCity($("#" + p + "-city").value);
    const styleId = $("#" + p + "-style").value;
    const budget = $("#" + p + "-budget").value;
    const err = $(".salon-form__error", box);
    if (!pref) { err.hidden = false; $("#" + p + "-pref").focus(); return; }
    err.hidden = true;
    const style = styleById(styleId);
    const query = S.buildMapsQuery(pref, city, style ? style.name : "");
    const url = S.buildMapsUrl(query);
    A.track("salon_search", { prefecture: pref, style_id: styleId, source: p === "s" ? "salon_only" : "result" });

    const ranked = S.rankSalons(salonData, { prefecture: pref, city, styleId, budget });
    const out = $(".salon-results", box);
    const listHtml = [];
    if (ranked.sponsored.length) {
      listHtml.push(`<div class="salon-group salon-group--pr"><p class="salon-group__title"><span class="pr-badge">PR</span>スポンサー掲載（広告）</p><p class="tiny">掲載料を受け取って表示している美容室です。下の「掲載美容室」や髪型診断の結果とは関係ありません。</p>${ranked.sponsored.map(row => salonCardHtml(row, style)).join("")}</div>`);
    }
    if (ranked.standard.length) {
      listHtml.push(`<div class="salon-group"><p class="salon-group__title">掲載美容室（${esc(pref)}）</p><p class="tiny">「得意な髪型」は店舗から提供された情報、または運営が確認した施術事例に基づいて表示しています。</p>${ranked.standard.map(row => salonCardHtml(row, style)).join("")}</div>`);
    }
    if (!ranked.total) {
      listHtml.push(`<div class="salon-empty"><p><b>${esc(city || pref)}</b>には、このサイトに登録されている美容室はまだありません。</p><p>下のGoogleマップ検索で探してみよう！</p></div>`);
    }
    out.innerHTML = listHtml.join("") + `
      <div class="maps-card">
        <p class="maps-card__label">Googleマップで探す</p>
        <p class="maps-card__query">「${esc(query)}」</p>
        <a class="btn btn--gold btn--block js-maps" href="${esc(url)}" target="_blank" rel="noopener noreferrer">🗺 Googleマップで検索する（外部サイト）</a>
        <div class="maps-card__warn">
          <p>⚠️ Googleマップの検索結果は、その髪型が得意な美容室とは限りません。このサイトがおすすめしている店舗でもありません。</p>
          <p>✅ 予約する前に、お店のInstagramや予約サイトで<strong>メンズカットの施術事例（写真）</strong>に「${esc(style ? style.name : "希望の髪型")}」に近いものがあるか確認しよう。</p>
          <p>✅ 口コミ・メンズカットの料金・学割の有無もチェック。</p>
        </div>
      </div>`;
    out.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function salonCardHtml(row, style) {
    const s = row.salon, l = s.listing || {};
    const sponsored = l.type === "sponsored";
    const specs = (s.specialties || []).map(sp => {
      const st = styleById(sp.styleId); if (!st) return "";
      return `<li class="${st.id === (style && style.id) ? "is-match" : ""}">${esc(st.name)}<small>${esc(S.EVIDENCE_LABELS[sp.evidence] || "店舗からの情報")}</small></li>`;
    }).join("");
    const price = Number(s.mensCutPrice);
    const cases = (s.caseImages || []).filter(c => c && typeof c.src === "string" && !/^(javascript|data):/i.test(c.src));
    const links = [];
    if (S.isHttps(s.reservationUrl)) links.push(`<a class="btn btn--primary btn--small js-salon-link" data-kind="reserve" data-salon="${esc(s.id)}" data-type="${sponsored ? "sponsored" : "standard"}" href="${esc(s.reservationUrl)}" target="_blank" rel="noopener noreferrer sponsored">予約ページへ（外部）</a>`);
    if (S.isHttps(s.websiteUrl)) links.push(`<a class="btn btn--outline btn--small js-salon-link" data-kind="site" data-salon="${esc(s.id)}" href="${esc(s.websiteUrl)}" target="_blank" rel="noopener noreferrer">公式サイト</a>`);
    if (S.isHttps(s.instagramUrl)) links.push(`<a class="btn btn--outline btn--small js-salon-link" data-kind="site" data-salon="${esc(s.id)}" href="${esc(s.instagramUrl)}" target="_blank" rel="noopener noreferrer">Instagram</a>`);
    return `
      <article class="salon${sponsored ? " salon--pr" : ""}">
        ${sponsored ? `<span class="pr-badge pr-badge--corner">${esc(l.sponsorLabel || "PR")}</span>` : ""}
        <h4 class="salon__name">${esc(s.name)}</h4>
        <p class="salon__area">📍 ${esc(s.prefecture)}${esc(s.city || "")}${s.station ? "／" + esc(s.station) : ""}</p>
        ${s.address ? `<p class="salon__addr">${esc(s.address)}</p>` : ""}
        ${specs ? `<p class="salon__label">得意な髪型</p><ul class="salon__specs">${specs}</ul>` : ""}
        <dl class="salon__info">
          ${Number.isFinite(price) && price > 0 ? `<div><dt>メンズカット</dt><dd>${price.toLocaleString("ja-JP")}円${Number(s.studentPrice) > 0 ? `（学生 ${Number(s.studentPrice).toLocaleString("ja-JP")}円）` : ""}</dd></div>` : ""}
          ${(s.stylists || []).length ? `<div><dt>担当スタイリスト</dt><dd>${s.stylists.map(x => esc(x.name)).join("・")}</dd></div>` : ""}
        </dl>
        ${row.styleMatch ? "" : `<p class="tiny">※「${esc(style ? style.name : "")}」の得意情報は登録されていません。</p>`}
        ${s.description ? `<p class="salon__desc">${esc(s.description)}</p>` : ""}
        ${cases.length ? `<details class="salon__cases js-salon-cases" data-salon="${esc(s.id)}" data-type="${sponsored ? "sponsored" : "standard"}"><summary>施術事例を見る（${cases.length}件）</summary><div class="salon__gallery">${cases.map(c => `<figure><img src="${esc(c.src)}" alt="${esc(c.caption || s.name + "の施術事例")}" loading="lazy"><figcaption>${esc(c.caption || "")}</figcaption></figure>`).join("")}</div></details>` : ""}
        ${links.length ? `<div class="salon__links">${links.join("")}</div>` : ""}
      </article>`;
  }

  document.addEventListener("click", (e) => {
    const l = e.target.closest(".js-salon-link");
    if (l) A.track(l.dataset.kind === "reserve" ? "salon_reserve_click" : "salon_site_click", { salon_id: l.dataset.salon, listing_type: l.dataset.type });
    const m = e.target.closest(".js-maps");
    if (m) A.track("salon_search", { source: "maps_open" });
  });
  document.addEventListener("toggle", (e) => {
    const d = e.target; if (!(d instanceof HTMLDetailsElement) || !d.classList.contains("js-salon-cases") || !d.open) return;
    A.track("salon_detail_view", { salon_id: d.dataset.salon, listing_type: d.dataset.type });
  }, true);

  /* =========================================================
     Instagram への誘導
     ========================================================= */
  function validInstagram(u) { return typeof u === "string" && /^https:\/\/(www\.)?instagram\.com\/[A-Za-z0-9._]+\/?(\?.*)?$/.test(u.trim()); }
  function renderInsta(root) {
    const ok = validInstagram(CFG.instagramUrl);
    $$(".js-insta", root).forEach(box => {
      box.innerHTML = `
        <div class="insta__inner">
          <img class="insta__char js-char" src="./images/char-face.webp" width="294" height="320" alt="">
          <p class="insta__title">🔥 髪型が決まったら、次は垢抜けるだけ！</p>
          <p class="insta__text">髪型・眉毛・スキンケア・清潔感まで、垢抜けに必要なことを全部発信中！</p>
          <p class="insta__text">${esc(CFG.instagramName)}のInstagramで、一緒にかっこよくなろう！</p>
          ${ok ? `<a class="btn btn--insta btn--block js-insta-link" href="${esc(CFG.instagramUrl.trim())}" target="_blank" rel="noopener noreferrer">🔥 ${esc(CFG.instagramName)}をフォローする</a><p class="tiny">※Instagram（外部サイト）が開きます</p>` : `<p class="insta__soon">Instagramは準備中です</p>`}
        </div>`;
      $$(".js-char", box).forEach(img => img.addEventListener("error", () => { img.hidden = true; }));
    });
  }
  renderInsta(document);
  document.addEventListener("click", (e) => { if (e.target.closest(".js-insta-link")) A.track("instagram_click"); });

  /* =========================================================
     その他
     ========================================================= */
  $("#btn-retry").addEventListener("click", () => { A.track("diagnosis_start", { source: "retry" }); resetDiagnosis(); show("photo"); });
  $$(".js-clear-history").forEach(b => b.addEventListener("click", () => {
    store.clear();
    try { sessionStorage.removeItem("akanuke-age"); } catch (e) {}
    state.age = null; state.consent = false;
    resetDiagnosis();
    A.track("history_clear");
    show("start");
    toast("診断履歴を削除しました");
  }));

  // ページを閉じるときに写真をメモリから破棄
  window.addEventListener("pagehide", () => { if (photo.url) URL.revokeObjectURL(photo.url); });

  /* ---------------- 起動 ---------------- */
  A.track("page_view");
  (function init() {
    const saved = store.read();
    if (saved && saved.draft && !saved.completed) {
      // 診断の途中で再読み込みした場合は続きから
      state.answers = saved.draft.answers || {};
      state.qIndex = Math.min(saved.draft.qIndex || 0, D.QUESTIONS.length - 1);
      state.face = saved.draft.face || state.face;
    }
    const h = location.hash;
    if (h === "#/result" && ensureResult()) { show("result", { noHash: true }); }
    else if (h === "#/quiz" && Object.keys(state.answers).length) { renderQuestion(); show("quiz", { noHash: true }); }
    else if (h === "#/salon") { show("salon", { noHash: true }); }
    else if (h === "#/photo") { show("photo", { noHash: true }); }
    else { show("start", { noHash: true }); if (h && h.startsWith("#/")) history.replaceState(null, "", location.pathname + location.search); }
    updateTopbar();
  })();
})();
