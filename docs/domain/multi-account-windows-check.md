# 複数キャラ対応の Windows 動作確認

[Issue #32](https://github.com/4moda/yomawari/issues/32) のローカルプレビューを、TAIGA-HOME の Windows で画面を出して確認する手順。通常アプリを起動する手順ではない。

Node 26.14.0（mise）、フックでインストール済みの依存、Playwright の Chromium が必要。最新の `origin/main` から作った検証用 worktree のルートで、以下を PowerShell に貼り付ける。API は `127.0.0.1:3185`、Web は `localhost:4285` を使う。使用中なら既存のプロセスを止めず、別の空きポートへ環境変数と事前チェックの両方を変える。

```powershell
& {
  $settings = @{
    PATH = 'B:\tools\mise\installs\node\26.14.0;' +
      (($env:PATH -split ';' | Where-Object { $_ -notlike 'C:\Program Files\nodejs*' }) -join ';')
    YOMAWARI_NO_ENV_FILE = '1'
    YOMAWARI_E2E_OFFLINE = '1'
    YOMAWARI_E2E_ACCOUNT_SWITCH = '1'
    YOMAWARI_E2E_ACCOUNT_STATIC_UNIVERSE = '1'
    YOMAWARI_E2E_ACCOUNT_ROSTER = '0'
    YOMAWARI_E2E_ACCOUNT_PREFERENCES = '0'
    YOMAWARI_E2E_API_PORT = '3185'
    YOMAWARI_E2E_WEB_PORT = '4285'
  }
  if (Get-NetTCPConnection -LocalPort 3185,4285 -State Listen -ErrorAction SilentlyContinue) {
    throw 'API port 3185 or web port 4285 is already in use.'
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

結果は各実行で `1 passed`、計2件。

1. 実ファイル `/data/universe.json` の地図上で、模擬 SSO で追加した2キャラを切り替える。Jita → Amarr → Jita とマーカーが移り、古い位置の遅延応答や取得失敗時には誤ったマーカーが残らない。Feed は表示しない。
2. 地図モードのまま設定と Ansiblex も有効にする。片方で保存した設定はもう片方でも見え、Ansiblex は同期したキャラにだけ表示される。

Chromium は自動で操作し、起動した検証サーバーと一時ブラウザーはテスト終了時に Playwright が閉じる。SQLite のデータはメモリ内だけに保存し、環境変数は上のコマンドが元に戻す。Playwright のブラウザーは外部 HTTP を遮断し、模擬 SSO / ESI とテストサーバーの外部 `fetch` 遮断を使う。AWS・本物の EVE には接続せず、`.env` も読み込まない。遮断はテスト内に限るため、**検証中の URL を普段のブラウザーでは開かない**。
