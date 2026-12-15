#!/usr/bin/env node
/**
 * Vendor the NSCB conversion engine (`nscb_rust`) into the app.
 *
 * iOS forbids spawning the desktop sidecar, so the engine is linked in-process.
 * The upstream crate is fetched at a pinned commit and then patched with two
 * small additions used by the iOS bridge:
 *
 *   1. `nscb::run_argv()` - an entry point that returns an error instead of
 *      terminating the process.
 *   2. A cooperative cancellation flag checked while copying data, so the UI
 *      "Cancel" button works without `kill()`.
 *
 * Every patch is asserted, so an upstream change fails the build loudly instead
 * of silently producing a broken binary.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const ENGINE_REPO = 'cxfcxf/nscb_rust';
const ENGINE_SHA = 'dccd87754042e425a005eb3a35a36a30b4899313';

const root = process.cwd();
const vendorDir = path.join(root, 'src-tauri', 'vendor', 'nscb');
const vendorSrc = path.join(vendorDir, 'src');
const staging = path.join(root, '.engine');

function log(message) {
    console.log(`[engine] ${message}`);
}

function replaceOnce(haystack, search, replacement, label) {
    const count = haystack.split(search).length - 1;
    if (count !== 1) {
        throw new Error(`${label}: expected 1 occurrence, found ${count}`);
    }
    return haystack.replace(search, replacement);
}

function replaceMany(haystack, search, replacement, expected, label) {
    const count = haystack.split(search).length - 1;
    if (count !== expected) {
        throw new Error(`${label}: expected ${expected} occurrences, found ${count}`);
    }
    return haystack.split(search).join(replacement);
}

async function download(url, target) {
    const response = await fetch(url, { redirect: 'follow' });
    if (!response.ok) throw new Error(`download failed: ${url} -> HTTP ${response.status}`);
    writeFileSync(target, Buffer.from(await response.arrayBuffer()));
}

const CARGO_TOML = `[package]
name = "nscb"
version = "0.1.18"
edition = "2021"
description = "NSC_BUILDER core functions rust port (vendored in-process for iOS)"
license = "MIT"

[lib]
name = "nscb"
path = "src/lib.rs"

[dependencies]
clap = { version = "4", features = ["derive"] }
thiserror = "2"
byteorder = "1"
aes = "0.8"
sha2 = "0.10"
hex = "0.4"
zstd = "0.13"
indicatif = "0.17"
tempfile = "3"
log = "0.4"
env_logger = "0.11"
regex = "1.12.3"
console = "0.15"
getrandom = "0.3"
# native-tls maps to Security.framework on Apple platforms (required on iOS)
reqwest = { version = "0.12", default-features = false, features = ["blocking", "native-tls"] }
serde = { version = "1", features = ["derive"] }
serde_json = "1"
rsa = "0.9"
`;

const CANCEL_RS = `// Cooperative cancellation for in-process (mobile) execution.
use std::sync::atomic::{AtomicBool, Ordering};

static CANCELLED: AtomicBool = AtomicBool::new(false);

pub fn reset() {
    CANCELLED.store(false, Ordering::SeqCst);
}

pub fn cancel() {
    CANCELLED.store(true, Ordering::SeqCst);
}

pub fn is_cancelled() -> bool {
    CANCELLED.load(Ordering::SeqCst)
}

pub fn check() -> std::io::Result<()> {
    if is_cancelled() {
        Err(std::io::Error::new(
            std::io::ErrorKind::Interrupted,
            "operation cancelled by user",
        ))
    } else {
        Ok(())
    }
}
`;

const RUN_ARGV = `
/// Run the CLI in-process from a raw argument vector (used by the iOS bridge).
///
/// Returns \`Err\` instead of terminating the process so the host app stays alive.
pub fn run_argv(argv: Vec<String>) -> crate::error::Result<()> {
    use clap::Parser;

    let mut full: Vec<String> = Vec::with_capacity(argv.len() + 1);
    full.push("nscb".to_string());
    full.extend(argv);

    let args = cli::Args::try_parse_from(full)
        .map_err(|e| crate::error::NscbError::Other(e.to_string()))?;

    cli::dispatch(args)
}
`;

async function main() {
    if (existsSync(path.join(vendorSrc, 'util', 'cancel.rs')) && process.env.FORCE_VENDOR !== '1') {
        log('engine already vendored (set FORCE_VENDOR=1 to refresh)');
        return;
    }

    rmSync(vendorDir, { recursive: true, force: true });
    rmSync(staging, { recursive: true, force: true });
    mkdirSync(staging, { recursive: true });
    mkdirSync(vendorDir, { recursive: true });

    const tarball = path.join(staging, 'engine.tar.gz');
    const url = `https://codeload.github.com/${ENGINE_REPO}/tar.gz/${ENGINE_SHA}`;
    log(`downloading engine ${ENGINE_REPO}@${ENGINE_SHA.slice(0, 8)}`);
    await download(url, tarball);

    const extracted = path.join(staging, 'src');
    mkdirSync(extracted, { recursive: true });
    execFileSync('tar', ['-xzf', tarball, '-C', extracted], { stdio: 'inherit' });

    const top = readdirSync(extracted).find((entry) =>
        existsSync(path.join(extracted, entry, 'src', 'lib.rs')),
    );
    if (!top) throw new Error('engine tarball layout not recognised');

    cpSync(path.join(extracted, top, 'src'), vendorSrc, { recursive: true });
    rmSync(path.join(vendorSrc, 'main.rs'), { force: true });
    log('copied engine sources');

    writeFileSync(path.join(vendorDir, 'Cargo.toml'), CARGO_TOML);
    writeFileSync(path.join(vendorSrc, 'util', 'cancel.rs'), CANCEL_RS);

    // 1) error type gains a generic variant (clap errors, cancellation reason)
    const errorRs = path.join(vendorSrc, 'error.rs');
    let errorSource = readFileSync(errorRs, 'utf8');
    errorSource = replaceOnce(
        errorSource,
        '    #[error("JSON error: {0}")]\n    Json(String),\n',
        '    #[error("JSON error: {0}")]\n    Json(String),\n\n    #[error("{0}")]\n    Other(String),\n',
        'error.rs',
    );
    writeFileSync(errorRs, errorSource);

    // 2) register the cancel module
    const utilMod = path.join(vendorSrc, 'util', 'mod.rs');
    writeFileSync(
        utilMod,
        replaceOnce(
            readFileSync(utilMod, 'utf8'),
            'pub mod align;',
            'pub mod align;\npub mod cancel;',
            'util/mod.rs',
        ),
    );

    // 3) cancellation checks inside the data copy loops
    const utilIo = path.join(vendorSrc, 'util', 'io.rs');
    writeFileSync(
        utilIo,
        replaceMany(
            readFileSync(utilIo, 'utf8'),
            '    while remaining > 0 {\n        let to_read = buf.len().min(remaining as usize);',
            '    while remaining > 0 {\n        crate::util::cancel::check()?;\n        let to_read = buf.len().min(remaining as usize);',
            2,
            'util/io.rs copy loops',
        ),
    );

    // 4) reset the flag whenever a dispatch starts
    const cliRs = path.join(vendorSrc, 'cli.rs');
    writeFileSync(
        cliRs,
        replaceOnce(
            readFileSync(cliRs, 'utf8'),
            'pub fn dispatch(args: Args) -> Result<()> {',
            'pub fn dispatch(args: Args) -> Result<()> {\n    crate::util::cancel::reset();',
            'cli.rs dispatch',
        ),
    );

    // 5) in-process entry point
    const libRs = path.join(vendorSrc, 'lib.rs');
    writeFileSync(libRs, readFileSync(libRs, 'utf8') + RUN_ARGV);

    log('patched engine for in-process execution');
    log('done');
}

await main();