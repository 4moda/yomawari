# 0010 EVE SSO のログインとサーバーのセッション

- 状態: 決定（2026-12-07）。11a-1 で決め、11a-2（サーバー）と 11a-3（web）で作る。クラウドで足すことは [0024](0024-cloud-auth.md)
- 現在: 全体がログイン必須になり（[0024](0024-cloud-auth.md)）、セッションの確認とログアウトは `GET`・`DELETE /api/v1/sessions/current`（[openapi.yaml](../cloud/openapi.yaml)）。

## 決定

### SSO

- CCP に登録した Web アプリとして、OAuth 2.0 の認可コード方式でログインする。Client Secret（Basic の認証）に加えて PKCE（S256）も使う。
  - CCP の[文書](https://developers.eveonline.com/docs/services/sso/#authorization-code)は、Web アプリには Basic を、ネイティブのアプリには Basic の代わりに PKCE を示し、両方を一緒に使うことは書いていない。2026-12-07 の本物のログインで、両方を一緒に使っても通ることを確かめた（CCP が断るようになったら、Basic を残して PKCE を外す）。
- CCP の古い文書「Refreshing access tokens」は、スコープを求めたときにだけリフレッシュトークンを返すと書いている。しかし 2026-12-07 の本物のログインでは、スコープを付けない（`scope` の引数のない）ログインが通り、リフレッシュトークンも返った（ログに `scopes: none, refresh token: yes`）。文書のとおり返らないこともありうるので、セッションのリフレッシュトークンは、ないこともある形のままにする。あればログアウトで取り消し、なければ取り消さない。
- 設定は環境変数から読む。手元では、git に入らない `apps/server/.env` を `main.ts` が Node の組み込みの `process.loadEnvFile` で読み（ファイルがあるときだけ。先に設定された変数が勝つ。`YOMAWARI_NO_ENV_FILE=1` で読まない。E2E は専用の起動入口で偽の SSO を使う）、値のない `apps/server/.env.example` をコミットする。`tsx` で起動しても読めることを確かめた。名前は、この PC のほかの道具と重ならないよう `EVE_SSO_` で始める。

  | 名前 | 中身 |
  |---|---|
  | `EVE_SSO_CLIENT_ID`、`EVE_SSO_CLIENT_SECRET` | CCP のアプリの値。秘密はリポジトリに入れない |
  | `EVE_SSO_CALLBACK_URL` | 既定は `http://localhost:5173/api/auth/callback`（Vite の proxy を通り、Cookie が画面と同じオリジンになる）。コールバックの URL は、いつも web のオリジンの上に置く（Cookie を web のものにするため）。CCP のアプリにも同じ URL を登録する |

- ESI のスコープは設定にせず、コードに持つ（2026-12-13 に `EVE_SSO_SCOPES` をやめた。`.env` に残った行は読まない）。何が要るかはアプリが知っていて、設定に書き漏らすと機能が黙って欠けるため。各機能が、自分のポートの隣にスコープの定数を置き、`composition-root.ts` の `ESI_SCOPES` にまとめて、ログインでいつも全部を求める。使うスコープだけを入れる。例外として、作る予定の機能（イシュー #76、#48）の5つは、入り直しを1回で済ませるために先に求める（2026-12-14、利用者の判断）。CCP のアプリへの登録は今も要る（登録のないスコープがあると、ログインは `invalid_scope` で失敗する。一覧は README）。スコープが少ないときに作ったセッションはそのまま使え、足りない機能だけが使えない（ログインし直すと足りる）。
- ID か Secret がなくてもサーバーは起動する。そのとき、ログインの API は 503（`unavailable`、「SSO not configured」）を返し、web はログイン画面に設定が必要なことを表示する。ローカルを含む公開範囲は [0024](0024-cloud-auth.md) のとおり。
- ログインが終わると、サーバーのログに、キャラクターの ID、許されたスコープ、リフレッシュトークンの有無を1行書く（トークンそのものは書かない）。失敗したら理由を1行書く（利用者が断ったときは、CCP の `error` を、英小文字と `_` だけのときに添える）。セッションの保存に失敗しても、`/?login=failed` へ戻す。
- 外への HTTP は `fetch` で、User-Agent は `yomawari`、トークンと取り消しの要求は 10 秒で打ち切る。SSO の JSON は infrastructure で zod で確かめる。断られたときは、CCP の `error`（`invalid_grant` など）だけをログに書く。

### API（handler の層だけが HTTP を知る）

| API | すること |
|---|---|
| `GET /api/auth/login` | `state` と PKCE の `code_verifier` を作り、短い Cookie に入れて、`https://login.eveonline.com/v2/oauth/authorize` へ 302 で送る |
| `GET /api/auth/callback` | `state` を Cookie と比べ、`https://login.eveonline.com/v2/oauth/token` で code を交換し、アクセストークン（JWT）を確かめて、セッションを作る。終わったら web の `/` へ、失敗したら `/?login=failed` へ 302 で送る |
| `POST /api/auth/logout` | セッションを消し、リフレッシュトークンを `https://login.eveonline.com/v2/oauth/revoke` で取り消す（失敗してもログに書くだけで、ログアウトは終える。URL、form の `token_type_hint=refresh_token` と `token`、Basic の認証は、2026-12-07 に CCP の文書「Revoking refresh tokens」で確かめた。CCP は、正しくないトークンにも 200 を返す）。Cookie を消す |
| `GET /api/auth/me` | 200 で `{ loginAvailable, session: { characterId, characterName, scopes, createdAt, expiresAt } \| null }`。ログインしていないことはエラーにしない。ログアウトは 204 で本文なし |

### web の見出し（11a-3）

- 見出しの右の端に、ログインしていなければ「Log in with EVE Online」のリンク（`/api/auth/login` へのただのリンク。文字のボタン。2026-12-24 からは、CCP の[案内](https://developers.eveonline.com/docs/services/sso/#log-in-with-eve-online-buttons)に従い、ログイン画面で公式の黒い画像のボタンを使う。画像はこちらのサイトに置く）、ログインしていればキャラクターの顔（`https://images.evetech.net/characters/<id>/portrait?size=32`、名前が隣にあるので `alt` は空）と名前と「Log out」のボタンを出す。ログアウトは `POST /api/auth/logout` で、答え（`me` と同じ形）をそのまま新しい状態にする（聞き直さない）。待つ間はボタンを押せなくし、終わったらフォーカスをログインのリンクへ移す。ログアウトが失敗したら（エラーの答え、またはつながらない）、セッションが残っているかもしれないので、表示はそのままにし、「Could not log out. Try again.」の知らせを出し、フォーカスをボタンへ戻す（もう一度押せる）。
- 読み込み中、`me` の失敗、ログインが使えないときは何も出さない。どの状態でも高さは同じで、見出しは動かない。
- `/?login=failed` で開いたら、短い知らせ（閉じられる）を出し、アドレスからそのパラメーターを消す（再読み込みで二度出さない）。知らせは見出しの中に置き、見出しのすぐ下に浮かせる（見出しが折り返しても重ならず、ほかは動かない）。一度に出す知らせは1つで、閉じたらフォーカスをページの題（`h1`）へ移す。

### トークンの確かめ

- JWT は `jose` で確かめる（自前の暗号は書かない）。鍵は `https://login.eveonline.com/oauth/jwks`（`createRemoteJWKSet` で取ってためておく）、アルゴリズムは RS256 と ES256（CCP は ES256 に移ると告げている。[CCP の文書](https://developers.eveonline.com/docs/services/sso/#validating-jwt-tokens)）。
- `iss` は `https://login.eveonline.com`、`login.eveonline.com`、`https://login.eveonline.com/` のどれか（CCP の文書に出てくる形を全部受ける）、`aud` は `EVE Online` と Client ID を含む、`exp` は過ぎていない。
- `sub` の `CHARACTER:EVE:<ID>` から *CharacterId* を、`name` から名前を、`scp`（文字列か配列か、なし）からスコープを取る（重なりは1つにする）。形が違えば、またはセッションの決まりに合わなければ、ログインを失敗にする。

### セッションと Cookie

| Cookie | 中身 | 属性 |
|---|---|---|
| `yomawari_login` | ログインの途中の `state` と `code_verifier` | HttpOnly、SameSite=Lax、Path=`/api/auth`、10 分。コールバックで消す |
| `yomawari_session` | セッションの秘密（32 バイトの乱数） | HttpOnly、SameSite=Lax、Path=`/`、30 日 |

- どちらも、コールバックの URL が https なら Secure を付け、名前に `__Host-` を前に付ける（ほかのサブドメインから上書きされないように）。
- localhost の Cookie は、ポートを区別しないので、同じ PC のほかのサーバーにも見える。手元で動かす間は許す。
- ログインの途中の値はサーバーに保存しない（ログインしていない人の書き込みをなくすため）。`state` は Cookie とクエリが同じことで、ブラウザーに結び付ける。Cookie に署名はしない。HttpOnly で、`code_verifier` は CCP からの code と組み合わせないと使えないため。
- 2つのタブで続けてログインを始めると、後のタブが `yomawari_login` を上書きし、先のタブのコールバックは失敗する。やり直せばよいので許す。
- セッションの固定を防ぐため、コールバックはいつも新しい乱数の秘密でセッションを作る。セッションの Cookie が付いてきたら、その古い記録を消す。
- `me` などでセッションを読んで期限が過ぎていたら、その記録を消し、Cookie も消す。
- セッションの ID は、Cookie の秘密の SHA-256（16 進）。保存されたデータが漏れても、そのまま Cookie には使えない。
- セッションの記録（[ADR 0009](0009-key-based-storage.md) のリポジトリ）は、*CharacterId*、名前、リフレッシュトークン（ないこともある）、スコープ、作った時刻、期限を持つ。リフレッシュトークンは web に渡さない。アクセストークンは持たない（ESI を呼ぶステップ 12 から、リフレッシュトークンで取る）。
- 期限はログインから 30 日で、延ばさない。
- GET・HEAD・OPTIONS 以外の要求（ログアウトの DELETE、JSON の POST など）は、`Content-Type` によらず、`Origin` が web のオリジンと違うか、`Sec-Fetch-Site` が `cross-site` なら、handler が 403（`forbidden`）で断る。localhost ではポートが違っても同じサイトなので、SameSite=Lax だけでは足りない。Hono の `csrf()` は、フォームの形の `Content-Type` しか見ないので使わない。CORS は足さない。
- クラウドの更新系 API は `Origin` を必須とし、欠落・`null`・完全一致しない値は断る。ローカルだけは curl などのため `Origin` の省略を認める（個別に同一オリジンを必須とした操作は除く）。この追加の必須判定は、各 Composition Root が `OriginRequirement` の実装（クラウドは `RequiredOrigin`、ローカルは何もしない `NoOriginRequirement`）を注入する。オリジン不一致・cross-site の共通チェックはどちらでも残す。GET の SSO コールバックは対象外で、既存の `state` と PKCE で守る。
- 認証の答え（login・callback・me・logout）には `Cache-Control: no-store` を付ける。
- ステップ 12 への注意: CCP はリフレッシュトークンを使うたびに新しいものに替えることがある。同じセッションで2つの要求が同時に取り直すと、片方が古いトークンを使って失敗しうるので、取り直しは1つずつにする。

## 理由

- Cookie と SameSite=Lax のセッションなら、web はトークンを持たず、XSS でトークンを盗まれない。
- PKCE は、Secret があっても code の横取りを防ぐ（OAuth 2.0 の今の勧め）。
- ログインの途中の値を Cookie に置くのは、arctic などの定評のある例と同じで、保存の掃除が要らない。
