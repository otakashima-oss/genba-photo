// 公開用の設定。このパソコンのサーバーで開くときは、server.mjs が .env の値で置き換える
// GOOGLE_CLIENT_ID：Google Cloud の OAuth クライアント ID（秘密ではない。日報アプリと同じものを使う）

// GOOGLE_API_KEY：友だちの郵便受け（リンクを知っている人は読めるファイル）を読むための API キー（版33）。秘密ではない。
// Google Cloud で「ウェブサイトの制限：https://otakashima-oss.github.io/*」「API の制限：Google Drive API」を付ける
window.GOOGLE_API_KEY = window.GOOGLE_API_KEY || "AIzaSyCfZ9bae36DUggAGbRjLtAipPAzWsKhE80";

window.GOOGLE_CLIENT_ID = "363839598685-k1f388ic9e3m2e4u53vtr3edsdpmmrmt.apps.googleusercontent.com";

