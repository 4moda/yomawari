# 0002 サーバーは Node.js + TypeScript

- 状態: 決定（2026-12-06）

## 候補

Go と Node.js + TypeScript。

## 決定

Node.js + TypeScript にする。

## 理由

- UI（React）と同じ言語で、取り込みイベントや API の型を `packages/shared` で共有できる。
- テストの決まり（ソースの隣に `*.spec.ts`）と、テストの道具（Vitest）を、UI とサーバーでそろえられる。
- 重い計算は少ない（グラフの探索とギャングのまとめくらい）ので、Go の速さは今は要らない。

## 結果

- 型の安全はコンパイル時だけなので、外から来るデータ（agent のイベント、ESI の応答）は、入口で必ず検証する。
