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
| 10d | 地図の操作 | ズームとパン、星系の多い所で名前の重なりを減らす（10c では重なりを許す）。中心を変えた後もフォーカスを保つ（読み込みの間は前の地図を出したままにするか、新しい中心にフォーカスを移す）。地図のタブ移動は1か所にし、星系の間は矢印のキーで動く。10d-1（完了）: ズームとパン（d3-zoom。ホイール、ドラッグ、ピンチ、1〜8 倍、地図の外へ引き出せない、ズームのボタン、中心を変えたら戻す。ズームとパンでは React は描き直さず、d3-zoom が地図の `<g>` の transform と `--map-zoom` を書く。円・名前は逆の拡大、線は `non-scaling-stroke` で、画面の上の大きさは変わらない。ダブルクリックではズームしない）。10d-2（完了）: 名前の重なりを減らす（重なる名前は、中心からのジャンプ数が少ない順、次に名前の順に1つだけ出し、ズームとパンの終わりに選び直す。隠した名前はポインターを載せるかフォーカスすると出る）。10d-3（完了）: フォーカスとタブ移動、矢印のキー（ズームしている間は、表示の外に隠れた星系にフォーカスを移さない。地図のタブの止まり所は1つで、最初は中心。星系はすべてボタンで、中心は `aria-current="location"` を付け、押しても何もしない。矢印のキーと Home の説明は `aria-describedby` で読み上げる。矢印は、画面の上でその向きの左右 45° の中にある、いちばん近い表示中の星系へ動く（密集した所では 1 倍で届きにくい星系があり、ズームすると届く）。Home で中心へ戻る。パンでフォーカス中の星系が表示の外に出たら、次の矢印でまずそこへパンして戻す。読み込みの間は前の地図を出したまま「読み込み中」を出し、地図で選んだ星系が新しい中心になったらそこへフォーカスを移す（フォーカスがページのほかの所にあれば動かさない）。ジャンプ数を減らしてフォーカス中の星系が消えたら、中心へ移す。読み込みに失敗して地図が消えると、フォーカスは失われる（今は許す）） | 完了 |
| 10e | 全体の地図 | 宇宙全体を1枚に描く。10e-1: server と web が読む宇宙のファイル `data/universe.json`（地域、星座、星系、ゲート、全体の地図での位置 `universeMap`。[ADR 0007](adr/0007-one-universe-file.md)）を `sde:import` で作り、server をこれに移す（完了）。10e-2: web のホストがこのファイルを静的なファイルとして配り、web で読む（完了）。10e-3: 全体の地図の画面。描き方は [ADR 0008](adr/0008-universe-map-drawing.md) のとおり、React がその場で描く SVG で、ゲートの線を path 1つ、星系の点をセキュリティ帯ごとに path 1つにし、太さはズームで変えない（`non-scaling-stroke`）。層は下から、線、点、これから足す情報（主権、キル、インテルなど）、名前。ズームは 1〜16 倍。10e-3a: 線と点の層、ズーム、画面を開く切り替え（見出しの「Neighbourhood」と「Universe」。完了）。10e-3b-1: 名前（16 倍より下では地域の名前を 10d-2 のしくみで重ならないように、16 倍では見えている星系の名前を全部。完了）。10e-3b-2: クリックでいちばん近い星系（画面で 12 px 以内）を選んで周辺の地図で開く、検索の欄で全体の地図をその星系に寄せて 16 倍にし、輪で示す（キーボードの道）。画面を切り替えても全体の地図は隠すだけで、ズームが残る。ズームのボタンは地図の上の帯に置き、名前と重ならない（完了） | 完了 |
| 10f | 全体の地図の操作の改善（利用者の要望、2026-12-08） | 10f-1: ズームを 54 倍まで（16 倍から3段上）、星系の名前を 16 / 1.5 倍（約 10.7 倍）から出す、点をズームとともに大きくし、クリックで拾う距離と輪もそれに合わせる、押している間のカーソルを `grabbing` に、ボタンとホイールの1目盛りを同じ 1.5 倍に、ズームをなめらかに（動きを減らす設定では動かさない）、ズームのボタンを地図の右上に重ねてアイコンに（完了）。10f-1b: 10f-1 の直しと追加（取り消されたズームの動き（`cancel`）の後に行き先が残り、名前が古いままになる不具合、ホイールの1目盛りは 125 px などでも1段、輪の `r` 属性を CSS の控えに、ズームのボタンの上のホイールでも地図をズーム、地図を外す時に動きを止める、トラックパッドの小さな動きは d3-zoom のままの速さ、元に戻すボタンは名前が出始める倍率（16 / 1.5 倍）で選んだ星系か画面の真ん中に、ドラッグの後に少しだけ慣性。完了）。10f-2: 全体の地図だけにする。周辺の地図の画面と `ViewSwitch` を外し、クリックと検索で星系を選び、選んだまま輪で示す。検索で選んだ J-space の星系は全体の地図にないので、知らせを出して輪を消す。server の周辺の地図とルートの API と、web の `searchSystems` は残す（完了）。10f-3: ライセンスとこのツールについてのページを作り、フッターを短くする（完了）。10f-4: ドラッグで画面に入ってくる星系の名前。画面の周りに約1画面分の余白をとって名前を描いておき、ドラッグの途中で画面がその余白を出たら1度だけ選び直す（完了） | 完了 |
| 11 | EVE SSO のログイン | Web からの認可、セッション、利用者の設定、Ansiblex の登録。11a: EVE SSO のログインとログアウト、セッション、保存の土台。大きいので3つに分ける。11a-1（完了）: Identity の用語とモデル、保存の土台（キーで引くリポジトリ、手元は `node:sqlite`。[ADR 0009](adr/0009-key-based-storage.md)）、集約 `Session` とその保存、SSO とセッションの作り方（[ADR 0010](adr/0010-eve-sso-and-sessions.md)）。11a-2 はサーバーの SSO で、2つに分ける。11a-2a（完了）: SSO のクライアント（PKCE、`jose` での JWT の確かめ、取り消し）と、ログイン・セッションのユースケース（コールバックでいつも新しい秘密、古いセッションと期限切れのセッションを消す、ログアウトでの取り消しは失敗してもよい）。11a-2b（完了）: ログイン・コールバック・ログアウト・`me` の API、Cookie、環境変数と `.env`、データベースのファイル、E2E のサーバーの設定。11a-3（完了）: web の見出しのログインのボタン、キャラクターの名前と顔、ログアウト。11b: 利用者の設定（`Settings`）。2つに分ける。11b-1（完了）: 設定のドメイン（`OwnerId`・`Settings`）、SQLite とメモリーの保存、`GET`/`PUT /api/settings` の API。11b-2（完了）: web の `#/settings` 画面、見出しのリンク、E2E。サーバーの DI コンテナー導入（完了、イシュー #43、[ADR 0012](adr/0012-server-di-container.md)）。11c: Ansiblex の登録（集約 `JumpBridgeSet`）。2つに分ける。11c-1（完了）: `JumpBridgeSet` のドメイン、`OwnerId` の shared-kernel 化、SQLite とメモリーの保存、DI 登録、`GET`/`PUT /api/jump-bridges` の API、周辺の地図への反映。11c-2（完了）: 全体の地図での Ansiblex の破線表示（ログイン中に `GET /api/jump-bridges` を読み、ゲートと同じ線の層の別の `<path>` に描く。[ADR 0008](adr/0008-universe-map-drawing.md)）、E2E。手で登録・削除する画面は作らない（ESI からの自動取り込みはイシュー #48） | 完了 |
| 12 | Diplomacy | スタンディングと主権を ESI から取り、地図に色を付ける。4つに分ける。12a（完了）: Diplomacy のドメイン（`Standing`・`ContactList`・`Sovereignty`・`StandingResolver`）。12b（完了）: Identity の ESI トークン更新の直列化・ローテーションと、Diplomacy の ESI クライアント・キャッシュ。12c（完了）: Diplomacy の API `GET /api/diplomacy/sovereignty` と DI 配線。12d（完了）: web の地図の色モードの切り替え（`Security` / `Sovereignty`）と E2E・スクリーンショット | 完了 |
| 13 | Activity | 1時間ごとの統計と直近のキルを地図に重ねる。2つに分ける。13a（完了）: Activity のドメイン（`ShipRole`・`ShipRoleClassifier`・`Killmail`・`SystemActivity`・`KillObserved`）、ESI・zKillboard のクライアントとキャッシュ、`GET /api/activity/systems` API と DI 配線。13b（完了）: web の地図の色モード `Activity`（`flashpoint`・`hot`・`busy`・`quiet`）と E2E・スクリーンショット | 完了 |
| 14 | Pilot と Local | ローカルの貼り付けと、パイロットの評価。2つに分ける。14a（完了）: Pilot と Local のドメイン（`PilotProfile`・`CombatRecord`・`ThreatAssessment`・`LocalSnapshot`・`LocalAssessment`・`LocalAnalyzer`）、ESI・zKillboard クライアント、`POST /api/local/analyze` API と DI 配線。14b（完了）: web の `#/local` 画面（貼り付け・判定バナー・パイロット一覧）、ヘッダーの `Local` リンクと E2E・スクリーンショット | 完了 |
| 15 | Threat | ギャングの追跡（キルメールから）。2つに分ける。15a（完了）: Threat のドメイン（`GangPolicy`・`Gang`・`GangDetector`・`GangSighted`/`GangMoved`/`GangExpired`）、`GET /api/threats/gangs` API、Local へのギャング照合統合と DI 配線。15b（完了）: web の地図の色モード `Threats`（確からしさに応じた危険色の輪）と `#/local` のギャング警告カード、E2E・スクリーンショット | 完了 |
| 16 | 取り込み API と agent | REST の取り込み、Rust の agent（タスクトレイ） | 予定 |
| 17 | Intel | インテルの解釈とギャングへの反映 | 予定 |
| 18 | Travel Watch | ルートの見張りと警告（音） | 予定 |
| 19 | Hunting | 狩り場探しの画面 | 予定 |
| 20 | 画面の分割（イシュー #62） | 左に地図、右に情報パネル。境界は左右に動かせて（ドラッグとキー）、幅を覚える。20a: 分割の画面と境界、右の上にローカルの分析（`#/local` の画面は外し、中身をパネルに移す）。ローカルは貼り付けの欄をなくし、枠の見出しのボタンでクリップボードを読んですぐ分析する（利用者の要望、2026-12-12。[ADR 0013](adr/0013-split-view.md)）。20b: その下に、選んでいる星系の情報（名前、セキュリティ、地域と星座、直近1時間の統計、直近のキルメール） | 完了 |
| 21 | プレイヤーの位置（イシュー #61） | ログイン中のキャラクターがいる星系を ESI（`esi-location.read_location.v1`）から取り、地図に印を出す。追跡（キャラクターが移ったら地図をそこへ寄せる）は、地図のアイコンで入れ切りする。切れば地図は動かない。21a: 位置の API `GET /api/location`。21b: 地図の印と追跡の切り替え（[ADR 0008](adr/0008-universe-map-drawing.md)）。21c: 追跡中は現在地の星系を選び、印はポートレートと名前 | 完了 |
| 22 | 地図の報告（利用者の要望、2026-12-12） | 直近のキルを地図に出す（RIFT の見せ方を参考にする）。キルがあった星系に橙の輪（古くなるほど薄い）、星系の名前が出るズームでは星系の横に小さいカード（星系と星系のセキュリティ、経過時間、被害者のポートレート・アライアンスのロゴ・名前・船、攻撃者の人数、zKillboard へのリンク）。web の「報告」は出どころに依らない形にする（インテルの表示はステップ 17 で足す）。22a: 直近のキルの API `GET /api/activity/recent-kills`。22b: 地図の輪とカード | 22a 完了、22b 予定 |

agent の最初の版は Windows だけを対象にし、Rust の GNU ツールチェーン（`x86_64-pc-windows-gnu`）でビルドする。

2つ目の言語を足すときは、言語の間でキーがそろっているかを確かめる仕組みも足す（キーの型は `en` だけから作るため）。

20〜22 は利用者の要望（2026-12-12）で、16 より先に進める。

順番や分け方は、進めながら見直す。
