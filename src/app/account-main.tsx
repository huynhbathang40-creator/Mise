// Entry for account.html (path B). Renders only the account routes: no engine, no store, no data screens.
import { StrictMode, useMemo } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router/dom';
import '../ui/tokens/tokens.css';
import '../ui/glass/glass.css';
import '../ui/components/components.css';
import './app.css';
import { applySavedTheme } from '../ui/theme.ts';
import { createAccountRouter } from './account-router.tsx';

function AccountApp() {
  const router = useMemo(() => createAccountRouter(), []);
  return <RouterProvider router={router} />;
}

applySavedTheme();
const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');
createRoot(root).render(
  <StrictMode>
    <AccountApp />
  </StrictMode>,
);
