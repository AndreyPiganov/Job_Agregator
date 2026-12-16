import type { Metadata } from 'next';
import './styles.css';

export const metadata: Metadata = {
  title: 'Job Aggregator',
  description: 'Панель для работы с вакансиями и откликами HeadHunter',
};

export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="ru" suppressHydrationWarning><head>
    <script dangerouslySetInnerHTML={{ __html: "try{var t=localStorage.getItem('ja-theme');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t}catch{}" }} />
  </head><body>{children}</body></html>;
}
