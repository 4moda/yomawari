# 0021 dev・prod 共通の Canary デプロイとし、古い Lambda Version は自動削除する

- 状態: 案（2026-12-15、イシュー #172、#180）

## 背景

dev と prod でデプロイ手順が違うと、本番更新のタイミングでしか踏めない失敗が起きる。一方で、個人運用で常設の Green（staged）環境・専用 CloudFront・専用 EVE アプリを環境ごとに維持するのは保守コストが重い。

## 決定

- **Green 環境（`staged` 配信・専用 EVE アプリ）は作らない。** 配信と EVE アプリは `dev` と `prod` の 2 環境のみとする。
- 将来 Green テスト用の環境を追加したくなった時に備え、オリジンや EVE アプリ ID などの環境固有の設定はコードに焼き込まず、スタックのパラメーター／ステージ変数から渡す構成にしておく。
- **`dev` も `prod` も同じ Canary デプロイ手順**で更新する。Stateless スタック（`app-<env>-app`、`feed-<env>-app`）は環境ごとに 1 つをインプレース更新し、同一 Lambda 関数の新 `Version` を作成して `Alias` の重み付け（`RoutingConfig` または CodeDeploy）で段階的に移行する。`dev` は短い待ち時間で自動完走させ、`prod` は観察と GitHub 承認を経て 100% へ切り替える。
- **100% 切り替え完了後、ワークフローが直近数世代以外の古い Lambda Version を自動削除する**（Lambda コード容量上限の蓄積を防ぎ、手動掃除を不要にする）。
- 画面は `releases/<タグ>/` から配信先の S3 へ複製する（`assets/` を先、`index.html` を後）。古いアセットは開いたままのタブのために一定期間残す。
- DynamoDB は新旧の版で共有するため、保存形式は前の版でも読める互換性を保つ。API と通知の互換は [ADR 0025](0025-versioned-interfaces.md)。
- **タグは 2 種類**。Feed と Map/Intel は同じリポジトリで、タグ先頭のサービス名（`feed`、`app`）で分ける。
  - snapshot（開発用）: `<service>-v<X.Y.Z>-snapshot.<N>`。main へのマージで自動付与し、`dev` へ Canary デプロイする。
  - semver（本番用）: `<service>-v<X.Y.Z>`。利用者が `dev` で成功した snapshot のコミットに手動で付与する。同じ成果物を `prod` へ Canary デプロイし、承認後に 100% へ切り替え、GitHub Release を作成する。

## 理由と結果

- `dev` への毎回のマージで本番とまったく同じ Canary 手順が検証されるため、本番更新時の手順ミスを減らせる。
- Stateless スタックをインプレース更新にすることで、HTTP API のルート重複や Scheduler の二重実行を避けつつ、同一 Lambda 関数の Version 間で確実に Canary 切り替えができる。
- Green 環境を持たないことで CloudFront 配信・EVE アプリ・スタック数が半減し、1 人で保守しやすい規模に収まる。
- 切り戻す際は Canary の重みを 0% に戻し、画面を前のタグから再複製する。
