import type { Metadata } from 'next';
import './styles.css';

export const metadata: Metadata = {
  title: 'Job Aggregator',
  description: 'Панель для работы с вакансиями и откликами HeadHunter',
};

export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="ru"><body>{children}</body></html>;
}
