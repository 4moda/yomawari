# 0021 live と staged の2つの枠に版を置き、タグと承認で切り替える

- 状態: 案（2026-12-15、イシュー #172、#180。タグの2種類と枠の名前は利用者の指定、細かい決まりは案）

## 決定

- 枠は `live` と `staged` の2つで固定し、版を入れ替える。staged の CloudFront は `staged` の枠を向く。使わない版の EventSourceMapping と定期起動は、試す時以外は止める。
- Lambda は Version、API は Deployment。本番の経路（Stage、EventSourceMapping、定期起動）は、いつも Version を指す。
- Version と Deployment はリリースのハッシュを論理 ID に入れ、`Retain` にする。Lambda の呼び出しの権限は Version ごとに付ける。
- どちらの枠かは呼び出し（ステージ変数、キューの ARN、定期起動の入力）から決め、版の中に焼き込まない。
- 画面は `releases/<タグ>/` から `staged/` と `live/` へ複製する。古いファイルは消さない。
- DynamoDB は両方の枠で共有し、保存の形は前の版でも読める変え方にする。API と通知の互換は [ADR 0025](0025-versioned-interfaces.md)。
- CodeDeploy と canary は最初は使わない（提案）。
- **タグは2種類だけ**。Feed と Map/Intel は同じリポジトリで、タグの前につけるサービス名（`feed`、`app`）で分ける。
  - snapshot（開発用）: `<service>-v<X.Y.Z>-snapshot.<N>`。main へのマージで自動で付き、dev に反映して切り替える。
  - semver（本番用）: `<service>-v<X.Y.Z>`。利用者が、dev に反映済みの snapshot のコミットに手で付ける。同じ成果物を prod の staged に反映し、承認の後に切り替え、GitHub Release を作る。
  - 細かい決まり（版の選び方、拒む条件）は [architecture.md](../cloud/architecture.md#タグと反映先提案)。

## 理由と結果

- 枠の名前を交互に入れ替える形（blue と green）は、切り替えのたびに本番の CloudFront の向き先を変える必要があり、遅く、戻すのも遅い。枠を固定すれば、切り替えは Stage と EventSourceMapping の向き先だけで済む。
- semver の `X.Y.Z` は、元の snapshot の番号と同じでなくてよい（利用者が、版の意味で選ぶ。成果物は同じコミットのもの）。
- snapshot と semver は名前で見分けられ、本番に出るものは、必ず dev で動いた同じ成果物になる。
- 戻すには、切り替えのスタックを前の版の値で更新し、画面を前のタグから複製する。
- 古い Version が残り続けるので、ときどき手で消す。
- staged の試験は本番の DynamoDB と本番の Feed の通知を使う。staged で書いた利用者のデータは本番に残る。
