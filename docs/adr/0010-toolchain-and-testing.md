# ADR-0010 ツールチェーンとテスト戦略

- 状態: Accepted（2026-12-05）

## 決定
- Node 24、TypeScript、Vite 8 + Void、Vitest。Lint は oxlint（`@cloudflare/oxlint-config`）、整形は oxfmt。
  `void init` 既定の Vite+（`vp`）ラッパーは採用せず、素の Vite/Vitest/oxlint を npm scripts から直接呼ぶ（追加の CLI 層を持たないため。機能差なし）。
- テスト層:
  1. **単体テスト**（Vitest, Node）: 純粋ロジック（状態機械、Gherkin、diff、カーソル、パスワード、署名、スキーマ）。
  2. **DB テスト**（Vitest, Node）: `vi.mock('void/db')` で Miniflare の実 D1 + 実マイグレーションに差し替え、業務モジュール（同期 commit パイプライン、楽観ロック、パージ等）を検証。
  3. **回帰スイート**（`tests/regression/`）: 実サーバに対するブラック ボックス HTTP テスト（API 契約）と Playwright による実ブラウザ E2E（JS 有効/無効、モバイル幅）。移行前の旧アプリに対して作成・合格させたものを新アプリにそのまま適用する。
- `@cloudflare/vitest-pool-workers` は廃止（Void の Vitest 系と非互換、上記で代替）。

## 理由
- Void の推奨（Vitest + バインディングのモック）に沿いつつ、D1 固有の制約（bind 上限、`LIMIT` 不可、batch 原子性）は実 D1 で検証する必要があるため Miniflare を使う。
- 移行の正しさは実装非依存の回帰スイートで判定する。
