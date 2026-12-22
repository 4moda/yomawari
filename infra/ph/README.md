# Phase CloudFormation 構成と WebSocket 参照手順

`infra/ph/` のスタックは Phase（`dev` / `prd`）単位で分離し、スタック間参照は `Fn::ImportValue` ではなく `deploy.yml` が照合済みの Outputs をパラメーターとして渡します。

## WebSocket 関連の提供元・管理者・利用先

| 役割 | スタック / 設定 | 提供・管理 | 参照される値 / 条件 |
|---|---|---|---|
| API ID 提供元 | `eve-yomawari-${Phase}-apigateway-websocket`（[apigateway-websocket.template.yaml](apigateway-websocket.template.yaml)） | `deploy.yml`（`websocket_identity` が作成/確認、`cloudfront` の `ws_origin` が有効化） | `WebSocketApiId`、`WebSocketOriginDomainName`（移行期間中は旧 `Export` を保持） |
| 事前作成ポリシー | `eve-yomawari-${Phase}-cloudfront-websocket-origin-request-policy`（[cloudfront-websocket-origin-request-policy.template.yaml](cloudfront-websocket-origin-request-policy.template.yaml)） | 環境の基盤所有者が `EnableWebSocket=true` の前に手動適用（`deploy.yml` は読み取りのみ） | `WebSocketOriginRequestPolicyId`（移行期間中は旧 `Export` を保持） |
| 承認ピン（所有者管理） | `iam-policy-websocket-infrastructure` / `iam-role-websocket` / GitHub Environment `vars.WEBSOCKET_API_ID` | 環境所有者が初回承認・交換時に設定 | `ManagedWebSocketApiId`、`WebSocketIdentityBootstrapExpiresAt`、`WebSocketApiId` |
| 利用先（ルート） | `eve-yomawari-${Phase}-apigateway-websocket-routes`（[apigateway-websocket-routes.template.yaml](apigateway-websocket-routes.template.yaml)） | `deploy.yml`（`websocket` job、`approved == 'true'` 時のみ） | 明示パラメーター `WebSocketApiId` |
| 利用先（Fanout） | `eve-yomawari-${Phase}-lambda-function-fanout`（[lambda-function-fanout.template.yaml](lambda-function-fanout.template.yaml)） | `deploy.yml`（`websocket` job、`approved == 'true'` 時のみ） | 明示パラメーター `WebSocketApiId` |
| 利用先（配信・条件付き） | `eve-yomawari-${Phase}-cloudfront-distribution`（[cloudfront-distribution.template.yaml](cloudfront-distribution.template.yaml)） | `deploy.yml`（`cloudfront` job） | `EnableWebSocket=true`（かつ `EnableDistribution=true`・`HttpApiOriginDomainName` 非空）時のみ `WebSocketOriginDomainName` と `WebSocketOriginRequestPolicyId` を設定。未承認・解除時は両方空で `EnableWebSocket=false` |
| 利用先（接続案内） | `eve-yomawari-${Phase}-lambda-function-api`（[lambda-function-api.template.yaml](lambda-function-api.template.yaml)） | `deploy.yml`（`function` job） | `cloudfront.outputs.active-websocket-api-id` を `WebSocketApiId`（`YOMAWARI_WEBSOCKET_API_ID`）に渡す。空で接続案内停止 |

## CloudFormation 参照方向と更新順

- **CloudFormation の参照方向:** 提供元（`apigateway-websocket`、`cloudfront-websocket-origin-request-policy`）→ 利用先（`apigateway-websocket-routes`、`lambda-function-fanout`、`cloudfront-distribution`、`lambda-function-api`）。
- **有効化・再開の更新順:** `websocket_identity`（未作成作成・ピン一致確認）→ `websocket`（admission・routes・fanout）→ `cloudfront`（`ws` ステージとポリシー検証 → `/ws` アタッチ → `DisableNativeEndpoint=false` → 実デプロイ確認）→ `function` / `version` / `http`（`YOMAWARI_WEBSOCKET_API_ID` 設定）。
- **停止・参照解除の更新順:** 承認ピン（`vars.WEBSOCKET_API_ID` と `ManagedWebSocketApiId`）を外して `deploy.yml` を実行 → `websocket_identity` が `approved=false` を返し `websocket` をスキップ → `cloudfront` が `EnableWebSocket=false`（`/ws` とオリジン参照を解除）を適用 → `function` / `version` / `http` が `YOMAWARI_WEBSOCKET_API_ID=""` で接続案内を停止。

## 既存 `dev` からの段階的移行（`ImportValue` 解消）

1. **受け取り側を先に更新する:** 既存の `apigateway-websocket` と `cloudfront-websocket-origin-request-policy` に旧 `Export` を残したまま、`deploy.yml` を実行して `apigateway-websocket-routes` と `cloudfront-distribution` を明示パラメーター版へ更新する。
2. **旧参照の解消を確認する:** `aws cloudformation list-imports --export-name eve-yomawari-<phase>-websocket-api-id` と `eve-yomawari-<phase>-websocket-origin-request-policy-id` がいずれも空であることを確認する。**`list-imports` が空になる前に提供元スタックの交換・削除や `Export` 削除を行わない。**

## WebSocket API の交換と復旧手順

1. **接続案内停止・参照解除:** `vars.WEBSOCKET_API_ID` と `iam-policy-websocket-infrastructure` の `WebSocketApiId` を空にして `deploy.yml` を実行し、CloudFront の `/ws` 参照と `YOMAWARI_WEBSOCKET_API_ID` を外す。
2. **旧スタック整理と新 API 作成:** 上記 `list-imports` が空であることを確認し、旧ルート（`apigateway-websocket-routes`）および旧 `apigateway-websocket` を削除したうえで、所有者側の一時作成リース（有効な UTC 期限）を開いて `deploy.yml` を実行する。`websocket_identity` が `DisableNativeEndpoint=true` の新 API を 1 回だけ作成し、承認待ち（`pending_approval`）で停止する。
3. **再承認・再開:** 一時リースを `disabled` に戻し、新 API ID を `iam-policy-websocket-infrastructure`（`ManagedWebSocketApiId`）・`iam-role-websocket`（`WebSocketApiId`）・配備ポリシー・`vars.WEBSOCKET_API_ID` に揃えてピン留めし、同じリリースで `deploy.yml` を再実行する。ID が 1 つでも不一致ならルート・CloudFront・Lambda は更新せず停止する。
4. **旧構成への復旧:** 開通前の不一致で停止した場合は生環境は無変更のまま。切替後に旧構成へ戻す場合は、旧 API ID を各承認ピンに再設定し（アプリ設定/コードも戻す場合は該当リリースタグを指定して）`deploy.yml` を再実行する。
