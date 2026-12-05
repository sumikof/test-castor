import { PageFrame } from '../src/ui/components/frame';
import { TextField, ValidatedForm } from '../src/ui/components/fields';
import type { Props } from './login.server';

export default function LoginPage({ email, error }: Props) {
  return (
    <PageFrame>
      <div className="auth-card">
        <div className="login-logo" data-testid="login-logo">
          <img src="/logo.svg" alt="TMS" width="120" height="32" />
        </div>
        <h1 data-testid="login-title">TMS ログイン</h1>
        {error && (
          <div className="alert alert-error" role="alert" data-testid="login-error">
            {error}
          </div>
        )}
        <ValidatedForm action="?login" testId="login-form">
          <TextField
            id="login-email"
            name="email"
            type="email"
            label="メールアドレス"
            autoComplete="email"
            defaultValue={email}
            required
            rules={{ required: 'メールアドレスを入力してください', type: '有効なメールアドレスを入力してください' }}
          />
          <TextField
            id="login-password"
            name="password"
            type="password"
            label="パスワード"
            autoComplete="current-password"
            required
            rules={{ required: 'パスワードを入力してください' }}
          />
          <p className="hint" data-testid="login-forgot-password">
            パスワードを忘れた場合は管理者にお問い合わせください
          </p>
          <button type="submit" className="btn btn-primary" data-testid="login-submit">
            ログイン
          </button>
        </ValidatedForm>
      </div>
    </PageFrame>
  );
}
