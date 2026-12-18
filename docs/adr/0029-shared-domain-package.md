# 0029 依存のないドメインは `packages/domain` に置き、server と web が使う

- 状態: R3 で実装（イシュー #188。設計は 2026-12-15、イシュー #172、#171、#176）。現在の配置は [ADR 0030](0030-shared-onion-layers.md) が置き換える。

## 背景

ギャングの検出、味方の判定、直近のキルの集計、Intel の解釈は、ブラウザで行う（[ADR 0022](0022-feed-service-and-domain-events.md)、[0026](0026-browser-reads-intel-and-local-moves.md)）。同じ規則を server にも残すので、コードは1つで、両方が使う必要がある。当初は `domain` が `apps/server/src/domain/` にあり、web は自分の `domain/` を持つ。[ADR 0017](0017-server-layer-first-folders.md) は、server の中をレイヤーを先に区切る決まり。

## 決定

- npm にも `packages/shared` にも依存しないドメイン（エンティティ、値、ドメインサービス、ドメインイベント、`shared-kernel`）を、新しい workspace パッケージ `packages/domain` に移す。server と web の両方が読む。
- ADR 0017 の決まりは、server の中のレイヤーの区切りとして残る。`packages/domain` の中は、**コンテキストごと**に区切る（`activity/`、`diplomacy/` など。レイヤーはドメインの1つだけなので、レイヤーを先にする意味がない）。`application`、`infrastructure`、`presentation`、`handler`、`composition` は、今のとおり各アプリに残る。
- 依存の向きは外から内だけ: 各アプリ、`packages/shared` は `packages/domain` を読めるが、`packages/domain` は何も読まない。`.dependency-cruiser.cjs` と `.ls-lint.yml` に、この決まりを足す。
- web の `domain/` に今ある、画面の言葉の規則（`enemy-alert.service` など）は、web に残す。サーバーと共有する規則だけを移す。
- 移す手順は [R3 の Issue #188](https://github.com/4moda/yomawari/issues/188)。中身は変えない。**3つの仕様書の `x-domain` のパスも、その手順で直す。**

## 理由と結果

- 規則のコードが1つなので、server と web で答えが食い違わない。
- 移すとファイルのパスが変わり、`docs/domain/` と `docs/architecture.md` の書き方、仕様書の `x-domain` を直す必要がある。
- パッケージの境界は、Lambda の入口でもそのまま使える（ドメインが AWS を知らない）。
