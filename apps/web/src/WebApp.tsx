import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {useState} from 'react';
import App from './App';
import type {Lang} from './landing/i18n';

export default function WebApp({lang}: {lang: Lang}) {
  const [client] = useState(() => new QueryClient({defaultOptions: {queries: {retry: false, refetchOnWindowFocus: false}}}));
  return <QueryClientProvider client={client}><App lang={lang}/></QueryClientProvider>;
}
