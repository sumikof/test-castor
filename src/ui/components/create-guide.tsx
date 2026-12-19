// S-09's 記述ガイド (docs/design/juice/c4-create-b.html): the overlap note, how to write Given / When /
// Then, and the parameter JSON format. Rendered once (I-44): a <details> that is a closed disclosure
// above the form at ≤ 1100px and, where `::details-content` is supported, an always-open sticky pane
// right of the form at ≥ 1101px (testcase-form.css; the same technique as the list's filter bar).
// Read-only: nothing here submits.
import { Link } from '@void/react';
import { listUrl } from '../testcase-list';

/** Live cases of the list filtered by the typed target (known only on a server re-render). */
export interface CreateOverlap {
  target: string;
  count: number;
}

const GWT_EXAMPLE = [
  'Given: 決済 pay_019283 が全額返金済みである',
  'When:  POST /payments/pay_019283/refunds を送信する',
  'Then:  409 Conflict と ALREADY_REFUNDED を返す',
].join('\n');

const PARAM_EXAMPLE = ['入力:   {"amount": 5000, "currency": "jpy"}', '期待値: 201 / receipt_id を発行'].join('\n');

function OverlapCard({ projectId, overlap }: { projectId: string; overlap: CreateOverlap | null }) {
  return (
    <div className="guide-card is-notice">
      <h2 className="guide-card-title">
        <span className="dot" aria-hidden="true" />
        エージェント同期ケースとの重複に注意
      </h2>
      <p className="guide-text">
        同じ対象をエージェントがすでに観測し、テストケースとして取り込んでいることがあります。作成前に既存のケースを確認してください。
      </p>
      {overlap === null ? (
        <Link href={listUrl(projectId, { filters: { archived: false } })} className="guide-link">
          一覧で対象を検索して確認 →
        </Link>
      ) : overlap.count > 0 ? (
        <Link
          href={listUrl(projectId, { filters: { target: overlap.target, archived: false } })}
          className="guide-link"
        >
          <code>{overlap.target}</code> の既存ケース（{overlap.count} 件）を確認 →
        </Link>
      ) : (
        <p className="guide-text">
          <code>{overlap.target}</code> を対象に含む既存ケースはありません。
        </p>
      )}
    </div>
  );
}

/**
 * The guide. Folded (≤ 1100px, or a browser without `::details-content`): the summary is the handle and
 * names a known overlap count; the form (and an error summary) stays at the top. Wide: the summary is
 * hidden (no stray tab stop) and the pane's own head band shows instead.
 */
export function CreateGuide({ projectId, overlap }: { projectId: string; overlap: CreateOverlap | null }) {
  const count = overlap?.count ?? 0;
  return (
    <aside className="guide-pane" aria-label="記述ガイド" data-testid="create-guide">
      <details className="guide-fold">
        <summary className="guide-fold-summary" data-testid="create-guide-summary">
          記述ガイド（良い例・重複の確認）
          {count > 0 && <span className="guide-fold-count">同じ対象の既存ケース {count} 件</span>}
        </summary>
        <div className="guide-pane-head" aria-hidden="true">
          <span>記述ガイド</span>
          <span className="guide-pane-note">参照用</span>
        </div>
        <div className="guide-pane-body">
          <OverlapCard projectId={projectId} overlap={overlap} />
          <div className="guide-card">
            <h2 className="guide-card-title">良い Given / When / Then の例</h2>
            <p className="guide-text">
              1 行に 1 つの事実・操作・検証できる結果を書き、「正しく動く」のような曖昧な表現を避けます。
            </p>
            <pre className="guide-example">{GWT_EXAMPLE}</pre>
          </div>
          <div className="guide-card">
            <h2 className="guide-card-title">パラメータ JSON の書式例</h2>
            <p className="guide-text">
              入力は JSON
              で、キーはダブルクォートで囲みます。期待値はテキストで、ステータスコードと主な検証項目を簡潔に書きます。
            </p>
            <pre className="guide-example">{PARAM_EXAMPLE}</pre>
          </div>
        </div>
      </details>
    </aside>
  );
}
