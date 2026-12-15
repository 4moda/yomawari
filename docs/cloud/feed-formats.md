# Feed のファイルと通知の形式（版 1）

状態: 案（イシュー #172）。型は実装の時に `packages/shared/src/feed.ts` に置き、そちらを正にします。版の決まりは [api.md](api.md#版の決まり)。

時刻は UTC の ISO 8601、ID は EVE の ID（数値）です。どれも公開のキルメールの情報だけで、利用者ごとの情報は入りません。

## 共通の形

### `Kill`

```json
{
  "id": 123456789,
  "occurredAt": "2026-12-15T01:02:03Z",
  "publishedAt": "2026-12-15T01:03:10Z",
  "systemId": 30000142,
  "totalValue": 12500000,
  "victim": {
    "characterId": 90000001,
    "corporationId": 98000001,
    "allianceId": 99000001,
    "shipTypeId": 587,
    "shipGroupId": 25
  },
  "attackers": [
    { "characterId": null, "corporationId": 1000125, "allianceId": null, "shipTypeId": 3740, "shipGroupId": null }
  ]
}
```

- `attackers` は NPC を含み、とどめを刺した人が先頭です。分からない ID は `null`。
- `publishedAt` は zKillboard がファイルを出した時刻です。

### `Names`

同じ文書のキルに出る ID の名前と略称をまとめます。引けなかった ID は入れません。

```json
{
  "names": { "90000001": "Example Pilot", "587": "Rifter" },
  "tickers": { "99000001": "EXMPL" }
}
```

### `Coverage`（どこまで読めているか）

```json
{
  "collectingSince": "2026-12-01T00:00:00Z",
  "since": "2026-12-14T23:00:00Z",
  "updatedAt": "2026-12-15T01:03:00Z",
  "caughtUp": true,
  "blockedUntil": null,
  "gaps": [{ "from": "2026-12-10T02:00:00Z", "to": "2026-12-10T04:00:00Z" }]
}
```

- `collectingSince`: 集め始めた時刻。画面は「これより前はない」と表示します。
- `since`: 今から途切れずに読めている始まり。まとめがこれより浅い間は「まだ揃っていない」です。
- `updatedAt`: 最後に R2Z2 から正しい返事を得た時刻。
- `caughtUp`: 先端まで読めたか。
- `gaps`: 読めなかった期間（直近 30 日、最大 100 件）。

## S3 のファイル

`application/json`、`Cache-Control: no-cache`（毎回オリジンに確かめる）、SSE-S3。CloudFront が圧縮します。`green` の Feed は `green/kills/v1/` に書きます。

### `kills/v1/recent.json`（直近2時間のまとめ）

```json
{
  "v": 1,
  "generatedAt": "2026-12-15T01:03:00Z",
  "coverage": {},
  "kills": [],
  "names": {},
  "tickers": {}
}
```

`publishedAt` が直近2時間のキルを、毎分書き直します。

### `kills/v1/systems/<systemId>.json`（星系の履歴）

```json
{
  "v": 1,
  "systemId": 30000142,
  "updatedAt": "2026-12-15T01:03:00Z",
  "kills": [],
  "names": {},
  "tickers": {}
}
```

- キルが届いた星系だけを書き直します。新しい順（発生時刻）に最大 100 件で、ID で1件にします。
- ファイルがない（404）のは、集め始めてからキルがない星系です。`collectingSince` はまとめから知ります。
- 画面は、最初の 15〜20 件を出し、「もっと見る」で続きを出します。

## SNS の通知

ドメインイベント `KillObserved` を、境界でこの形にまとめて変えます。1回の起動で複数の通知になりえます。メッセージの属性 `type` と `v` を付けます。購読は生の配信（raw message delivery）です。

### `kills.observed`

```json
{
  "v": 1,
  "type": "kills.observed",
  "id": "0b6f0c8e-0000-4000-8000-000000000000",
  "at": "2026-12-15T01:03:00Z",
  "kills": [],
  "names": {},
  "tickers": {},
  "omitted": [{ "id": 123456790, "systemId": 30000142, "occurredAt": "2026-12-15T01:02:30Z" }]
}
```

- **本文は 30 KB まで**にし、超える分は次の通知に分けます。fanout がそのまま WebSocket に送れるようにするためです。
- 1件だけで 30 KB を超える大きなキルは `omitted` に入れます。画面は、その星系のファイルを取り直します（同じ星系は 10 秒に1回まで）。

### `feed.status`

```json
{ "v": 1, "type": "feed.status", "id": "…", "at": "2026-12-15T01:03:00Z", "coverage": {} }
```

毎回の起動の終わりに1つ出します。R2Z2 に聞けなかった回も出します。

## 受け手の決まり

- 重複と順序の入れ替わりに耐えます（ID で1件にし、時刻で並べる）。重複と逆順を与えるテストを置きます。
- 知らない項目は無視します。知らない `v` の通知は処理せず、失敗にします（DLQ に残る）。
- fanout は、今の版と1つ前の版を受けられる形にして、Feed より先に出します。
