/* =========================================================
   config.js ― 管理者が変更する設定はすべてこのファイルにまとめています。
   ここ以外のファイルを触らなくても、URLやパスを変更できます。
   ========================================================= */
window.APP_CONFIG = {
  /* サービス名（画面とプロンプトに表示） */
  serviceName: "垢抜け関西人のAI髪型診断",

  /* ---------- Instagram ----------
     運営アカウント「垢抜け関西人」のURL。
     空文字 "" にすると、フォローボタンは表示されず「準備中」になります。
     https://www.instagram.com/ で始まるURLだけが有効になります。 */
  instagramUrl: "https://www.instagram.com/koninao_52chan/",
  instagramName: "垢抜け関西人",

  /* ---------- ChatGPT ----------
     「ChatGPTで髪型を試す」ボタンで開く公式サイト */
  chatgptUrl: "https://chatgpt.com/",

  /* ---------- 顔分析（MediaPipe Face Landmarker） ----------
     ローカル配置したライブラリとモデルを使います（相対パス）。
     useCdnFallback を true にすると、ローカルファイルが見つからない場合だけ
     公式配布元（jsDelivr / Google）からライブラリとモデルを読み込みます。
     ※どちらの場合も「写真」は外部に送信されません。送信されるのはファイルの取得リクエストだけです。 */
  mediapipe: {
    version: "1.5.0",
    bundlePath: "./lib/mediapipe/vision_bundle.mjs",
    wasmPath: "./lib/mediapipe/wasm",
    modelPath: "./models/face_landmarker.task",
    useCdnFallback: true,
    cdnBundle: "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/vision_bundle.mjs",
    cdnWasm: "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm",
    cdnModel: "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
    timeoutMs: 30000
  },

  /* ---------- 美容室データ ---------- */
  salonsPath: "./salons.json",

  /* ---------- アクセス解析 ----------
     初期状態では何も計測しません（false）。
     将来、解析サービスを入れるときは analytics.js の「送信先」を追加してから true にしてください。
     debug を true にすると、ブラウザの開発者ツールのコンソールにイベント名だけ表示されます。 */
  analytics: {
    enabled: false,
    debug: false
  },

  /* ---------- 保存データ ----------
     診断結果（回答・おすすめ髪型）だけを端末の localStorage に保存します。
     顔写真・顔の特徴点データは保存しません。 */
  storageKey: "akanuke-hair-shindan-v1"
};
