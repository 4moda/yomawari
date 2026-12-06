# 0005 テストはソースの隣に置く

- 状態: 決定（2026-12-06）

## 決定

- ソースファイル1つにつき、同じ階層に `*.spec.ts` か `*.spec.tsx` を置く。
- TypeScript は Vitest（UI は Testing Library）で書く。
- Rust は `foo.rs` の隣に `foo.spec.rs` を置き、`#[cfg(test)] #[path = "foo.spec.rs"] mod spec;` で読み込む。

## 理由

- テストのないファイルが、一覧を見ただけで分かる。
- レイヤーの決まりと同じ場所でテストを書くので、ドメインのテストは外部につながずに書ける。
