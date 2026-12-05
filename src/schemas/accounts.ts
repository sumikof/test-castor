import { z } from 'zod';
import { ROLES } from './enums';
import { emailSchema, nameSchema, passwordSchema, repoUrlSchema } from './limits';
import { LIMITS } from './limit-values';

/** POST /api/v1/setup. */
export const setupInput = z.object({
  organization_name: nameSchema,
  admin_email: emailSchema,
  admin_password: passwordSchema,
  admin_display_name: nameSchema,
});
/** POST /api/v1/auth/login. */
export const loginInput = z.object({ email: emailSchema, password: z.string().min(1).max(LIMITS.passwordMax) });
/** PATCH /api/v1/auth/password. */
export const changePasswordInput = z.object({
  current_password: z.string().min(1).max(LIMITS.passwordMax),
  new_password: passwordSchema,
});
/** POST /api/v1/users. */
export const createUserInput = z.object({
  email: emailSchema,
  password: passwordSchema,
  display_name: nameSchema,
  role: z.enum(ROLES),
});
/** PATCH /api/v1/users/:id. */
export const patchUserInput = z.object({ role: z.enum(ROLES).optional(), display_name: nameSchema.optional() });
/** POST /api/v1/users/:id/reset-password. */
export const resetPasswordInput = z.object({ new_password: passwordSchema });
/** POST /api/v1/projects. */
export const createProjectInput = z.object({ name: nameSchema, repo_url: repoUrlSchema.optional() });
/** PATCH /api/v1/projects/:pid. */
export const patchProjectInput = z.object({
  name: nameSchema.optional(),
  repo_url: repoUrlSchema.nullable().optional(),
});
/** POST /api/v1/projects/:pid/tokens. */
export const createTokenInput = z.object({ name: nameSchema });
