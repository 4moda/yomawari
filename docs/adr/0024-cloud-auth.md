# 0024 全体をログイン必須にし、ファイルは署名付き Cookie で守る

- 状態: 案（2026-12-15、イシュー #172。ログイン必須は手元も含めて利用者が決定）。[0010](0010-eve-sso-and-sessions.md) と [0009](0009-key-based-storage.md) に足す

## 決定

- サービス全体で EVE のログインを必須にする。**手元も同じ**で、テストは偽の SSO を使う。例外は、ログインの入口、`/api/health`、画面の静的ファイル、後で作る紹介ページ。
- REST はセッションの Cookie をアプリのミドルウェアで確かめる（authorizer と Cognito は使わない）。
- `/killmails/*` は、**クラウドだけ**、CloudFront の署名付き Cookie（1日。セッションの期限を超えない）で守る。`POST /api/v1/file-grants`（`openapi.yaml` の `x-cloud-only`）が出し、ログアウトで消す。手元には許可の手順がなく、server がファイルの要求ごとにセッションを確かめる（なければ 401。クラウドで Cookie がなければ CloudFront が 403）。web は小さなポートを通し、手元の実装は何もしない。
- EVE のトークンは server にだけ置き、リフレッシュトークンは KMS で暗号化して DynamoDB に置く。
- 秘密の値は SSM Parameter Store の SecureString。
- EVE の開発者アプリは配信ごと（dev、dev staged、prod、prod staged）に分ける。
- **0009 に足す:** 保存に、条件付きの put（版が変わっていなければ書く）と、持ち主ごとの一覧（WebSocket の接続）を認める。複数の Lambda が同じセッションを同時に更新すると、CCP がリフレッシュトークンを入れ替えるため、古いトークンで上書きしうる。`invalid_grant` の時は、読み直して別のトークンがあれば、それを使う。
- **R2 の後は、手元も EVE SSO の設定（CCP のアプリの ID）が要る。** CCP のアプリを持たない人は、「SSO の設定がありません」の画面まで（`GET /api/v1/sessions/current` は `loginAvailable: false` を返す）。テストは偽の SSO で動く。

## 理由と結果

- 署名付き Cookie は取り消せないので、写し取られると最長1日使える。中身は公開のキルメールの情報だけなので受け入れる。
- ログインの前にできることが減る（今は地図やキルを見られる）。
