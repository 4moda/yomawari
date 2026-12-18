# コンテキストマップ

共通のドメインモデルは `packages/shared/src/domain/<コンテキスト名>/` に置きます。複数のコンテキストで使う値は同じパッケージの `shared-kernel/` に置きます。

## サブドメインの分類

| 分類 | サブドメイン | 方針 |
|---|---|---|
| **中核** | 脅威（ギャング）、ローカル、移動の見張り、狩り場 | このツールの価値。モデルを作り込み、テストを厚くする |
| 支援 | インテル、パイロット、宇宙の活動 | 中核に材料を渡す。外部データを翻訳して持つ |
| 汎用 | 星図、関係（スタンディング・主権）、現在地、ゲーム画面の操作、利用者、取り込み | SDE・ESI・SSO の写し。薄く作る |

## つながり

```
                 ┌──────────────┐
送り手 ─REST──▶ │ Ingestion    │──(LogLineReceived)──┐
                 └──────────────┘                     ▼
ESI/zKill ─ACL─▶ Activity ──▶ Pilot ──▶ Threat ◀── Intel
                                           │
                  ┌────────────────────────┼─────────────────────┐
                  ▼                        ▼                     ▼
                Local                Travel Watch             Hunting

Cartography・Diplomacy・Identity は、すべてのコンテキストが参照する土台（上流）
```

| 上流 → 下流 | 関係 | 渡すもの |
|---|---|---|
| Ingestion → Intel | 公開イベント | `LogLineReceived` を、解釈したイベント（`IntelMessageReceived` など）に変える |
| ESI・zKillboard → Activity / Pilot / Diplomacy | 腐敗防止層 | 外部の JSON を、ドメインの値（`Killmail`、`Standing` など）に翻訳する |
| EVE SSO → Identity | 腐敗防止層 | SSO のトークン（JWT）を確かめ、*CharacterId*・名前・スコープに翻訳する |
| ESI → Location | 腐敗防止層 | キャラクターが今いる星系（*SystemId*） |
| Game Client → ESI | 腐敗防止層 | 目的地・経由地の設定と情報の窓を送る（書き込み）。接続しているかを読む |
| Activity → Pilot / Threat | 共有の値 | `Killmail` |
| Intel → Threat | 公開イベント | `IntelReported` |
| Threat → Local / Travel Watch / Hunting | 問い合わせ | ギャングの一覧、場所、構成 |
| Cartography → すべて | 共有カーネル | `SystemId`、ジャンプ数、ルート |
| Diplomacy → すべて | 問い合わせ | 相手との関係（味方・中立・敵） |

詳しい中身は [contexts.md](contexts.md)、言葉の意味は [glossary.md](glossary.md) にあります。
