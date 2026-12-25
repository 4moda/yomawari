# アプリの配信設計

この文書は Feed と Map/Intel の役割、およびブラウザとの契約を説明します。手元で動かす構成は [ローカルのアーキテクチャ](../architecture.md) を参照してください。

- [REST API](openapi.yaml)、[キルメールファイル](openapi-files.yaml)、[WebSocket](asyncapi.yaml) の契約は各仕様書を正とします。共通のスキーマは CI で一致を確かめます（[ADR 0027](../adr/0027-wire-schemas-follow-the-domain.md)）。
- 作業の順番と進捗は [GitHub のマイルストーン](https://github.com/4moda/yomawari/milestones) と各 Issue に置きます。

## Web の入口

公開 URL は https://intel.evetool.space/ です。

- `/` は紹介ページ、`/map` は Intel Map です。設定と About は `/map#/settings`、`/map#/about` で開きます。EVE SSO のコールバックは、成功・失敗ともに `/map` へ戻します。
- 自動起動を選んだブラウザでは、ハッシュのない `/` を開いたときだけ `/map` へ移動します。地図のロゴからは `/#home` に戻り、自動起動を解除できます。
- `index.html` は紹介ページの本文をビルド時に生成し、検索と共有の対象にします。`map.html` は `noindex` を指定し、Web ZIP に `map` として格納します。拡張子がないので、`Content-Type: text/html; charset=utf-8` を指定します。
- 開発環境は CloudFront で `X-Robots-Tag: noindex` を返します。
- Windows 版は `build:desktop` で紹介ページを除き、`/` で Intel Map を開きます。

## Feed と Map/Intel

**Feed** は、zKillboard の R2Z2 からキルメールを読み、全利用者に同じファイルと新着の通知を供給します。名前・略称・艦種も補います。新着がない回は通知しません。

- API とは別の関数で動かし、予約同時実行数を 1 とします。問い合わせの重なりはこれで防ぎ、保存側では排他しません。定期実行は `live` エイリアスだけを対象にします。prd は常に有効、dev は配備から 6 時間だけ動かします（[手順](../../infra/ph/README.md#feed-配信両-phase-共通)）。
- 起動 1 回の中では、ローカルと同じ読み取り処理を使い、待ち時間、停止期限、残り実行時間を守ります（[ADR 0014](../adr/0014-killmail-feed.md)）。先端での長い待ち時間は次の回に任せます。
- SQLite は使いません。DynamoDB に読み取り制限と、確定・処理中の世代を記録し、S3 の非公開領域に読み取り位置、直近のキル、今回の履歴の差分を保存します。
- 履歴は、該当する星系の公開ファイルを1つずつ読み、差分と合わせて最新 100 件を書き戻します。同じ差分を何度合わせても結果は変わりません。書き戻すのは、読んだ時から変わっていないか、まだないファイルだけです。中身が壊れた履歴は、その星系だけを差分から作り直します。
- `latest.json`、通知、履歴の差分を先に非公開領域に用意し、履歴、`latest.json`、通知、読み取り位置の順に確定します。途中で止まった回は、上流を読まずに続きから再開します。通知の応答だけを失った場合は、同じ ID・カーソル・本文を再送します。
- 保存した状態がないか、配備で形が変わるなどして読めないときは、人の操作なしで初回と同じように始め直します。公開途中だった通知は失われますが、画面は `latest.json` を取り直して追いつきます。S3 は「ない」を 403 で返すので、403 も「ない」とみなします。タイムアウトや 5xx などでは何も捨てません。
- 上流への問い合わせごとに、直近の問い合わせ、404、403/429 の停止期限と連続回数を永続ストアに保存し、次の起動に引き継ぎます。キルメールの本文は含めません。通信や保存の失敗では止めず、次の回にまた問い合わせます。CloudWatch Logs では `feed_rate_limited`、`feed_rate_limit_recovered`、`feed_collection` で制限、復帰、収集の進み具合を確認できます。429 の理由が判別できるときは分類だけを残し、応答本文は記録しません。[Lambda の JSON ログ](https://docs.aws.amazon.com/lambda/latest/dg/nodejs-logging.html)では記録の種類は `message.event`、実行 ID は `requestId`、重要度は `level` に入ります。
- 1 回の収集で最大 1 世代の S3 ファイルが残ります（1 分間隔で 1 日最大 1,440 世代）。S3 のライフサイクル設定（ops）が 7 日で消します。使うのは最新の世代だけで、それが消えても上のとおり始め直します。

**Map/Intel** の server は、ログイン、キャラクター、連絡先などの API を提供します。ブラウザは ESI を直接呼ばず、キルメールに自分の連絡先と Intel を合わせて表示を計算します。server は利用者ごとのキル集計を持ちません。

## 共有データの作成

全員に同じデータは、API ではなくファイルで配ります。定期実行の関数 `static-data` が元のデータを毎回すべて取り直し、Web と同じ場所の `/data/` に置きます。

| ジョブ | 間隔 | ファイル | 元 |
|---|---|---|---|
| `sde` | 毎日 12:00 UTC | `universe.json`、`ships.json` | CCP の SDE |
| `sovereignty` | 1 時間 | `sovereignty.json` | ESI |
| `activity` | 15 分 | `activity.json` | ESI |

- 中身が前と同じなら書きません。形が違う、空である、件数が前より 1 割以上減った（`activity` を除く）ときは、書かずに失敗します。失敗したら前のファイルを残し、次の回を待ちます。
- 予約同時実行数は 1 です。時刻が重なったジョブは、最長 15 分待って順に動きます。
- API は、星図を使う処理（Ansiblex の同期・登録、ゲームへの目的地の設定など）で初めて `universe.json` を S3 から読み、同じ Lambda の中で使い回します。`sovereignty.json` は Ansiblex の同期のときに読みます。Feed は回ごとに `ships.json` を読みます。2 秒以内に読めなければ、同梱のファイル（主権は ESI）を使い、警告 `message.event=static_data_fallback` を 1 行残します。
- 配備は、まだない `/data/` のファイルだけを置きます。形を変えるときの決まりは [ADR 0007](../adr/0007-one-universe-file.md) にあります。

## ファイルと再接続

- `latest.json` はまだトリムしていないキルメール（通常 1〜2 時間分）を返し、キャッシュしません。Feed の状態は `coverage` で確認します。
- `systems/{systemId}/history.json` は星系ごとの履歴です。履歴へ反映が完了してから最新ファイルをトリムするので、履歴の書き出しが失敗しても保留中のキルを捨てません。重複は `id` で除きます。履歴のキャッシュ・再検証の詳細は [ファイル契約](openapi-files.yaml) にあります。
- 起動・再接続時は、セッション情報を得て WebSocket に接続してから `latest.json` を読みます。WebSocket は新着のみを送り、スナップショットは送りません。
- 同じ Feed が確定順に割り振る `cursor` と `lastCursor` を使ってファイルと通知を合わせます。抜けたときはファイルを取り直します。上流の `sequence` は振り直されるため、旧形式以外の抜け検知には使いません。詳細は [ADR 0022](../adr/0022-feed-service-and-domain-events.md)、[ADR 0023](../adr/0023-websocket-realtime.md) と [WebSocket 契約](asyncapi.yaml) にあります。

## 認証とデータの扱い

- EVE SSO が必要です。ログインの入口、セッション確認・ログアウト、ヘルスチェックと静的画面ファイルは例外です。保護された REST API はセッション Cookie を検証します。
- `GET /api/v1/sessions/current` はセッションを確認し、WebSocket の接続先を返します。クラウドではログイン callback と同じくファイル配信の署名付き Cookie を発行・更新し、期限はセッションを超えません。ファイルの認証失敗はローカルで 401、クラウドで 403 とし、403 のときはセッションを取り直します。詳細は [ADR 0024](../adr/0024-cloud-auth.md) と [ファイル契約](openapi-files.yaml) にあります。
- 初回と利用規約の版が変わったときは、`sessions/current` の `acceptedTermsVersion` を見て、地図の前に同意を求めます。本人は設定画面から保存データを削除できます。削除しなくても、最後のログインか変更から 1 年で TTL により消えます。キャラクターが譲渡されたら、次のログインで前の持ち主のデータを消してからログインさせます。DynamoDB の復元機能（PITR）には、削除後も最長 35 日残ります。
- 公開版は、同意した人の利用状況だけを Google Analytics で数えます。キャラクター、現在地、チャットログは送りません（[ADR 0032](../adr/0032-usage-statistics-with-consent.md)）。
- EVE のトークンは server 側にのみ置きます。Intel と Local のログはブラウザで読み、名前解決 API に送るのは候補の名前のみです。ログ行や発言本文は送らず、問い合わせの名前も保存・記録しません。
- Local のログではファイル名のキャラクター ID から本人の移動を判別します。ログを使えないときは許可された位置 API にフォールバックできますが、ログ由来の位置を必要とする通知は有効にしません。詳細は [ADR 0026](../adr/0026-browser-reads-intel-and-local-moves.md) にあります。

## Lambda の診断ログ

dev / prd の Lambda は標準の JSON ログを使います。アプリケーションの既定レベルは dev が DEBUG、prd が INFO、システムは両方で INFO とし、Lambda の標準設定でフィルターをかけます。診断イベントは共通の `packages/server/src/utils/logger.ts` から一つのオブジェクトで出力し、文字列化や独自のレベルフィルターを重ねません。

- DEBUG: 調査用の詳細。dev では出力し、prd では除外します。HTTP の応答（5xx を除く）と WebSocket の接続・切断完了を記録します。HTTP のパスは登録済みのルートパターンのみです。
- INFO: 正常な処理の結果や件数・処理時間。
- WARN: 復旧可能な失敗、バックオフ、機能の縮退。
- ERROR: 処理の失敗、HTTP 5xx、Lambda 実行の失敗。

Lambda が付ける `timestamp`、`level`、`requestId`（Lambda の実行 ID）で START / REPORT と対応付けます。API と WebSocket の診断イベントは、API Gateway が付けたリクエスト ID も `message.apiGatewayRequestId` に記録します。定期実行と通知は、次の ID（すべて `message.` の下）でつなぎます。

- `schedulerExecutionId`: EventBridge Scheduler の実行 ID。Feed と static-data の結果のログに入ります。
- `notificationId`: Feed が通知の本文に付ける ID。Feed のログでは `notificationIds`（その回に作った通知、最大 2 つ）です。SNS・SQS を通っても、再試行や分割をしても変わりません。
- `messageId` と `receiveCount`: SQS のメッセージ ID と受信回数。再試行では ID が同じで回数が増え、分割すると新しい ID になります。

本文・Cookie・トークン・個人を識別できる値・例外の生メッセージは診断イベントに入れず、固定のイベント名、段階、理由、数値のステータスと集計だけにします。

CloudWatch Logs Insights の例:

```text
fields @timestamp, level, requestId, message.event, message.apiGatewayRequestId, message.status
| filter message.event = "http_response_error" or message.event = "websocket_failed"
| sort @timestamp desc
```
