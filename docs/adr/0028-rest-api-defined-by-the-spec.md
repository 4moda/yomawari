# 0028 REST API は HTTP API で 1 つの Hono Lambda にプロキシし、仕様書と Hono の 1 対 1 を CI で守る

- 状態: 案（2026-12-15、イシュー #172、#179、#182）

## 背景

すべての `/api/*` を 1 つの Hono Lambda で処理する構成において、OpenAPI から API Gateway REST API の全パス定義を自前スクリプトで加工して生成する仕組みは保守コストが高く、料金も HTTP API より割高になる。一方で、仕様書（[openapi.yaml](../cloud/openapi.yaml)）と Hono のルーティングがずれない仕組みは必要である。

## 決定

- **API Gateway は HTTP API を使い、`/api/{proxy+}` 1 本で Hono の 1 つの Lambda にプロキシする。** ルーティング、セッション認証、リクエスト検証は Hono 側で行う。
- OpenAPI から API Gateway 定義を生成するスクリプト（`build-gateway-spec.mjs`）や `x-api-key` は使わない。攻撃・課金暴走への防御は、HTTP API ステージの**スロットリング**（Rate / Burst Limit）、Lambda の**同時実行上限**、**AWS Budgets アラート**で担保する。
- 仕様書は 3 つ（`openapi.yaml`: `/api/` の REST、`openapi-files.yaml`: `/killmails/v1/**`、`asyncapi.yaml`: メッセージ）。OpenAPI は 3.0.3 で書く。

## 仕様書と Hono を 1 対 1 にする

- ルーティングの表は、**アプリと CI 検査が同じ定義を参照する**。表は 2 つ: `apps/server/src/handler/api.routes.ts`（`openapi.yaml` と対）と `killmail-files.routes.ts`（`openapi-files.yaml` と対。R4 で作成）。各行はメソッド、パス（Hono の `:id` 形式）、返しうる状態コードの一覧（`responses`）を持つ。
- 仕様書の印:
  - `x-planned`: 未実装の操作（検査から除外）
  - `x-legacy: <手順>`: その手順で削除予定の現行操作（今のパスのまま残し、メソッド・パスだけ検査に含め、状態コード比較は対象外）
  - `x-cloud-only`: クラウドにのみ存在する状態コード（例: `openapi-files.yaml` の 403。ローカル検査から除外）
- CI 検査（[R1 の Issue #186](https://github.com/4moda/yomawari/issues/186) の R1b〜R1d で段階導入）:
  1. 【R1b】`openapi.yaml` の全パスが `/api/` で始まること。
  2. 【R1c】表のすべての行（`:id` を `{id}` に正規化）と仕様書の操作が、メソッド・パスで両方向に 1 対 1 であること。
  3. 【R1d】行の `responses` と仕様書の `responses` の状態コードが一致すること（ゲートウェイ固有の 429 などは対象外）。
  4. 【R1d】ハンドラの spec で実際に返した状態コードが、行の `responses` に含まれていること。
- ファイルの認証応答: ローカル server はセッションなしを **401**、クラウドは署名付き Cookie なしを CloudFront が **403**（`x-cloud-only`）で返す。

## 結果

- API Gateway のテンプレートは `/api/{proxy+}` 1 本で極めて簡潔になり、OpenAPI の AWS 拡張加工や事前検証（旧 S4）が不要になる。
- 仕様書と Hono の実装がずれた場合は CI が止めるため、ドキュメントの陳腐化を防げる。
- 1 つの Lambda に全操作をつなぐため、操作ごとの Lambda 分割や細粒度の権限分離は行わない。
