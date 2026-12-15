# 0024 全体をログイン必須にし、ファイルは署名付き Cookie で守る

- 状態: 案（2026-12-15、イシュー #172。利用者のレビュー待ち）。[0010](0010-eve-sso-and-sessions.md) と [0009](0009-key-based-storage.md) に足す

## 決定

- サービス全体で EVE のログインを必須にする。例外は、ログインの入口、`me`、ログアウト、`/api/health`、画面の静的ファイル、後で作る紹介ページ。
- REST はセッションの Cookie をアプリのミドルウェアで確かめる（authorizer と Cognito は使わない）。
- `/kills/*` は CloudFront の署名付き Cookie（1日。セッションの期限を超えない）。`POST /api/v1/files/cookies` が出し、ログアウトで消す。手元は server がセッションを確かめる。
- EVE のトークンは server にだけ置き、リフレッシュトークンは KMS で暗号化して DynamoDB に置く。
- 秘密の値は SSM Parameter Store の SecureString。
- EVE の開発者アプリは配信ごと（dev、dev green、prod、prod green）に分ける。
- **0009 に足す:** 保存に、条件付きの put（版が変わっていなければ書く）と、持ち主ごとの一覧（WebSocket の接続）を認める。複数の Lambda が同じセッションを同時に更新すると、CCP がリフレッシュトークンを入れ替えるため、古いトークンで上書きしうる。`invalid_grant` の時は、読み直して別のトークンがあれば、それを使う。

## 理由と結果

- 署名付き Cookie は取り消せないので、写し取られると最長1日使える。中身は公開のキルの情報だけなので受け入れる。
- ログインの前にできることが減る（今は地図やキルを見られる）。
- 手元もログイン必須にするかは未定（[refactoring-plan.md](../cloud/refactoring-plan.md) の R2。提案は必須にそろえ、E2E は偽の SSO を使う）。
