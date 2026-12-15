# 0022 Feed を独立したサービスにし、ファイルとドメインイベントで渡す

- 状態: 案（2026-12-15、イシュー #172、#173、#174）。[0014](0014-killmail-feed.md) の置き場所を変え、[0018](0018-saved-system-kill-lists.md) を置き換える（実装する時から）

## 決定

- Feed は R2Z2 を読むだけの独立したサービスとする。毎分の定期起動（予約同時実行 1）で、保存した位置から先端まで読む。
- 出力は 2 種類とする：
  1. ドメインイベント `KillmailObserved`（クラウドは SNS、ローカルはプロセス内）。**新しいキルがない回は何も送らない**。
  2. キルメールのファイル 2 つ。**`latest.json`**（まだトリムしていないキルメール全体、通常 1〜2 時間分。毎分更新、`Cache-Control: no-cache, no-store`）と、**星系の履歴**（`systems/<星系>/history.json`、新しい 100 件以上、`Cache-Control: max-age=1200` + `ETag`）。形は [openapi-files.yaml](../cloud/openapi-files.yaml) と [asyncapi.yaml](../cloud/asyncapi.yaml)。
- **1 時間ごとの履歴書き出しとトリムは、別のスケジュールを作らず、同じ毎分 Lambda の中で実行する。** DynamoDB に保存した前回書き出し時刻から 1 時間経過していれば、`latest.json` の全件を星系の履歴に写し（`id` で重複除去）、その後 `latest.json` から `addedAt` が 1 時間より前の項目だけを取り除く。
- application 層はクラウドとローカルで共通とし、送受信と保存はポートの後ろに置く。エントリーポイント（`main.ts`、Lambda ハンドラ）でアダプターを切り替える。
- 通知は少なくとも 1 回届き、順序は保証しない。受け手は `id` で重複を除き、時刻順に並べる。
- 星系ごとの zKillboard への問い合わせを、server もブラウザもやめる。履歴は収集開始以降の分とし、開始日時と欠損期間を画面に表示する。
- キャラクター・軍団・同盟の名前や略称は、Feed が ESI で解決してファイルと通知に含める（全利用者共通のため）。

## 理由と結果

- 利用者が何人いても、zKillboard へのリクエストは Feed の分だけに抑えられる。
- 履歴書き出しを毎分 Lambda に統合することで書き手が 1 つだけになり、`latest.json` の競合書き込み（Lost Update）や別トリガー同士のスロットリング衝突が起きなくなる。
- `latest.json` を `no-cache, no-store` にすることで、キャッシュバスター（`?fresh=`）が不要になり、WebSocket 接続直前の欠損も起きない。
- ファイルは全利用者共通とし、味方の判定や Intel の突き合わせはブラウザで行う。server は利用者ごとのキル集計を持たない。
- ローカルでは今まで通り 1 つのコマンドで起動し、自分の Feed を動かす（`YOMAWARI_KILL_FEED=off` も残す）。
- **未解決のリスク:** Lambda の送信元 IP が他利用者と共有されると、R2Z2 に 1 時間締め出される可能性がある。まず使い捨てスタックで 7 日間計測し（試験 S2）、発生するなら zKillboard 読み取り関数を dual-stack VPC（IPv6）に分け、ESI 名前解決関数は VPC 外に置く（[architecture.md](../cloud/architecture.md#feed-の送信元-ip未解決の危険)）。
