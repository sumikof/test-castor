import { LIMITS } from '../../../../src/schemas/limit-values';
import { CopyButton } from '../../../../src/ui/components/copy';
import { CancelLink, Dialog, DialogActions, SubmitButton } from '../../../../src/ui/components/dialog';
import { TextField, ValidatedForm, useFieldErrors } from '../../../../src/ui/components/fields';
import { TokensPage } from '../../../../src/ui/components/tokens';
import { TOKEN_MSG } from '../../../../src/ui/messages';
import { projectUrls } from '../../../../src/ui/urls';
import type { Props } from './new.server';

export default function NewToken({ project, tokens, state }: Props) {
  const errors = useFieldErrors();
  const urls = projectUrls(project.id);
  return (
    <TokensPage project={project} tokens={tokens}>
      {state.kind === 'result' ? (
        // Closable only by its button (S-17: no Escape / backdrop close while the plaintext shows).
        <Dialog testId="token-result-dialog" title="トークンが発行されました" titleTestId="token-result-title">
          <div className="banner banner-warn" role="alert" data-testid="token-result-warning">
            <span className="banner-body">
              <span className="dot" aria-hidden="true" />
              <span>この画面を閉じると平文は二度と表示できません</span>
            </span>
          </div>
          <div className="token-plaintext">
            <span className="field-label" id="token-result-plaintext-label">
              トークン
            </span>
            <div className="token-plaintext-row">
              <pre className="code-block" aria-labelledby="token-result-plaintext-label">
                <code id="token-result-plaintext" data-testid="token-result-plaintext">
                  {state.plaintext}
                </code>
              </pre>
              <CopyButton text={state.plaintext} testId="token-result-copy" />
            </div>
            <p className="hint">衛星サービスの設定に保存し、Authorization: Bearer ヘッダで送ってください。</p>
          </div>
          <div className="props">
            <dl>
              <div className="prop-row">
                <dt>名前</dt>
                <dd data-testid="token-result-name">{state.name}</dd>
              </div>
              <div className="prop-row">
                <dt>プロジェクト</dt>
                <dd data-testid="token-result-project">{project.name}</dd>
              </div>
            </dl>
          </div>
          <DialogActions>
            {/* A full document load (not client navigation), so the plaintext leaves the page data too. */}
            <a href={`${urls.tokens}?flash=token_issued`} className="btn btn-primary" data-testid="token-result-close">
              閉じる
            </a>
          </DialogActions>
        </Dialog>
      ) : (
        <Dialog
          testId="token-issue-dialog"
          title="トークン発行"
          titleTestId="token-issue-title"
          closeHref={urls.tokens}
          closeTestId="token-issue-dialog-close"
        >
          <ValidatedForm action="?issue" testId="token-issue-form" className="form-stack">
            <TextField
              id="token-issue-name-input"
              errorId="token-issue-name-error"
              name="name"
              label="トークン名"
              placeholder="例: discovery-ci"
              defaultValue={state.name}
              required
              maxLength={LIMITS.name}
              error={errors.name}
              rules={{ required: TOKEN_MSG.nameRequired }}
              hint={{ testId: 'token-issue-name-hint', text: '用途が分かる名前を付けてください。一覧に表示されます。' }}
            />
            <DialogActions>
              <CancelLink href={urls.tokens} testId="token-issue-cancel" />
              <SubmitButton testId="token-issue-submit">発行</SubmitButton>
            </DialogActions>
          </ValidatedForm>
        </Dialog>
      )}
    </TokensPage>
  );
}
