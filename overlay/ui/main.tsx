import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './App.css';
import './ios.css';
import { prefetchEnvironment } from './lib/api';
import { initI18n } from './lib/i18n';
import { installFilesPage } from './lib/appFiles';
import { installGlobalErrorLogging, installLogButton, log, showBlankScreenReport } from './lib/logger';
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

    // Diagnostic probes: the previous build logged "render scheduled" and then
    // nothing, so record whether React actually produced DOM and how large the
    // viewport really is (white bars => viewport smaller than the screen).
    const probe = (tag: string): void => {
        const root = document.getElementById('root');
        const viewport = window.visualViewport;
        log(
            'DIAG',
            `${tag} readyState=${document.readyState} inner=${window.innerWidth}x${window.innerHeight}` +
                ` vv=${viewport ? `${viewport.width}x${viewport.height}` : 'n/a'}` +
                ` docEl=${document.documentElement.clientWidth}x${document.documentElement.clientHeight}` +
                ` dpr=${window.devicePixelRatio}` +
                ` rootChildren=${root ? root.children.length : -1}` +
                ` rootHtmlLength=${root ? root.innerHTML.length : -1}` +
                ` bodyRect=${JSON.stringify(document.body.getBoundingClientRect())}` +
                ` rootRect=${root ? JSON.stringify(root.getBoundingClientRect()) : 'n/a'}` +
                ` bodyBg=${getComputedStyle(document.body).backgroundColor}` +
                ` rootBg=${root ? getComputedStyle(root).backgroundColor : 'n/a'}` +
                ` appShell=${!!document.querySelector('.app-shell')}` +
                ` setupScreen=${!!document.querySelector('.setup-screen')}` +
                ` bodyHtmlLength=${document.body.innerHTML.length}`,
        );
    };
    window.setTimeout(() => probe('probe@300ms'), 300);
    window.setTimeout(() => probe('probe@1500ms'), 1500);
    window.setTimeout(() => probe('probe@5000ms'), 5000);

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

    // Watchdog: if React never produced DOM the user only sees a blank screen.
    // Surface the log + viewport facts directly on screen instead.
    window.setTimeout(() => {
        const root = document.getElementById('root');
        const children = root ? root.children.length : -1;
        log('INFO', `watchdog: rootChildren=${children}`);
        if (children <= 0) {
            log('ERROR', 'watchdog: root empty after 6s, showing diagnostics');
            void showBlankScreenReport();
        }
    }, 6000);
}

void main();