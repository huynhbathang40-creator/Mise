// PLACEHOLDER (wave 0) for agents.html. Owner: agent-console-engineer (gate.tsx, console/**).
// Public app code must never import from here (ADR 0001, 0003).
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../ui/tokens/tokens.css';
import '../ui/glass/glass.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');
createRoot(root).render(
  <StrictMode>
    <main id="main" className="card">
      <h1>Mise Agent Console</h1>
      <p>Owner only. Under construction.</p>
    </main>
  </StrictMode>,
);
