// The one primary action of the detail header per state (I-22). Pure: the header renders it, unit
// tests pin the order.
import type { Status } from '../schemas/enums';

export type PrimaryAction = 'restore' | 'archive' | 'review-diff' | 'review-identity' | 'approve-next' | 'edit';

/**
 * What the case most likely needs next, first match wins: archived → 復帰; stale → アーカイブ (its
 * identities were not observed any more: the banner recommends it), and so for 観測なし (`unobserved`:
 * an approved case whose live identities all went stale, which the sync never marks stale; I-38); drift → 差分を確認 (the Diff tab,
 * where the decision card holds the primary, so none in the header there; a draft with a drift
 * too, I-28: approving it would keep the drift); draft → 承認して次へ; approved → 編集.
 *
 * `draftReview`: the case is reviewed in a queue of drafts (`isDraftReview`). There a stale draft does
 * not lead to アーカイブ (I-28: the primary gets focus after each step and its dialog's confirm button
 * too, so Enter → Enter would archive by mistake) nor to 承認して次へ (I-43: the banner says the case is
 * gone from the observations; approving keeps it stale). It leads to 「Identity を確認」 (a tab, nothing
 * changes), like a drift draft leads to its Diff; 承認 and アーカイブ stay in the subordinate group. On
 * the Identity tab itself there is no header primary.
 */
export function primaryActionOf(
  tc: { status: Status; isStale: boolean; drift: boolean; unobserved?: boolean },
  activeTab: string | null,
  draftReview = false,
): PrimaryAction | null {
  if (tc.status === 'archived') {
    return 'restore';
  }
  const queuedDraft = draftReview && tc.status === 'draft';
  if ((tc.isStale || tc.unobserved === true) && !queuedDraft) {
    return 'archive';
  }
  if (tc.drift) {
    return activeTab === 'diff' ? null : 'review-diff';
  }
  if (tc.isStale && queuedDraft) {
    return activeTab === 'identities' ? null : 'review-identity';
  }
  return tc.status === 'draft' ? 'approve-next' : 'edit';
}
