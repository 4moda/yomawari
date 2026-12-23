# アーキテクチャ

この文書は、手元で動かす構成と、コードの置き場所です。クラウドでの配信は [cloud/architecture.md](cloud/architecture.md)、ファイル名とレイヤーの決まりは [coding-rules.md](coding-rules.md) にあります。

## 全体

```
[web（React）] ── REST・WebSocket・キルメールのファイル ── [server（Node.js + TypeScript）]
      │                                                          │
 PC のゲームのログ                              ESI / EVE SSO / zKillboard（R2Z2）
```

| 部品 | 役割 | しないこと |
|---|---|---|
| **server** | EVE SSO のログイン、ESI の取得とキャッシュ、R2Z2 のキルメールの収集と配信 | 画面の描画。インテルのログの解釈 |
| **web** | 地図と各画面、PC のログの読み取りと解釈、キルメールの集計 | ESI と zKillboard からの直接取得 |

## キルメールの Feed

- `main.ts` が `RunKillmailFeed` を1回ずつ呼び、返された時間だけ待って次を呼びます。待ち時間と排他ロックは [ADR 0014](adr/0014-killmail-feed.md) のとおりです。
- 名前・ティッカーを補う ESI の応答は、合わせて最大 1 秒だけ待ちます。間に合わなければ、得られた項目と元の ID で保存と配信を続けます。
- SQLite に読んだ位置とキルメールを一緒に保存した後、新しい ID だけを通知します。
- 1 時間ごとに、最新のキルメールを星系の履歴へ写し、古い項目を最新から除きます。書き出し、削除、読み取り位置の更新は同じトランザクションです。新着を待っている回にも行います。
- 状態を保存するポートは同期です。非同期の保存先に替えるときは、読み取り位置・締め出し期限・取得時刻の保存を待てるように広げます。

## 画面の更新

- 画面は WebSocket で新着を受け、`/killmails/v1/latest.json` と重ねます（[ADR 0023](adr/0023-websocket-realtime.md)、[ファイル契約](cloud/openapi-files.yaml)）。手元では、REST と同じポートで配信します。
- 接続先は `GET /api/v1/sessions/current` が返します。HTTP の開発環境では Web の設定と同じホスト名の Node のポート、HTTPS では設定された公開オリジンです。HTTPS のプロキシは、ルートの WebSocket アップグレードを Node に渡します。

## 認証と保存

- 利用者は EVE SSO でログインし、server のセッションの Cookie で見分けます。EVE のトークンは server の外に出しません（[ADR 0010](adr/0010-eve-sso-and-sessions.md)、[0024](adr/0024-cloud-auth.md)）。
- 保存は、集約ごとにキーで引くリポジトリです。手元では `node:sqlite` の1つのファイルに JSON で持ちます（[ADR 0009](adr/0009-key-based-storage.md)）。保存先を替えるときは、infrastructure と `composition/`、起動の入口だけを替えます。

## 静的データ

- CCP の公式 SDE から `sde:import` で作り、コミットします。server は起動時に、web は静的なファイルとして、同じ `data/universe.json` を読みます（[ADR 0004](adr/0004-ccp-sde-static-data.md)、[0007](adr/0007-one-universe-file.md)）。
- 船名の辞書 `data/ships.json` は、web が静的なファイルとして読みます。server の Feed は、船のグループを引くためにコードに束ねます。
- 主権と宇宙の活動は、手元の server が ESI から作り、クラウドと同じ `/data/sovereignty.json` と `/data/activity.json` で返します。
- クラウドでは、これらのファイルを定期実行の関数が作ります（[アプリの配信設計](cloud/architecture.md#共有データの作成)）。

## リポジトリの構成

```
packages/web/       React（Vite）
packages/server/    Node.js + TypeScript
packages/shared/    共通のドメインモデルと、API・静的ファイルなどのデータ契約
packaging/windows/  Windows インストーラー（試作）
infra/ph/           クラウドの CloudFormation テンプレート
data/               sde:import の生成物
docs/               設計、ドメイン、ADR、決まり
```

### packages/shared

```
src/domain/<コンテキスト名>/  外側を知らない共通の規則とモデル
src/domain/shared-kernel/     複数のコンテキストで使う値（SystemId、CharacterId など）
src/contracts/                API・メッセージ・静的ファイルの型と定数
```

契約からドメインは参照できますが、逆はできません（[ADR 0030](adr/0030-shared-onion-layers.md)）。コンテキストの分け方は [domain/context-map.md](domain/context-map.md) にあります。

### packages/server

```
src/handler/                       入口。ルーティングの表（*.routes.ts）と、実行環境ごとの handler
src/presentation/<コンテキスト名>/   controller（HTTP を知らない）
src/application/<コンテキスト名>/    ユースケースとポート
src/infrastructure/<コンテキスト名>/ ポートの実装
src/composition/                   DI コンテナーへの登録
src/di/                            軽量な DI コンテナー（依存なし）
```

- 呼び出しの流れは handler → routes → controller → application → domain です。クラウドの HTTP の入口も、同じ `api.routes.ts` を使います。
- 入口のファイル（`main.ts`、`import-sde.ts`、web の `main.tsx`）は、組み立てたものを起動するだけです。ロジックを置かず、spec も置きません。
- `composition-root.ts` と `composition/*.registry.ts` は、部品を登録して組み立てるだけです。判断や計算は置きません（[ADR 0012](adr/0012-server-di-container.md)）。
- 手元専用の部品（SQLite、Feed、ファイル配信、WebSocket）は `local-composition-root.ts` で組み立て、クラウドの入口から読み込みません。dependency-cruiser で確かめます。
- `health` のような技術的なモジュールも、同じレイヤーの形にします。ドメインの文書には載せません。

### packages/web

```
src/domain/          画面の計算
src/application/     ユースケースとポート
src/infrastructure/  API クライアント、ファイルとログの読み取り
src/presentation/    画面。Atomic Design で分ける（coding-rules.md）
src/locales/en/      表示の文字列
src/assets/          画像
```

## HTTP API の決まり

API の一覧と形は [openapi.yaml](cloud/openapi.yaml) が正です。

- ルーティングの表は、各操作を `public` か `session` と宣言します。`session` の操作は、本文を解析する前に Cookie を確かめ、無効なら 401 を返します。
- 断る要求も、本文を上限まで読み捨ててから答えます。読まずに閉じると、プロキシがリセットとして扱うためです。
- 本文の上限は 64 KiB です。route の `maxBodyBytes` で変えられます。壊れた JSON と大きすぎる本文は 400 です。
- GET・HEAD・OPTIONS 以外の要求は、ほかのオリジンからなら `Content-Type` によらず 403 で断ります。CORS は足しません。ほかのオリジンが答えを読めるようになるためです。
- controller は HTTP を知らず、結果か `ApiErrorResponse`（`{ "error": { "code", "message" } }`）を返します。routes が `code` を状態コードに変えます。`message` は開発者向けの英語で、画面には出しません。
- 投げられた例外は、中身を出さずに `internal`（500）で返します。ログには、メソッドと登録したパスの形だけを書きます。
- server は、既定では `127.0.0.1`（この PC からだけ）で待ち受けます。環境変数 `YOMAWARI_HOST` で替えます。
