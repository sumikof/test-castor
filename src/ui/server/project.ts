// The project of a `/projects/:pid/**` page, for loaders and actions; the S-06 hub's loader data.
import type { CloudContext } from 'void';
import type { Capability } from '../../domain/rbac';
import type { SessionUser } from '../../server/auth/sessions';
import { requirePageProject, requirePageUser } from '../../server/auth/guards';
import { now } from '../../server/clock';
import { listProjectOverviews } from '../../server/projects';
import type { FrameProject } from '../components/frame';
import { attentionVolume, HUB_METRICS, metricCount, needsAttention } from '../components/projects';
import type { HubView, ProjectHubItem, ProjectHubProps } from '../components/projects';

export interface PageProjectContext {
  user: SessionUser;
  project: FrameProject;
}

/** Signed in with `capability` (if given) and the `:pid` project exists in the organization (else 404). */
export async function requirePageProjectContext(c: CloudContext, capability?: Capability): Promise<PageProjectContext> {
  const user = requirePageUser(c, capability);
  const row = await requirePageProject(user, c.req.param('pid') ?? '');
  return { user, project: { id: row.id, name: row.name } };
}

// ---------------------------------------------------------------------------------------------------
// S-06 overview hub (also the backdrop of the S-07 create dialog)

/** The projects of the organization for the hub, most attention first (then by name); filtered by the view. */
export async function projectHubData(c: CloudContext, user: SessionUser): Promise<ProjectHubProps> {
  const all = await listProjectOverviews(user.organizationId);
  const view = parseHubView((key) => c.req.query(key));
  return { ...arrangeHub(all, view), view, now: now() };
}

/** `?attention=1` (要対応のみ) and `?metric=review|drift|stale|unobserved` (a summary chip); anything else is ignored. */
function parseHubView(get: (key: string) => string | undefined): HubView {
  const metric = HUB_METRICS.find((m) => m === get('metric')) ?? null;
  return { attention: get('attention') === '1', metric };
}

/**
 * Summary over every project; the visible rows are the view's, ordered by the volume of attention
 * (要レビュー + drift + stale + 観測なし, most first: the project with 22 drafts comes before the one with 3,
 * I-32 / I-38),
 * then by name. Projects with nothing to do follow, by name.
 */
function arrangeHub(all: ReadonlyArray<ProjectHubItem>, view: HubView): Pick<ProjectHubProps, 'projects' | 'summary'> {
  const summary = {
    projects: all.length,
    attention: all.filter(needsAttention).length,
    review: sum(all, (p) => p.review),
    reviewMachine: sum(all, (p) => p.reviewMachine),
    drift: sum(all, (p) => p.drift),
    stale: sum(all, (p) => p.stale),
    unobserved: sum(all, (p) => p.unobserved),
    total: sum(all, (p) => p.total),
  };
  const visible = [...all]
    .filter((p) => (!view.attention || needsAttention(p)) && (view.metric === null || metricCount(p, view.metric) > 0))
    .sort(
      (a, b) =>
        attentionVolume(b) - attentionVolume(a) || a.name.localeCompare(b.name, 'ja') || a.id.localeCompare(b.id),
    );
  return { projects: visible, summary };
}

const sum = (items: ReadonlyArray<ProjectHubItem>, pick: (p: ProjectHubItem) => number) =>
  items.reduce((n, p) => n + pick(p), 0);
