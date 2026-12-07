import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { ErrorBoundary } from './ui/ErrorBoundary';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);

// a screen's code missing just after an update (this page is an older copy): load the page again,
// once (index.html does the same for the first files)
window.addEventListener('vite:preloadError', (e) => {
  if (sessionStorage.getItem('pw:reloaded')) return;
  e.preventDefault();
  sessionStorage.setItem('pw:reloaded', '1');
  location.reload();
});
setTimeout(() => sessionStorage.removeItem('pw:reloaded'), 15_000);

// the installed app works offline (see public/sw.js)
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {}));
}
