import { CancelLink, Dialog, DialogActions, SubmitButton } from '../../../../../src/ui/components/dialog';
import { TokensPage } from '../../../../../src/ui/components/tokens';
import { projectUrls } from '../../../../../src/ui/urls';
import type { Props } from './revoke-confirm.server';

export default function RevokeConfirm({ project, tokens, token }: Props) {
  const list = projectUrls(project.id).tokens;
  return (
    <TokensPage project={project} tokens={tokens}>
      <Dialog
        testId="token-revoke-confirm-dialog"
        title="トークンの失効"
        closeHref={list}
        tone="danger"
        description={
          <>
            <p data-testid="token-revoke-confirm-message">
              トークン「{token.name}」を失効させますか？失効後は即座に認証が拒否されます
            </p>
            <p className="hint">この操作は取り消せません。必要なら新しいトークンを発行してください。</p>
          </>
        }
      >
        <form method="post" action="?revoke" data-testid="token-revoke-confirm-form">
          <DialogActions>
            <CancelLink href={list} testId="token-revoke-confirm-cancel" />
            <SubmitButton testId="token-revoke-confirm-execute" variant="danger">
              失効
            </SubmitButton>
          </DialogActions>
        </form>
      </Dialog>
    </TokensPage>
  );
}
