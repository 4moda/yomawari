# コーディングの決まり

人が保守できないもの（コード、道具、スクリプト、文書）は作りません。自前の仕組みより定評のある道具と素直なコードを選び、設定は短く、文書も短くします。

## レイヤー（オニオンアーキテクチャ）

依存は外側から内側へ向かう一方向だけにします。内側は外側を知りません。

| レイヤー | 置くもの | 依存してよい先 |
|---|---|---|
| `domain` | エンティティ、値オブジェクト、ドメインサービス、ドメインイベント、方針（policy） | なし。JavaScript の標準の機能だけ（npm パッケージも Node の組み込みモジュールも使わない） |
| `application` | ユースケース、ポート（外の世界へのインターフェース） | `domain`、`contracts`（API の型と定数） |
| `infrastructure` | ポートの実装（ESI・zKillboard・SSO のクライアント、DB、SDE の読み込み） | `application`、`domain`、`contracts`（宇宙のファイルの型など） |
| `presentation` | server: controller（入力を確かめ、ユースケースを呼び、出力を整える。HTTP を知らない）。web: ページ、テンプレート、コンポーネント、hook、スタイル | `application`、`domain`、`contracts`（API の型と定数） |
| `handler`（server だけ。`src/handler/` の1か所） | ルーティングの表（`api.routes.ts`、Hono を知らない）と、表から HTTP の入口を作る handler（`http.handler.ts`）。Hono と Node のアダプターはそれぞれ担当する handler のみで読み込む | `presentation` |

- server のフォルダはレイヤーが先で、その下がコンテキストです（`src/<レイヤー>/<コンテキスト>/...`、[ADR 0017](adr/0017-server-layer-first-folders.md)）。`src/application/` などのレイヤーのフォルダの直下にはファイルを置きません。
- 共通のドメインは `packages/shared/src/domain/<コンテキスト名>/` に置きます。`domain/shared-kernel` は、コンテキスト共通の値です。`shared-kernel` からはコンテキストを読み込まず、`domain` と同じく JavaScript の標準の機能だけを使います。
- API・メッセージ・静的ファイルの型と定数は `packages/shared/src/contracts/` に置きます。契約から共通ドメインは参照できますが、ドメインから契約は参照しません。いずれもアプリや Node・npm には依存しません（[ADR 0030](adr/0030-shared-onion-layers.md)）。
- server の `di/`（軽量 DI コンテナー、[ADR 0012](adr/0012-server-di-container.md)）は `application`・`infrastructure`・`presentation`・`composition`・組み立てのルートから使えます。`domain`・`shared-kernel`・`handler` からは読み込みません。`di/` 自身も `domain` と同じく JavaScript の標準の機能だけを使い、ほかのフォルダを読み込みません。
- server の `composition/`（`*.registry.ts`）はコンテナーへの登録をまとめる組み立て層です。コンテキスト、`domain`、`shared-kernel`、`di`、`handler` からは読み込まず、`composition/` から `handler` や Hono も読み込みません。
- 外部の API の JSON の形は `infrastructure` の中で翻訳して止めます（腐敗防止層）。`domain` に ESI の型を持ち込みません。
- 外部の JSON（SDE、ESI、zKillboard）は、`infrastructure` で zod のスキーマで確かめます。`domain` と `application` は zod を使わず、zod の型も見ません（dependency-cruiser）。
- 新しい機能は、まず `docs/domain/` の用語とモデルに足してから、コードを書きます。

## ファイル名（TypeScript）

| 決まり | 例 |
|---|---|
| 小文字だけ | `route.ts` |
| 長い名前はケバブケース | `local-snapshot.ts`、`gang-detector.ts` |
| レイヤーでの役割は、ピリオドで区切って付ける | `gang.entity.ts`、`standing.value.ts`、`gang-detector.service.ts`、`analyze-local.usecase.ts`、`killmail-source.port.ts`、`gang.repository.ts`、`esi.client.ts`、`http.handler.ts`、`api.routes.ts`、`local.controller.ts`、`local-panel.component.tsx`、`use-local.hook.ts`、`i18n.provider.tsx` |

役割の名前は次の中から選びます。

- domain: `entity`、`value`、`service`、`event`、`policy`
- application: `usecase`、`port`
- infrastructure: `repository`、`client`、`loader`
- presentation: server は `controller`、web は `component`、`template`、`page`、`hook`、`provider`
- handler（server の `src/handler/` だけ）: `handler`、`routes`
- composition（server の `src/composition/` だけ）: `registry`
- di（server の `src/di/` だけ）: 役割の接尾辞は付けず、ケバブケースの `.ts` / `.spec.ts`

## テスト

- ソースファイル1つにつき、同じ階層にテストを1つ置きます。
  - `gang-detector.service.ts` → `gang-detector.service.spec.ts`
  - `local-panel.component.tsx` → `local-panel.component.spec.tsx`
- 単体テストとプロセス内の結合テストは Vitest で書きます（UI は Testing Library）。
- Rust（agent）は、`watcher.rs` の隣に `watcher.spec.rs` を置き、`watcher.rs` の中で `#[cfg(test)] #[path = "watcher.spec.rs"] mod spec;` と読み込みます。
- ゲームのチャットログを、そのままテストの材料に入れません。形だけをまねた例文を作ります。
- HTTP API の結合テストは Bruno のコレクション `packages/server/test/http/` に機能ごとに置きます。`yarn test:api` は偽の EVE SSO とメモリ保存を使う専用サーバー（`127.0.0.1:3101`）を起動し、終了時に止めます。CI では Vitest などと別のジョブで実行します。
- E2E テストは `packages/web/e2e/` に `*.e2e.ts` の名前で置きます。画面や操作のまとまりごとにファイルを分けます。Vitest では走らせず、隣の spec も要りません。
  - Playwright（Chromium）で、E2E 用の API サーバー（:3100）と、ビルドした画面（Vite の preview、:4173。開発サーバーにはビルドで作るファイルがないため、[ADR 0011](adr/0011-about-page-and-licences.md)）を毎回立ち上げて走らせます。preview の `/api` は、環境変数 `YOMAWARI_API_URL`（`playwright.config.ts` が決める。ないときは開発の :3000）へ送ります。開発サーバー（:3000、:5173）とはポートが別なので、開発サーバーが動いていても、`CI=1` があってもなくても走らせられます。`yarn e2e` で走らせ、`yarn check` には入れません。
  - 画面のスナップショット（`toHaveScreenshot`）の基準の画像は `packages/web/e2e/__screenshots__/` に置いてコミットします。フォントが OS で違うので、ファイル名に OS が付きます。基準の画像は Windows（`-win32`）だけで、CI も Windows のランナー（`windows-2025`）でこの画像と比べます。画像は OS のイメージで変わるので、ランナーのイメージは固定し、上げるときは基準の画像を撮り直します。
  - `__screenshots__` は1段だけなので、スクリーンショットの名前は全部のテストファイルを通して重ならないようにします。複数のファイルで使うフィクスチャやヘルパーは `e2e/support/` に置き、テスト固有の準備はテストファイルに残します。各テストは独立したブラウザーコンテキストで実行します。
  - 画面を変えたら `yarn e2e:update` で基準の画像を撮り直し、画像を見て確かめてからコミットします。時刻など毎回変わる所は `mask` で隠します。
  - ズーム・慣性など動きを変えるときは、Playwright で連続スクリーンショットや動画を一時的に撮って動きを確かめ、一時ファイルはコミットしません。
  - レビューでは、プルリクエストの差分にある PNG を開いて見ます。

## 決まりを確かめる道具

`yarn check` で静的解析・Vitest・ビルドを確かめます。静的解析だけなら `yarn check:static`、ファイルの決まりだけなら `yarn check:files` を使います。CI では時間を短くするため、静的解析、Vitest、ビルド、API 結合テスト、E2E を別ジョブで並列に実行します。

| 決まり | 道具 |
|---|---|
| ファイル名とフォルダ名がケバブケース、レイヤーのフォルダでは決まった役割だけ、server のレイヤーのフォルダの直下にファイルを置かない、`di/` は `.ts` / `.spec.ts` だけ、`composition/` は `*.registry.ts` / `*.registry.spec.ts` だけ、`src` に JavaScript を置かない、`locales/<小文字の言語コード>/<ケバブケース>.json`（言語のフォルダの下にフォルダを作らない、`src` の直下に JSON・CSS・SCSS を置かない）、presentation の Atomic Design のフォルダごとの役割と `*.module.scss`、`styles/` には `global.scss` だけ、`styles/themes/` には `_<ケバブケース>.scss` だけ | ls-lint（`.ls-lint.yml`） |
| ソースは spec から届く、spec は隣のソースを読み込む、どこからも使われないファイルを置かない | dependency-cruiser（`.dependency-cruiser.cjs`） |
| レイヤーの依存の向き、Hono と Node の HTTP アダプターは対応する handler に限定する、zod を読み込めるのは `infrastructure` だけ（`composition-root.ts` は型だけ）、コンテキストをまたいで `domain`・`application`・`infrastructure` を読み込まない（組み立ての `composition/` と、ESI 共通定数 `infrastructure/esi/esi-defaults.client.ts` は除く）、`handler` は `domain`・`application`・`infrastructure` を読み込まない、server の `src/` に決まったもの以外のフォルダを置かない（読み込まれたときに分かる）、`domain`・`shared-kernel`・`di` は npm のパッケージと Node の組み込みモジュールを読み込まない、`di` は自分のフォルダの外を読み込まない、`domain`・`shared-kernel`・`handler` は `di` と `composition` を読み込まない、`composition` は `handler` と組み立てのルートを読み込まない、クラウド用の組み立てからローカル専用実装に到達しない、`application` は Node の組み込みモジュールを読み込まない（使うときは infrastructure のポートの実装に包む）、`domain` は `shared/src/contracts` を読み込まない、`packages/shared` は `packages/server`・`packages/web` も npm のパッケージも Node の組み込みモジュールも読み込まない、`packages/(server|web)/src` は `packages/(server|web)` の中の自分の `src` の外を読み込まない、web の `locales/` を読み込めるのは presentation だけ、Atomic Design の段は下の段だけを読み込む、hooks と providers は atoms〜pages を読み込まない | dependency-cruiser（`.dependency-cruiser.cjs`） |
| 型、書き方 | TypeScript、ESLint、Prettier |
| SCSS の書き方、テーマのファイル以外に色の値を書かない | Stylelint（`stylelint.config.js`、`stylelint-config-standard-scss`） |
| web の presentation の JSX のタグの間に文字列を直書きしない（spec は除く） | ESLint（eslint-plugin-i18next の `no-literal-string`、`jsx-text-only`） |
| web の presentation の TSX で、色の属性（`fill`、`stroke` など）と `style` に色の値（16 進、`rgb()` などの色の関数）を書かない（spec は除く。色の名前は見ない） | ESLint（`no-restricted-syntax`） |

道具で確かめられないこと（`x.ts` の隣に `x.spec.ts` があること、`src` の下のレイヤーでないフォルダの JavaScript など）は、レビューで見ます。
`src` の直下に置けるのは、server では `main.ts`、`import-sde.ts`（SDE の取り込みのコマンド）と組み立てのルート（`composition-root.ts`、`local-composition-root.ts`、`aws-api-bootstrap.ts` と spec）、web では `main.tsx` だけです。これもレビューで見ます（ls-lint のキーは下のフォルダにも効き、レイヤーのキーと重なるため）。
SCSS の `@use` の向きも、レビューで見ます。

## 画面の部品とスタイル（web）

- `presentation/` は Atomic Design で分けます。役割は、`atoms/`・`molecules/`・`organisms/` では `component`、`templates/` では `template`、`pages/` では `page`、`hooks/` では `hook`、`providers/` では `provider` です。`presentation/` の直下にはファイルを置かず、このフォルダと `styles/` だけを置きます。
- 下の段だけを読み込みます。atoms はほかの段を読み込まず、molecules は atoms だけ、organisms は molecules と atoms だけ、templates は organisms から下だけを読み込みます。pages は presentation の何でも読み込めます。
- hooks と providers は Atomic Design の段より下にあります。どの段からも使えますが、hooks と providers からは atoms〜pages を読み込みません。
- スタイルは SCSS だけで書きます。コンポーネントごとに、隣に `*.module.scss` を1つ置きます。名前はコンポーネントの名前から役割を除いたものです（`local-panel.component.tsx` → `local-panel.module.scss`）。この名前の対応はレビューで見ます。SCSS は Vite の機能で読み込み、`*.module.scss` の型は `vite/client` から来ます。
- 色は `var(--color-…)` だけで使います。値は `styles/themes/` で決めます。テーマのファイルは Sass の partial なので `_` で始めます（`_dark.scss` など）。テーマのファイル以外に色の値（16 進、色の名前、`rgb()`・`hsl()` などの色の関数）を直接書きません。
- テーマは `@mixin colors` で `--color-bg`、`--color-surface`、`--color-text`、`--color-text-muted`、`--color-accent`、`--color-danger`、`--color-warning`、`--color-ok`、`--color-intel`（インテルで知らせた敵）、`--color-backdrop`（ダイアログの後ろを暗くする色）と、セキュリティ帯の `--color-sec-high`、`--color-sec-low`、`--color-sec-null`、`--color-sec-wormhole` を決めます。`styles/global.scss` が `:root` にテーマを当て、フォント（`"Segoe UI", system-ui, sans-serif`）と body の余白を決めます。`global.scss` は `main.tsx` で1度だけ読み込みます。
- フォントは Windows 11 と CI のランナー（`windows-2025`）の両方にある Segoe UI を先頭にして、スクリーンショットがぶれないようにします。

## 多言語化（UI）

- 画面に出す文字列は、コンポーネントに直接書かず、`packages/web/src/locales/<lang>/*.json` から読みます。今は `en` だけです。
- 道具は i18next と react-i18next です。`presentation/providers/i18n.provider.tsx` が i18next を用意し、`main.tsx` と spec（`render(..., { wrapper: I18nProvider })`）がそれで包みます。`locales/` を読み込めるのは presentation だけです。
- 文字列を足すときは、`locales/en/common.json` にキーと英語の文を足し、コンポーネントでは `const { t } = useTranslation();` の `t("app.title")` のように使います。キーの型は `locales/i18next.d.ts` が `en` の JSON から作るので、ないキーや綴りの違うキーは `yarn check`（型チェック）で落ちます。キーの抜けを確かめるテストは要りません。
- 名前空間（JSON のファイル）を足すときは、`i18next.d.ts` の `resources` と `i18n.provider.tsx` の `resources` と `ns` の両方に足します。ファイル名はケバブケース、言語のフォルダは小文字の言語コードです（ls-lint で確かめます）。
- 日時と数は、言語の設定に合わせた書式で出します。時刻の基本は EVE Time（UTC）です。
- 星系や船などゲーム内の名前は翻訳せず、SDE の名前を使います。

## 時刻

- 内部では、すべて UTC（ISO 8601）で持ちます。
- 表示は EVE Time（UTC）に固定します（タイムゾーンの設定は持ちません）。

## 依存パッケージ

- いくつかのワークスペースで使う依存（`typescript`、`vite` など）は、それぞれの `package.json` に同じ範囲を書きます。Yarn の catalog は Dependabot が更新できないので使わず、Dependabot の `minor-and-patch` のグループで足並みをそろえます。

## 秘密情報

- EVE SSO の Client Secret、API キー、トークンは、環境変数かリポジトリの外のファイルに置きます。リポジトリに入れません。
