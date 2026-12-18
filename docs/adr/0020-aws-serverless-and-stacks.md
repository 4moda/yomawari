# 0020 クラウドは AWS のサーバレスにし、素の CloudFormation でサービス別に分ける

- 状態: 改訂（2026-12-17、イシュー #179。初版 2026-12-15 イシュー #172 のスタック分割・命名前提を [infrastructure-design.md](../cloud/infrastructure-design.md) に合わせて更新）

## 背景

今は利用者の PC の上で 1 つの server として動く。公開するには、使っていない時の費用が小さく、1 人で保守できる構成が必要になる。

## 決定

- AWS のサーバレス（CloudFront、API Gateway の HTTP API と WebSocket、Lambda、DynamoDB、S3、SNS、SQS、EventBridge Scheduler、AWS Secrets Manager、SSM Parameter Store、KMS、AWS Budgets）を採用する。
- **リージョンは東京（`ap-northeast-1`）のみ**（CloudFront の証明書のみ `us-east-1`）。
- AWS アカウントは 1 つ。`Phase`（`prd` / `dev`）と GitHub Environment（同名）を揃え、GitHub Actions は OIDC の短期認証で指定リポジトリ・対象 Phase だけがロールを引き受けられるようにする。初回 OIDC・ロールおよび EVE シークレットの登録は Taiga が手動で行い、秘密値は CFn Outputs・GitHub・成果物・ログに出さず、必要な Lambda だけが実行時に取得する。
- テンプレートは素の CloudFormation を使う（SAM・Firehose・任意のネストスタックは使わない）。
- **スタック分割（2026-12-17 改訂、旧 Stateful/Stateless/Edge の 3 層分割を置き換え）:** AWS サービス別の独立 YAML（`infra/<cmn|ph>/<AWSサービス>-<主要機能>[-<用途>].template.yaml`）に分け、定数はパラメータ化しない。スタック名は `eve-yomawari-<prd|dev|cmn>-<AWSサービス>-<主要機能>[-<version>]`（`-<version>` はリリースで入れ替えるもののみ）、予実管理タグは `Owner: eve` と `Service: yomawari` を付与する。`infra` は必要時のみ更新し、`Export` は使わずアプリデプロイ時に必須 Outputs を Phase 明示で読む（欠損時は停止）。SSM は独立管理する設定向けとする。CFn のユニットテストは廃止し、lint・スキーマ検証を残す（詳細: [infrastructure-design.md](../cloud/infrastructure-design.md)）。
- **DynamoDB（2026-12-17 確定）:** Phase ごとに物理 1 テーブル（`eve-yomawari-prd-table` / `eve-yomawari-dev-table`）とし、`pk` / `sk` / `ttl` で論理分離する。必要なアクセスパターンに限り `gsi1`、`gsi2` …を設け、Phase をまたぐ DynamoDB アクセスは行わない。
- REST API には **API Gateway HTTP API** を使い、`/api/{proxy+}` で 1 つの Hono Lambda にプロキシする（[ADR 0028](0028-rest-api-defined-by-the-spec.md)）。攻撃や課金暴走への備えとして、API Gateway（HTTP / WebSocket）のスロットリング、各 Lambda の予約同時実行上限、AWS Budgets アラートを必ず設定する。
- サービスは Feed と Map/Intel の 2 つ。Map/Intel は `dev`・`prd` ともに本番 Feed の非公開 S3 成果物（`/killmails/*`）を CloudFront OAC 経由で読むアクセス境界を維持する。

## 理由と結果

- 常時稼働するサーバーがないため、費用は従量課金に抑えられる。R2Z2 の読み取りは毎分の定期実行とする。
- 1 つのアカウントで開発と本番を運用するため、`dev` の権限誤りが `prd` に届かないよう、IAM ロールの対象リソースを環境ごとに絞る必要がある。
- AWS 固有の実装は infrastructure のアダプターとエントリーポイントに閉じ込め、application 層は変更しない（[ADR 0022](0022-feed-service-and-domain-events.md)）。
- Lambda のメモリは永続しないため、セッションや読んだ位置などの状態は DynamoDB に置く（[ADR 0024](0024-cloud-auth.md)）。ただし ESI の永続キャッシュは初期には作らず、Lambda のメモリキャッシュとブラウザキャッシュのみで運用する。
