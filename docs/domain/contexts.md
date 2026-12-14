# 各コンテキストのモデル

表記: **集約**、エンティティ、*値オブジェクト*、`ドメインサービス`、⚡ドメインイベント、§方針（policy）。

## Cartography（星図）

- エンティティ: 星系 `SolarSystem`（ID、名前、星座、地域、セキュリティ、*Position*、*Position2D*）。SDE から読み、変えない。ID が 32000000 以上の星系（Abyssal などの特別な空間）は読み込まない。
  - J-space の星系には、SDE に *Position2D* がない（`null` で持つ）。それ以外の星系にないときは、SDE の取り込みで誤りにする。
- ゲート: エンティティにせず、種類 `stargate` の *Connection* として持つ（SDE の `mapStargates` から読み込む）。
- **集約 JumpBridgeSet**: 持ち主（*OwnerId*、shared-kernel に置き、今はログインしたキャラクター `character:<CharacterId>`、将来の複数キャラクターやグループにも対応）ごとに登録した Ansiblex の組の集まり。
  - 各組は種類 `jumpBridge` の *Connection* として、小さい星系 ID が先（`from < to`）になるようにそろえ、`from` → `to` の順に並べて持つ。
  - 決まり: 両端は実在する別の k-space 星系（同じ星系どうしは `SelfLoopError`、知らない星系は `UnknownSystemError`、wormhole / J-space 星系は誤り）。同じ組の重複を許さない（向きを区別せず A-B と B-A は同じ組とみなす）。最大 200 組（`JUMP_BRIDGES_MAX`）。
  - まだ保存していない持ち主は空の `JumpBridgeSet` として読む。保存はキーだけで引く（`JumpBridgeSetRepository` の get・put・delete、[ADR 0009](../adr/0009-key-based-storage.md)）。知らない `shape` の行は未保存（空）とみなす。
- 値: *SystemId*、*SdeVersion*（SDE の `_sde` の `buildNumber` と `releaseDate`）。セキュリティは SDE の生の数（`securityStatus`）のまま持つ。
- 値 *SecurityBand*（high / low / null / wormhole）: 地図の色分けに使う。
  - wormhole: 星系 ID が J-space の範囲（31000000〜31999999、Thera を含む）。セキュリティより先に見る。ADR 0004 で確かめた SDE の列には wormhole を示す列がないため、ID で決める。
  - それ以外は、SDE の生の値 s で決める: high は s ≥ 0.45、low は 0.0 < s < 0.45、null は s ≤ 0.0。（説明: ゲームでは 0.45 は 0.5 と、0.0 < s < 0.05 は 0.1 と表示されるので、表示の帯と同じになる）
  - 表示する数はドメインの外で書式にする。0 < s < 0.05 は 0.1 と表示し、−0.0 は表示しないので、ただの `toFixed(1)` は誤り。
  - J-space の ID（31000001〜31002604、Thera は 31000005）は 2026-12-06 に ESI で確かめた。32000000 以上の 401 星系は wormhole ではない。丸めの扱いはゲームではまだ確かめていない。
- 値 *Connection*: 2つの星系の間の双方向のジャンプ。種類（*ConnectionKind*）は `stargate`（SDE のゲート）か `jumpBridge`（Ansiblex）。
  - 決まり: 両端は別の星系（同じ星系どうしは `SelfLoopError`）。
- `JumpGraph`: 星系と *Connection* から作るグラフ。作った後は変えない。
  - 決まり: 同じ星系を2回渡さない（`DuplicateSystemError`）。両端は渡した星系の中にある（`UnknownSystemError`）。
  - 同じ組と種類のつながりが重なったら（SDE はゲートを両側から載せる）、1つにまとめる。同じ組にゲートと Ansiblex があれば両方を持ち、Ansiblex を除いてもゲートは残る。
  - つながりのない星系も持てる。
  - 隣の星系を、Ansiblex を含めるか除くかを選んで出す。
  - 星系から出るジャンプを *Hop*（行き先と種類）の並びで出す。行き先の ID 順で、同じ組ではゲートが先。すべての星系も ID 順で出せる。
  - 元のグラフを変えずに Ansiblex を重ねた新しい `JumpGraph` を作れる（`withJumpBridges`。渡した組が空なら元のグラフをそのまま返す）。
- `RoutePlanner`: ジャンプ数が最短の *Route*（出発地と *Hop* の並び）を出す（幅優先探索）。Ansiblex を使うかを選べ、各ジャンプの種類が分かる。
  - 避ける星系を指定できる。出発地と目的地は、避ける星系に入っていても避けない（全体の回避リストを持ったまま、その星系へ行けるように）。地図にない ID は無視する。
  - ルートの星系の並び（出発地と各ジャンプの行き先）は `routeSystems(route)` で出す。
  - 道がなければ `null`（例外にしない）。出発地と目的地が同じなら、ジャンプのないルート。知らない出発地・目的地は `UnknownSystemError`。
  - 同じ長さの道が複数あれば、出発地から順に、各ジャンプでいちばん小さい ID を選ぶ。同じ組にゲートと Ansiblex があればゲートを使う（燃料が要らない）。
  - 後から: 安全な道を選ぶ（セキュリティで重みを付ける）。同じ長さの道のうち、Ansiblex の少ない道を選ぶ。
- `NeighborhoodFinder`: 1つ以上の出発地（星系1つか、ルートの星系の並び）から N ジャンプ以内の星系を、いちばん近い出発地からの *JumpDistance* と一緒に *NearbySystem* として出す（全部の出発地を 0 から始める幅優先探索）。Ansiblex を含めるか選べる。N = 0 なら出発地だけ。出発地が空なら `RangeError`、知らない出発地は `UnknownSystemError`。
- `MapProjection`: 星系の *Position2D* を、画面の *Viewport*（幅、高さ、余白）の中の *MapPoint*（画面の x、y。y は下向き）に写す。描画はしない（SVG は web）。
  - 縦横の比を保ち、星系の範囲を余白の内側いっぱいに広げ、余った向きは真ん中に寄せる。結果は *MapPoint* の並びと倍率。
  - 星系が1つ、またはすべて同じ点なら、倍率 1 で真ん中に置く。x か y がすべて同じなら、その向きは真ん中にそろえ、倍率はもう一方の向きで決める。星系がなければ空。
  - 余白の内側に描く場所が残らない *Viewport*（余白が負、幅か高さが余白の2倍以下、NaN）は `RangeError`。
  - y の向き: SDE の *Position2D* の y は北（ゲームの星図の上）へ増えるので、画面では反転する（定数 `Y_DIRECTION` = −1）。x は東へ増えるので反転しない。2026-12-07 に、ゲームの星図での場所が分かっている星系の SDE の座標で確かめた（SDE 3772124。スクリーンショットとは比べていない）: Deklein（上）の 3T7-M8 は y = +4.5e17、Delve（左下）の 1DQ1-A は y = −3.9e17。Jita の東の Hek は Jita より x が大きく、西の Dodixie は小さい。
  - *Position2D* のない星系（J-space）は点にしない。
  - *Position2D* だけを読む。ゲームの星図と同じ並びなので、*Position* の x と z への切り替えは足さない（ADR 0004）。
  - 投影はサーバーで行う。地図の API は決まった大きさの論理的な枠（例: 1000×1000）に写し、web の SVG は `viewBox` で画面に合わせる。
- ユースケース `GetNeighborhood`（周辺の地図 *Neighborhood*）: 星系1つから N ジャンプ以内の星系（名前、セキュリティ、*SecurityBand*、*JumpDistance*、点）と、その星系どうしの *Connection* を出す。Ansiblex を含めるか選べる。
  - N は 0〜10（`NEIGHBORHOOD_MAX_JUMPS`）。Jita から 10 ジャンプで 381 星系（SDE 3772124、約 72 KB）。範囲の外は `RangeError`（presentation が先に確かめる）。
  - 見つけた星系だけを、論理的な枠 1000×1000（余白 50）に投影する。*Position2D* のない星系の点は `null`。
  - つながりは、見つけた星系どうしのものを、組と種類ごとに1つ（小さい ID が先）。いちばん外の輪どうしのつながりも含む。
  - 知らない星系は、例外にせず結果 `unknownSystem` で返す。結果には SDE の版も付ける。
  - ログインしていて `jumpBridges=true` のときは、その利用者が登録した Ansiblex をグラフに重ねて周辺の地図を出す（ログインしていないときや `jumpBridges=false` のときは、SDE のゲートだけを使う）。
- ユースケース `SearchSystems`（星系の検索）: 利用者が入れた文字で、地図の星系（J-space を含む）を名前で探し、*SystemMatch*（ID、名前、セキュリティ、*SecurityBand*）の並びを出す。利用者が星系を選ぶために使う。
  - 文字は前後の空白を除き、途中の続いた空白を1つの空白にして（星系の名前の空白は1つずつ）、大文字と小文字を区別せずに比べる。空の文字は `RangeError`。
  - 名前が文字で始まる星系を先に、名前の途中に文字を含む星系を後にする。それぞれの中は名前の順（大文字と小文字を区別しない順、同じなら書いたままの文字の順、それも同じなら ID の順。実行環境の言語の設定に左右されない文字コードの順）。
  - 出す数の上限を受け取る。API では上限 10（`SYSTEM_SEARCH_MAX_RESULTS`）で、文字は空白を除いて 2 文字以上（`SYSTEM_SEARCH_MIN_LENGTH`。短いと地図の多くが当たって役に立たない）。足りなければ presentation が `badRequest` にする。

## Diplomacy（関係）

- 値 *Standing*: −10〜+10 の有限の数（`STANDING_MIN`〜`STANDING_MAX`）。NaN・無限大・範囲の外は `RangeError`。
- 値 *Relation*（friendly / neutral / hostile）: *Standing* から決める。0 より大きければ friendly、0 より小さければ hostile、0 は neutral。
- 値 *StandingBand*（friendly / neutral / bad / terrible）: *Relation* の hostile を、EVE の2段階の敵対に分けたもの。-5 以上 0 未満は bad、-5 より下（-10）は terrible。`StandingResolver` が同じ順で決める。*Kill label* に使う。
- 値 *StandingSource*（`character` / `corporation` / `alliance`）: 連絡先の出どころ（個人・コーポ・アライアンスの連絡先）。
- エンティティ *ContactList*: 出どころ（*StandingSource*）ごとの連絡先の一覧。作った後は変えない。
  - 各項目は、相手の種類 `targetKind`（`character` / `corporation` / `alliance`）、正の整数の `targetId`、*Standing*。
  - 決まり: 同じ一覧の中で `(targetKind, targetId)` を重ねない。`targetId` が正の整数でない、または *Standing* が範囲の外なら `RangeError`。
  - 相手を引くと、あれば *Standing*、なければ `null`。
- エンティティ *Sovereignty*: 星系（*SystemId*）と持ち主。持ち主は `allianceId`・`corporationId`・`factionId`（それぞれ正の整数、持ち主がなければ `null`）。作った後は変えない。正の整数でない ID は `RangeError`。
- `StandingResolver`: 相手（キャラクター・コーポ・アライアンス）について、利用者の連絡先から *Relation* を決める。利用者は、所属のコーポとアライアンスを持つ（どちらもなくてよい）。
  - §自分のコーポ（プレイヤーのコーポ、ID 98000000 以上。NPC コーポは誰でも入れるので含めない）とアライアンスは、連絡先に負や 0 があっても、連絡先が空でも、いつも friendly。
  - §相手は、キャラクター → コーポ → アライアンスの順に引き、最初に連絡先が見つかったものを使う。
  - §同じ相手を複数の出どころで引くときは、個人 → コーポ → アライアンスの順に、最初に見つかったものを使う（個人の連絡先がコーポの連絡先に、コーポのがアライアンスのに勝つ）。渡す一覧の順には左右されない。
  - §どこにもなければ neutral。
  - 主権の星系は、持ち主の `corporationId` と `allianceId` を相手として同じ決まりで決める。`factionId` は使わない（NPC の勢力だけが持つ星系は、プレイヤーのコーポやアライアンスがないので neutral）。
- ユースケース `GetViewerRelations`（ほかのコンテキストが相手との関係を聞く）: 利用者の所属と連絡先を読み、`StandingResolver` で決める。失敗しない。ログインしていなければ全員 neutral。連絡先が読めなければ、所属が分かる分（自分のコーポとアライアンス）だけが friendly。どちらも `personalized: false`。
- ユースケース `GetSovereigntyRelations`: 主権の地図から、持ち主（`allianceId`・`corporationId`・`factionId` のいずれか）がある星系だけを星系 ID の昇順で出し、各星系への *Relation* と個人化の有無（`personalized`）を返す。ログインしていないときや、ESI トークン・所属・連絡先の取得に失敗したときは、すべて neutral・`personalized: false` で返す。

## Activity（宇宙の活動）

- エンティティ `Killmail`: ID（正の整数）、発生時刻（`occurredAt`、有効な UTC の `Date`）、星系（*SystemId*）、被害者（*KillmailParticipant*）、攻撃者の一覧（*KillmailParticipant* の並び）、合計額（`totalValue`、0 以上の有限の数）。届いた事実なので作った後は変えない。
  - 値 *KillmailParticipant*: `characterId`（*CharacterId* または `null`）、`corporationId`・`allianceId`・`shipTypeId`・`shipGroupId`（それぞれ正の整数または `null`）。NPC や未知の項目は `null`。
  - 決まり: ID・各種 ID は正の整数（または `null`）、`occurredAt` は有効な時刻、`totalValue` は 0 以上の有限の数。範囲の外は `RangeError`。
- 値 *SystemActivity*: 星系（*SystemId*）、直近1時間のジャンプ数（`shipJumps`）・船のキル数（`shipKills`）・ポッドのキル数（`podKills`）・NPC キル数（`npcKills`）、観測時刻（`observedAt`、有効な UTC の `Date`）。件数は 0 以上の整数（範囲の外は `RangeError`）。
- 値 *ShipRole*: `explorer` / `miner` / `industrial` / `combat` / `interdictor` / `heavyInterdictor` / `blackOps` / `cyno` / `capital` / `unknown`。
- `ShipRoleClassifier`: 船の SDE グループ ID とサイノ装備の有無（`hasCyno`）から *ShipRole* を決める。
  - `hasCyno: true` のときは船のグループより先に `cyno` とする。
  - Interdictor（541）は `interdictor`、Heavy Interdiction Cruiser（894）は `heavyInterdictor`、Black Ops（898）は `blackOps`、キャピタル艦（Titan 30・Dreadnought 485・Lancer Dreadnought 4594・Carrier 547・Supercarrier 659・Force Auxiliary 1538）は `capital`、探索艦（Covert Ops 830・Prototype Exploration Ship 1022）は `explorer`、採掘艦（Mining Barge 463・Exhumer 543・Expedition Frigate 1283）は `miner`、輸送・産業艦（Industrial 28・Deep Space Transport 380・Freighter 513・Capital Industrial Ship 883・Jump Freighter 902・Industrial Command Ship 941・Blockade Runner 1202）は `industrial`、一般の戦闘艦（Frigate 25・Cruiser 26・Battleship 27・Assault Frigate 324・Heavy Assault Cruiser 358・Elite Battleship 381・Combat Battlecruiser 419・Destroyer 420・Command Ship 540・Interceptor 831・Logistics 832・Force Recon Ship 833・Stealth Bomber 834・Electronic Attack Ship 893・Marauder 900・Combat Recon Ship 906・Strategic Cruiser 963・Attack Battlecruiser 1201・Tactical Destroyer 1305・Logistics Frigate 1527・Command Destroyer 1534・Flag Cruiser 1972）は `combat`、それ以外は `unknown`。
- ⚡`KillObserved`: キルメールを観測したドメインイベント（`killmail` と観測時刻 `observedAt`）。作った後は変えない。
- ユースケース `GetSystemActivity`: ESI の星系活動（`ActivitySource`、1時間のジャンプ・船キル・ポッドキル・NPC キル）と zKillboard の直近キル（`KillmailSource`、直近1時間。server が zKillboard のライブフィードから集めたもの、[ADR 0014](../adr/0014-killmail-feed.md)）を星系ごとに合算して返す。いずれかの件数が 0 より大きい星系だけを星系 ID の昇順で返す。直近キルのデータがなくても、警告ログを出して ESI の統計を返し、`recentKillsSince`（直近キルをいつから数えたか）を `null` にして「0 件」と区別する。起動の直後で集め終わっていない間は、`recentKillsSince` が1時間前より後になる。
- ドメインサービス `recentPresence`（直近にプレイヤーを見た場所）: 直近のキルメールから、プレイヤー（キャラクター ID がある人。NPC は数えない）ごとに、キルの時刻でいちばん新しい登場（攻撃者か被害者）を決める。
  - §プレイヤーは、その星系だけに数える。そのとき攻撃していれば攻撃者、船を失っていれば損失。前にいた星系や、前の役には数えない。
  - §同じ時刻なら、攻撃を取る（相打ちなど）。
  - §攻撃者の船は、いちばん新しいもの。分からなければ、同じ星系の古い攻撃で補う。損失の船は、いちばん新しい損失のもの（船の後にポッドを失えば、カプセル）。
  - §損失がポッド（艦種 29）なら、同じ星系でその前に失った、いちばん新しい船を出す（時刻はポッドのまま）。
  - §攻撃者も損失もいない星系は出さない（NPC だけのキル、全員が移った後の星系）。
- ドメインサービス `PodMerge`（`mergePods`。イシュー #134）: 同じパイロット（キャラクター ID が分かる人）が船を失い、同じ星系で 5 分以内（`POD_WINDOW_MS`。ポッドはたいてい数秒で撃たれるが、バブルや追撃で数分になる。それより後は別の戦いとみなす）にポッドも失ったら、2つのキルメールを1件にする。船のキルを残し、ポッド（ID、時刻、額）を `pod` に添え、攻撃者は両方を合わせて1回ずつ（NPC はコーポと船で同じとみなす）。ポッドは直前に失った船に付き、1隻につき1つ。前に船がないポッド、別の星系、別の人、誰か分からない人は、まとめない。キルの記録（`records`）と星系の直近のキル（`GetSystemKills`）で使う。まとめた1件の時刻は後の損失（ポッドがあればポッド、`lastLossAt`）で、経過時間、並び順、新着の強調（ポッドが後から分かった時も光る）、時間切れはこれで決める（地図の印と合う）。キルの記録では、直近 N 分より最大 5 分前の船まで読んでまとめるので、窓に残ったポッドが別の行になることはない（地図の印の集計は直近 N 分だけ）。星系の直近のキルは、持っているキルの中だけでまとめる。
- ユースケース `GetRecentKills`（地図に出す直近のキル）: 直近 N 分（N は *Report* を残す時間。問い合わせの `minutes` で 5・10・15・30、省くと 10、ほかは 400）の `KillmailSource`（メモリーのライブフィード。zKillboard には聞かない）を `recentPresence` にかけ、星系ごとに1件を、新しいキルがある順に最大 200 星系（`RECENT_KILLS_MAX`）出す。
  - 攻撃者（`attackers`、直近 N 分にこの星系で攻撃しているのを見たプレイヤー）と損失（`losses`、ここで船を失い、その後は見ていないプレイヤー）を分け、それぞれ人数と、船ごと（艦種と船の種類と名前、分からなければ `null`）の人数を全員について数える。損失はいちばん新しい時刻も返す。
  - どちらも人ごとの一覧（`pilots`: キャラクター・コーポ・アライアンスの ID と名前、船の種類・艦種・名前、最後に見たキルとその時刻、味方かどうか）を最大 50 人（`RECENT_KILL_PILOTS_MAX`）返す。味方でない人が先、その中は新しく見た順で、その後に味方（味方が多くても、ほかの人が一覧から落ちないようにする）。
  - キルと被害者の欄は、プレイヤーが攻撃者にいる中でいちばん新しいキル（なければいちばん新しいキル）の記録。後から NPC のキルがあっても、ギャングが隠れないようにする。記録なので、被害者がその後に移っていても出る。数えたキルの数（`killCount`）と、いちばん新しいキルの時刻（`newestKillAt`）も返す。
  - キルがどこまで遡れるか（`since`、`KillmailSource.historySince`）と、200 星系を超えて省いたか（`truncated`）も返す。N 分より浅い間と省いた時は、出ていない星系を「報告なし」と言えない。
  - 敵味方は server がセッションごとに分ける（主権の地図と同じで、連絡先は web に渡さない）。味方かどうかは `FriendSource` が返す *Relation* で決める（`composition/` で Diplomacy の `GetViewerRelations` につなぐ）。friendly（自分のコーポとアライアンス、正の連絡先）だけが味方で、neutral と不明は味方にしない。ログインしていなければ誰も味方にしない。連絡先が読めなければ、所属が分かる分（自分のコーポとアライアンス）だけを味方にする。どちらも `personalized: false` で、ログイン中なら web は「味方が敵に見えることがある」と出す。人数は味方を含め、味方の数（`friendlyCount`）を別に返す（除くのは web）。
  - 星系ごとのまとめ（`kills`。地図用）とは別に、キル1件ずつの記録（`records`）も返す: 新しい順。件数は星系ごとに最大 20 件（`RECENT_KILL_RECORDS_PER_SYSTEM`）で、地図の報告がある星系（`kills`）はすべて含め、記録だけの星系（全員が移った所）は星系の合計が 200 になるまで含める。何か省いたら `recordsTruncated`。プレイヤーが被害者か攻撃者のキルだけ。被害者（味方の損失も含む）と、攻撃したプレイヤーの人数、そのうちの味方の数（`friendlyCount`）、船ごとの数、人の一覧（味方でない人が先で最大 5 人、`RECENT_KILL_ATTACKERS_MAX`。味方には `friendly`）。被害者には、見ている人からの *StandingBand*（`standing`。本人は friendly、ログインしていなければ全員 neutral）を付ける。連絡先そのものは web に渡さない。
  - 記録の人には、アライアンス（なければコーポ）の略称（`ticker`）を付ける。略称はキルメールにも名前の一括検索にもないので、ポート `TickerSource`（ESI `GET /corporations/{id}/`・`/alliances/{id}/`、同時に 5 まで、答えはずっと覚え、失敗したら 1 分は聞かない）で引く。返事は待たせない: まだ分からない略称は `null` で返し、裏で引いて次の回から付ける。インテルの報告の人にも同じく付ける。
  - 被害者と一覧の人の、船・パイロット・コーポ・アライアンスの名前は `EntityNameSource` でまとめて引き（引いた名前は 50,000 まで覚える）、引けなければ `null`。ESI は知らない ID が1つでもあると全部を断る（404）ので、分けて聞き直し、知らない ID は名前なしとして覚える（1回の呼び出しで断られるのは 40 回まで）。
  - 船の艦種（group）はキルメールにないので、ポート `ShipGroupSource`（ESI `GET /universe/types/{id}/`、同時に 10 まで、答えはずっと覚え、失敗したら 1 分は聞かない）で引く。
  - 同じ N の重なる問い合わせは1回にまとめる。データがない間は失敗にし、「キルなし」にしない。
  - API `GET /api/activity/recent-kills`: ログインは要らない（あれば味方を分ける）。データがない間は 503。
- 地図の報告 *Report*（web の domain。事実だけで、推定はしない）: 1つの星系で、敵を見た（`enemies`）ことと、敵が船を失った（`losses`）こと。それぞれ、いちばん新しい時刻、人数、艦ごとの数（`ships`。合計が人数）、分かる人の一覧（人ごとに、そのキルへのリンク）。
  - §誰かは分からなくてもよい（ID も名前も `null` にできる。インテルは「Hurricane 3」だけのことがある）。名前の分かる人は1行ずつ、残りは艦ごとにまとめる（`reportRows`）。合計の人数は両方を含む。
  - §server の立ち上げ直後（`since` が N 分より浅い）、省いた星系がある時、読めない間は、印のない星系を「報告なし」と言わず、まだ揃っていないと出す。
  - §地図に重ねるカードは、一覧と同じ行でその星系の *KillRecord* とインテルを出す（キルは 2 件まで。狭いので、パイロットは船の下の行になる）。
  - §キルで名前を引けなかった人は、不明のパイロットとして出す。
  - §敵は、味方でない人すべて（neutral と不明も）。味方は *Report* に入れないので、赤くならない。味方のキルの被害者は、敵の損失に出る。混ざっていれば人ごとに分ける。
  - §`enemies` と `losses` は、それぞれ最後に見てから消える。時間（N 分）は既定 10 分で、設定で 5・10・15・30 分を選べる（キルとインテルで同じ。ログインしていなければ 10 分。イシュー #88）。印の新しさ（回る速さと薄れ）の区切りは N の 2 割・4.5 割・8 割（分に丸める）。
  - インテルの目撃は、キルの `enemies` とは別の欄 `intel` に持ち、`mergeReports` で合わせる（事実だけ。2026-12-13、12-14 に利用者が決めた）:
    - §インテルの目撃は、キルとは別の見た目（オレンジの破線、`--color-intel`）で出し、一覧（*Feed*）にも出す。印の形はキルと同じで、地図では輪・艦の印・人数の札・点がオレンジになる。話した人と本文は出さない。
    - §味方は敵にしない。味方の名前がある行は、艦がだれのものか分からないので艦を使わず、ほかの名前と `+N` だけを数える。どちらもなければ、その行は何も言っていないとみなす。
    - §人数は、名前の数と艦の数の多いほうに `+N` を足す（名前の人が艦に乗っているかもしれないので、名前と艦は足さない）。星系だけの行は、人数が分からない（0）。名前が1人で艦が1隻だけ（`+N` なし）なら、その人の艦とする。
    - §星系ごとに、いちばん新しい行が前の内容を置き換える。だれも書いていない行（星系だけ、`nv`）は置き換えず、新しくするだけ。`nv` は、敵はいるが姿が見えないと出す。
    - §インテルとキルの人数は足さない（同じ艦か分からないため）。同じ星系に両方あれば、地図の印は新しいほうを出し（同じならキル）、カードと一覧は両方を分けて出す。
    - §名前の分かる人は、キル（攻撃も損失も）とインテルを通して、いちばん新しく見た星系だけに出す。移ったかは、その人を書いた行の時刻と比べる（後の「`nv`」や星系だけの行の時刻ではない）。移った人の数だけ元の星系の人数を引き、0 になれば目撃を消す。ただし、移った後に誰も書かない行があれば、人数不明の目撃を残す。`clr` の行に書かれた名前は、目撃にしない。書かれた艦が残りの人数より多くなれば、艦は出さない。`clr` でインテルの報告が消えた後も、web はその人を見た星系を覚えておく（ページを開いている間、選べる時間のいちばん長い 30 分まで。時間の設定を変えても消さない）。
    - §`clr` は、その星系の、その時刻までの敵の目撃（`enemies` も `intel` も）を消す。損失（`losses`）は残す。
  - 艦の印の種類 *ShipClass*（web の domain）: ゲームの概要の印（ブラケット）の種類。艦種（一部は船の種類。Venture、Pioneer など）から、ゲームのクライアントと同じ割り当てで決める。どちらも分からなければ unknown。艦種から推し量る能力（インターディクターなど）は出さない。
- *Kill label*（web の `KillLabel`。見ている人から見た、そのキルが何か。イシュー #129）: 被害者の *StandingBand* で、語と色を決める。friendly は青の「Loss」、neutral（連絡先なし、ログアウト中も）は無色の「Kill」、bad は黄色の「Kill」、terrible は赤の「Kill」。一覧、カード、System の欄の表で同じ。赤と黄の分け方は、RIFT の表示に倣ったと想定して決めたもの（利用者の指定、2026-12-14）。変えるときは `KillLabel` の対応表と `BAD_STANDING_FLOOR`。
- 一覧 *Feed*（web。イシュー #77、#129）: 直近のキルの記録（*KillRecord*）とインテルの目撃を、同じ問い合わせ（2回目は聞かない）から一覧にする。1枚のカードが1星系で、見出しに星系名、セキュリティ、現在地からのジャンプ数（ゲートだけ）、いちばん新しい経過時間を出す（出どころは見出しに書かない）。並べ方と絞り込みは `feedEntries`。事実だけで、能力や推定は出さない。地図の印（*Report*）の意味は変えない（敵は味方でない人だけ）。
  - §キルの被害者も攻撃者もインテルも、1人1行で列をそろえる: 肖像、船の絵（どの行も同じ大きさ）、艦種の印と船名、パイロット、略称、右端の語（Kill、Loss、Intel）と経過時間（分からないものも同じ列に置き場所を残す）。事実（キル）と報告（インテル）は似せすぎない: 被害者は地色、太字、帯、*Kill label*。インテルは地色なし、普通の太さ。狭い所（欄の幅 384px 以下。地図のカード、狭い右の欄、小窓）では、どの行も2行にする: 1行目に船（とポッド）、右端の語、経過時間、2行目にパイロットと略称。行の中は折り返さず、入らない所は省略記号にする（#142 と同じ PR で利用者が決めた）。
  - §キルは被害者が先で、ブロックの見出しにする（イシュー #134）。被害者ごとに、太字の行（ポッドも失っていれば、船名の後に「+ pod」と額。ポッドのキルへのリンクで、時刻も分かる）、右端に *Kill label* と経過時間。新しい順で、行の左の帯と地色は *Kill label* と同じ色。その下に「by」で攻撃した人を出す。攻撃した顔ぶれがまったく同じキルは、まとめて1回だけ出す（`byAttackers`）。攻撃者は 2 人まで行にし、残りは艦ごとの数にまとめる。味方の攻撃者は、青の帯と「Friend」の語で敵と分け、まとめた中にいれば人数を添える。攻撃者が全員味方なら（脅威ではないので）、「by、艦の印、N friends、略称」の1行にたたみ、一覧ではクリックかキーで行に開く（略称は、全員が一覧にいて同じ時だけ。地図のカードはクリックを受けないので開かない）。1人でも味方でない人がいれば行のまま。味方かどうか分からない人（ログインしていないなど）は味方にしない。行のリンクは新しいタブで開き、カードのクリック（地図を寄せる）にならない: 被害者の *Kill label* と船の絵はキルメール、パイロット名、略称（コーポ・アライアンス）、船名（艦種）は zKillboard のそれぞれのページ（ID が分からなければリンクにしない）。画面の文言では zKillboard と書かない（About ページの出どころの1行だけ。2026-12-14 に利用者が決めた）。NPC だけなら「by NPCs」。
  - §インテルはキルではなく目撃: オレンジの破線の帯と、右端に控えめな「Intel」の語と経過時間を付ける。パイロットの行は 3 行までで、残りは「+N more」。艦の行（だれの艦か分からないもの）はすべて出す。人数が分からない（Number unknown）、`nv`（No visual）は、最初の行の略称の後に小さく添える。そのカードのキルの行に名前が出ているパイロット（被害者か攻撃者）は、インテルの行に出さない（どちらが先でも。2026-12-14 に利用者が決めた）。艦ごとの数にまとめた攻撃者や、畳んだキルの人は名前が出ないので、インテルの行に残す（#145）。地図の印の意味は変えない。話した人と本文は出さない。
  - §1星系のキルは 3 件まで出し、残りは「+N more kills」を押して開く。
  - §並びは既定で近い順、次に新しい順。ジャンプ数の上限は既定 10、出どころ（すべて、Killmail、Intel）でも絞る。選んだ並びと絞り込みはブラウザーに覚えて、次に開いたときに戻す（`yomawari.feed-filter`）。現在地が分からない間と、ゲートのない星系（J-space）にいる間は、ジャンプ数を出さず、新しい順にして上限を使わない（理由を出す。覚えた選択は変えない）。絞り込みで行が隠れたら「Showing N of M」を出す。
  - §一覧（小窓も）、地図のカードと印の経過時間は秒まで出す（m:ss、1時間を超えると h:mm:ss）。窓ごとに1つの時計（`useNow`）が毎秒、経過時間の文字だけを書き換える。
  - §前の答えになかったキルがある星系の行を、次の答えまで目立たせる（`sightingKeys`。最初の答えは目立たせない）。音は出さない。
  - §インテルは、ログイン中に直近のキルと同じ間隔で `GET /api/intel/reports` を聞き、`useMapReports` で地図の報告に合わせる。地図、カード、一覧は同じものを使う。インテルが読めない間は「報告なし」と言わず、一覧にその旨を出す。
  - §読み込み中、まだ揃っていない（`since`）、省いた（`truncated`、`recordsTruncated`）、読み直しの失敗（古いデータ）、味方を分けられない（`personalized`）を一覧の上に出す。空でも「安全」とは言わない。何かを省いている間は、空でも「報告なし」と言わない。
  - §行を押すと、地図をその星系に寄せて選ぶ（J-space は地図にないので、検索と同じ知らせを出す）。地図の下の System の欄も開く。
  - §フィードは別の窓（小窓）にも出せる（イシュー #78、[ADR 0016](../adr/0016-feed-window.md)）。閉じるとパネルに戻る。小窓が開いている間は、タブが隠れていても直近のキルと現在地を聞き続ける。
- System の欄（web。イシュー #119、[ADR 0013](../adr/0013-split-view.md)）: 地図の下に、選んだ星系の情報を詰めて出す。閉じられて、高さを変えられる。
  - §概要の1行: 名前、セキュリティ、地域、現在地からのジャンプ数（ゲートだけ）、主権、直近1時間の統計（ジャンプ、船・ポッド・NPC のキル）、星系のキルメール（zKillboard。表示は「Killmails」）と Dotlan の星系のページへのリンク。分からないものは出さない。主権は、持ち主がある星系だけに、関係（味方・中立・敵）を出す。味方を分けられないとき（`personalized: false`）は、持ち主があることだけ（claimed）を出す。持ち主の名前は API にないので出さない。
  - §キルメールは画像を主にした1件1行の一覧（イシュー #140）: *Kill label*、被害者の艦の絵、肖像、艦名（ポッドも失っていれば「+ pod」）、略称（アライアンス、なければコーポ。分からない間は名前）、パイロット名、とどめを刺した攻撃者（分からなければ最初の1人）の艦の絵と攻撃者の数、価格、経過時間。絵はどれも同じ大きさで、行は折り返さない。*Kill label* と艦の絵はキルメール、肖像と名前はパイロット、艦名は艦種、略称はアライアンスかコーポの zKillboard のページへのリンク。経過時間は分・時間・日（秒は出さない）。欄が狭いとき（幅 36rem 未満。電話の幅など）はパイロット名を省く（肖像は残る）。「+ pod」の額は、欄もカードも一覧も幅 30rem 未満では省く（リンクの説明にはある）。
  - §敵の報告の一覧、周辺、勢力は、今は出さない（敵の報告は地図、カード、一覧にある）。
  - §地図のクリック、検索で選ぶ、一覧の行で開く。現在地の追跡は、開いている欄の中身を変えるだけで、閉じた欄を開かない。
- ユースケース `GetSystemKills`（星系の直近のキル）: 保存した一覧 *SystemKillList*（`SystemKillListRepository`）に、`KillmailSource`（メモリーのライブフィード）のキルを足して返す。zKillboard の星系の一覧（`SystemKillSource`、`/api/kills/systemID/<id>/`）は、保存がない時と、聞き直す時が来た時にだけ読む。キルメール ID で重複を除き、新しい順に最大 15 件（`SYSTEM_KILLS_MAX`）。直近1時間に限らない。被害者には見ている人からの *StandingBand*（`victimStanding`）と略称（`TickerSource`。分かるまで `null`）を付ける（ログインは要らない）。スタンディングを読めたか（`personalized`）も返し、読めていなければ System の欄は味方を分けていないと出す。欄は見ている人が替わると読み直す。攻撃者は、とどめを刺した人（分からなければ最初の1人）の艦（`attackerShipTypeId`）と数だけを返す。zKillboard を読むところで、とどめを刺した人を攻撃者の先頭に置く。被害者の船・パイロット・コーポ・アライアンスと、攻撃者の船の名前は ESI（`EntityNameSource`、`POST /universe/names/` を1回）で引き、引けなければ `null`（キルは出す）。一覧の読めないキルは飛ばし、返事にキルがあるのに1件も読めなければ一覧の失敗とする。欠けがありうるときは `missing` で知らせ、「キルなし」と見分ける: 保存した一覧がなく zKillboard も読めず、ライブフィードの分だけなら `older`（15 件に満たないとき。ライブフィードにもこの星系のキルがなければ失敗を返す）、一覧があってもライブフィードがそれにつながっていない（データがない、起動の直後、長い中断の後）なら `recent`。ライブフィードは、3 分以上の中断（停止、PC のスリープ）の後、新しいファイルに追いつくまで「今より前は保証できない」と答える（`historySince` が今になる）ので、その間はつながらない。System の欄は読み直しに失敗したら、前の一覧を残して、古いことを知らせる。
  - 値 *SystemKillList*: 星系、新しいキル、一覧を読んだ時刻（`fetchedAt`）、どこまで欠けがないか（`completeUntil`。読んだ時は 65 分前、ライブフィードがつながっていれば 10 分前まで進む）。つながっていなければ 5 分、つながっていれば 6 時間で聞き直し、`fetchedAt` から 7 日で期限切れ。聞き直しは返事の裏で行うが、出すキルがない時は待つ（[ADR 0018](../adr/0018-saved-system-kill-lists.md)）。
  - zKillboard への要求を抑える: クライアントは返事を星系ごとに 5 分覚え（失敗も同じ。System の欄は 1 分ごとに読み直すが、zKillboard への再試行は増えない）、同じ星系への同時の問い合わせは1回にまとめ、要求の間は 1 秒以上空け（順番が 5 秒より先になる要求は断り、API は 503）、429 を受けたら `Retry-After` の間は聞かない。zKillboard は 5 分より新しいキルを API に出さない。
  - API `GET /api/activity/kills?systemId=<id>`: `systemId` が星系の ID（30000000〜32999999）でなければ 400、地図にない星系は 404（聞きも保存もしない）、出すキルがなく、要る一覧が取れなければ 503。

## Pilot（パイロット）

- エンティティ `PilotProfile`: `characterId`（*CharacterId*）、名前（空でない文字列）、`corporationId`（正の整数）、`allianceId`（正の整数または `null`）、生まれた日（`birthday`、有効な UTC の `Date`）、`securityStatus`（−10〜+10 の有限の数）、NPC コーポかどうか（`isNpcCorp`、コーポ ID が `1000000..1999999` の範囲）。作った後は変えない。不正な値は `RangeError`。
- 値 *CombatRecord*: キル数（`kills`）、ロス数（`losses`）、直近のキル数（`recentKillCount72h`）。いずれも 0 以上の整数（範囲の外は `RangeError`）。作った後は変えない。
- 値 *ThreatAssessment*: 分類（`hunter` / `prey` / `unknown`）、判定理由（*ThreatReason* の重複しない並び）、判定ルールの版（`ruleVersion`、今は `1`）。
- `ThreatAssessor`: §判定の決まり（v1、`THREAT_RULE_VERSION = 1`）:
  - hunter（いずれかに当てはまれば hunter、当てはまった理由をすべて載せる）: 敵（`hostileStanding`）、セキュリティステータス −3 以下（`lowSecurityStatus`）、キル 50 以上かつキルがロスの 5 倍以上（`highKillRatio`）、直近 72 時間以内にキルがある（`recentKills`）。
  - prey（hunter に当てはまらず、いずれかに当てはまれば prey）: キルよりロスのほうが多い（`moreLossesThanKills`）、生まれて 90 日以内（`youngCharacter`）、NPC コーポでキル 50 未満（`npcCorpLowKills`）。
  - それ以外は unknown（理由なし）。プロフィールや戦闘履歴が取れなかった項目は飛ばして判定する（外部障害で誤って prey にしない）。

## Intel（インテル）

- 値: *IntelChannel*（利用者やグループが設定したチャンネル名）、*IntelMessage*（受け取った行）、*IntelReport*（解釈の結果: 星系、時刻、パイロット、船、人数、状態、補足）。
- 状態（*IntelStatus*）は、目撃と `clear`。`notVisible`（nv）は目撃の一種で、敵はいるが姿が見えない（ステルス・クロークなど）こと。目撃を消さない。
- §報告した人（話した人）は、重複の除去と、続きの行をつなぐためにだけ使い、*IntelReport* に入れず、API で返さない。
- §報告は、送った持ち主（*OwnerId*）のものとして持ち、本人だけが読める。共有の範囲（*SharingScope*）を持たせ、今は `private` だけ。グループの共有は、後で範囲を足して行う。
- §本文は保存しない。報告はメモリーに持つ（直近キルと同じ。[ADR 0014](../adr/0014-killmail-feed.md)）。
- §味方（直近のキルと同じ `FriendSource` の判断）は、敵の目撃にしない。
- 船名の辞書: 公開されている船の typeID と、英語・日本語・中国語の名前。`sde:import` で作る `data/ships.json`（[ADR 0004](../adr/0004-ccp-sde-static-data.md)）。
- ユースケース `ReceiveIntel`: 受け取った行を `IntelInterpreter` で読み、同じチャンネルで同じ人の直前の報告につなぐ（§続きの行、[intel-grammar.md](intel-grammar.md)）。直前の報告（`SpeakerReportRepository`）はメモリーに持つ。30 分を過ぎた報告にはつながず、同じ持ち主の次の追加のときに捨てる。同じ持ち主の行は、要求が届いた順に1つずつ読む（2つのタブが同時に送っても、直前の報告を取り違えない）。読んだ報告は持ち主ごとにメモリーに持つ（`IntelReportRepository`）。
- 名前の解決（ポート `CharacterNameSource`）: 1回の要求の名前の候補を、新しい行の分から順にまとめて ESI `POST /universe/ids/` に聞く（1回に 150 まで、37 文字より長い候補は聞かない）。当たりも外れもメモリーに覚え（50,000 で全部忘れる）、同じ候補は二度聞かない。§ESI が遅くても落ちていても、行は読む: 1回の聞き取りは 3 秒で打ち切り、5 秒を超えたら次を聞かず、失敗の後は 60 秒（ESI が指定すればその間）聞かない。聞けなかった名前は、名前でないものとして読む（後から足さない）。候補は本文の一部なので、ログに書かない。
- 持つ報告（`keepReport`）: 持ち主ごとに、本文の時刻から 30 分（残す時間のいちばん長い選択）まで、最大 500 件。共有の範囲（*SharingScope*）は `private`。
  - §続きの行で伸びた報告は、元の報告と置き換える。
  - §`clr`（ほかの人のものも）で消えた報告には、続きの行を足さない（その行は使わない）。消した報告が戻らないように。
  - §パイロットは、行が届いた時に解決したキャラクター（ID と名前）を報告と一緒に持ち、読む時に聞き直さない。
  - §`clr` は、その星系の、その時刻までの報告を消し、`clr` 自身は残す（web がキルの目撃も消せるように）。`clr` より古い行が後から届いても足さない。
- ユースケース `GetIntelReports`: 本人の報告のうち直近 N 分（N は直近のキルと同じ 5・10・15・30）を新しい順に返す。パイロットは ID と、所属のコーポ・アライアンス（ESI `POST /characters/affiliation/`、1 時間覚える）と名前、船は名前と艦種を付ける。味方は `friendly` で印を付け、除くのは web（直近のキルと同じ）。連絡先か所属が読めなければ `personalized: false`。取れないものは `null` のまま返し、失敗にしない。
- API `GET /api/intel/reports?minutes=N`（`packages/shared/src/intel.ts`）: ログインしていなければ 401、ほかの N は 400。話した人と本文は返さない。
- `IntelInterpreter`: 書き方の決まりは [intel-grammar.md](intel-grammar.md)。星系名と船名の辞書（*IntelDictionary*）を持つ。名前の検索はしない。行ごとに名前の候補を出し、呼ぶ側が確かめた名前を受け取って、*IntelReport* か、報告でない理由（システム、撃墜、質問、雑談）を返す。星系名のない行の *IntelReport* は星系が空で、直前の報告につなぐのは取り込みの側（ステップ 16c）。
- ユースケース `GetIntelSightings`: 持ち主の持っている報告（30 分まで）のうち、`clr` でなく名前のあるものを、星系・時刻・パイロット（所属の ID。読めなければ `null`）・船・人数にして返す。話した人と本文は持たない。
- ⚡`IntelReported`: Threat への受け渡し。今はイベントを送らず、Threat が問い合わせのたびに `GetIntelSightings` を呼ぶ（キルメールと同じく読み取り。`composition/` でつなぐ）。

## Threat（脅威）― 中核

- **集約 Gang**: ID（*GangId*）、メンバー（重複のない *CharacterId* の昇順並び）、目撃の履歴 *Sighting*（星系・時刻・出どころ: `killmail` / `intel` / `local`、時刻順）、構成 *Capability* の集まり（`interdictor`・`heavyInterdictor`・`blackOps`・`cyno`・`capital`）、最後の目撃（`lastSeen`）。作った後は変えない。
  - 決まり: メンバーは `GangPolicy.minMembers` 以上、目撃は 1 件以上（満たさないと `RangeError`）。最後の目撃から `GangPolicy.memoryWindowMs` が過ぎたら期限切れ（`isGangExpired`）となり追跡を終える。確からしさ（`gangConfidence`）は最後の目撃からの経過時間で `1` から `0` へ線形に下がる。
- 値 *GangPolicy*: 覚えておく時間（`memoryWindowMs`、既定 2 時間）と最低人数（`minMembers`、既定 3 人、下限 2）。決まりは [gang-rules.md](gang-rules.md)。
- `GangDetector`: 観測（キルメール・インテルなど）と前回のギャング一覧から、記憶時間内の共闘者・共出現者をつないで連結成分を作り、`minMembers` 以上の塊をギャングにする。前回のギャングとメンバーが重なれば ID を引き継いで更新し、星系が変われば ⚡`GangMoved`、新規・更新は ⚡`GangSighted`、期限切れは ⚡`GangExpired` を出す。結果は最後の目撃が新しい順に並べる。
- `observationOfKill`（キルから観測を作る）: プレイヤーの攻撃者（NPC は数えない。味方も除く）をメンバーにし、その船の *ShipRole* のうち *Capability* に当たるものを構成にする。
- `observationOfIntel`（インテルの目撃から観測を作る。出どころは `intel`）: 名前の出た人（味方と、所属の分からない人は除く）をメンバーにする。決まりは [gang-rules.md](gang-rules.md)。
- ユースケース `GetActiveGangs`: `GangKillSource` から記憶時間内のキルを取り、`observationOfKill` で観測にする。ログインしていて連絡先が読めれば、本人のインテル（`GangIntelSource`。持ち主を指定してしか聞けない）を `observationOfIntel` で足す。味方（`GangFriendSource`）と本人はメンバーにしない。`GangDetector` で活動中のギャングを出して星系名と確からしさを付ける。取得に失敗したら失敗とする（「ギャングなし」にしない。API は 503、ローカルの分析はギャングの照合なしで答える）。
  - 構成は、攻撃者（プレイヤー）の艦種から `GangShipSource` で group と *ShipRole* を引いて決める（`composition/` で Activity の `ShipGroupSource` と `ShipRoleClassifier` につなぐ）。引けなかった艦種は数えないので、構成が空でも「能力なし」とは言えない（画面は構成があるときだけ出し、「なし」とは書かない）。`cyno` は装備で決まるため、キルメールの艦種からは分からない。

## Local（ローカル）

- 値 *LocalSnapshot*: クリップボードから取り込んだ行から作った、重複のないパイロット名の並び（前後の空白を除き、空行を捨て、大文字と小文字を区別せずに最初の表記でまとめる。上限 500 人 `LOCAL_MAX_PILOTS`、超えたら `LocalSnapshotTooLargeError`）と、取り込んだ時刻（`capturedAt`）。（将来: 星系と *LocalDiff*）
- 値 *LocalAssessment*: 人ごとの評価（名前・ID・所属・セキュリティ・生まれた日・戦闘履歴・関係・脅威分類と理由）、一致したギャングの一覧（`gangs`: ギャング ID・本隊人数・一致した名前・最後の星系・時刻・構成・確からしさ）、全体の判定 `verdict`（`safe` / `caution` / `leave`）、判定理由（`hostilePresent` / `hunterPresent` / `gangMemberPresent` / `unknownPilotPresent`）、個人化の有無（`personalized`）、分析時刻（`analyzedAt`）。
- `LocalAnalyzer`: 人ごとの評価と一致したギャングから全体の判定を出し、危険度の高い順（敵 → 味方以外の hunter → 味方以外の unknown → 味方以外の prey → 味方、同じ帯は名前の昇順）に並べる。
  - §`leave`: 敵（`hostile`）がいる、味方以外の `hunter` がいる、または活動中のギャングのメンバー（味方以外）がいる。
  - §`caution`: `leave` ではなく、味方以外の `unknown` がいる。
  - §`safe`: それ以外（全員が味方か `prey`、または空の一覧）。
  - §ローカルにいる味方以外のパイロットが活動中のギャングのメンバーなら、`gangMemberPresent` とともに本隊の人数・一致した名前・最後の目撃星系・構成を `gangs` に出す。
- `matchActiveGangs`（ギャングの突き合わせ）: 味方以外のパイロットがメンバーにいる活動中のギャングを、その人たちの名前（文字コード順）を付けて出す。
- ユースケース `AnalyzeLocal`: 取り込んだテキストを *LocalSnapshot* にし、ポート `LocalPilotLookup` で各パイロットと一致するギャングを調べて `LocalAnalyzer` で評価する。空の一覧は外部に問い合わせず `safe` を返す。
- ユースケース `LookupLocalPilots`（`LocalPilotLookup` の中身）: 名前を ID にし、プロフィールと戦闘履歴を読んで分類し（同時に 10 人まで）、ギャングと突き合わせる。突き合わせは `matchActiveGangs`。名前が分からない人と、関係が `personalized` でないときの全員は neutral。ギャングが読めなければ、ギャングなしで答える。ほかのコンテキストから要るものは `LocalPilotSource`・`LocalRelationSource`・`LocalGangSource` で受け、`composition/` で Pilot・Diplomacy・Threat につなぐ。ギャングは見ている人のもの（本人のインテルを含み、味方を除く）を聞く。

## Location（現在地）

- ログインしたキャラクターが今いる星系（*SystemId*）。ESI の写しだけで、保存も履歴も持たない。
- ユースケース `GetPlayerLocation`: ESI の現在地（ポート `LocationSource`、スコープ `esi-location.read_location.v1`）を返す。スコープがないか、使えるリフレッシュトークンがない（もらえなかった、CCP で取り消された）ときは、ESI に聞かずに `scopeMissing`（利用者はログインし直す。求めるスコープはコードが持つ。[ADR 0010](../adr/0010-eve-sso-and-sessions.md)）。
- API `GET /api/location`: `{ "status": "located", "systemId" }` か `{ "status": "scopeMissing" }`。ログインしていなければ 401、ESI やアクセストークンの取り直しに失敗したら 503。
- ESI の返事は `Expires`（約 5 秒）までキャラクターごとに覚えるので、タブをいくつ開いても ESI への要求は増えない。
- web は、ログイン中でタブが見えている間、約 7 秒ごとに聞く。503 などで読めなければ、前の星系のまま、間隔を倍にする（最長 1 分）。`scopeMissing` と 401 では聞くのをやめる。
- **追跡**: 現在地が変わったら、その星系を選んだ星系にし、地図をそこへ寄せること。利用者が入れ切りし（最初は入）、ブラウザーが覚える。地図の位置と倍率もブラウザーが覚え、次に開いた時に戻す。追跡が入なら、現在地が分かった時点で、地図は現在地を既定の倍率で出す。

## Travel Watch（移動の見張り）― 中核

- **集約 Journey**: ルート、今いる位置、見張る範囲（ルートから N ジャンプ）、出した警告の履歴。
  - 決まり: 今いる星系がルートから外れたら、道を引き直す。同じ危険について、警告は繰り返さない。
- 値: *Hazard*（ルートの近くのギャング、インテル、ゲートでのキル）、*Alert*（重さ、次のゲートかどうか、音を鳴らすか）。
- `HazardScanner`: ルートの近くの危険を集める。
- §`AlertPolicy`: 重さと音の決まり。
- ⚡`HazardDetected`

## Hunting（狩り場）― 中核

- 値: *HuntCriteria*（船、狙う相手、最大ジャンプ数、時間帯）、*HuntingGround*（星系、静かさ、獲物の痕跡、競合するハンター、道中の危険、点数）。
- `HuntingGroundFinder`: 候補を集めて順位を付ける。
- §`HuntScoring`: 点数の重み。

## Identity（利用者）

- 利用者は、EVE SSO でログインしたキャラクター（*CharacterId* と名前）で見分ける。SSO とセッションの作り方は [ADR 0010](../adr/0010-eve-sso-and-sessions.md)、保存のしかたは [ADR 0009](../adr/0009-key-based-storage.md)。
- **集約 Session**: ログインしたブラウザーとキャラクターを結ぶ記録。ID、キャラクター（*CharacterId* と名前）、リフレッシュトークン、許されたスコープ、作った時刻、期限を持つ。
  - 決まり: 名前は空でない。リフレッシュトークンは、あれば空でない（CCP の文書では返らないことがあるので、ないこともある。2026-12-07 には、スコープなしでも返った）。スコープは空白を含まず、重ならない。期限は作った時刻より後。
  - 期限を過ぎたセッションは使わない（利用者はログインし直す）。期限はログインから 30 日（`SESSION_LIFETIME_DAYS`）で、使っても延ばさない。ログアウトで消す。
  - CCP がリフレッシュトークンを受け付けなくなったら（`invalid_grant`）、セッションから消して二度と使わない。ほかの失敗は一時的とみなして残す。
  - リフレッシュトークンはサーバーの中だけに置き、web に渡さない。ログアウトでは、あれば CCP で取り消す。アクセストークンは持たず、ESI を呼ぶようになったら（ステップ 12 から）リフレッシュトークンで取る。
  - 保存はキーだけで引く（`SessionRepository` の get・put・delete）。期限を過ぎた記録は、保存の側が消してよい。
- 値 *OwnerId*（shared-kernel）: 設定や Ansiblex などの持ち主を示すキー。今はログインしたキャラクター（`character:<CharacterId>`）。将来、複数キャラクターをまとめるアカウントやグループへ移っても、リポジトリの形を変えずに広げられる。
- **集約 Settings**: 持ち主（*OwnerId*）ごとの利用者の設定。インテルのチャンネル名の並び（`intelChannels`、既定は空）、見張りの範囲（`watchRange`、ルートから見張るジャンプ数、0〜10 の整数、既定 2）、表示の言語（`locale`、今は `"en"` だけ、既定 `"en"`）、敵の報告を残す時間（`reportMinutes`、5・10・15・30 分、既定 10）を持つ。時刻の表示は EVE Time（UTC）に固定し、タイムゾーンの設定は持たない。
  - 決まり: チャンネル名は前後の空白を除いて空でなく、制御文字を含まず、100 文字以内（`INTEL_CHANNEL_MAX_LENGTH`）、最大 50 件（`INTEL_CHANNELS_MAX`）。大文字と小文字を区別せずに重なるチャンネル名は誤り（黙って捨てない）。`watchRange` は 0〜10 の整数（`WATCH_RANGE_MIN`〜`WATCH_RANGE_MAX`）。`locale` は対応する言語（今は `"en"`）だけ。
  - まだ保存していない持ち主は既定の設定（空のチャンネル、範囲 2、言語 `"en"`、報告 10 分）として読む。保存はキーだけで引く（`SettingsRepository` の get・put・delete、[ADR 0009](../adr/0009-key-based-storage.md)）。
- （agent を足すとき）**集約 AgentDevice**: 登録した PC と、その *Credential*（登録トークンか API キー）。
- （後から）**集約 Group**: コーポやアライアンスで共有する設定。

## Ingestion（取り込み）

- 値: *LogLine*（種類、チャンネル、時刻、話した人、本文、キャラクター）。
- `LogLineRouter`: 行の種類とチャンネルを見て、各コンテキストのイベントに変える。
  - 設定したインテルのチャンネル（大文字と小文字は区別しない）→ ⚡`IntelMessageReceived`
  - （後で）ゲームログのジャンプ・戦闘の行 → ⚡`JumpObserved`、⚡`CombatObserved`
- §ローカルのチャンネルは取り込まない。現在地は ESI から取る（[ADR 0015](../adr/0015-browser-reads-logs.md)）。
- §どの送り手（ブラウザー、後で agent）からも同じ形で受け取る。同じチャンネル・時刻・話した人・本文の行は1回として扱う（複数のキャラクターが同じ行を書くため）。
  - 除くのは持ち主ごと。本文は持たず、ハッシュだけをメモリーに持つ。受け付けない古さになったハッシュは、同じ持ち主の次の行が来たときに捨てる。
- §受け付けるのは、server の時計で 35 分前から 5 分先までの行（敵の報告を残すいちばん長い時間 30 分と、時計のずれ）。外れた行は使わない。
- ブラウザーの送り手（web の `IntelLogSender`）の決まり（[ADR 0015](../adr/0015-browser-reads-logs.md)）:
  - 読むのは、設定したインテルのチャンネル（ヘッダーの `Channel Name:`）のファイルだけ。ローカルは、ヘッダーの `Channel ID:` が `local`（クライアントの言語によらない）か、名前が `Local`・`ローカル` のもの。設定に書かれていても行を読まず、候補にも出さない（ファイル名でわかるものは開かない）。
  - ファイルは UTF-16LE。キャラクターはファイル名の末尾の番号。始まり（ファイル名の時刻）が 48 時間より前のファイルは、もう書かれないので読まない（ゲームは毎日のダウンタイムで入り直す）。候補は 30 日以内のファイルから出す。
  - 敵の報告を残す時間（N 分）より古い行は送らない。始めた時と、チャンネルを足した時は、N 分ぶんをさかのぼることになる。
  - チャンネルごとに、送る列に入れた行より古い行は、後から入れない。失敗した要求は、新しい行より先に送り直す。
  - 改行で終わっていない最後の行は、書きかけかもしれないので、ファイルが増えなくなってから送る。
  - 読むのは、ログインしていてフォルダーを読める間だけ（どの画面でも）。選んだフォルダーは IndexedDB に覚え、許可が残っていれば操作なしで再開し、なければボタンを1つ出す。画面には、見張っているチャンネル名、送った行数、失敗だけを出し、本文は出さない。設定は 1 分ごとと画面を見た時に読み直し、失敗したら間隔をあけて再試行する。読み取りの許可が取り消されたら、再開のボタンを出し直す。
  - フォルダーの一覧は 30 秒ごとに取り直し（新しいセッションのファイルを拾う）、その間は分かっているファイルだけを読む。
  - 設定から外したチャンネルの、送る列に残った行は捨てる。送れなかった後は、保存されている設定を読み直してから再開する。
  - 数えるのは server が受け付けた（`accepted`）行。全部が使われなかった時は、そのことを出す（PC の時計のずれなど）。
- ゲームの表示言語ごとの文言の違いは、ここで吸収する。
- 認証はポート `IngestAuthenticator`（今はブラウザーのセッション）。送った人が持ち主になる。行の `characterId`（どのキャラクターのログか）は持ち主を決めない。
- ユースケース `IngestEvents`: 使える行を時刻の順にして、新しいものだけを Intel に渡す。
- API `POST /api/ingest/events`: 本文は `{ "events": [ { kind, channel, timestamp, speaker, text, characterId } ] }`、返事は `{ accepted, duplicates, ignored }`（`packages/shared/src/ingest.ts`）。1回に 200 行まで。本文が 1000 文字、チャンネル名と話した人が 100 文字を超える行は `ignored`（要求は失敗させない）。形の違う行が1つでもあれば 400。ログインしていなければ 401。
