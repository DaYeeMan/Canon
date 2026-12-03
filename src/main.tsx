import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { allowsAuthOnPage, createCanonAuth } from './auth';
import { createLocationStore } from './location';
import './styles.css';

const root = document.querySelector<HTMLElement>('#root');
if (!root) throw new Error('Canon root element is missing');

const location = createLocationStore();
const auth = allowsAuthOnPage(window.location.origin, import.meta.env.DEV)
  ? createCanonAuth(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? import.meta.env.VITE_SUPABASE_ANON_KEY)
  : null;
createRoot(root).render(<StrictMode><App auth={auth} location={location} /></StrictMode>);
