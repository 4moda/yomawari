# 0021 dev・prd 共通の Canary デプロイとし、古い Lambda Version を整理する

- 状態: 改訂（2026-12-17、イシュー #179。初版 2026-12-15 イシュー #172・#180 のスタック名・承認前提・旧版保持ルールを [infrastructure-design.md](../cloud/infrastructure-design.md) に合わせて更新）

## 背景

dev と prod でデプロイ手順が違うと、本番更新のタイミングでしか踏めない失敗が起きる。一方で、個人運用で常設の Green（staged）環境・専用 CloudFront・専用 EVE アプリを環境ごとに維持するのは保守コストが重い。

## 決定

- **Green 環境（`staged` 配信・専用 EVE アプリ）は作らない。** 配信と EVE アプリは `dev` と `prd` の 2 Phase のみとする（GitHub Environment も同名）。
- 将来 Green テスト用の環境を追加したくなった時に備え、オリジンや EVE アプリ ID などの非機密設定はコードに焼き込まず、Phase ごとに明示して渡す構成にしておく。
- **基盤更新とアプリリリースを分離する（2026-12-17 改訂、旧 `app-<env>-app` / `feed-<env>-app` 一体前提を置き換え）。** `infra` は必要時のみ更新し、アプリリリースは既存基盤の必須 Outputs を Phase 明示で読んで適用する（[infrastructure-design.md](../cloud/infrastructure-design.md)）。
- **`dev` も `prd` も同じ Canary デプロイ手順**で更新する。同一 Lambda 関数の新 `Version` を作成し、`Alias` の重み付けで段階的に移行する。
  - **`dev`**: カナリアを **1 分観測** して自動で 100% へ昇格する。
  - **`prd`**: **Taiga のみが 100% 昇格を承認** する。
  - 失敗時は旧版へ切り戻す。
- **旧版整理と保護（2026-12-17 改訂）:** 100% 切り替え完了後、**直近 3 版と現在参照中の Version を保護** した上で、それ以外の古い Lambda Version を整理する（Lambda コード容量上限の蓄積を防ぐ）。
- **未決事項（現時点で未構築）:** 自動ロールバックの発火条件（ヘルスチェック・エラー率等）および本番承認の実装方式（GitHub 非公開リポジトリのプラン制約時の代替を含む）は別途決定する。旧版の記述にあった「GitHub 承認で確定・実装済み」とする前提は採らない。
- 画面は `releases/<タグ>/` から配信先の S3 へ複製する（`assets/` を先、`index.html` を後）。古いアセットは開いたままのタブのために一定期間残す。
- DynamoDB は新旧の版で共有するため、保存形式は前の版でも読める互換性を保つ。API と通知の互換は [ADR 0025](0025-versioned-interfaces.md)。
- **タグは 2 種類**。Feed と Map/Intel は同じリポジトリで、タグ先頭のサービス名（`feed`、`app`）で分ける。
  - snapshot（開発用）: `<service>-v<X.Y.Z>-snapshot.<N>`。main へのマージで自動付与し、`dev` へ Canary デプロイする。
  - semver（本番用）: `<service>-v<X.Y.Z>`。利用者が `dev` で成功した snapshot のコミットに手動で付与する。同じ成果物を `prd` へ Canary デプロイし、Taiga 承認後に 100% へ切り替え、GitHub Release を作成する。

## 理由と結果

- `dev` への毎回のマージで本番とまったく同じ Canary 手順が検証されるため、本番更新時の手順ミスを減らせる。
- Stateless スタックをインプレース更新にすることで、HTTP API のルート重複や Scheduler の二重実行を避けつつ、同一 Lambda 関数の Version 間で確実に Canary 切り替えができる。
- Green 環境を持たないことで CloudFront 配信・EVE アプリ・スタック数が半減し、1 人で保守しやすい規模に収まる。
- 切り戻す際は Canary の重みを 0% に戻し、画面を前のタグから再複製する。

## CloudFormation release ownership (2026-12-18)

Version and Alias resources are managed through release CloudFormation stacks,
not direct Lambda mutation APIs. See [release ownership](../cloud/infrastructure-design.md#cloudformation-release-ownership-2026-12-18)
for the stack boundaries and protected-version cleanup policy. No AWS apply has occurred.
