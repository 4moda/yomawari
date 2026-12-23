# 0011 About のページはハッシュで開き、OSS のライセンスは Vite のビルドで書き出す

- 状態: 決定（2026-12-08。11b-2 で `#/settings` を足して更新。#110 で設定はページではなくダイアログにした。14b で足した `#/local` は、20a で地図の画面の情報パネルに移して外した（[0013](0013-split-view.md)）。2026-12-14、イシュー #155 で、ローカルの分析を `#/capsuleers` のページに分けた）
- 現在: Capsuleers のページ（`#/capsuleers`）は廃止した（#207）。今のページは [用語集](../domain/glossary.md) と [クラウド構成](../cloud/architecture.md) を参照。

## 背景

フッターの CCP の表示（EVE Developer License の 7.1 の著作権と商標の表示、CCP と関係がないこと）と「Map data: SDE build …」が、地図の画面の下で場所を取っていた。ブラウザーに配る OSS のライセンスも見せたい。どちらも1つの About のページにまとめる。今の web にはルーターがない。

## 決定

- ページは、アドレスのハッシュで選ぶ。見出しのメニューの「Capsuleers」が `#/capsuleers`（人を調べるページ。今はローカルの分析）、`#/about` が About のページで、それ以外（ハッシュなしも）はメニューの「Intel」（地図と Feed のページ）。`#/settings` は、Intel か Capsuleers（直前に見ていた方）の上に設定のダイアログを開いた状態（#110）。
  - `pages/site.page.tsx` が `hooks/use-location-hash.hook.ts`（`hashchange` を `useSyncExternalStore` で読むだけ）でページを選ぶ。ページへのリンクは、ふつうの `<a href="#/about">`、`<a href="#/settings">` と `<a href="#/">` で、ブラウザーの戻るも効く。
  - 設定は、ブラウザーの `<dialog>`（`showModal`）で開き、閉じるボタン、Esc、背景のクリックで閉じる。後ろの画面は残り、更新も続く。ページから開いたなら、閉じるときは履歴を1つ戻る。直接 `#/settings` を開いたなら、戻る先がないので、アドレスを `#/` に置き換える。保存していない編集があるときは、うっかり押しやすい背景のクリックでは閉じない。
  - Intel と Capsuleers は外さずに `hidden` で隠す。戻ったとき、検索や地図の拡大、ローカルの分析の結果がそのまま残る。見出し（メニュー、星系の検索、ログイン）と敵の知らせ（音と通知）は2つで共通。
  - ページが替わったら、新しいページの `h1` にフォーカスを移し、`document.title` を替える。
  - ルーターのライブラリ（React Router など）は入れない。ページはまだ少なく、ハッシュならサーバーの設定（どのパスでも `index.html` を返す）も要らない。ページが増えて、パスの引数や入れ子が要るようになったら、ライブラリを入れ直して考える。
- ヘッダー（右端、アカウントの右）は、About のページへのリンクを置く（2026-12-12 まではフッター。何も入らない帯になるので ADR 0013 でヘッダーへ移した）。CCP の表示はどの画面からもこのリンクで1回のクリックで届く。
- OSS のライセンスは、Vite に組み込みの `build.license`（Vite 8）で、ビルドのたびに `dist/licenses.txt` に書き出す。中身は、バンドルに入った npm のパッケージの名前、版、ライセンスの識別子、ライセンスの文（Markdown）。About のページはこのファイルへリンクする。
  - 生成物なのでコミットしない（`dist/` ごと git に入らない）。依存を上げたら、次のビルドで自然に変わる。
  - 新しい道具（`rollup-plugin-license` など）は足さない。Vite 8 は Rolldown で動き、Rollup のプラグインの動きは確かめにくい。
  - server の依存は入れない。server はブラウザーに配らず、手元で `node_modules` のまま動く（ライセンスの文は各パッケージの中にある）。クラウドで動かすときに見直す。
- 開発サーバーは `licenses.txt` を作らない（`/licenses.txt` を開くと、SPA のフォールバックで `index.html` が返り、地図の画面になる）。そのため E2E は、ビルドしたものを Vite の preview（`/api` の proxy は開発サーバーと同じ）で開いて走らせる。

## 確かめたこと（2026-12-08）

- [EVE Developer License](https://developers.eveonline.com/license-agreement) の 7.1 は、CCP の権利の表示（「© 2014 CCP hf. All rights reserved.」と商標の文を「substantially as follows」）を残すことを求める。画面と README の表示は、この年も含めて文のとおりにした。どこに、どれほど目立たせて出すかは書いていない。CCP と関係がないと書くことも求めていない（2.7 は CCP やその代理人を名乗ることを禁じる）。About のページとフッターのリンクで足りると考える。
- 艦の印の画像（ゲームのクライアントの `res:/ui/texture/shared/brackets/`）も CCP のもので、同じライセンスと表示で同梱する（2026-12-13）。2.1(a) は、非営利のアプリの中で Game Data（画像を含む）を使い、表示し、配ることを許す。ただし、クライアントから取り出した画像がそれに当たるとは名指しで書いていない（当たると読んだ）。CCP が外すよう求めたら `apps/web/src/assets/ship-brackets/` を外して自前の形に戻す。有料にする時は 4 章を読み直す。
- 2026-12-08 のビルドで `licenses.txt` に入ったのは 16 のパッケージ（react、react-dom、scheduler、i18next、react-i18next、html-parse-stringify、zod、d3 の 9 つ）で、約 16 KB。
