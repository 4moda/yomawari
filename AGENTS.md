# yomawari の作業ルール（AI エージェント向け）

- **人が保守できないもの（コード、道具、スクリプト、文書）は作らない。** 自前の仕組みより定評のある道具と素直なコードを選び、設定は短く、分かりにくい所にはコメントを付け、文書は短くする。
- 先に読むもの: [docs/workflow.md](docs/workflow.md)（作業の進め方と、今の状態の見つけ方）、[docs/architecture.md](docs/architecture.md)、[docs/domain/](docs/domain/)、[docs/coding-rules.md](docs/coding-rules.md)、[docs/adr/](docs/adr/)、クラウド化の設計 [docs/cloud/](docs/cloud/)（architecture.md、仕様書3つ）。作業の計画と進捗は [GitHub のマイルストーン](https://github.com/4moda/yomawari/milestones) に置く。
- 機能を足すときは、まず `docs/domain/` の用語・モデル・決まりを更新し、それからコードを書く。
- レイヤーの依存は外から内へだけ（domain ← application ← infrastructure / presentation ← handler）。handler は server の `src/handler/` の1か所だけで、置くのは `*.handler.ts`（入口）と `*.routes.ts`（ルーティングの表）だけ。Hono などの実行環境のライブラリを読み込めるのは `*.handler.ts` だけ（例外は、サーバーを起動する入口の `main.ts` と、`composition-root.ts` の型だけの import）。外部 API の JSON は infrastructure で翻訳して止める。server のフォルダはレイヤーが先（`packages/server/src/<レイヤー>/<コンテキスト>/`）。
- TypeScript のファイル名は小文字、長ければケバブケース、役割はピリオドで区切る（`gang.repository.ts`）。
- ソースファイルごとに、同じ階層に `*.spec.ts` / `*.spec.tsx`（Rust は `*.spec.rs`）を置く。
- UI の文字列は `locales/` から読む（今は英語だけ）。
- 画面を変えるプルリクエストでは、`packages/web/e2e/` の E2E テストとスクリーンショットを更新する（`yarn e2e:update` で撮り直し、`yarn e2e` で確かめる。ズーム・慣性など動きを変えるときは連続スクリーンショットや動画で実動作も確かめる）。
- 秘密情報（EVE SSO の Client Secret、API キー、トークン）をリポジトリに入れない。
- プルリクエストは、CI の `check` が通ってからマージする（`gh pr checks <番号> --watch` で確かめる）。main には直接コミットしない。プルリクエストには対応する Issue をリンクし、進捗を Issue に反映する。リポジトリが非公開の間は GitHub で強制できないので、この決まりは手順で守る。
- README で他のツールに触れない。このツールが何をするかだけを短く書く。
- ゲームのチャットログの文面を、そのままテストや文書に入れない。形だけをまねた例文にする。
