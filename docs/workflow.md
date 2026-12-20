# 作業の進め方（AI エージェントで進めるとき）

1つのセッション（まとめ役）が計画と判断を受け持ち、実装とレビューは、そのつど別のエージェントに頼みます。まとめ役が交代しても続けられるように、決めたことと頼まれたことは、会話ではなくリポジトリに残します。

## 状態はどこにあるか

| 知りたいこと | 見る所 |
|---|---|
| 計画と、どこまで終わったか | [GitHub のマイルストーン](https://github.com/4moda/yomawari/milestones) と、各マイルストーンの Issue |
| まだ予定していない案 | [GitHub Issues](https://github.com/4moda/yomawari/issues) |
| 作業中のもの | `gh pr list`、`git worktree list`、`git branch -a` |
| 決めた理由 | [adr/](adr/) |

セッションを始めたら、まず `git pull` し、上の4つを見ます。

## 利用者からの要望

- 受けたら、その場で対応する Issue に書きます。工程が決まっている作業にはマイルストーンを設定します。エージェントへの指示の中だけに置きません。
- 決めるのは利用者です。まとめ役が決めてよいのは、決まりや既存の決定から答えが出ることだけです。迷ったら、選択肢と勧める案を添えて聞きます。
- 利用者への報告は日本語で、結論を先に書きます。

## 1つのステップの流れ

1. **分ける:** 1つのプルリクエストは、関心を1つに絞り、変更 400 行前後を目安にします。テストを含めて 1,000 行を超えそうなら、Issue のチェックリストで手順を分けます。
2. **実装を頼む:** 実装のエージェントは、自分の git worktree（`../yomawari-<ステップ>`、新しいブランチ）で作業します。共有のクローンでブランチを切り替えません。頼むときに伝えること:
   - 先に読む文書（AGENTS.md、関係する ADR と domain の文書）
   - やること、決まっていること、やらないこと、並行して作業中の別のエージェントが触るファイル
   - Issue への進捗の記録と、関連するドキュメント（ADR、domain、クラウド化の設計 `docs/cloud/`）の更新
   - テスト（隣の spec、ローカルで `mise` 経由の `yarn check`・`yarn e2e` を動かして撮り直した画像を自分の目で見ること。HTTP API を変えたら `yarn test:api` も動かす。ズーム・ドラッグ慣性など動きを変えるときは、Playwright で連続スクリーンショットや動画を一時的に撮って動き・手触りを目で確かめ、一時ファイルはコミットしない）
   - プルリクエストを作り、CI の `check` が終わるまで（`static`・`unit-tests`・`build`・`api-tests`・`e2e`・`cfn-lint` の成功を含む）待って報告すること。マージはしない
3. **レビューを頼む:** 実装とは別のエージェントが、detached の worktree で `mise trust` してから `mise exec -- yarn check` と、変更に応じて `mise exec -- yarn test:api`（HTTP API）・`mise exec -- yarn e2e`（画面）を走らせます。画面の動きを変えたら、連続スクリーンショットや動画でも確かめます。指摘は「止める・直す・細かい」に分けて返し、終わったら worktree を消します。
4. **直す:** 指摘は実装のエージェントに戻します。直しは新しいコミットで足します（force push しない。squash でまとまる）。
5. **マージ:** CI の `check` と内訳の `static`・`unit-tests`・`build`・`api-tests`・`e2e`・`cfn-lint` が通ったのを `gh pr checks` で確かめてから、`gh pr merge <番号> --squash` します。利用者が早く試したいときは、止める指摘がなければ先にマージし、残りは次のプルリクエストで直します。
6. **片付け:** リモートのブランチ、ローカルのブランチ、worktree を消します（`git worktree remove` が「Directory not empty」で止まったら、フォルダーを消して `git worktree prune`）。

## 守ること

- main に直接コミットしない。コミットには署名し、AI を共著者として書く行を入れない。
- `packages/server/.env`（EVE SSO の秘密）を読まない、コミットしない。旧 `apps/*` 配置からの移行と worktree 用フックのパス方針は [README.md](../README.md#migrating-an-existing-checkout) を参照する。
- 利用者が動かしている開発サーバー（:3000、:5173）を止めない。E2E は別のポートで動く（[coding-rules.md](coding-rules.md)）。
- 利用者の開発サーバー以外の server は、`YOMAWARI_KILL_FEED=off` を付けて起動する（zKillboard の制限は IP ごと、[ADR 0014](adr/0014-killmail-feed.md)）。
- 手元の `yarn`・`node` は `mise exec -- ...` で走らせ、`mise.toml` の版を使う（新しい worktree では先に `mise trust` する）。
- 権限の確認で止められた操作を、別の方法で回り込まない。利用者に伝える。

## CI の結果を見る

PR の Checks から各 job を開くと、実行結果と job summary を確認できます。既存の6 job名と必須チェックの成否は変えません。

- static: lint / styles / API仕様 / format / typecheck / ファイル構成の結果を個別表示します。先行検査が失敗しても残りを実行しますが、1つでも失敗すれば job は失敗です。ファイル・行の診断は各ステップの元の出力を参照します。
- unit-tests: JUnit XML、HTML・LCOV カバレッジ、数値サマリーを出力します。対象は packages/*/src（spec・型宣言を除く）です。新たな割合の合格基準は設定しません。失敗時のカバレッジは部分結果として扱います。
- api-tests: Bruno のコンソール結果とステップ成否を参照します。リクエスト／レスポンス本文のレポートは機密情報混入防止のためアップロードしません。
- e2e: GitHub の注釈に加え、HTML・JUnit と失敗時の画像・trace を保存します。
- cfn-lint: テンプレートのパス・診断は元の lint ステップに表示します。

テスト等のダウンロード用レポートは、Checks から辿れる Actions run の Artifacts に14日間保存します。失敗時も取得を試みますが、セットアップ失敗・キャンセルなどでは未生成の場合があります。未生成・未実行を成功とは扱いません。job summary 自体を生成できない場合は Checks のステップ成否が正です。

外部レポートサービスや PR コメント投稿は使わず、contents: read のみで実行します。テストは合成データを使い、実データ・秘密値を出力しないでください。ローカルでは通常の yarn check はカバレッジ収集をせず、CI と同じ収集は yarn test:ci で再現できます。

## TypeScript の型チェックと lint

`yarn typecheck` はルートと各 workspace で TypeScript 7 の `tsc` を実行します。型情報を使う ESLint と依存関係チェックは、[TypeScript 公式の併用構成](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/#running-side-by-side-with-typescript-6.0)で引き続き TypeScript 6 API を使います。`yarn tsc --version` と `yarn tsc6 --version` でそれぞれのバージョンを確認できます。

## main のスナップショットタグ

`Tag main snapshot` は、同じ main push の `CI`（6 job）と `Windows installer CI` の成功後に `v<ルート package.json の version>-snapshot.<CI の run number>` を作ります。先に終わった workflow は相方の成功を待ち、後からの完了イベントで再判定します。再実行は同じタグ・同じコミットなら何も変えず、別コミットとの衝突は失敗にします。

タグ作成 job はコードを checkout／実行せず、GitHub API の実行結果と対象コミットの `package.json` だけを読みます。タグ作成に使う `GITHUB_TOKEN` は別の tag-push workflow を起動しません。この段階ではタグのみで、Release へのインストーラー添付・成果物公開・配備は行いません。タグの更新／削除防止と「新規作成をこの workflow だけに許す」設定は別で、後者はまだ保証していません。
