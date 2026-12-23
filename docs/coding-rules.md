# コーディングの決まり

人が保守できないもの（コード、道具、スクリプト、文書）は作りません。自前の仕組みより定評のある道具と素直なコードを選び、設定も文書も短くします。

決まりの多くは `yarn check` が確かめます（[決まりを確かめる道具](#決まりを確かめる道具)）。細かい条件は、設定のファイルとそのコメントが正です。

## レイヤー（オニオンアーキテクチャ）

依存は外側から内側へ向かう一方向だけにします。内側は外側を知りません。

| レイヤー | 置くもの | 依存してよい先 |
|---|---|---|
| `domain` | エンティティ、値オブジェクト、ドメインサービス、ドメインイベント、方針（policy） | なし。JavaScript の標準の機能だけ（npm パッケージも Node の組み込みモジュールも使わない） |
| `application` | ユースケース、ポート（外の世界へのインターフェース） | `domain`、`contracts`。Node の組み込みモジュールは使わず、ポートの実装に包む |
| `infrastructure` | ポートの実装（ESI・zKillboard・SSO のクライアント、DB、SDE の読み込み） | `application`、`domain`、`contracts` |
| `presentation` | server: controller（入力を確かめ、ユースケースを呼び、出力を整える。HTTP を知らない）。web: ページ、テンプレート、コンポーネント、hook、スタイル | `application`、`domain`、`contracts` |
| `handler`（server だけ） | ルーティングの表（`*.routes.ts`、Hono を知らない）と、実行環境ごとの入口（`*.handler.ts`） | `presentation` |

- server の診断ログは共通の `utils/logger.ts` を使います。application、infrastructure、presentation から参照できる例外はこのファイルだけです。domain からは参照しません。
- server のフォルダはレイヤーが先で、その下がコンテキストです（`src/<レイヤー>/<コンテキスト>/`、[ADR 0017](adr/0017-server-layer-first-folders.md)）。レイヤーのフォルダの直下にはファイルを置きません。
- 共通のドメインは `packages/shared/src/domain/<コンテキスト名>/`、API・メッセージ・静的ファイルの型と定数は `packages/shared/src/contracts/` に置きます。契約からドメインは参照できますが、逆はできません。どちらもアプリ・Node・npm に依存しません（[ADR 0030](adr/0030-shared-onion-layers.md)）。
- コンテキストは、ほかのコンテキストの `domain`・`application`・`infrastructure` を読み込みません。共通の値は `shared-kernel` に置き、`shared-kernel` からはコンテキストを読み込みません。例外は、組み立ての `composition/` と ESI の共通の定数だけです。
- 外部の API の JSON は `infrastructure` の中で zod で確かめ、翻訳して止めます（腐敗防止層）。`domain` に ESI の型を持ち込みません。
- server の `di/`（[ADR 0012](adr/0012-server-di-container.md)）は、自分のフォルダの外を読み込みません。`domain`・`handler` から `di/` と `composition/` は読み込みません。`composition/` は登録だけを行い、`handler` と組み立てのルートを読み込みません。
- `packages/server` と `packages/web` は、互いのコードを読み込みません。

## ファイル名（TypeScript）

| 決まり | 例 |
|---|---|
| 小文字だけ。長い名前はケバブケース | `route.ts`、`gang-detector.ts` |
| レイヤーでの役割は、ピリオドで区切って付ける | `gang.entity.ts`、`gang.repository.ts`、`local-panel.component.tsx` |

役割の名前は次の中から選びます。

- domain: `entity`、`value`、`service`、`event`、`policy`
- application: `usecase`、`port`
- infrastructure: `repository`、`client`、`loader`
- presentation: server は `controller`、web は `component`、`template`、`page`、`hook`、`provider`
- handler: `handler`、`routes`
- composition: `registry`
- di: 役割は付けない

`src` の直下に置けるのは、起動の入口と組み立てのルートだけです。server では `main.ts`、`import-sde.ts`、`composition-root.ts`、`local-composition-root.ts` など、web では `main.tsx` です。

## テスト

- ソースファイル1つにつき、同じ階層にテストを1つ置きます（`gang-detector.service.ts` → `gang-detector.service.spec.ts`）。
- 単体テストとプロセス内の結合テストは Vitest で書きます（UI は Testing Library）。
- ゲームのチャットログを、そのままテストの材料に入れません。形だけをまねた例文を作ります。

### HTTP API（Bruno）

`packages/server/test/http/` に機能ごとに置きます。`yarn test:api` は、偽の EVE SSO とメモリ保存を使う専用のサーバー（`127.0.0.1:3101`）を起動し、終わると止めます。

### E2E（Playwright、Chromium）

- `packages/web/e2e/` に `*.e2e.ts` の名前で、画面や操作のまとまりごとに置きます。隣の spec は要りません。
- `yarn e2e` は、専用の API サーバー（:3100）と、ビルドした画面の preview（:4173）を立ち上げます。開発サーバー（:3000、:5173）とはポートが別なので、同時に動かせます。開発サーバーを使わないのは、ビルドで作るファイルがないためです（[ADR 0011](adr/0011-about-page-and-licences.md)）。`yarn check` には入れません。
- 基準の画像は `e2e/__screenshots__/` にコミットします。フォントが OS で違うので Windows（`-win32`）だけを持ち、CI も固定した Windows のイメージ（`windows-2025`）で比べます。イメージを上げるときは撮り直します。
- `__screenshots__` は1段だけなので、画像の名前は全部のテストファイルを通して重ならないようにします。
- 複数のファイルで使うフィクスチャとヘルパーは `e2e/support/` に置きます。各テストは独立したブラウザーコンテキストで走らせます。
- 画面を変えたら `yarn e2e:update` で撮り直し、画像を見て確かめてからコミットします。時刻など毎回変わる所は `mask` で隠します。レビューでも、差分の PNG を開いて見ます。

## 決まりを確かめる道具

`yarn check` は、静的解析（`yarn check:static`）、Vitest、ビルドを走らせます。ファイルの決まりだけなら `yarn check:files` です。

| 決まり | 道具 |
|---|---|
| ファイルとフォルダの名前、レイヤーごとの役割、置いてよい場所 | ls-lint（`.ls-lint.yml`） |
| レイヤーとコンテキストの依存の向き、Hono・zod・Node を読み込める場所、手元専用の部品とクラウドの分離、spec と隣のソースの対応、使われないファイル | dependency-cruiser（`.dependency-cruiser.cjs`） |
| 型、書き方 | TypeScript、ESLint、Prettier |
| JSX に文字列と色の値を直書きしない | ESLint（`eslint.config.js`） |
| SCSS の書き方、テーマのファイル以外に色の値を書かない、文字の大きさと太さは変数を使う | Stylelint（`stylelint.config.js`） |
| API の仕様書の形 | Spectral（`yarn lint:specs`） |

道具で確かめられず、レビューで見ること:

- `x.ts` の隣に `x.spec.ts` があること
- `src` の直下に決まったファイルだけがあること、レイヤーでないフォルダに JavaScript がないこと
- SCSS の `@use` の向き、`*.module.scss` とコンポーネントの名前の対応

## 画面の部品とスタイル（web）

- `presentation/` は Atomic Design で分けます（`atoms`・`molecules`・`organisms`・`templates`・`pages`）。下の段だけを読み込みます。`presentation/` の直下にはファイルを置きません。
- `hooks` と `providers` は、どの段からも使えます。逆に `atoms`〜`pages` は読み込みません。
- スタイルは SCSS だけで書きます。コンポーネントの隣に `*.module.scss` を1つ置き、名前は役割を除いたものにします（`local-panel.component.tsx` → `local-panel.module.scss`）。
- 色は `var(--color-…)` だけで使います。値はテーマのファイル（`styles/themes/_dark.scss` など）の `@mixin colors` で決め、ほかには書きません。
- 文字の大きさと太さ、余白、角丸、部品の高さは `styles/_sizes.scss` の変数（`var(--font-size-…)`、`var(--space-…)` など）を使います。
- 文字は `Heading` と `Text`、ボタンは `Button`・`LinkButton`・`IconButton`・`IconLink`・`ItemButton`・`TextButton`・`MenuItem`、入力は `Input`・`Select`、小さなラベルは `Tag` を使います（どれも `atoms/`）。Molecule から上は用途を選ぶだけにし、文字の大きさ・太さ・色とボタンの見た目を書きません。書いてよいのは並べ方と余白です（[ADR 0031](adr/0031-design-variables-and-atoms.md)）。
- 例外は、地図の SVG の中の文字と、色の違う紹介ページです。どちらも同じ変数を使い、変数にない大きさは紹介ページの一番大きな題名だけです。
- フォントは、Windows 11 と CI のランナーの両方にある Segoe UI を先頭にします。スクリーンショットがぶれないようにするためです。

## 多言語化（UI）

- 画面に出す文字列は、コンポーネントに直接書かず、`packages/web/src/locales/<lang>/*.json` から読みます。今は `en` だけです。`locales/` を読み込めるのは presentation だけです。
- 文字列を足すときは、`locales/en/common.json` に足し、`useTranslation()` の `t("app.title")` で使います。ないキーは型チェックで落ちるので、キーの抜けを確かめるテストは要りません。
- 名前空間（JSON のファイル）を足すときは、`i18next.d.ts` の `resources` と、`i18n.provider.tsx` の `resources` と `ns` の両方に足します。
- 日時と数は、言語の設定に合わせた書式で出します。
- 星系や船などゲーム内の名前は翻訳せず、SDE の名前を使います。

## 時刻

内部では、すべて UTC（ISO 8601）で持ちます。表示は EVE Time（UTC）に固定し、タイムゾーンの設定は持ちません。

## 依存パッケージ

いくつかのワークスペースで使う依存（`typescript`、`vite` など）は、それぞれの `package.json` に同じ範囲を書きます。Yarn の catalog は Dependabot が更新できないので使わず、Dependabot の `minor-and-patch` のグループで足並みをそろえます。

## 秘密情報

EVE SSO の Client Secret、API キー、トークンは、環境変数かリポジトリの外のファイルに置きます。リポジトリに入れません。
