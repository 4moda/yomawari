# アーキテクチャ

この文書は今の手元の構成です。クラウドの最終形（案）と、そこへのリファクタリングは [cloud/architecture.md](cloud/architecture.md) にあります。

## 全体

```
[web（React）] ── インテルのログを読んで送る（POST /api/ingest/events）──▶ [server（Node.js + TypeScript）]
      ◀──────────────────────────── REST ───────────────────────────▶          │
                                                        ESI / EVE SSO / zKillboard / CCP SDE

（後で足せる送り手: 常駐の agent。同じ取り込みの API を使う）（案: 作らない。ADR 0026）
```

| 部品 | 役割 | しないこと |
|---|---|---|
| **送り手**（まず web、後で agent も可。[ADR 0015](adr/0015-browser-reads-logs.md)。agent は案: 作らない、ADR 0026） | 利用者の PC で、インテルのチャンネルのログを見張る。新しい行を「ログの種類・チャンネル名・時刻・話した人・本文」の形にして、まとめてサーバーへ送る。ローカルのログは読まない | 意味の解釈（星系名、`nv`、`clr` など）。解釈はサーバーのドメインで行い、決まりが変わっても送り手を直さずに済むようにする |
| **server** | EVE SSO のログイン、ESI と zKillboard の取得とキャッシュ、SDE の読み込み、取り込んだログの解釈、ギャングの追跡、ローカルの分析、ルートの見張り、狩り場の評価 | 画面の描画 |
| **web** | 地図と各画面。サーバーの REST API を呼ぶ | ゲームのデータの直接取得 |

## 取り込み（送り手 → server）

- `POST /api/ingest/events` に、イベントの配列（`{ "events": [...] }`）を送ります。1回の行数と長さに上限があります（[contexts.md](domain/contexts.md) の Ingestion）。
- 送る単位はログの1行です。`kind`（`chat` / `game`）、`channel`、`timestamp`（UTC）、`speaker`、`text`、`characterId` を持ちます。
- 送り手は、同じチャンネルの行を時刻の順に送ります。新しい行の送信が成功した後に、それより古い行は送りません（失敗した分は、先に送り直します）。server は1回の要求の中は並べ直しますが、要求をまたいで古い行が後から届くと、続きの行をつなげません。
- 認証は差し替えられる形にします（ポート `IngestAuthenticator`）。
  - ブラウザー（最初の送り手）: ログインのセッションを使う。
  - agent を足すとき: Web の画面で登録トークンか API キーを発行し、失効もできるようにする。（案: 作らない。ADR 0026）
- WebSocket は使いません。クラウドでの運用（ロードバランサーや水平分割）をやりやすくするためです。

## キルメールの Feed

- 手元では `main.ts` が `RunKillmailFeed` を1回ずつ呼び、返された時間だけ待って次を呼びます。R2Z2 の読み取り、状態の保存、イベントの送信はポートで渡します。
- SQLite に読んだ位置とキルメールを一緒に保存した後、新しい ID の `KillmailObserved` をプロセス内で送ります。直近のキルを使う API は `KillmailSource` を通して読みます。待ち時間と排他ロックは [ADR 0014](adr/0014-killmail-feed.md) のとおりです。
- 同じ SQLite に、番号が分かる公開キルメールと収集範囲を保存します。Feed の処理で 1 時間ごとに星系の履歴へ写し、古い項目を最新から除きます。書き出し、トリム、読み取り位置の更新は同じトランザクションです。読み取りを待っている回にも書き出しを行います。地図と一覧は `/killmails/v1/latest.json` を定期取得してブラウザーで組み立てます。

- 手元の状態ポートは同期 API です。DynamoDB に移すときは、読み取り位置・締め出し期限・取得時刻の保存を待てるようにポートを拡張します。

## 画面の更新（server → web）

- 最初は、REST の定期的な問い合わせ（数秒〜数十秒ごと）で更新します。
- 必要になったら、Server-Sent Events を足します（HTTP の上で動くので、クラウドでも扱いやすい）。

## 認証と認可

- 利用者は、Web の画面から EVE SSO（OAuth 2.0 の認可コード方式）でログインします。
- サーバーは CCP に登録した Web アプリとして、Client ID と Client Secret を環境変数から読みます。
- 使う ESI のスコープは、読み取り（現在地、コンタクト＝スタンディングなど）と、ゲームの画面の操作（目的地の設定、情報の窓を開く。#76 で使う）だけです。
- ログインの後は、サーバーのセッションとその ID の Cookie で利用者を見分けます。リフレッシュトークンはサーバーの中だけに置きます。詳しくは [ADR 0010](adr/0010-eve-sso-and-sessions.md) にあります。
- 将来、コーポやアライアンスで共有するときは、グループ単位で設定（インテルのチャンネル名、Ansiblex）を共有します。

## 保存

- 集約ごとに、キーだけで引くリポジトリ（get・put・delete）を application のポートにします。集約をまたぐ問い合わせやトランザクションは使いません。
- 手元では Node の組み込みの `node:sqlite` で1つのファイルに保存し、集約を JSON の文書として持ちます。クラウド（DynamoDB や Cloudflare の D1・KV）へは infrastructure と `composition/` のレジストリー（と起動の入口）だけを替えて移ります。詳しくは [ADR 0009](adr/0009-key-based-storage.md) にあります。

## 静的データ

- CCP の公式 SDE（`https://sde.evetech.net/tranquility/latest/`）から、ビルドの時に取ってきます。
- 地図に必要な分（星系、座標、ゲート、地域、星座）を1つの JSON（`data/universe.json`、宇宙のファイル）に変えて、`buildNumber` と一緒に持ちます。server と web は同じファイルを読みます。
- 詳しくは [ADR 0004](adr/0004-ccp-sde-static-data.md) と [ADR 0007](adr/0007-one-universe-file.md) にあります。

## リポジトリの構成

```
apps/web/           React（Vite）
apps/server/        Node.js + TypeScript
agent/              Rust（タスクトレイ。足すときに作る）（案: 作らない。ADR 0026）
packages/shared/    UI とサーバーで共有する型と、依存のない小さな補助関数（取り込みイベント、API の入出力、宇宙のファイルの型）
data/               sde:import の生成物（server と web が読む universe.json、server が読む ships.json）
docs/               設計、ドメイン、ADR、決まり
```

### server の中のレイヤー

```
apps/server/src/
  composition/       DI コンテナーへの登録（core.registry.ts、sqlite.registry.ts、memory.registry.ts）
  di/                軽量な DI コンテナー（token.ts、injectable.ts、inject.ts、container.ts）。依存なし
  handler/           入口（1つだけ）
    api.routes.ts    ルーティングの表（メソッド、パス、どの controller を呼ぶか）。Hono を知らない。controller と、packages/shared の API の定数（パスなど）だけを使う。エラーの code を状態コードに変えるのもここ
    http.handler.ts  表から Hono のアプリを作り、route の返す状態コードと本文を JSON で返す
  presentation/<コンテキスト名>/    controller（HTTP を知らない）
  application/<コンテキスト名>/
  infrastructure/<コンテキスト名>/

packages/domain/src/
  <コンテキスト名>/  ドメインモデル（server と web が利用できる）
  shared-kernel/     どのコンテキストからも使う値（SystemId、CharacterId、EveTime など）
```

`src/` はレイヤーで先に区切り、その下をコンテキストで区切ります（`src/<レイヤー>/<コンテキスト>/...`、[ADR 0017](adr/0017-server-layer-first-folders.md)）。コンテキストの分け方は [docs/domain/context-map.md](domain/context-map.md) にあります。

- 呼び出しの流れは handler → routes → controller → application → domain です。サーバーレスやキューの入口が要るときは、同じ `api.routes.ts` を使う2つ目の handler を足します。
- ルーティングの表は、各操作を `public` または `session` として宣言します。ログインの開始・完了、現在のセッションの確認・削除、ヘルスチェックが公開です。セッションが必要な操作は、本文を解析する前に Cookie を検証し、無効なら 401 を返します。Web は、セッションを確認してからアプリを表示します。紹介ページと静的ファイルは公開です。
- route の `handle` は、実行環境を知らない入力 `ApiRequest`（クエリ、Cookie、および GET・HEAD・OPTIONS 以外の JSON 本文。クエリは同じ名前が2つあれば最初の値。本文が空なら `undefined`。route に `refuse` があれば本文を読む前に聞き、答えがあればそれを返す（セッションが必要な API は、ログインのない要求の本文を解析しない。本文は上限まで読み捨ててから返す。読まずに閉じると、proxy がリセットになるため）。壊れた JSON や大きすぎる本文（上限は 64 KiB、取り込みの API だけは route の `maxBodyBytes`）は `http.handler.ts` が 400 `badRequest` で断る）を受け、`ApiReply`（状態コードと本文、またはリダイレクト先。それと付ける Cookie）を返す。メソッドは `GET`・`POST`・`PUT` を使う。Cookie の名前と属性は routes が決め、`http.handler.ts` が HttpOnly・SameSite=Lax で付ける。GET・HEAD・OPTIONS 以外の要求は、ブラウザーがほかのオリジンからと示したら（`Origin` が web のオリジンと違う、または `Sec-Fetch-Site: cross-site`）、`Content-Type` によらず 403（`forbidden`）で断る。CORS は足さない。本文の形は `packages/shared` の型で決める。
- controller は HTTP を知らず、結果か `ApiErrorResponse`（`{ "error": { "code", "message" } }`、`packages/shared/src/api-error.ts`）を返す。routes が `code` を状態コードに変える: `badRequest` は 400（クエリや本文の値が正しくない）、`unauthorized` は 401（ログインしていない）、`forbidden` は 403（ほかのオリジンからの要求）、`notFound` は 404（星系が地図にないなど）、`internal` は 500、`unavailable` は 503（EVE SSO の設定がないなど）。`message` は開発者向けの英語で、画面には出さない。
- route の `handle` は非同期（`Promise<ApiReply>`）。controller は同期でも非同期でもよい。
- server は、既定では `127.0.0.1`（この PC からだけ）で待ち受ける。環境変数 `YOMAWARI_HOST` で替える。
- 表にないパスやメソッドは、`http.handler.ts` が `notFound`（404）の本文で返す。投げられた例外は、サーバーのログに書き、利用者には中身を出さずに `internal`（500）の本文で返す。エラーの本文は、どれも `ApiErrorResponse` の形になる。
- server の起動時に、宇宙のファイル（既定は `data/universe.json`、環境変数 `UNIVERSE_PATH` で替えられる）を読み、`JumpGraph` をメモリに持つ。
- 入口（server の `src/main.ts` と SDE の取り込みのコマンド `src/import-sde.ts`、web の `src/main.tsx`）は、組み立てたものを起動するだけです。ロジックを置かず、spec も置きません。
- `src/composition-root.ts` と `src/composition/*.registry.ts` は、`src/di/` の軽量 DI コンテナーに部品を登録して組み立てるだけの場所です。判断や計算は置きません。保存先の切り替え（SQLite・メモリー・将来のクラウド）もレジストリーで行います（[ADR 0012](adr/0012-server-di-container.md)）。
- `health` のように、ドメインのコンテキストではない技術的なモジュールも、同じレイヤーのフォルダの形にします。ドメインの文書には載せません。

### web の中のレイヤー

```
apps/web/src/
  domain/          表示用のモデルと計算（地図の投影はサーバーで行い、web は受け取った座標を描くだけ）
  application/     画面の状態、ユースケース
  infrastructure/  API クライアント
  presentation/    画面（web は handler を持たない）。Atomic Design で分ける
    atoms/         いちばん小さい部品（ボタン、ラベル）
    molecules/     atoms を組んだ部品
    organisms/     画面の1区画（地図、ローカルの一覧）
    templates/     ページの骨組み（配置だけ、データを持たない）
    pages/         templates に状態とデータを入れたページ
    hooks/         React の hook
    providers/     React の context の provider（i18n など）
    styles/        全体のスタイル（global.scss）
      themes/      色のテーマ（CSS のカスタムプロパティ）
  locales/en/      表示の文字列
  assets/          画像（presentation が読む）
```
