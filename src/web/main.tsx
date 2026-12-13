import React from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { App } from './App';
import { queryClient } from './lib/query';
import './styles.css';

const container = document.getElementById('root');
if (!container) throw new Error('缺少 #root 容器');

const bootParams = new URLSearchParams(window.location.search);
const bootToken = bootParams.get('t') ?? bootParams.get('token');
if (bootToken) {
  try {
    localStorage.setItem('yfy.token', bootToken);
  } catch {
    // storage unavailable
  }
  bootParams.delete('t');
  bootParams.delete('token');
  const rest = bootParams.toString();
  window.history.replaceState(null, '', `${window.location.pathname}${rest ? `?${rest}` : ''}`);
}

createRoot(container).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </React.StrictMode>,
);

// PWA shell for browser/mobile access; Electron keeps its own window.
if ('serviceWorker' in navigator && !window.yfy) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}
