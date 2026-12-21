/* =========================================================
   face-analyzer.js ― 顔写真の分析（MediaPipe Face Landmarker）
   ---------------------------------------------------------
   ・写真はブラウザの中だけで処理します。サーバーには一切送信しません。
   ・MediaPipe は「顔の特徴点（478点）」を返すだけで、顔型は判定しません。
     このファイルの classify() が、特徴点の距離の比率から独自ルールで「顔型の傾向」を推定します。
   ・写真の角度・顔の隠れ・顔が小さいなどで信頼できない場合は「判定が難しい」を返します。
   ・特徴点データはメモリ上でのみ扱い、保存しません。
   ========================================================= */
(function (global) {
  "use strict";
  const CFG = (global.APP_CONFIG && global.APP_CONFIG.mediapipe) || {};

  /* ---- 使う特徴点の番号（MediaPipe Face Mesh の公式インデックス） ---- */
  const LM = {
    top: 10,          // おでこ上部（生え際ではなく、メッシュの最上部）
    chin: 152,        // あご先
    cheekL: 234, cheekR: 454,   // 頬骨あたりの左右端（顔の最大幅）
    foreL: 54, foreR: 284,      // おでこの左右
    jawL: 172, jawR: 397,       // エラ（あごの角）付近
    lowL: 150, lowR: 379,       // あごの下側
    eyeL: 33, eyeR: 263,        // 目尻
    nose: 1                     // 鼻先
  };
  /* 顔の輪郭（フェイスライン）の点。描画用 */
  const FACE_OVAL = [10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109];

  /* ---- 判定のしきい値（独自ルール） ----
     数値はメッシュ上の比率で、写真によって誤差があります。あくまで「傾向」の推定です。 */
  const TH = {
    longRatio: 1.27,     // 縦/横 がこれ以上 → 面長寄り
    roundRatio: 1.08,    // 縦/横 がこれ以下 → 丸顔寄り
    baseJaw: 0.88,       // エラ幅/顔幅 がこれ以上 → ベース型寄り
    invForehead: 0.89,   // おでこ幅/顔幅 がこれ以上 かつ
    invJaw: 0.80,        // エラ幅/顔幅 がこれ以下 → 逆三角形寄り
    softness: 0.035,     // 境界をなめらかにする幅
    // 写真の品質チェック
    maxYaw: 0.13,        // 左右の向き（鼻のズレ / 顔幅）
    minPitch: 0.55, maxPitch: 1.45, // 上下の向き（鼻〜あご / おでこ〜鼻）
    maxRollDeg: 25,      // 顔の傾き
    minFaceWidth: 0.14,  // 顔幅 / 画像幅
    minMargin: 0.08      // 1位と2位の差がこれ未満なら「〇〇寄り」の自信を下げる
  };

  let landmarker = null;
  let loadingPromise = null;

  function withTimeout(promise, ms, msg) {
    return Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);
  }

  async function tryCreate(bundleUrl, wasmUrl, modelUrl) {
    const mod = await import(bundleUrl);
    const { FaceLandmarker, FilesetResolver } = mod;
    const fileset = await FilesetResolver.forVisionTasks(wasmUrl);
    const opts = (delegate) => ({
      baseOptions: { modelAssetPath: modelUrl, delegate },
      runningMode: "IMAGE",
      numFaces: 2,
      outputFaceBlendshapes: false,
      outputFacialTransformationMatrixes: false
    });
    try { return await FaceLandmarker.createFromOptions(fileset, opts("GPU")); }
    catch (e) { return await FaceLandmarker.createFromOptions(fileset, opts("CPU")); }
  }

  /* MediaPipe を読み込む（初回だけ）。ローカル → 失敗したら CDN（設定で有効な場合） */
  function load() {
    if (landmarker) return Promise.resolve(landmarker);
    if (loadingPromise) return loadingPromise;
    const abs = (p) => new URL(p, document.baseURI).href;
    loadingPromise = (async () => {
      if (typeof WebAssembly !== "object") throw new Error("この端末のブラウザは顔分析（WebAssembly）に対応していません");
      const ms = CFG.timeoutMs || 30000;
      try {
        landmarker = await withTimeout(tryCreate(abs(CFG.bundlePath), abs(CFG.wasmPath), abs(CFG.modelPath)), ms, "顔分析モデルの読み込みがタイムアウトしました");
      } catch (localErr) {
        if (!CFG.useCdnFallback) throw localErr;
        console.warn("[face] local load failed, trying CDN:", localErr && localErr.message);
        landmarker = await withTimeout(tryCreate(CFG.cdnBundle, CFG.cdnWasm, CFG.cdnModel), ms, "顔分析モデルの読み込みがタイムアウトしました");
      }
      return landmarker;
    })();
    loadingPromise.catch(() => { loadingPromise = null; landmarker = null; });
    return loadingPromise;
  }

  const P = (lm, i, w, h) => ({ x: lm[i].x * w, y: lm[i].y * h });
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const sig = (x) => 1 / (1 + Math.exp(-x));

  /* 特徴点 → 幾何学的な特徴量 */
  function measure(lm, w, h) {
    const g = (i) => P(lm, i, w, h);
    const top = g(LM.top), chin = g(LM.chin), cL = g(LM.cheekL), cR = g(LM.cheekR);
    const fL = g(LM.foreL), fR = g(LM.foreR), jL = g(LM.jawL), jR = g(LM.jawR);
    const lL = g(LM.lowL), lR = g(LM.lowR), eL = g(LM.eyeL), eR = g(LM.eyeR), nose = g(LM.nose);
    const faceH = dist(top, chin), cheekW = dist(cL, cR);
    const mid = { x: (cL.x + cR.x) / 2, y: (cL.y + cR.y) / 2 };
    // 顔の傾きを補正した座標系で鼻の左右ズレを測る
    const ang = Math.atan2(eR.y - eL.y, eR.x - eL.x);
    const ux = { x: Math.cos(ang), y: Math.sin(ang) };
    const yaw = ((nose.x - mid.x) * ux.x + (nose.y - mid.y) * ux.y) / cheekW;
    const dL = dist(nose, cL), dR = dist(nose, cR);
    const jawSideL = dist(jL, chin), jawSideR = dist(jR, chin);
    let minX = 1, maxX = 0, minY = 1, maxY = 0;
    for (const p of lm) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); }
    return {
      ratio: faceH / cheekW,                 // 顔の縦横比
      foreheadRatio: dist(fL, fR) / cheekW,  // おでこ幅 / 頬の幅
      jawRatio: dist(jL, jR) / cheekW,       // エラ幅 / 頬の幅
      chinTaper: dist(lL, lR) / dist(jL, jR),// あご下の幅 / エラ幅（小さいほどシャープ）
      yaw,                                   // 左右の向き
      pitch: dist(nose, chin) / dist(top, nose), // 上下の向き
      rollDeg: ang * 180 / Math.PI,          // 傾き
      balance: Math.abs(dL - dR) / (dL + dR),// 左右の幅のバランス（0 = 均等）
      jawBalance: Math.abs(jawSideL - jawSideR) / (jawSideL + jawSideR),
      faceWidthRatio: (maxX - minX),         // 顔幅 / 画像幅
      outOfFrame: minX < -0.01 || maxX > 1.01 || minY < -0.01 || maxY > 1.01
    };
  }

  /* 特徴量 → 顔型の傾向（独自ルール） */
  function classify(m) {
    const s = TH.softness;
    const longS = sig((m.ratio - TH.longRatio) / s);
    const roundS = sig((TH.roundRatio - m.ratio) / s) * (0.6 + 0.4 * sig((m.chinTaper - 0.62) / 0.05));
    const baseS = sig((m.jawRatio - TH.baseJaw) / (s * 0.8)) * (1 - 0.5 * longS);
    const invS = sig((m.foreheadRatio - TH.invForehead) / (s * 0.8)) * sig((TH.invJaw - m.jawRatio) / (s * 0.8));
    const extreme = Math.max(longS, roundS, baseS, invS);
    const scores = { long: longS, round: roundS, base: baseS, invtri: invS, oval: Math.max(0.35, 1 - extreme) * 0.85 };
    const sorted = Object.entries(scores).sort((a, b) => b[1] - a[1]);
    const margin = sorted[0][1] - sorted[1][1];
    return { shape: sorted[0][0], second: sorted[1][0], scores, margin };
  }

  /* 写真の品質チェック。問題があれば理由のリストを返す */
  function quality(m, faceCount) {
    const issues = [];
    if (m.outOfFrame) issues.push("顔の一部が写真からはみ出しています");
    if (m.faceWidthRatio < TH.minFaceWidth) issues.push("顔が小さく写っています（もう少し近づいて撮影してください）");
    if (Math.abs(m.yaw) > TH.maxYaw) issues.push("顔が左右どちらかを向いています");
    if (m.pitch < TH.minPitch || m.pitch > TH.maxPitch) issues.push("顔が上または下を向いています");
    if (Math.abs(m.rollDeg) > TH.maxRollDeg) issues.push("顔が大きく傾いています");
    if (faceCount > 1) issues.push("複数の顔が写っています（一番大きい顔を分析しました）");
    return issues;
  }

  /* 画像を分析用の大きさに縮小した canvas にする（端末内のみ） */
  function toCanvas(img, maxSide) {
    const w0 = img.naturalWidth || img.width, h0 = img.naturalHeight || img.height;
    const k = Math.min(1, maxSide / Math.max(w0, h0));
    const c = document.createElement("canvas");
    c.width = Math.round(w0 * k); c.height = Math.round(h0 * k);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return c;
  }

  /* メイン：画像要素を受け取って分析結果を返す */
  async function analyze(img) {
    const lmk = await load();
    const canvas = toCanvas(img, 1280);
    const res = lmk.detect(canvas);
    const faces = (res && res.faceLandmarks) || [];
    if (!faces.length) {
      return { ok: false, reason: "no-face", message: "顔を見つけられませんでした。正面から撮影した、顔全体が見える写真で試してください。", canvas };
    }
    // 一番大きい顔を使う
    let lm = faces[0], best = 0;
    for (const f of faces) {
      let a = 1, b = 0; for (const p of f) { a = Math.min(a, p.x); b = Math.max(b, p.x); }
      if (b - a > best) { best = b - a; lm = f; }
    }
    const m = measure(lm, canvas.width, canvas.height);
    const issues = quality(m, faces.length);
    const c = classify(m);
    const hardIssues = issues.filter(t => !t.startsWith("複数の顔"));
    let shape = c.shape, confidence;
    if (hardIssues.length) { shape = "difficult"; confidence = 0; }
    else {
      confidence = Math.max(0.3, Math.min(1, 0.45 + c.margin * 1.6));
      if (c.margin < TH.minMargin) confidence = Math.min(confidence, 0.5);
    }
    return {
      ok: true,
      shape,                       // round / long / oval / base / invtri / difficult
      second: c.second,
      confidence,                  // 0〜1（高いほど傾向がはっきり）
      issues,
      metrics: m,
      scores: c.scores,
      faceCount: faces.length,
      landmarks: lm,               // 描画用（保存しない）
      canvas
    };
  }

  /* プレビューに特徴点と輪郭を描く（実際に分析した証拠を見せる） */
  function drawOverlay(canvas, result) {
    const ctx = canvas.getContext("2d");
    const lm = result.landmarks; if (!lm) return;
    const w = canvas.width, h = canvas.height;
    const r = Math.max(1, Math.round(w / 420));
    ctx.save();
    ctx.fillStyle = "rgba(255,255,255,0.55)";
    for (let i = 0; i < lm.length; i += 2) { ctx.beginPath(); ctx.arc(lm[i].x * w, lm[i].y * h, r, 0, Math.PI * 2); ctx.fill(); }
    ctx.strokeStyle = "rgba(255,255,255,0.95)"; ctx.lineWidth = r * 1.6;
    ctx.beginPath();
    FACE_OVAL.forEach((idx, k) => { const x = lm[idx].x * w, y = lm[idx].y * h; k ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.closePath(); ctx.stroke();
    const line = (a, b, color) => { ctx.strokeStyle = color; ctx.setLineDash([r * 4, r * 3]); ctx.beginPath(); ctx.moveTo(lm[a].x * w, lm[a].y * h); ctx.lineTo(lm[b].x * w, lm[b].y * h); ctx.stroke(); };
    line(LM.top, LM.chin, "rgba(214,196,160,0.95)");
    line(LM.cheekL, LM.cheekR, "rgba(214,196,160,0.95)");
    line(LM.jawL, LM.jawR, "rgba(160,190,214,0.95)");
    line(LM.foreL, LM.foreR, "rgba(160,190,214,0.95)");
    ctx.restore();
  }

  function dispose() { /* モデルはメモリに残すが、画像・特徴点は呼び出し側で破棄する */ }

  global.FaceAnalyzer = { load, analyze, drawOverlay, measure, classify, quality, TH, LM, dispose,
    isLoaded: () => !!landmarker };
})(window);
