# クラウドの最終形

状態: 案（イシュー #172。利用者のレビュー待ち。決まったことは [ADR 0020](../adr/0020-aws-serverless-and-stacks.md)〜[0026](../adr/0026-browser-reads-intel-and-local-moves.md)、[0027](../adr/0027-wire-schemas-follow-the-domain.md)、[0028](../adr/0028-rest-api-defined-by-the-spec.md) に書く）。今の手元の構成は [../architecture.md](../architecture.md) です。

| 文書 | 中身 |
|---|---|
| この文書 | 全体の図、データの流れ、認証、デプロイ、機能の置き場所 |
| [openapi.yaml](openapi.yaml) | REST（`/api/` のパスだけ。OpenAPI 3.0.3）。決まり（版、認証、エラー、キャッシュ）も中に書く。API Gateway の定義の元（[ADR 0028](../adr/0028-rest-api-defined-by-the-spec.md)） |
| [openapi-files.yaml](openapi-files.yaml) | Feed のキルメールのファイル（`/killmails/v1/**`）と、クラウドだけのファイルの許可 |
| [asyncapi.yaml](asyncapi.yaml) | WebSocket と Feed の SNS のメッセージ。決まり（重複、順序、大きさ、版）も中に書く |
| [refactoring-plan.md](refactoring-plan.md) | クラウドに載せる前のリファクタリングの順番 |

- 仕様書の決まりは、**仕様書の YAML を正**とし、ここには書き写しません。決めた理由は ADR に書きます。
- 3つの仕様書は互いを参照せず、重なるスキーマは同じ名前で書いて、CI が等しさを確かめます（[ADR 0027](../adr/0027-wire-schemas-follow-the-domain.md)）。
- 仕様書にある CloudFront や API Gateway などの名前は、クラウドの構成の説明です。手元の server も同じ契約を守ります（`x-cloud-only` の操作だけが、手元にありません）。
- パスとメッセージの名前は、ドメインモデルの名前（[用語集](../domain/glossary.md)）に合わせます。

## 全体

AWS のサーバレス。リージョンは東京（`ap-northeast-1`。CloudFront の証明書だけ `us-east-1`）に決めます。アカウントは1つで、開発（dev）と本番（prod）は IAM ロールで分けます。サービスは Feed（zKillboard を読む）と Map/Intel（画面と利用者向けの API）の2つです。

```mermaid
flowchart LR
  zkb["zKillboard R2Z2"]
  ccp["EVE SSO / ESI"]
  browser["ブラウザ"]

  subgraph feed["Feed（本番）"]
    sch["Scheduler 毎分と1時間ごと"] --> feedfn["Lambda feed"]
    feedfn <--> feeddb[("DynamoDB 読んだ位置")]
    feedfn --> files[("S3 killmails/v1/")]
    feedfn --> topic["SNS"]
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
  cf -->|"/killmails/* を OAC で読む"| files
  browser --> cf
  browser <-->|"チケットの URL"| ws
  apifn <--> ccp
  feedfn -->|"名前と略称"| ccp
```

- Feed には dev もありますが、定期起動は普段止めます。**Map/Intel は dev も prod も、本番の Feed だけにつながります。**
- Feed は CloudFront を持ちません。S3 は非公開で、Map/Intel の CloudFront だけが読みます。
- ブラウザが ESI を直接呼ぶことはありません。名前の解決も、server の API を通ります。
- server はキルの集計（地図の印、ギャング、味方の区別）をしません。全員に同じファイルと通知を配り、**ブラウザが自分の連絡先と Intel を合わせて計算します**。server が出すのは、ドメインの生の資源（連絡先、キルメール、主権など）です。

## データの流れ

### キルメール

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
  F->>O: latest.json を書く（1時間ごとの別のジョブだけが、星系の履歴を書く）
  F->>N: killmail.observed と feed.status
  F->>F: 読んだ位置を保存する
  N->>Q: 環境と枠ごとのキューへ
  Q->>L: まとめて受ける
  L->>B: WebSocket でそのまま配る
```

- 名前、略称、艦種は Feed が付けます（全員に同じで、利用者ごとに聞かずに済むため）。
- R2Z2 の制限（[ADR 0014](../adr/0014-killmail-feed.md)）は守ります。位置、締め出し、直近の 404 は DynamoDB に置きます。
- メッセージの決まり（重複、順序、大きさ）は [asyncapi.yaml](asyncapi.yaml) にあります。

### 開いた時と再接続

```mermaid
sequenceDiagram
  participant B as ブラウザ
  participant A as REST API
  participant W as WebSocket
  participant C as CloudFront
  B->>A: GET /api/v1/sessions/current
  B->>A: POST /api/v1/file-grants（クラウドだけ）
  B->>A: GET /api/v1/characters/{id}/contact-lists
  B->>A: POST /api/v1/event-tickets
  A-->>B: チケットの URL
  B->>W: 接続（先）
  B->>C: GET /killmails/v1/latest.json?fresh=<現在時刻>（その後）
  W-->>B: 以後の killmail.observed と feed.status
  Note over B: 先に接続してから取り、id で重ねる。抜けの規則は下の「抜けの検出」
  B->>C: 星系を選んだ時に /killmails/v1/systems/{id}/history.json（新しい分は latest.json から画面が絞る）
```

### Intel と現在地

- ブラウザがログを読み、ブラウザで解釈します（server と同じコード）。名前の解決は `GET /api/v1/characters?name=...` で server に聞きます（候補の名前だけを送り、行や発言は送りません。server は問い合わせの名前を保存せず、ログにも書きません）。
- 解釈した報告は、既定では server に送りません。共有、分析、解釈の改善への送信は、利用者が許可した時だけの機能として後で作ります。
- 現在地は Local のログの移動の行だけから取ります。ログを使えない人は ESI（`GET /api/v1/characters/{id}/location`）を5分ごとと手動の更新で聞き、敵の通知はオフです。ログも権限もなければ、現在地を使う機能は使えないと表示します。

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
  B->>A: POST /api/v1/file-grants
  A-->>B: CloudFront の署名付き Cookie（1日）
```

| 入口 | 守り方 |
|---|---|
| REST | セッションの Cookie をアプリのミドルウェアで確かめる（authorizer と Cognito は使わない） |
| REST の直接呼び出し | API キーを必須にし、CloudFront だけがキーを付ける。認証ではなく、入口を1つにするため |
| WebSocket | `$connect` は AWS_IAM。API が出すチケット（キャラクター ID とセッションの識別子のハッシュを署名に含めた SigV4 の署名付き URL、5分）。**未確認の前提**（下の「確かめていないこと」）で、だめなら `$connect` の Lambda が確かめる短い期限の署名付きチケットにする |
| `/killmails/*` | **クラウドだけ**、CloudFront の署名付き Cookie（1日。セッションより長くしない。なければ 403）。手元は、server がセッションを確かめる（なければ 401）。web は小さなポートを通し、手元の実装は何もしない |
| dev と staged の配信全体 | 上に加えて、CloudFront Functions のベーシック認証 |

- ログイン必須は手元も同じです（テストは偽の SSO を使う）。ログインしていない人が使えるのは、画面の静的ファイル（地図のデータを含む）、ログインの入口（`/api/auth/login`、`/api/auth/callback`）、`GET /api/v1/sessions/current` と `DELETE /api/v1/sessions/current`、`/api/health`、後で作る紹介ページ（#157）だけです。
- EVE のトークンは server にだけ置きます。秘密の値（Client Secret、署名の秘密鍵）は SSM Parameter Store の SecureString に置きます。
- EVE の開発者アプリは配信ごとに分けます（dev、dev staged、prod、prod staged の4つ。手元は今のアプリ）。

詳しくは [ADR 0024](../adr/0024-cloud-auth.md)。

## CloudFront のパス

配信は4つです（dev、dev staged、prod、prod staged）。どれも同じ形で、向き先が違います。

| パス | 向き先 | 認証 | キャッシュ |
|---|---|---|---|
| `/api/*` | その環境の REST API のステージ（`live` か `staged`）。`x-api-key` を付け、Host 以外のヘッダと Cookie を渡す | アプリのセッション | しない（管理された方針 `CachingDisabled`） |
| `/killmails/*` | 本番の Feed の S3（OAC）。staged の Feed を試す時は `staged/` の接頭辞（下の表） | 署名付き Cookie | オリジンの `Cache-Control` に従う（管理された方針 `UseOriginCacheControlHeaders`） |
| その他 | その環境の画面の S3（`live/` か `staged/`） | なし（dev と staged はベーシック認証） | `assets/` は長く、`index.html` は短く |

- カスタムエラー応答は使いません（配信全体に効き、API と `/killmails/*` のエラーまで `index.html` になるため）。画面はハッシュでページを切り替えるので不要です。
- WebSocket は CloudFront を通しません（署名はホスト名を含むため）。ベーシック認証は掛かりませんが、チケットを出す REST API がベーシック認証とログインの内側にあります。

## キャッシュの方針

ファイルの値は、**元の物の `Cache-Control` だけ**で決めます（S3 の物のメタデータに Feed が書き、手元の server は同じ定数から同じ値を返す）。`s-maxage` も `Expires` も使いません。CloudFront には、独自のキャッシュの方針も「上限を決める安全の方針」も作らず、**管理されたキャッシュの方針**を使います（`/killmails/*` は `UseOriginCacheControlHeaders`、`/api/*` は `CachingDisabled`。配信の振る舞いには必ず方針が1つ要る）。仕様書は [openapi-files.yaml](openapi-files.yaml)。API Gateway も CloudFront も `/api/*` をキャッシュせず、ブラウザの値だけが効きます。

| もの | `Cache-Control` | 理由 |
|---|---|---|
| `latest.json` | `max-age=60`、`ETag`（`If-None-Match` に 304）。gzip で書く | 毎分書き換わる。再検証できる |
| 星系の履歴（`systems/{id}/history.json`） | `max-age=1200`（20 分）、`ETag`（304）。gzip で書く | 1時間ごとにしか変わらない。長さは、すき間なしの決まりに入る（下） |
| 画面の `assets/`（ハッシュ付き） | 長く（`max-age=31536000, immutable`） | ファイル名が変わる |
| 画面の `index.html` | `no-cache`（再検証） | 切り替えの後すぐ新しい版を読ませる |
| `data/universe.json`、`data/ships.json`（ハッシュなし） | 提案: `max-age=3600` と `ETag`。今は画面の配信の既定のまま（未確認） | SDE の更新はまれ |
| REST: セッション、チケット、設定、現在地、オンライン、ジャンプブリッジ（Ansiblex）、周辺の地図（自分の Ansiblex を含む）、`/api/health` | `no-store` | 本人に固有、または毎回変わる |
| REST: 名前（キャラクター、軍団、同盟）、主権、星系の一覧、戦績、連絡先、星系の動き | `private, max-age=300` | ブラウザだけが5分持つ。共有のキャッシュは使わない |
| 署名付き Cookie（ファイルの許可） | 1 日。切れる前に取り直す | セッションの期限を超えない |

- 署名付き Cookie の要求を CloudFront が保存して返せるか、`private` の時に保存をやめるかは、公式の文書で未確認です（B5 で確かめる）。保存されなくても正しさは変わらず、S3 から返るだけです。

### 2つのファイルと、すき間を作らない決まり

- ファイルは2つ。`latest.json`（一覧の画面と組み立てに使う。ジョブがまだ取り除いていないキルメールの全部、ふだん 1〜2 時間分。Feed が毎分更新）と、星系ごとの `history.json`（新しい 100 件以上。1時間ごとのジョブが書く）。
- **1時間ごとのジョブ**は、同じ Feed の関数を、1時間ごとの Scheduler が `history` の入力で起動します（毎分の関数に時刻の条件を入れるより単純で、失敗を別に数えられる）。ジョブは、`latest.json` の**全部**を星系の履歴に写し（`id` で重複を除き、新しい 100 件以上を残す）、その後、`latest.json` から**1時間より古いものだけ**を取り除きます（それらは前回のジョブですでに写してある）。このため `latest.json` は 1〜2 時間分で、履歴とは重なります（画面が `id` で重複を除く）。毎分の回は `latest.json` を時計では切らず、ジョブだけが切るので、ジョブが止まっても何も失いません（大きくなるだけ）。
- **すき間を作らない決まり**: 履歴は、ブラウザの保存とエッジの保存が重なると、`max-age` の 2 倍まで古くなりえます。**`2 × 履歴の max-age（20 分）+ ジョブの遅れ < 1 時間`**（40 分 + 遅れ）。重ならないふつうの場合は `max-age + 遅れ`。CloudFront はキャッシュから返す時に `Age` を付けるので、ブラウザは通常エッジの分も数えますが、**正しさはこれに頼りません**（B5 で確かめる）。止まったジョブの後の最初の回は、写したものを `addedAt` で数えて取り除くので、写した物は少なくとも 1 時間は `latest.json` に残ります。
- 守るもの（テスト）: (1) 定数が上の**重なる場合の式**を満たすこと、(2) Feed の S3 への `PutObject` が、必ず `CacheControl`（`latest.json` は `max-age=60`、履歴は `max-age=1200`）と gzip の `Content-Encoding` を付けること、(3) ジョブが全部を写してから `addedAt` が 1 時間より前のものだけを取り除くこと。警告: ジョブが 2 時間動いていない時、`latest.json` が大きくなりすぎた時（生で **10 MB**）。B5 では、管理された方針が `Cache-Control` のない物を、キャッシュしない、または TTL 0 で再検証するか（**未確認**）も確かめる。
- `latest.json` の各項目は `PublishedKillmail` に **`addedAt`（`latest.json` に入った時刻）** を足したもので、ジョブはこれで取り除きます（zKillboard の公開の時刻 `publishedAt` だと、遅れて来たものやさかのぼって読んだものが、1 時間残らずに消える）。同じ `id` の再公開は、`sequence` が最大の1件だけを残します。
- **書き手が複数いる:** `latest.json` を書くのは、毎分の回と1時間ごとのジョブです。
  - ジョブは**毎時 5 分**に起動し（毎分の回の「毎時 0 分」とぶつからない）、Scheduler の時間幅（flexible time window）は**付けません**。
  - 同じ関数の**予約同時実行は 1**。ジョブの実行中は、毎分の回が起動できず飛ばされます（R2Z2 の位置は残るので、データは失われず、次の回で追いつく）。この時、Scheduler の非同期呼び出しの再試行の設定（`MaximumRetryAttempts` と `MaximumEventAgeInSeconds`）は、毎分の回は再試行なし・古い起動は捨てる、ジョブは再試行ありにする（値と挙動は**未確認**。B2）。
  - ジョブの時間の見積もり: 星系の履歴を並列で書く（並列数は設定）、Lambda のタイムアウトは 15 分以内、途中で終わっても続きから同じ結果になる（冪等。星系ごとに `id` で重複を除くため）。S3 への書き込みの失敗は、次の回でやり直す。
  - 保険として、S3 の条件付き書き込み（`If-Match`、`If-None-Match`）で、二重に書く事故を防げる（**未確認**。使うかは B4 で決める）。
  - アカウントの Lambda の同時実行の上限が小さく、予約同時実行を取れない新しいアカウントがありえます。**B1 の確認項目**（上限を引き上げる申請が要るかを見る）。

### 抜けの検出（WebSocket にスナップショットを載せない理由）

- キルメールは R2Z2 の番号 `sequence` を持ち、`latest.json` は `lastSequence` を持ちます。**先に WebSocket をつなぎ**、その後 `latest.json` を取って、次の規則を使います（仕様書の本文は [openapi-files.yaml](openapi-files.yaml)）。
- **`knownLast`**: 画面が「ここまで揃っている」と考える番号。取った `latest.json` では `lastSequence`。通知は、番号が `knownLast + 1` の時だけ進めます。`omitted` の項目も `sequence` を持ちます。
- 番号が `knownLast + 1` より大きい通知は、抜けの疑い。標準の SQS は順序を保証しないので、**数秒（提案: 5 秒）待ち**、間の番号が届けば何もしません。
- 取り直しは **`latest.json?fresh=<値>`**（他の誰も使っていない値）で行い、ブラウザとエッジの古い写し（最大 60 秒 + 60 秒）を避けます。初めてつなぐ時の値は現在時刻、抜けの時は受けた最大の番号。サーバーは無視します。**CloudFront が問い合わせ文字列を鍵に入れるか（管理された方針 `UseOriginCacheControlHeaders-QueryStrings`）は未確認**（B5）。リクエストの `Cache-Control: no-cache` は CloudFront が使わないので、これは選びません。
- 取り直した後、`knownLast = lastSequence`（`max` は使わない）。**`lastSequence` が受けた最大の番号以上**なら、間の番号は本当に存在しない（R2Z2 の番号の欠け）と見なして終わります（同じ欠けで繰り返さない）。**未満**なら、取った物が古いので、30 秒後、60 秒後に取り直します（**上限 3 回**。提案。実測で調整）。それでも足りなければ、受けた最大の番号を `knownLast` にして、次の抜けを待ちます。
- 再生の手順はありません。WebSocket は新しい出来事だけを運びます。理由は [ADR 0023](../adr/0023-websocket-realtime.md)。

### 転送量の見積もり

- 式: **利用者の数 × 1人あたりの `latest.json` の取得回数（初回 + 取り直し + 再検証）× `latest.json` の gzip の大きさ**（+ 履歴）。数字は、B4 の実測（gzip の大きさ、1時間のキル数、取り直しの頻度）を入れて出す。取り直しの上限（30 秒に1回以内の規則）が、頻度の上限になる。
- 圧縮は Feed が書く時に行います（`Content-Encoding: gzip`。手元の server も同じ）。CloudFront の自動圧縮は、10 MB の上限と、管理された方針で効くかが未確認なので頼りません。

## スタック

素の CloudFormation（SAM は使わない）。サービスと環境ごとに分けます。

| スタック | 中身 | 更新 |
|---|---|---|
| `ci`（1つ） | GitHub の OIDC、dev と prod のデプロイのロール、成果物の S3 | 手で |
| `feed-<env>-stateful` | S3、SNS（live と staged）、DynamoDB、Lambda の IAM ロールと LogGroup | すぐ本番に効くので、前の版と合う変更だけ |
| `feed-<env>-release` | Lambda の関数（コードはリリースごとの S3 のキー）と Version、呼び出しの権限 | リリースごと |
| `feed-<env>-switching` | Scheduler の定期起動（毎分と1時間ごと。live と staged）の向き先 | 切り替え |
| `feed-prod-access` | 本番の Feed の S3 のバケットポリシー（4つの配信に `s3:GetObject` と **`s3:ListBucket`** を許す。`ListBucket` がないと、無い物が 404 でなく 403 になり、「許可がない」と区別できない） | 配信を作った後 |
| `app-<env>-stateful` | 画面の S3、DynamoDB、KMS の鍵、SQS と DLQ（live と staged）、本番の Feed の SNS の購読、Lambda の IAM ロールと LogGroup、WebSocket の API 本体 | 同上 |
| `app-<env>-release` | Lambda の関数と Version、REST API（`Body` を仕様書から作る）と Deployment、WebSocket のルートと統合と Deployment、呼び出しの権限 | リリースごと |
| `app-<env>-switching` | REST と WebSocket の Stage（live と staged。流量制限を含む）、EventSourceMapping、API キーと使用量プラン | 切り替え |
| `app-<env>-edge` | CloudFront（2つ）、Functions、OAC、鍵グループ、DNS。証明書は `us-east-1` | まれに |

- `release` の Version と Deployment と **Lambda の呼び出しの権限（Permission）** は、論理 ID にリリースのハッシュを入れて毎回作り直し、`DeletionPolicy` と `UpdateReplacePolicy` を `Retain` にします。Retain がないと、置き換えの時に本番が指している版と、その権限が消えます。
- **新しい関数のコードを、stateful を更新せずに版にする:** 関数（`AWS::Lambda::Function`）は release のスタックに置き、コードをリリースごとの S3 のキー（成果物のハッシュ）にして、毎回更新します。Version は、その更新の後に作ります。ロール、LogGroup、DynamoDB は stateful に残り、リリースでは変わりません。
- **release から switching へ値を渡す:** Version の ARN と Deployment の ID は、デプロイの手順が release の出力から読み、switching の**パラメーター**（または SSM Parameter Store）に入れます。`Fn::ImportValue` は、使われている間は出力を変えられないので使いません。
- **WebSocket の枠:** API 本体は stateful、ルートと統合（Version の ARN）と Deployment は release、Stage（live と staged）は switching に置きます。REST と同じ分け方です。
- Feed のバケットのポリシーは、配信の ID が決まらないと書けないので別のスタックにします（`app-*-edge` と `feed-*-stateful` が互いを待たないため）。

## Blue/Green（`live` と `staged`）とデプロイ

**枠は `live` と `staged` の2つで固定し、版を入れ替えます（提案）。** staged の CloudFront はいつも `staged` の枠を向きます。切り替えの前は `staged` に次の版があり、戻す時は `live` を前の版に向け直します。色を交互にすると、切り替えのたびに本番の CloudFront の向き先を変えることになるためです。

```mermaid
flowchart TB
  cfl["本番の CloudFront"] --> sl["Stage live"] --> v1["版 N"]
  cfg["本番 staged の CloudFront"] --> sg["Stage staged"] --> v2["版 N+1"]
  t["SNS（本番 Feed）"] --> ql["SQS live"] --> v1
  t --> qg["SQS staged（試す時だけ読む）"] --> v2
```

### タグと反映先（提案）

同じリポジトリで、Feed と Map/Intel をタグで分けます。タグは2種類だけで、**開発用（snapshot）と本番用（semver）が名前で見分けられます。** サービスの名前は `feed` と `app` です。

| 種類 | 形 | 例 | 作る人 | 反映先 |
|---|---|---|---|---|
| snapshot | `<service>-v<X.Y.Z>-snapshot.<N>` | `app-v1.3.0-snapshot.5` | main へのマージで自動 | dev |
| semver | `<service>-v<X.Y.Z>` | `feed-v1.2.0` | 利用者が手で | prod（承認の後に切り替え）と GitHub Release |

- main へのマージで、変わったサービスの snapshot タグを自動で付け、そのまま dev に反映して切り替えます。共有のコードが変わった時は、両方のサービスに付けます。サービスと対象のパスの対応は、ワークフローに書きます。
- `X.Y.Z` は、そのサービスの最新の semver タグの次のマイナス版（最初は `0.1.0`）です。`N` は、同じ `X.Y.Z` の snapshot の数で、1から増えます。`1.3.0-snapshot.5` は semver の約束どおり `1.3.0` より前です。
- 本番に出すには、利用者が **dev に反映済みの snapshot のコミット**に semver タグを付けます。ワークフローは、そのコミットの成果物（snapshot の時に作って保存したもの）をそのまま使い、作り直しません（確かめたものと同じものが本番に行く）。
- 版の選び方は利用者が決めます。壊す変更（[openapi.yaml](openapi.yaml) の「版」）を入れる時はメジャー、機能の追加はマイナス、直すだけならパッチ。`X.Y.Z` は、最新の semver タグより大きくなければ拒みます。snapshot が付いていない、または dev の反映が失敗したコミットへの semver タグも拒みます。
- GitHub のタグの規則（ruleset）で、semver タグを作れる人を利用者に絞り、snapshot タグはワークフローだけが作る、という形にします（**ruleset でタグの作成者をこのように絞れるかは、公式の文書で未確認**）。
- snapshot タグは、30 日たったものを週1回のワークフローで消します（本番に上げたコミットのものは残す）。
- Actions のトークンで付けたタグは、別のワークフローを起こさないので、タグを付けるワークフローが、そのまま dev への反映までやります。
- 版の文字列は成果物に入れ、`/api/health` に出します。

```mermaid
flowchart LR
  m["main へマージ"] --> t1["snapshot タグ（自動）"] --> d["dev の staged に反映、確認、live へ切り替え"]
  tag["semver タグ（手）"] --> g["prod の staged に反映（同じ成果物）"] --> c["staged で確認"] --> ap["GitHub の承認"] --> sw["live を切り替える"] --> rel["GitHub Release"]
```

### 切り替えの決まり

- 本番の経路（Stage、EventSourceMapping、定期起動）は、いつも版（Version）を指します。`$LATEST` は指しません。
- **版の中に枠ごとの設定を焼き込みません。** どちらの枠かは、呼び出し（REST と WebSocket はステージ変数、SQS はキューの ARN、定期起動は入力）から決め、その枠の設定（画面のオリジン、EVE アプリ、出力先）を読みます。こうしないと、確かめた版をそのまま `live` に移せません。
- 画面は `releases/<タグ>/` に置き、`staged/` と `live/` へ複製します。`assets/` を先に、`index.html` を後にし、古いファイルは消しません（開いたままのタブが読むため）。
- 切り替えは API、画面の順。戻すのは画面、API の順です（[openapi.yaml](openapi.yaml) の「版」）。
- `staged` の Feed は、別の S3 の接頭辞（`staged/killmails/v1/`）と別の SNS に出します。定期起動は止めておき、手で1回ずつ動かして確かめます。その出力を読む方法:

| 試すもの | 読む側の設定（切り替えのスタックのパラメーター `feedSlot`） |
|---|---|
| 新しい app（staged） | `feedSlot = live`（既定）: staged のキューは live の Feed の SNS を購読し、staged の配信の `/killmails/*` は live の Feed の S3（接頭辞なし）を読む |
| 新しい Feed（staged） | `feedSlot = staged`: 試す側の app の staged のキューが、staged の SNS を購読し、staged の配信の `/killmails/*` のオリジンのパスが `staged/` になる。終わったら `live` に戻す |
- DynamoDB は両方の枠で共有します。保存の形は、前の版でも読める変え方にします。
- CodeDeploy と canary は最初は使いません（提案）。

## Feed の送信元 IP（未解決の危険）

R2Z2 は、1つの IP が毎秒 15 回を超える、UTC の 1 分間に 404 が 50 回を超える、または `sequence.json` が 1 分に 10 回を超えると、その IP を 1 時間締め出します（404 の後は 6 秒以上待つ決まり。今のクライアントは、これよりずっと控えめで、403 と 429 では 1 時間待つ。[ADR 0014](../adr/0014-killmail-feed.md)）。Lambda の送信元 IP は、AWS が公開しておらず、ほかの利用者と共有されるかも分かりません。**共有されていれば、他人の使い方のせいで締め出される恐れがあります。** 今は確かめられていません。

分かっていること（調べた事実）:
- VPC の外の Lambda は、IPv6 で外に出られません。IPv4 の送信元は決められません。
- dual-stack の VPC の中の Lambda は、IPv6 で外に出られ、その IP は自分のサブネットの範囲になります（egress-only インターネットゲートウェイ）。r2z2 と zkillboard には AAAA レコードがあります。
- ESI（`esi.evetech.net`）と `login.eveonline.com` には AAAA レコードがありません。**ESI を呼ぶ Lambda は VPC の外に置きます。**
- DynamoDB と S3 のゲートウェイエンドポイントは無料ですが、IPv4 だけです。NAT ゲートウェイは月に数十ドルかかるので使いません。

進め方:
1. **まず測る（試験 S2。[refactoring-plan.md](refactoring-plan.md#先に確かめること)）。** B4 の Feed を作る前に、使い捨てのスタックの Lambda が、Feed と同じ規則で R2Z2 を読む試験を、毎分、7 日間、続ける。成功の条件は、403 と 429 が 0 回。送信元 IP も記録する。
2. 出るなら、**zKillboard を読む関数と、ESI で名前を付ける関数を分ける。** 読む関数だけを dual-stack の VPC に置き、DynamoDB と S3 のゲートウェイエンドポイントで、生のキルメールと読んだ位置を保存する。名前を付けて、ファイルを書き、SNS に出す関数は VPC の外に置き、S3 への書き込みのイベントで起こす。同じ試験をやり直す。
3. それでもだめなら、安く固定 IP を得る手を検討する。NAT ゲートウェイより安い、小さな EC2 の NAT インスタンスと固定 IP（Elastic IP）。費用と運用の手間は、まだ見積もっていない。

確かめていない点: Lambda の IPv6 の IP を R2Z2 が1つの送信元として数える範囲（`/64` ごとか）、dual-stack の Lambda から r2z2 への実際の到達、読む関数が SNS に触れないことで足りるか（SNS にゲートウェイエンドポイントはない）、分けた時の遅れ、NAT インスタンスの費用。

## REST API Gateway の定義（[ADR 0028](../adr/0028-rest-api-defined-by-the-spec.md)）

REST API は仕様書（[openapi.yaml](openapi.yaml)）から作ります。どの操作も、**Hono の1つの Lambda** に、Lambda プロキシ統合でつなぎます。

```mermaid
flowchart LR
  spec["openapi.yaml（AWS のものを書かない）"] --> build["scripts/build-gateway-spec.mjs"]
  aws["統合の定型、API キー、検証の種類"] --> build
  ver["Lambda の Version の ARN"] --> build
  build --> body["RestApi の Body"]
  body --> dep["Deployment（リリースごと）"]
  dep --> stl["Stage live"]
  dep --> sts["Stage staged"]
  stl --> fn["Lambda api（Hono）"]
  sts --> fn
```

- 手順は、`openapi.yaml` の全操作（`POST /api/v1/file-grants` を含む。ファイルの仕様書は渡さない）を取り、全操作に `x-amazon-apigateway-integration`（`aws_proxy`、Version の ARN）、API キーの要求、パラメーターの検査を足します。`components/schemas`、本文、`x-` の印、`example` は渡しません。
- 仕様書と Hono のルーティングは1対1で、CI が両方向で確かめます（メソッドとパス、返す状態コード）。
- `RestApi` の本文はリリースごとに変わり、Deployment はその時のスナップショットです。`live` の Stage は前の Deployment を指したままなので、新しい版の本文を入れても `live` は変わりません。切り替えは、`live` の Stage の Deployment の ID を替えます。
- 流量制限と使用量プランは、仕様書ではなく Stage の `MethodSettings` と `UsagePlan` です。
- 1つの Lambda なので、Lambda の呼び出しの権限は Version ごとに1つです。

## Lambda と保存

| Lambda | きっかけ | 注意 |
|---|---|---|
| `feed` | 毎分、と1時間ごと（履歴。2つ目の Scheduler。同じ関数で、別の入力） | 予約同時実行 1（staged の手の起動と重なると片方が後回しになり、次の回で追いつく）。非同期の再試行はしない。1回は1分より短く終え、続きは次の回。読んだ位置は枠ごと |
| `api` | REST | 29 秒以内に答える（API Gateway の既定の上限） |
| `connect` | `$connect` と `$disconnect` | 接続を DynamoDB に書き、消す |
| `fanout` | SQS | 消えた接続（410）は削除する |

- 読む順は「ウォーム状態のメモリ、DynamoDB、ESI」です。読んだ位置やトークンは、メモリだけに置きません。
- SQS は標準キュー。保持は 10 分（古い通知は役に立たず、開き直せばファイルで埋まる）。DLQ は 14 日（DLQ の期限は元の送信時刻から数えるため、長くする）。
- DynamoDB は集約ごとに `pk = <種類>#<キー>`（[ADR 0009](../adr/0009-key-based-storage.md)）。接続だけは「枠の接続を全部」引くので、`pk = connection#<枠>#<シャード 0〜7>`、`sk = <接続 ID>` にします（1つの枠の全部を1つのパーティションに置くと、接続が増えた時に偏るため。fanout は8つのシャードを順に Query し、ページを最後まで読む）。ログアウトで、そのセッションの接続を切るために、セッションの識別子のハッシュで引く GSI を足します。接続の行には TTL（2 時間 + 余裕で 3 時間）を付け、切れた接続が残らないようにします。
- API Gateway のステージに流量制限を掛けます（値は #183）。
- 後で足す共有（コーポ・アライアンス）のために、持ち主のキー（*OwnerId*）は `character:` に加えて `corporation:`・`alliance:` を取れる形にします。パスも `/characters/{id}/...` と同じ形で `/corporations/{id}/...` を足せます。利用者の設定に共有の許可の項目を足せるようにします。今は作りません。

## 手元との違い

application 層は同じです。入口（手元は `main.ts`、クラウドは Lambda のハンドラ）が、それぞれのアダプタを登録します。ビルドの切り替えはせず、画面のビルドは1つです。

| ポート | 手元 | クラウド |
|---|---|---|
| 保存 | SQLite、メモリ | DynamoDB |
| Feed のファイル | `~/.yomawari/r2z2-feed.sqlite`（と `.lock`）の状態を、server が仕様書と同じ形のファイルとして返す（セッションを確認。キャッシュの見出しも同じ値） | S3 と CloudFront |
| ドメインイベント | プロセス内の非同期の通知 | SNS と SQS |
| 画面への送信 | Node の WebSocket サーバ | API Gateway の `@connections` |
| 接続のチケット | 期限付きの券 | SigV4 の署名付き URL（または署名付きチケット） |
| ファイルの許可 | 何もしない（`/killmails/*` がセッションを確認） | 署名付き Cookie |
| トークンの暗号化 | しない | KMS |
| Feed の起動 | 同じプロセスで繰り返す（今の間隔）。履歴は1時間ごと、同じプロセスのタイマー | Scheduler で毎分。履歴は2つ目の Scheduler で1時間ごと（同じ関数に `{job: history}` を渡す） |

手元は1つのコマンドで起動し、自分の Feed を動かします。

## 今ある機能の置き場所

パスは [openapi.yaml](openapi.yaml)、今の名前との対応は [refactoring-plan.md](refactoring-plan.md) の R1 の表にあります。キャッシュの有無は実装の都合で、どの場合も同じ API があります。

| 機能 | クラウドでの置き場所 |
|---|---|
| ヘルスチェック | そのまま。ログイン不要 |
| ログイン、コールバック、ログアウト、今のログイン | api。セッションは DynamoDB。ログアウトで接続を切り、署名付き Cookie を消す |
| 利用者の設定（`Settings`） | api と DynamoDB |
| Ansiblex（`JumpBridgeSet`） | api と DynamoDB |
| 星系の検索、周辺の地図（`Neighborhood`） | api（宇宙のファイルを同梱）。周辺の地図は今の画面が使っていないが残す |
| 宇宙のファイル、船名 `ships.json` | 画面の静的ファイル（`ships.json` はブラウザの Intel の解釈で使う） |
| 主権（`Sovereignty`）と同盟の名前 | api（ESI。生のデータだけ。味方かどうかはブラウザ） |
| 宇宙の活動（`SystemActivity`、ESI の1時間の統計） | api。直近キルの数は、ブラウザがキルメールから数える |
| 直近のキル、地図の報告、一覧（`Feed`） | **API をなくす。** ブラウザが `killmails` のファイルと通知から計算する |
| 星系のキルの一覧 | **API をなくす。** 新しい分は `latest.json` から、古い分は星系の履歴のファイルから、画面が合わせる |
| zKillboard の星系の一覧の取得と保存 | なくす（[ADR 0022](../adr/0022-feed-service-and-domain-events.md)） |
| ギャングの検出 | **API をなくす。** ブラウザが `latest.json`（ふだん 1〜2 時間分）と自分の Intel から計算する |
| ローカルの分析 | 名前から `characters`（`PilotProfile`）、`corporations`、`combat-records` を引き、判定とギャングの突き合わせはブラウザ |
| 味方の判定（`StandingResolver`） | ブラウザ。`characters/{id}` と `contact-lists` から決める |
| Intel の取り込みと報告 | **API をなくす。** ブラウザで解釈し、名前だけ `characters` で引く |
| 現在地 | Local のログが先。ESI は予備（api） |
| キルメールのファイルの許可 | **クラウドだけ**（署名付き Cookie）。手元は何もしない（server がセッションを確認）。web は小さなポートを通す |
| ゲームの操作（接続中か、目的地、情報の窓） | api。命令は再試行しない |
| 敵の知らせ、別の窓、追跡、地図の位置の記憶 | ブラウザだけ。変えない |
| R2Z2 の読み取り | Feed |
| SDE の取り込み | 開発の時のコマンドのまま |
| About、ライセンス | 画面の静的ファイル |
| 常駐ログ読みアプリ（agent） | 作らない（[ADR 0026](../adr/0026-browser-reads-intel-and-local-moves.md)） |

## 確かめていないこと

| 内容 | 確かめ方と時期 |
|---|---|
| WebSocket の `$connect` が、クエリの SigV4 署名（署名付き URL）を受けること、期限が守られること。公式の文書で確かめられたのは、接続が最長2時間、無通信 10 分で切れる（変えられない）ことだけ。署名の期限は、接続するまでの時間だけを縛る意図で、接続の寿命は縛らない。署名付き URL の寿命は、署名に使う認証情報の寿命にも縛られる | **使い捨てのスタックで小さな試験（S1）をしてから、R9 に入る。** だめなら、`$connect` の Lambda が確かめる署名付きチケットにする（手元と同じ形） |
| Lambda の送信元 IP が共有されるか、R2Z2 に締め出されるか（上の節） | 使い捨てのスタックで7日間測る（S2）。B4 の前に結論を出す |
| EVE の開発者アプリ1つに戻り先 URL を複数登録できるか（CCP の文書は「登録した URL のうちの1つ」と書く）。アプリを4つに分ける決定は変わらない | B1 |
| Local のログの移動の行の形（言語ごとの文言、星系名が翻訳されるか） | R10 の最初 |
| 同じ Deployment を2つの Stage に割り当て、ステージ変数で枠を分ける形が、CloudFormation で期待どおり更新できるか | B2 |
| AsyncAPI の WebSocket のバインド（`0.1.0`）は、クエリを書けるが認証の書き方を決めていない。SigV4 に当たるセキュリティの型もない（`httpApiKey` で近似）。Spectral と OpenAPI の検証は、手元で3つの仕様書に通した（このリポジトリの PR の時点）が、AsyncAPI の `$ref` の扱いは使っていない（互いを参照しない） | R1b で CI に入れる時 |
| EventBridge Scheduler が Lambda の版を指せること、API Gateway の Deployment の挙動（公式の文書は読まず、一般の知識で書いた） | B2 |
| REST の読み込み（試験 S4）: 知らない `x-` の項目（`x-group`、`x-domain`、`x-planned`）を無視するか、警告にするか。API キーの要求と、パスのパラメーター、`OPTIONS` と CORS の扱い（同じオリジンなので要らない前提）。読み込みの大きさの上限。`aws cloudformation package` が `Body` の手元のファイルを S3 に上げるか。公式の文書で確かめたのは、3.0 を読み込めること、非対応のキーワード（`nullable`、`example`、`default`、別のファイルへの `$ref` など）、`securitySchemes` が `apiKey` だけであること、ルートの `security` を使わないことまで | **B2 の前に S4** |
| Lambda の同時実行の上限（予約同時実行を取れるか）、Scheduler の非同期呼び出しの再試行の設定の挙動、S3 の条件付き書き込み | B1、B2、B4 |
| API Gateway のアクセスログの形式が、名前の問い合わせ（GET の問い合わせ文字列）を含めずに書けること | B6 |
| 費用（S3 の書き込み、WebSocket の通数、`latest.json` の転送量）。ファイルは小さく、書き込みは予測しやすい（毎分 1 回 + 1時間ごとのジョブ）。それ以上の数字は、実測するまで出さない | S2 と B4 で実測（B6 で見直す） |
| `latest.json` の大きさ（生と gzip。1〜2 時間分）、1時間のキル数、1時間に新しいキルのあった星系の数、ジョブの所要時間。大きすぎれば、地域で分けるか、ジョブの間隔を短くする | S2 と B4 の実測で決める |
| 履歴のジョブの間隔（1 時間）、ジョブの遅れ、履歴の `max-age`（20 分）が、`2 × max-age + 遅れ < 1 時間` を満たすこと。管理された方針が、`Cache-Control` のない物を、キャッシュしないか TTL 0 で再検証するか。`Age` をブラウザが数えるか。問い合わせ文字列（`fresh`）が鍵に入るか | B4、B5 で実測。値は設定 |
| CloudFront の標準ログとリアルタイムログは、問い合わせ文字列も記録する（名前の検索の GET に名前が入る）。ログを有効にしないか、リアルタイムログから `cs-uri-query` を外す | B6 |
| 署名付き Cookie の要求を CloudFront が保存するか、`private` で保存をやめるか | B5 |
