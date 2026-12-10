import { createRoot } from 'react-dom/client';

function App() {
  // Allowed: VITE_-prefixed, non-secret config.
  const title = import.meta.env.VITE_APP_TITLE;
  // A mistake a teammate could make: it must come out as undefined, not the key.
  const key = import.meta.env.ANTHROPIC_API_KEY;
  if (import.meta.env.DEV) console.log('dev only: tree-shaken from production');
  return <main><h1>{title}</h1><p>{String(key)}</p><p>{import.meta.env.MODE}</p></main>;
}
createRoot(document.getElementById('root')).render(<App />);
