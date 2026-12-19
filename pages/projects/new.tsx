import { LIMITS } from '../../src/schemas/limit-values';
import { CancelLink, Dialog, DialogActions, SubmitButton } from '../../src/ui/components/dialog';
import { TextField, ValidatedForm, useFieldErrors } from '../../src/ui/components/fields';
import { ProjectsPage } from '../../src/ui/components/projects';
import { PROJECT_MSG } from '../../src/ui/messages';
import type { Props } from './new.server';

export default function NewProject({ hub, values }: Props) {
  const errors = useFieldErrors();
  return (
    <ProjectsPage hub={hub}>
      <Dialog
        testId="project-create-dialog"
        title="プロジェクト作成"
        titleTestId="project-create-dialog-title"
        closeHref="/projects"
        closeTestId="project-create-dialog-close"
      >
        <ValidatedForm action="?create" testId="project-create-form" className="form-stack">
          <TextField
            id="project-name-input"
            labelTestId="project-name-label"
            errorId="project-name-error"
            label="プロジェクト名"
            name="name"
            defaultValue={values.name}
            required
            maxLength={LIMITS.name}
            error={errors.name}
            rules={{ required: PROJECT_MSG.nameRequired }}
          />
          <TextField
            id="project-repo-input"
            labelTestId="project-repo-label"
            errorId="project-repo-error"
            label="リポジトリ URL"
            name="repo_url"
            type="url"
            defaultValue={values.repo_url}
            maxLength={LIMITS.repoUrl}
            error={errors.repo_url}
            rules={{ type: PROJECT_MSG.repoInvalid }}
            hint={{ testId: 'project-repo-hint', text: '(任意)' }}
          />
          <DialogActions>
            <CancelLink href="/projects" testId="project-create-cancel" />
            <SubmitButton testId="project-create-submit">作成</SubmitButton>
          </DialogActions>
        </ValidatedForm>
      </Dialog>
    </ProjectsPage>
  );
}
