/**
 * Runtime logging for the iOS build.
 *
 * Every entry is mirrored to `Documents/NSCB-logs/app.log` through the
 * `log_event` Rust command, plus a floating "日志 / Logs" button so a user can
 * read the log on-device even when the interface itself is broken.
 */
import { invoke } from '@tauri-apps/api/core';

function stringify(value: unknown): string {
    if (typeof value === 'string') return value;
    if (value instanceof Error) return value.stack ?? value.message;
    try {
        return JSON.stringify(value);
    } catch {
        return String(value);
    }
}

export function log(level: string, message: string): void {
    try {
        console.log(`[nscb][${level}] ${message}`);
    } catch {
        // ignore
    }
    try {
        void invoke('log_event', {
            timestamp: new Date().toISOString(),
            level,
            message,
        }).catch(() => {
            // the Rust side may not be ready yet; console already has it
        });
    } catch {
        // ignore
    }
}

export function installGlobalErrorLogging(): void {
    window.addEventListener('error', (event) => {
        const error = (event as ErrorEvent).error as Error | undefined;
        log(
            'ERROR',
            `${event.message} @ ${event.filename}:${event.lineno}:${event.colno} :: ${error?.stack ?? error?.message ?? ''}`,
        );
    });

    window.addEventListener('unhandledrejection', (event) => {
        const reason = (event as PromiseRejectionEvent).reason;
        log('REJECTION', stringify(reason));
    });

    const originalError = console.error.bind(console);
    console.error = (...args: unknown[]) => {
        try {
            log('CONSOLE', args.map(stringify).join(' '));
        } catch {
            // ignore
        }
        originalError(...args);
    };

    log('INFO', `webview ready; ua=${navigator.userAgent}`);
    log('INFO', `window size=${window.innerWidth}x${window.innerHeight} dpr=${window.devicePixelRatio}`);
}

let buttonInstalled = false;

/** A persistent, low-profile log viewer available from any screen. */
export function installLogButton(): void {
    if (buttonInstalled || document.getElementById('nscb-log-button')) return;
    buttonInstalled = true;

    const style = document.createElement('style');
    style.textContent = `
#nscb-log-button{position:fixed;left:10px;bottom:max(10px,env(safe-area-inset-bottom));z-index:10040;
  background:rgba(23,28,40,.92);color:#8b949e;border:1px solid #2d3646;border-radius:999px;
  padding:6px 12px;font:12px/1 inherit;letter-spacing:.02em}
#nscb-log-overlay{position:fixed;inset:0;z-index:10060;background:rgba(4,7,11,.96);display:flex;flex-direction:column;
  padding:max(12px,env(safe-area-inset-top)) 12px max(12px,env(safe-area-inset-bottom));box-sizing:border-box;color:#e6edf3}
#nscb-log-overlay .nscb-log-head{display:flex;align-items:center;gap:8px;font-weight:600;margin-bottom:8px}
#nscb-log-overlay .nscb-log-head .path{margin-left:auto;font-weight:400;font-size:11px;color:#8b949e;word-break:break-all}
#nscb-log-overlay pre{flex:1;overflow:auto;background:#0b0e14;border:1px solid #222b3a;border-radius:12px;padding:10px;
  font:11px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre-wrap;word-break:break-word;margin:0}
#nscb-log-overlay .nscb-log-foot{display:flex;gap:8px;margin-top:8px}
#nscb-log-overlay button{flex:1;padding:10px;border-radius:10px;border:1px solid #2d3646;background:#171c28;color:#e6edf3;font-size:13px}
#nscb-log-overlay button.primary{background:#00d4aa;border-color:#00d4aa;color:#04120f;font-weight:600}
`;
    document.head.appendChild(style);

    const button = document.createElement('button');
    button.id = 'nscb-log-button';
    button.textContent = '日志 / Logs';
    button.addEventListener('click', () => {
        void openLogPanel();
    });
    document.body.appendChild(button);
}

let logOverlay: HTMLElement | null = null;

export async function openLogPanel(): Promise<void> {
    if (logOverlay) logOverlay.remove();

    const overlay = document.createElement('div');
    overlay.id = 'nscb-log-overlay';
    overlay.innerHTML = `
        <div class="nscb-log-head">
            <span>运行日志 / Runtime log</span>
            <span class="path">Documents/NSCB-logs/app.log</span>
        </div>
        <pre>读取中… / loading…</pre>
        <div class="nscb-log-foot">
            <button class="primary" data-act="refresh">刷新 / Refresh</button>
            <button data-act="close">关闭 / Close</button>
        </div>`;
    document.body.appendChild(overlay);
    logOverlay = overlay;

    const pre = overlay.querySelector('pre') as HTMLPreElement;

    const load = async () => {
        try {
            const text = await invoke<string>('read_log', { maxLines: 500 });
            pre.textContent = text || '（日志为空 / log is empty）';
            pre.scrollTop = pre.scrollHeight;
        } catch (error) {
            pre.textContent = `读取日志失败 / failed to read log:\n${stringify(error)}`;
        }
    };

    (overlay.querySelector('[data-act="refresh"]') as HTMLButtonElement).addEventListener('click', () => {
        void load();
    });
    (overlay.querySelector('[data-act="close"]') as HTMLButtonElement).addEventListener('click', () => {
        overlay.remove();
        logOverlay = null;
    });

    await load();
}

/**
 * Shown by the boot watchdog when React produced no DOM at all. Collects the
 * on-device log plus viewport details so the user can report the failure
 * without a developer console.
 */
export async function showBlankScreenReport(): Promise<void> {
    const root = document.getElementById('root');
    const viewport = window.visualViewport;

    let logText = '';
    try {
        logText = await invoke<string>('read_log', { maxLines: 400 });
    } catch (error) {
        logText = `读取日志失败 / failed to read log: ${stringify(error)}`;
    }

    const report = [
        'NSCB Desktop iOS 诊断 / diagnostics',
        `userAgent  : ${navigator.userAgent}`,
        `innerSize  : ${window.innerWidth}x${window.innerHeight}`,
        `visualView : ${viewport ? `${viewport.width}x${viewport.height}` : 'n/a'}`,
        `docElement : ${document.documentElement.clientWidth}x${document.documentElement.clientHeight}`,
        `dpr        : ${window.devicePixelRatio}`,
        `rootChildren: ${root ? root.children.length : -1}`,
        `rootHtmlLen : ${root ? root.innerHTML.length : -1}`,
        `bodyHtmlLen : ${document.body.innerHTML.length}`,
        `appShell    : ${!!document.querySelector('.app-shell')}`,
        `setupScreen : ${!!document.querySelector('.setup-screen')}`,
        '',
        '--- app.log (tail) ---',
        logText,
    ].join('\n');

    const overlay = document.createElement('div');
    overlay.id = 'nscb-blank-report';
    overlay.style.cssText = [
        'position:fixed', 'inset:0', 'z-index:10080', 'background:rgba(4,7,11,.98)',
        'display:flex', 'flex-direction:column', 'padding:max(12px,env(safe-area-inset-top)) 12px max(12px,env(safe-area-inset-bottom))',
        'box-sizing:border-box', 'color:#e6edf3', 'font:13px/1.5 inherit',
    ].join(';');
    overlay.innerHTML = `
        <div style="font-weight:600;margin-bottom:8px">主界面未能渲染 / UI did not render</div>
        <div style="color:#8b949e;font-size:12px;margin-bottom:8px">
            下面是启动日志与视口信息。请把这段内容反馈给开发者。
        </div>
        <pre style="flex:1;overflow:auto;margin:0;background:#0b0e14;border:1px solid #222b3a;border-radius:12px;padding:10px;
            font:11px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre-wrap;word-break:break-word"></pre>
        <div style="display:flex;gap:8px;margin-top:8px">
            <button data-act="reload" style="flex:1;padding:10px;border-radius:10px;border:1px solid #00d4aa;background:#00d4aa;color:#04120f;font-weight:600">重新加载 / Reload</button>
            <button data-act="close" style="flex:1;padding:10px;border-radius:10px;border:1px solid #2d3646;background:#171c28;color:#e6edf3">关闭 / Close</button>
        </div>`;
    overlay.querySelector('pre')!.textContent = report;
    overlay.querySelector('[data-act="reload"]')!.addEventListener('click', () => window.location.reload());
    overlay.querySelector('[data-act="close"]')!.addEventListener('click', () => overlay.remove());
    document.body.appendChild(overlay);
}