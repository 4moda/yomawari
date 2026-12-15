# クラウドの最終形

状態: 案（イシュー #172。利用者のレビュー待ち）。今の手元の構成は [../architecture.md](../architecture.md) です。

| 文書 | 中身 |
|---|---|
| この文書 | 全体の図、データの流れ、認証、デプロイ、機能の置き場所 |
| [api.md](api.md) と [openapi.yaml](openapi.yaml) | REST と WebSocket の仕様、版の決まり |
| [feed-formats.md](feed-formats.md) | Feed が出す S3 のファイルと SNS の通知 |
| [refactoring-plan.md](refactoring-plan.md) | クラウドに載せる前のリファクタリングの順番 |
| ADR [0020](../adr/0020-aws-serverless-and-stacks.md)〜[0026](../adr/0026-browser-reads-intel-and-local-moves.md) | 決めたことと理由 |

## 全体

AWS のサーバレス。アカウントは1つで、開発（dev）と本番（prod）は IAM ロールで分けます。サービスは Feed（zKillboard を読む）と Map/Intel（画面と利用者向けの API）の2つです。

```mermaid
flowchart LR
  zkb["zKillboard R2Z2"]
  ccp["EVE SSO / ESI"]
  browser["ブラウザ"]

  subgraph feed["Feed（本番）"]
    sch["Scheduler 毎分"] --> feedfn["Lambda feed"]
    feedfn <--> feeddb[("DynamoDB 読んだ位置")]
    feedfn --> files[("S3 kills/v1/")]
    feedfn --> topic["SNS kills"]
  end

  subgraph app["Map/Intel（dev と prod のそれぞれ）"]
    cf["CloudFront"] --> web[("S3 画面")]
    cf --> rest["API Gateway REST"] --> apifn["Lambda api"]
    q["SQS + DLQ"] --> fan["Lambda fanout"]
    ws["API Gateway WebSocket"]
    conn["Lambda connect"]
    ws --> conn
    apifn <--> db[("DynamoDB")]
    conn <--> db
    fan <--> db
    fan --> ws
  end

  zkb --> feedfn
  topic --> q
  cf -->|"/kills/* を OAC で読む"| files
  browser --> cf
  browser <-->|"署名付き URL"| ws
  apifn <--> ccp
  feedfn -->|"名前と略称"| ccp
  browser -->|"Intel の名前の解決（提案）"| ccp
```

- Feed には dev もありますが、定期起動は普段止めます。**Map/Intel は dev も prod も、本番の Feed だけにつながります。**
- Feed は CloudFront を持ちません。S3 は非公開で、Map/Intel の CloudFront だけが読みます。
- server はキルの集計（地図の印、ギャング、味方の区別）をしません。全員に同じファイルと通知を配り、**ブラウザが自分の味方と Intel を合わせて計算します**。
- EventBridge、API Gateway、SQS などの呼び方は AWS の名前です。リージョンは東京（`ap-northeast-1`）を提案します（CloudFront の証明書だけ `us-east-1`）。

## データの流れ

### キル

```mermaid
sequenceDiagram
  participant S as Scheduler
  participant F as Lambda feed
  participant Z as R2Z2
  participant O as S3
  participant N as SNS
  participant Q as SQS
  participant L as Lambda fanout
  participant B as ブラウザ
  S->>F: 毎分（枠の名前を渡す）
  F->>F: 読んだ位置と締め出しを DynamoDB から読む
  F->>Z: 位置から先端（404）まで読む
  F->>O: 星系ファイルと直近2時間のまとめを書く
  F->>N: kills.observed と feed.status
  F->>F: 読んだ位置を保存する
  N->>Q: 枠ごとのキューへ
  Q->>L: まとめて受ける
  L->>B: WebSocket でそのまま配る
```

- 順番は「ファイル、通知、位置の保存」です。途中で失敗したら次の回にやり直し、同じキルがもう一度出ます（受け手は ID で1件にします）。
- 名前、略称、艦種は Feed が付けます（全員に同じで、利用者ごとに聞かずに済むため。提案）。
- R2Z2 の制限（[ADR 0014](../adr/0014-killmail-feed.md)）は守ります。位置、締め出し、直近の 404 は DynamoDB に置きます。

### 開いた時と再接続

```mermaid
sequenceDiagram
  participant B as ブラウザ
  participant A as REST API
  participant W as WebSocket
  participant C as CloudFront
  B->>A: GET /api/v1/auth/me
  B->>A: POST /api/v1/files/cookies
  B->>A: GET /api/v1/diplomacy/relations
  B->>A: POST /api/v1/realtime/connections
  A-->>B: 署名付き URL
  B->>W: 接続
  B->>C: GET /kills/v1/recent.json
  W-->>B: 以後の kills.observed と feed.status
  Note over B: 先に接続してから取り、ID で重ねる（すき間を作らない）
  B->>C: 星系を選んだ時に /kills/v1/systems/ の星系ファイル
```

### Intel と現在地

- ブラウザがログを読み、ブラウザで解釈します（server と同じコード）。既定では server に何も送りません。共有、分析、解釈の改善への送信は、利用者が許可した時だけの機能として後で作ります。
- 現在地は Local のログの移動の行だけから取ります。ログを使えない人は ESI（`GET /api/v1/location`）を5分ごとと手動の更新で聞き、敵の通知はオフです。ログも権限もなければ、現在地を使う機能は使えないと表示します。

## 認証

```mermaid
sequenceDiagram
  participant B as ブラウザ
  participant A as Lambda api（CloudFront 経由）
  participant E as EVE SSO
  participant D as DynamoDB
  B->>A: GET /api/auth/login
  A-->>B: EVE SSO へ 302
  B->>E: ログイン
  E-->>B: /api/auth/callback へ
  B->>A: callback
  A->>E: code を交換
  A->>D: セッション（リフレッシュトークンは KMS で暗号化）
  A-->>B: セッションの Cookie
  B->>A: POST /api/v1/files/cookies
  A-->>B: CloudFront の署名付き Cookie（1日）
```

| 入口 | 守り方 |
|---|---|
| REST | セッションの Cookie をアプリのミドルウェアで確かめる（authorizer と Cognito は使わない） |
| REST の直接呼び出し | API キーを必須にし、CloudFront だけがキーを付ける。認証ではなく、入口を1つにするため |
| WebSocket | `$connect` は AWS_IAM。REST API が、キャラクター ID とセッションの識別子（ハッシュ）を署名に含めた SigV4 の署名付き URL（5分）を出す |
| `/kills/*` | CloudFront の署名付き Cookie（1日。セッションより長くしない） |
| dev と green の配信全体 | 上に加えて、CloudFront Functions のベーシック認証 |

- ログインしていない人が使えるのは、画面の静的ファイル（地図のデータを含む）、ログインの入口、`/api/health`、後で作る紹介ページ（#157）だけです。
- EVE のトークンは server にだけ置きます。秘密の値（Client Secret、署名の秘密鍵）は SSM Parameter Store の SecureString に置きます。
- EVE の開発者アプリは配信ごとに分けます（dev、dev green、prod、prod green の4つ。手元は今のアプリ）。

詳しくは [ADR 0024](../adr/0024-cloud-auth.md)。

## CloudFront のパス

配信は4つです（dev、dev green、prod、prod green）。どれも同じ形で、向き先が違います。

| パス | 向き先 | 認証 | キャッシュ |
|---|---|---|---|
| `/api/*` | その環境の REST API のステージ（`live` か `green`）。`x-api-key` を付け、Host 以外のヘッダと Cookie を渡す | アプリのセッション | しない |
| `/kills/*` | 本番の Feed の S3（OAC） | 署名付き Cookie | 毎回オリジンに確かめる |
| その他 | その環境の画面の S3（`live/` か `green/`） | なし（dev と green はベーシック認証） | `assets/` は長く、`index.html` は短く |

- カスタムエラー応答は使いません（配信全体に効き、API と `/kills/*` のエラーまで `index.html` になるため）。画面はハッシュでページを切り替えるので不要です。
- WebSocket は CloudFront を通しません（署名はホスト名を含むため）。ベーシック認証は掛かりませんが、URL を出す REST API がベーシック認証とログインの内側にあります。

## スタック

素の CloudFormation（SAM は使わない）。サービスと環境ごとに分けます。

| スタック | 中身 | 更新 |
|---|---|---|
| `ci`（1つ） | GitHub の OIDC、dev と prod のデプロイのロール、成果物の S3 | 手で |
| `feed-<env>-stateful` | S3、SNS（live と green）、DynamoDB、Lambda の関数と LogGroup | すぐ本番に効くので、前の版と合う変更だけ |
| `feed-<env>-release` | Lambda の Version | リリースごと |
| `feed-<env>-switching` | Scheduler の定期起動（live と green）の向き先 | 切り替え |
| `feed-prod-access` | 本番の Feed の S3 のバケットポリシー（4つの配信に読み取りを許す） | 配信を作った後 |
| `app-<env>-stateful` | 画面の S3、DynamoDB、KMS の鍵、SQS と DLQ（live と green）、本番の Feed の SNS の購読、Lambda の関数と LogGroup、REST と WebSocket の API 本体 | 同上 |
| `app-<env>-release` | Lambda の Version、API のリソースと Deployment、呼び出しの権限 | リリースごと |
| `app-<env>-switching` | Stage（live と green）、EventSourceMapping、API キーと使用量プラン | 切り替え |
| `app-<env>-edge` | CloudFront（2つ）、Functions、OAC、鍵グループ、DNS。証明書は `us-east-1` | まれに |

- `release` の Version と Deployment は、論理 ID にリリースのハッシュを入れて毎回作り直し、`DeletionPolicy` と `UpdateReplacePolicy` を `Retain` にします。Retain がないと、置き換えの時に本番が指している版が消えます。
- Feed のバケットのポリシーは、配信の ID が決まらないと書けないので別のスタックにします（`app-*-edge` と `feed-*-stateful` が互いを待たないため）。

## Blue/Green とデプロイ

**枠は `live` と `green` の2つで固定し、版を入れ替えます（提案）。** Green の CloudFront はいつも `green` の枠を向きます。切り替えの前は `green` に次の版があり、戻す時は `live` を前の版に向け直します。色を交互にすると、切り替えのたびに本番の CloudFront の向き先を変えることになるためです。

```mermaid
flowchart TB
  cfl["本番の CloudFront"] --> sl["Stage live"] --> v1["版 N"]
  cfg["本番 green の CloudFront"] --> sg["Stage green"] --> v2["版 N+1"]
  t["SNS kills（本番 Feed）"] --> ql["SQS live"] --> v1
  t --> qg["SQS green（試す時だけ読む）"] --> v2
```

```mermaid
flowchart LR
  m["main へマージ"] --> d["dev に反映して切り替える"]
  tag["タグ app-v*"] --> g["prod の green に反映"] --> c["green で確認"] --> ap["GitHub の承認"] --> sw["live を切り替える"] --> rel["GitHub Release"]
```

- 本番の経路（Stage、EventSourceMapping、定期起動）は、いつも版（Version）を指します。`$LATEST` は指しません。
- **版の中に枠ごとの設定を焼き込みません。** どちらの枠かは、呼び出し（REST と WebSocket はステージ変数、SQS はキューの ARN、定期起動は入力）から決め、その枠の設定（画面のオリジン、EVE アプリ、出力先）を読みます。こうしないと、確かめた版をそのまま `live` に移せません。
- 画面は `releases/<タグ>/` に置き、`green/` と `live/` へ複製します。`assets/` を先に、`index.html` を後にし、古いファイルは消しません（開いたままのタブが読むため）。
- 切り替えは API、画面の順。戻すのは画面、API の順です（[版の決まり](api.md#版の決まり)）。
- `green` の Feed は、別の S3 の接頭辞と別の SNS に出します。定期起動は止めておき、手で1回ずつ動かして確かめます。
- DynamoDB は両方の枠で共有します。保存の形は、前の版でも読める変え方にします。
- 同じリポジトリで、Feed は `feed-v*`、Map/Intel は `app-v*` のタグで別々に出します（提案）。CodeDeploy と canary は最初は使いません（提案）。

## Lambda と保存

| Lambda | きっかけ | 注意 |
|---|---|---|
| `feed` | 毎分 | 予約同時実行 1（green の手の起動と重なると片方が後回しになり、次の回で追いつく）。非同期の再試行はしない。1回は1分より短く終え、続きは次の回。読んだ位置は枠ごと |
| `api` | REST | 29 秒以内に答える（API Gateway の既定の上限） |
| `connect` | `$connect` と `$disconnect` | 接続を DynamoDB に書き、消す |
| `fanout` | SQS | 消えた接続（410）は削除する |

- 読む順は「ウォーム状態のメモリ、DynamoDB、ESI」です。読んだ位置やトークンは、メモリだけに置きません。
- SQS は標準キュー。保持は 10 分（古い通知は役に立たず、開き直せばまとめで埋まる）。DLQ は 14 日（DLQ の期限は元の送信時刻から数えるため、長くする）。
- DynamoDB は集約ごとに `pk = <種類>#<キー>`（[ADR 0009](../adr/0009-key-based-storage.md)）。接続だけは「枠の接続を全部」引くので、`pk = connection#<枠>`、`sk = <接続 ID>` にします。
- API Gateway のステージに流量制限を掛けます（値は #183）。
- 後で足す共有（コーポ・アライアンス）のために、持ち主のキー（*OwnerId*）は `character:` に加えて `corporation:`・`alliance:` を取れる形にし、利用者の設定に共有の許可の項目を足せるようにします。今は作りません。

## 手元との違い

application 層は同じです。入口（手元は `main.ts`、クラウドは Lambda のハンドラ）が、それぞれのアダプタを登録します。ビルドの切り替えはせず、画面のビルドは1つです。

| ポート | 手元 | クラウド |
|---|---|---|
| 保存 | SQLite、メモリ | DynamoDB |
| Feed のファイル | `var/feed/` のファイルを server が返す（セッションを確認） | S3 と CloudFront |
| ドメインイベント | プロセス内の非同期の通知 | SNS と SQS |
| 画面への送信 | Node の WebSocket サーバ | API Gateway の `@connections` |
| 接続の券 | 期限付きの券 | SigV4 の署名付き URL |
| ファイルの許可 | 何もしない（`/kills/*` がセッションを確認） | 署名付き Cookie |
| トークンの暗号化 | しない | KMS |
| Feed の起動 | 同じプロセスで繰り返す（今の間隔） | Scheduler で毎分 |

手元は1つのコマンドで起動し、自分の Feed を動かします。

## 今ある機能の置き場所

「提案」は、これまでの話し合いで触れていないので、この文書で提案するものです。

| 機能（今の API） | クラウドでの置き場所 |
|---|---|
| `health` | そのまま。ログイン不要 |
| ログイン、コールバック、ログアウト、`me` | api。セッションは DynamoDB。ログアウトで接続を切り、署名付き Cookie を消す |
| 利用者の設定 | api と DynamoDB |
| Ansiblex（取得と登録） | api と DynamoDB |
| 星系の検索、周辺の地図 | api（宇宙のファイルを同梱）。周辺の地図は今の画面が使っていない。残す（提案） |
| 宇宙のファイル、船名 `ships.json` | 画面の静的ファイル（`ships.json` はブラウザの Intel の解釈で使う） |
| 主権の色分け、主権の持ち主 | api（連絡先と ESI。キャッシュは DynamoDB） |
| 星系の活動（ESI の1時間の統計） | api。直近キルの数は、ブラウザがまとめから数える（提案） |
| 直近のキルの印と Feed `recent-kills` | **API をなくす。** ブラウザがまとめと通知から計算する（提案） |
| 星系のキルの一覧 `activity/kills` | **API をなくす。** 星系ファイル |
| zKillboard の星系の一覧の取得と保存 | なくす（[ADR 0022](../adr/0022-feed-service-and-domain-events.md)） |
| ギャングの検出 `threats/gangs` | **API をなくす。** ブラウザが直近2時間のキルと自分の Intel から計算する（提案） |
| ローカルの分析 `local/analyze` | 名前の解決、経歴、戦績は api（`local/pilots`、1回 50 人まで）。判定とギャングの突き合わせはブラウザ（提案） |
| パイロットの戦績（zKillboard の人ごとの統計） | api。DynamoDB にキャッシュし、要求を間引く（提案。要確認） |
| 味方の判定 | ブラウザ。連絡先は `diplomacy/relations` で本人にだけ渡す（提案） |
| Intel の取り込み `ingest/events` | **API をなくす。** ブラウザで解釈する |
| Intel の報告 `intel/reports` | **API をなくす。** ブラウザが持つ |
| 現在地 `location` | Local のログが先。ESI は予備（api） |
| ゲームの操作（接続中か、目的地、情報の窓） | api。書き込みは再試行しない |
| 敵の知らせ、別の窓、追跡、地図の位置の記憶 | ブラウザだけ。変えない |
| R2Z2 の読み取り | Feed |
| SDE の取り込み | 開発の時のコマンドのまま |
| About、ライセンス | 画面の静的ファイル |

## 確かめていないこと

| 内容 | 確かめる時 |
|---|---|
| WebSocket の `$connect` が、クエリの SigV4 署名（署名付き URL）を受けること。指定した期限（`X-Amz-Expires`、5分）が効くのか、署名の時刻からの既定の許容になるだけか。AWS の公式の文書で確かめられなかった | B2 の最初に実物で試す |
| EVE の開発者アプリ1つに戻り先 URL を複数登録できるか（CCP の文書は「登録した URL のうちの1つ」と書く）。アプリを4つに分ける決定は変わらない | B1 |
| Lambda の送信元 IP はほかの利用者と共有しうるので、他人の使い方で R2Z2 に締め出される恐れ | B4 で観察。起きたら固定 IP を考える |
| ESI をブラウザから直接呼べること（CORS） | R8 の前 |
| Local のログの移動の行の形（言語ごとの文言、星系名が翻訳されるか） | R10 の最初 |
| 同じ Deployment を2つの Stage に割り当て、ステージ変数で枠を分ける形が、CloudFormation で期待どおり更新できるか | B2 |
| `@connections` で 32 KB を超える本文を送れるか（クォータの表は 128 KB、フレームは 32 KB）。安全のため 30 KB までにする | 不要（上限を守る） |
| 費用（S3 の書き込み、WebSocket の通数） | B6 |
