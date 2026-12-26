# 用語集

| 用語 | コード上の名前 | 意味 |
|---|---|---|
| ランディングページ | `LandingPage` | クラウド版の `/`。紹介と、Intel Map・GitHub への入口。動きは [cloud/architecture.md](../cloud/architecture.md)。紹介画像の人物名とレポートは架空のものを使う |
| Intel Map | `SitePage` | 地図とフィードを使う画面。クラウド版の `/map`、ローカル版の `/` で開く。未認証なら EVE SSO の入口を表示する |
| 星系 | `SolarSystem` | EVE の星系。SDE から読む |
| SDE の版 | `SdeVersion` | 地図を作った SDE の `buildNumber` と、出た日時（UTC） |
| ゲート | `Connection`（種類 `stargate`） | 隣の星系へつながる門。SDE の `mapStargates` から読む |
| Ansiblex | `Connection`（種類 `jumpBridge`） / `JumpBridgeSet` | 発進星系を領有するアライアンスの所属キャラが利用対象となる k-space 星系間の橋と、キャラ別の検出結果 |
| つながり | `Connection` | 2つの星系の間の双方向のジャンプ。種類（`ConnectionKind`）はゲート（`stargate`）か Ansiblex（`jumpBridge`） |
| ルート | `Route` | 出発地から目的地までの星系の並び。出発地と *Hop* の並びで持つ |
| ジャンプ | `Hop` | 隣の星系への1回のジャンプ。行き先と、つながりの種類（ゲートか Ansiblex）を持つ |
| 表示の枠 | `Viewport` | 地図を描く画面の幅、高さ、余白 |
| 地図の点 | `MapPoint` | 星系を画面に写した位置（x、y。y は下向き） |
| ジャンプ数 | `jumpDistance` | 2つの星系の間のゲートと橋の数 |
| 選んだ星系 | （web の画面の状態） | 地図で丸で示す星系（なければ、なし）。クリック、検索、一覧の行で変わる（現在地の追跡では変わらない）。J-space の星系は地図にないので、知らせを出して選びを外す |
| 星系の検索 | `searchSystems` / `SystemMatch` | 名前の一部から星系を探すこと（前方一致を先、途中の一致を後）と、その結果の1件。決まりは contexts.md |
| セキュリティ帯 | `SecurityBand` | 地図の色を決める high / low / null / wormhole の区分。決まりは contexts.md |
| 現在地 | `PlayerLocation` | ログイン中のキャラクターの星系と、取得元・観測時刻。Local のログの移動を優先し、使えない間は ESI に聞く（ADR 0026）。決まりは contexts.md |
| スタンディング | `Standing` | 相手への評価（−10〜+10 の有限の数） |
| 関係 | `Relation` | スタンディングから決める味方（friendly、0 より大きい）・中立（neutral、0）・敵（hostile、0 より小さい） |
| 連絡先 | `ContactList` | 出どころ（個人・コーポ・アライアンス）ごとの、相手とスタンディングの一覧。決まりは contexts.md |
| 主権 | `Sovereignty` | 星系を持っているアライアンス・コーポ・勢力（なければ `null`） |
| キルメール | `Killmail` | 船が撃沈された記録。被害者と攻撃者を持つ |
| 公開キルメール | `PublishedKillmail` | R2Z2 の番号と公開時刻が分かるキルメール |
| 最新ファイルの項目 | `LatestEntry` | 公開キルメールと最新ファイルに入った時刻 |
| 受信カーソル | `knownLast` | ブラウザーが最新ファイルと通知を重ねて確認した最後の番号。復旧の上限に達したら未復旧の範囲を記録して先に進む |
| 新着通知候補 | `liveKillIds` | 同期済みの接続で、順番どおりに届いた初見のキルメールの ID。接続・復旧中に受け取ったものは表示に使い、通知候補から外す |
| Feed の収集範囲 | `Coverage` | 収集の始まり、連続して読めた範囲、欠損と現在の状態 |
| 宇宙の活動 | `SystemActivity` | 星系ごとの直近1時間のジャンプ数・船キル数・ポッドキル数・NPC キル数 |
| 直近のキル | `assembleRecentKills` / `RecentKill` | 直近 N 分（既定 10、設定で変える）にプレイヤーを最後に見た星系ごとの、キルメール1件と、攻撃者と損失。地図に出す |
| ポッドのまとめ | `mergePods` / `PodLoss` | 船を失ったパイロットがすぐ後に同じ星系でポッドも失ったとき、1件にすること。決まりは contexts.md |
| 星系の直近のキル | `SystemKill` | 最新ファイルと星系の履歴から画面で組み立て、地図の下の System の欄に出すキル |
| 船の役割 | `ShipRole` | 探索、採掘、輸送・産業、戦闘、泡を張る船、HIC、ブラックオプス、サイノ、キャピタル、不明 |
| パイロットの評価 | `ThreatAssessment` | hunter / prey / unknown と、その理由 |
| インテル | `IntelMessage` / `IntelReport` | インテルのチャンネルに書かれた行と、その解釈の結果 |
| nv | `IntelStatus.notVisible` | no visual。敵はいるが姿が見えない（ステルス・クロークなど）。船が分からない目撃として扱う |
| clr | `IntelStatus.clear` | その星系に敵がいない。それより古い敵の目撃を消す（損失は残す） |
| +N | `IntelReport.count` | 報告に書かれた人数 |
| ギャング | `Gang` | 一緒に行動していると推定した、敵の集まり |
| 目撃 | `Sighting` | ギャングがいつ、どこで、何によって確認されたか |
| 移動 | `Journey`（予定） | 利用者が見張りを頼んだ移動 |
| 危険 | `Hazard`（予定） | ルートの近くにある危ないもの |
| 警告 | `Alert`（予定） | 利用者に知らせる危険。音を鳴らすことがある |
| 狩り場 | `HuntingGround`（予定） | 狩りの候補の星系と、その評価 |
| EVE Time | （`Date`） | ゲーム内の時刻（UTC） |
| 利用者 | （Identity） | yomawari を使う人。EVE SSO でログインしたキャラクターで見分ける。yomawari は自分のパスワードを持たない |
| キャラクター | `CharacterId` | EVE のキャラクター。ID は ESI と SSO が使う数（SSO のトークンの `sub` の `CHARACTER:EVE:<ID>`） |
| ログイン | （EVE SSO） | 利用者が EVE SSO でキャラクターを確かめてもらうこと。終わるとセッションができる |
| セッション | `Session` | ログインしたブラウザーとキャラクターを結ぶ、サーバーの記録。期限があり、ログアウトで消える |
| リフレッシュトークン | （`Session` の中） | SSO から受け取る、ESI のアクセストークンを取り直すための秘密。サーバーの中だけに置く |
| 持ち主 | `OwnerId` | 設定や Ansiblex などの持ち主を示すキー（shared-kernel）。今はログインしたキャラクター（`character:<CharacterId>`） |
| 設定 | `Settings` | 持ち主ごとの設定（インテルのチャンネル名、見張りの範囲、表示の言語、敵の報告を残す時間）。時刻は EVE Time（UTC）に固定 |
| 利用規約への同意 | `TermsAcceptance` | 持ち主が同意した利用規約の版と日時。今の版に同意するまで地図を使えない |
| 計測と個人最適化の同意 | `AnalyticsChoice` | 利用状況を Google Analytics で数え、紹介ページの広告を個人に合わせてよいかの答え。ブラウザーごとに覚え、答えるまではどちらもしない |
| 広告枠 | `AdUnit` | 紹介ページに 1 つだけ置く Google AdSense の枠。AdSense のアカウントと枠の番号の組（[ADR 0033](../adr/0033-ads-on-the-home-page.md)） |
| 計測する操作・失敗 | `AnalyticsAction`・`AnalyticsProblem` | 同意した人についてだけ数える、決まった名前の操作と失敗。中身（名前、星系、エラーの文面）は付けない |
| 保存データの削除 | `DeleteSavedData` | 本人の設定、Ansiblex、同意の記録、セッションを server から消してログアウトすること |
| 持ち主の識別子 | `CharacterOwner` / `ownerHash` | EVE がキャラクターと EVE アカウントの組ごとに返す値。前回のログインと違えば、キャラクターが譲渡されたとみなす |
| 保存データの期限 | `OwnedDataLifetime` | クラウドの設定、Ansiblex、同意の記録を、最後のログインか変更から 1 年で消す決まり |
| 共有の範囲 | `SharingScope` | インテルの報告を誰が読めるか。今は本人だけ（`private`） |
| 敵の知らせ | `EnemyAlert` | 現在地の近くに新しい敵の報告が出たことを、音とカードで知らせるもの |
| 地図の報告 | `Report` | 1つの星系で敵を見たことと、敵が船を失ったこと。味方は入れない。出どころはキルメールとインテル |
| 一覧 | `Feed`（`feedEntries`） | 直近のキルとインテルの目撃を、星系ごとのカードにして、近い順か新しい順に並べて、出どころ（`FeedKind`: すべて / `killmail` / `intel`）などで絞り込めるようにした一覧。別の窓（小窓）にも出せる |
| キルの記録 | `KillRecord` | キル1件: 被害者（味方も含む）と、攻撃したプレイヤー |
| キルの札 | `KillLabel` | 被害者への自分のスタンディングで決める語と色（Loss、Kill） |
| スタンディングの段 | `StandingBand` | friendly / neutral / bad（-5 以上 0 未満）/ terrible（-5 より下） |
