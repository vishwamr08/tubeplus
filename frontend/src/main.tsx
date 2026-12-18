import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import { isNativeApp } from './native/capacitor';
import { loadDeviceSettings } from './utils/settings';
import { hydrateLocalFirstFromIDB } from './utils/indexedDb';

document.documentElement.lang = loadDeviceSettings().language;
void hydrateLocalFirstFromIDB();

if (import.meta.env.PROD && !isNativeApp() && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
