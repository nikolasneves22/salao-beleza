import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';
createRoot(document.getElementById('root')!).render(<React.StrictMode><App/></React.StrictMode>);

// PWA: service worker só no site publicado (não no dev, para não guardar
// versão antiga enquanto você testa no VS Code). Dentro do app nativo
// (Capacitor) também não registra: os arquivos já vão dentro do app.
const isNative = !!(window as any).Capacitor?.isNativePlatform?.();
if (import.meta.env.PROD && !isNative && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => { /* sem SW o site funciona igual */ });
  });
}
