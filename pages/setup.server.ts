import { defineHandler, defineHead } from 'void';
import type { InferProps } from 'void';
import { emailSchema, nameSchema, passwordSchema } from '../src/schemas/limits';
import { LIMITS } from '../src/schemas/limit-values';
import { isSetupComplete, setupOrganization, verifySetupToken } from '../src/server/setup';
import { formString, formState, readForm, setQueryFlash } from '../src/ui/server/page';
import type { FormState } from '../src/ui/server/page';
import { SETUP_MSG } from '../src/ui/messages';

interface SetupValues {
  organization_name: string;
  admin_email: string;
  admin_display_name: string;
}

const form: FormState<SetupValues> = formState();

export type Props = InferProps<typeof loader>;

/** S-01 (middleware/05 sends /setup to /login once the organization exists). */
export const loader = defineHandler((c) => {
  setQueryFlash(c);
  return {
    values: form.get(c) ?? { organization_name: '', admin_email: '', admin_display_name: '' },
  };
});

export const head = defineHead(() => ({ title: 'セットアップ' }));

export const actions = {
  setup: defineHandler(async (c) => {
    if (await isSetupComplete()) {
      return c.redirect('/login?flash=setup_already_complete', 303);
    }
    const body = await readForm(c);
    const values: SetupValues = {
      organization_name: formString(body, 'organization_name').trim(),
      admin_email: formString(body, 'admin_email').trim(),
      admin_display_name: formString(body, 'admin_display_name').trim(),
    };
    const password = formString(body, 'admin_password');
    const confirm = formString(body, 'admin_password_confirm');
    const errors: Record<string, string> = {};
    // C3-01 / ADR-0012: the operator's SETUP_TOKEN secret. Never echoed back into the form.
    const tokenCheck = await verifySetupToken(formString(body, 'setup_token'));
    if (tokenCheck === 'not_configured') {
      errors.setup_token = SETUP_MSG.tokenNotConfigured;
    } else if (tokenCheck === 'mismatch') {
      errors.setup_token =
        formString(body, 'setup_token').trim() === '' ? SETUP_MSG.tokenRequired : SETUP_MSG.tokenInvalid;
    }
    if (values.organization_name === '') {
      errors.organization_name = SETUP_MSG.orgNameRequired;
    } else if (!nameSchema.safeParse(values.organization_name).success) {
      errors.organization_name = SETUP_MSG.orgNameTooLong;
    }
    if (values.admin_email === '') {
      errors.admin_email = SETUP_MSG.emailRequired;
    } else if (!emailSchema.safeParse(values.admin_email).success) {
      errors.admin_email = SETUP_MSG.emailInvalid;
    }
    if (password === '') {
      errors.admin_password = SETUP_MSG.passwordRequired;
    } else if (!passwordSchema.safeParse(password).success) {
      errors.admin_password =
        password.length > LIMITS.passwordMax ? SETUP_MSG.passwordTooLong : SETUP_MSG.passwordTooShort;
    }
    if (confirm === '') {
      errors.admin_password_confirm = SETUP_MSG.passwordConfirmRequired;
    } else if (confirm !== password) {
      errors.admin_password_confirm = SETUP_MSG.passwordMismatch;
    }
    if (values.admin_display_name === '') {
      errors.admin_display_name = SETUP_MSG.displayNameRequired;
    } else if (!nameSchema.safeParse(values.admin_display_name).success) {
      errors.admin_display_name = SETUP_MSG.displayNameTooLong;
    }
    if (Object.keys(errors).length > 0) {
      form.fail(c, errors, values);
    }
    const result = await setupOrganization({
      organizationName: values.organization_name,
      adminEmail: values.admin_email,
      adminPassword: password,
      adminDisplayName: values.admin_display_name,
    });
    if (result === 'already_complete') {
      return c.redirect('/login?flash=setup_already_complete', 303);
    }
    return c.redirect('/login?flash=setup_complete', 303);
  }),
};
