# 0009 保存はキーで引くリポジトリにし、手元では SQLite を使う

- 状態: 決定（2026-12-07）。クラウドで足すことは [0024](0024-cloud-auth.md)（案）

## 背景

セッション（11a）、利用者の設定（11b）、Ansiblex（11c）から、サーバーに書いて残すデータができる。今は手元の PC で動かすが、後でクラウド（DynamoDB、または Cloudflare Workers の D1・KV）へ移したい。

## 決定

- 集約ごとに、リポジトリのポートを application に置く（例: `SessionRepository`）。操作はキーで引く get・put・delete だけにする。
  - 集約をまたぐ問い合わせ、いくつもの集約をまとめるトランザクション、SQL は、ポートの外に出さない。DynamoDB・D1・KV のどれでも、同じ形で作れるようにするため。
  - 期限のある集約（セッション）は、期限を過ぎた記録を保存の側が消してよい（DynamoDB の TTL、KV の `expirationTtl` と同じ考え）。期限の判断はドメインが行う。
- 手元の実装は、Node の組み込みの `node:sqlite`（`DatabaseSync`）で、1つのファイルに保存する。新しい npm のパッケージは足さない。
  - Node 26.14 では、フラグなしで読み込め、実験的な機能の警告も出ない（2026-12-07 に確かめた）。
  - ファイルの場所は環境変数 `YOMAWARI_DB_PATH` で決め、既定はリポジトリの直下の、git に入らない `var/yomawari.sqlite`（server を組み立てる 11a-2 から読む）。spec は `:memory:` を使う。
  - 既定の場所は、今のフォルダーではなくリポジトリの直下から決める（`yarn workspace … dev` は `apps/server` で動くため。`main.ts` の宇宙のファイルと同じ）。
  - 開く前に `mkdirSync(dirname(path), { recursive: true })` でフォルダーを作る（フォルダーがないと `node:sqlite` は「unable to open database file」で失敗する）。
  - 開いたら `PRAGMA busy_timeout = 5000` にする（ほかの接続が書いている間、すぐに失敗せずに待つ）。
- 集約ごとに表を1つ作り、集約を JSON の文書として持つ。

  | 列 | 中身 |
  |---|---|
  | `id` | 集約のキー（主キー） |
  | `shape` | 文書の形の版。形を変えたら上げる。読む側は知らない版を「ない」とみなすか、移し替える（集約ごとに決める。セッションは「ない」とみなし、利用者はログインし直す） |
  | `body` | 集約の JSON。読むときに infrastructure で zod で確かめる |
  | `expires_at` | 期限（UNIX のミリ秒）。期限のない集約では `NULL` |
  | `version`（`sessions`） | 楽観的ロックの版（1 から始まる整数。条件付き更新 `putIfVersion` 用、[ADR 0024](0024-cloud-auth.md)）。既存の `sessions` 表には起動時に `ALTER TABLE ... ADD COLUMN version INTEGER NOT NULL DEFAULT 1` で足し、有効なセッションを失わない |

  表は起動のときに `CREATE TABLE IF NOT EXISTS` で作る。列を変えるときは、新しい表を作って移す（`sessions.version` のような後方互換な列追加だけは起動時に足す）。
- 同じポートに、メモリーの実装も置く。リポジトリの spec は、同じ決まりのテストをメモリーと SQLite の両方に走らせ、どちらも同じ振る舞いになることを確かめる。

## 移り方

- DynamoDB: Phase ごとの物理 1 テーブルに、文字列の `pk` / `sk`、`shape`・`body`・`version`、TTL 属性 `ttl`（エポック秒）を置く。[インフラ設計方針](../cloud/infrastructure-design.md) を正とする。セッションは `pk = SESSION#<id>` / `sk = SESSION`。
- D1: SQLite なので、同じ表をそのまま使える（非同期の API に合わせて infrastructure を書き直す）。
- KV: キー `<集約の種類>:<id>` に `body` を置き、`expirationTtl` で期限を付ける。
- どれも、infrastructure のリポジトリと `composition-root.ts`（と `main.ts`）だけを替える。

## 結果と範囲の外

- ポートは非同期（`Promise`）にする。`node:sqlite` は同期だが、クラウドの保存はどれも非同期なので、後で application を書き直さずに済む。
- Cloudflare Workers に移るには、保存のほかにも替えるものがある（server が起動時に `node:fs` で読む宇宙のファイル、`node:sqlite`、`@hono/node-server` での起動）。それはこの ADR の範囲の外。
- リフレッシュトークンは、手元のファイルに暗号化せずに入る。ファイルは利用者の PC の中だけにあり、git に入らない。クラウドに移るときに、保存の暗号化を見直す。
