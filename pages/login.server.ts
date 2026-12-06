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
  emailRequired: 'メールアドレスを入力してください',
  emailInvalid: '有効なメールアドレスを入力してください',
  passwordRequired: 'パスワードを入力してください',
} as const;

interface LoginFailure {
  email: string;
  /** Form-level error (authentication failed, rate limited); null when only fields are wrong. */
  error: string | null;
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

/**
 * Field errors that say nothing about any account (a missing value, a malformed email): shown per
 * field, like the client-side checks. Everything else is one form-level error (no enumeration).
 */
function fieldErrors(email: string, password: string, emailMalformed: boolean) {
  const emailError = email === '' ? MSG.emailRequired : emailMalformed ? MSG.emailInvalid : undefined;
  const passwordError = password === '' ? MSG.passwordRequired : undefined;
  return {
    ...(emailError !== undefined && { email: emailError }),
    ...(passwordError !== undefined && { password: passwordError }),
  };
}

export const actions = {
  login: defineHandler(async (c) => {
    const body = await readForm(c);
    const email = formString(body, 'email').trim();
    const password = formString(body, 'password');
    // SEC-05: the API's input limits (email format/length, password at most 128 characters) apply
    // here too; input outside them is a failed login without a password check.
    const input = loginInput.safeParse({ email, password });
    if (!input.success) {
      const errors = fieldErrors(
        email,
        password,
        input.error.issues.some((i) => i.path[0] === 'email'),
      );
      if (Object.keys(errors).length > 0) {
        form.fail(c, errors, { email, error: null });
      }
    }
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
