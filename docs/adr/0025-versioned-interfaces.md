# 0025 REST、WebSocket、ファイル、通知に版を付ける

- 状態: 決定（2026-12-15、利用者。REST のパスに版を付ける）。細かい決まりは案（イシュー #172）

## 背景

画面、server、Feed は別々の時に切り替わる。開いたままのタブは古い画面のまま動き、戻す時は新しい画面と古い server が出会う。

## 決定

- REST は `/api/v1/...`。`/api/auth/login`、`/api/auth/callback`、`/api/health` には付けない。
- WebSocket と SNS のメッセージ（`v`）、S3 のファイル（`/killmails/v1/...`）にも版を付ける。版は種類ごとに上げる。
- 壊す変更の定義、新旧の組み合わせの保証、次の版への移り方は、仕様書の説明に書く（[openapi.yaml](../cloud/openapi.yaml)、[openapi-files.yaml](../cloud/openapi-files.yaml) の `info.description`、[asyncapi.yaml](../cloud/asyncapi.yaml) の `info.description`）。ここには書き写さない。
- 互換の約束は本番の最初のリリースから。

## 理由と結果

- ログインの2つのパスを版の外に置くと、版を上げても CCP のアプリの戻り先を変えずに済む。
- `/api/health` は、監視が版を知らずに使う。
- 古い版は、戻す可能性と開いたタブがなくなるまで残すので、その間は両方を保守する。
- パスの定数は `packages/shared` にあるので、付ける作業は小さい（R1a）。
