import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { MoveBadgeDefs } from './components/MoveBadge';
import './styles/app.css';

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // ignore service worker registration error
    });
  });
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <MoveBadgeDefs />
    <App />
  </React.StrictMode>
);
