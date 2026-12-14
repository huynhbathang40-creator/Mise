import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../ui/tokens/tokens.css';
import '../ui/glass/glass.css';
import '../ui/components/components.css';
import './app.css';
import { applySavedTheme } from '../ui/theme.ts';
import { App } from './App.tsx';

applySavedTheme();
const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
