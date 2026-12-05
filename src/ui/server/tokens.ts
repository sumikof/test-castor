import type { ApiTokenRow } from '@schema';
import { listTokens } from '../../server/tokens';
import type { TokenListItem } from '../components/tokens';

export async function tokenListItems(
  projectId: string,
): Promise<{ rows: Array<ApiTokenRow>; items: Array<TokenListItem> }> {
  const rows = await listTokens(projectId);
  return {
    rows,
    items: rows.map((t) => ({
      id: t.id,
      name: t.name,
      createdAt: t.createdAt,
      lastUsedAt: t.lastUsedAt,
      revoked: t.revokedAt !== null,
    })),
  };
}
