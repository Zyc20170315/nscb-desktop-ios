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

    // A UTF-8 BOM makes Vite's JSON/PostCSS config loader and some Tauri tools fail.
    for (const relative of [
        'package.json',
        'src-tauri/tauri.conf.json',
        'src-tauri/capabilities/default.json',
    ]) {
        stripBom(path.join(root, relative));
    }

    patchAppTsx();
    log('done');
}

function stripBom(file) {
    if (!existsSync(file)) return;
    const bytes = readFileSync(file);
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
        writeFileSync(file, bytes.subarray(3));
        log(`stripped BOM from ${path.relative(root, file)}`);
    }
}

/** Route the default output directory through the platform helper. */
function patchAppTsx() {
    const file = path.join(root, 'ui', 'App.tsx');
    const original = readFileSync(file, 'utf8');

    const needle = "setOutputDir(files.length > 0 ? getDirectory(files[0]) : '');";
    const replacement = "setOutputDir(files.length > 0 ? api.iosOutputDir(getDirectory(files[0])) : '');";
    const occurrences = original.split(needle).length - 1;

    if (occurrences === 0 && original.includes(replacement)) {
        log('App.tsx already patched');
        return;
    }
    if (occurrences !== 2) {
        throw new Error(
            `expected 2 output-directory hooks in ui/App.tsx, found ${occurrences} - upstream layout changed`,
        );
    }

    writeFileSync(file, original.split(needle).join(replacement));
    log('patched 2 output-directory hooks in ui/App.tsx');
}

await main();