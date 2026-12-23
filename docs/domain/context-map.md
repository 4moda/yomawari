# コンテキストマップ

コンテキストごとのモデルは [contexts.md](contexts.md)、言葉の意味は [glossary.md](glossary.md)、コードの置き場所は [architecture.md](../architecture.md) にあります。

## サブドメインの分類

| 分類 | サブドメイン | 方針 |
|---|---|---|
| **中核** | 脅威（ギャング）、移動の見張り、狩り場 | このツールの価値。モデルを作り込み、テストを厚くする |
| 支援 | インテル、パイロット、宇宙の活動 | 中核に材料を渡す。外部データを翻訳して持つ |
| 汎用 | 星図、関係（スタンディング・主権）、現在地、ゲーム画面の操作、利用者 | SDE・ESI・SSO の写し。薄く作る |

移動の見張りのうち、できているのは現在地の近くの警報（*EnemyAlert*）だけです。ルートの見張りと狩り場はまだありません。

## つながり

| 上流 → 下流 | 関係 | 渡すもの |
|---|---|---|
| PC のインテルのログ → Intel | 腐敗防止層（ブラウザー） | ログの行を *IntelReport* に翻訳する |
| PC の Local のログ、ESI → Location | 腐敗防止層 | キャラクターが今いる星系（*SystemId*） |
| ESI・zKillboard → Activity / Pilot / Diplomacy | 腐敗防止層 | 外部の JSON を、ドメインの値（`Killmail`、`Standing` など）に翻訳する |
| EVE SSO → Identity | 腐敗防止層 | SSO のトークン（JWT）を確かめ、*CharacterId*・名前・スコープに翻訳する |
| Game Client → ESI | 腐敗防止層 | 目的地・経由地の設定と情報の窓を送る（書き込み）。接続しているかを読む |
| Activity・Intel → Threat | 共有の値 | キルとインテルの目撃 |
| Activity・Intel・Location → Travel Watch | 共有の値 | 地図の報告と、現在地からのジャンプ数 |
| Threat → Travel Watch / Hunting（予定） | 問い合わせ | ギャングの一覧、場所、構成 |
| Cartography → すべて | 共有カーネル | `SystemId`、ジャンプ数、ルート |
| Diplomacy → すべて | 問い合わせ | 相手との関係（味方・中立・敵） |
