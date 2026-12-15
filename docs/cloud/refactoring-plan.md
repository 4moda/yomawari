# クラウド化の前のリファクタリング

利用者の指定（2026-12-15）: 先に設計し、次に今のアプリをリファクタリングしてから、クラウドの作業（#178〜#183）を始めます。最終形は [architecture.md](architecture.md)。

## 守ること

- 1つの手順は1つのプルリクエスト（目安は 1,000 行まで。大きければ分ける）。**どの手順の後も、手元のアプリは使えます。** 動きが変わるのは、表に書いた所（ログイン必須、星系の履歴、敵の通知の条件など）だけです。
- 置き換えは「移す、使う側を切り替える、古いものを消す」の順。切り替える前に、新旧が同じ入力で同じ答えになる spec を置きます。
- 毎回 `yarn check` と `yarn e2e`。見た目を変えない手順では、スクリーンショットが変わらないことを確かめます。
- `docs/domain/` と [../architecture.md](../architecture.md) は、その手順のプルリクエストで直します。

## 順番

`/v1` と資源の名前（R1a、R1b）、ログイン必須とドメインの移動（R2、R3）、A2 #173（R4）、A3 #174（R4、R5）、A4 #171 の表示の計算（R6、R7）、A6 #176（R8）、A4 の WebSocket（R9）、A5 #175（R10）、A7 #177（R11）。

- `/v1` と資源の名前は、利用者の指定で最初です。
- A4 は2つに分けます。ギャングは今 server が本人の Intel を使って作るので、**計算を画面に移してから**（R7）、Intel を画面に移します（R8）。逆にすると、途中でギャングから Intel が抜けます。
- A7 は最後です。前の手順で、メモリの状態の多く（キル、Intel、星系の一覧）がなくなるためです。
- #48（Ansiblex の取り込み）と #32（複数キャラクター）は、この後にします。

## 先に確かめること

捨てるスタックと小さなスクリプトで確かめ、結果をこの文書と ADR に書き戻します。

| # | 確かめること | いつまでに | だめだった時 |
|---|---|---|---|
| S1 | WebSocket の `$connect` が、SigV4 の署名付き URL（クエリ）を受け、期限（5分）を守るか | R9 に入る前（R9 のチケットの形は、どちらでも変わらない） | `$connect` の Lambda が、署名付きの短いチケットをクエリで確かめる（手元と同じ形） |
| S2 | Lambda から R2Z2 を読んで、403 と 429 が出るか（dev の Feed を普通に動かして測る） | B4 の前 | 読む関数だけを dual-stack の VPC に分ける（[architecture.md](architecture.md#feed-の送信元-ip未解決の危険)） |
| S3 | EVE のアプリ1つに、戻り先 URL を複数登録できるか | B1 | アプリを配信ごとに分ける（もう決定済み） |
| S4 | 仕様書（OpenAPI 3.0.3）から作った定義を、使い捨ての API Gateway に読み込み、Lambda プロキシで呼ぶ。知らない `x-` の項目、パスのパラメーター、API キーの要求、`OPTIONS` と CORS の扱い、読み込みの警告と大きさの上限を見る | B2 の前 | 手順で、より多くのものを外す。読み込めない所は、仕様書の書き方を直す |

## 順番の表

| # | 手順 | 変える所 | 守るテスト |
|---|---|---|---|
| R1a | パスを `/api/v1/` と、ドメインの名前（下の対応表）にする。仕様書の linter（Spectral。`spectral:oas` と `spectral:asyncapi`）と、YAML が読めること・2つの仕様書の同名のスキーマが等しいことを確かめるテストを `yarn check` に足す。**仕様書と Hono のルーティングの表を、両方向で1対1に確かめる検査**を足し、マージの条件にする（メソッドと、`:id` を `{id}` にならしたパス、返す状態コード。ルーティングの表の各行に `responses` を足し、アプリの登録と検査が同じ表を読む。既存のハンドラの spec は、返した状態コードが行に入っていることを確かめる。[ADR 0028](../adr/0028-rest-api-defined-by-the-spec.md)）（[ADR 0027](../adr/0027-wire-schemas-follow-the-domain.md)。型の生成はしない）。今の本文の型の形を `components/schemas` に書く（TypeScript の型は手で保守する） | `packages/shared/src/*.ts` のパスの定数、`handler/api.routes.ts`、web の API クライアント、`apps/web/e2e/` のモックのパス。devDependency に `@stoplight/spectral-cli`、`yaml` | `api.routes`・`http.handler`・`composition-root` の spec、web の API クライアントの spec、E2E、パスの一致の spec、linter |
| R1b | HTTP の意味を仕様書に合わせる: ログアウトは `DELETE`（204）、位置の権限なしは 403、命令は 202、`Cache-Control` と `ETag`、503 の `Retry-After`、持ち主のパスの `characterId` が違えば 403 | `handler/*.controller.ts` と `*.routes.ts`、`http.handler.ts`、web のクライアント | 各操作の状態コードとヘッダーの spec、E2E |
| R2 | 全部の API にログインを求める（ルーティングの表の各行に `public` か `session`）。手元も同じにし、E2E 用に偽の SSO を置く | `handler/api.routes.ts`、`composition-root.ts`、E2E の起動の入口、ログイン前の画面 | 表の全行の 401 の spec、ログイン前の画面の E2E |
| R3 | 依存のないドメインを `packages/domain` に移す（中身は変えない） | server の `domain/` と `shared-kernel/`、`.dependency-cruiser.cjs`、`.ls-lint.yml`、tsconfig | 移した spec がそのまま通ること、境界の検査 |
| R4 | A2 と A3 の Feed 側。読み取りを「1回分」のユースケースにし、状態・イベント・出力をポートにする。ドメインイベント `KillObserved` を `KillmailObserved` にし（用語集を直す）、手元は `main.ts` が繰り返し呼び、`var/feed/` に書いて `/killmails/v1/*` で返す。今の地図は、プロセス内のイベントをメモリに受ける。R4a（分離とイベント）と R4b（ファイル）に分ける | `zkillboard-feed.client.ts`（R2Z2 を読む所と、位置・規則を分ける）、`r2z2-state.repository.ts`、`killmail-source.port.ts`、`main.ts`、`composition/`、`packages/shared/src/feed.ts`、`POST /api/v1/file-grants` | 今の feed の spec（偽の `fetch`。zKillboard に触れない）、重複と逆順を与えるテスト、ファイルがスキーマに合う spec、セッションなしで 401 |
| R5 | A3 の画面側。System の欄を星系のファイルに切り替え、味方の判定を画面に移す。「もっと見る」と集め始めた日。`characters/{id}`、`contact-lists`、`alliances` の API を足し、`sovereignties` は主権の持ち主だけにする。その後、星系の一覧を消す | web の `use-system-activity` と System の欄、`diplomacy` の API。消す: `get-system-kills.usecase`、`zkillboard-system-kills.client`、`system-kill-list*` | `get-system-kills` の決まり（ポッドのまとめ、重複、並び）を移した先の spec、`standing-resolver` の spec、System の欄の E2E |
| R6 | A4 の地図と Feed。キルメールのファイルから画面で計算する（まだ定期取得）。R6a: `get-recent-kills` の組み立てを `packages/domain` の関数に移す。R6b: 画面を切り替え、`recent-kills` を消す | `get-recent-kills.usecase.ts`、web の `use-kill-reports`・`use-map-reports`、`system-activities` の直近キルの数 | 移した関数の spec（今の usecase の spec）、web の spec、Feed の E2E |
| R7 | ギャングとローカルの判定を画面に移す。`local/analyze` を、`characters?name=`（50 人まで）と `combat-records` に分ける | `get-active-gangs.usecase`、`analyze-local.usecase`、`lookup-local-pilots.usecase`、web の `use-gangs`・Capsuleers | `gang-detector`・`gang-matcher`・`local-analyzer` の spec（移すだけ）、50 人を超える貼り付けの spec、Capsuleers の E2E |
| R8 | A6。Intel の解釈を画面で行う。R8a: 解釈を `packages/domain` へ。R8b: web の `IntelApi` ポートを画面の中の実装に差し替える（名前は `characters?name=` で server に聞く）。R8c: 取り込みと Intel の API を消す | `intel-interpreter.service`、`receive-intel.usecase` の続きの行の決まり、web の `send-intel-logs.usecase`・`intel-api.client`。消す: server の ingestion と intel | 解釈と続きの行の spec（移す）、ログの読み方の spec、敵の知らせの E2E、行や発言が外に出ないことを確かめる spec |
| R9 | A4 の WebSocket（S1 の後）。定期取得をやめる。`POST /api/v1/event-tickets`、プロセス内のイベントからの配信、`feed.status`、画面で重複と順序を吸収する | server の WebSocket の入口と `realtime` のポート、web の新しいポートと `use-kill-reports`、`vite.config.ts` の proxy | 重複・逆順・遅れたキルメールで音が鳴らない spec、再接続と 401 の spec（#153 の表示）、メッセージが `asyncapi.yaml` に合う spec、E2E |
| R10 | A5。現在地を Local のログの移動の行から取る。ESI は5分ごとと手動で、敵の通知はオフ | web の `chat-log.service`（Local は移動の行だけ）、`use-player-location`、`use-enemy-alerts`、ADR 0026 | 移動の行だけを取り、ほかの行を捨てる spec（作り物の例文）、ログなし・権限なしの表示の E2E |
| R11 | A7。残るメモリの状態をポートの後ろへ。セッションの更新は条件付き、トークンの暗号化のポート、ESI のキャッシュは2段（メモリと保存） | `esi-token.usecase`、`session-repository.port`、ESI の各クライアントのキャッシュ、`esi-pilot.client` | 同じ契約テストをメモリと SQLite に流す（後で DynamoDB）、2つの取り直しが重なる spec |

R11 の後、B1〜B6 に進みます（B1 の手作業は、いつでも始められます）。

## R1 の対応表（今のパスから新しいパスへ）

パスはドメインモデルの名前です（`SolarSystem` は `systems`、`Settings` は持ち主 `characters/{characterId}` の下の `settings` など）。`{characterId}` はログインしたキャラクターで、画面はセッションから知ります。

| 今 | R1a の後 | 後の手順 |
|---|---|---|
| `GET /api/auth/me` | `GET /api/v1/sessions/current`（ログインしていなければ 401） | `loginAvailable` の置き場所は未定（質問 1） |
| `POST /api/auth/logout` | `DELETE /api/v1/sessions/current`（R1b で 204） | |
| `GET /api/auth/login`、`GET /api/auth/callback` | そのまま（版を付けない） | |
| `GET /api/health` | そのまま | |
| `GET`・`PUT /api/settings` | `GET`・`PUT /api/v1/characters/{characterId}/settings` | |
| `GET`・`PUT /api/jump-bridges` | `GET`・`PUT /api/v1/characters/{characterId}/jump-bridges` | |
| `GET /api/systems/search?q=` | `GET /api/v1/systems?name=` | |
| `GET /api/map/neighborhood?system=&jumps=&jumpBridges=` | `GET /api/v1/systems/{systemId}/neighborhood?jumps=&jumpBridges=` | |
| `GET /api/activity/systems` | `GET /api/v1/system-activities` | R6 で直近キルの数をなくす |
| `GET /api/diplomacy/sovereignty` | `GET /api/v1/sovereignties` | R5 で持ち主だけにする |
| `GET /api/diplomacy/sovereignty/holder?systemId=` | （R5 まで）`GET /api/v1/sovereignties/holders?systemId=` | R5 で `sovereignties` と `alliances?id=` に替える |
| `GET /api/location` | `GET /api/v1/characters/{characterId}/location` | R1b で権限なしを 403 に |
| `GET /api/game/online?characterId=` | `GET /api/v1/characters/{characterId}/online-status` | |
| `POST /api/game/waypoint`（本文に `characterId`） | `POST /api/v1/characters/{characterId}/waypoints` | R1b で 202 |
| `POST /api/game/information`（本文に `characterId`） | `POST /api/v1/characters/{characterId}/information-windows` | R1b で 202 |
| `GET /api/activity/kills?systemId=` | （R5 まで）`GET /api/v1/systems/{systemId}/killmails` | R5 で `/killmails/v1/systems/{systemId}.json` に替え、API を消す |
| `GET /api/activity/recent-kills?minutes=` | （R6 まで）`GET /api/v1/killmails?minutes=` | R6 で `/killmails/v1/recent.json` に替え、API を消す |
| `GET /api/threats/gangs` | （R7 まで）`GET /api/v1/gangs` | R7 で消す |
| `POST /api/local/analyze` | （R7 まで）`POST /api/v1/local-snapshots` | R7 で `characters?name=` と `combat-records` に替え、消す |
| `POST /api/ingest/events` | （R8 まで）`POST /api/v1/log-lines` | R8 で消す |
| `GET /api/intel/reports?minutes=` | （R8 まで）`GET /api/v1/intel-reports?minutes=` | R8 で消す |
| （新）`GET /api/v1/characters?name=`、`GET /api/v1/characters/{id}`、`.../contact-lists`、`GET /api/v1/combat-records`、`GET /api/v1/alliances`、`GET /api/v1/corporations` | | R5、R7 |
| （新）`POST /api/v1/file-grants`、`POST /api/v1/event-tickets` | | R4、R9 |

## WebSocket のメッセージの名前

ドメインイベントの名前からつけます（[asyncapi.yaml](asyncapi.yaml)）。

| 今のドメインイベント | メッセージの `type` |
|---|---|
| `KillObserved`（R4 で `KillmailObserved` に） | `killmail.observed` |
| （Feed の読み取りの状態。ドメインイベントはない） | `feed.status`（質問 5） |

## 仕様書の同期と、用語の質問

仕様書と TypeScript の型は、それぞれ手で保守し（生成しない）、ずれは CI の検査で止めます（[ADR 0027](../adr/0027-wire-schemas-follow-the-domain.md)）。`openapi.yaml` と `asyncapi.yaml` は互いを参照せず、重なるスキーマは両方に書くので、**同名のスキーマが等しいことを確かめるテスト**が R1a で入るまで、手で合わせます。

### 用語の質問（利用者に決めてほしい）

ドメインの用語が足りない、または画面の言葉と合わない所です。仮の名前で仕様書を書いています。

1. **`loginAvailable`（SSO の設定がない時に、ログインを使えないと示す）**: 今は `me` が返す。全部ログイン必須で `sessions/current` が 401 になるので、置き場所がなくなる。案: `/api/health` に `login: available | unavailable` を足す。
2. **キル と キルメール**: 用語集は `Killmail` の「キルメール」と、画面と一覧の「キル」（`KillRecord`、`GetRecentKills`）が混ざる。仮: 資源は `killmails`、メッセージは `killmail.observed`、イベントは `KillmailObserved`（今の `KillObserved` を直す）。
3. **Ansiblex と `jump-bridges`**: 用語集は両方を載せ、コードは `JumpBridgeSet`。仮: パスは `jump-bridges`。
4. **ゲームへの命令**（目的地、経由地、情報の窓）: 用語集にない。仮: `waypoints`（モードは `destination` と `waypoint`。命令の種類と同じ語）、`information-windows`。ゲームの「オンライン」も仮に `online-status`。
5. **Feed**: 用語集の「一覧 = `Feed`」は画面の一覧で、サービスの Feed と同じ語。仮: メッセージは `feed.status`。画面の一覧を別の語（例: 報告の一覧）にするか。
6. **WebSocket の接続と、ファイルの許可**: 用語集にない。仮: `event-tickets`、`file-grants`。
7. **ローカルの分析・ギャング・Intel のログ行・報告の資源名**（R1a の仮の名前。R7、R8 で消えるので、名前の議論は不要か）。
8. **軍団と同盟の名前と略称**（`Corporation`、`Alliance`）: ドメインにない（`PilotProfile` は ID だけ）。概念として足してよいか。
9. **ほかにドメインにない概念**: `Coverage`（Feed の読み取りの範囲）、`OnlineStatus`、`KillmailNames`、`PlayerLocation`（用語集にだけある）。
