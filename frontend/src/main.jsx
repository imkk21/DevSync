import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import './store/themeStore'; // keeps the theme in sync with the OS and the saved preference
import './index.css';
import { startServiceWorker } from './lib/push';

// After a deploy, a tab opened before it asks for files that no longer exist: load the new version,
// once (a second failure in a row is a real problem, which the error screen shows)
window.addEventListener('vite:preloadError', (e) => {
  try {
    if (Date.now() - Number(sessionStorage.getItem('devsync:reloaded')) < 30_000) return;
    sessionStorage.setItem('devsync:reloaded', Date.now());
  } catch { return; } // can't tell if we already tried, so don't risk a loop
  e.preventDefault();
  window.location.reload();
});

startServiceWorker(); // notifications and "Install app"

// Error reporting, only when a DSN is configured (loaded on its own, after the app)
if (import.meta.env.VITE_SENTRY_DSN) {
  import('@sentry/react').then((Sentry) => Sentry.init({ dsn: import.meta.env.VITE_SENTRY_DSN, environment: import.meta.env.MODE }));
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>
);
