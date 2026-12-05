import { defineHandler, defineHead } from 'void';
import type { InferProps } from 'void';
import { loginInput } from '../src/schemas/accounts';
import { login } from '../src/server/auth/login';
import { setSessionCookie } from '../src/server/auth/session-cookie';
import { clientIp } from '../src/server/rate-limit';
import { formString, formState, readForm, setQueryFlash } from '../src/ui/server/page';
import type { FormState } from '../src/ui/server/page';

const MSG = {
  invalidCredentials: 'メールアドレスまたはパスワードが正しくありません',
  rateLimited: 'ログイン試行回数の上限に達しました。しばらくしてから再度お試しください',
} as const;

interface LoginFailure {
  email: string;
  error: string;
}

const form: FormState<LoginFailure> = formState();

export type Props = InferProps<typeof loader>;

/** S-02. Before setup middleware/05 sends /login to /setup; a signed-in user goes to /projects. */
export const loader = defineHandler((c) => {
  if (c.get('currentUser')) {
    return c.redirect('/projects', 302);
  }
  setQueryFlash(c);
  const failure = form.get(c);
  return { email: failure?.email ?? '', error: failure?.error ?? null };
});

export const head = defineHead(() => ({ title: 'ログイン' }));

export const actions = {
  login: defineHandler(async (c) => {
    const body = await readForm(c);
    const email = formString(body, 'email').trim();
    const password = formString(body, 'password');
    // SEC-05: the API's input limits (email format/length, password at most 128 characters) apply
    // here too; input outside them is a failed login without a password check.
    const input = loginInput.safeParse({ email, password });
    const result = input.success
      ? await login({ email: input.data.email, password: input.data.password, ip: clientIp(c) })
      : ({ ok: false, reason: 'invalid' } as const);
    if (!result.ok) {
      const error = result.reason === 'rate_limited' ? MSG.rateLimited : MSG.invalidCredentials;
      form.set(c, { email, error } satisfies LoginFailure);
      return;
    }
    setSessionCookie(c, result.cookieValue);
    return c.redirect('/projects', 303);
  }),
};
