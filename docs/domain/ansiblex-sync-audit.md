# Ansiblex 同期: 検索結果が一部だけ返る場合

[Issue #48](https://github.com/4moda/yomawari/issues/48) の現行動作を、模擬 ESI、通常の認証済み HTTP ルート、インメモリ SQLite で確認した。実 EVE の検索・命名・権限は未確認。

1. `Jita — Niyabainen` と `Perimeter — Niyabainen` の両端に各1件、計4件の構造物を返す。同期は `200` で2組を保存する。
2. 次は `Niyabainen » Jita` の1件だけを検索・詳細とも `200` で返す。逆側の構造物ともう1組は検索結果に載せない。同期は `200` で `Jita — Niyabainen` の1組を返し、読み直した一覧と SQLite からも `Perimeter — Niyabainen` が消える。

検索で返った ID の詳細取得失敗や検証失敗では、保存済み一覧を残す。一方、全候補の詳細取得に成功しても、**検索に載らなかった構造物の消失は確認できない**。#48 で合意した同期仕様は、成否と件数を区別する。検証できた検索結果で一覧全体を置き換え、正常な 0 件なら空にする。HTTP エラー、不正な応答、検証不能な候補を 0 件扱いにはしない。

検索で認める 0 件の形は `{"structure":[]}` と、キーが一つもない `{}`。後者は [CCP の検索解説](https://developers.eveonline.com/blog/simplify-esi-queries-by-using-search) が一致しないカテゴリを応答から省略している例に基づく推定で、実アカウントの単一カテゴリ検索では未検証。他のカテゴリやエラー情報を含む応答は拒否する。候補がすべて正しく確認できる非 Ansiblex 構造物だった場合も、同期する橋は 0 件になる。

片側だけでも型・構造物名・設置星系が一致すると、描画用の接続として保存する。`from` と `to` は星系 ID 昇順で、方向は保存しない。設定一覧の `↔` や地図の線は、両端の実在や両方向の通行可否を検証した結果ではない。Feed・敵通知の距離は従来どおりスターゲートのみ。

**今回の対象外:** 接続表示を「検出した接続」として、双方向の通行可否と区別する画面の見直し。

再現: `mise exec -- yarn test packages/server/src/composition-root.spec.ts -t 'replaces on verified partial or empty search'`（Node 26.14.0、`YOMAWARI_NO_ENV_FILE=1`、実ネットワーク不要）。
