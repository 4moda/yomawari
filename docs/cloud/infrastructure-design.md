# AWS 基盤設計（正本）

- 状態: 設計方針確定（2026-12-17、Issue [#179](https://github.com/4moda/yomawari/issues/179)）
- 前提: R12（#216）完了後の `packages/server`・`packages/web` 配置
- 関連文書: [クラウドの最終形](architecture.md) / [ADR 0020](../adr/0020-aws-serverless-and-stacks.md) / [ADR 0021](../adr/0021-blue-green-deploy.md) / [ADR 0028](../adr/0028-rest-api-defined-by-the-spec.md) / [infra/README.md](../../infra/README.md)

この文書は、yomawari の AWS 基盤（CloudFormation 構成・命名・データ配置・認証・リリース手順）の正本である。従来のスタック構成（`ci` / `app-<env>-stateful` / `app-<env>-app` 等）およびデプロイ前提のうち、本設計で改めた箇所は本書を優先する。

## 1. 適用範囲と現行ソースとの区別

- **本書が示すもの（目標構成）**: 今後の B2 ソース整備および後続の実環境適用で実現する AWS 基盤の設計。
- **現行ソースとの区別**: [インフラ運用手順](../../infra/README.md) にテンプレートと適用前の確認を置く。リポジトリの定義は AWS の適用や疎通確認の証拠ではない。
- **本設計の適用境界**: 既存の非インフラ工程・他 ADR・検証ゲート（S1 はオーナー Taiga が実施、S2 は B4 の Feed ランタイム導入前のゲート）は変更しない。

## 2. CloudFormation 構成・命名規約・タグ

- **記述方式**: 素の CloudFormation（SAM 不使用）。AWS サービス別に独立した YAML とし、任意のネストスタック（Nested Stack）構成は採らない。
- **ファイル配置**:
  - 共通資源（アカウント共通）: `infra/cmn/<AWSサービス>-<主要機能>[-<用途>].template.yaml`
  - Phase 別資源: `infra/ph/<AWSサービス>-<主要機能>[-<用途>].template.yaml`
  - **Lambda 固有の例外（API ロググループ同居・保持期間 14 日固定）**: `eve-yomawari-<Phase>-api` 用の CloudWatch Logs グループ（`/aws/lambda/eve-yomawari-<Phase>-api`）は独立した `logs-log-group-*` スタックに分けず `infra/ph/lambda-function-api.template.yaml` 内に同居させる（`ApiFunction` に `DependsOn: ApiLogGroup` を指定し、`DeletionPolicy: Retain` / `UpdateReplacePolicy: Retain` と標準の AWS 管理暗号化を付与）。保持期間は `dev` / `prd` ともに **14 日固定**（`RetentionInDays: 14`、パラメータ化しない）とし、既存ロググループがある場合は削除・再作成せず CloudFormation リソースインポートまたは停止で対応する。
- **Phase と GitHub Environment**:
  - `Phase` は `prd` / `dev` の 2 つ。GitHub Environment も同名の `prd` / `dev` を使う。
- **スタック名**:
  - `eve-yomawari-<prd|dev|cmn>-<AWSサービス>-<主要機能>[-<version>]`
  - `-<version>` はリリースで入れ替えるスタックにのみ付ける。
- **パラメータ方針**:
  - 固定の定数はパラメータ化しない（`Phase` や外部から渡す必須値など、環境差・運用差がある項目のみパラメータにする）。
- **予実管理タグ**:
  - タグ付け可能なリソースに `Owner: eve` と `Service: yomawari` を付与し、予算と実績の集計対象をこのタグで揃える。
- **検証方針**:
  - CloudFormation テンプレートは `cfn-lint` でオフライン検証し、テンプレート専用のユニットテストは置かない。

## 3. 既存定義（未反映）からの引き継ぎマップ

既存の旧テンプレート・ドラフトはすべて AWS 未反映であるため、実リソース移行ではなくソース再構成として以下の通りサービス別テンプレートへ引き継ぐ。

| 既存ソース（いずれも AWS 未反映）  | 引き継ぎ先（サービス別テンプレート案）              | 引き継ぎ内容と扱い                                                                                                                                                                                                                        |
| ---------------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `infra/ci.yaml`（#247・#248）      | `infra/cmn/iam-role-ci.template.yaml`               | GitHub OIDC プロバイダ（既存再利用オプション含む）、`dev` / `prd` 別デプロイロール。引き受け元は `4moda/yomawari` と対象 Phase に `StringEquals` で限定。                                                                                 |
| `infra/ci.yaml`（#248）            | `infra/cmn/s3-bucket.template.yaml`                 | 共通 S3 バケットを 1 スタック（`eve-yomawari-cmn-s3-bucket`）に集約（現行は `ArtifactsBucket` のみ）。非公開・バージョニング有効・暗号化（AES256）・`BucketOwnerEnforced`・TLS 必須・`Retain` 保護（未完了マルチパートのみ 7 日で中止）。 |
| `infra/ci.yaml`（#248）            | `infra/cmn/budgets-budget-cost-alert.template.yaml` | 予実管理用の月次コスト通知（オプトイン）。B1（#178）の手動予算との二重管理を避ける方針と「通知のみであり課金上限ではない」前提を維持。                                                                                                    |
| `infra/app-stateful.yaml`（#249）  | `infra/ph/s3-web.template.yaml`                     | Phase 別の非公開・バージョニング有効・暗号化・TLS 必須・`Retain` 保護の画面オリジン S3 バケット。                                                                                                                                         |
| `infra/app-stateful.yaml`（#249）  | `infra/ph/dynamodb-table.template.yaml`             | Phase 別物理 1 テーブル（`eve-yomawari-prd-table` / `eve-yomawari-dev-table`）。PITR・削除保護・`Retain`・AWS 管理 KMS 暗号化を継承し、スキーマを第 4 節へ統一。                                                                          |
| `infra/app-stateful.yaml`（#249）  | `infra/ph/kms-session-token.template.yaml`          | セッションのリフレッシュトークン暗号化専用の対称 KMS 鍵（年次ローテーション・30 日削除猶予・`Retain`・同一アカウント IAM 委任の既定キーポリシー）。                                                                                       |
| #251（旧ドラフト・保留、未マージ） | `infra/ph/sqs-queue-fanout.template.yaml`           | **SQS / DLQ 設計のみ再利用候補**（標準キュー・保持 10 分・DLQ 14 日）。**WebSocket 接続用の別物理テーブル案は採らず破棄**する。                                                                                                           |

## 4. DynamoDB 物理 1 テーブル設計

- **テーブル構成**: Phase ごとに物理 1 テーブルのみを置く。
  - 本番: `eve-yomawari-prd-table`
  - 開発: `eve-yomawari-dev-table`
- **分離境界**: `prd` と `dev` のテーブルは完全に分離する。**Phase をまたぐ DynamoDB への読み書きは行わない。**
- **キーと属性**:
  - パーティションキー `pk`（文字列）、ソートキー `sk`（文字列）、TTL 属性 `ttl`（エポック秒）で集約や用途（セッション、設定、Ansiblex、WebSocket 接続など）を論理分離する。
  - セカンダリインデックスは必要なアクセスパターンに限り `gsi1`、`gsi2` …を設ける。
  - 集約キーの方針は [ADR 0009](../adr/0009-key-based-storage.md) を参照。WebSocket の接続項目は `pk = connection#<シャード 0〜7>`、`sk = <接続 ID>` を予定し、ログアウトでセッション単位の接続を引く GSI と、3 時間の TTL を設ける。現在のテーブルテンプレートにはこの GSI を先行作成しない。
- **保護設定**: 課金モードは `PAY_PER_REQUEST`、PITR 有効、`DeletionProtectionEnabled: true`、`DeletionPolicy: Retain` / `UpdateReplacePolicy: Retain`、AWS 管理キーによる暗号化（セッションのリフレッシュトークン用 KMS 鍵とは分離）を維持する。
- **互換性**: アプリの新旧 Version が同一テーブルを共有するため、データ構造の変更は後方互換を保つ。

## 5. スタック間連携と設定管理

- **更新頻度の分離**: `infra` の基盤スタックは必要時にだけ更新し、毎回のアプリリリースとは切り離す。
- **Outputs の受け渡し**:
  - CloudFormation の `Export` は使わない（スタック間の削除・更新ロックを避ける）。
  - アプリのデプロイ処理は、対象 `Phase` を明示して既存基盤スタックの必須 Outputs を読み取り、利用側のパラメータ・設定へ渡す。
  - 必須 Outputs が 1 つでも欠けている場合は、推測やフォールバックをせず即座に停止する。
- **SSM Parameter Store**:
  - 基盤スタックと独立して管理する設定向けに使用する。CloudFront 署名の秘密鍵は [ADR 0024](../adr/0024-cloud-auth.md) に従い SecureString に置く。EVE Client Secret とは保管先を分ける。
- **AWS Secrets Manager**:
  - EVE Client Secret は Phase 別に保管する。B1 の手動登録ではコンソールの「プレーンテキスト」を選び、JSON やバイナリではなく秘密値そのものを `SecretString` に保存する。API Lambda には同じ Phase の完全な ARN（自動生成サフィックス込み）だけを `EVE_SSO_CLIENT_SECRET_ARN` として渡し、秘密値自体は渡さない。
- **Phase ごとの非機密設定**:
  - 配信オリジン、EVE Client ID、対象 Phase 名などの非機密設定はコードへ焼き込まず、Phase ごとに明示的に渡す。

## 6. セキュリティ・認証・秘密情報・ガードレール

- **初回手動セットアップ**: 初回の GitHub OIDC プロバイダ・デプロイロールの作成、および EVE シークレットの登録は Taiga が手動で行う（B1 #178）。
- **CI 認証（OIDC）**:
  - GitHub Actions は OIDC による短期認証情報のみを使用する（長期アクセスキーは作らない）。
  - ロールの信頼ポリシーは `StringEquals` のみで、`token.actions.githubusercontent.com:aud` と `token.actions.githubusercontent.com:sub` を指定リポジトリ（`4moda/yomawari`）および対象 Phase（`dev` / `prd`）に厳密限定する。
- **秘密情報の非露出**:
  - 秘密値は CloudFormation Outputs、GitHub リポジトリ／設定画面、ビルド成果物、実行ログのいずれにも出力しない。
  - 秘密値は実行時に必要な Lambda だけが最小権限で取得する（例: `api` Lambda に対象 Phase の EVE Client Secret の取得権限だけを付与）。
- **ランタイムのガードレール（必須）**:
  - HTTP API・WebSocket API にスロットリング（Rate / Burst Limit）を設ける。
  - 各 Lambda 関数に予約同時実行上限（Reserved Concurrency）を設ける。
  - AWS Budgets の月次アラートを予実管理・異常検知として置く（通知のみであり課金上限ではないため、スロットリングと同時実行上限を併用する。B1 #178・B6 #183）。

## 7. API・WebSocket・CloudFront とアクセス境界

- **HTTP API（REST）**:
  - API Gateway HTTP API の `/api/{proxy+}` を Hono Lambda（`packages/server`）に接続する。
  - セッション認証とリクエスト検証は Hono アプリ側で行う（API Gateway Authorizer・Cognito・OpenAPI 変換スクリプトは使わない。[ADR 0028](../adr/0028-rest-api-defined-by-the-spec.md)）。
  - 既定の `execute-api` エンドポイントは無効とする。リージョンのカスタムドメインを使ってもオリジンには直接アクセスできるため、CloudFront のベーシック認証だけでは `dev` を保護できない。直接アクセスを拒否する手段を設計・検証してから公開する。スロットリングと予約同時実行上限は認証の代わりにしない。
- **WebSocket API**:
  - 接続・切断（`connect` Lambda）および配信（SQS → `fanout` Lambda）の基盤を Phase ごとに構成する。
  - `$connect` の SigV4 署名付き URL 方式はオーナー Taiga の試験 S1 で確認し、不成立時は短い期限の HMAC 署名付きチケットへ切り替える（既存のゲートを維持）。
- **CloudFront・証明書・DNS・dev 保護**:
  - Phase ごとに CloudFront 配信、OAC、DNS、`us-east-1` の ACM 証明書を整える。
  - `dev` 配信には CloudFront Functions によるベーシック認証を掛ける。
- **Feed 成果物へのアクセス境界（既存方針を維持）**:
  - [architecture.md](architecture.md) の通り、Map/Intel は `dev`・`prd` ともに **本番（`prd`）Feed の非公開 S3 成果物（`/killmails/*`）** を CloudFront OAC 経由で読み取る。このアクセス境界は変更しない。
  - Feed の S3 バケットポリシーは対象 CloudFront 配信 ARN に限定する。一方で DynamoDB は第 4 節の通り Phase ごとに完全分離する。

## 8. 基盤更新とアプリリリース（Canary・昇格・切り戻し・旧版整理）

- **基盤とアプリの分離**: 基盤スタック更新とアプリリリース（Lambda Version・Alias 切り替え、画面アセット配置）は別ワークフロー・別手順として扱う。
- **Canary と昇格（確定方針）**:
  - 同一 Lambda 関数の新 `Version` を作成し、`Alias` の重み付けで段階的に移行する。
  - **`dev`**: カナリアを **1 分観測** し、所定の確認を通過した場合に自動で 100% へ昇格する。
  - **`prd`**: **Taiga のみが 100% 昇格を承認** する。
- **切り替えと切り戻しの順序**:
  - 昇格は **API → 画面**（`assets/` を先、`index.html` を後）の順に行う。
  - 失敗時は **画面 → API** の順で旧版へ切り戻す（Alias の重みを旧 Version へ戻し、画面を前のタグから再配置）。
- **旧版整理と保護**:
  - 100% 切り替え後、古い Lambda Version を整理してコード容量上限の圧迫を防ぐ。
  - **直近 3 版および現在参照中の Version は削除対象から保護** する。
- **未決事項（現時点で未構築）**:
  - 自動ロールバックの発火条件（ヘルスチェック・エラー率の閾値など）は別途決定する。
  - 本番承認の具体的な実装方式（GitHub 非公開リポジトリのプラン制約により GitHub Environments の Required reviewers が使えない場合の代替方式を含む）は別途決定する。現時点で本番承認機構がリポジトリや GitHub 設定に組み込み済みである状態ではない。
- **リリース対象と版**: [ADR 0021](../adr/0021-blue-green-deploy.md) のタグを使う。main にマージしたときは変更されたサービスに snapshot タグを付け、共有コードの変更なら両方に付ける。版の文字列は成果物に入れ、API は `/api/health` に出す。

## 9. 実環境適用の前提

AWS 実環境への適用と GitHub Environment の変更はソース整備と切り離し、別の承認・権限で進める。進捗は [GitHub のマイルストーン](https://github.com/4moda/yomawari/milestones) と各 Issue で確認する。

- 初回の OIDC・ロール・EVE シークレット・予算は [B1 / #178](https://github.com/4moda/yomawari/issues/178)。WebSocket の署名方式は Taiga が [S1](../adr/0023-websocket-realtime.md#確かめたことと確かめていないこと) で確認する。
- [S2 / #208](https://github.com/4moda/yomawari/issues/208) の 7 日間の R2Z2 送信元 IP 検証は、B4 の Feed ランタイム導入前のゲートとする。
- 適用する場合は既存・旧スタックと保持された資源を確認し、承認された変更セットを `cmn` → `dev` → `prd` の順に適用する。具体的な確認手順は [インフラ運用手順](../../infra/README.md) に従う。

## CloudFormation release ownership (2026-12-18)

Lambda Version is managed by `infra/ph/lambda-version-api.template.yaml`, one
immutable release stack per Phase and release. The Function and its LogGroup stay
in the existing Function stack. `infra/ph/lambda-alias-api.template.yaml` owns the stable Alias
and its weighted routing too, rather than direct PublishVersion/UpdateAlias calls.
Wait for Function updates and serialize releases; CodeSha256 checks the ZIP only,
not configuration. Keep the newest three versions and all alias-referenced versions
before deleting eligible release stacks. Release orchestration, approval and rollback
execution remain unimplemented; no AWS resources have been applied.
