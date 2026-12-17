# 0024 全体をログイン必須にし、ファイルは署名付き Cookie で守る

- 状態: 案（2026-12-15、イシュー #172。ログイン必須はローカルも含めて利用者が決定）。[0010](0010-eve-sso-and-sessions.md) と [0009](0009-key-based-storage.md) に追記する

## 決定

- サービス全体で EVE SSO ログインを必須にする。**ローカルも同じ**とし、テストは偽の SSO を使う。例外はログイン入口（`/api/auth/login`・`/api/auth/callback`）、`GET`/`DELETE /api/v1/sessions/current`、`/api/health`、画面の静的ファイル、紹介ページのみ。
- REST（HTTP API）はセッション Cookie を Hono のミドルウェアで検証する（authorizer と Cognito は使わない）。
- `/killmails/*` は、**クラウドのみ** CloudFront の署名付き Cookie（1 日。セッションの期限を超えない）で守る。**ログイン callback と `GET /api/v1/sessions/current` の応答で発行・更新**し、ログアウトで削除する（専用の `file-grants` エンドポイントは作らない）。ローカルでは server がファイル要求ごとにセッションを検証する（未ログインは 401。クラウドで Cookie なしは CloudFront が 403）。
- EVE のトークンは server 内にのみ保持し、リフレッシュトークンは KMS で暗号化して DynamoDB に保存する。
- EVE Client Secret は [インフラ設計方針](../cloud/infrastructure-design.md) に従い、Phase 別に AWS Secrets Manager に置く。CloudFront 署名の秘密鍵は SSM Parameter Store の SecureString に置く。
- EVE の開発者アプリは配信ごと（`dev` と `prod` の 2 つ。ローカルは既存アプリ）に分ける。
- **0009 に追記:** 保存ポートに、条件付き put（版が変わっていなければ書く）と、持ち主ごとの一覧（WebSocket 接続管理）を認める。複数 Lambda が同じセッションを同時に更新してリフレッシュトークンが入れ替わる競合に備え、`invalid_grant` 時は読み直して新しいトークンがあれば 1 回だけ取り直す。読み直しても同じトークンのままのときは、入れ替えに成功して保存待ちの別インスタンスを競合で落とさないよう保存からは消さず、そのインスタンス内で拒否されたセッションの版と期限を上限付きで覚えて再試行を抑える（生トークンは持たず期限切れは除く。コールドスタート、上限による追い出し、または新しい版への更新時は CCP を再確認することがある）。
- **ESI の永続キャッシュは初期には作らない**（Lambda のウォームメモリキャッシュとブラウザキャッシュのみ）。
- **R2 以降、ローカルでも EVE SSO の設定（CCP アプリの ID）が必要になる。** 設定がない場合は「SSO の設定がありません」画面を表示する（`GET /api/v1/sessions/current` は `loginAvailable: false` を返す）。

## 理由と結果

- 署名付き Cookie と WebSocket URL の発行を `GET /api/v1/sessions/current` に統一したことで、起動時・再接続時・403 復帰時のフローが一本化され、`x-cloud-only` の専用エンドポイントも不要になる。
- 署名付き Cookie は途中失効できないため漏洩時は最長 1 日有効だが、対象は公開キルメール情報のみのため許容する。
- ログイン前に閲覧できる範囲は減る（R2 で適用）。
