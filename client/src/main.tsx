import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary';
import './index.css';
import './styles/print.css';
import './i18n';

// DEVELOPMENT ONLY (feature 055): shift the browser clock to the API's dev clock before anything reads the time.
// `import.meta.env.DEV` is the literal `false` in a production build, so the dynamic import is dropped.
const clockReady: Promise<unknown> = import.meta.env.DEV ? import('./dev/clock').then((m) => m.installDevClock()) : Promise.resolve();

void clockReady.then(() => {
  createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <ErrorBoundary>
        <React.Suspense fallback={<div className="flex h-screen items-center justify-center">Loading...</div>}>
          <App />
        </React.Suspense>
      </ErrorBoundary>
    </React.StrictMode>,
  );
});
