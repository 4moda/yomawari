# 0027 外に出す形は、ドメインモデルの名前に従う

- 状態: 案（2026-12-15、イシュー #172。利用者の指定）

## 背景

REST の本文と、WebSocket と SNS のメッセージが、画面ごとの形になると、ドメインの言葉と離れ、増えるほど保守しづらい。

## 決定

- パスは、ドメインの名前（[用語集](../domain/glossary.md)）の複数形。持ち主のいるものだけ入れ子にする（`/characters/{characterId}/settings`）。動詞は入れず、操作は HTTP のメソッドで表す。
- `components/schemas` は、まず `apps/server/src/domain` のエンティティと値の名前で定義する。応答は、エンティティか、その集まり。メッセージは、エンティティとイベントの情報（`v`、`type`、`id`、`at`）。
- 画面ごとの形は作らない。例外は、要求の命令（`command`）と封筒（`envelope`: エラー、メッセージ）で、別のグループにする。ドメインにまだない概念は `concept` にして、用語の質問に挙げる。
- すべてのスキーマに `x-group`（`entity`、`value`、`concept`、`command`、`envelope`）を付け、ドメインに対応するものは `x-domain` でファイルを示す。
- `openapi.yaml` と `asyncapi.yaml` は、互いを `$ref` しない。両方に出るスキーマは、同じ名前で、両方に書く。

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
| セッション | `identity/session.entity.ts` | `Session` |
| 設定 | `identity/settings.entity.ts` | `Settings` |
| Ansiblex | `cartography/jump-bridge-set.entity.ts`、`connection.value.ts` | `JumpBridgeSet`、`Connection`、`JumpBridgePair`（命令） |
| 星系の検索、周辺の地図 | `cartography/neighborhood-finder.service.ts` ほか | `SystemMatch`、`Neighborhood`、`NearbySystem` |
| 連絡先 | `diplomacy/contact-list.entity.ts` | `ContactList`、`ContactEntry` |
| 主権 | `diplomacy/sovereignty.entity.ts` | `Sovereignty` |
| キャラクター | `pilot/pilot-profile.entity.ts` | `PilotProfile` |
| 戦績 | `pilot/combat-record.value.ts` | `CombatRecord`（`CharacterCombatRecord` が持ち主を添える） |
| 宇宙の活動 | `activity/system-activity.value.ts` | `SystemActivity` |
| キルメール | `activity/killmail.entity.ts` | `Killmail`、`KillmailParticipant`（`PublishedKillmail` が公開の時刻を添える） |
| 現在地 | （用語集の `PlayerLocation`） | `PlayerLocation` |

## 仕様書とコードを合わせる

- **仕様書を正**にする。TypeScript の型は、`openapi.yaml` から `openapi-typescript`（広く使われる生成器）で `packages/shared` に生成してコミットし、CI で、生成し直した結果が同じであることを確かめる。`asyncapi.yaml` のメッセージの型は、同じ手順で `json-schema-to-typescript` から生成するか、手で書いて、例のメッセージが検証を通るテストで守る（R9 で決める）。
- 応答と WebSocket のメッセージは、ハンドラの spec で、仕様書のスキーマに対して検証する（`ajv`）。
- 2つの仕様書に重なるスキーマ（`Killmail`、`KillmailParticipant`、`KillmailNames`、`Coverage`、`PublishedKillmail`）は、**同じ名前のものが完全に等しいことを確かめるテスト**で、ずれを止める。
- `x-group` の抜け、`x-domain` が指すファイルがないこと、`x-planned` でない操作とルーティングの表の不一致、`$ref` の行き先がないことも、同じテストで確かめる。
- 仕様書の文法と規則は、Spectral（`spectral:oas`、`spectral:asyncapi`）で確かめる。入れるのは [R1a](../cloud/refactoring-plan.md)。この設計の PR では入れない（依存と CI の変更を含み、設計のレビューと分けるため）。

## 結果

- ドメインの名前を変えると、パスとスキーマも変わる（`/v1` の間は自由に、本番の後は版を上げて）。
- 用語の質問は [refactoring-plan.md](../cloud/refactoring-plan.md) にある。
