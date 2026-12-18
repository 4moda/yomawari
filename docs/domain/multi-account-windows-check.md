# 複数キャラ対応の Windows 動作確認

[Issue #32](https://github.com/4moda/yomawari/issues/32) のローカルプレビューを、TAIGA-HOME の Windows で画面を出して確認する手順。通常アプリを起動する手順ではない。

Node 26.14.0（mise）、フックでインストール済みの依存、Playwright の Chromium が必要。最新の `origin/main` から作った検証用 worktree のルートで、以下を PowerShell に貼り付ける。既定の自動確認では API は `127.0.0.1:3185`、Web は `localhost:4285` を使う。使用中なら既存のプロセスを止めず、別の空きポートへ環境変数と事前チェックの両方を変える。

## 自動確認・手動プレビューの起動

先頭の `$mode` を変更する。`checks` は自動確認2件、`manual` は操作できる検証ウィンドウ、`smoke` は同じウィンドウを自動で操作して終了する確認。すべて模擬 SSO / ESI とメモリ内 SQLite を使う。

```powershell
& {
  $mode = 'checks' # checks / manual / smoke
  if ($mode -notin @('checks', 'manual', 'smoke')) { throw 'Unknown check mode.' }
  $apiPort, $webPort = if ($mode -eq 'checks') { 3185, 4285 } else { 3189, 4289 }
  $settings = @{
    PATH = 'B:\tools\mise\installs\node\26.14.0;' +
      (($env:PATH -split ';' | Where-Object { $_ -notlike 'C:\Program Files\nodejs*' }) -join ';')
    YOMAWARI_NO_ENV_FILE = '1'
    YOMAWARI_E2E_OFFLINE = '1'
    YOMAWARI_E2E_ACCOUNT_SWITCH = '1'
    YOMAWARI_E2E_ACCOUNT_STATIC_UNIVERSE = '1'
    YOMAWARI_E2E_ACCOUNT_ROSTER = '0'
    YOMAWARI_E2E_ACCOUNT_PREFERENCES = '0'
    YOMAWARI_E2E_ACCOUNT_LATEST_SNAPSHOT = '0'
    YOMAWARI_E2E_ACCOUNT_DEMO = $mode
    YOMAWARI_E2E_API_PORT = [string]$apiPort
    YOMAWARI_E2E_WEB_PORT = [string]$webPort
  }
  if (Get-NetTCPConnection -LocalPort $apiPort,$webPort -State Listen -ErrorAction SilentlyContinue) {
    throw "API port $apiPort or web port $webPort is already in use."
  }

  $before = @{}
  foreach ($name in $settings.Keys) {
    $before[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
  }
  try {
    foreach ($name in $settings.Keys) {
      Set-Item -LiteralPath "Env:\$name" -Value $settings[$name]
    }
    if ((mise exec -- node --version) -ne 'v26.14.0') { throw 'Node 26.14.0 is required.' }

    if ($mode -ne 'checks') {
      $env:YOMAWARI_E2E_ACCOUNT_PREFERENCES = '1'
      mise exec -- yarn e2e --grep 'offline account interactive verification' --headed --workers=1
      if ($LASTEXITCODE -ne 0) { throw 'Offline account verification ended with an error.' }
      return
    }

    mise exec -- yarn e2e --grep 'uses the real static universe' --headed --workers=1
    if ($LASTEXITCODE -ne 0) { throw 'Static universe check failed.' }

    $env:YOMAWARI_E2E_ACCOUNT_PREFERENCES = '1'
    mise exec -- yarn e2e --grep 'shares only the saved preference' --headed --workers=1
    if ($LASTEXITCODE -ne 0) { throw 'Settings/Ansiblex check failed.' }
  } finally {
    foreach ($name in $settings.Keys) {
      if ($null -eq $before[$name]) {
        Remove-Item -LiteralPath "Env:\$name" -ErrorAction SilentlyContinue
      } else {
        Set-Item -LiteralPath "Env:\$name" -Value $before[$name]
      }
    }
  }
}
```

## 自動確認で見ること

結果は各実行で `1 passed`、計2件。

1. 実ファイル `/data/universe.json` の地図上で、模擬 SSO で追加した2キャラを切り替える。Jita → Amarr → Jita とマーカーが移り、古い位置の遅延応答や取得失敗時には誤ったマーカーが残らない。Feed は表示しない。
2. 地図モードのまま設定と Ansiblex も有効にする。片方で保存した設定はもう片方でも見え、Ansiblex は同期したキャラにだけ表示される。

Chromium は自動で操作し、起動した検証サーバーと一時ブラウザーはテスト終了時に Playwright が閉じる。SQLite のデータはメモリ内だけに保存し、環境変数は上のコマンドが元に戻す。Playwright のブラウザーは外部 HTTP を遮断し、模擬 SSO / ESI とテストサーバーの外部 `fetch` 遮断を使う。クラウド環境・本物の EVE には接続せず、`.env` も読み込まない。遮断はテスト内に限るため、**検証中の URL を普段のブラウザーでは開かない**。

## 手動で試す場合

`manual` では Test Pilot と Second Pilot を登録した状態で、一時 Chromium と Playwright Inspector が開く。アプリ側のウィンドウで顔写真メニューからキャラを切り替え、Ansiblex の **Sync from ESI** を押す。初回同期はテストデータを保存し、切り替えても他キャラの橋は混ざらない。Test Pilot の2回目は正常な 0 件で空になり、3回目で橋が戻る。4回目は意図的な取得失敗で、保存済みの橋が残ることを試せる。

終わったら Inspector の **Resume** を押す。ウィンドウを閉じた場合や応答しない場合は、実行した PowerShell で Ctrl+C を押す。終了後、`Get-NetTCPConnection -LocalPort 3189,4289 -State Listen -ErrorAction SilentlyContinue` に出力がなければ検証用リスナーは残っていない。

手動プレビューも API は `127.0.0.1:3189`、Web は `localhost:4289` の専用ポートを使う。一時 Chromium コンテキストでは Web の完全一致オリジン以外の HTTP(S) を拒否し、Service Worker と WebSocket を止める。この制限は検証ページとテストサーバーに対するもので、OS 全体や普段のブラウザーを遮断するものではない。**通常のブラウザーで検証 URL を開かない。**
