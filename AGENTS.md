# yomawari の作業ルール（AI エージェント向け）

- **人が保守できないもの（コード、道具、スクリプト、文書）は作らない。** 自前の仕組みより定評のある道具と素直なコードを選び、設定は短く、分かりにくい所にはコメントを付け、文書は短くする。
- 先に読むもの: [docs/architecture.md](docs/architecture.md)、[docs/domain/](docs/domain/)、[docs/coding-rules.md](docs/coding-rules.md)、[docs/adr/](docs/adr/)。
- 機能を足すときは、まず `docs/domain/` の用語・モデル・決まりを更新し、それからコードを書く。
- レイヤーの依存は外から内へだけ（domain ← application ← infrastructure / presentation ← handler）。handler は server の `src/handler/` の1か所だけで、置くのは `*.handler.ts`（入口）と `*.routes.ts`（ルーティングの表）だけ。Hono などの実行環境のライブラリを読み込めるのは `*.handler.ts` だけ（例外は、サーバーを起動する入口の `main.ts` と、`composition-root.ts` の型だけの import）。外部 API の JSON は infrastructure で翻訳して止める。
- TypeScript のファイル名は小文字、長ければケバブケース、役割はピリオドで区切る（`gang.repository.ts`）。
- ソースファイルごとに、同じ階層に `*.spec.ts` / `*.spec.tsx`（Rust は `*.spec.rs`）を置く。
- UI の文字列は `locales/` から読む（今は英語だけ）。
- 画面を変えるプルリクエストでは、`apps/web/e2e/` の E2E テストとスクリーンショットを更新する（`yarn e2e:update` で撮り直し、`yarn e2e` で確かめる）。
- 秘密情報（EVE SSO の Client Secret、API キー、トークン）をリポジトリに入れない。
- プルリクエストは、CI の `check` が通ってからマージする（`gh pr checks <番号> --watch` で確かめる）。main には直接コミットしない。ロードマップの状態の変更も、そのステップのプルリクエストに入れる。リポジトリが非公開の間は GitHub で強制できないので、この決まりは手順で守る。
- README で他のツールに触れない。このツールが何をするかだけを短く書く。
- ゲームのチャットログの文面を、そのままテストや文書に入れない。形だけをまねた例文にする。

## 作業の進め方

- [docs/roadmap.md](docs/roadmap.md) のステップごとに、小さなプルリクエストを1つ作る。
- エージェントはそれぞれ自分の git worktree（`../yomawari-<ステップ>`）で作業し、元のクローンではブランチを切り替えない。
- 実装とレビューは別のエージェントがする。マージは CI の `check` が通ってから、squash でする。
- `apps/server/.env` は読まず、コミットもしない。
- コミットには署名し、AI の共著者の行（`Co-Authored-By` など）を入れない。
- まだ予定に入れない思いつきは GitHub の issue に書く。
