/**
 * In-app file manager for iOS.
 *
 * The Files app only exposes an app's Documents folder when the build is
 * signed in a way iOS accepts (and sideloaded/unsigned setups vary), so the app
 * ships its own file page: browse the sandbox, import files through the system
 * picker, and export results through the system save sheet.
 *
 * Implemented as a self-contained overlay so it does not touch the upstream
 * React page registry.
 */
import { open, save } from '@tauri-apps/plugin-dialog';
import * as api from './api';
import { openLogPanel } from './logger';

const STYLE_ID = 'nscb-files-style';

const CSS = `
.nscb-files-overlay{position:fixed;inset:0;background:rgba(4,7,11,.94);z-index:10050;display:flex;flex-direction:column;
  padding:max(10px,env(safe-area-inset-top)) 10px max(10px,env(safe-area-inset-bottom));box-sizing:border-box;color:#e6edf3;font-family:inherit}
.nscb-files-panel{flex:1;display:flex;flex-direction:column;background:#0e121b;border:1px solid #283040;border-radius:16px;overflow:hidden}
.nscb-files-head{display:flex;align-items:center;gap:8px;padding:12px 14px;border-bottom:1px solid #222b3a;font-weight:600}
.nscb-files-head .nscb-files-close{margin-left:auto;background:transparent;border:0;color:#8b949e;font-size:22px;line-height:1;padding:0 4px}
.nscb-files-path{padding:8px 14px;color:#8b949e;font-size:12px;word-break:break-all;border-bottom:1px solid #222b3a}
.nscb-files-status{padding:6px 14px;font-size:12px;color:#4ade80;min-height:20px}
.nscb-files-list{flex:1;overflow:auto;padding:4px 6px}
.nscb-files-row{display:flex;align-items:center;gap:10px;padding:10px 8px;border-radius:10px;font-size:14px}
.nscb-files-row:active{background:#1b2230}
.nscb-files-row .nscb-files-ico{width:20px;text-align:center;color:#4ade80;flex:0 0 auto}
.nscb-files-row .nscb-files-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.nscb-files-row .nscb-files-size{color:#8b949e;font-size:11px;flex:0 0 auto}
.nscb-files-row .nscb-files-act{background:#171c28;border:1px solid #2d3646;color:#e6edf3;border-radius:8px;font-size:12px;padding:6px 9px;flex:0 0 auto}
.nscb-files-row .nscb-files-act.danger{color:#f87171;border-color:#513232}
.nscb-files-foot{display:flex;gap:8px;flex-wrap:wrap;padding:10px 12px;border-top:1px solid #222b3a;background:#0b0e14}
.nscb-files-btn{padding:9px 13px;border-radius:10px;border:1px solid #2d3646;background:#171c28;color:#e6edf3;font-size:13px}
.nscb-files-btn.primary{background:#00d4aa;border-color:#00d4aa;color:#04120f;font-weight:600}
.nscb-files-empty{padding:26px 16px;text-align:center;color:#8b949e;font-size:13px;line-height:1.7}
`;

function ensureStyle(): void {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = CSS;
    document.head.appendChild(style);
}

function joinPath(base: string, name: string): string {
    const sep = base.includes('\\') ? '\\' : '/';
    return base.replace(/[/\\]+$/, '') + sep + name;
}

function parentPath(path: string): string | null {
    const normalized = path.replace(/\\/g, '/').replace(/\/+$/, '');
    const index = normalized.lastIndexOf('/');
    if (index <= 0) return null;
    return normalized.substring(0, index);
}

function formatSize(bytes: number): string {
    if (!bytes) return '';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let value = bytes;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit += 1;
    }
    return `${value.toFixed(value >= 10 || unit === 0 ? 0 : 1)}${units[unit]}`;
}

function iconFor(name: string, isDirectory: boolean): string {
    if (isDirectory) return '📁';
    const ext = name.split('.').pop()?.toLowerCase() ?? '';
    if (['nsp', 'xci', 'nsz', 'xcz', 'ncz'].includes(ext)) return '🎮';
    if (ext === 'keys' || ext === 'txt') return '🔑';
    return '📄';
}

let buttonInstalled = false;

/**
 * Floating "文件 / Files" entry.
 *
 * Deliberately body-level: appending a nav item inside React's `.sidebar-nav`
 * made React and the mutation observer fight over the same container, which
 * froze the WebView after the key import step.
 */
export function installFilesButton(): void {
    if (buttonInstalled || document.getElementById('nscb-files-button')) return;
    buttonInstalled = true;

    ensureStyle();

    const styleId = 'nscb-files-button-style';
    if (!document.getElementById(styleId)) {
        const style = document.createElement('style');
        style.id = styleId;
        style.textContent = `
#nscb-files-button{position:fixed;right:10px;bottom:max(10px,env(safe-area-inset-bottom));z-index:10040;
  background:rgba(23,28,40,.92);color:#8b949e;border:1px solid #2d3646;border-radius:999px;
  padding:6px 12px;font:12px/1 inherit;letter-spacing:.02em}
`;
        document.head.appendChild(style);
    }

    const button = document.createElement('button');
    button.id = 'nscb-files-button';
    button.textContent = '文件 / Files';
    button.addEventListener('click', () => {
        void openFilesPanel();
    });
    document.body.appendChild(button);
}

let overlay: HTMLElement | null = null;
let currentDir = '';
let docsRoot = '';

export async function openFilesPanel(startDir?: string): Promise<void> {
    ensureStyle();
    docsRoot = await api.getDocumentsDir();
    currentDir = startDir || docsRoot;

    if (overlay) overlay.remove();

    overlay = document.createElement('div');
    overlay.className = 'nscb-files-overlay';
    overlay.innerHTML = `
        <div class="nscb-files-panel">
            <div class="nscb-files-head">
                <span>文件 / Files</span>
                <button class="nscb-files-close" aria-label="close">×</button>
            </div>
            <div class="nscb-files-path"></div>
            <div class="nscb-files-status"></div>
            <div class="nscb-files-list"></div>
            <div class="nscb-files-foot">
                <button class="nscb-files-btn primary" data-act="import">导入文件 / Import</button>
                <button class="nscb-files-btn" data-act="mkdir">新建文件夹 / New folder</button>
                <button class="nscb-files-btn" data-act="nscb">打开输出目录 / Open NSCB</button>
                <button class="nscb-files-btn" data-act="logs">运行日志 / Logs</button>
            </div>
        </div>`;
    document.body.appendChild(overlay);

    const pathEl = overlay.querySelector('.nscb-files-path') as HTMLElement;
    const statusEl = overlay.querySelector('.nscb-files-status') as HTMLElement;
    const listEl = overlay.querySelector('.nscb-files-list') as HTMLElement;

    const close = () => {
        overlay?.remove();
        overlay = null;
    };

    const setStatus = (text: string) => {
        statusEl.textContent = text;
    };

    (overlay.querySelector('.nscb-files-close') as HTMLButtonElement).addEventListener('click', close);

    const render = async () => {
        pathEl.textContent = currentDir;
        listEl.innerHTML = '<div class="nscb-files-empty">读取中… / loading…</div>';

        const rows: HTMLElement[] = [];

        const up = parentPath(currentDir);
        const insideDocs = docsRoot && (currentDir === docsRoot || currentDir.startsWith(docsRoot.replace(/\/+$/, '') + '/'));

        if (up && insideDocs) {
            const row = document.createElement('div');
            row.className = 'nscb-files-row';
            row.innerHTML = '<span class="nscb-files-ico">↰</span><span class="nscb-files-name">上一级 / Up</span>';
            row.addEventListener('click', () => {
                currentDir = up;
                void render();
            });
            rows.push(row);
        }

        let entries: api.DirEntryInfo[] = [];
        try {
            entries = await api.listDir(currentDir);
        } catch {
            entries = [];
        }

        const dirs = entries
            .filter((entry) => entry.isDirectory && !entry.name.startsWith('.'))
            .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
        const files = entries
            .filter((entry) => !entry.isDirectory && !entry.name.startsWith('.'))
            .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

        for (const dir of dirs) {
            const row = document.createElement('div');
            row.className = 'nscb-files-row';
            row.innerHTML = `<span class="nscb-files-ico">${iconFor(dir.name, true)}</span>`;
            const name = document.createElement('span');
            name.className = 'nscb-files-name';
            name.textContent = dir.name;
            row.appendChild(name);
            row.addEventListener('click', () => {
                currentDir = dir.path;
                void render();
            });
            rows.push(row);
        }

        for (const file of files) {
            const row = document.createElement('div');
            row.className = 'nscb-files-row';
            row.innerHTML = `<span class="nscb-files-ico">${iconFor(file.name, false)}</span>`;

            const name = document.createElement('span');
            name.className = 'nscb-files-name';
            name.textContent = file.name;
            row.appendChild(name);

            const size = document.createElement('span');
            size.className = 'nscb-files-size';
            size.textContent = formatSize(file.size);
            row.appendChild(size);

            const exportBtn = document.createElement('button');
            exportBtn.className = 'nscb-files-act';
            exportBtn.textContent = '导出 / Export';
            exportBtn.addEventListener('click', async (event) => {
                event.stopPropagation();
                await exportFile(file.path, file.name, setStatus, render);
            });
            row.appendChild(exportBtn);

            const deleteBtn = document.createElement('button');
            deleteBtn.className = 'nscb-files-act danger';
            deleteBtn.textContent = '删除';
            deleteBtn.addEventListener('click', async (event) => {
                event.stopPropagation();
                if (!window.confirm(`删除 ${file.name}？`)) return;
                try {
                    await api.removePath(file.path);
                    setStatus(`已删除 / deleted: ${file.name}`);
                } catch (error) {
                    setStatus(`删除失败 / failed: ${String(error)}`);
                }
                void render();
            });
            row.appendChild(deleteBtn);

            rows.push(row);
        }

        listEl.innerHTML = '';
        if (rows.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'nscb-files-empty';
            empty.innerHTML = '此文件夹是空的。<br/>点「导入文件」把 NSP/XCI/密钥文件放进应用。';
            listEl.appendChild(empty);
        } else {
            rows.forEach((row) => listEl.appendChild(row));
        }
    };

    (overlay.querySelector('[data-act="import"]') as HTMLButtonElement).addEventListener('click', async () => {
        try {
            const picked = await open({ multiple: true });
            if (!picked) return;
            const paths = (Array.isArray(picked) ? picked : [picked]).map(api.normalizeFilePath);
            let copied = 0;
            for (const source of paths) {
                const target = joinPath(currentDir, source.replace(/\\/g, '/').split('/').pop() || 'file');
                try {
                    await api.copyFile(source, target);
                    copied += 1;
                } catch (error) {
                    setStatus(`导入失败 / import failed: ${String(error)}`);
                }
            }
            setStatus(`已导入 ${copied} 个文件 / imported ${copied}`);
        } catch (error) {
            setStatus(`导入失败 / import failed: ${String(error)}`);
        }
        void render();
    });

    (overlay.querySelector('[data-act="mkdir"]') as HTMLButtonElement).addEventListener('click', async () => {
        const name = window.prompt('新文件夹名称 / new folder name');
        if (!name) return;
        try {
            await api.ensureDir(joinPath(currentDir, name));
            setStatus(`已创建 / created: ${name}`);
        } catch (error) {
            setStatus(`创建失败 / failed: ${String(error)}`);
        }
        void render();
    });

    (overlay.querySelector('[data-act="logs"]') as HTMLButtonElement).addEventListener('click', () => {
        void openLogPanel();
    });

    (overlay.querySelector('[data-act="nscb"]') as HTMLButtonElement).addEventListener('click', () => {
        currentDir = joinPath(docsRoot, 'NSCB');
        void api.ensureDir(currentDir).then(() => render());
    });

    await render();
}

async function exportFile(
    source: string,
    name: string,
    setStatus: (text: string) => void,
    refresh: () => Promise<void>,
): Promise<void> {
    try {
        const target = await save({ defaultPath: name });
        if (!target) return;
        const destination = api.normalizeFilePath(typeof target === 'string' ? target : String(target));
        await api.copyFile(source, destination);
        setStatus(`已导出 / exported: ${destination.split('/').pop()}`);
    } catch (error) {
        setStatus(`导出失败 / export failed: ${String(error)}`);
    }
    void refresh;
}