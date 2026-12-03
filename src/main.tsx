import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { allowsAuthOnPage, createCanonAuth } from './auth';
import { createLocationStore } from './location';
import './styles.css';

const root = document.querySelector<HTMLElement>('#root');
if (!root) throw new Error('Canon root element is missing');

const location = createLocationStore();
const project = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? import.meta.env.VITE_SUPABASE_ANON_KEY;
const auth = allowsAuthOnPage(window.location.origin, import.meta.env.DEV) ? createCanonAuth(project, key) : null;
createRoot(root).render(<StrictMode><App auth={auth} demo={!project && !key} location={location} /></StrictMode>);
