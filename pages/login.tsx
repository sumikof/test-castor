import { TextField, ValidatedForm, useFieldErrors } from '../src/ui/components/fields';
import { BrandMark, ProductBrief, Toast } from '../src/ui/components/frame';
import type { Props } from './login.server';

/** S-02 (DESIGN.md: c-auth, c2-brand-a): brand row, the product statement, then one centred card (notice above it). */
export default function LoginPage({ email, error }: Props) {
  const errors = useFieldErrors();
  return (
    <>
      <div className="app-header">
        <div className="brand" data-testid="login-logo" role="img" aria-label="TMS">
          <BrandMark />
          <span aria-hidden="true">TMS</span>
        </div>
      </div>
      <div className="auth-main">
        <ProductBrief />
        <Toast />
        <section className="auth-card" aria-labelledby="login-title">
          <div className="auth-head">
            <h1 id="login-title" data-testid="login-title">
              ログイン
            </h1>
            <p className="hint">登録済みのアカウントでログインしてください。</p>
          </div>
          <ValidatedForm action="?login" testId="login-form" className="form-stack">
            {error && (
              <div className="banner banner-error" role="alert" data-testid="login-error">
                <span className="banner-body">
                  <span className="dot" aria-hidden="true" />
                  <span>{error}</span>
                </span>
              </div>
            )}
            <TextField
              id="login-email"
              name="email"
              type="email"
              label="メールアドレス"
              autoComplete="email"
              defaultValue={email}
              error={errors.email}
              required
              rules={{ required: 'メールアドレスを入力してください', type: '有効なメールアドレスを入力してください' }}
            />
            <TextField
              id="login-password"
              name="password"
              type="password"
              label="パスワード"
              autoComplete="current-password"
              error={errors.password}
              required
              rules={{ required: 'パスワードを入力してください' }}
            />
            <button type="submit" className="btn btn-primary btn-block" data-testid="login-submit">
              ログイン
            </button>
            <p className="hint auth-note" data-testid="login-forgot-password">
              パスワードを忘れた場合は管理者にお問い合わせください
            </p>
          </ValidatedForm>
        </section>
        <p className="auth-footer">TMS — テストケース管理</p>
      </div>
    </>
  );
}
