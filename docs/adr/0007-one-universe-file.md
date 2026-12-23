# 0007 server と web が読む宇宙のファイルを1つにする

- 状態: 決定（2026-12-07）

## 決定

- SDE から作る地図のデータを、リポジトリの直下の `data/universe.json`（宇宙のファイル）1つにする。server と web の両方がこのファイルを読む。どちらのアプリにも属さないので、`apps/` の外に置く。
- `sde:import` が書き出し、コミットする。作り直し方は [ADR 0004](0004-ccp-sde-static-data.md) のとおり。server は起動時に読む（環境変数 `UNIVERSE_PATH` で替えられる）。
- 型と `UNIVERSE_FORMAT_VERSION` は `packages/shared/src/contracts/universe.ts` に置く。server と web は同じ zod のスキーマで形と版を確かめる。zod は infrastructure の中だけで使い、`packages/shared` は npm のパッケージを読み込まないので、スキーマは server と web に1つずつ置き、互いを指すコメントで揃える。スキーマに型の必須の項目がないか、項目の型が違うと型チェックで落ちる（スキーマにだけある項目や、型の任意の項目の抜けは落ちない）。
- 10e-2 で、web のホストがこのファイル1つを静的なファイルとして配り、web はそれを読む。REST の API は作らない。
- 配り方は `vite-plugin-static-copy` で、開発ではもとの場所から `/data/universe.json` として配り、ビルドでは `dist/data/universe.json` に写す（preview はそれを配る）。ファイルをリポジトリに2つ置かない。Vite の `publicDir` を `data/` にしないのは、`data/sde/`（SDE のダウンロード。git に入らない）まで配られるため。
- 2026-12-23 追記: クラウドの `/data/` のファイルは関数 `static-data` が更新し、配備はすでにあるファイルを置き換えない。だから読む側を壊す変更では、`formatVersion` を上げ、ファイル名も変える（例: `universe.v3.json`）。`sovereignty.json` と `activity.json` も同じ。

## 形

JSON を `JSON.stringify(_, null, 2)` で字下げして書く。配列はどれも ID の順（ゲートは `from`、`to` の順）なので、SDE が変わった時の差分が読める。

| 項目 | 中身 |
|---|---|
| `formatVersion` | 形の版。読む側を壊す変更（項目の名前、削除、型の変更）と、読む側がみな要る項目を足す時に上げる。今は 2（1 に `securityBand` を足した） |
| `sde` | もとにした SDE の `buildNumber` と `releaseDate`（ISO 8601、UTC） |
| `universeMapBox` | `universeMap` の論理的な枠。今は 10000×10000。SVG の `viewBox` にそのまま使える |
| `regions`、`constellations` | ID と英語の名前（星座には `regionId` も）。読み込んだ星系を持つものだけ |
| `systems` | ID、英語の名前、`regionId`、`constellationId`、`securityStatus`（−1.0〜1.0）、`securityBand`（high、low、null、wormhole）、`position`（x, y, z。メートル）、`position2D`（x, y。メートル。J-space は `null`）、`universeMap` |
| `stargates` | ゲートでつながる2つの星系 `{ from, to }`。組ごとに1つ、`from` < `to` |

- `universeMap` は、宇宙全体を `universeMapBox` に入れた時の星系の位置（0.1 に丸める）。`MapProjection` で `position2D` から作るので、画面にそのまま使える。y は下へ増え、北が上。縦横の比は保ち、余った向きは真ん中に寄せる。`position2D` が `null` なら `null`。
- `securityBand` は地図の色分けのセキュリティ帯。決まりは server の domain（`security-band.value.ts`、docs/domain/contexts.md）にあり、`sde:import` がその決まりで計算して書く。web はこの値をそのまま使い、決まりを持たない。server は読み込みで形を確かめるだけで、API の `securityBand` は実行時に domain の決まり（`securityBandOf`）で求める。決まりの元は server の domain なので、消さない。
- ID が 32000000 以上の星系は入れない（ADR 0004）。
- 大きさ（ビルド 3772124）: 地域 103、星座 1133、星系 8089、ゲートの組 6991。約 4.1 MB、gzip で約 510 KB。

## 理由

- 星図の土台は SDE が変わった時にしか変わらない。決まったファイル1つにすれば、server と web が同じものを見て、web は投影を作り直さなくてよい。
- 宇宙全体の地図（10e-3）は全部の星系を一度に描くので、API で少しずつ取るより、ファイルを1度読むほうが素直。

## ライセンス

- 中身は CCP の SDE のデータで、EVE Developer License に従う。条件は ADR 0004 にある。
