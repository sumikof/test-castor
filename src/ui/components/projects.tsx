// S-06 project list (also the backdrop of the S-07 create dialog at /projects/new).
import { Link } from '@void/react';
import type { ReactNode } from 'react';
import { PageFrame, useCapabilities } from './frame';
import { projectUrls } from '../urls';

export interface ProjectListItem {
  id: string;
  name: string;
  repoUrl: string | null;
  testcaseCount: number;
}

export function ProjectsPage({
  projects,
  children,
}: {
  projects: ReadonlyArray<ProjectListItem>;
  children?: ReactNode;
}) {
  const canCreate = useCapabilities().allows('project.write');
  return (
    <PageFrame>
      <div className="page-header">
        <h1 data-testid="page-title">プロジェクト一覧</h1>
        {canCreate && (
          <Link href="/projects/new" className="btn btn-primary" data-testid="project-create-button">
            新規プロジェクト
          </Link>
        )}
      </div>
      {projects.length === 0 ? (
        <div className="empty-state" data-testid="project-empty-state">
          <p>プロジェクトがありません</p>
          {canCreate && (
            <Link href="/projects/new" className="btn btn-primary" data-testid="project-empty-create">
              最初のプロジェクトを作成しましょう
            </Link>
          )}
        </div>
      ) : (
        <div className="table-scroll">
          <table data-testid="project-table">
            <thead>
              <tr>
                <th data-testid="project-table-header-name">名前</th>
                <th data-testid="project-table-header-repo">リポジトリ</th>
                <th data-testid="project-table-header-count">テスト数</th>
              </tr>
            </thead>
            <tbody>
              {projects.map((p) => (
                <tr key={p.id} data-testid={`project-row-${p.id}`}>
                  <td>
                    <Link href={projectUrls(p.id).testcases} data-testid={`project-name-${p.id}`}>
                      {p.name}
                    </Link>
                  </td>
                  <td className="cell-wrap">
                    {p.repoUrl ? (
                      <a href={p.repoUrl} target="_blank" rel="noreferrer" data-testid={`project-repo-${p.id}`}>
                        {p.repoUrl}
                      </a>
                    ) : (
                      <span data-testid={`project-repo-${p.id}`}>—</span>
                    )}
                  </td>
                  <td data-testid={`project-testcase-count-${p.id}`}>{p.testcaseCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {children}
    </PageFrame>
  );
}
