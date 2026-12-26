# 0033 広告は、同意した人の紹介ページにだけ出す

- 状態: 採用（[#157](https://github.com/4moda/yomawari/issues/157)）。

## 決定

- Google AdSense の枠を、紹介ページの機能紹介の下に 1 つだけ置く。大きさは Google に任せる（`data-ad-format="auto"`）。画面の下のほうなので、高さが変わっても操作の邪魔にならない。公開版（クラウド）の `prd` だけで、dev とローカル版には出さない。
- 地図には出さない。
- 計測と同じ 1 つの答え（[ADR 0032](0032-usage-statistics-with-consent.md) の「Accept all」）で許可する。答える前と断った後は、広告のスクリプトを読み込まない。
- 個人に合わせない広告だけを頼む（`requestNonPersonalizedAds`）。
- 枠は server の設定 `YOMAWARI_AD_UNIT`（`ca-pub-…/<枠の番号>`、公開値）で決め、測定 ID と同じ応答の `adUnit` で web に渡す。空なら何も出さない。サイトが審査に通るまでは空にする。
- `ads.txt` は `packages/web/public/` に置く。

## 理由

- Google は、警報や案内が目的の画面と、裏で動いていて注意が他に向いている画面への広告を認めていない（[ポリシー](https://support.google.com/adsense/answer/10502938)）。ゲームの横で警報を待つ地図は、これに当たるおそれがある。ログイン中の画面で広告のスクリプトを動かすことも避けたい。
- 欧州で個人に合わせた広告を出すには、Google が認定した同意の画面が別に要る（[条件](https://support.google.com/adsense/answer/13554116)）。帯を 2 つ出すより、合わせない広告だけにする。その代わり、欧州では広告が出ないことがある。
- EVE の Developer License 4.4(c) は、利用の邪魔にならない一般の広告を認めている。

## 注意

- AdSense の管理画面で「自動広告」を有効にしない。決めた場所以外にも広告が出る。
- 広告を時間や Feed の更新で読み直さない。
