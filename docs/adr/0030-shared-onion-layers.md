# 0030 オニオンの共有層を `packages/shared` に置く

- 状態: 採用。[ADR 0029](0029-shared-domain-package.md) の配置を置き換える。共有ドメインを外部依存から隔離する決定は維持する。

## 決定

- `packages/shared/src/domain/<コンテキスト名>/` に共有する規則とモデルを置く。コンテキストをまたいで使う値は `domain/shared-kernel/` に置く。各コンテキストが参照できるのは自分と shared-kernel だけで、shared-kernel は他のコンテキストを参照しない。
- `packages/shared/src/contracts/` に API・メッセージ・静的ファイルの型と定数を置く。契約からドメインは参照できる。ドメインから契約は参照せず、どちらもアプリ、Node 組み込み、npm への依存を持たない。
- ユースケース、外部サービスのアダプター、組み立て、画面専用のドメインは `server`・`web` に残す。両アプリは共通モデルを `@yomawari/shared/domain/…` から読み込む。既存の契約サブパス（例: `@yomawari/shared/auth`）とデータの形式は変えない。

## 理由と結果

共通コードを一つの workspace で見渡せるようにしつつ、モデルとデータ契約を別の層にする。workspace 自体を境界とはみなさず、ディレクトリ間の依存を検査する。仕様書の `x-domain` は現在のドメインを指す。
