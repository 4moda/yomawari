# 進め方とロードマップ

## 進め方

- 作業は、**1つのプルリクエストで読み切れる大きさ**（目安: 変更 400 行前後まで、関心は1つ）に分ける。
- 実装とレビューは、別々の AI エージェントが行う。全体の取りまとめ役（オーケストレーター）が、レビューの結果を見て、直すか、マージするかを決める。
- 1つの作業ごとに、ブランチ → プルリクエスト → レビュー → 修正 → マージ（squash）の順で進める。
- 画面に関わる作業では、E2E テストと画面のスナップショットを必ず更新し、レビューでスナップショットの画像も見る。
- マージは CI の `check` が通ってから。今は非公開のリポジトリなので手順で守り、公開したら main にブランチの規則を足して `check` を必須にする。

## ステップ

| # | 作業 | 中身 | 状態 |
|---|---|---|---|
| 1 | モノレポの土台 | Yarn のワークスペース（mise でバージョンを固定）、TypeScript、ESLint、Prettier、Vitest、`apps/server`・`apps/web`・`packages/shared` の骨組み、ファイル名とテストの決まりを確かめる仕組み（ls-lint、dependency-cruiser） | 完了 |
| 2 | E2E とスナップショット | Playwright、サーバーと画面を立ち上げて撮る仕組み、スナップショットの保存場所、レビュー用のコマンド | 完了 |
| 3 | CI | GitHub Actions。Windows のランナー（`windows-2025` に固定。上げるときは基準の画像も撮り直す）の1つのジョブで、mise-action で道具をそろえ、`yarn check` と `yarn e2e` を走らせる。E2E のスクリーンショットは Windows（`-win32`）の基準の画像とだけ比べ、Linux の画像は作らない。E2E が失敗したら `test-results/` を成果物（artifact）として上げる。Dependabot で actions と npm を毎週更新する | 完了 |
| 4 | レイヤーの境界の lint | オニオンの依存の向きを dependency-cruiser の規則で強制する（server と web のレイヤー、Hono は `http.handler.ts` だけ、コンテキストをまたがない、`domain` は自分自身と `shared-kernel` だけで npm と `packages/shared` を使わない、`packages/shared` は `apps` を読み込まない） | 完了 |
| 5 | 多言語化の土台 | i18next と react-i18next で UI の文字列を `locales/en` から読む。キーの抜けは、`en` の JSON から作るキーの型で型チェックが見つける（テストは書かない）。presentation から `locales/` を読めるよう境界の規則を足す | 完了 |
| 6 | UI の土台 | Atomic Design のフォルダ（atoms、molecules、organisms、templates、pages）、`sass-embedded` で SCSS と CSS Modules、色のテーマを CSS のカスタムプロパティにして `styles/themes/` に切り出す、Stylelint でテーマのファイル以外の色の直書きを禁じる、フォントの指定をはっきり書く、スクリーンショットの撮り直し。context の provider は `providers/`（役割 `provider`）に置く | 完了 |
| 7 | Cartography のドメイン | 星系、ゲート、Ansiblex、`JumpGraph`、`RoutePlanner`、`NeighborhoodFinder`、`MapProjection`。7a: 値とエンティティ、`JumpGraph`、`NeighborhoodFinder`。7b-1: `JumpGraph` に `connectionsOf(id, options)`（`{ to, kind }` を返す）と `systems()` を足し、地図の色分けのための `SecurityBand`（wormhole の決まりを含む）と `RoutePlanner`。7b-2: `MapProjection` | 完了 |
| 8 | SDE の取り込み | 公式 SDE から地図用の JSON を作るローダー（`buildNumber` 付き、値 `SdeVersion`）。ID と数値（NaN など）の確かめもここで行う。ID が 32000000 以上の星系（401 星系。Abyssal などの特別な空間と見ている。読み込むときに確かめる）は読み込まない。使い道ができたら見直す。8a: SDE の行から地図の JSON を作る変換と確かめ、その JSON から `JumpGraph` を作るローダー。8b: 最新の SDE を取ってきて地図の JSON を書き出すコマンド（JSON はコミットする） | 完了 |
| 9 | 地図の API | 周辺の星系とつながりを返す REST API。星系の位置は `MapProjection` で決まった大きさの論理的な枠（例: 1000×1000）に写して返す。`GET /api/map/neighborhood?system=<ID>&jumps=<0〜10、既定 3>&jumpBridges=<true/false、既定 true>`。起動時に地図の JSON を読む。route の入力（クエリ）と状態コード（400、404）、エラーの本文 `ApiErrorResponse`。名前の検索はステップ 10a | 完了 |
| 10 | 地図の画面 | 周辺の地図を SVG で描く。API の論理的な枠の座標を、SVG の `viewBox` で画面の大きさに合わせる。E2E とスナップショット。最初の API クライアントは `main.tsx` で React の context の provider を通して渡す（`main.tsx` をレイヤーの規則の例外にしない）。公開するなら、CCP の著作権と商標の表示（ライセンス 7.1、ADR 0004）を About のページかフッターに出す。10a: 星系の名前の検索 API（`GET /api/systems/search?q=<2 文字以上>`、上限 10）と、`position2D` の向きの確認（y は北、x は東。`position` への切り替えは足さない）。10b: API クライアント（`main.tsx` から provider で渡す）、読み込みの hook、星系の検索、ジャンプ数の選択（1〜10、既定 3。数は `packages/shared` から）、読み込み・見つからない・エラー・J-space の表示、セキュリティの表示の丸め、フッターの CCP の表示。10c: SVG の地図（`viewBox` は API の枠、ゲートは線、Ansiblex は破線、星系はセキュリティ帯の色の円と名前、中心を強調、クリックでその星系を中心にする。名前には暗い縁取り。地図は main の残りの広さいっぱい） | 完了 |
| 10d | 地図の操作 | ズームとパン、星系の多い所で名前の重なりを減らす（10c では重なりを許す）。中心を変えた後もフォーカスを保つ（読み込みの間は前の地図を出したままにするか、新しい中心にフォーカスを移す）。地図のタブ移動は1か所にし、星系の間は矢印のキーで動く。10d-1（完了）: ズームとパン（d3-zoom。ホイール、ドラッグ、ピンチ、1〜8 倍、地図の外へ引き出せない、ズームのボタン、中心を変えたら戻す。ズームとパンでは React は描き直さず、d3-zoom が地図の `<g>` の transform と `--map-zoom` を書く。円・名前は逆の拡大、線は `non-scaling-stroke` で、画面の上の大きさは変わらない。ダブルクリックではズームしない）。10d-2: 名前の重なりを減らす。10d-3: フォーカスとタブ移動、矢印のキー（ズームしている間は、表示の外に隠れた星系にフォーカスを移さない） | 10d-1 完了 |
| 10e | 全体の地図 | 宇宙全体を1枚に描く。10e-1: server と web が読む宇宙のファイル `data/universe.json`（地域、星座、星系、ゲート、全体の地図での位置 `universeMap`。[ADR 0007](adr/0007-one-universe-file.md)）を `sde:import` で作り、server をこれに移す（完了）。10e-2: web のホストがこのファイルを静的なファイルとして配り、web で読む（完了）。10e-3: 全体の地図の画面。遠くでは地域の名前、近づくと星系の名前を出し、10d のズームと名前の重なりを減らす仕組みを使う。全体の地図は、土台の SVG（ゲートの線、星系の点、名前）を universe.json から前もって作り、その上に、これから足す情報（主権、キル、インテル、ルートなど）を層として重ねる形を検討する。作るのはビルドの時で、リポジトリには入れない。速さは前もって作る形と React で描く形を測って比べる。ズームのたびに点や名前の大きさ、線の太さを計算し直すと重い（10d-1 の測定で、5,000 星系ではホイール1段の1コマが最大約 167 ms）。そこで、ズームの段ごとに、その倍率に合わせた土台の SVG を前もって作っておき、段が変わったら差し替える形（地図のタイルのような段階表示）も検討する。段の差し替えで見た目が崩れないよう、ズームの操作の間は表示中の SVG をそのまま拡大縮小し、操作が終わったらその段の SVG に差し替える形を第一の案にする。見た目が良くなければ、別のやり方を考える。土台は層に分けることを検討する。ゲートの線の層、星系の点の層、名前の層を別にする。名前は前もって作る SVG に入れず、上の層で大きさを一定にし、重なりを減らして出す（10d-2 のしくみを使う）。線と点は、それぞれ前もって作るか、その場で描くかを、測って決める | 10e-2 まで完了 |
| 11 | EVE SSO のログイン | Web からの認可、セッション。利用者の設定（`Settings`）とともに、Ansiblex の登録（集約 `JumpBridgeSet`）もここで作る | 予定 |
| 12 | Diplomacy | スタンディングと主権を ESI から取り、地図に色を付ける | 予定 |
| 13 | Activity | 1時間ごとの統計と直近のキルを地図に重ねる | 予定 |
| 14 | Pilot と Local | ローカルの貼り付けと、パイロットの評価 | 予定 |
| 15 | Threat | ギャングの追跡（キルメールから） | 予定 |
| 16 | 取り込み API と agent | REST の取り込み、Rust の agent（タスクトレイ） | 予定 |
| 17 | Intel | インテルの解釈とギャングへの反映 | 予定 |
| 18 | Travel Watch | ルートの見張りと警告（音） | 予定 |
| 19 | Hunting | 狩り場探しの画面 | 予定 |

agent の最初の版は Windows だけを対象にし、Rust の GNU ツールチェーン（`x86_64-pc-windows-gnu`）でビルドする。

2つ目の言語を足すときは、言語の間でキーがそろっているかを確かめる仕組みも足す（キーの型は `en` だけから作るため）。

順番や分け方は、進めながら見直す。
