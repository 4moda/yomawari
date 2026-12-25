# Phase CloudFormation 構成

`infra/ph/` のスタックは Phase（`dev` / `prd`）単位で分離し、スタック間参照は `Fn::ImportValue` ではなく `deploy.yml` が照合済みの Outputs をパラメーターとして渡します。IAM のテンプレートはこのリポジトリには置かず、`evetool-ops` で管理します。

テンプレート名は「サービス名-主要リソース-用途」です（例: `eventbridge-scheduler-feed`）。スタック名は、その前に `eve-yomawari-${Phase}-` を付けます。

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
- **変更のない基盤の再利用:** `dynamodb`（`dynamodb-table`・`sqs-queue-fanout`・`dynamodb-table-feed-state`）、`feed`（`sns-topic-feed`・`eventbridge-scheduler-feed`）、`static-data`（`eventbridge-scheduler-static-data`）、`cloudfront`（`cloudfront-distribution`）も、差分がなければ変更せず完了します。HTTP・WebSocket・Fanout・static-data は両 Phase で常に有効です。Feed の定期実行だけは、`dev` では配備から 6 時間で止まります。
- **スタックの適用:** 共通 Action `apply-cloudformation-stack` が `aws cloudformation deploy` を呼びます。`Phase` 以外のパラメーターは `deploy.yml` にすべて書きます（書き忘れると、既存スタックの前の値がそのまま使われます）。
- **失敗したとき:** 更新の失敗は CloudFormation が元に戻すので、原因を直して再実行します。初回作成に失敗して `ROLLBACK_COMPLETE` などになったスタックは更新できないため、残った資源を確かめて所有者が片付けてから再実行します。失敗した job だけの再実行もできます。
- **公開順:** `apis`（HTTP・WebSocket API）から `websocket`（WebSocket と Fanout の Lambda、ルート、SQS との接続）と `function` → `version`（API Lambda の更新・新 Version の検証）へ進みます。両方が成功してから `cloudfront` → `http`（API の `live` エイリアス・HTTP ルート）→ `web`（Web UI を S3 へ反映）の順に昇格します。

## Lambda 関数の構成・版管理・切り戻し

5 関数はいずれも同じ `yomawari/releases/<tag>/api.zip`（`nodejs26.x`）と、14 日保持・`Retain` のロググループを使います。メモリやタイムアウトなどは統一せず、各テンプレートに書きます。

| 関数 | ハンドラー | アーキ / メモリ / タイムアウト / 同時実行 | `live` の呼び出し元 |
|---|---|---|---|
| `api` | `index.handler` | `arm64` / `dev` 256 MB・`prd` 512 MB / 25s / 予約 `dev` 30・`prd` 50 | HTTP API `ANY /api/{proxy+}`（[apigateway-http-routes](apigateway-http-routes.template.yaml)） |
| `websocket` | `index.websocketHandler` | `arm64` / 256 MB / 15s / 予約 `dev` 30・`prd` 50 | WebSocket API `$connect`・`$disconnect`（[apigateway-websocket-routes](apigateway-websocket-routes.template.yaml)） |
| `fanout` | `index.fanout` | 未指定（既定 `x86_64`）/ 256 MB / 10s / 予約なし（SQS との接続の上限 10） | SQS（[lambda-event-source-mapping-fanout](lambda-event-source-mapping-fanout.template.yaml)） |
| `feed` | `feed.feed` | `arm64` / 512 MB / `dev` 240s・`prd` 55s / 予約 1（単一ライター） | Scheduler `eve-yomawari-${Phase}-read-feed`（[eventbridge-scheduler-feed](eventbridge-scheduler-feed.template.yaml)。`prd` 1 分間隔。`dev` は配備から 6 時間だけ 5 分間隔） |
| `static-data` | `static-data.staticData` | `arm64` / 2048 MB / 300s / 予約 1 | Scheduler `eve-yomawari-${Phase}-` に `sde`・`sovereignty`・`activity` を付けた 3 つ（[eventbridge-scheduler-static-data](eventbridge-scheduler-static-data.template.yaml)。間隔は[配信設計](../../docs/cloud/architecture.md#共有データの作成)） |

どの関数も、次の 3 つのスタックに分けます。

| スタック | 内容 | CloudFormation のロール |
|---|---|---|
| `lambda-function-<関数>` | 関数とロググループ | `infra-cfn-role` |
| `lambda-version-<関数>` | 変更できない Version。配備のたびに置き換わり、古い Version は Lambda に残る（`Retain`） | `release-cfn-role` |
| `lambda-alias-<関数>` | `live`。`feed` と `static-data` は非同期呼び出しの設定も持つ | `release-cfn-role` |

- **配備の順:** 関数 → Version → `live` → 呼び出し元。API の `live` だけは CloudFront の後に切り替えます。
- **同一タグの再配備:** 環境変数 `YOMAWARI_DEPLOYMENT_ID`（Actions の run ID と attempt）が毎回変わるので、タグが同じでも新しい Version を発行します。ZIP は SHA-256 で照合します。API の `version` job だけを再実行したときは、成功済みの `function` job の配備 ID を引き継ぎます。
- **切り戻し:** 旧リリースタグで Deploy を実行します。急ぐときは、`lambda-alias-<関数>` スタックの `PrimaryVersion` だけを古い Version 番号に変えます。次の配備で `live` は新しい Version に移ります。
- **Canary:** API の `live` だけが対応します（`CanaryVersion`・`CanaryWeight`）。
- **`fanout` のアーキテクチャ:** ほかと同じ `arm64` に揃えるときは、動作を実環境で確認します。

## Web 静的ファイルのキャッシュと圧縮

| パス | CloudFront のキャッシュポリシー | `Cache-Control`（[extract.py](../../.github/actions/stage-web-origin/extract.py)） |
|---|---|---|
| `/assets/*`（名前にハッシュ付き。`intel-deck.svg` だけは固定名で `no-cache`） | CachingOptimized（圧縮あり） | 1 年・`immutable` |
| `/data/*`（固定名） | CachingOptimized（圧縮あり） | 5 分 |
| HTML など上記以外 | CachingDisabled | `no-cache` |

- `deploy.yml` は S3 のファイルを消さないため、開いたままの古いタブも古い `assets` を読めます。
- `/data/*` は `static-data` が更新し、配備はまだないファイルだけを置きます。形を変えるときは、ファイル名も変えます（[ADR 0007](../../docs/adr/0007-one-universe-file.md)）。
- CloudFront の behavior を足すときは、閲覧制限（viewer-request 関数）と `ResponseHeadersPolicyId` を必ず付けます。
- 静的ファイルには、別サイトへの埋め込みの禁止や HSTS などのヘッダーを付けます。`prd` は AWS 管理の SecurityHeadersPolicy、`dev` は同じ値に `noindex` を足した `DevNoIndex` です。

## `dev` / `prd` の共通構成と意図した差

`dev` と `prd` は同じテンプレート・同じ `deploy.yml` 入口・同じ配備順・同じ復旧手順を使います。環境ごとに残す差は次のとおりです。

| 項目 | `dev` | `prd` | 理由 |
|---|---|---|---|
| 成果物登録（`deploy.yml` `artifact`） | スナップショット未登録時のみ検証済み CI 成果物を条件付き登録 | 再ビルド・再登録なし（不変 Release または登録済みレシート必須、不足時は停止） | 同じ成果物ハッシュを `prd` で再現し、意図しない上書きを防ぐ |
| 承認・境界 | GitHub Environment `dev` | GitHub Environment `prd` の承認、別アカウント／ロール／KMS／DynamoDB／SSM／EVE SSO アプリ | 環境分離と本番適用前の承認 |
| ホスト名（`cloudfront-distribution.template.yaml`） | `dev-intel.evetool.space` | `intel.evetool.space` | 公開 URL の分離 |
| `noindex`（`DevNoIndex` / `Outputs.DevResponseHeadersPolicyId`） | `X-Robots-Tag: noindex` を付与 | 付与しない | 開発環境を検索対象にしない |
| ビューワーゲート（`viewer-gate` / `api-viewer-gate`） | `eve-yomawari-dev-viewer-gate`・`eve-yomawari-dev-api-viewer-gate`（Host 限定・Basic 認証） | `eve-yomawari-prd-viewer-gate`・`eve-yomawari-prd-api-viewer-gate`（別途レビューした本番用構成） | `dev` の閲覧制限を `prd` に流用しない。両 Phase とも自環境の関数を関連付ける |
| Feed 配信（`/killmails/v1/*`・`Feed` オリジン） | `/feed/yomawari/dev/files`。配備から 6 時間だけ、5 分間隔 | 常に有効。`/feed/yomawari/prd/files`、1 分間隔 | テンプレートは同一。キーグループ（`eve-yomawari-${Phase}-feed`）と署名秘密鍵（`/eve/yomawari/${Phase}/feed-cookie-private-key`）は環境ごとに分離し、流用しない |
| API Lambda 規模（`lambda-function-api.template.yaml`） | 256 MB / 予約同時実行 30 | 512 MB / 予約同時実行 50 | 環境別の負荷・費用調整 |

### Feed 配信（両 Phase 共通）

- **前提（所有者側）:** 対象 Phase の共有 Web バケットポリシー（`/feed/yomawari/${Phase}/files/killmails/v1/*` 読取、もう一方の Phase の値を保持）、CloudFront キーグループ `eve-yomawari-${Phase}-feed`、SSM `SecureString` `/eve/yomawari/${Phase}/feed-cookie-private-key` と API 実行ロールからの読取権限を先に用意する。キーグループ ID は `deploy.yml` が `evetool-ops` 管理のスタック `eve-yomawari-${Phase}-cloudfront-feed-key-group` の出力 `FeedKeyGroupId` から読む。
- **開始と停止:** コンソールの EventBridge Scheduler で、スケジュール `eve-yomawari-${Phase}-read-feed`（グループ `eve-yomawari-${Phase}-feed`）を有効・無効にする。`prd` で無効にしたものは、配備しても有効に戻らない。`dev` は配備のたびに有効になり、6 時間後の終了日時（`EndDate`）で止まる。もう一度動かすには、同じ版を配備し直す。
- **`dev` のスケジュールが `UPDATE_ROLLBACK_FAILED` になったとき:** 過ぎた終了日時には戻せないため。`aws cloudformation continue-update-rollback --resources-to-skip FeedSchedule` のあと、配備し直す。
- **`dev` の欠け:** 止めていた間のキルは補わない。2 時間以上空くと、最新から読み直して直近 2 時間分をさかのぼる。
- **署名鍵の欠落・不正:** API は署名付き Cookie を返さず（`{}`）、ログインは維持したまま CloudFront の `TrustedKeyGroups` が `/killmails/v1/*` を拒否する。
- **署名付き Cookie 発行の現状制約:** `packages/server/src/aws-api-bootstrap.ts` では `fileCookies` が `realtime` 配下にネストされているため、現在 Feed の署名付き Cookie を発行するには `YOMAWARI_WEBSOCKET_API_ID` が必要です。
