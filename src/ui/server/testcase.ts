// The test case of a `/projects/:pid/testcases/:id/**` page and its tab data, for loaders and actions.
import type { CloudContext } from 'void';
import { HTTPException } from 'hono/http-exception';
import type { Capability } from '../../domain/rbac';
import { getTestCase, getTestCaseDiff, listHistory, listIdentities } from '../../server/testcases';
import type { TestCase } from '../../server/testcases';
import type { TabData, TabName } from '../components/testcase-detail';
import { TABS } from '../components/testcase-detail';
import { pickEnum } from './page';
import type { PageProjectContext } from './project';
import { requirePageProjectContext } from './project';

/** History page size of the detail page (legacy: 20). */
export const HISTORY_PAGE_SIZE = 20;

export interface PageTestCaseContext extends PageProjectContext {
  tc: TestCase;
}

/** Capability and project as `requirePageProjectContext`, then the `:id` test case of the project (else 404). */
export async function requirePageTestCase(c: CloudContext, capability?: Capability): Promise<PageTestCaseContext> {
  const ctx = await requirePageProjectContext(c, capability);
  const tc = await getTestCase(ctx.project.id, c.req.param('id') ?? '');
  if (!tc) {
    throw new HTTPException(404, { message: 'test case not found' });
  }
  return { ...ctx, tc };
}

export function tabOf(c: CloudContext): TabName {
  return pickEnum(c.req.query('tab'), TABS) ?? 'basic-info';
}

const notFound = () => new HTTPException(404, { message: 'test case not found' });

export async function loadTab(c: CloudContext, tc: TestCase, tab: TabName): Promise<TabData> {
  switch (tab) {
    case 'diff': {
      const diff = await getTestCaseDiff(tc.projectId, tc.id);
      if (!diff) {
        throw notFound();
      }
      return { tab, diff };
    }
    case 'history': {
      const limit = Number(c.req.query('limit'));
      const pageSize = Number.isInteger(limit) && limit >= 1 && limit <= 100 ? limit : HISTORY_PAGE_SIZE;
      const history = await listHistory(tc.projectId, tc.id, {
        cursor: c.req.query('cursor') || undefined,
        limit: pageSize,
      });
      if (!history) {
        throw notFound();
      }
      return { tab, history, limit: pageSize };
    }
    case 'identities': {
      const identities = await listIdentities(tc.projectId, tc.id);
      if (!identities) {
        throw notFound();
      }
      return { tab, identities };
    }
    default:
      return { tab };
  }
}
