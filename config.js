// 公開用の設定。このパソコンのサーバーで開くときは、server.mjs が .env の値で置き換える
// GOOGLE_CLIENT_ID：Google Cloud の OAuth クライアント ID（秘密ではない。現場クン専用のプロジェクト「現場フォト」、版36から）

// GOOGLE_API_KEY：友だちの郵便受け（リンクを知っている人は読めるファイル）を読むための API キー（版33）。秘密ではない。
// Google Cloud で「ウェブサイトの制限：https://otakashima-oss.github.io/*」「API の制限：Google Drive API」を付ける
window.GOOGLE_API_KEY = window.GOOGLE_API_KEY || "AIzaSyC5UHGgN6BhVaYuGzt-4GBwMarAYiEyklQ";

window.GOOGLE_CLIENT_ID = "306718508028-it0m2po4je9939v5r8cdh8n8evot6itl.apps.googleusercontent.com";

