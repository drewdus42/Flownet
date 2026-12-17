import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import './styles/flownet.css';

// Ensure Firefox's chrome:// startupCache never serves a stale app.css after rebuilds
try {
  const existing = document.querySelector<HTMLLinkElement>(
    'link[rel="stylesheet"][href*="dist/app.css"]'
  );
  if (existing) {
    const baseHref = existing.getAttribute('href')?.split('?')[0] || 'chrome://flownet/content/dist/app.css';
    const fresh = document.createElementNS(
      'http://www.w3.org/1999/xhtml',
      'link'
    ) as HTMLLinkElement;
    fresh.rel = 'stylesheet';
    fresh.href = `${baseHref}?v=${Date.now()}`;
    fresh.onload = () => existing.remove();
    document.head.appendChild(fresh);
  }
} catch {
  // ignore
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
