//! In-process execution of the NSCB engine on iOS.
//!
//! iOS does not allow spawning child processes, so the desktop sidecar
//! (`nscb_rust.exe`) cannot be used. Instead the engine is compiled into the
//! app as the `nscb` crate and driven through `nscb::run_argv`.
//!
//! To keep the existing frontend contract (`nscb-stdout` / `nscb-done` events)
//! untouched, stdout and stderr are temporarily redirected into an OS pipe and
//! replayed line by line as Tauri events.

use std::io::Read;
use std::os::fd::FromRawFd;
use std::sync::atomic::{AtomicBool, Ordering};

use serde::Serialize;
use tauri::{AppHandle, Emitter};

static RUNNING: AtomicBool = AtomicBool::new(false);

#[derive(Clone, Serialize)]
struct LineEvent {
    op: String,
    line: String,
}

#[derive(Clone, Serialize)]
struct ErrorEvent {
    op: String,
    message: String,
}

#[derive(Clone, Serialize)]
struct DoneEvent {
    op: String,
    code: i32,
}

fn make_pipe() -> Result<(i32, i32), String> {
    let mut fds = [0i32; 2];
    let rc = unsafe { libc::pipe(fds.as_mut_ptr()) };
    if rc != 0 {
        return Err(format!(
            "failed to create pipe: {}",
            std::io::Error::last_os_error()
        ));
    }
    Ok((fds[0], fds[1]))
}

pub fn is_running() -> bool {
    RUNNING.load(Ordering::SeqCst)
}

fn finish(app: &AppHandle, operation: &str, code: i32) {
    let _ = app.emit(
        "nscb-done",
        DoneEvent {
            op: operation.to_string(),
            code,
        },
    );
}

pub fn run(app: AppHandle, operation: String, args: Vec<String>) -> Result<(), String> {
    if RUNNING.swap(true, Ordering::SeqCst) {
        return Err("A process is already running".to_string());
    }

    // Mirror the Windows behaviour: force indicatif to draw even though
    // stderr is not a TTY inside the app sandbox.
    std::env::set_var("NSCB_FORCE_PROGRESS", "1");

    let op = operation.clone();
    std::thread::spawn(move || {
        let (read_fd, write_fd) = match make_pipe() {
            Ok(v) => v,
            Err(e) => {
                RUNNING.store(false, Ordering::SeqCst);
                let _ = app.emit(
                    "nscb-error",
                    ErrorEvent {
                        op: operation.clone(),
                        message: e,
                    },
                );
                finish(&app, &operation, -1);
                return;
            }
        };

        let saved_out = unsafe { libc::dup(1) };
        let saved_err = unsafe { libc::dup(2) };
        unsafe {
            libc::dup2(write_fd, 1);
            libc::dup2(write_fd, 2);
            libc::close(write_fd);
        }

        let reader_app = app.clone();
        let reader_op = op.clone();
        let reader = std::thread::spawn(move || {
            let mut file = unsafe { std::fs::File::from_raw_fd(read_fd) };
            let mut pending: Vec<u8> = Vec::new();
            let mut buf = [0u8; 8192];
            loop {
                match file.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        pending.extend_from_slice(&buf[..n]);
                        while let Some(pos) = pending.iter().position(|b| *b == b'\n') {
                            let chunk: Vec<u8> = pending.drain(..=pos).collect();
                            let text = String::from_utf8_lossy(&chunk)
                                .trim_end_matches(|c| c == '\n' || c == '\r')
                                .to_string();
                            if !text.trim().is_empty() {
                                let _ = reader_app.emit(
                                    "nscb-stdout",
                                    LineEvent {
                                        op: reader_op.clone(),
                                        line: text,
                                    },
                                );
                            }
                        }
                    }
                    Err(_) => break,
                }
            }
            if !pending.is_empty() {
                let text = String::from_utf8_lossy(&pending).trim().to_string();
                if !text.is_empty() {
                    let _ = reader_app.emit(
                        "nscb-stdout",
                        LineEvent {
                            op: reader_op.clone(),
                            line: text,
                        },
                    );
                }
            }
        });

        let result = nscb::run_argv(args);

        // Restore stdio so the rest of the app keeps working.
        unsafe {
            if saved_out >= 0 {
                libc::dup2(saved_out, 1);
                libc::close(saved_out);
            }
            if saved_err >= 0 {
                libc::dup2(saved_err, 2);
                libc::close(saved_err);
            }
        }
        let _ = reader.join();
        RUNNING.store(false, Ordering::SeqCst);

        match result {
            Ok(()) => finish(&app, &op, 0),
            Err(e) => {
                let _ = app.emit(
                    "nscb-error",
                    ErrorEvent {
                        op: op.clone(),
                        message: e.to_string(),
                    },
                );
                finish(&app, &op, -1);
            }
        }
    });

    Ok(())
}

pub fn cancel() {
    nscb::util::cancel::cancel();
}