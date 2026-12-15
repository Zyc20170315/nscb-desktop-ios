/**
 * In-app folder picker for iOS.
 *
 * The system document picker is copy-based (and cannot return a folder), so
 * folder selection happens inside the app over the visible Documents directory.
 * The same Documents folder is exposed in the Files app (UIFileSharingEnabled),
 * which is how files are moved in and out on iOS.
 */
import * as api from './api';

export interface FolderPickerOptions {
    title?: string;
    start?: string;
    allowCreate?: boolean;
}

const CSS = `
.nscb-fp-overlay{position:fixed;inset:0;background:rgba(0,0,0,.62);display:flex;align-items:center;justify-content:center;z-index:10000;padding:16px;box-sizing:border-box}
.nscb-fp-panel{width:min(560px,94vw);max-height:82vh;background:#111620;border:1px solid #283040;border-radius:16px;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 24px 60px rgba(0,0,0,.6);font-family:inherit}
.nscb-fp-head{display:flex;align-items:center;justify-content:space-between;padding:14px 16px;border-bottom:1px solid #222b3a;color:#e6edf3;font-size:15px;font-weight:600}
.nscb-fp-close{background:transparent;border:0;color:#8b949e;font-size:20px;line-height:1;cursor:pointer;padding:0 4px}
.nscb-fp-path{padding:10px 16px;color:#8b949e;font-size:12px;word-break:break-all;border-bottom:1px solid #222b3a}
.nscb-fp-list{flex:1;overflow:auto;padding:6px 8px;min-height:180px}
.nscb-fp-row{display:flex;align-items:center;gap:10px;padding:11px 10px;border-radius:10px;color:#e6edf3;font-size:14px;cursor:pointer}
.nscb-fp-row:active,.nscb-fp-row:hover{background:#1b2230}
.nscb-fp-row .nscb-fp-ico{color:#4ade80;font-size:15px}
.nscb-fp-empty{padding:24px;text-align:center;color:#8b949e;font-size:13px;line-height:1.6}
.nscb-fp-foot{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:12px 16px;border-top:1px solid #222b3a;background:#0e121b}
.nscb-fp-btn{padding:9px 14px;border-radius:10px;border:1px solid #2d3646;background:#171c28;color:#e6edf3;font-size:13px;cursor:pointer}
.nscb-fp-btn-primary{background:#00d4aa;border-color:#00d4aa;color:#04120f;font-weight:600}
.nscb-fp-btn:disabled{opacity:.45}
.nscb-fp-newinput{flex:1;min-width:120px;padding:8px 10px;border-radius:10px;border:1px solid #2d3646;background:#0b0e14;color:#e6edf3;font-size:13px}
`;

function ensureStyle(): void {
    if (document.getElementById('nscb-fp-style')) return;
    const style = document.createElement('style');
    style.id = 'nscb-fp-style';
    style.textContent = CSS;
    document.head.appendChild(style);
}

function joinPath(base: string, name: string): string {
    const sep = base.includes('\\') ? '\\' : '/';
    return base.replace(/[/\\]+$/, '') + sep + name;
}

function parentPath(path: string): string | null {
    const normalized = path.replace(/\\/g, '/').replace(/\/+$/, '');
    const idx = normalized.lastIndexOf('/');
    if (idx <= 0) return null;
    return normalized.substring(0, idx);
}

export function pickFolder(options: FolderPickerOptions = {}): Promise<string | null> {
    return new Promise<string | null>(async (resolve) => {
        ensureStyle();

        const docs = options.start || (await api.getDocumentsDir());
        let current = docs;

        const overlay = document.createElement('div');
        overlay.className = 'nscb-fp-overlay';
        overlay.innerHTML = `
            <div class="nscb-fp-panel">
                <div class="nscb-fp-head">
                    <span>${options.title || '选择文件夹 / Select folder'}</span>
                    <button class="nscb-fp-close" aria-label="close">×</button>
                </div>
                <div class="nscb-fp-path"></div>
                <div class="nscb-fp-list"></div>
                <div class="nscb-fp-foot">
                    <input class="nscb-fp-newinput" placeholder="新文件夹名称 / new folder" />
                    <button class="nscb-fp-btn nscb-fp-create">新建 / New</button>
                    <button class="nscb-fp-btn nscb-fp-btn-primary nscb-fp-use">使用此文件夹 / Use this folder</button>
                </div>
            </div>`;

        const pathEl = overlay.querySelector('.nscb-fp-path') as HTMLElement;
        const listEl = overlay.querySelector('.nscb-fp-list') as HTMLElement;
        const inputEl = overlay.querySelector('.nscb-fp-newinput') as HTMLInputElement;
        const createBtn = overlay.querySelector('.nscb-fp-create') as HTMLButtonElement;
        const useBtn = overlay.querySelector('.nscb-fp-use') as HTMLButtonElement;
        const closeBtn = overlay.querySelector('.nscb-fp-close') as HTMLButtonElement;

        const cleanup = (value: string | null) => {
            overlay.remove();
            resolve(value);
        };

        const render = async () => {
            pathEl.textContent = current;
            listEl.innerHTML = '<div class="nscb-fp-empty">读取中… / loading…</div>';

            const rows: HTMLElement[] = [];

            const up = parentPath(current);
            const inDocs = docs && (current === docs || current.startsWith(docs.replace(/\/+$/, '') + '/'));
            if (up && inDocs) {
                const row = document.createElement('div');
                row.className = 'nscb-fp-row';
                row.innerHTML = '<span class="nscb-fp-ico">↰</span><span>上一级 / Up</span>';
                row.addEventListener('click', () => {
                    current = up;
                    void render();
                });
                rows.push(row);
            }

            let entries: api.DirEntryInfo[] = [];
            try {
                entries = await api.listDir(current);
            } catch {
                entries = [];
            }

            const dirs = entries
                .filter((e) => e.isDirectory && !e.name.startsWith('.'))
                .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

            for (const dir of dirs) {
                const row = document.createElement('div');
                row.className = 'nscb-fp-row';
                row.innerHTML = '<span class="nscb-fp-ico">▸</span>';
                const label = document.createElement('span');
                label.textContent = dir.name;
                row.appendChild(label);
                row.addEventListener('click', () => {
                    current = dir.path;
                    void render();
                });
                rows.push(row);
            }

            listEl.innerHTML = '';
            if (rows.length === 0) {
                const empty = document.createElement('div');
                empty.className = 'nscb-fp-empty';
                empty.innerHTML = '此目录没有子文件夹。<br/>把游戏文件放进「文件」App 的 NSCB Desktop 目录即可。';
                listEl.appendChild(empty);
            } else {
                rows.forEach((row) => listEl.appendChild(row));
            }
        };

        createBtn.addEventListener('click', async () => {
            const name = inputEl.value.trim();
            if (!name) return;
            const target = joinPath(current, name);
            try {
                await api.ensureDir(target);
                inputEl.value = '';
                current = target;
                await render();
            } catch {
                // ignore; render shows the failure implicitly
            }
        });

        useBtn.addEventListener('click', () => cleanup(current));
        closeBtn.addEventListener('click', () => cleanup(null));
        overlay.addEventListener('click', (event) => {
            if (event.target === overlay) cleanup(null);
        });

        document.body.appendChild(overlay);
        await render();
    });
}