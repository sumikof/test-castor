import { defineHandler, defineHead } from 'void';
import type { InferProps } from 'void';
import { nameSchema } from '../../../../src/schemas/limits';
import { issueToken } from '../../../../src/server/tokens';
import { TOKEN_MSG } from '../../../../src/ui/messages';
import { formString, formState, readForm } from '../../../../src/ui/server/page';
import type { FormState } from '../../../../src/ui/server/page';
import { requirePageProjectContext } from '../../../../src/ui/server/project';
import { tokenListItems } from '../../../../src/ui/server/tokens';

/** What the page shows: the issue form (with the entered name), or the one-time result. */
type IssueState = { kind: 'form'; name: string } | { kind: 'result'; name: string; plaintext: string };

const form: FormState<IssueState> = formState();

export type Props = InferProps<typeof loader>;

/**
 * S-17: the S-16 list with the issue dialog open (admin only). A successful issue answers the POST
 * itself with the result dialog (no redirect: the plaintext must never be in a URL or a cached page).
 */
export const loader = defineHandler(async (c) => {
  const { project } = await requirePageProjectContext(c, 'token.manage');
  const { items } = await tokenListItems(project.id);
  const state = form.get(c) ?? { kind: 'form', name: '' };
  return { project, tokens: items, state };
});

export const head = defineHead(() => ({ title: 'API トークン' }));

export const actions = {
  issue: defineHandler(async (c) => {
    const { project } = await requirePageProjectContext(c, 'token.manage');
    const body = await readForm(c);
    const name = formString(body, 'name').trim();
    if (name === '') {
      form.fail(c, { name: TOKEN_MSG.nameRequired }, { kind: 'form', name } satisfies IssueState);
    }
    if (!nameSchema.safeParse(name).success) {
      form.fail(c, { name: TOKEN_MSG.nameTooLong }, { kind: 'form', name } satisfies IssueState);
    }
    const { row, plaintext } = await issueToken(project.id, name);
    c.header('Cache-Control', 'no-store');
    form.set(c, { kind: 'result', name: row.name, plaintext } satisfies IssueState);
    return undefined;
  }),
};
