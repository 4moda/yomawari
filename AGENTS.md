# yomawari の作業ルール（AI エージェント向け）

- 先に読むもの: [docs/architecture.md](docs/architecture.md)、[docs/domain/](docs/domain/)、[docs/coding-rules.md](docs/coding-rules.md)、[docs/adr/](docs/adr/)。
- 機能を足すときは、まず `docs/domain/` の用語・モデル・決まりを更新し、それからコードを書く。
- レイヤーの依存は外から内へだけ（domain ← application ← infrastructure / presentation）。外部 API の JSON は infrastructure で翻訳して止める。
- TypeScript のファイル名は小文字、長ければケバブケース、役割はピリオドで区切る（`gang.repository.ts`）。
- ソースファイルごとに、同じ階層に `*.spec.ts` / `*.spec.tsx`（Rust は `*.spec.rs`）を置く。
- UI の文字列は `locales/` から読む（今は英語だけ）。
- 秘密情報（EVE SSO の Client Secret、API キー、トークン）をリポジトリに入れない。
- README で他のツールに触れない。このツールが何をするかだけを短く書く。
- ゲームのチャットログの文面を、そのままテストや文書に入れない。形だけをまねた例文にする。
