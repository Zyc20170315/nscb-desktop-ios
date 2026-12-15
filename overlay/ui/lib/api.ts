import { open } from '@tauri-apps/plugin-dialog';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { readDir, rename as fsRename } from '@tauri-apps/plugin-fs';
import { invoke } from '@tauri-apps/api/core';
import { openUrl } from '@tauri-apps/plugin-opener';

let cachedToolsDir: string | null = null;

export async function getToolsDir(): Promise<string> {
    if (!cachedToolsDir) {
        try {
            cachedToolsDir = await invoke<string>('get_tools_dir');
        } catch {
            cachedToolsDir = 'tools';
        }
    }
    return cachedToolsDir;
}

export async function getToolsDirOrNull(): Promise<string | null> {
    try {
        return await getToolsDir();
    } catch {
        return null;
    }
}

export async function hasKeys(): Promise<boolean> {
    try {
        return await invoke<boolean>('has_keys');
    } catch {
        return false;
    }
}

export async function hasBackend(): Promise<boolean> {
    try {
        return await invoke<boolean>('has_backend');
    } catch {
        return false;
    }
}

export async function importKeys(): Promise<{ ok: boolean; error?: string }> {
    const selected = await open({
        title: 'Select your encryption keys file',
        multiple: false,
        filters: [
            { name: 'Keys Files', extensions: ['keys', 'txt'] },
            { name: 'All Files', extensions: ['*'] },
        ],
    });
    if (!selected) return { ok: false };

    // The picker returns a file:// URI on iOS; Rust needs a plain path.
    const srcFile = normalizeFilePath(selected as string);
    try {
        await invoke('import_keys', { srcPath: srcFile });
        return { ok: true };
    } catch (e: any) {
        return { ok: false, error: `Failed to copy keys: ${e.message || e}` };
    }
}

export async function importBackend(): Promise<{ ok: boolean; error?: string }> {
    const selected = await open({
        title: 'Select nscb_rust backend binary',
        multiple: false,
    });
    if (!selected) return { ok: false };

    const srcFile = normalizeFilePath(selected as string);
    try {
        await invoke('import_nscb_binary', { srcPath: srcFile });
        return { ok: true };
    } catch (e: any) {
        return { ok: false, error: `Failed to import backend: ${e.message || e}` };
    }
}

export interface FileFilter {
    name: string;
    extensions: string[];
}

export async function selectFiles(filters?: FileFilter[]): Promise<string[]> {
    const result = await open({
        multiple: true,
        filters: filters || [
            { name: 'Switch Files', extensions: ['nsp', 'xci', 'nsz', 'xcz', 'ncz'] },
            { name: 'All Files', extensions: ['*'] },
        ],
    });
    if (!result) return [];
    return (result as string[]).map(normalizeFilePath);
}

export async function selectOutputDir(): Promise<string | null> {
    if (await isIos()) {
        const { pickFolder } = await import('./iosFolderPicker');
        return pickFolder({ start: await getDocumentsDir(), allowCreate: true });
    }
    const result = await open({
        directory: true,
        multiple: false,
    });
    return result as string | null;
}

// ---- iOS environment helpers ----

let cachedPlatform: string | null = null;
let cachedDocumentsDir: string | null = null;

/**
 * iOS/Android document pickers hand back `file://` (or `content://`) URIs,
 * while every Rust command (and the conversion engine) expects a plain
 * filesystem path. Percent-decoding is required as well, otherwise files with
 * spaces or non-ASCII characters silently fail to open.
 */
export function normalizeFilePath(value: string): string {
    if (!value) return value;
    if (value.startsWith('file://')) {
        try {
            const url = new URL(value);
            return decodeURIComponent(url.pathname);
        } catch {
            return decodeURIComponent(value.replace(/^file:\/\/(localhost)?/, ''));
        }
    }
    return value;
}

export async function isIos(): Promise<boolean> {
    if (!cachedPlatform) {
        try {
            cachedPlatform = await getPlatform();
        } catch {
            cachedPlatform = 'windows';
        }
    }
    return cachedPlatform === 'ios';
}

export function isIosSync(): boolean {
    return cachedPlatform === 'ios';
}

export function getCachedDocumentsDir(): string | null {
    return cachedDocumentsDir;
}

export async function getDocumentsDir(): Promise<string> {
    if (cachedDocumentsDir) return cachedDocumentsDir;
    try {
        cachedDocumentsDir = await invoke<string>('get_documents_dir');
    } catch {
        cachedDocumentsDir = '';
    }
    return cachedDocumentsDir;
}

export async function ensureDir(path: string): Promise<void> {
    await invoke('ensure_dir', { path });
}

export async function copyFile(source: string, destination: string): Promise<void> {
    await invoke('copy_file', { source, destination });
}

export async function removePath(path: string): Promise<void> {
    await invoke('remove_path', { path });
}

/**
 * Resolve the directory operation outputs are written to.
 *
 * On iOS the platform copy-based picker puts inputs into the app's temp
 * directory (invisible in the Files app), so outputs go to Documents/NSCB
 * instead. Synchronous so it can be plugged into existing render logic.
 */
export function iosOutputDir(fallback: string): string {
    if (cachedPlatform !== 'ios' || !cachedDocumentsDir) return fallback;
    return joinPath(cachedDocumentsDir, 'NSCB');
}

/**
 * Resolve platform + sandbox paths once before the first render, so the
 * synchronous helpers above have their answers ready.
 */
export async function prefetchEnvironment(): Promise<void> {
    try {
        cachedPlatform = await getPlatform();
    } catch {
        cachedPlatform = 'windows';
    }
    if (cachedPlatform === 'ios') {
        await getDocumentsDir();
    }
}

export async function openExternal(url: string): Promise<void> {
    await openUrl(url);
}

// GitHub release helpers

export interface ReleaseInfo {
    tag: string;
    downloadUrl: string;
}

export async function getPlatform(): Promise<string> {
    try {
        return await invoke<string>('get_platform');
    } catch {
        return 'windows';
    }
}

export async function fetchLatestRelease(): Promise<ReleaseInfo | null> {
    try {
        const platform = await getPlatform();
        const res = await fetch('https://api.github.com/repos/cxfcxf/nscb_rust/releases/latest');
        if (!res.ok) return null;
        const data = await res.json();
        const tag: string = data.tag_name ?? '';
        const assets = data.assets as any[];
        let asset: any;
        if (platform === 'macos') {
            asset = assets?.find((a: any) => typeof a.name === 'string' && a.name.includes('macos'));
        } else if (platform === 'linux') {
            asset = assets?.find((a: any) => typeof a.name === 'string' && a.name.includes('linux'));
        } else {
            asset = assets?.find((a: any) => typeof a.name === 'string' && a.name.endsWith('.exe'));
        }
        if (!asset?.browser_download_url) return null;
        return { tag, downloadUrl: asset.browser_download_url };
    } catch {
        return null;
    }
}

export async function downloadBackend(url: string): Promise<void> {
    await invoke('download_backend', { url });
}

export async function getInstalledVersion(): Promise<string | null> {
    try {
        const v = await invoke<string>('get_backend_version');
        return v || null;
    } catch {
        return null;
    }
}

export async function saveInstalledVersion(tag: string): Promise<void> {
    await invoke('save_backend_version', { version: tag });
}

export interface AppReleaseInfo {
    tag: string;
    url: string;
}

export async function fetchLatestAppRelease(): Promise<AppReleaseInfo | null> {
    try {
        const res = await fetch('https://api.github.com/repos/cxfcxf/nscb-desktop/releases/latest');
        if (!res.ok) return null;
        const data = await res.json();
        const tag: string = data.tag_name ?? '';
        const url: string = data.html_url ?? '';
        if (!tag) return null;
        return { tag, url };
    } catch {
        return null;
    }
}

export async function getSetting(key: string): Promise<string> {
    try {
        return await invoke<string>('get_setting', { key });
    } catch {
        return '';
    }
}

export async function saveSetting(key: string, value: string): Promise<void> {
    await invoke('save_setting', { key, value });
}

// ---- Filesystem helpers ----

export interface DirEntryInfo {
    name: string;
    isDirectory: boolean;
    path: string;
    size: number;
}

function joinPath(base: string, name: string): string {
    const sep = base.includes('\\') ? '\\' : '/';
    return base.replace(/[/\\]+$/, '') + sep + name;
}

export async function listDir(dirPath: string): Promise<DirEntryInfo[]> {
    if (await isIos()) {
        // The fs plugin is scoped to a fixed set of paths; on iOS arbitrary
        // folders inside Documents must be listed by the Rust side.
        return await invoke<DirEntryInfo[]>('list_dir', { path: dirPath });
    }
    const entries = await readDir(dirPath);
    return entries.map(e => ({
        name: e.name,
        isDirectory: e.isDirectory,
        path: joinPath(dirPath, e.name),
        size: 0,
    }));
}

export async function renameFile(oldPath: string, newPath: string): Promise<void> {
    await fsRename(oldPath, newPath);
}

/**
 * Desktop-only drag & drop is not available on iOS. Returning a no-op window
 * keeps the shared page components mount-safe there.
 */
export interface DragDropEventLike {
    payload: {
        type: string;
        paths: string[];
    };
}

export function getDragWindow(): {
    onDragDropEvent: (handler: (event: DragDropEventLike) => void) => Promise<() => void>;
} {
    if (cachedPlatform === 'ios') {
        return {
            onDragDropEvent: async () => () => {
                /* no-op on iOS */
            },
        };
    }
    return getCurrentWebviewWindow() as unknown as {
        onDragDropEvent: (handler: (event: DragDropEventLike) => void) => Promise<() => void>;
    };
}