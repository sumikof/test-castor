import { TokensPage } from '../../../../src/ui/components/tokens';
import type { Props } from './index.server';

export default function TokensIndex({ project, tokens }: Props) {
  return <TokensPage project={project} tokens={tokens} />;
}
