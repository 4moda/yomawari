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

- API とは別の関数で動かし、予約同時実行数を 1 とします。問い合わせの重なりはこれで防ぎ、保存側では排他しません。定期実行は `live` エイリアスだけを対象にし、dev・prd とも常に有効です。
- 起動 1 回の中では、ローカルと同じ読み取り処理を使い、待ち時間、停止期限、残り実行時間を守ります（[ADR 0014](../adr/0014-killmail-feed.md)）。先端での長い待ち時間は次の回に任せます。
- 公開するファイルと通知を先に非公開領域に用意し、履歴、`latest.json`、通知、読み取り位置の順に確定します。途中で止まった回は、上流を読まずに続きから再開します。通知の応答だけを失った場合は、同じ ID・カーソル・本文を再送します。
- 上流への問い合わせごとに、直近の問い合わせ、404、403/429 の停止期限を永続ストアに保存し、次の起動に引き継ぎます。キルメールの本文は含めません。通信や保存の失敗では止めず、次の回にまた問い合わせます。
- 1 回の収集で最大 1 世代の S3 ファイルが残ります（1 分間隔で 1 日最大 1,440 世代）。現在のチェックポイントと公開途中の世代は再開に必要なので、一律の期限では消せません。回収方法は未定です（[#464](https://github.com/4moda/yomawari/issues/464)）。

**Map/Intel** の server は、ログイン、キャラクター、連絡先などの API を提供します。ブラウザは ESI を直接呼ばず、キルメールに自分の連絡先と Intel を合わせて表示を計算します。server は利用者ごとのキル集計を持ちません。

## ファイルと再接続

- `latest.json` はまだトリムしていないキルメール（通常 1〜2 時間分）を返し、キャッシュしません。Feed の状態は `coverage` で確認します。
- `systems/{systemId}/history.json` は星系ごとの履歴です。履歴へ反映が完了してから最新ファイルをトリムするので、履歴の書き出しが失敗しても保留中のキルを捨てません。重複は `id` で除きます。履歴のキャッシュ・再検証の詳細は [ファイル契約](openapi-files.yaml) にあります。
- 起動・再接続時は、セッション情報を得て WebSocket に接続してから `latest.json` を読みます。WebSocket は新着のみを送り、スナップショットは送りません。
- 同じ Feed が確定順に割り振る `cursor` と `lastCursor` を使ってファイルと通知を合わせます。抜けたときはファイルを取り直します。上流の `sequence` は振り直されるため、旧形式以外の抜け検知には使いません。詳細は [ADR 0022](../adr/0022-feed-service-and-domain-events.md)、[ADR 0023](../adr/0023-websocket-realtime.md) と [WebSocket 契約](asyncapi.yaml) にあります。

## 認証とデータの扱い

- EVE SSO が必要です。ログインの入口、セッション確認・ログアウト、ヘルスチェックと静的画面ファイルは例外です。保護された REST API はセッション Cookie を検証します。
- `GET /api/v1/sessions/current` はセッションを確認し、WebSocket の接続先を返します。クラウドではログイン callback と同じくファイル配信の署名付き Cookie を発行・更新し、期限はセッションを超えません。ファイルの認証失敗はローカルで 401、クラウドで 403 とし、403 のときはセッションを取り直します。詳細は [ADR 0024](../adr/0024-cloud-auth.md) と [ファイル契約](openapi-files.yaml) にあります。
- 初回と利用規約の版が変わったときは、`sessions/current` の `acceptedTermsVersion` を見て、地図の前に同意を求めます。本人は設定画面から保存データを削除できます。削除しなくても、最後のログインか変更から 1 年で TTL により消えます。DynamoDB の復元機能（PITR）には、削除後も最長 35 日残ります。
- EVE のトークンは server 側にのみ置きます。Intel と Local のログはブラウザで読み、名前解決 API に送るのは候補の名前のみです。ログ行や発言本文は送らず、問い合わせの名前も保存・記録しません。
- Local のログではファイル名のキャラクター ID から本人の移動を判別します。ログを使えないときは許可された位置 API にフォールバックできますが、ログ由来の位置を必要とする通知は有効にしません。詳細は [ADR 0026](../adr/0026-browser-reads-intel-and-local-moves.md) にあります。
