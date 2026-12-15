# クラウド化の前のリファクタリング

利用者の指定（2026-12-15）: 先に設計し、次に今のアプリをリファクタリングしてから、クラウドの作業（#178〜#183）を始めます。最終形は [architecture.md](architecture.md)。

## 守ること

- 1つの手順は1つのプルリクエスト（目安は 1,000 行まで。大きければ分ける）。**どの手順の後も、手元のアプリは使えます。** 動きが変わるのは、表に書いた所（ログイン必須、星系の履歴、敵の通知の条件など）だけです。
- 置き換えは「移す、使う側を切り替える、古いものを消す」の順。切り替える前に、新旧が同じ入力で同じ答えになる spec を置きます。
- 毎回 `yarn check` と `yarn e2e`。見た目を変えない手順では、スクリーンショットが変わらないことを確かめます。
- `docs/domain/` と [../architecture.md](../architecture.md) は、その手順のプルリクエストで直します。

## 順番

`/v1`（R1）、ログイン必須とドメインの移動（R2、R3）、A2 #173（R4）、A3 #174（R4、R5）、A4 #171 の表示の計算（R6、R7）、A6 #176（R8）、A4 の WebSocket（R9）、A5 #175（R10）、A7 #177（R11）。

- `/v1` は利用者の指定で最初です。
- A4 は2つに分けます。ギャングは今 server が本人の Intel を使って作るので、**計算を画面に移してから**（R7）、Intel を画面に移します（R8）。逆にすると、途中でギャングから Intel が抜けます。
- A7 は最後です。前の手順で、メモリの状態の多く（キル、Intel、星系の一覧）がなくなるためです。
- #48（Ansiblex の取り込み）と #32（複数キャラクター）は、この後にします（提案）。

| # | 手順 | 変える所 | 守るテスト |
|---|---|---|---|
| R1 | パスを `/api/v1/` にする（`login`・`callback`・`health` は変えない）。`openapi.yaml` と表の一致を確かめる spec | `packages/shared/src/*.ts` のパスの定数、`handler/api.routes.ts`、`apps/web/e2e/` のモックのパス。devDependency に `yaml` | `api.routes`・`http.handler`・`composition-root` の spec、web の API クライアントの spec、E2E、新しい一致の spec |
| R2 | 全部の API にログインを求める（表の各行に `public` か `session`）。手元も同じにし、E2E 用に偽の SSO を置く（提案） | `handler/api.routes.ts`、`composition-root.ts`、E2E の起動の入口、ログイン前の画面 | 表の全行の 401 の spec、ログイン前の画面の E2E |
| R3 | 依存のないドメインを `packages/domain` に移す（中身は変えない） | server の `domain/` と `shared-kernel/`、`.dependency-cruiser.cjs`、`.ls-lint.yml`、tsconfig | 移した spec がそのまま通ること、境界の検査 |
| R4 | A2 と A3 の Feed 側。読み取りを「1回分」のユースケースにし、状態・イベント・出力をポートにする。手元は `main.ts` が繰り返し呼び、`var/feed/` に書いて `/kills/v1/*` で返す。今の地図は、プロセス内のイベントをメモリに受ける。R4a（分離とイベント）と R4b（ファイル）に分ける | `zkillboard-feed.client.ts`（R2Z2 を読む所と、位置・規則を分ける）、`r2z2-state.repository.ts`、`killmail-source.port.ts`、`main.ts`、`composition/`、`packages/shared/src/feed.ts` | 今の feed の spec（偽の `fetch`。zKillboard に触れない）、重複と逆順を与えるテスト、ファイルの形の spec、セッションなしの 401 |
| R5 | A3 の画面側。System の欄を星系ファイルに切り替え、味方の判定を画面に移す。「もっと見る」と集め始めた日。`relations` の API。その後、星系の一覧を消す | web の `use-system-activity` と System の欄、`diplomacy` の API。消す: `get-system-kills.usecase`、`zkillboard-system-kills.client`、`system-kill-list*` | `get-system-kills` の決まり（ポッドのまとめ、重複、並び）を移した先の spec、`standing-resolver` の spec、System の欄の E2E |
| R6 | A4 の地図と Feed。まとめから画面で計算する（まだ定期取得）。R6a: `get-recent-kills` の組み立てを `packages/domain` の関数に移す。R6b: 画面を切り替え、`recent-kills` を消す | `get-recent-kills.usecase.ts`、web の `use-kill-reports`・`use-map-reports`、`activity/systems` の直近キルの数 | 移した関数の spec（今の usecase の spec）、web の spec、Feed の E2E |
| R7 | ギャングとローカルの判定を画面に移す。`local/analyze` を `local/pilots`（50 人ずつ）にする | `get-active-gangs.usecase`、`analyze-local.usecase`、`lookup-local-pilots.usecase`、web の `use-gangs`・Capsuleers | `gang-detector`・`gang-matcher`・`local-analyzer` の spec（移すだけ）、50 人を超える貼り付けの spec、Capsuleers の E2E |
| R8 | A6。Intel の解釈を画面で行う。R8a: 解釈を `packages/domain` へ。R8b: web の `IntelApi` ポートを画面の中の実装に差し替える（名前は ESI に直接聞く）。R8c: 取り込みと Intel の API を消す | `intel-interpreter.service`、`receive-intel.usecase` の続きの行の決まり、web の `send-intel-logs.usecase`・`intel-api.client`。消す: server の ingestion と intel | 解釈と続きの行の spec（移す）、ログの読み方の spec、敵の知らせの E2E、本文が外に出ないことを確かめる spec |
| R9 | A4 の WebSocket。定期取得をやめる。券の発行、プロセス内のイベントからの配信、`feed.status`、画面で重複と順序を吸収する | server の WebSocket の入口と `realtime` のポート、web の新しいポートと `use-kill-reports`、`vite.config.ts` の proxy | 重複・逆順・遅れたキルで音が鳴らない spec、再接続と 401 の spec（#153 の表示）、E2E |
| R10 | A5。現在地を Local のログの移動の行から取る。ESI は5分ごとと手動で、敵の通知はオフ | web の `chat-log.service`（Local は移動の行だけ）、`use-player-location`、`use-enemy-alerts`、ADR 0026 | 移動の行だけを取り、ほかの行を捨てる spec（作り物の例文）、ログなし・権限なしの表示の E2E |
| R11 | A7。残るメモリの状態をポートの後ろへ。セッションの更新は条件付き、トークンの暗号化のポート、ESI のキャッシュは2段（メモリと保存） | `esi-token.usecase`、`session-repository.port`、ESI の各クライアントのキャッシュ、`esi-pilot.client` | 同じ契約テストをメモリと SQLite に流す（後で DynamoDB）、2つの取り直しが重なる spec |

R11 の後、B1〜B6 に進みます（B1 の手作業は、いつでも始められます）。
