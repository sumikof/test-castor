import { defineHandler } from 'void';
import { createTokenInput } from '../../../../../../src/schemas/accounts';
import { requireApiActor, resolveProject } from '../../../../../../src/server/auth/guards';
import { CAPABILITY_MIN_ROLE } from '../../../../../../src/server/auth/rbac';
import { issueToken, listTokens, toTokenJson } from '../../../../../../src/server/tokens';
import { parseJsonBody } from '../../../../../../src/server/validation';

const role = CAPABILITY_MIN_ROLE['token.manage'];

/** E14: issue a token; the plaintext is in this response only (never cached). */
export const POST = defineHandler(async (c) => {
  const actor = await requireApiActor(c, { auth: ['session'], role });
  const project = await resolveProject(actor, c.req.param('pid') ?? '');
  const { name } = await parseJsonBody(c, createTokenInput);
  const { row, plaintext } = await issueToken(project.id, name);
  c.header('Cache-Control', 'no-store');
  return c.json({ id: row.id, name: row.name, token: plaintext, created_at: row.createdAt }, 201);
});

/** E15: tokens of the project, revoked ones included (never the plaintext or hash). */
export const GET = defineHandler(async (c) => {
  const actor = await requireApiActor(c, { auth: ['session'], role });
  const project = await resolveProject(actor, c.req.param('pid') ?? '');
  const rows = await listTokens(project.id);
  return c.json({ items: rows.map(toTokenJson) });
});
