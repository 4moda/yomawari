# 0021 live と green の2つの枠に版を置き、承認で切り替える

- 状態: 案（2026-12-15、イシュー #172。利用者のレビュー待ち）

## 決定

- dev は main へのマージで反映して自動で切り替える。prod はタグで green に反映し、確認と GitHub の承認の後に切り替え、GitHub の Release を作る。
- Lambda は Version、API は Deployment。本番の経路（Stage、EventSourceMapping、定期起動）は、いつも Version を指す。
- 枠は `live` と `green` で固定し、版を入れ替える（提案）。Green の CloudFront は `green` の枠を向く。使わない版の EventSourceMapping と定期起動は、試す時以外は止める。
- Version と Deployment はリリースのハッシュを論理 ID に入れ、`Retain` にする。Lambda の呼び出しの権限は Version ごとに付ける。
- どちらの枠かは呼び出し（ステージ変数、キューの ARN、定期起動の入力）から決め、版の中に焼き込まない。
- 画面は `releases/<タグ>/` から `green/` と `live/` へ複製する。古いファイルは消さない。
- DynamoDB は両方の枠で共有し、保存の形は前の版でも読める変え方にする。API と通知の互換は [ADR 0025](0025-versioned-interfaces.md)。
- CodeDeploy と canary は最初は使わない（提案）。

## 理由と結果

- 色を交互にする形は、切り替えのたびに本番の CloudFront の向き先を変える必要があり、遅く、戻すのも遅い。枠を固定すれば、切り替えは Stage と EventSourceMapping の向き先だけで済む。
- 戻すには、切り替えのスタックを前の版の値で更新し、画面を前のタグから複製する。
- 古い Version が残り続けるので、ときどき手で消す。
- green の試験は本番の DynamoDB と本番の Feed の通知を使う。green で書いた利用者のデータは本番に残る。
