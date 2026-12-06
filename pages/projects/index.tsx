import { ProjectsPage } from '../../src/ui/components/projects';
import type { Props } from './index.server';

export default function ProjectsIndex({ hub }: Props) {
  return <ProjectsPage hub={hub} />;
}
