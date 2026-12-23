# 0028 REST API 仕様書と Hono の 1 対 1 を CI で守る

- 状態: 採用（2026-12-15、イシュー #172、#179、#182）

## 背景

すべての `/api/*` を Hono が扱う。仕様書（[openapi.yaml](../cloud/openapi.yaml)）と Hono のルーティングがずれない仕組みが必要である。

## 決定

- ルーティング、セッション認証、リクエスト検証は Hono 側で行う。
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
- ファイルの認証応答: ローカル server はセッションなしを **401**、クラウドは署名付き Cookie なしを **403**（`x-cloud-only`）で返す。

## 結果

- 仕様書と Hono の実装がずれた場合は CI が止めるため、ドキュメントの陳腐化を防げる。
