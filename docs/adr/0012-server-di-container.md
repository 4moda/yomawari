# 0012 サーバーにデコレーター式の軽量 DI コンテナーを置く

- 状態: 決定（2026-12-08）

## 背景

[ADR 0009](0009-key-based-storage.md) で保存をキーで引くリポジトリのポートに分け、手元では SQLite（`node:sqlite`）、テストではメモリーまたは `:memory:` の SQLite、将来クラウドへ移るときは AWS DynamoDB や Cloudflare KV / D1 に差し替える方針にしている。

11c（Ansiblex の登録）やステップ 12 以降でリポジトリ・外部クライアント・ユースケース・controller が増えるにつれ、`composition-root.ts` に手動の `new` を並べるだけでは、環境ごとの保存先の切り替えや依存の組み立てが肥大化する。一方で、ビルド時のパス差し替え（エイリアス）で環境ごとに別のビルド成果物を作るのは避け、単一のビルド成果物のまま実行時（組み立て時）に保存先を切り替えたい。外部の大きな DI ライブラリは依存を増やし、独自の仕組みを抱え込むことになるため入れない。

## 決定

- **`apps/server/src/di/` に自前の軽量 DI コンテナーを置く。** 外部の npm パッケージも Node の組み込みモジュールも読み込まない純粋な TypeScript とする。
  - `token.ts`: `Symbol.for` とコンパイル時のファントム型を組み合わせた `InjectionToken<T>` と `createToken<T>(name)`。
  - `injectable.ts`: `Lifecycle`（`Singleton` / `Transient`）と `@injectable(lifecycle)`（既定は `Singleton`）。メタデータは `WeakMap` に持ち、`reflect-metadata` と `emitDecoratorMetadata` は使わない。
  - `inject.ts`: コンストラクター引数にトークンを結び付ける `@inject(token)` パラメーターデコレーター（`WeakMap` に保持）。
  - `container.ts`: アプリやテストごとに生成できる `Container` クラス（グローバルな可変状態を持たない）。`register`（`useClass` / `useFactory` / `useValue`）、`resolve`（循環依存・未登録・`@injectable` や `@inject` の抜けを明快なエラーで検出）、`clear` を提供する。
- **デコレーターの設定は server だけに閉じる。** `apps/server/tsconfig.json` で `experimentalDecorators: true` を有効にする。`apps/web` は既存の React Context Provider を維持し、デコレーターは使わない。
- **トークンは各コンテキストに置き、オニオン境界を保つ。**
  - コンテキストをまたぐ1つのトークンファイルは作らない。各コンテキストの `application/`（ポート・ユースケース）・`presentation/`（controller）・`infrastructure/`（`SQLITE_DATABASE_TOKEN` のような技術固有の依存）にトークンを定義する。
  - `domain/` と `shared-kernel/` は `di/` を読み込まない（純粋な JavaScript のまま保つ）。
  - `handler/`（`api.routes.ts`、`http.handler.ts`）も `di/` を読み込まない（Service Locator を持ち込まない）。
  - `di/` 自体は `apps/server/src/di/` の外（コンテキスト、`shared-kernel`、`packages/shared`、npm、Node の組み込みモジュール）を一切読み込まない。
- **登録の責務を `apps/server/src/composition/` のレジストリーに分ける。**
  - `composition/core.registry.ts`: 環境によらないユースケース・controller・`NodeSessionSecrets` などを登録する。
  - `composition/sqlite.registry.ts`: 手元の既定（ファイル DB）とテスト（`:memory:` DB）向けに、SQLite リポジトリを `useClass` で登録する。
  - `composition/memory.registry.ts`: テスト向けにインメモリーのリポジトリを `useClass` で登録する。
  - `composition-root.ts` は `Container` を作り、渡されたストレージの登録と `registerCore` を実行して controller を解決し、`createApiRoutes` と `createHttpHandler` に渡すだけの薄い入口にする。
  - 将来クラウドへ移るときは、同じ `composition/` の下に `dynamodb.registry.ts` や `kv.registry.ts` などの登録ファイルを足し、実行時の選択（起動の入口）で切り替える。ビルド成果物は1つのまま保ち、Cloudflare Workers のように `node:sqlite` がない実行環境では [ADR 0009](0009-key-based-storage.md) のとおり薄い実行環境アダプターや動的 import で分離する。
- **境界の決まりは道具で強制する。** `.ls-lint.yml` に `apps/server/src/di/**`（`.ts` / `.spec.ts`）と `apps/server/src/composition/**`（`.registry.ts` / `.registry.spec.ts`）を足し、`.dependency-cruiser.cjs` で `di/` の独立性、`composition/` の組み立て専用としての制約、`domain/`・`shared-kernel/`・`handler/` から `di/` と `composition/` への参照禁止を確かめる。
- **単体テストは直接 `new` のまま保つ。** ユースケース・controller・リポジトリの単体テストではコンテナーを使わず、コンストラクターにモックや既定引数（`now` など）を直接渡せる形を維持する。結合テスト（`composition-root.spec.ts`）とレジストリーの spec で、Memory / SQLite の切り替えや `container.register(...)` による個別トークンの差し替えを確かめる。

## 結果

- 新しい npm 依存を足さずに、型安全なトークンとコンストラクター注入で保存先（Memory / SQLite / 将来の DynamoDB・KV など）を差し替えられる。
- `domain/`・`shared-kernel/`・`handler/`・`apps/web` の責務と純粋性は変わらない。
- 新しいリポジトリやユースケースを足すときは、`@injectable()`・`@inject(...)` を付け、該当する `composition/*.registry.ts` に1行足すだけで組み立てに組み込める。
