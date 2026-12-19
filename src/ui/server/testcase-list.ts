// Loader data of the S-08 list (shared by the list page and the S-15 bulk confirmation page).
import type { CloudContext } from 'void';
import { now } from '../../server/clock';
import { projectAttention } from '../../server/projects';
import { listOriginSyncs } from '../../server/sync/status';
import { listTestCasesSorted } from '../../server/testcase-sort';
import { getTestCase, listRowSignals, listTestCases } from '../../server/testcases';
import type { TestCaseListProps } from '../components/testcase-list';
import type { FrameProject } from '../components/frame';
import { SCENARIO_FIELD_LABEL } from '../scenario-lines';
import { parseListQuery } from '../testcase-list';

/**
 * One read per concern (I-34): the page and its total, the origins' last syncs (without the review
 * counters getSyncStatus also computes), the attention counters the hub uses (観測なし included, the
 * same grouped pass), then the observation signals of the rows on the page.
 */
export async function testCaseListData(c: CloudContext, project: FrameProject): Promise<TestCaseListProps> {
  const query = parseListQuery((key) => c.req.query(key));
  const [page, origins, attention] = await Promise.all([
    query.sort
      ? listTestCasesSorted(project.id, query.filters, query.sort, { cursor: query.cursor, limit: query.limit })
      : listTestCases(project.id, query.filters, { cursor: query.cursor, limit: query.limit }),
    listOriginSyncs(project.id),
    projectAttention(project.id),
  ]);
  const signals = await listRowSignals(project.id, page.items);
  return {
    project,
    filters: query.filters,
    cursor: query.cursor ?? null,
    limit: query.limit,
    sort: query.sort ?? null,
    items: page.items.map((tc) => {
      const s = signals.get(tc.id);
      return {
        id: tc.id,
        title: tc.title,
        target: tc.target,
        category: tc.category,
        status: tc.status,
        ownership: tc.ownership,
        origin: tc.mirrorOrigin,
        drift: tc.drift,
        isStale: tc.isStale,
        updatedAt: tc.updatedAt,
        unobserved: s?.unobserved ?? false,
        driftFields: (s?.driftFields ?? []).map((field) => SCENARIO_FIELD_LABEL[field]),
        lastSeenAt: s?.lastSeenAt ?? null,
        confidence: s?.confidence ?? null,
      };
    }),
    total: page.total,
    nextCursor: page.hasMore ? page.nextCursor : null,
    sync: {
      origins: origins.map((o) => ({
        origin: o.origin,
        lastCommittedAt: o.lastCommittedAt,
        created: o.lastSummary.created,
        changed: o.lastSummary.changed,
        staled: o.lastSummary.staled,
      })),
      ...attention,
    },
    now: now(),
  };
}
/** How many selected test cases the S-15 confirmation names (the rest are summarised as 「ほか n 件」). */
const BULK_PREVIEW_MAX = 5;

/**
 * The first selected test cases of a bulk confirmation (id and title, in selection order). Ids that are
 * not in the project are left out; at most BULK_PREVIEW_MAX single-row reads.
 */
export async function bulkPreview(
  projectId: string,
  ids: ReadonlyArray<string>,
): Promise<Array<{ id: string; title: string }>> {
  const found = await Promise.all(ids.slice(0, BULK_PREVIEW_MAX).map((id) => getTestCase(projectId, id)));
  return found.flatMap((tc) => (tc ? [{ id: tc.id, title: tc.title }] : []));
}
