# 0023 新しいキルは WebSocket で配り、定期取得をやめる

- 状態: 案（2026-12-15、イシュー #172、#171。利用者のレビュー待ち）

## 背景

定期取得は空の返事が多く、クラウドでは費用になる。[ADR 0003](0003-rest-ingestion.md) と今の architecture は、取り込みに WebSocket を使わず、要れば Server-Sent Events を足すとしていたが、クラウドは API Gateway なので WebSocket にする。

## 決定

- server から画面への通知は WebSocket。画面からは何も送らない。
- クラウドは API Gateway の WebSocket。`$connect` は AWS_IAM で、REST API が出す SigV4 の署名付き URL（5分、キャラクター ID を署名に含む）でつなぐ。手元は Node の WebSocket サーバと期限付きの券で、同じポートの後ろに置く。
- 流れは Feed の SNS、環境と枠ごとの SQS（保持 10 分、DLQ 14 日）、fanout の Lambda。
- メッセージは ID と時刻を持ち、重複あり・順序なし。キルの内容を載せる（[api.md](../cloud/api.md#websocket)）。
- 開いた時と再接続の時は、直近2時間のまとめを取る。

## 理由と結果

- 全部の接続に全部のキルを配るので、接続数とキルの数に比例して費用が増える。通知はまとめて、30 KB 以内にする。
- 接続は最長2時間で切れるので、再接続は普段の動きになる。
- `$connect` の署名付き URL は、AWS の公式の文書で確かめ切れていない。実装の前に実物で試し、使えなければ、短い期限の券を `$connect` の Lambda で確かめる形にする。
