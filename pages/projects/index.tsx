import { ProjectsPage } from '../../src/ui/components/projects';
import type { Props } from './index.server';

export default function ProjectsIndex({ projects }: Props) {
  return <ProjectsPage projects={projects} />;
}
