# 作業の進め方（AI エージェントで進めるとき）

1つのセッション（まとめ役）が計画と判断を受け持ち、実装とレビューは別のエージェントに頼みます。まとめ役が交代しても続けられるように、決めたことと頼まれたことは、会話ではなくリポジトリに残します。

## 状態はどこにあるか

| 知りたいこと | 見る所 |
|---|---|
| 計画と、どこまで終わったか | [マイルストーン](https://github.com/4moda/yomawari/milestones) と、その Issue |
| まだ予定していない案 | [Issues](https://github.com/4moda/yomawari/issues) |
| 作業中のもの | `gh pr list`、`git worktree list`、`git branch -a` |
| 決めた理由 | [adr/](adr/) |

セッションを始めたら、まず `git pull` し、上の4つを見ます。

## 利用者からの要望

- 受けたら、その場で対応する Issue に書きます。工程が決まっている作業にはマイルストーンを設定します。エージェントへの指示の中だけに置きません。
- 決めるのは利用者です。まとめ役が決めてよいのは、決まりや既存の決定から答えが出ることだけです。迷ったら、選択肢と勧める案を添えて聞きます。
- 報告は日本語で、結論を先に書きます。

## 1つのステップの流れ

1. **分ける:** 1つのプルリクエストは関心を1つに絞り、変更 400 行前後を目安にします。テストを含めて 1,000 行を超えそうなら、Issue のチェックリストで手順を分けます。
2. **実装を頼む:** 実装のエージェントは、自分の git worktree と新しいブランチで作業します。共有のクローンでブランチを切り替えません。頼むときに伝えること:
   - 先に読む文書（AGENTS.md、関係する ADR と domain の文書）
   - やること、決まっていること、やらないこと、並行して作業中の別のエージェントが触るファイル
   - Issue への進捗の記録と、関係する文書（ADR、domain、`docs/cloud/`）の更新
   - 下の「確かめること」。画面は、撮り直した画像を自分の目で見る
   - プルリクエストを作り、CI の job が全部終わるまで待って報告する。マージはしない
3. **レビューを頼む:** 実装とは別のエージェントが、detached の worktree で「確かめること」を走らせます。指摘は「止める・直す・細かい」に分けて返し、終わったら worktree を消します。
4. **直す:** 指摘は実装のエージェントに戻します。直しは新しいコミットで足します（force push しない。squash でまとまる）。
5. **マージ:** CI の job が全部通ったのを `gh pr checks` で確かめてから、`gh pr merge <番号> --squash` します。利用者が早く試したいときは、止める指摘がなければ先にマージし、残りは次のプルリクエストで直します。
6. **片付け:** リモートとローカルのブランチ、worktree を消します（`git worktree remove` が「Directory not empty」で止まったら、フォルダーを消して `git worktree prune`）。

### 確かめること

| 変えたもの | 走らせるもの |
|---|---|
| すべて | `yarn check`（ソースの隣の spec も含む） |
| HTTP API | `yarn test:api` |
| 画面 | `yarn e2e`（撮り直しは `yarn e2e:update`） |
| ズーム、慣性などの動き | Playwright で連続スクリーンショットや動画を一時的に撮って見る。コミットしない |

手元の `yarn`・`node` は `mise exec -- ...` で走らせ、`mise.toml` の版を使います。新しい worktree では先に `mise trust` します。

## 守ること

- main に直接コミットしない。コミットには署名し、AI を共著者として書く行を入れない。
- `packages/server/.env`（EVE SSO の秘密）を読まない、コミットしない。旧 `apps/*` 配置からの移行と worktree 用フックのパスは [README.md](../README.md#migrating-an-existing-checkout) のとおり。
- 利用者が動かしている開発サーバー（:3000、:5173）を止めない。E2E は別のポートで動く。
- 利用者の開発サーバー以外の server は、`YOMAWARI_KILL_FEED=off` を付けて起動する（zKillboard の制限は IP ごと、[ADR 0014](adr/0014-killmail-feed.md)）。
- 権限の確認で止められた操作を、別の方法で回り込まない。利用者に伝える。

## CI の結果を見る

プルリクエストで走る job は、CI の `static`・`unit-tests`・`build`・`api-tests`・`e2e`・`cfn-lint` と、`windows-installer` です。GitHub がマージの条件にしているのは CI の6つです。`windows-installer` は条件に入っていないので、`gh pr checks` で確かめます。

- 失敗の詳しい内容は、Checks から開いた job の各ステップにあります。`static` は、1つ失敗しても残りの検査を続けます。
- テストの報告（JUnit、カバレッジ、E2E の画像と trace）は、Actions run の Artifacts に 14 日間残ります。報告がないことを成功とは扱いません。
- Bruno のリクエストとレスポンスの本文は、秘密が混じらないようにアップロードしません。テストは合成データを使い、実データと秘密の値を出力しません。
- カバレッジに合格の基準はありません。手元で同じ収集をするには `yarn test:ci` を使います。

## TypeScript が2つの版で動く理由

型チェック（`yarn typecheck`）は TypeScript 7 で、型情報を使う ESLint と依存関係の検査は TypeScript 6 の API で動きます（[公式の併用構成](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/#running-side-by-side-with-typescript-6.0)）。版は `yarn tsc --version` と `yarn tsc6 --version` で見られます。

## main のスナップショットタグ

main への push で CI と Windows installer CI の両方が通ると、`Tag main snapshot` が `v<ルート package.json の version>-snapshot.<CI の run number>` のタグを作ります。

- 作るのはタグだけです。Release の公開も配備もしません。
- 同じコミットでの再実行は何も変えません。同じタグが別のコミットにあれば失敗します。
- タグの作成をこの workflow だけに限る設定は、まだありません。
