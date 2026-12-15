import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './App.css';
import './ios.css';
import { prefetchEnvironment } from './lib/api';
import { initI18n } from './lib/i18n';
import { installFilesPage } from './lib/appFiles';

// iOS: resolve platform + sandbox paths before first paint so the synchronous
// output-directory helper used by the pages already knows the Documents path.
async function main(): Promise<void> {
    await prefetchEnvironment();

    createRoot(document.getElementById('root')!).render(
        <StrictMode>
            <App />
        </StrictMode>
    );

    // Interface language: 中文 / English, switchable in Settings -> Language.
    void initI18n();

    // Add the in-app file manager entry to the sidebar once React has mounted.
    const mountFilesNav = (attempt = 0): void => {
        installFilesPage();
        if (!document.querySelector('[data-nscb-files-nav]') && attempt < 40) {
            window.setTimeout(() => mountFilesNav(attempt + 1), 250);
        }
    };
    mountFilesNav();
}

void main();