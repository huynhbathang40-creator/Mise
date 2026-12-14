// Entry for agents.html (ADR 0003). Owner: agent-console-engineer.
// Loads only the gate; the console chunk is imported after GET /api/agents/list answers 200 (docs/08 AC1.8).
// Public app code must never import from src/agents (ADR 0001, checked by scripts/check-boundaries.mjs).
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../ui/tokens/tokens.css';
import '../ui/glass/glass.css';
import { applySavedTheme } from '../ui/theme.ts';
import { Gate } from './gate.tsx';

applySavedTheme();
const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');
createRoot(root).render(
  <StrictMode>
    <Gate />
  </StrictMode>,
);
