# クラウドの最終形

状態: 案（イシュー #172。決まったことは [ADR 0020](../adr/0020-aws-serverless-and-stacks.md)〜[0029](../adr/0029-shared-domain-package.md) に書く）。今の手元の構成は [../architecture.md](../architecture.md) です。

| 文書 | 中身 |
|---|---|
| この文書 | 全体の図、データの流れ、認証、デプロイ、機能の置き場所 |
| [infrastructure-design.md](infrastructure-design.md) | AWS 基盤設計の正本（2026-12-17 確定。サービス別 CFn 構成・命名・DynamoDB 物理 1 テーブル・Canary 昇格/切り戻し・既存未反映定義の引き継ぎ） |
| [openapi.yaml](openapi.yaml) | REST（`/api/` のパスだけ。OpenAPI 3.0.3）。決まり（版、認証、エラー、キャッシュ）も中に書く |
| [openapi-files.yaml](openapi-files.yaml) | Feed のキルメールのファイル（`/killmails/v1/**`） |
| [asyncapi.yaml](asyncapi.yaml) | WebSocket と Feed の SNS のメッセージ。決まり（重複、順序、大きさ、版）も中に書く |
| [Issue #212](https://github.com/4moda/yomawari/issues/212) | クラウドに載せる前のリファクタリングの順番と進捗 |

- 仕様書の決まりは、**仕様書の YAML を正**とし、ここには書き写しません。決めた理由は ADR に書きます。
- 3つの仕様書は互いを参照せず、重なるスキーマは同じ名前で書いて、CI が等しさを確かめます（[ADR 0027](../adr/0027-wire-schemas-follow-the-domain.md)）。
- 仕様書にある CloudFront や API Gateway などの名前は、クラウドの構成の説明です。手元の server も同じ契約を守ります。
- パスとメッセージの名前は、ドメインモデルの名前（[用語集](../domain/glossary.md)）に合わせます。

## 全体

AWS のサーバレス。リージョンは東京（`ap-northeast-1`。CloudFront の証明書だけ `us-east-1`）に決めます。アカウントは1つで、開発（dev）と本番（prod）は IAM ロールで分けます。サービスは Feed（zKillboard を読む）と Map/Intel（画面と利用者向けの API）の2つです。

```mermaid
flowchart LR
  zkb["zKillboard R2Z2"]
  ccp["EVE SSO / ESI"]
  browser["ブラウザ"]

  subgraph feed["Feed（本番）"]
    sch["Scheduler 毎分"] --> feedfn["Lambda feed"]
    feedfn <--> feeddb[("DynamoDB 読んだ位置")]
    feedfn --> files[("S3 killmails/v1/")]
    feedfn --> topic["SNS"]
  end

  subgraph app["Map/Intel（dev と prod のそれぞれ）"]
    cf["CloudFront"] --> web[("S3 画面")]
    cf --> httpapi["API Gateway HTTP API (/api/{proxy+})"] --> apifn["Lambda api (Hono)"]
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
  browser <-->|"SigV4 署名付き URL"| ws
  apifn <--> ccp
  feedfn -->|"名前と略称"| ccp
```

- Feed には dev もありますが、定期起動は普段止めます。**Map/Intel は dev も prod も、本番の Feed だけにつながります。**
- Feed は CloudFront を持ちません。S3 は非公開で、Map/Intel の CloudFront だけが読みます。
- ブラウザが ESI を直接呼ぶことはありません。名前の解決も、server の API を通ります。
- server はキルの集計（地図の印、ギャング、味方の区別）をしません。全員に同じファイルと通知を配り、**ブラウザが自分の連絡先と Intel を合わせて計算します**。server が出すのは、ドメインの生の資源（連絡先、キルメール、主権など）です。
- ローカル分析（Capsuleers）は、zKillboard のキャラクター統計 API のレート制限・IP バンリスクが高いため、クラウド移行にあわせて機能を落とします。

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
  S->>F: 毎分
  F->>F: 読んだ位置・締め出し・前回履歴書き出し時刻を DynamoDB から読む
  F->>Z: 位置から先端（404）まで読む
  F->>O: latest.json を書く（前回から1時間経過していれば星系の履歴も書き、latest.json をトリム）
  F->>N: killmail.observed（新しいキルがある時だけ）
  F->>F: 読んだ位置と履歴書き出し時刻を保存する
  N->>Q: 環境ごとのキューへ
  Q->>L: まとめて受ける
  L->>B: WebSocket でそのまま配る
```

- 名前、略称、艦種は Feed が付けます（全員に同じで、利用者ごとに聞かずに済むため）。
- R2Z2 の制限（[ADR 0014](../adr/0014-killmail-feed.md)）は守ります。位置、締め出し、直近の 404、前回の履歴書き出し時刻は DynamoDB に置きます。
- 新しいキルがない回は WebSocket に何も送りません（`feed.status` は廃止）。無通信タイムアウト（10 分）で切れた場合はクライアントが自動再接続します。Feed の状態（`coverage`）は `latest.json` から確認します。
- メッセージの決まり（重複、順序、大きさ）は [asyncapi.yaml](asyncapi.yaml) にあります。

### 開いた時と再接続

```mermaid
sequenceDiagram
  participant B as ブラウザ
  participant A as HTTP API
  participant W as WebSocket
  participant C as CloudFront
  B->>A: GET /api/v1/sessions/current
  A-->>B: セッション + WebSocket URL（署名付き） + 署名付き Cookie（クラウドのみ）
  B->>A: GET /api/v1/characters/{id}/contact-lists
  B->>W: 接続（先）
  B->>C: GET /killmails/v1/latest.json（その後）
  W-->>B: 以後の killmail.observed
  Note over B: 先に接続してから取り、id で重ねる。抜けの規則は下の「抜けの検出」
  B->>C: 星系を選んだ時に /killmails/v1/systems/{id}/history.json（新しい分は latest.json から画面が絞る）
```

### Intel と現在地

- ブラウザがログを読み、ブラウザで解釈します（server と同じコード）。名前の解決は `GET /api/v1/characters?name=...` で server に聞きます（候補の名前だけを送り、行や発言は送りません。server は問い合わせの名前を保存せず、ログにも書きません）。
- 解釈した報告は、既定では server に送りません。共有、分析、解釈の改善への送信は、利用者が許可した時だけの機能として後で作ります。
- 現在地は Local のログの移動の行だけから取ります。ファイル名末尾のキャラクター ID（`Local_YYYYMMDD_HHMMSS_<characterId>.txt`）とログイン中のキャラクター ID を照合して対象ファイルを自動判別します（将来複数キャラクターに対応した際は、画面で選んだ基準キャラクターで切り替えられるようにします）。ログを使えない人は ESI（`GET /api/v1/characters/{id}/location`）を5分ごとと手動の更新で聞き、敵の通知はオフです。ログも権限もなければ、現在地を使う機能は使えないと表示します。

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
  A-->>B: セッション Cookie + 署名付き Cookie（クラウドのみ）
  B->>A: GET /api/v1/sessions/current
  A-->>B: セッション + WebSocket SigV4 URL（5分） + 署名付き Cookie（1日、クラウドのみ）
```

| 入口 | 守り方 |
|---|---|
| REST（HTTP API） | セッションの Cookie を Hono のミドルウェアで確かめる（authorizer と Cognito は使わない）。直接アクセスへの耐性は HTTP API のスロットリング＋Lambda 同時実行上限で担保する |
| WebSocket | `$connect` は `AWS_IAM`。`GET /api/v1/sessions/current` が、署名専用の最小権限 IAM ロール（`execute-api:Invoke` のみ）へ `sts:AssumeRole`（15 分の一時認証情報）して SigV4 署名付き URL（有効期限 5 分。キャラクター ID とセッション識別子のハッシュを署名に含める）を発行する。**未確認の前提**（試験 S1）で、だめなら `$connect` の Lambda が確かめる短い期限の HMAC 署名付きチケットにする |
| `/killmails/*` | **クラウドだけ**、CloudFront の署名付き Cookie（1 日。セッションより長くしない。なければ 403）。ログイン callback と `GET /api/v1/sessions/current` で発行・更新する。手元は、server がセッションを確かめる（なければ 401） |
| dev の配信全体 | 上に加えて、CloudFront Functions のベーシック認証 |

- ログイン必須は手元も同じです（テストは偽の SSO を使う）。ログインしていない人が使えるのは、画面の静的ファイル（地図のデータを含む）、ログインの入口（`/api/auth/login`、`/api/auth/callback`）、`GET /api/v1/sessions/current` と `DELETE /api/v1/sessions/current`、`/api/health`、後で作る紹介ページ（#157）だけです。
- 起動時、WebSocket 再接続時（最長 2 時間・無通信 10 分で切断）、`/killmails/*` の 403 復帰時のすべてで `GET /api/v1/sessions/current` を呼ぶだけで、セッション確認・WebSocket URL・署名付き Cookie が揃います。
- EVE のトークンは server にだけ置きます。秘密の値（Client Secret、CloudFront 署名の秘密鍵）は SSM Parameter Store の SecureString に置きます。
- EVE の開発者アプリは配信ごと（`dev` と `prod` の 2 つ。手元は今のアプリ）に分けます。

詳しくは [ADR 0024](../adr/0024-cloud-auth.md)。

## CloudFront のパス

配信は `dev` と `prod` の **2 つ**です（どちらも同じ形で、向き先が違います）。

| パス | 向き先 | 認証 | キャッシュ |
|---|---|---|---|
| `/api/*` | その環境の HTTP API。Host 以外のヘッダと Cookie を渡す | アプリのセッション | しない（管理された方針 `CachingDisabled`） |
| `/killmails/*` | 本番の Feed の S3（OAC） | 署名付き Cookie | オリジンの `Cache-Control` に従う（管理された方針 `UseOriginCacheControlHeaders`） |
| その他 | その環境の画面の S3 | なし（dev はベーシック認証） | `assets/` は長く、`index.html` は短く |

- カスタムエラー応答は使いません（配信全体に効き、API と `/killmails/*` のエラーまで `index.html` になるため）。画面はハッシュでページを切り替えるので不要です。
- WebSocket は CloudFront を通しません（API Gateway の `AWS_IAM` 署名はホスト名を含むため）。

## キャッシュの方針

ファイルの値は、**元の物の `Cache-Control` だけ**で決めます（S3 の物のメタデータに Feed が書き、手元の server は同じ定数から同じ値を返す）。`s-maxage` も `Expires` も使いません。CloudFront には管理されたキャッシュの方針を使います（`/killmails/*` は `UseOriginCacheControlHeaders`、`/api/*` は `CachingDisabled`）。仕様書は [openapi-files.yaml](openapi-files.yaml)。

| もの | `Cache-Control` | 理由 |
|---|---|---|
| `latest.json` | `no-cache, no-store`（gzip で書く） | 毎分書き換わり、毎回最新を取るため（キャッシュバスター `?fresh=` を不要にする） |
| 星系の履歴（`systems/{id}/history.json`） | `max-age=1200`（20 分）、`ETag`（304）。gzip で書く | 1時間ごとにしか変わらない。長さは、すき間なしの決まりに入る（下） |
| 画面の `assets/`（ハッシュ付き） | 長く（`max-age=31536000, immutable`） | ファイル名が変わる |
| 画面の `index.html` | `no-cache`（再検証） | 切り替えの後すぐ新しい版を読ませる |
| `data/universe.json`、`data/ships.json`（ハッシュなし） | 提案: `max-age=3600` と `ETag` | SDE の更新はまれ |
| REST: セッション、設定、現在地、オンライン、ジャンプブリッジ（Ansiblex）、周辺の地図、`/api/health` | `no-store` | 本人に固有、または毎回変わる |
| REST: 名前（キャラクター、同盟）、主権、星系の一覧、連絡先、星系の動き | `private, max-age=300` | ブラウザだけが 5 分持つ。共有のキャッシュは使わない。server 側も Lambda のウォームメモリキャッシュのみとし、永続キャッシュ（DynamoDB / S3）は初期には作らない |
| 署名付き Cookie（ファイルの許可） | 1 日。`GET /api/v1/sessions/current` で更新 | セッションの期限を超えない |

### 2つのファイルと、すき間を作らない決まり

- ファイルは2つ。`latest.json`（一覧の画面と組み立てに使う。まだ取り除いていないキルメールの全部、ふだん 1〜2 時間分。Feed が毎分更新）と、星系ごとの `history.json`（新しい 100 件以上。前回の書き出しから 1 時間経過した回に同じ毎分 Lambda 内で書く）。
- **1時間ごとの履歴書き出しとトリム**は、別のスケジュールを作らず、**毎分の Feed Lambda の中で**「前回の履歴書き出し時刻（DynamoDB に保存）から 1 時間経過していれば実行」します。これにより書き手が 1 つだけになり、競合書き込み（Lost Update）や予約同時実行によるスロットリングが起きません。
  - 実行する回は、`latest.json` の**全部**を星系の履歴に写し（`id` で重複を除き、新しい 100 件以上を残す）、その後、`latest.json` から**`addedAt` が 1 時間より前のものだけ**を取り除きます（それらは前回の履歴書き出しですでに写してある）。このため `latest.json` は 1〜2 時間分で、履歴とは重なります（画面が `id` で重複を除く）。
  - 履歴書き出しは星系ごとに並列で書き、途中で落ちても次回再実行で同じ結果になります（冪等）。履歴書き出しが終わるまで `latest.json` をトリムしないので、失敗しても何も失いません（大きくなるだけ）。
- **すき間を作らない決まり**: 履歴は、ブラウザの保存とエッジの保存が重なると、`max-age` の 2 倍まで古くなりえます。**`2 × 履歴の max-age（20 分）+ 書き出しの遅れ < 1 時間`**（40 分 + 遅れ）。
- 守るもの（テスト）: (1) 定数が上の式を満たすこと、(2) Feed の S3 への `PutObject` が必ず `CacheControl`（`latest.json` は `no-cache, no-store`、履歴は `max-age=1200`）と gzip の `Content-Encoding` を付けること、(3) 履歴書き出しが全部を写してから `addedAt` が 1 時間より前のものだけを取り除くこと。警告: 履歴書き出しが 2 時間動いていない時、`latest.json` が大きくなりすぎた時（生で **10 MB**）。
- `latest.json` の各項目は `PublishedKillmail` に **`addedAt`（`latest.json` に入った時刻）** を足したもので、トリムはこれで数えます。同じ `id` の再公開は、`sequence` が最大の 1 件だけを残します。

### 抜けの検出（WebSocket にスナップショットを載せない理由）

- キルメールは R2Z2 の番号 `sequence` を持ち、`latest.json` は `lastSequence` を持ちます。**先に WebSocket をつなぎ**、その後 `latest.json` を取って、次の規則を使います（仕様書の本文は [openapi-files.yaml](openapi-files.yaml)）。
- **`knownLast`**: 画面が「ここまで揃っている」と考える番号。取った `latest.json` では `lastSequence`。通知は、番号が `knownLast + 1` の時だけ進めます。`omitted` の項目も `sequence` を持ちます。
- 番号が `knownLast + 1` より大きい通知は、抜けの疑い。標準の SQS は順序を保証しないので、**数秒（提案: 5 秒）待ち**、間の番号が届けば何もしません。届かなければ `latest.json` を取り直します（`no-cache, no-store` なので常に最新が返り、`?fresh=` は不要）。
- 取り直した後、`knownLast = lastSequence`（`max` は使わない）。**`lastSequence` が受けた最大の番号以上**なら、間の番号は本当に存在しない（R2Z2 の番号の欠け）と見なして終わります。**未満**なら、まだ反映途中なので 30 秒後、60 秒後に取り直します（**上限 3 回**）。それでも足りなければ、受けた最大の番号を `knownLast` にして、次の抜けを待ちます。
- 再生の手順はありません。WebSocket は新しい出来事だけを運びます。理由は [ADR 0023](../adr/0023-websocket-realtime.md)。

### 転送量の見積もり

- 式: **利用者の数 × 1人あたりの `latest.json` の取得回数（初回 + 取り直し）× `latest.json` の gzip の大きさ**（+ 履歴）。数字は S2・B4 の実測を入れて出す。
- 圧縮は Feed が書く時に行います（`Content-Encoding: gzip`。手元の server も同じ）。

## スタック

> [!IMPORTANT]
> **2026-12-17 置き換え（Issue #179）:** 従来の `ci` / `feed-<env>-stateful` / `app-<env>-stateful` / `app-<env>-app` / `app-<env>-edge` 分割および `dev` / `prod` 前提のスタック構成は、**[infrastructure-design.md](infrastructure-design.md) の AWS サービス別スタック方針へ置き換えました。** 基盤設計の正本は [infrastructure-design.md](infrastructure-design.md) を参照してください。なお、リポジトリにある `infra/ci.yaml`（#247・#248）および `infra/app-stateful.yaml`（#249）はいずれも AWS 未反映の旧構成ソースであり、後続の B2 作業でサービス別テンプレートへ引き継ぎます（旧ドラフト #251 は SQS/DLQ 設計のみ再利用候補とし、接続用の別物理テーブル案は不採用）。

新方針の要点（詳細は [infrastructure-design.md](infrastructure-design.md)）:

- **素の CloudFormation・AWS サービス別の独立 YAML**（SAM・任意のネストスタックは不使用）: `infra/<cmn|ph>/<AWSサービス>-<主要機能>[-<用途>].template.yaml`。固定定数はパラメータ化しない。
- **Phase とスタック名**: `Phase` と GitHub Environment は `prd` / `dev`。スタック名は `eve-yomawari-<prd|dev|cmn>-<AWSサービス>-<主要機能>[-<version>]`（`-<version>` はリリースで入れ替えるもののみ）。予実管理タグは `Owner: eve` と `Service: yomawari`。
- **DynamoDB は Phase ごとに物理 1 テーブル**: `eve-yomawari-prd-table` / `eve-yomawari-dev-table` を `pk` / `sk` / `ttl` で論理分離し、必要なアクセスパターンに限り `gsi1`、`gsi2` …を設ける（Phase をまたぐ DynamoDB 共有はしない）。
- **基盤とアプリの疎結合**: `infra` は必要時のみ更新。`Export` は使わず、アプリのデプロイ時に既存基盤の必須 Outputs を `Phase` 明示で読み、欠損時は停止する。SSM は独立管理する設定向け。
- **アクセス境界の維持**: 本番 Feed の非公開 S3 を `dev`・`prd` 両方の Map/Intel の CloudFront OAC から読む構成（バケットポリシーは配信 ID 確定後に設定）は維持する。
- **将来 Green テストできる構成**: 環境ごとの非機密設定（画面オリジン、EVE アプリ ID 等）はコードに焼き込まず、Phase ごとに明示して渡す。

## デプロイと Canary（dev / prd 共通手順）

> [!IMPORTANT]
> **2026-12-17 更新（Issue #179）:** 基盤更新とアプリリリースの分離、Canary 昇格条件、旧版保護ルール、および未決事項の正本は [infrastructure-design.md](infrastructure-design.md#8-基盤更新とアプリリリースcanary昇格切り戻し旧版整理) と [ADR 0021](../adr/0021-blue-green-deploy.md) です。旧記述にあった「本番承認が GitHub 承認で確定・実装済み」とする前提は置き換え済みです。

**Green 環境（`staged` 配信・専用 EVE アプリ）は作りません。** 代わりに **`dev` も `prd` も同じ Canary デプロイ手順**を使い、本番更新時の手順ミスを防ぎます（[ADR 0021](../adr/0021-blue-green-deploy.md)）。

### タグと反映先

同じリポジトリで、Feed と Map/Intel をタグで分けます。タグは2種類だけで、開発用（snapshot）と本番用（semver）が名前で見分けられます。サービスの名前は `feed` と `app` です。

| 種類 | 形 | 例 | 作る人 | 反映先 |
|---|---|---|---|---|
| snapshot | `<service>-v<X.Y.Z>-snapshot.<N>` | `app-v1.3.0-snapshot.5` | main へのマージで自動 | `dev`（Canary 1 分観測後に自動昇格） |
| semver | `<service>-v<X.Y.Z>` | `feed-v1.2.0` | 利用者が手で | `prd`（Canary + Taiga 承認後に 100% 昇格）と GitHub Release |

- main へのマージで、変わったサービスの snapshot タグを自動で付け、そのまま `dev` に Canary デプロイします。共有コードが変わった時は両方に付けます。
- 本番に出すには、利用者が **`dev` で成功した snapshot のコミット**に semver タグを付けます。ワークフローはそのコミットの成果物をそのまま使います（作り直さない）。
- 版の文字列は成果物に入れ、`/api/health` に出します。

```mermaid
flowchart LR
  m["main へマージ"] --> t1["snapshot タグ（自動）"] --> d["dev へ Canary デプロイ（1分観測） → 自動昇格 → 旧 Version 整理"]
  tag["semver タグ（手）"] --> g["prd へ Canary 開始（同じ成果物）"] --> ap["確認・Taiga 承認（方式未決）"] --> sw["100% へ昇格 → 旧 Version 整理"] --> rel["GitHub Release"]
```

### Canary と切り替えの決まり

- `infra`（基盤）の更新とアプリリリースは分けます。
- Lambda は新 `Version` を作り、`Alias` の重み付けで段階的に移行します。**`dev` はカナリアを 1 分観測して自動昇格**し、**`prd` は Taiga のみが 100% 昇格を承認**します。
- 失敗時は旧版へ切り戻します。旧 Version の整理では **直近 3 版と参照中の Version を保護**します。
- **未決事項:** 自動ロールバックの発火条件（ヘルスチェック・エラー率等）および本番承認の実装方式（GitHub 非公開リポジトリのプラン制約時の代替を含む）は別途決定します（現時点で承認機構は未構築）。
- 画面は `releases/<タグ>/` に置き、配信先の S3 へ複製します（`assets/` を先に、`index.html` を後に）。古いアセットは一定期間残します（開いたままのタブが読むため）。
- 切り替えは API、画面の順。戻すのは画面、API の順です（[openapi.yaml](openapi.yaml) の「版」）。
- DynamoDB は新旧の版で共有するため、保存の形は前の版でも読める変え方にします。

## Feed の送信元 IP（未解決の危険）

R2Z2 は、1つの IP が毎秒 15 回を超える、UTC の 1 分間に 404 が 50 回を超える、または `sequence.json` が 1 分に 10 回を超えると、その IP を 1 時間締め出します（今のクライアントはこれよりずっと控えめ。[ADR 0014](../adr/0014-killmail-feed.md)）。Lambda の送信元 IP がほかの利用者と共有されていれば、他人の使い方のせいで締め出される恐れがあります。

分かっていること:
- VPC の外の Lambda は IPv6 で外に出られません。dual-stack VPC の中の Lambda は IPv6 で外に出られ、自分のサブネットの範囲になります（r2z2 と zkillboard には AAAA レコードあり）。
- ESI（`esi.evetech.net`）と `login.eveonline.com` には AAAA レコードがありません。**ESI を呼ぶ Lambda は VPC の外に置きます。**
- DynamoDB と S3 のゲートウェイエンドポイントは無料（IPv4）。NAT ゲートウェイは高いため使いません。

進め方:
1. **まず測る（[試験 S2](https://github.com/4moda/yomawari/issues/208)）。** B4 の前に使い捨てスタックで 7 日間 R2Z2 を読み、403 / 429 が 0 回か確認する。
2. 出るなら、**zKillboard を読む関数（dual-stack VPC）と、ESI で名前を付けてファイル・SNS に出す関数（VPC 外）を分ける。**
3. それでもだめなら、小さな EC2 の NAT インスタンス + Elastic IP を検討する。

## REST API（HTTP API）と仕様書の関係（[ADR 0028](../adr/0028-rest-api-defined-by-the-spec.md)）

- API Gateway は **HTTP API** を使い、`/api/{proxy+}` 1 本で **Hono の 1 つの Lambda** にプロキシします。
- OpenAPI から API Gateway 定義を生成するスクリプト（`build-gateway-spec.mjs`）や `x-api-key` は使いません。
- 代わりに、**`openapi.yaml` と Hono のルーティングの表（`api.routes.ts`）がメソッド・パス・状態コードで 1 対 1 であること**を CI が両方向で確かめます。
- 攻撃・課金暴走への耐性として、HTTP API ステージの**スロットリング**（Rate / Burst Limit）、各 Lambda の**予約同時実行上限**、および **AWS Budgets アラート**を必ず設定します。

## Lambda・保存・ガードレール

| Lambda | きっかけ | 注意 |
|---|---|---|
| `feed` | 毎分（Scheduler） | 予約同時実行 1。前回から 1 時間経過した回は履歴書き出しと `latest.json` トリムも同じ実行内で行う（タイムアウト 3 分程度） |
| `api` | HTTP API (`/api/{proxy+}`) | 同時実行上限を設定。29 秒以内に答える |
| `connect` | `$connect` と `$disconnect` | 接続を DynamoDB に書き、消す。同時実行上限を設定 |
| `fanout` | SQS | 消えた接続（410）は削除する。同時実行上限を設定 |

- ESI の永続キャッシュ（DynamoDB / S3）は初期には作りません。Lambda のウォームメモリキャッシュとブラウザの `Cache-Control: private, max-age=300` のみで運用します。
- SQS は標準キュー。保持は 10 分、DLQ は 14 日。
- DynamoDB は Phase ごとに物理 1 テーブル（`eve-yomawari-prd-table` / `eve-yomawari-dev-table`、`pk` / `sk` / `ttl` で論理分離し、必要なアクセスパターンに限り `gsi1`、`gsi2` …を設ける。[infrastructure-design.md](infrastructure-design.md#4-dynamodb-物理-1-テーブル設計)）。集約は `pk = <種類>#<キー>`（[ADR 0009](../adr/0009-key-based-storage.md)）、接続は `pk = connection#<シャード 0〜7>`、`sk = <接続 ID>` とし、ログアウトでそのセッションの接続を切るための GSI と TTL（3 時間）を付けます。
- **ガードレール（必須）:** HTTP API / WebSocket API のスロットリング、各 Lambda の同時実行上限、AWS Budgets の月額アラートを B2・B6 で設定します。
- 将来の共有（コーポ・アライアンス）のため、持ち主のキー（*OwnerId*）は `character:` に加えて `corporation:`・`alliance:` を取れる形を維持します。

## 手元との違い

application 層は同じです。入口（手元は `main.ts`、クラウドは Lambda のハンドラ）がそれぞれのアダプタを登録します。画面のビルドは 1 つです。

| ポート | 手元 | クラウド |
|---|---|---|
| 保存 | SQLite、メモリ | DynamoDB |
| Feed のファイル | `~/.yomawari/r2z2-feed.sqlite` の状態を server が仕様書と同じ形で返す（セッション確認） | S3 と CloudFront（署名付き Cookie） |
| ドメインイベント | プロセス内の非同期通知 | SNS と SQS |
| 画面への送信 | Node の WebSocket サーバ | API Gateway の `@connections` |
| 接続の URL とファイル許可 | `GET /api/v1/sessions/current` がローカル WebSocket の期限付き URL を返す（Cookie 発行なし） | `GET /api/v1/sessions/current` が署名専用ロールへ `AssumeRole` した SigV4 URL（5 分）を返し、同時に `/killmails/*` の署名付き Cookie（1 日）を発行 |
| トークンの暗号化 | しない | KMS |
| Feed の起動 | 同じプロセスで毎分ループ（1 時間ごとに履歴書き出し＋トリム） | Scheduler で毎分（同じ Lambda 内で 1 時間ごとに履歴書き出し＋トリム） |

## 今ある機能の置き場所

パスは [openapi.yaml](openapi.yaml)、旧パスとの対応は [R1 の Issue #186](https://github.com/4moda/yomawari/issues/186) にあります。

| 機能 | クラウドでの置き場所 |
|---|---|
| ヘルスチェック | そのまま。ログイン不要 |
| ログイン、コールバック、ログアウト、今のログイン | api。セッションは DynamoDB。callback と `sessions/current` で署名付き Cookie を発行、`sessions/current` で WebSocket URL も返す。ログアウトで接続を切り Cookie を消す |
| 利用者の設定（`Settings`） | api と DynamoDB |
| Ansiblex（`JumpBridgeSet`） | api と DynamoDB |
| 星系の検索、周辺の地図（`Neighborhood`） | api（宇宙のファイルを同梱） |
| 宇宙のファイル、船名 `ships.json` | 画面の静的ファイル |
| 主権（`Sovereignty`）と同盟の名前 | api（ESI。生のデータだけ。味方かどうかはブラウザ） |
| 宇宙の活動（`SystemActivity`、ESI の1時間の統計） | api。直近キルの数はブラウザがキルメールから数える |
| 直近のキル、地図の報告、一覧（`Feed`） | **API をなくす。** ブラウザが `killmails` のファイルと通知から計算する |
| 星系のキルの一覧 | **API をなくす。** 新しい分は `latest.json`、古い分は `history.json` から画面が合わせる |
| zKillboard の星系の一覧の取得と保存 | なくす（[ADR 0022](../adr/0022-feed-service-and-domain-events.md)） |
| ギャングの検出 | **API をなくす。** ブラウザが `latest.json` と自分の Intel から計算する |
| **ローカルの分析（Capsuleers）** | **機能を落とす**（zKillboard 統計 API のレート制限・IP バンリスクを避けるため） |
| 味方の判定（`StandingResolver`） | ブラウザ。`characters/{id}` と `contact-lists` から決める |
| Intel の取り込みと報告 | **API をなくす。** ブラウザで解釈し、名前だけ `characters?name=` で引く |
| 現在地 | Local のログ（ファイル名末尾のキャラクター ID で自動判別）が先。ESI は予備（api） |
| ゲームの操作（接続中か、目的地、情報の窓） | api。命令は再試行しない |
| 敵の知らせ、別の窓、追跡、地図の位置の記憶 | ブラウザだけ。変えない |
| R2Z2 の読み取り | Feed |
| SDE の取り込み | 開発の時のコマンドのまま |
| About、ライセンス | 画面の静的ファイル |
| 常駐ログ読みアプリ（agent） | 作らない（[ADR 0026](../adr/0026-browser-reads-intel-and-local-moves.md)） |

## 確かめていないこと

| 内容 | 確かめ方と時期 |
|---|---|
| WebSocket の `$connect` が、署名専用 IAM ロールへ `AssumeRole` したクエリ SigV4 署名付き URL を受け、期限（5 分）を守ること | **使い捨てスタックで小さな試験（S1）をしてから R9 に入る。** だめなら `$connect` Lambda が確かめる HMAC 署名付きチケットにする |
| Lambda の送信元 IP が共有されるか、R2Z2 に締め出されるか | 使い捨てスタックで 7 日間測る（S2）。B4 の前に結論を出す |
| Local のログの移動の行の形（言語ごとの文言、星系名が翻訳されるか、ファイル名末尾のキャラクター ID 照合） | R10 の最初 |
| Lambda の予約同時実行の上限（新規アカウントで取れるか） | B1 |
| API Gateway HTTP API / CloudFront のアクセスログが問い合わせ文字列（名前検索の GET）を含めずに書けるか | B6 |
| 費用（S3 の書き込み、WebSocket の通数、`latest.json` の転送量）と `latest.json` の実測サイズ | S2 と B4 で実測（B6 で見直す） |
| 署名付き Cookie のある要求を CloudFront が `UseOriginCacheControlHeaders` でキャッシュできるか（`history.json`） | B5 で実測 |
