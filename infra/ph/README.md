# Phase CloudFormation 構成

`infra/ph/` のスタックは Phase（`dev` / `prd`）単位で分離し、スタック間参照は `Fn::ImportValue` ではなく `deploy.yml` が照合済みの Outputs をパラメーターとして渡します。IAM のテンプレートはこのリポジトリには置かず、`evetool-ops` で管理します。

## WebSocket 関連の提供元と利用先

| 役割 | スタック | `deploy.yml` の job | 参照される値 |
|---|---|---|---|
| API ID 提供元 | `eve-yomawari-${Phase}-apigateway-websocket`（[テンプレート](apigateway-websocket.template.yaml)） | `apis` | `WebSocketApiId`、`WebSocketOriginDomainName`（旧 `Export` を保持） |
| 事前作成ポリシー | `eve-yomawari-${Phase}-cloudfront-websocket-origin-request-policy`（[テンプレート](cloudfront-websocket-origin-request-policy.template.yaml)） | 基盤所有者が配備前に手動適用（`cloudfront` は読み取りのみ） | `WebSocketOriginRequestPolicyId`（旧 `Export` を保持） |
| ルート・Fanout | `apigateway-websocket-routes`、`lambda-function-fanout` | `websocket` | `WebSocketApiId` |
| 配信 | `cloudfront-distribution` | `cloudfront` | `WebSocketOriginDomainName`、`WebSocketOriginRequestPolicyId` |
| 接続案内 | `lambda-function-api` | `function` | `WebSocketApiId`（`YOMAWARI_WEBSOCKET_API_ID`） |

`$connect` は AWS_IAM で保護します。WebSocket API を作り直した場合も既存のリリースタグを使えます。新しい `YOMAWARI_WEBSOCKET_API_ID` を含む API Lambda Version を検証してから、`/ws` の配信先と `live` を切り替えます。

旧 `Export` を削除する前に、`aws cloudformation list-imports` で参照元が 0 件であることを確認してください。

## 初回構築・更新・再実行の統一手順と再利用

`dev` / `prd` ともに、初回構築・更新・再実行はすべて `deploy.yml` に `phase` と `release_tag` を渡す同じ入口を使います（初回専用ワークフローや作成・更新モードの選択はありません）。

- **初回配備時の前提確認:** 初回配備前に、所有者管理の基盤スタック（`kms-key`、IAM ロール、`cloudfront-feed-key-group` 等）、`SHARED_S3_STACK_NAME` の出力、ビューワーゲート、`cloudfront-websocket-origin-request-policy` が揃っていることを確認してください。
- **変更のない基盤の再利用:** `dynamodb`（`dynamodb-table`・`sqs-queue-fanout`・`dynamodb-feed-state`）、`feed`（`sns-topic-feed`・`scheduler-feed`）、`static-data`（`scheduler-static-data`）、`cloudfront`（`cloudfront-distribution`）も、差分がなければ変更せず完了します。HTTP・WebSocket・Fanout・Feed・static-data は両 Phase で常に有効です。
- **スタックの適用:** 共通 Action `apply-cloudformation-stack` が `aws cloudformation deploy` を呼びます。`Phase` 以外のパラメーターは `deploy.yml` にすべて書きます（書き忘れると、既存スタックの前の値がそのまま使われます）。
- **失敗したとき:** 更新の失敗は CloudFormation が元に戻すので、原因を直して再実行します。初回作成に失敗して `ROLLBACK_COMPLETE` などになったスタックは更新できないため、残った資源を確かめて所有者が片付けてから再実行します。API Version のスタックだけは配備ごとに別なので、Deploy を最初から実行し直します。
- **公開順:** `apis`（HTTP・WebSocket API）から `websocket`（admission・routes・fanout）と `function` → `version`（API Lambda の更新・新 Version の検証）へ進みます。両方が成功してから `cloudfront` → `http`（API の `live` エイリアス・HTTP ルート）→ `web`（Web UI を S3 へ反映）の順に昇格します。

## Lambda 関数の構成・版管理・切り戻し単位

5 関数はいずれも同じ `yomawari/releases/<tag>/api.zip`（`nodejs26.x`）と 14 日保持・`Retain` の事前作成ロググループを使います。用途固有のメモリ・タイムアウト・同時実行数・起動条件は統一せず、各テンプレートに明示します。

| 関数（テンプレート） | ハンドラー | アーキ / メモリ / タイムアウト / 同時実行 | 版管理・`live` 参照先 | 起動元 / 停止状態 | 切り戻し単位 |
|---|---|---|---|---|---|
| `api`（[lambda-function-api](lambda-function-api.template.yaml) + [version](lambda-version-api.template.yaml) + [alias](lambda-alias-api.template.yaml)） | `index.handler` | `arm64` / `dev` 256 MB・`prd` 512 MB / 25s / 予約 `dev` 5・`prd` 10 | 別スタック: 不変 `Version`（配備単位）+ 固定 `live` Alias（Canary 重み対応） | HTTP API `ANY /api/{proxy+}` → `:live` | `lambda-alias-api` の `PrimaryVersion` を旧不変 Version 番号へ戻す |
| `websocket`（[lambda-function-websocket](lambda-function-websocket.template.yaml)） | `index.websocketHandler` | `arm64` / 256 MB / 15s / 予約 `dev` 5・`prd` 10 | 同一スタック内に `Version`（`CodeSha256` 検証）+ `live` Alias | WebSocket API `$connect` / `$disconnect` → `:live` | 旧リリースタグを指定して Deploy を再実行 |
| `fanout`（[lambda-function-fanout](lambda-function-fanout.template.yaml)） | `index.fanout` | 未指定（既定 `x86_64`）/ 256 MB / 10s / 予約なし（ESM 上限 10） | 版・Alias なし（`$LATEST`） | SQS `EventSourceMapping` → 関数本体（常に有効） | 関数スタックを旧リリースタグの `ApiPackageS3Key` で再適用 |
| `feed`（[lambda-function-feed](lambda-function-feed.template.yaml)） | `feed.feed` | `arm64` / 512 MB / `dev` 240s・`prd` 55s / 予約 1（単一ライター） | 同一スタック内に `Version`（`CodeSha256` 検証）+ `live` Alias（非同期 retry 0・age 60s） | Scheduler `read-feed` → `:live`（[scheduler-feed](scheduler-feed.template.yaml)、`State: ENABLED`。`dev` 5 分・`prd` 1 分間隔） | 旧リリースタグを指定して Deploy を再実行 |
| `static-data`（[lambda-function-static-data](lambda-function-static-data.template.yaml)） | `static-data.staticData` | `arm64` / 2048 MB / 300s / 予約 1 | 同一スタック内に `Version`（`CodeSha256` 検証）+ `live` Alias（非同期 retry 0・age 900s） | Scheduler `sde`・`sovereignty`・`activity` → `:live`（[scheduler-static-data](scheduler-static-data.template.yaml)、`State: ENABLED`。間隔は[配信設計](../../docs/cloud/architecture.md#共有データの作成)） | 旧リリースタグを指定して Deploy を再実行 |

- **同一タグの再配備:** ZIP はタグと SHA-256 で引き続き照合します。API・WebSocket・Feed・static-data は `YOMAWARI_DEPLOYMENT_ID`（Actions の run ID と attempt）を環境変数に持ち、タグが同じでも関数を再配備すると新しい Version を発行します。API は配備 ID ごとの新しいスタックに Version を作り、旧スタックを更新しません。失敗したジョブだけ再実行する場合は、成功済み API Function ジョブが返した配備 ID を引き継ぎます。
- **API だけ Version / Alias スタックを分ける理由:** `#179`・`#180` の方針により、番号付き不変 Version と Canary 配分を持つ `live` Alias を関数本体スタックから分離し、本体更新時のドリフトを防ぎつつ切り戻しを `lambda-alias-api` の変更セットに限定します。WebSocket・Feed・static-data は単一版の `live` Alias を関数スタックに同居させ、Fanout は SQS からのみ呼ぶため版分離を持ちません。
- **固定名の再入力を省略:** `lambda-function-api` の `YOMAWARI_DYNAMODB_TABLE_NAME`（`eve-yomawari-${Phase}-table`）と `scheduler-feed` の `Target.Arn`（`eve-yomawari-${Phase}-feed:live`）は `Phase` から直接組み立てます。上流スタック出力の一致検査は `deploy.yml` 側で維持します。
- **既知の差（`fanout` のアーキテクチャ）:** `lambda-function-fanout` のみ `Architectures` を未指定（既定 `x86_64`）としています。ほかの関数と同じ `arm64` に揃える場合は、置換影響と動作を実環境で別途確認します。

## Web 静的ファイルのキャッシュと圧縮

| パス | CloudFront のキャッシュポリシー | `Cache-Control`（[extract.py](../../.github/actions/stage-web-origin/extract.py)） |
|---|---|---|
| `/assets/*`（名前にハッシュ付き。`intel-deck.svg` だけは固定名で `no-cache`） | CachingOptimized（圧縮あり） | 1 年・`immutable` |
| `/data/*`（固定名） | CachingOptimized（圧縮あり） | 5 分 |
| HTML など上記以外 | CachingDisabled | `no-cache` |

- `deploy.yml` は S3 のファイルを消さないため、開いたままの古いタブも古い `assets` を読めます。
- `/data/*` は `static-data` が更新し、配備はまだないファイルだけを置きます。形を変えるときは、ファイル名も変えます（[ADR 0007](../../docs/adr/0007-one-universe-file.md)）。
- CloudFront の behavior を足すときは、閲覧制限（viewer-request 関数）と `ResponseHeadersPolicyId` を必ず付けます。

## `dev` / `prd` の共通構成と意図した差

`dev` と `prd` は同じテンプレート・同じ `deploy.yml` 入口・同じ配備順・同じ復旧手順を使います。環境ごとに残す差は次のとおりです。

| 項目 | `dev` | `prd` | 理由 |
|---|---|---|---|
| 成果物登録（`deploy.yml` `artifact`） | スナップショット未登録時のみ検証済み CI 成果物を条件付き登録 | 再ビルド・再登録なし（不変 Release または登録済みレシート必須、不足時は停止） | 同じ成果物ハッシュを `prd` で再現し、意図しない上書きを防ぐ |
| 承認・境界 | GitHub Environment `dev` | GitHub Environment `prd` の承認、別アカウント／ロール／KMS／DynamoDB／SSM／EVE SSO アプリ | 環境分離と本番適用前の承認 |
| ホスト名（`cloudfront-distribution.template.yaml`） | `dev-intel.evetool.space` | `intel.evetool.space` | 公開 URL の分離 |
| `noindex`（`DevNoIndex` / `Outputs.DevResponseHeadersPolicyId`） | `X-Robots-Tag: noindex` を付与 | 付与しない | 開発環境を検索対象にしない |
| ビューワーゲート（`viewer-gate` / `api-viewer-gate`） | `eve-yomawari-dev-viewer-gate`・`eve-yomawari-dev-api-viewer-gate`（Host 限定・Basic 認証） | `eve-yomawari-prd-viewer-gate`・`eve-yomawari-prd-api-viewer-gate`（別途レビューした本番用構成） | `dev` の閲覧制限を `prd` に流用しない。両 Phase とも自環境の関数を関連付ける |
| Feed 配信（`/killmails/v1/*`・`Feed` オリジン） | 常に有効。`/feed/yomawari/dev/files`、5 分間隔 | 常に有効。`/feed/yomawari/prd/files`、1 分間隔 | テンプレートは同一。キーグループ（`eve-yomawari-${Phase}-feed`）と署名秘密鍵（`/eve/yomawari/${Phase}/feed-cookie-private-key`）は環境ごとに分離し、流用しない |
| API Lambda 規模（`lambda-function-api.template.yaml`） | 256 MB / 予約同時実行 5 | 512 MB / 予約同時実行 10 | 環境別の負荷・費用調整 |

### Feed 配信（両 Phase 共通）

- **前提（所有者側）:** 対象 Phase の共有 Web バケットポリシー（`/feed/yomawari/${Phase}/files/killmails/v1/*` 読取、もう一方の Phase の値を保持）、CloudFront キーグループ `eve-yomawari-${Phase}-feed`、SSM `SecureString` `/eve/yomawari/${Phase}/feed-cookie-private-key` と API 実行ロールからの読取権限を先に用意する。キーグループ ID は `deploy.yml` が `evetool-ops` 管理のスタック `eve-yomawari-${Phase}-cloudfront-feed-key-group` の出力 `FeedKeyGroupId` から読む。
- **緊急停止:** コンソールか CLI でスケジュール `read-feed`（グループ `eve-yomawari-${Phase}-feed`）を無効にする。次の配備で再び有効になる。
- **署名鍵の欠落・不正:** API は署名付き Cookie を返さず（`{}`）、ログインは維持したまま CloudFront の `TrustedKeyGroups` が `/killmails/v1/*` を拒否する。
- **署名付き Cookie 発行の現状制約:** `packages/server/src/aws-api-bootstrap.ts` では `fileCookies` が `realtime` 配下にネストされているため、現在 Feed の署名付き Cookie を発行するには `YOMAWARI_WEBSOCKET_API_ID` が必要です。
