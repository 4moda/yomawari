# 0027 外に出す形は、ドメインモデルの名前に従う

- 状態: 案（2026-12-15、イシュー #172。利用者の指定）

## 背景

REST の本文と、WebSocket と SNS のメッセージが、画面ごとの形になると、ドメインの言葉と離れ、増えるほど保守しづらい。

## 決定

- パスは、ドメインの名前（[用語集](../domain/glossary.md)）の複数形。持ち主のいるものだけ入れ子にする（`/characters/{characterId}/settings`）。動詞は入れず、操作は HTTP のメソッドで表す。
- `components/schemas` は、まず `apps/server/src/domain` のエンティティと値の名前で定義する。応答は、エンティティか、その集まり。メッセージは、エンティティとイベントの情報（`v`、`type`、`id`、`at`）。
- 画面ごとの形は作らない。例外は、要求の命令（`command`）と封筒（`envelope`: エラー、メッセージ）で、別のグループにする。ドメインにまだない概念は `concept` にして、用語の質問に挙げる。
- すべてのスキーマに `x-group`（`entity`、`value`、`concept`、`command`、`envelope`）を付け、ドメインに対応するものは `x-domain` でファイルを示す。
- 仕様書は3つ（`openapi.yaml`: `/api/` の REST、`openapi-files.yaml`: キルメールのファイル、`asyncapi.yaml`: メッセージ）。互いを `$ref` しない。複数に出るスキーマは、同じ名前で、それぞれに書く（`Killmail` などはファイルとメッセージ、`ApiError` は REST とファイル。`latest.json` の項目 `LatestEntry` はファイルだけ）。

## 外に出さないもの（ドメインの形をそのまま出さない）

| ドメイン | 外に出さない項目 | 理由 |
|---|---|---|
| `Session` | `id`、`refreshToken`、アクセストークン | 秘密。server の中だけ |
| `Settings`、`JumpBridgeSet` | `ownerId` | パスが持ち主を表す |
| `SolarSystem` | 3D の `position`、`regionId`、`constellationId` | 画面は使わない（検索結果は `SystemMatch`、地図は `Neighborhood`） |
| `PilotProfile` | なし | 軍団と同盟の名前は、`Corporation` と `Alliance`（概念）で別に引く |

## 対応表

| 資源 | ドメインのファイル | スキーマ |
|---|---|---|
| セッション | `identity/session.entity.ts` | `Session`（`SessionState` が、ログインの有無とログインを使えるかを添える） |
| 設定 | `identity/settings.entity.ts` | `Settings` |
| Ansiblex | `cartography/jump-bridge-set.entity.ts`、`connection.value.ts` | `JumpBridgeSet`、`Connection`、`JumpBridgePair`（命令） |
| 星系の検索、周辺の地図 | `cartography/neighborhood-finder.service.ts` ほか | `SystemMatch`、`Neighborhood`、`NearbySystem` |
| 連絡先 | `diplomacy/contact-list.entity.ts` | `ContactList`、`ContactEntry` |
| 主権 | `diplomacy/sovereignty.entity.ts` | `Sovereignty` |
| キャラクター | `pilot/pilot-profile.entity.ts` | `PilotProfile` |
| 戦績 | `pilot/combat-record.value.ts` | `CombatRecord`（`CharacterCombatRecord` が持ち主を添える） |
| 宇宙の活動 | `activity/system-activity.value.ts` | `SystemActivity` |
| キルメール | `activity/killmail.entity.ts` | `Killmail`、`KillmailParticipant`（`PublishedKillmail` が公開の時刻を添える。ファイルとメッセージの仕様書にある） |
| 現在地 | （用語集の `PlayerLocation`） | `PlayerLocation` |

## 仕様書とコードを合わせる

- **仕様書と TypeScript の型は、それぞれ手で保守する。コードは生成しない。** `packages/shared` の型（と web の zod）は今のとおりコードに置き、仕様書の YAML は別に書く。ずれは、生成ではなく検査で止める。
- 検査（`yarn check` に入れる。どれも生成を要しない）:
  - 仕様書の文法と規則を Spectral（`spectral:oas`、`spectral:asyncapi`）で確かめる。
  - 3つの仕様書の YAML が読めて、OpenAPI のスキーマの検証（`@seriousme/openapi-schema-validator`）を通り、Spectral の規則を守り、`$ref` の行き先があり、すべてのスキーマに `x-group` があり、`x-domain` が指すファイルがあること。
  - 2つの仕様書に重なるスキーマ（`Killmail`、`KillmailParticipant`、`KillmailNames`、`Coverage`、`PublishedKillmail`、`ApiError`）は、**同じ名前のものが等しい**こと。`openapi.yaml` は OpenAPI 3.0（`nullable`、`enum`）、`asyncapi.yaml` は型の配列（`[integer, "null"]`、`const`）なので、比べる前に書き方をならす。
  - 仕様書の操作とルーティングの表（`api.routes.ts`）が、メソッド、パス、状態コードで1対1であること（[ADR 0028](0028-rest-api-defined-by-the-spec.md)）。
- 任意（簡単なら）: ハンドラの spec で、実際の応答を仕様書のスキーマに対して検証する。簡単でなければ入れない。
- 入れるのは [R1b](../cloud/refactoring-plan.md)（ルーティングとの1対1は R1c と R1d）。この設計の PR では入れない（依存と CI の変更を含み、設計のレビューと分けるため）。

## 結果

- ドメインを `packages/domain` に移す時（[ADR 0029](0029-shared-domain-package.md)）は、3つの仕様書の `x-domain` のパスを直す。
- ドメインの名前を変えると、パスとスキーマも変わる（`/v1` の間は自由に、本番の後は版を上げて）。
- 用語の質問は [refactoring-plan.md](../cloud/refactoring-plan.md) にある。
