import { defineHead } from 'void/handler';
import type { ErrorPageProps } from 'void/pages';

export const head = defineHead<ErrorPageProps>((_c, { error }) => ({
  title: error.status === 403 ? 'アクセス拒否' : error.status === 404 ? 'ページが見つかりません' : 'エラー',
}));
