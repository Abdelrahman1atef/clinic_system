import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary';
import './index.css';
import './styles/print.css';
import './i18n';

// Issue #950: the first paint must not wait on the API. `render()` used to sit inside `clockReady.then(...)`, so a fetch that
// never answered - a proxy to a stopped API accepts the connection and says nothing - left the page blank forever: not the
// "Loading..." fallback, which is inside the render that never happened, and not an error either.
// Exported so the two boot cases (`test/main.boot-no-answer.test.tsx`, `test/main.dev-clock-offset.test.tsx`) can unmount the
// real root while their environment still exists. Without that, React's pending scheduler work runs after vitest has torn the
// jsdom environment down and throws `ReferenceError: window is not defined` - an unhandled error that fails the job while every
// test in it passes.
export const root = createRoot(document.getElementById('root')!);

const render = (clockOffsetMs: number) =>
  root.render(
    <React.StrictMode>
      <ErrorBoundary>
        <React.Suspense fallback={<div className="flex h-screen items-center justify-center">Loading...</div>}>
          {/* Feature 055: a dev-clock offset is only known after the first paint, so the app is mounted again once one arrives
              (the key). Everything that read `new Date()` during that first render - today's list, a form's default date - is
              then computed again against the shifted clock, which is the whole point of the feature. No offset, no second mount. */}
          <App key={clockOffsetMs} />
        </React.Suspense>
      </ErrorBoundary>
    </React.StrictMode>,
  );

render(0);

// DEVELOPMENT ONLY (feature 055): shift the browser clock to the API's dev clock. `import.meta.env.DEV` is the literal `false`
// in a production build, so the dynamic import is dropped. `installDevClock` gives up after a few seconds and marks the service
// as not answering, so a silent API shows the connection banner instead of holding anything back (issue #950).
const clockReady: Promise<number> = import.meta.env.DEV ? import('./dev/clock').then((m) => m.installDevClock()) : Promise.resolve(0);

void clockReady.then((offsetMs) => {
  if (offsetMs) render(offsetMs);
});
