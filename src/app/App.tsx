import { useMemo } from 'react';
import { RouterProvider } from 'react-router/dom';
import { createAppRouter } from './router.tsx';
import { StoreProvider } from './store/store.tsx';

export function App() {
  const router = useMemo(() => createAppRouter(), []);
  return (
    <StoreProvider>
      <RouterProvider router={router} />
    </StoreProvider>
  );
}
