# 0028 REST API Gateway は仕様書から作り、1つの Hono Lambda につなぐ

- 状態: 案（2026-12-15、イシュー #172、#179、#182。OpenAPI 3.0 と、仕様書を元にすることは利用者が決定。作り方は案）

## 背景

REST API の仕様書（[openapi.yaml](../cloud/openapi.yaml)）と、API Gateway の定義と、server のルーティングが別々に保守されると、ずれる。API Gateway は OpenAPI の 2.0 と 3.0 を読み込める（公式の文書。3.1 は挙げられていない）。

## 決定

- **仕様書は OpenAPI 3.0.3** で書く（`nullable`、`enum`、`example`）。3.1 の書き方（型の配列、`const`、`examples`）は使わない。AsyncAPI は変えない。
- **API Gateway の REST API は、仕様書から作る。** CloudFormation の `AWS::ApiGateway::RestApi` の `Body`（または `BodyS3Location`）に、仕様書から作った定義を渡す。どの操作も、**Hono の1つの Lambda**に、Lambda プロキシ統合（`aws_proxy`）でつなぐ。Hono がルーティング、認証、本文の検査を行う。
- **仕様書には AWS 固有のものを書かない。** `x-amazon-apigateway-*` は、仕様書を読み込み用に変える小さな手順（`scripts/build-gateway-spec.mjs`。B2 で書く）が足す。手順は仕様書と、AWS 側の設定（統合の定型、検証の種類、API キー）を入れて、読み込み用の定義を出す。
  - 統合: 全操作に `x-amazon-apigateway-integration`（`type: aws_proxy`、`httpMethod: POST`、`uri` は Lambda の **Version の ARN**）。
  - API キー: 全操作に `security: [api_key]` を足し、`securitySchemes` を `api_key`（ヘッダー `x-api-key`）だけにする。仕様書の `session`（Cookie）は外す。API Gateway は、`securitySchemes` の型が `apiKey` のものだけを扱い、ルートの `security` は使わないので、操作ごとに足す。
  - 要求の検査: `x-amazon-apigateway-request-validators` に、パラメーターだけを検査するもの（`validateRequestParameters`）を置き、操作に付ける。本文の検査は Hono が行う（API Gateway のモデルは JSON Schema draft 4 で、`$ref` を使う `allOf` に制限があるため、本文のスキーマは渡さない）。
  - 渡さないもの: `components/schemas`、`requestBody`、`responses` の `content`、`x-group` などの `x-` の印、`example`、`deprecated`。プロキシ統合では要らず、読み込みで警告や非対応になりうるため。
  - 渡す範囲: パスが `/api/` で始まる操作だけ。`/killmails/*` は S3 から返す。
- 流量の制限と API キーの使用量プランは、仕様書ではなく CloudFormation の `Stage` の `MethodSettings` と `UsagePlan` に書く。
- `AWS::Include` と `Fn::Transform` は、1つの断片を差し込むだけなので、全操作に同じものを足す用途には合わない。そのため、小さな手順で作る。OpenAPI Overlay を適用する既存のツールで同じことができるなら、そちらに替えてよい（未確認）。
- **版と枠（live と staged）:**
  - `RestApi` は、本文に Version の ARN が入るので、リリースのスタックに置く（API の ID は変わらない。本文の更新は中断なしの更新）。リリースごとに本文が変わる。
  - その後、`Deployment`（リリースのハッシュを論理 ID に入れ、`Retain`）を作る。Deployment は、その時の本文のスナップショットなので、前の Deployment（`live` が指す）の統合は変わらない。
  - `Stage` は切り替えのスタックに置く。`live` と `staged` が、それぞれ Deployment の ID を指し、ステージ変数 `slot` を持つ。切り替えは、`live` の Deployment の ID を替える。
  - Lambda の呼び出しの権限は、Version ごとに付ける（`SourceArn` は API の全ステージ）。

## 仕様書と Hono を1対1にする

- ルーティングの表は、**アプリと検査が同じものを使う**: `apps/server/src/handler/api.routes.ts` の表を、Hono の登録（`http.handler.ts`）と検査の両方が読む。表の各行は、メソッド、パス（Hono の `:id` 形式）、返しうる状態コードの一覧（`responses`）を持つ。
- **R1a で、次を両方向で確かめる検査を足す**（`yarn check` に入り、マージの条件）:
  1. 表のすべての行（メソッドとパスの `:id` を `{id}` にならしたもの）に、仕様書の操作がある。
  2. 仕様書のすべての操作に、表の行がある（`x-planned` の操作は、その手順が入るまで除く）。
  3. 行の `responses` と、仕様書の操作の `responses` のキーが等しい（API Gateway と CloudFront が返す 429 などは、仕様書に書かず、この比較から外す）。
  4. 既存のハンドラの spec で、返った状態コードが、行の `responses` に入っている（spec の補助関数が記録する）。
- 検査 1〜3 は、仕様書の YAML と表だけを読むので、コード生成は要らない。ローカルの server が `/killmails/*` を返すルートも、表に入れ、仕様書に書く。

## 確かめたことと、確かめていないこと

公式の文書で確かめたこと:
- API Gateway は OpenAPI 2.0 と 3.0 を読み込める。`failonwarnings` が偽（既定）なら、警告があっても続ける。
- 対応しない: `nullable`、`example`、`default`、`readOnly`、`deprecated`（消える）、`discriminator`、別のファイルへの `$ref`、`int32` と `int64`、`oneOf` などで同じスキーマ内の定義を `$ref` すること。入力パラメーターで使えるのは `name`、`in`、`required`、`type`、`description` だけ。`securitySchemes` の型は `apiKey` だけ。ルートの `security` は使わない。パスの区切りは1つの `{名前}` だけ。
- `RestApi` は `Body` と `BodyS3Location`（JSON か YAML）を受ける。`Mode` と `FailOnWarnings` がある。

**確かめていないこと:** 知らない `x-` の項目（`x-group`、`x-domain`、`x-planned`）を読み込みで無視するか、警告にするか。`nullable` などを渡さないで済むか（手順が外す前提）。API キーの `securitySchemes` に Cookie の `apiKey` を残すとどうなるか（外す前提）。API Gateway の読み込みの大きさの上限。CORS と `OPTIONS` の扱い（同じオリジンなので CORS は要らない前提）。`aws cloudformation package` が `RestApi` の `Body` の手元のファイルを S3 に上げて `BodyS3Location` にするか。これらは、B2 の前に**試験 S4** で確かめる（[refactoring-plan.md](../cloud/refactoring-plan.md#先に確かめること)）。

## 結果

- 仕様書を直せば、API Gateway の定義も変わる。仕様書と Hono がずれると、CI が止める。
- 1つの Lambda に全部をつなぐので、操作ごとの Lambda の分割や権限の分離はしない。
- API Gateway の統合の定型は、手順に1か所だけある。
