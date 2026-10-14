import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';
import './i18n';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <React.Suspense fallback={<div className="flex h-screen items-center justify-center" />}>
      <App />
    </React.Suspense>
  </React.StrictMode>
);
