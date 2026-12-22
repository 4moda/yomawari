# Phase CloudFormation 構成と WebSocket 参照手順

`infra/ph/` のスタックは Phase（`dev` / `prd`）単位で分離し、スタック間参照は `Fn::ImportValue` ではなく `deploy.yml` が照合済みの Outputs をパラメーターとして渡します。

## WebSocket 関連の提供元・管理者・利用先

| 役割 | スタック / 設定 | 提供・管理 | 参照される値 / 条件 |
|---|---|---|---|
| API ID 提供元 | `eve-yomawari-${Phase}-apigateway-websocket`（[apigateway-websocket.template.yaml](apigateway-websocket.template.yaml)） | `deploy.yml`（`websocket_identity` が作成/確認、`cloudfront` の `ws_origin` が有効化） | `WebSocketApiId`、`WebSocketOriginDomainName`（移行期間中は旧 `Export` を保持） |
| 事前作成ポリシー | `eve-yomawari-${Phase}-cloudfront-websocket-origin-request-policy`（[cloudfront-websocket-origin-request-policy.template.yaml](cloudfront-websocket-origin-request-policy.template.yaml)） | 環境の基盤所有者が `EnableWebSocket=true` の前に手動適用（`deploy.yml` は読み取りのみ） | `WebSocketOriginRequestPolicyId`（移行期間中は旧 `Export` を保持） |
| 承認ピン（所有者管理） | `iam-policy-websocket-infrastructure` / `iam-role-websocket` / GitHub Environment `vars.WEBSOCKET_API_ID` | 環境所有者が初回承認・交換時に設定 | `iam-policy-websocket-infrastructure` はパラメーター `WebSocketApiId` を設定して出力 `ManagedWebSocketApiId` / `WebSocketIdentityBootstrapExpiresAt` を提供、`iam-role-websocket` はパラメーター・出力 `WebSocketApiId` を提供 |
| 利用先（ルート） | `eve-yomawari-${Phase}-apigateway-websocket-routes`（[apigateway-websocket-routes.template.yaml](apigateway-websocket-routes.template.yaml)） | `deploy.yml`（`websocket` job、`approved == 'true'` 時のみ） | 明示パラメーター `WebSocketApiId` |
| 利用先（Fanout） | `eve-yomawari-${Phase}-lambda-function-fanout`（[lambda-function-fanout.template.yaml](lambda-function-fanout.template.yaml)） | `deploy.yml`（`websocket` job、`approved == 'true'` 時のみ） | 明示パラメーター `WebSocketApiId` |
| 利用先（配信・条件付き） | `eve-yomawari-${Phase}-cloudfront-distribution`（[cloudfront-distribution.template.yaml](cloudfront-distribution.template.yaml)） | `deploy.yml`（`cloudfront` job） | `EnableWebSocket=true`（かつ `EnableDistribution=true`・`HttpApiOriginDomainName` 非空）時のみ `WebSocketOriginDomainName` と `WebSocketOriginRequestPolicyId` を設定。未承認・解除時は両方空で `EnableWebSocket=false` |
| 利用先（接続案内） | `eve-yomawari-${Phase}-lambda-function-api`（[lambda-function-api.template.yaml](lambda-function-api.template.yaml)） | `deploy.yml`（`function` job） | `cloudfront.outputs.active-websocket-api-id` を `WebSocketApiId`（`YOMAWARI_WEBSOCKET_API_ID`）に渡す。空で接続案内停止 |

## CloudFormation 参照方向と更新順

- **CloudFormation の参照方向:** 提供元（`apigateway-websocket`、`cloudfront-websocket-origin-request-policy`）→ 利用先（`apigateway-websocket-routes`、`lambda-function-fanout`、`cloudfront-distribution`、`lambda-function-api`）。
- **有効化・再開の更新順:** `websocket_identity`（未作成作成・ピン一致確認）→ `websocket`（admission・routes・fanout）→ `cloudfront`（`ws` ステージとポリシー検証 → `/ws` アタッチ → `DisableNativeEndpoint=false` → 実デプロイ確認）→ `function` / `version` / `http`（`YOMAWARI_WEBSOCKET_API_ID` 設定）。
- **停止・参照解除の更新順:** `vars.WEBSOCKET_API_ID` と `iam-policy-websocket-infrastructure` のパラメーター `WebSocketApiId` を空にし、**新しいリリースタグ**で `deploy.yml` を実行 → `websocket_identity` が `approved=false`（`pending_approval`）を返し `websocket` をスキップ → `cloudfront` が既存不変 Lambda Version との整合性を事前確認したうえで `EnableWebSocket=false`（`/ws` とオリジン参照を解除）を適用 → `function` / `version` / `http` が `YOMAWARI_WEBSOCKET_API_ID=""` で接続案内を停止。
  - リリースタグごとの Lambda Version は不変のため、`YOMAWARI_WEBSOCKET_API_ID` の変更（解除・交換・再アタッチ）には**新しいリリースタグ**が必要です。同じタグで再実行した場合は、`cloudfront` が `/ws` を更新する前の事前確認で停止します。
  - 停止時は `websocket` job と `ws_origin` がスキップされるため、`apigateway-websocket` の `DisableNativeEndpoint="false"` と `lambda-function-fanout` の `EnableFanout` は変更されません。
  - `cloudfront` が `/ws` を外してから `function` / `http` が `live` エイリアスを切り替えるまでの間、短い切替窓が生じます。

## 既存 `dev` からの段階的移行（`ImportValue` 解消）

1. **受け取り側を先に更新する:** 既存の `apigateway-websocket` と `cloudfront-websocket-origin-request-policy` に旧 `Export` を残したまま、`deploy.yml` を実行して `apigateway-websocket-routes` と `cloudfront-distribution` を明示パラメーター版へ更新する。
2. **旧参照の解消を確認する:** `aws cloudformation list-imports --export-name eve-yomawari-<phase>-websocket-api-id` と `eve-yomawari-<phase>-websocket-origin-request-policy-id` がいずれも `ValidationError`（`Export '...' is not imported by any stack.`）を返す（＝参照元が 0 件である）ことを確認する。**参照元が 0 件になる前に提供元スタックの交換・削除や `Export` 削除を行わない。**

## 初回構築・更新・再実行の統一手順と再利用

`dev` / `prd` ともに、初回構築・更新・再実行はすべて `deploy.yml` に `phase` と `release_tag` を渡す同じ入口を使います（初回専用ワークフローや作成・更新モードの選択はありません）。

- **初回配備時の前提確認:** 配信先（`cloudfront-distribution`）の未作成時は、外部の前提検査が配信前提の検証を省略する場合があります。初回配備前に、所有者管理の基盤スタック（`kms-key`、`iam-role-api`、`iam-role-infrastructure`、`iam-policy-websocket-infrastructure` 等）、`SHARED_S3_STACK_NAME` の出力、および `WEB_DISTRIBUTION_ENABLED` を有効にする場合のビューワーゲート・`cloudfront-websocket-origin-request-policy` が揃っていることを確認してください。
- **変更のない基盤の再利用:** `dynamodb`（`dynamodb-table`・`sqs-queue-fanout`・`dynamodb-feed-state`）、`feed`（`sns-topic-feed`・`scheduler-feed`）、`cloudfront`（`cloudfront-distribution`）は `apply-cloudformation-stack` を `operation` 省略で呼び出し、差分がなければ変更せず完了します。アプリだけの更新ではテーブル・キュー・停止中の Feed スケジュール（`State: DISABLED`）は変更されず、`lambda-function-fanout` の `EnableFanout` と未承認の HTTP/WebSocket 経路も有効化されません。
- **公開順:** `cloudfront`（既存同一タグの Lambda Version 事前確認 → CloudFront 配信・`/ws`）→ `function`（API Lambda）→ `version`（不変 Version、一致時再利用・不一致時停止）→ `http`（`live` エイリアス・HTTP ルート）→ `web`（`cloudfront` と `http` の両方が成功した後に Web UI を S3 へ反映）の順に昇格します。

## Lambda 関数の構成・版管理・切り戻し単位

4 関数はいずれも同じ `yomawari/releases/<tag>/api.zip`（`nodejs26.x`）と 14 日保持・`Retain` の事前作成ロググループを使います。用途固有のメモリ・タイムアウト・同時実行数・起動条件は統一せず、各テンプレートに明示します。

| 関数（テンプレート） | ハンドラー | アーキ / メモリ / タイムアウト / 同時実行 | 版管理・`live` 参照先 | 起動元 / 停止状態 | 切り戻し単位 |
|---|---|---|---|---|---|
| `api`（[lambda-function-api](lambda-function-api.template.yaml) + [version](lambda-version-api.template.yaml) + [alias](lambda-alias-api.template.yaml)） | `index.handler` | `arm64` / `dev` 256 MB・`prd` 512 MB / 25s / 予約 `dev` 5・`prd` 10 | 別スタック: 不変 `Version`（タグ単位）+ 固定 `live` Alias（Canary 重み対応） | HTTP API `ANY /api/{proxy+}` → `:live`（`WebSocketApiId=""` で接続案内停止） | `lambda-alias-api` の `PrimaryVersion` を旧不変 Version 番号へ戻す（`YOMAWARI_WEBSOCKET_API_ID` 変更時は新タグが必要） |
| `websocket`（[lambda-function-websocket](lambda-function-websocket.template.yaml)） | `index.websocketHandler` | `arm64` / 256 MB / 15s / 予約 `dev` 5・`prd` 10 | 同一スタック内に `Version`（`CodeSha256` 検証）+ `live` Alias | WebSocket API `$connect` / `$disconnect` → `:live`（`websocket_identity` 未承認時は更新スキップ） | 関数スタックを旧リリースタグ（`ApiPackageS3Key`・`CodeSha256`）で再適用 |
| `fanout`（[lambda-function-fanout](lambda-function-fanout.template.yaml)） | `index.fanout` | 未指定（既定 `x86_64`）/ 256 MB / 10s / 予約なし（ESM 上限 2） | 版・Alias なし（`$LATEST`） | SQS `EventSourceMapping` → 関数本体（`EnableFanout` 既定 `"false"`、`keep-parameters` で現在値を保持） | 関数スタックを旧リリースタグの `ApiPackageS3Key` で再適用（`EnableFanout` は維持） |
| `feed`（[lambda-function-feed](lambda-function-feed.template.yaml)） | `feed.feed` | `arm64` / 512 MB / 55s / 予約 1（単一ライター） | 同一スタック内に `Version`（`CodeSha256` 検証）+ `live` Alias（非同期 retry 0・age 60s） | Scheduler `read-feed` → `:live`（[scheduler-feed](scheduler-feed.template.yaml) は `State: DISABLED` 固定） | 関数スタックを旧リリースタグ（`ApiPackageS3Key`・`CodeSha256`）で再適用 |

- **API だけ Version / Alias スタックを分ける理由:** `#179`・`#180` の方針により、番号付き不変 Version と Canary 配分を持つ `live` Alias を関数本体スタックから分離し、本体更新時のドリフトを防ぎつつ切り戻しを `lambda-alias-api` の変更セットに限定します。WebSocket と Feed は単一版の `live` Alias を関数スタックに同居させ、Fanout は SQS からのみ呼ぶため版分離を持ちません。
- **固定名の再入力を省略:** `lambda-function-api` の `YOMAWARI_DYNAMODB_TABLE_NAME`（`eve-yomawari-${Phase}-table`）と `scheduler-feed` の `Target.Arn`（`eve-yomawari-${Phase}-feed:live`）は `Phase` から直接組み立てます。上流スタック出力の一致検査は `deploy.yml` 側で維持します。
- **既知の差（`fanout` のアーキテクチャ）:** `lambda-function-fanout` のみ `Architectures` を未指定（既定 `x86_64`）としています。他 3 関数と同じ `arm64` に揃える場合は、置換影響と動作を実環境で別途確認します。

## WebSocket API の交換と復旧手順

1. **接続案内停止・参照解除:** `vars.WEBSOCKET_API_ID` と `iam-policy-websocket-infrastructure` のパラメーター `WebSocketApiId` を空にし、**新しいリリースタグ**で `deploy.yml` を実行して、CloudFront の `/ws` 参照と `YOMAWARI_WEBSOCKET_API_ID` を外す。
2. **旧スタック整理と新 API 作成:** 上記 `list-imports` で参照元が 0 件であることを確認し、旧ルート（`apigateway-websocket-routes`）および旧 `apigateway-websocket` を削除したうえで、所有者側の一時作成リース（有効な UTC 期限）を開いて `deploy.yml` を実行する（未承認のため `YOMAWARI_WEBSOCKET_API_ID` は空のまま）。`websocket_identity` が `DisableNativeEndpoint=true` の新 API を 1 回だけ作成し、承認待ち（`pending_approval`）で停止する。
3. **再承認・再開:** 一時リースを `disabled` に戻し、新 API ID を `iam-policy-websocket-infrastructure`（パラメーター `WebSocketApiId` / 出力 `ManagedWebSocketApiId`）・`iam-role-websocket`（パラメーター・出力 `WebSocketApiId`）・配備ポリシー・`vars.WEBSOCKET_API_ID` に揃えてピン留めし、**新しいリリースタグ**で `deploy.yml` を実行する。API ID が 1 つでも不一致なら、ルート・CloudFront・Web・Lambda は更新せず停止する。既存タグの Lambda Version と `YOMAWARI_WEBSOCKET_API_ID`（またはパッケージ）が不一致の場合は、`jobs.websocket`（および並行する `dynamodb`・`feed`）の実行後、`cloudfront` の事前確認で CloudFront `/ws`・Web・API Lambda を更新せず停止する。
4. **旧構成への復旧:**
   - **開通前の不一致停止・旧 `apigateway-websocket` 削除前の復旧:** 開通前の不一致で停止した場合は生環境は無変更のまま。旧 `apigateway-websocket` スタックを削除する前であれば、旧 API ID を各承認ピン（`vars.WEBSOCKET_API_ID`、`iam-policy-websocket-infrastructure`、必要なら `iam-role-websocket` / 配備ポリシー）へ戻し、旧 API ID に対応する既存リリースタグまたは**新しいリリースタグ**を指定して `deploy.yml` を実行すれば旧 WebSocket API 構成へ復旧できる。
   - **旧 `apigateway-websocket` 削除後の復旧:** 削除後に API Gateway v2 を再作成すると新しい API ID が払い出され、`websocket_identity` も物理スタックのない承認済み旧 ID の自動再作成を拒否するため、旧 API ID へ戻すことはできない。新 API を再承認したうえで、旧 API ID を持つ過去リリースタグは再利用せず、新 API ID に合わせた**新しいリリースタグ**で `deploy.yml` を実行する。

## `dev` / `prd` の共通構成と意図した差

`dev` と `prd` は同じテンプレート・同じ `deploy.yml` 入口・同じ配備順・同じ復旧手順を使います。環境ごとに残す差は次のとおりです。

| 項目 | `dev` | `prd` | 理由 |
|---|---|---|---|
| 成果物登録（`deploy.yml` `artifact`） | スナップショット未登録時のみ検証済み CI 成果物を条件付き登録 | 再ビルド・再登録なし（不変 Release または登録済みレシート必須、不足時は停止） | 同じ成果物ハッシュを `prd` で再現し、意図しない上書きを防ぐ |
| 承認・境界 | GitHub Environment `dev` | GitHub Environment `prd` の承認、別アカウント／ロール／KMS／DynamoDB／SSM／EVE SSO アプリ | 環境分離と本番適用前の承認 |
| ホスト名（`cloudfront-distribution.template.yaml`） | `dev-intel.evetool.space` | `intel.evetool.space` | 公開 URL の分離 |
| `noindex`（`DevNoIndex` / `Outputs.DevResponseHeadersPolicyId`） | `X-Robots-Tag: noindex` を付与 | 付与しない | 開発環境を検索対象にしない |
| ビューワーゲート（`ViewerGateFunctionName` / `api-viewer-gate`） | `eve-yomawari-dev-viewer-gate`・`eve-yomawari-dev-api-viewer-gate`（Host 限定・Basic 認証） | `eve-yomawari-prd-viewer-gate`・`eve-yomawari-prd-api-viewer-gate`（別途レビューした本番用構成） | `dev` の閲覧制限を `prd` に流用しない。配信有効時は両 Phase とも自環境の関数名を必須とし、欠落時は停止 |
| Feed 配信（`/killmails/v1/*`・`Feed` オリジン） | `EnableFeed` + `FeedKeyGroupId` + `/feed/yomawari/dev/files` | `EnableFeed` + `FeedKeyGroupId` + `/feed/yomawari/prd/files` | テンプレートは同一。キーグループ（`eve-yomawari-${Phase}-feed`）と署名秘密鍵（`/eve/yomawari/${Phase}/feed-cookie-private-key`）は環境ごとに分離し、流用しない |
| API Lambda 規模（`lambda-function-api.template.yaml`） | 256 MB / 予約同時実行 5 | 512 MB / 予約同時実行 10 | 環境別の負荷・費用調整 |
| 基盤ロール（`iam-role-infrastructure.template.yaml`） | `DevNoIndex` 用 ResponseHeadersPolicy 権限あり | なし | `dev` 専用リソースに限定した最小権限 |

### Feed 配信の有効化・切り戻し（両 Phase 共通）

- **前提（所有者側）:** 対象 Phase の共有 Web バケットポリシー（`/feed/yomawari/${Phase}/files/killmails/v1/*` 読取、もう一方の Phase の値を保持）、CloudFront キーグループ `eve-yomawari-${Phase}-feed`、SSM `SecureString` `/eve/yomawari/${Phase}/feed-cookie-private-key` と API 実行ロールからの読取権限を先に用意する。キーグループ名の Phase 一致は所有者側の事前検査で確認する。
- **GitHub Environment 変数:** `WEB_DISTRIBUTION_ENABLED=true` の環境で Feed を有効にするときは `FEED_DISTRIBUTION_ENABLED=true` と対象 Phase の `FEED_KEY_GROUP_ID`（UUID）を両方設定する。片方だけの設定、形式不正、`WEB_DISTRIBUTION_ENABLED=false` での有効化は `deploy.yml` と CloudFormation `Rules` で停止する。`dev` の `FEED_KEY_GROUP_ID` は `prd` に設定しない。
- **切り戻し・障害時:** Feed 配信だけを止めるには `FEED_DISTRIBUTION_ENABLED=false`・`FEED_KEY_GROUP_ID=""` で同じ `deploy.yml` を実行する（Web と API は維持）。署名鍵が欠落・不正な場合、API は署名付き Cookie を返さず（`{}`）、ログインは維持したまま CloudFront の `TrustedKeyGroups` が `/killmails/v1/*` を拒否する。
- **署名付き Cookie 発行の現状制約:** `packages/server/src/aws-api-bootstrap.ts` では `fileCookies` が `realtime` 配下にネストされているため、現在 Feed の署名付き Cookie を発行するには `YOMAWARI_WEBSOCKET_API_ID` が必要です。
