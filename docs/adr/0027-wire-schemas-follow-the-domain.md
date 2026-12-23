# 0027 外に出す形は、ドメインモデルの名前に従う

- 状態: 採用（2026-12-15、イシュー #172。利用者の指定）

## 背景

REST の本文や WebSocket・SNS のメッセージが画面ごとの都合に合わせた形になると、ドメインの言葉と乖離し、機能が増えるほど保守しづらくなる。

## 決定

- パスはドメインモデルの名前（[用語集](../domain/glossary.md)）の複数形とし、持ち主がいるものだけ入れ子にする（`/characters/{characterId}/settings`）。パスに動詞は入れず、操作は HTTP メソッドで表す。
- `components/schemas` は、まず `apps/server/src/domain`（R3 で共有化し、現在は `packages/shared/src/domain`）のエンティティと値の名前で定義する。応答はエンティティまたはその集合、メッセージはエンティティとイベント情報（`v`、`type`、`id`、`at`）で構成する。
- 画面専用の形は作らない。例外は要求コマンド（`command`）と封筒（`envelope`: エラー・メッセージ）で、別グループとする。ドメインにまだない概念は `concept` とし、用語の質問に挙げる。
- すべてのスキーマに `x-group`（`entity`、`value`、`concept`、`command`、`envelope`）を付け、ドメインに対応するものは `x-domain` でファイルを示す。
- 仕様書は 3 つ（`openapi.yaml`: `/api/` の REST、`openapi-files.yaml`: キルメールのファイル、`asyncapi.yaml`: メッセージ）。互いを `$ref` せず、複数に出るスキーマは同じ名前でそれぞれに書く（`Killmail` などはファイルとメッセージ、`ApiError` は REST とファイル）。

## 外に出さない項目（ドメインの形をそのまま出さないもの）

| ドメイン | 外に出さない項目 | 理由 |
|---|---|---|
| `Session` | `id`、`refreshToken`、アクセストークン | 秘密情報のため server 内のみ |
| `Settings`、`JumpBridgeSet` | `ownerId` | パスが持ち主を表す |
| `SolarSystem` | 3D の `position`、`regionId`、`constellationId` | 画面は使わない（検索結果は `SystemMatch`、周辺地図は `Neighborhood`） |
| `PilotProfile` | なし | 同盟の名前・略称は `Alliance`（概念）で別に引く |

## 対応表

| 資源 | ドメインのファイル | スキーマ |
|---|---|---|
| セッション | `identity/session.entity.ts` | `Session`（`SessionState` がログイン可否・セッション・`EventStream` をまとめる） |
| 設定 | `identity/settings.entity.ts` | `Settings` |
| Ansiblex | `cartography/jump-bridge-set.entity.ts`、`connection.value.ts` | `JumpBridgeSet`、`Connection`、`JumpBridgePair`（命令） |
| 星系検索・周辺地図 | `cartography/neighborhood-finder.service.ts` ほか | `SystemMatch`、`Neighborhood`、`NearbySystem` |
| 連絡先 | `diplomacy/contact-list.entity.ts` | `ContactList`、`ContactEntry` |
| 主権 | `diplomacy/sovereignty.entity.ts` | `Sovereignty` |
| キャラクター | `pilot/pilot-profile.entity.ts` | `PilotProfile` |
| 宇宙の活動 | `activity/system-activity.value.ts` | `SystemActivity` |
| キルメール | `activity/killmail.entity.ts` | `Killmail`、`KillmailParticipant`（`PublishedKillmail` が公開時刻を添える） |
| 現在地 | （用語集の `PlayerLocation`） | `PlayerLocation` |

## 仕様書とコードの同期

- **仕様書と TypeScript の型はそれぞれ手で保守し、コード生成は行わない。** ずれは CI の検査で防ぐ。
- 検査（R1b〜R1d で `yarn check` に組み込む）:
  - Spectral（`spectral:oas`、`spectral:asyncapi`）と `@seriousme/openapi-schema-validator` による構文・スキーマ検証。
  - `$ref` の実在、全スキーマの `x-group`、`x-domain` が指すファイルの実在。
  - 複数仕様書に重なるスキーマ（`Killmail`、`KillmailParticipant`、`KillmailNames`、`PublishedKillmail`、`ApiError`）が同名で一致すること（OpenAPI 3.0 と AsyncAPI の記法差は比較前に正規化する）。
  - 仕様書の操作とルーティングの表（`api.routes.ts`）がメソッド・パス・状態コードで 1 対 1 であること（[ADR 0028](0028-rest-api-defined-by-the-spec.md)）。

## 結果

- R3 でドメインを共有化したとき（[ADR 0029](0029-shared-domain-package.md)）、3 つの仕様書の `x-domain` を更新した。現在の参照先は `packages/shared/src/domain`（[ADR 0030](0030-shared-onion-layers.md)）。
- ドメインの名前を変えるとパスとスキーマも変わる（`/v1` のリファクタリング中は自由に変更し、本番リリース後は版を上げる）。
- 未決の用語の質問は [Issue #211](https://github.com/4moda/yomawari/issues/211) にまとめる。
