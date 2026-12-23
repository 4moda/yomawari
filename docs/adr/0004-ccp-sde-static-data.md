# 0004 静的データは CCP の公式 SDE から取る

- 状態: 決定（2026-12-06）

## 決定

- `https://sde.evetech.net/tranquility/latest/` の目録から、表ごとの JSONL（gzip）を取る。
- 使う表: `mapSolarSystems`、`mapStargates`、`mapRegions`、`mapConstellations`。船名の辞書のために `types` と `groups`。
- ビルドの時（またはサーバーの起動前の準備の段階）に、地図用の小さな JSON に変える。`buildNumber` と一緒に保存し、新しい版が出たら作り直す。

## 確かめたこと（2026-12-06）

- `mapSolarSystems` の1行には、`solarSystemID`、`constellationID`、`regionID`、`securityStatus`、`position`（x, y, z）、`position2D`（x, y）、`stargateIDs`、多言語の `name`（`en`、`ja` など）がある。
- `mapStargates` の1行には、`stargateID`、`solarSystemID`、`destination.solarSystemID` がある。
- 確かめた時点の版: buildNumber 3772124（2026-12-02 11:06 UTC）。

## 確かめたこと（2026-12-07、同じ版）

- `_sde` の1行に `buildNumber` と `releaseDate` がある。値 `SdeVersion` はここから作る。
- `mapRegions` と `mapConstellations` の1行には、ID、多言語の `name`、`position` がある（星座には `regionID` も）。
- `position2D` がないのは、J-space の 2604 星系と、ID が 32000000 以上の 401 星系だけ。J-space は `position2D` を `null` にして持つ。
- ID が 32000000 以上の 401 星系は、地域 ADR01〜05（星系 AD001 など 200）、VR-01〜05（V-001 など 200）、GPMR-01（GPMS-01 の 1）にあり、どれにもゲートがない。読み込まない。変換は、これらの星系へのゲートがあれば誤りにして止まる。
- ゲートは 13982 行で、どれも行き先の星系があり、両向きにそろっている（組にして 6991）。
- 地図の JSON（星系 8089、ゲートの組 6991）は、詰めて約 2 MB、字下げして約 3 MB。

## 生成するファイルを作り直す

- `yarn workspace @yomawari/server sde:import` を走らせ、変わった `data/universe.json`（宇宙のファイル。形は [ADR 0007](0007-one-universe-file.md)）と `data/ships.json`（船名の辞書）をコミットする。2026-12-07 までは `apps/server/data/star-map.json` だった。
- コマンドは、目録（`latest/`）から7つの表（`_sde`、`mapSolarSystems`、`mapStargates`、`mapRegions`、`mapConstellations`、`groups`、`types`）を取り、2つの JSON に変えて、いつも書き直す。表示は版の番号と地域・星座・星系・ゲート・船の数で、版が前と同じなら `unchanged` と出す。
- 書き込みが途中で止まり、既存の JSON や版情報が壊れた場合は、同じコマンドを再実行する。旧版を表示できなくても、2 つの生成物を作り直す。読み込み権限などのファイルエラーはそのまま表示する。
- 目録の `buildNumber` と `_sde` の `buildNumber` が違えば止まる。ファイルは `Content-Encoding: gzip` で届き、`fetch` がほどく。User-Agent は `yomawari` だけを送る。
- 船名の辞書は、公開されている（`published`）船（`groups.categoryID` が 6）の typeID と、英語・日本語・中国語の名前（`ja`、`zh` はないことがある）。インテルの解釈（ステップ 17）が使い、server だけが読む。2026-12-23 追記: 名前は web が読み、グループ ID（`groupId`）は Feed がキルメールの艦のグループを引くのに使う。クラウドでは毎日作り直すので、配備は要らない（下の追記）。
- 2026-12-23 追記: クラウドでは関数 `static-data` が同じ変換を毎日行い、変わったときだけ S3 に書く（[配信設計](../cloud/architecture.md#共有データの作成)）。コミットした2つの JSON は、手元の版と、S3 を読めないときの予備に使う。
- 2つの JSON は生成物なので、Prettier にかけず（`.prettierignore`）、GitHub では `linguist-generated` にする。

## 地図

- 星系の配置には `position2D` を使う。ゲーム内の 2D の星図に近い形で、実際の星系の並びになる。
- 比べてみて見づらければ、`position` の x と z（上から見た配置）に替える。どちらも `MapProjection` の中で切り替えられるようにする。
- 2026-12-07 追記: `MapProjection` は今は `position2D` だけを読む。`position2D` が見づらいと分かったら、ステップ 10 で `position` の x と z への切り替えを足す。
- 2026-12-07 追記（ステップ 10）: `position2D` の向きを、ゲームの星図での場所が分かっている星系の SDE の座標で確かめた（スクリーンショットとは比べていない）。y は北へ増え（Deklein の 3T7-M8 は y = +4.5e17、Delve の 1DQ1-A は y = −3.9e17）、x は東へ増える（Hek は Jita より大きく、Dodixie は小さい）。ゲームの星図と同じ並びなので、`position` の x と z への切り替えは足さない。

## 注意

- SDE のデータの利用は、CCP の開発者ライセンスの条件に従う。
- 2026-12-07 に [ライセンス](https://developers.eveonline.com/license-agreement) を読んだ。
  - SDE の名前は出てこない。CCP が出すデータは「Game Data」として扱われ、アプリケーションの中でなら使い、表示し、配ってよい（2.1(a)）。
  - 非営利であること（4.1、4.3）。終了したら、アプリケーションを公開するのをやめる（6.6(b)）。
  - 著作権と商標の表示を残す（7.1）。README に書いた。
  - リポジトリにデータのファイルを置くことは、直接は書かれていない。地図の JSON は、このアプリケーションが使うデータとしてコミットする。公開の前に、もう一度読み直す。
  - 4.4: お金を得てよいのは、使うのに ISK を払ってもらう、寄付（運営と保守の費用を埋めるためだけで、使うことの条件にしない）、使う邪魔にならない広告だけ。
  - 2.2: CCP は使ってよいものを足したり外したりできる。外されたものは、知らせのメールから7日で使えなくなる。
  - 2.6: はっきり認められていない権利は、すべて CCP が持つ。
  - 6.7: CCP に求められたら、受け取ったものと CCP の商標を返すか消し、5営業日のうちにそうしたと証明する。
  - 7.3: CCP の商標（EVE のロゴなど）を、ほかの商標・名前・記号と組み合わせない（CCP の書面の同意がない限り）。
- 公開の前に、コミットしてよいか分からなければ、`universe.json` をコミットするのをやめ、ビルドかデプロイの時に `sde:import` を走らせる形にする。
- ステップ 10: Web の画面を公開したら、7.1 の表示を画面の中（About のページかフッター）にも出す。
- 2026-12-08 追記（ステップ 10f-3）: 7.1 の表示は About のページ（`#/about`）に置き、地図の画面のヘッダーからリンクする（[ADR 0011](0011-about-page-and-licences.md)）。
