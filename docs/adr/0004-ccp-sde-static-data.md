# 0004 静的データは CCP の公式 SDE から取る

- 状態: 決定（2026-12-06）

## 決定

- `https://sde.evetech.net/tranquility/latest/` の目録から、表ごとの JSONL（gzip）を取る。
- 使う表: `mapSolarSystems`、`mapStargates`、`mapRegions`、`mapConstellations`。後から船の種類のために `types` と `groups`。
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
- 地図の JSON（星系 8089、ゲートの組 6991）は約 2 MB。

## 地図

- 星系の配置には `position2D` を使う。ゲーム内の 2D の星図に近い形で、実際の星系の並びになる。
- 比べてみて見づらければ、`position` の x と z（上から見た配置）に替える。どちらも `MapProjection` の中で切り替えられるようにする。
- 2026-12-07 追記: `MapProjection` は今は `position2D` だけを読む。`position2D` が見づらいと分かったら、ステップ 10 で `position` の x と z への切り替えを足す。

## 注意

- SDE のデータの利用は、CCP の開発者ライセンスの条件に従う。
