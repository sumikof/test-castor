// Loader data of the S-08 list (shared by the list page and the S-15 bulk confirmation page).
import type { CloudContext } from 'void';
import { now } from '../../server/clock';
import { getSyncStatus } from '../../server/sync/status';
import { listTestCases } from '../../server/testcases';
import type { TestCaseListProps } from '../components/testcase-list';
import type { FrameProject } from '../components/frame';
import { parseListQuery } from '../testcase-list';

export async function testCaseListData(c: CloudContext, project: FrameProject): Promise<TestCaseListProps> {
  const query = parseListQuery((key) => c.req.query(key));
  const [page, sync] = await Promise.all([
    listTestCases(project.id, query.filters, { cursor: query.cursor, limit: query.limit }),
    getSyncStatus(project.id),
  ]);
  return {
    project,
    filters: query.filters,
    cursor: query.cursor ?? null,
    limit: query.limit,
    items: page.items.map((tc) => ({
      id: tc.id,
      title: tc.title,
      target: tc.target,
      category: tc.category,
      status: tc.status,
      ownership: tc.ownership,
      drift: tc.drift,
      isStale: tc.isStale,
      updatedAt: tc.updatedAt,
    })),
    total: page.total,
    nextCursor: page.hasMore ? page.nextCursor : null,
    sync: {
      origins: sync.origins.map((o) => ({
        origin: o.origin,
        lastCommittedAt: o.lastCommittedAt,
        created: o.lastSummary.created,
        changed: o.lastSummary.changed,
        staled: o.lastSummary.staled,
      })),
      drift: sync.current.drift,
      stale: sync.current.stale,
    },
    now: now(),
  };
}
