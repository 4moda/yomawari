# クラウド化の前のリファクタリング

利用者の指定（2026-12-15）: 先に設計し、次に今のアプリをリファクタリングしてから、クラウドの作業（#178〜#183）を始めます。最終形は [architecture.md](architecture.md)。

## 守ること

- **例外（R2 の後）:** R2 の後、手元のアプリも EVE SSO の設定（CCP のアプリの ID）が要ります。CCP のアプリを持たない人は、R2 の後は画面の中を使えません（「SSO の設定がありません」の画面まで。テストは偽の SSO で動く）。これは[ADR 0024](../adr/0024-cloud-auth.md)で、利用者が決めたことです。
- 1つの手順は1つのプルリクエスト（目安は 1,000 行まで。大きければ分ける）。**どの手順の後も、手元のアプリは使えます。** 動きが変わるのは、表に書いた所（ログイン必須、星系の履歴、敵の通知の条件など）だけです。
- 置き換えは「移す、使う側を切り替える、古いものを消す」の順。切り替える前に、新旧が同じ入力で同じ答えになる spec を置きます。
- 毎回 `yarn check` と `yarn e2e`。見た目を変えない手順では、スクリーンショットが変わらないことを確かめます。
- `docs/domain/` と [../architecture.md](../architecture.md) は、その手順のプルリクエストで直します。
- この表の手順ごとのイシューは、設計の PR がマージされた後に作ります（1手順に1つ。ロードマップのイシューの列は、それまで空です）。

## 順番

`/v1` と資源の名前と仕様書の検査（R1a〜R1d）、ログイン必須とドメインの移動（R2、R3）、A2 #173（R4）、A3 #174（R4、R5）、A4 #171 の表示の計算（R6、R7）、A6 #176（R8）、A4 の WebSocket（R9）、A5 #175（R10）、A7 #177（R11）。

- `/v1` と資源の名前は、利用者の指定で最初です。
- A4 は2つに分けます。ギャングは今 server が本人の Intel を使って作るので、**計算を画面に移してから**（R7）、Intel を画面に移します（R8）。逆にすると、途中でギャングから Intel が抜けます。
- A7 は最後です。前の手順で、メモリの状態の多く（キル、Intel、星系の一覧）がなくなるためです。
- #48（Ansiblex の取り込み）と #32（複数キャラクター）は、この後にします。

## 先に確かめること

捨てるスタックと小さなスクリプトで確かめ、結果をこの文書と ADR に書き戻します。

| # | 確かめること | いつまでに | だめだった時 |
|---|---|---|---|
| S1 | WebSocket の `$connect` が、SigV4 の署名付き URL（クエリ）を受け、期限（5分）を守るか。ステージの後ろのパスと `v` のクエリが通るか | R9 に入る前 | `$connect` の Lambda が、署名付きの短いチケットをクエリで確かめる（手元と同じ形） |
| S2 | **使い捨てのスタックの Lambda から R2Z2 を、Feed と同じ規則で読む試験。** [ADR 0014](../adr/0014-killmail-feed.md) の規則（毎秒 2 回まで、404 の後は 12 秒待って倍々、404 は毎分 6 回まで、`sequence.json` は 5 分に 1 回、403・429 は 1 時間止める。R2Z2 側の上限は、毎秒 15 回、404 が 1 分に 50 回、`sequence.json` が 1 分に 10 回、404 の後は 6 秒）を守り、毎分起動を **7 日間、時間帯を変えて**続ける。送信元 IP も記録する（変わるか）。あわせて、`latest.json` の大きさ（gzip。1〜2 時間分）、1時間のキル数、1時間に新しいキルのあった星系の数も測る（ファイルを分けるか、書き込みの数を決める尺度） | B4 の前 | 成功の条件: 7 日間に 403 と 429 が 0 回。1回でも出たら、読む関数を dual-stack の VPC（IPv6）に分けた版で同じ試験をやり直す。両方だめなら固定 IP（NAT インスタンスなど）を検討する。B4 の dev の Feed で、観察を続ける |
| S3 | EVE のアプリ1つに、戻り先 URL を複数登録できるか | B1 | アプリを配信ごとに分ける（もう決定済み） |
| S4 | 仕様書（OpenAPI 3.0.3）から作った定義を、使い捨ての API Gateway に読み込み、Lambda プロキシで呼ぶ。知らない `x-` の項目、パスのパラメーター、API キーの要求、`OPTIONS` と CORS の扱い、読み込みの警告と大きさの上限を見る | B2 の前 | 手順で、より多くのものを外す。読み込めない所は、仕様書の書き方を直す |

## 手順の表

| # | 手順 | 変える所 | 守るテスト |
|---|---|---|---|
| R1a | パスを `/api/v1/` と、ドメインの名前（下の対応表）にする。本文は変えない（名前と問い合わせの名前だけ。**例外: ログアウトは `DELETE /api/v1/sessions/current` になるので、メソッドの型 `ApiRoute.method` に `DELETE` を足す**）。**`ApiRequest` にパスのパラメーターを足し、Hono の登録は表から行う**（`:id` の形）。ここで、パスにパラメーターを持つ新しいパスが使える | `packages/shared/src/*.ts` のパスの定数、`handler/api.routes.ts`、`http.handler.ts`、`ApiRequest`、web の API クライアント、`apps/web/e2e/` のモックのパス | `api.routes`・`http.handler`・`composition-root` の spec、web の API クライアントの spec、E2E |
| R1b | 仕様書の検査（`yarn check` に足す）。Spectral（`spectral:oas`、`spectral:asyncapi`。設定 `.spectral.yaml` で、`info-contact`、`operation-tags`、`operation-operationId`、`operation-description`、AsyncAPI の連絡先・ライセンス・タグ・説明の規則を切る）と、**OpenAPI のスキーマの検証**（`@seriousme/openapi-schema-validator`。YAML の書き間違いは、Spectral だけでは見逃しうる）と、YAML が読めること・`$ref` の行き先があること・すべてのスキーマに `x-group` があること・`openapi.yaml` のパスがすべて `/api/` で始まること・3つの仕様書で同名のスキーマが等しいこと（書き方の差をならす） | `package.json`（devDependency に `@stoplight/spectral-cli`、`@seriousme/openapi-schema-validator`、`yaml`）、`.spectral.yaml`、検査の spec | 検査自体 |
| R1c | ルーティングの表を、アプリと検査が同じものを読む形にする。アプリと検査が同じ表を読む形（R1a で入れたパスのパラメーターを使う）にした上で、**表と仕様書が、メソッドとパス（`:id` を `{id}` にならす）で、両方向に1対1**であることを確かめる検査を足す。`openapi.yaml`（`/api/` の表）に対する検査と、`openapi-files.yaml`（`/killmails/` の別の表。R4 で作る）に対する検査の2つ。`x-planned` は表に行がないので除き、`x-legacy` は入れ、`x-cloud-only`（`POST /api/v1/file-grants` など。`openapi.yaml` にある）は除く。状態コードはまだ比べない | `handler/api.routes.ts`、`http.handler.ts` | 検査自体、既存の spec |
| R1d | HTTP の意味と、本文の形を、仕様書に合わせる（下の表）。ルーティングの表の各行に `responses` を足し、**状態コードも両方向で比べる検査**を入れる（`x-legacy` の操作と `x-cloud-only` の状態コードは除く）。ハンドラの spec が、返した状態コードが行に入っていることを確かめる。`/api/health` に `version` | `handler/*.controller.ts` と `*.routes.ts`、`http.handler.ts`、`packages/shared` の型、web のクライアント | 各操作の状態コードとヘッダーの spec、E2E |
| R2 | 全部の API にログインを求める（ルーティングの表の各行に `public` か `session`）。手元も同じにし、E2E 用に偽の SSO を置く。SSO の設定がなくても、`GET /api/v1/sessions/current` は `loginAvailable: false` を返し、画面は「SSO の設定がありません」を出す（手元の起動は壊れない） | `handler/api.routes.ts`、`composition-root.ts`、E2E の起動の入口、ログイン前の画面 | 表の全行の 401 の spec、ログイン前の画面の E2E、SSO なしの起動の spec |
| R3 | 依存のないドメインを `packages/domain` に移す（中身は変えない。[ADR 0029](../adr/0029-shared-domain-package.md)）。**両方の仕様書の `x-domain` のパスを直す**（検査が、指すファイルの有無を確かめる） | server の `domain/` と `shared-kernel/`、`.dependency-cruiser.cjs`、`.ls-lint.yml`、tsconfig、仕様書の `x-domain` | 移した spec がそのまま通ること、境界の検査、`x-domain` の検査 |
| R4a | A2 と A3 の Feed 側。読み取りを「1回分」のユースケースにし、状態・イベント・出力をポートにする。ドメインイベント `KillObserved` を `KillmailObserved` にし（用語集を直す）、手元は `main.ts` が繰り返し呼ぶ。**範囲の注意は下の「R4 の注意」**。ここは R4a: 分離とイベント（ファイルは作らない）。 | `zkillboard-feed.client.ts`（R2Z2 を読む所と、位置・規則を分ける）、`r2z2-state.repository.ts`、`killmail-source.port.ts`、`main.ts`、`composition/`、`packages/shared/src/feed.ts` | 今の feed の spec（偽の `fetch`。zKillboard に触れない）、重複と逆順を与えるテスト。大きさの目安: 差分 600 行前後（推定。越えるなら、イベントの名前の変更を別にする） |
| R4b | R4 の続き。`latest.json`、星系の履歴、1時間ごとのジョブ。`Killmail` に R2Z2 の番号 `sequence` を足し、`latest.json` の各項目に `addedAt`、本体に `lastSequence` を持たせる。ジョブは、同じ関数を毎時 5 分に Scheduler が `history` の入力で起動する（手元は同じプロセスのタイマー）。毎分の回は、ジョブの実行中は飛ばす（R2Z2 の位置は残るので、次の回で追いつく）。ジョブは中断しても続きから、同じ結果になる（冪等） | `handler/killmail-files.routes.ts`（新しい表）、Feed の書き込みのポート、ジョブのユースケース、`vite.config.ts` と `playwright.config.ts` の proxy | ファイルがスキーマに合う spec、セッションなしで 401、`openapi-files.yaml` との1対1、ジョブが `latest.json` の全部を履歴に写し（重複なし、新しい 100 件以上）、その後 `addedAt` が 1 時間より前のものだけを取り除くこと、遅れて来たキルが 1 時間は残ること、毎分の回が時計で切らないこと、ジョブが止まっても何も失わないこと、同じ `id` の再公開で `sequence` が最大の1件だけ残ること、すき間なしの式（**`2 × 履歴の max-age + ジョブの遅れ < 1 時間`**。定数から）、Feed の S3 への `PutObject` が必ず `CacheControl` と gzip の `Content-Encoding` を付けること、`Cache-Control` の値（`latest.json` は `max-age=60`、履歴は `max-age=1200`）。大きさの目安: 差分 900 行前後（推定。越えるなら、履歴のジョブを別にする） |
| R5 | A3 の画面側。System の欄を、`latest.json`（新しい分）と星系の履歴（古い分）に切り替え、味方の判定を画面に移す。「もっと見る」と集め始めた日。`characters/{id}`、`contact-lists`、`alliances` の API を足し、`sovereignties` は主権の持ち主だけにする。その後、星系の一覧を消す | web の `use-system-activity` と System の欄、`diplomacy` の API。消す: `get-system-kills.usecase`、`zkillboard-system-kills.client`、`system-kill-list*` | `get-system-kills` の決まり（ポッドのまとめ、重複、並び）を移した先の spec、`standing-resolver` の spec、System の欄の E2E |
| R6 | A4 の地図と Feed。`latest.json` から画面で計算する（まだ定期取得。抜けの検出と取り直しは R9）。R6a: `get-recent-kills` の組み立てを `packages/domain` の関数に移す。R6b: 画面を切り替え、`recent-kills` を消す | `get-recent-kills.usecase.ts`、web の `use-kill-reports`・`use-map-reports`、`system-activities` の直近キルの数 | 移した関数の spec（今の usecase の spec）、web の spec、Feed の E2E |
| R7 | ギャングとローカルの判定を画面に移す。`local/analyze` を、`characters?name=`（50 人まで）、`corporations`、`combat-records` に分ける | `get-active-gangs.usecase`、`analyze-local.usecase`、`lookup-local-pilots.usecase`、web の `use-gangs`・Capsuleers | `gang-detector`・`gang-matcher`・`local-analyzer` の spec（移すだけ）、50 人を超える貼り付けの spec、Capsuleers の E2E |
| R8 | A6。Intel の解釈を画面で行う。R8a: 解釈を `packages/domain` へ。R8b: web の `IntelApi` ポートを画面の中の実装に差し替える（名前は `characters?name=` で server に聞く）。船名の `ships.json` を、`universe.json` と同じく静的ファイルとして配る（`vite.config.ts` の複製と、server が読む今の経路）。R8c: 取り込みと Intel の API を消す | `intel-interpreter.service`、`receive-intel.usecase` の続きの行の決まり、web の `send-intel-logs.usecase`・`intel-api.client`、`vite.config.ts`。消す: server の ingestion と intel | 解釈と続きの行の spec（移す）、ログの読み方の spec、敵の知らせの E2E、行や発言が外に出ないことを確かめる spec |
| R9 | A4 の WebSocket（S1 の後）。定期取得をやめる。`POST /api/v1/event-tickets`、プロセス内のイベントからの配信、`feed.status`、画面で重複と順序を吸収し、`sequence` の抜けで、`knownLast` の規則（数秒待ち、`latest.json?fresh=` で取り直し、`lastSequence` が足りなければ 30 秒、60 秒後に再試行。上限 3 回）で取り直す | server の WebSocket の入口と `realtime` のポート、web の新しいポートと `use-kill-reports`、`vite.config.ts` の proxy | 順序のずれ（数秒待てば揃う）、番号の本当の欠け（取り直しは1回で終わる）、古い `latest.json` が返った時の再試行と上限の spec、重複・逆順・遅れたキルメールで音が鳴らない spec、再接続と 401 の spec（#153 の表示）、メッセージが `asyncapi.yaml` に合う spec、E2E |
| R10 | A5。現在地を Local のログの移動の行から取る。ESI は5分ごとと手動で、敵の通知はオフ | web の `chat-log.service`（Local は移動の行だけ）、`use-player-location`、`use-enemy-alerts`、ADR 0026 | 移動の行だけを取り、ほかの行を捨てる spec（作り物の例文）、ログなし・権限なしの表示の E2E |
| R11 | A7。残るメモリの状態をポートの後ろへ。セッションの更新は条件付き、トークンの暗号化のポート、ESI のキャッシュは2段（メモリと保存） | `esi-token.usecase`、`session-repository.port`、ESI の各クライアントのキャッシュ、`esi-pilot.client` | 同じ契約テストをメモリと SQLite に流す（後で DynamoDB）、2つの取り直しが重なる spec |

R11 の後、B1〜B6 に進みます（B1 の手作業は、いつでも始められます）。

### R4 の注意

- **名前の付与が先:** Feed が、名前・略称・船のグループをファイルに入れる。今の `EntityNameSource`、`TickerSource`、`ShipGroupSource` は、画面がファイルに切り替わる R5・R6 の後に消す（R4 で消さない）。
- **ファイルの場所と排他ロック:** 手元の Feed のファイルは、`~/.yomawari/r2z2-feed.sqlite`（と `.lock`。[ADR 0014](../adr/0014-killmail-feed.md)）の状態に持ち、server が仕様書と同じ形のファイルとして返す（クローンごとの `var/` ではない）。IP ごとの制限を守るため、読む server は1つで、`.lock` を持つ server だけが書く。ほかの server は、同じ状態を読んで返す。
- **ファイルの配信:** Hono の別の表（`killmail-files.routes.ts`）で `/killmails/v1/latest.json` と `/killmails/v1/systems/:systemId{[0-9]+}/history.json`（正規表現つきのパス）を返し、仕様書どおりの `Cache-Control` と `ETag` を付ける。Vite の dev と preview、Playwright の proxy に `/killmails` を足す。
- **ファイルの許可はクラウドだけ:** 手元に許可の手順はない。web は、小さなポート（`FileAccessPort`）を通し、手元の実装は何もしない。`POST /api/v1/file-grants` は B5 で作る（`openapi.yaml` の `x-cloud-only`。ファイルの仕様書にはない）。手元の server は、セッションがなければ 401。

## R1 の対応表（今から新しいパスと本文へ）

パスはドメインモデルの名前です。`{characterId}` はログインしたキャラクターで、画面はセッションから知ります。**R1a** はパスと問い合わせの名前だけ、**R1d** は本文と状態コードです。

**R5・R6 の形:** `sovereignties` と `system-activities` の仕様書の本文は、**R5・R6 の後の形**です。R1d までは今の形のまま返し（検査は、メソッド・パス・状態コードだけを比べる）、本文は R5・R6 で替えます（表の右の列に、その手順を書く）。

| 今 | R1a の後 | R1d で変わる本文と状態コード（ほかの手順は右） |
|---|---|---|
| `GET /api/auth/me` | `GET /api/v1/sessions/current` | `{character, loginAvailable}` は `{loginAvailable, session}` に（`session` は `{characterId, characterName, scopes, createdAt, expiresAt}` か `null`）。ログインしていなくても 200 |
| `POST /api/auth/logout` | `DELETE /api/v1/sessions/current` | 本文なしの 204（ログインしていなくても） |
| `GET /api/auth/login`、`GET /api/auth/callback` | そのまま | |
| `GET /api/health` | そのまま | `version` を足す |
| `GET`・`PUT /api/settings` | `.../characters/{characterId}/settings` | 本文は同じ。別のキャラクターは 403 |
| `GET`・`PUT /api/jump-bridges` | `.../characters/{characterId}/jump-bridges` | 応答 `bridges` の項目を `{from: {id, name, ...}, to: {...}}` から `{from, to, kind}`（ID だけ）に。名前は画面が `universe.json` で引く |
| `GET /api/systems/search?q=` | `GET /api/v1/systems?name=` | 問い合わせ `q` を `name` に。応答 `systems` を `systemMatches` に |
| `GET /api/map/neighborhood?system=&jumps=&jumpBridges=` | `GET /api/v1/systems/{systemId}/neighborhood?jumps=&jumpBridges=` | `system` はパスに。**既定は変えない**（`jumps` は 3、`jumpBridges` は true）。応答は今と同じ |
| `GET /api/activity/systems` | `GET /api/v1/system-activities` | 応答 `{systems, observedAt, recentKillsSince}` を `{systemActivities}` に（`observedAt` は項目ごと）。直近キルの数は R6 でなくす |
| `GET /api/diplomacy/sovereignty` | `GET /api/v1/sovereignties` | R5 で、`{systems: [{systemId, relation}], personalized}` を `{sovereignties: [{systemId, allianceId, corporationId, factionId}]}` に |
| `GET /api/diplomacy/sovereignty/holder?systemId=` | `GET /api/v1/sovereignties/holders?systemId=`（`x-legacy: R5`） | R5 で `sovereignties` と `alliances?id=` に |
| `GET /api/location` | `GET /api/v1/characters/{characterId}/location` | 応答 `{status: "located", systemId}` を `{systemId}` に。`{status: "scopeMissing"}` は 403（`reason: scopeMissing`）に |
| `GET /api/game/online?characterId=` | `GET /api/v1/characters/{characterId}/online-status` | `characterId` はパスに。応答は同じ |
| `POST /api/game/waypoint` | `POST /api/v1/characters/{characterId}/waypoints` | 本文から `characterId` をなくす。応答の `status` は `sent` か `unknown`（202）。`scopeMissing` は 403（`reason`） |
| `POST /api/game/information` | `POST /api/v1/characters/{characterId}/information-windows` | 同上 |
| `GET /api/activity/kills?systemId=` | `GET /api/v1/systems/{systemId}/killmails`（`x-legacy: R5`） | R5 で `/killmails/v1/systems/{systemId}/history.json` に替え、消す |
| `GET /api/activity/recent-kills?minutes=` | `GET /api/v1/killmails`（`x-legacy: R6`） | R6 で `/killmails/v1/latest.json` に替え、消す |
| `GET /api/threats/gangs` | `GET /api/v1/gangs`（`x-legacy: R7`） | R7 で消す |
| `POST /api/local/analyze` | `POST /api/v1/local-snapshots`（`x-legacy: R7`） | R7 で `characters?name=`、`corporations`、`combat-records` に替え、消す |
| `POST /api/ingest/events` | `POST /api/v1/log-lines`（`x-legacy: R8`） | R8 で消す |
| `GET /api/intel/reports?minutes=` | `GET /api/v1/intel-reports`（`x-legacy: R8`） | R8 で消す |
| （新）`GET /api/v1/characters?name=`、`.../characters/{id}`、`.../contact-lists`、`GET /api/v1/combat-records`、`GET /api/v1/alliances`、`GET /api/v1/corporations` | | R5、R7 |
| （新）`POST /api/v1/event-tickets` | | R9 |
| （新、クラウドだけ）`POST /api/v1/file-grants` | | B5（手元にはない） |

## WebSocket のメッセージの名前

ドメインイベントの名前からつけます（[asyncapi.yaml](asyncapi.yaml)）。

| 今のドメインイベント | メッセージの `type` |
|---|---|
| `KillObserved`（R4 で `KillmailObserved` に） | `killmail.observed` |
| （Feed の読み取りの状態。ドメインイベントはない） | `feed.status`（質問 5） |

## 仕様書の同期と、用語の質問

仕様書（`openapi.yaml`、`openapi-files.yaml`、`asyncapi.yaml`）と TypeScript の型は、それぞれ手で保守し（生成しない）、ずれは CI の検査で止めます（[ADR 0027](../adr/0027-wire-schemas-follow-the-domain.md)、[ADR 0028](../adr/0028-rest-api-defined-by-the-spec.md)）。仕様書は互いを参照せず、重なるスキーマは同じ名前で書きます。**R1b が入るまでは、手で合わせます。**

### 用語の質問（利用者に決めてほしい）

ドメインの用語が足りない、または画面の言葉と合わない所です。仮の名前で仕様書を書いています。

1. **キル と キルメール**: 用語集は `Killmail` の「キルメール」と、画面と一覧の「キル」（`KillRecord`、`GetRecentKills`）が混ざる。仮: 資源は `killmails`、メッセージは `killmail.observed`、イベントは `KillmailObserved`（今の `KillObserved` を直す）。
2. **Ansiblex と `jump-bridges`**: 用語集は両方を載せ、コードは `JumpBridgeSet`。仮: パスは `jump-bridges`。
3. **ゲームへの命令**（目的地、経由地、情報の窓）: 用語集にない。仮: `waypoints`（モードは `destination` と `waypoint`）、`information-windows`。ゲームの「オンライン」も仮に `online-status`。
4. **WebSocket の接続と、ファイルの許可**: 用語集にない。仮: `event-tickets`、`file-grants`。
5. **Feed**: 用語集の「一覧 = `Feed`」は画面の一覧で、サービスの Feed と同じ語。仮: メッセージは `feed.status`。画面の一覧を別の語（例: 報告の一覧）にするか。
6. **軍団と同盟の名前と略称**（`Corporation`、`Alliance`）: ドメインにない（`PilotProfile` は ID だけ）。概念として足してよいか。
7. **ほかにドメインにない概念**: `Coverage`（Feed の読み取りの範囲）、`OnlineStatus`、`KillmailNames`、`PlayerLocation`（用語集にだけある）。
8. **`SessionState`**（ログインの有無と、ログインを使えるか）: ドメインにない。仮: 上の表のとおり。
