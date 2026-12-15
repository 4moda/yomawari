# 0020 クラウドは AWS のサーバレスにし、素の CloudFormation でサービスごとに分ける

- 状態: 案（2026-12-15、イシュー #172。リージョンは利用者が決定）

## 背景

今は利用者の PC の上で 1 つの server として動く。公開するには、使っていない時の費用が小さく、1 人で保守できる構成が必要になる。

## 決定

- AWS のサーバレス（CloudFront、API Gateway の HTTP API と WebSocket、Lambda、DynamoDB、S3、SNS、SQS、EventBridge Scheduler、SSM Parameter Store、KMS、AWS Budgets）を採用する。
- **リージョンは東京（`ap-northeast-1`）のみ**（CloudFront の証明書のみ `us-east-1`）。
- AWS アカウントは 1 つ。dev と prod は IAM ロールで分け、GitHub Actions は OIDC で指定した環境だけがロールを引き受けられるようにする。
- テンプレートは素の CloudFormation を使う（SAM・Firehose は使わない）。
- REST API には **API Gateway HTTP API** を使い、`/api/{proxy+}` で 1 つの Hono Lambda にプロキシする（[ADR 0028](0028-rest-api-defined-by-the-spec.md)）。攻撃や課金暴走への備えとして、API Gateway のスロットリング、各 Lambda の同時実行上限、AWS Budgets アラートを必ず設定する。
- サービスは Feed と Map/Intel の 2 つ。どちらも dev と prod を持ち、Map/Intel がつながるのは本番の Feed のみとする。
- スタックはサービスと環境ごとに、Stateful（永続資源）・Stateless（アプリ本体、インプレース更新）・Edge（CloudFront）に分ける（[architecture.md](../cloud/architecture.md#スタック)）。

## 理由と結果

- 常時稼働するサーバーがないため、費用は従量課金に抑えられる。R2Z2 の読み取りは毎分の定期実行とする。
- 1 つのアカウントで dev と prod を運用するため、dev の権限誤りが prod に届かないよう、IAM ロールの対象リソースを環境ごとに絞る必要がある。
- AWS 固有の実装は infrastructure のアダプターとエントリーポイントに閉じ込め、application 層は変更しない（[ADR 0022](0022-feed-service-and-domain-events.md)）。
- Lambda のメモリは永続しないため、セッションや読んだ位置などの状態は DynamoDB に置く（[ADR 0024](0024-cloud-auth.md)）。ただし ESI の永続キャッシュは初期には作らず、Lambda のメモリキャッシュとブラウザキャッシュのみで運用する。
