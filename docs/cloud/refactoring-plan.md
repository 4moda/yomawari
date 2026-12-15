# クラウド化の前のリファクタリング

利用者の指定（2026-12-15）: 先に設計し、次に今のアプリをリファクタリングしてから、クラウドの作業（#178〜#183）を始めます。最終形は [architecture.md](architecture.md)。

## 守ること

- **例外（R2 の後）:** R2 の後、手元のアプリも EVE SSO の設定（CCP のアプリの ID）が要ります。CCP のアプリを持たない人は、R2 の後は画面の中を使えません（「SSO の設定がありません」の画面まで。テストは偽の SSO で動く）。これは [ADR 0024](../adr/0024-cloud-auth.md) で利用者が決めたことです。
- 1つの手順は1つのプルリクエスト（目安は 1,000 行まで。大きければ分ける）。**どの手順の後も、手元のアプリは使えます。** 動きが変わるのは、表に書いた所（ログイン必須、星系の履歴、ローカル分析の廃止、敵の通知の条件など）だけです。
- 置き換えは「移す、使う側を切り替える、古いものを消す」の順。切り替える前に、新旧が同じ入力で同じ答えになる spec を置きます。
- 毎回 `yarn check` と `yarn e2e`。見た目を変えない手順では、スクリーンショットが変わらないことを確かめます。
- `docs/domain/` と [../architecture.md](../architecture.md) は、その手順のプルリクエストで直します。
- この表の手順ごとのイシューは、設計の PR がマージされた後に作ります（1手順に1つ）。

## 順番

`/v1` と資源の名前と仕様書の検査（R1a〜R1d）、ログイン必須とドメインの移動（R2、R3）、A2 #173（R4）、A3 #174（R4、R5）、A4 #171 の表示の計算（R6、R7）、A6 #176（R8）、A4 の WebSocket（R9）、A5 #175（R10）、A7 #177（R11）。

- `/v1` と資源の名前は最初に行いますが、**R5〜R8 で消える予定の API は R1 でリネームせず今のパスのまま残し、該当ステップで直接削除します**（二度手間を避ける）。
- A4 は2つに分けます。ギャングは今 server が本人の Intel を使って作るので、**計算を画面に移してから**（R7）、Intel を画面に移します（R8）。
- ローカル分析（Capsuleers）は R7 で機能を落とし、zKillboard キャラクター統計 API への依存をなくします。
- A7（R11）は最後です。ESI の永続キャッシュ（DynamoDB / S3）は作らないため、R11 はセッションの条件付き更新とトークン暗号化ポートの整備に絞られます。
- #48（Ansiblex の取り込み）と #32（複数キャラクター）は、この後にします。

## 先に確かめること

捨てるスタックと小さなスクリプトで確かめ、結果をこの文書と ADR に書き戻します。

| # | 確かめること | いつまでに | だめだった時 |
|---|---|---|---|
| S1 | WebSocket の `$connect` が、署名専用 IAM ロールへ `AssumeRole` した SigV4 署名付き URL（クエリ）を受け、期限（5 分）を守るか。`v` のクエリが通るか | R9 に入る前 | `$connect` の Lambda が、署名付きの短い HMAC チケットをクエリで確かめる（手元と同じ形） |
| S2 | **使い捨てのスタックの Lambda から R2Z2 を、Feed と同じ規則で読む試験。** [ADR 0014](../adr/0014-killmail-feed.md) の規則を守り、毎分起動を **7 日間**続ける。送信元 IP も記録し、`latest.json` の大きさ（gzip）・1 時間のキル数・キルがあった星系数を測る | B4 の前 | 7 日間に 403 と 429 が 0 回なら合格。1 回でも出たら dual-stack VPC（IPv6）に読む関数を分けて再試験。両方だめなら固定 IP（NAT インスタンス等）を検討 |

※旧 S3（EVE アプリの戻り先 URL 複数登録）は dev / prod の 2 アプリに確定したため不要、旧 S4（OpenAPI からの API Gateway 定義読み込み）は HTTP API `/api/{proxy+}` に変更したため不要になりました。

## 手順の表

| # | 手順 | 変える所 | 守るテスト |
|---|---|---|---|
| R1a | **残る API だけ**パスを `/api/v1/` とドメインの名前にする（下の対応表。R5〜R8 で消える API は今のパスのまま触らない）。本文は変えない（例外: ログアウトは `DELETE /api/v1/sessions/current` になるので `ApiRoute.method` に `DELETE` を足す）。`ApiRequest` にパスのパラメーターを足し、Hono の登録は表から行う（`:id` の形） | `packages/shared/src/*.ts`、`handler/api.routes.ts`、`http.handler.ts`、`ApiRequest`、web の API クライアント、`apps/web/e2e/` のモック | `api.routes`・`http.handler`・`composition-root` の spec、web クライアントの spec、E2E |
| R1b | 仕様書の検査（`yarn check` に足す）。Spectral（`spectral:oas`、`spectral:asyncapi`）、`@seriousme/openapi-schema-validator`、YAML 解析・`$ref` 実在・`x-group` 必須・`openapi.yaml` のパスが `/api/` 始まり・3 仕様書間の同名スキーマ等価性 | `package.json`、`.spectral.yaml`、検査の spec | 検査自体 |
| R1c | ルーティングの表をアプリと検査が共有する形にし、**表と仕様書がメソッドとパスで両方向に 1 対 1**であることを確かめる検査を足す（`x-planned` は除く。R5〜R8 で消える旧パスは `x-legacy` として今のパスのまま検査に含める） | `handler/api.routes.ts`、`http.handler.ts` | 検査自体、既存の spec |
| R1d | 残る API の HTTP 意味と本文の形を仕様書に合わせる（下の表）。ルーティングの表の各行に `responses` を足し、**状態コードも両方向で比べる検査**を入れる（`x-legacy` は除く）。`/api/health` に `version` | `handler/*.controller.ts`・`*.routes.ts`、`http.handler.ts`、`packages/shared`、web のクライアント | 各操作の状態コードとヘッダーの spec、E2E |
| R2 | 全部の API にログインを求める（表の各行に `public` か `session`）。手元も同じにし、E2E 用に偽の SSO を置く。SSO 設定がなくても `GET /api/v1/sessions/current` は `loginAvailable: false` を返し、画面は「SSO の設定がありません」を出す | `handler/api.routes.ts`、`composition-root.ts`、E2E の起動入口、ログイン前画面 | 表の全行の 401 の spec、ログイン前画面の E2E、SSO なし起動の spec |
| R3 | 依存のないドメインを `packages/domain` に移す（中身は変えない。[ADR 0029](../adr/0029-shared-domain-package.md)）。仕様書の `x-domain` のパスを直す | server の `domain/` と `shared-kernel/`、`.dependency-cruiser.cjs`、`.ls-lint.yml`、tsconfig、仕様書の `x-domain` | 移した spec、境界検査、`x-domain` 検査 |
| R4a | A2 と A3 の Feed 側（分離とイベント）。読み取りを「1 回分」のユースケースにし、状態・イベント・出力をポートにする。`KillObserved` を `KillmailObserved` にし、手元は `main.ts` が繰り返し呼ぶ | `zkillboard-feed.client.ts`、`r2z2-state.repository.ts`、`killmail-source.port.ts`、`main.ts`、`composition/`、`packages/shared/src/feed.ts` | feed の spec（偽 `fetch`）、重複と逆順のテスト |
| R4b | R4 の続き。`latest.json` と星系の履歴、`Killmail` に `sequence`・`latest.json` に `addedAt` と `lastSequence` を追加。**同じ毎分のユースケース内で、前回の履歴書き出しから 1 時間経過していたら履歴書き出しと `latest.json` トリムを実行**（1 時間ごとの別タイマーは作らない）。`latest.json` は `Cache-Control: no-cache, no-store`、履歴は `max-age=1200`（どちらも gzip） | `handler/killmail-files.routes.ts`、Feed 書き込みポート、`vite.config.ts` と `playwright.config.ts` の proxy | ファイルスキーマ spec、セッションなしで 401、`openapi-files.yaml` との 1 対 1、履歴書き出し＆トリムの冪等性・`addedAt` 基準・すき間なし式・`CacheControl` + gzip の検証 |
| R5 | A3 の画面側。System の欄を `latest.json` と `history.json` に切り替え、味方の判定を画面に移す。`characters/{id}`、`contact-lists`、`alliances` の API を足し、`sovereignties` は主権の持ち主だけにする。旧 `/api/diplomacy/sovereignty/holder` と `/api/activity/kills` を削除 | web の `use-system-activity` と System の欄、`diplomacy` API。削除: `get-system-kills.usecase`、`zkillboard-system-kills.client`、`system-kill-list*` | `get-system-kills` の決まりを移した spec、`standing-resolver` の spec、System 欄の E2E |
| R6 | A4 の地図と Feed。`latest.json` から画面で計算する（まだ定期取得）。R6a: `get-recent-kills` の組み立てを `packages/domain` へ。R6b: 画面を切り替え、旧 `/api/activity/recent-kills` を削除 | `get-recent-kills.usecase.ts`、web の `use-kill-reports`・`use-map-reports`、`system-activities` の直近キル数 | 移した関数の spec、web の spec、Feed の E2E |
| R7 | ギャングの判定を画面に移し、**ローカル分析（Capsuleers）の機能を落とす**。旧 `/api/threats/gangs` と `/api/local/analyze`（およびローカル分析の画面・メニュー・関連ドメイン/クライアント）を削除。Intel の名前解決用に `GET /api/v1/characters?name=` を追加 | `get-active-gangs.usecase`、web の `use-gangs`、Capsuleers 画面とメニュー、local/pilot の不要コード削除 | `gang-detector` の spec、キャラクター名前解決の spec、地図・ヘッダーの E2E |
| R8 | A6。Intel の解釈を画面で行う。R8a: 解釈を `packages/domain` へ。R8b: web の `IntelApi` ポートを画面内実装に差し替え（名前解決は `characters?name=`）。`ships.json` を静的ファイルとして配る。R8c: 旧 `/api/ingest/events` と `/api/intel/reports`、server の ingestion / intel を削除 | `intel-interpreter.service`、`receive-intel.usecase`、web の `send-intel-logs.usecase`・`intel-api.client`、`vite.config.ts`。削除: server の ingestion と intel | 解釈と続き行の spec、ログ読み方の spec、敵の知らせの E2E、行や発言が外に出ない spec |
| R9 | A4 の WebSocket（S1 の後）。定期取得をやめる。`GET /api/v1/sessions/current` の応答に `eventStream`（WebSocket URL と期限）を足し、プロセス内イベントから配信。画面で重複・順序を吸収し、`sequence` の抜けで `latest.json` を取り直す（`?fresh=` は不要）。無通信切断は再接続に任せる（`feed.status` は作らない） | server の WebSocket 入口と `realtime` ポート、`sessions/current`、web の `use-kill-reports`、`vite.config.ts` の proxy | 順序ずれ・番号の欠け・再試行上限・重複/逆順/遅延で音が鳴らない spec、再接続と 401 の spec、`asyncapi.yaml` 適合 spec、E2E |
| R10 | A5。現在地を Local のログの移動の行から取る。ファイル名末尾のキャラクター ID でログイン中キャラを自動判別。ESI は 5 分ごとと手動で、敵の通知はオフ | web の `chat-log.service`（Local は移動の行だけ・キャラ ID 照合）、`use-player-location`、`use-enemy-alerts`、ADR 0026 | 移動の行だけを取り他を捨てる spec、複数キャラファイルから該当 ID を選ぶ spec、ログなし・権限なし表示の E2E |
| R11 | A7。セッションの条件付き更新とトークン暗号化ポートの整備（ESI の永続キャッシュは作らない） | `esi-token.usecase`、`session-repository.port` | メモリと SQLite で同じ契約テスト、2 つの更新が重なる spec |

R11 の後、B1〜B6 に進みます（B1 の手作業はいつでも始められます）。

### R4 の注意

- **名前の付与が先:** Feed が名前・略称・船のグループをファイルに入れる。今の `EntityNameSource`、`TickerSource`、`ShipGroupSource` は画面がファイルに切り替わる R5・R6 の後に消す。
- **ファイルの場所と排他ロック:** 手元の Feed のファイルは `~/.yomawari/r2z2-feed.sqlite`（と `.lock`。[ADR 0014](../adr/0014-killmail-feed.md)）の状態に持ち、server が仕様書と同じ形で返す。
- **ファイルの配信:** Hono の別の表（`killmail-files.routes.ts`）で `/killmails/v1/latest.json` と `/killmails/v1/systems/:systemId{[0-9]+}/history.json` を返し、仕様書どおりの `Cache-Control`（`latest.json` は `no-cache, no-store`、履歴は `max-age=1200` + `ETag`）を付ける。Vite と Playwright の proxy に `/killmails` を足す。
- **ファイルの許可:** クラウドではログイン callback と `GET /api/v1/sessions/current` が署名付き Cookie を発行する（専用エンドポイントは作らない）。手元では何もしない（server がファイル要求ごとにセッションを確認して 401）。

## R1 の対応表（今から新しいパスと本文へ）

パスはドメインモデルの名前です。**R5〜R8 で消える API は R1 でリネームせず、そのまま残して該当ステップで削除します。**

**R5・R6 の形:** `sovereignties` と `system-activities` の仕様書の本文は R5・R6 の後の形です。R1d までは今の形のまま返し、本文は R5・R6 で替えます。

| 今 | R1a の後 | R1d で変わる本文と状態コード（ほかの手順は右） |
|---|---|---|
| `GET /api/auth/me` | `GET /api/v1/sessions/current` | `{loginAvailable, session, eventStream}` に（`eventStream` は R9 で追加。クラウドでは署名付き Cookie も発行）。未ログインでも 200 |
| `POST /api/auth/logout` | `DELETE /api/v1/sessions/current` | 本文なしの 204（未ログインでも） |
| `GET /api/auth/login`、`GET /api/auth/callback` | そのまま | |
| `GET /api/health` | そのまま | `version` を足す |
| `GET`・`PUT /api/settings` | `.../characters/{characterId}/settings` | 本文は同じ。別のキャラクターは 403 |
| `GET`・`PUT /api/jump-bridges` | `.../characters/{characterId}/jump-bridges` | 応答 `bridges` の項目を `{from, to, kind}`（ID だけ）に |
| `GET /api/systems/search?q=` | `GET /api/v1/systems?name=` | 問い合わせ `q` を `name` に。応答 `systems` を `systemMatches` に |
| `GET /api/map/neighborhood?system=&jumps=&jumpBridges=` | `GET /api/v1/systems/{systemId}/neighborhood?jumps=&jumpBridges=` | `system` はパスに。既定は変えない |
| `GET /api/activity/systems` | `GET /api/v1/system-activities` | 応答を `{systemActivities}` に。直近キルの数は R6 でなくす |
| `GET /api/diplomacy/sovereignty` | `GET /api/v1/sovereignties` | R5 で `{sovereignties: [{systemId, allianceId, corporationId, factionId}]}` に |
| `GET /api/location` | `GET /api/v1/characters/{characterId}/location` | `{systemId}` に。`scopeMissing` は 403（`reason: scopeMissing`） |
| `GET /api/game/online?characterId=` | `GET /api/v1/characters/{characterId}/online-status` | `characterId` はパスに。応答は同じ |
| `POST /api/game/waypoint` | `POST /api/v1/characters/{characterId}/waypoints` | 本文から `characterId` をなくす。202（`sent` / `unknown`）、`scopeMissing` は 403 |
| `POST /api/game/information` | `POST /api/v1/characters/{characterId}/information-windows` | 同上 |
| `GET /api/diplomacy/sovereignty/holder?systemId=` | **そのまま**（`x-legacy: R5`） | R5 で削除 |
| `GET /api/activity/kills?systemId=` | **そのまま**（`x-legacy: R5`） | R5 で `/killmails/v1/systems/{systemId}/history.json` に替え削除 |
| `GET /api/activity/recent-kills?minutes=` | **そのまま**（`x-legacy: R6`） | R6 で `/killmails/v1/latest.json` に替え削除 |
| `GET /api/threats/gangs` | **そのまま**（`x-legacy: R7`） | R7 で削除 |
| `POST /api/local/analyze` | **そのまま**（`x-legacy: R7`） | R7 でローカル分析の廃止に伴い削除 |
| `POST /api/ingest/events` | **そのまま**（`x-legacy: R8`） | R8 で削除 |
| `GET /api/intel/reports?minutes=` | **そのまま**（`x-legacy: R8`） | R8 で削除 |
| （新）`GET /api/v1/characters/{id}`、`.../contact-lists`、`GET /api/v1/alliances` | | R5 |
| （新）`GET /api/v1/characters?name=` | | R7（Intel の名前解決用） |

## WebSocket のメッセージの名前

ドメインイベントの名前からつけます（[asyncapi.yaml](asyncapi.yaml)）。

| 今のドメインイベント | メッセージの `type` |
|---|---|
| `KillObserved`（R4 で `KillmailObserved` に） | `killmail.observed` |

## 仕様書の同期と、用語の質問

仕様書（`openapi.yaml`、`openapi-files.yaml`、`asyncapi.yaml`）と TypeScript の型はそれぞれ手で保守し（生成しない）、ずれは CI の検査で止めます（[ADR 0027](../adr/0027-wire-schemas-follow-the-domain.md)、[ADR 0028](../adr/0028-rest-api-defined-by-the-spec.md)）。**R1b が入るまでは、手で合わせます。**

### 用語の質問（利用者に決めてほしい）

1. **キル と キルメール**: 仮: 資源は `killmails`、メッセージは `killmail.observed`、イベントは `KillmailObserved`。
2. **Ansiblex と `jump-bridges`**: 仮: パスは `jump-bridges`。
3. **ゲームへの命令**: 仮: `waypoints`、`information-windows`、`online-status`。
4. **Feed**: 用語集の「一覧 = `Feed`」は画面の一覧で、サービスの Feed と同じ語。画面の一覧を別の語にするか。
5. **同盟の名前と略称**（`Alliance`）: ドメインにない。概念として足してよいか。
6. **ほかにドメインにない概念**: `Coverage`、`OnlineStatus`、`KillmailNames`、`PlayerLocation`、`EventStream`。
7. **`SessionState`**: ドメインにない。仮: `{ loginAvailable, session, eventStream }`。
