# 0020 クラウドは AWS のサーバレスにし、素の CloudFormation でサービスごとに分ける

- 状態: 案（2026-12-15、イシュー #172。リージョンは利用者が決定。利用者のレビュー待ち）

## 背景

今は利用者の PC の上で1つの server として動く。公開するには、使わない時の費用が小さく、1人で保守できる置き場所が要る。

## 決定

- AWS のサーバレス（CloudFront、API Gateway の REST と WebSocket、Lambda、DynamoDB、S3、SNS、SQS、EventBridge Scheduler、SSM Parameter Store、KMS）。
- **リージョンは東京（`ap-northeast-1`）だけ**（CloudFront の証明書は `us-east-1`）。
- AWS アカウントは1つ。dev と prod は IAM ロールで分け、GitHub Actions は OIDC で、このリポジトリの指定した環境だけがロールを引き受ける。
- テンプレートは素の CloudFormation。SAM、Firehose は使わない。
- API Gateway は REST API（HTTP API は使わない）。CloudFront が付ける API キーで、直接の呼び出しを断るため。API キーは認証には使わない。
- サービスは Feed と Map/Intel。どちらも dev と prod を持ち、Map/Intel がつながるのは本番の Feed だけ。
- スタックはサービスと環境ごとに、ステートフル、リリース（版）、切り替え、配信に分ける（[architecture.md](../cloud/architecture.md#スタック)）。

## 理由と結果

- 常に動くサーバがなく、費用は使った分になる。R2Z2 の読み取りは毎分の起動にする。
- 1つのアカウントなので、dev の権限の誤りが prod に届かないように、ロールのリソースを環境ごとに絞る必要がある。
- AWS 固有の部分は infrastructure のアダプタと入口に閉じ、application 層は変えない（[ADR 0022](0022-feed-service-and-domain-events.md)）。
- Lambda のメモリは消えるので、状態は DynamoDB に置く（[ADR 0024](0024-cloud-auth.md)）。
