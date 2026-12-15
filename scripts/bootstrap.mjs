#!/usr/bin/env node
/**
 * Assemble the iOS source tree.
 *
 * This repository is a *port overlay* on top of the upstream desktop app:
 * the unchanged React/Rust sources are pulled from a pinned upstream commit,
 * then the iOS-specific overlay files are copied on top and the two
 * platform-specific hooks in `ui/App.tsx` are applied.
 *
 * Pinning by commit SHA keeps the build reproducible even if upstream moves.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const UPSTREAM_REPO = 'cxfcxf/nscb-desktop';
const UPSTREAM_SHA = '8a3de343097fe46789498bd83514bc4ba3b64cf9';

// Files/dirs taken verbatim from upstream.
const UPSTREAM_PATHS = [
    'index.html',
    'tsconfig.json',
    'ui',
    'src-tauri/build.rs',
    'src-tauri/src/main.rs',
    'src-tauri/icons',
];

const root = process.cwd();
const staging = path.join(root, '.upstream');
const tarball = path.join(staging, 'upstream.tar.gz');

function log(message) {
    console.log(`[bootstrap] ${message}`);
}

async function download(url, target) {
    const response = await fetch(url, { redirect: 'follow' });
    if (!response.ok) {
        throw new Error(`download failed: ${url} -> HTTP ${response.status}`);
    }
    writeFileSync(target, Buffer.from(await response.arrayBuffer()));
}

async function main() {
    if (existsSync(path.join(root, 'ui', 'App.tsx')) && process.env.FORCE_BOOTSTRAP !== '1') {
        log('source tree already present (set FORCE_BOOTSTRAP=1 to refresh)');
    } else {
        rmSync(staging, { recursive: true, force: true });
        mkdirSync(staging, { recursive: true });

        const url = `https://codeload.github.com/${UPSTREAM_REPO}/tar.gz/${UPSTREAM_SHA}`;
        log(`downloading upstream ${UPSTREAM_REPO}@${UPSTREAM_SHA.slice(0, 8)}`);
        await download(url, tarball);

        const extracted = path.join(staging, 'src');
        mkdirSync(extracted, { recursive: true });
        execFileSync('tar', ['-xzf', tarball, '-C', extracted], { stdio: 'inherit' });

        const top = readdirSync(extracted).find((entry) =>
            path.isAbsolute(entry) === false && existsSync(path.join(extracted, entry, 'ui')),
        );
        if (!top) throw new Error('upstream tarball layout not recognised');

        for (const relative of UPSTREAM_PATHS) {
            const from = path.join(extracted, top, relative);
            const to = path.join(root, relative);
            if (!existsSync(from)) {
                throw new Error(`upstream is missing ${relative}`);
            }
            mkdirSync(path.dirname(to), { recursive: true });
            cpSync(from, to, { recursive: true });
            log(`copied upstream ${relative}`);
        }
    }

    // iOS overlay replaces / adds platform specific files.
    const overlay = path.join(root, 'overlay');
    if (!existsSync(overlay)) throw new Error('overlay/ directory missing');
    cpSync(overlay, root, { recursive: true, force: true });
    log('applied iOS overlay');

    // A UTF-8 BOM makes Vite's JSON/PostCSS config loader, tsc and some Tauri
    // tools fail, so strip it from every overlayed file.
    walkFiles(overlay, (file) => {
        const relative = path.relative(overlay, file);
        stripBom(path.join(root, relative));
    });

    patchAppTsx();
    patchIndexHtml();
    log('done');
}

function walkFiles(dir, callback) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (entry.name === 'node_modules' || entry.name === '.git') continue;
            walkFiles(full, callback);
        } else {
            callback(full);
        }
    }
}

function stripBom(file) {
    if (!existsSync(file)) return;
    const bytes = readFileSync(file);
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
        writeFileSync(file, bytes.subarray(3));
        log(`stripped BOM from ${path.relative(root, file)}`);
    }
}

/** Platform hooks applied to the upstream React entry points. */
function patchAppTsx() {
    const file = path.join(root, 'ui', 'App.tsx');
    let source = readFileSync(file, 'utf8');
    const before = source;

    // 1) Route the default output directory through the platform helper.
    const outNeedle = "setOutputDir(files.length > 0 ? getDirectory(files[0]) : '');";
    const outReplacement = "setOutputDir(files.length > 0 ? api.iosOutputDir(getDirectory(files[0])) : '');";
    const outCount = source.split(outNeedle).length - 1;
    if (outCount > 0) {
        if (outCount !== 2) {
            throw new Error(`expected 2 output-directory hooks in ui/App.tsx, found ${outCount}`);
        }
        source = source.split(outNeedle).join(outReplacement);
    }

    // 2) Drag & drop does not exist on iOS; use the platform-safe no-op window.
    const importNeedle = "import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';\n";
    if (source.includes(importNeedle)) {
        source = source.replace(importNeedle, '');
    }
    const dragNeedle = 'const appWindow = getCurrentWebviewWindow();';
    if (source.includes(dragNeedle)) {
        source = source.replace(dragNeedle, 'const appWindow = api.getDragWindow();');
    }

    // 3) Isolate each page behind an error boundary: one broken page must not
    //    blank the whole app (previously a crash in any DropZone killed it).
    const apiImport = "import * as api from './lib/api';";
    if (!source.includes("from './lib/ErrorBoundary'")) {
        if (!source.includes(apiImport)) {
            throw new Error('ui/App.tsx: api import anchor not found');
        }
        source = source.replace(apiImport, `${apiImport}\nimport { ErrorBoundary } from './lib/ErrorBoundary';`);
    }

    const pageOpen = '<PageComponent />';
    if (source.split(pageOpen).length - 1 === 1) {
        source = source.replace(pageOpen, '<ErrorBoundary><PageComponent /></ErrorBoundary>');
    }
    const settingsOpen = '<SettingsPage onBackendChanged={refreshBackendState} />';
    if (source.split(settingsOpen).length - 1 === 1) {
        source = source.replace(
            settingsOpen,
            '<ErrorBoundary><SettingsPage onBackendChanged={refreshBackendState} /></ErrorBoundary>',
        );
    }


    // 4) Logging hooks: a build that only logs "render scheduled" and then
    //    shows a blank screen cannot be debugged, so instrument boot + render.
    if (!source.includes("from './lib/logger'")) {
        if (!source.includes(apiImport)) {
            throw new Error('ui/App.tsx: api import anchor not found');
        }
        source = source.replace(apiImport, `${apiImport}\nimport { log } from './lib/logger';`);
    }

    const initNeedle = 'await runner.init();';
    if (source.split(initNeedle).length - 1 === 1) {
        source = source.replace(
            initNeedle,
            `log('APP', 'init: start');
            await Promise.race([
                runner.init().then(() => log('APP', 'init: runner ready')),
                new Promise<void>((resolve) =>
                    setTimeout(() => {
                        log('APP', 'init: runner init timeout after 6s');
                        resolve();
                    }, 6000),
                ),
            ]);`,
        );
    }

    const setupNeedle = 'applySetupState(await checkSetupState());';
    if (source.split(setupNeedle).length - 1 === 1) {
        source = source.replace(
            setupNeedle,
            `const setupState = await checkSetupState();
            log('APP', 'init: setup ' + JSON.stringify(setupState));
            applySetupState(setupState);`,
        );
    }

    const loadingNeedle = '            setLoading(false);';
    if (source.split(loadingNeedle).length - 1 === 1) {
        source = source.replace(
            loadingNeedle,
            `            log('APP', 'init: loading -> false');
            setLoading(false);`,
        );
    }

    const renderNeedle = '    const [appUpdate, setAppUpdate] = useState<{ tag: string; url: string } | null>(null);';
    if (source.split(renderNeedle).length - 1 === 1) {
        source = source.replace(
            renderNeedle,
            `${renderNeedle}
    log('APP', 'render loading=' + loading + ' tools=' + String(toolsDir) + ' keys=' + hasKeysState);`,
        );
    }

    // 5) Mount only pages the user has visited. Mounting all 12 operation
    //    pages at once (each with effects + listeners) froze the iOS WebView
    //    right after setup finished. Visited pages stay mounted to keep state.
    if (!source.includes('visitedPagesRef')) {
        const mapRegex = /\{Object\.entries\(PAGES\)\.map\(\(\[id, PageComponent\]\) => \(\s*<div key=\{id\} style=\{\{ display: activePage === id \? 'block' : 'none' \}\}>\s*(?:<ErrorBoundary>)?\s*<PageComponent \/>\s*(?:<\/ErrorBoundary>)?\s*<\/div>\s*\)\)\}/;
        if (!mapRegex.test(source)) {
            throw new Error('ui/App.tsx: page map anchor not found');
        }
        source = source.replace(
            mapRegex,
            `{(() => {
                    const visited = visitedPagesRef.current;
                    visited.add(activePage);
                    return Object.entries(PAGES)
                        .filter(([id]) => visited.has(id))
                        .map(([id, PageComponent]) => (
                            <div key={id} style={{ display: activePage === id ? 'block' : 'none' }}>
                                <ErrorBoundary><PageComponent /></ErrorBoundary>
                            </div>
                        ));
                })()}`,
        );
    }

    const refNeedle = "    const [appUpdate, setAppUpdate] = useState<{ tag: string; url: string } | null>(null);";
    if (source.split(refNeedle).length - 1 === 1 && !source.includes('const visitedPagesRef')) {
        source = source.replace(
            refNeedle,
            `${refNeedle}
    const visitedPagesRef = useRef<Set<string>>(new Set(['compress']));`,
        );
    }

    // 6) Language selector, rendered by React inside the upstream settings page.
    //    (DOM injection into .settings-grid caused an infinite re-append loop.)
    if (!source.includes("from './lib/LanguageSetting'")) {
        if (!source.includes(apiImport)) {
            throw new Error('ui/App.tsx: api import anchor not found');
        }
        source = source.replace(
            apiImport,
            `${apiImport}\nimport { LanguageSetting } from './lib/LanguageSetting';`,
        );
    }

    const gridNeedle = '            <div className="settings-grid">';
    if (source.split(gridNeedle).length - 1 === 1 && !source.includes('<LanguageSetting />')) {
        source = source.replace(gridNeedle, `${gridNeedle}\n                <LanguageSetting />`);
    }
    if (source === before) {
        log('ui/App.tsx already patched');
        return;
    }

    writeFileSync(file, source);
    log('patched ui/App.tsx (output dir, drag & drop, page error boundaries)');
}

/** Make the WebView use the full screen (fixes white bars on notched iPhones). */
function patchIndexHtml() {
    const file = path.join(root, 'index.html');
    if (!existsSync(file)) return;
    let source = readFileSync(file, 'utf8');
    if (source.includes('viewport-fit=cover')) return;

    const needle = 'content="width=device-width, initial-scale=1.0"';
    if (!source.includes(needle)) {
        log('index.html: viewport meta not recognised, skipping');
        return;
    }
    source = source.replace(needle, 'content="width=device-width, initial-scale=1.0, viewport-fit=cover"');
    source = source.replace('<html lang="en">', '<html lang="zh-CN">');
    writeFileSync(file, source);
    log('patched index.html (viewport-fit=cover)');
}
await main();