import { UsersPage } from '../../../src/ui/components/users';
import type { Props } from './index.server';

export default function UsersIndex({ users }: Props) {
  return <UsersPage users={users} />;
}
