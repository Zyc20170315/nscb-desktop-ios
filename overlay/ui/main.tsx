import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './App.css';
import './ios.css';
import { prefetchEnvironment } from './lib/api';
import { initI18n } from './lib/i18n';
import { installFilesPage } from './lib/appFiles';
import { installGlobalErrorLogging, installLogButton, log } from './lib/logger';
import { ErrorBoundary } from './lib/ErrorBoundary';

// iOS: resolve platform + sandbox paths before first paint so the synchronous
// output-directory helper used by the pages already knows the Documents path.
async function main(): Promise<void> {
    installGlobalErrorLogging();
    installLogButton();
    log('INFO', 'boot: module start');

    try {
        await prefetchEnvironment();
        log('INFO', 'boot: environment resolved');
    } catch (error) {
        log('ERROR', `boot: prefetchEnvironment failed: ${String(error)}`);
    }

    const rootElement = document.getElementById('root');
    if (!rootElement) {
        log('ERROR', 'boot: #root element missing');
        return;
    }

    createRoot(rootElement).render(
        <StrictMode>
            <ErrorBoundary>
                <App />
            </ErrorBoundary>
        </StrictMode>
    );
    log('INFO', 'boot: React render scheduled');

    void initI18n()
        .then(() => log('INFO', 'boot: i18n ready'))
        .catch((error) => log('ERROR', `boot: i18n failed: ${String(error)}`));

    // Add the in-app file manager entry to the sidebar once React has mounted.
    const mountFilesNav = (attempt = 0): void => {
        try {
            installFilesPage();
        } catch (error) {
            log('ERROR', `boot: installFilesPage failed: ${String(error)}`);
        }
        if (!document.querySelector('[data-nscb-files-nav]') && attempt < 40) {
            window.setTimeout(() => mountFilesNav(attempt + 1), 250);
        } else if (attempt === 0) {
            log('INFO', 'boot: files nav installed');
        }
    };
    mountFilesNav();
}

void main();