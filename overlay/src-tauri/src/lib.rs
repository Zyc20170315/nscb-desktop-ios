use serde::Serialize;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read};
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
use std::process::{Command, Stdio};
use std::sync::{Mutex, OnceLock};
use tauri::Manager;
use tauri::Emitter;

#[cfg(target_os = "ios")]
mod ios_backend;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

/// Mobile document pickers return `file://` URIs (percent-encoded); the engine
/// and the filesystem APIs need a plain path. Keep it defensive on the Rust side
/// as well so every command accepts either form.
fn normalize_file_url(value: String) -> String {
    if !value.starts_with("file://") {
        return value;
    }

    let rest = value.trim_start_matches("file://");
    let rest = rest.strip_prefix("localhost").unwrap_or(rest);
    let bytes = rest.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut index = 0usize;

    while index < bytes.len() {
        if bytes[index] == b'%' && index + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[index + 1..index + 3]).unwrap_or("");
            if let Ok(byte) = u8::from_str_radix(hex, 16) {
                out.push(byte);
                index += 3;
                continue;
            }
        }
        out.push(bytes[index]);
        index += 1;
    }

    String::from_utf8_lossy(&out).into_owned()
}


// --- Runtime logging -------------------------------------------------------
// Everything lands in Documents/NSCB-logs/app.log so a user can inspect what
// happened on-device (the build is sideloaded, there is no Xcode console).

static APP_HANDLE: OnceLock<tauri::AppHandle> = OnceLock::new();

fn logs_dir(app: &tauri::AppHandle) -> std::path::PathBuf {
    let base = app
        .path()
        .document_dir()
        .unwrap_or_else(|_| std::env::temp_dir());
    let dir = base.join("NSCB-logs");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

fn log_path(app: &tauri::AppHandle) -> std::path::PathBuf {
    logs_dir(app).join("app.log")
}

fn append_log(app: &tauri::AppHandle, level: &str, message: &str) {
    use std::io::Write;

    let path = log_path(app);
    if let Ok(metadata) = std::fs::metadata(&path) {
        if metadata.len() > 2 * 1024 * 1024 {
            let _ = std::fs::remove_file(&path);
        }
    }

    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
    {
        let _ = writeln!(file, "[{}] {}", level, message);
    }
}

fn log_app(level: &str, message: &str) {
    if let Some(app) = APP_HANDLE.get() {
        append_log(app, level, message);
    }
}

#[tauri::command]
fn log_event(timestamp: String, level: String, message: String) -> Result<(), String> {
    if let Some(app) = APP_HANDLE.get() {
        append_log(app, &level, &format!("{} {}", timestamp, message));
    }
    Ok(())
}

#[tauri::command]
fn read_log(max_lines: usize) -> Result<String, String> {
    let app = APP_HANDLE.get().ok_or("app is not ready")?;
    let text = std::fs::read_to_string(log_path(app)).unwrap_or_default();
    let lines: Vec<&str> = text.lines().collect();
    let start = lines.len().saturating_sub(max_lines);
    Ok(lines[start..].join("\n"))
}
fn nscb_binary_name() -> &'static str {
    if cfg!(target_os = "windows") {
        "nscb_rust.exe"
    } else if cfg!(target_os = "macos") {
        "nscb_rust-macos-arm64"
    } else {
        "nscb_rust-linux-amd64"
    }
}

fn app_root_dir() -> Result<std::path::PathBuf, String> {
    #[cfg(debug_assertions)]
    {
        let manifest_dir = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        if let Some(parent) = manifest_dir.parent() {
            return Ok(parent.to_path_buf());
        }
        return Ok(manifest_dir);
    }

    #[cfg(not(debug_assertions))]
    {
        let exe = std::env::current_exe()
            .map_err(|e| format!("Failed to resolve current executable path: {e}"))?;
        if let Some(parent) = exe.parent() {
            return Ok(parent.to_path_buf());
        }
        Err("Failed to resolve executable directory".to_string())
    }
}

/// Directory that stores `prod.keys`, settings.json and the backend binary.
///
/// On desktop this is the system temp dir (matching upstream behaviour).
/// On iOS a temp dir can be purged by the OS at any time, so app data is used.
fn app_tools_dir(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    #[cfg(target_os = "ios")]
    let base = {
        let data_dir = app
            .path()
            .app_data_dir()
            .map_err(|e| format!("Failed to resolve app data dir: {e}"))?;
        data_dir
    };

    #[cfg(not(target_os = "ios"))]
    let base = {
        let temp_dir = app
            .path()
            .temp_dir()
            .map_err(|e| format!("Failed to resolve temp dir: {e}"))?;
        temp_dir
    };

    let tools_dir = base.join("nscb-desktop-tools");
    std::fs::create_dir_all(&tools_dir)
        .map_err(|e| format!("Failed to create tools dir: {e}"))?;
    Ok(tools_dir)
}

#[cfg(not(target_os = "ios"))]
fn nscb_exe_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    let tools_dir = app_tools_dir(app)?;
    let name = nscb_binary_name();
    let exe_path = tools_dir.join(name);
    if !exe_path.exists() {
        return Err(format!("{} not found at {}", name, exe_path.display()));
    }
    Ok(exe_path)
}

fn running_pid() -> &'static Mutex<Option<u32>> {
    static PID: OnceLock<Mutex<Option<u32>>> = OnceLock::new();
    PID.get_or_init(|| Mutex::new(None))
}

#[derive(Serialize, Clone)]
struct StdoutEvent {
    op: String,
    line: String,
}

#[derive(Serialize, Clone)]
struct StderrEvent {
    op: String,
    chunk: String,
}

#[derive(Serialize, Clone)]
struct DoneEvent {
    op: String,
    code: i32,
}

#[tauri::command]
fn import_keys(app: tauri::AppHandle, src_path: String) -> Result<(), String> {
    let tools_dir = app_tools_dir(&app)?;

    let dst_prod = tools_dir.join("prod.keys");
    let source = normalize_file_url(src_path);
    log_app("KEYS", &format!("import_keys src={:?} dst={:?}", source, dst_prod));
    match std::fs::copy(&source, &dst_prod) {
        Ok(_) => {
            log_app("KEYS", "import_keys ok");
            Ok(())
        }
        Err(e) => {
            log_app("KEYS", &format!("import_keys failed: {e}"));
            Err(format!("Failed to copy prod.keys: {e}"))
        }
    }
}

#[tauri::command]
fn get_tools_dir(app: tauri::AppHandle) -> Result<String, String> {
    let tools_dir = app_tools_dir(&app)?;
    Ok(tools_dir.to_string_lossy().into_owned())
}

#[tauri::command]
fn has_keys(app: tauri::AppHandle) -> Result<bool, String> {
    let tools_dir = app_tools_dir(&app)?;
    Ok(tools_dir.join("prod.keys").exists() || tools_dir.join("keys.txt").exists())
}

#[tauri::command]
fn has_backend(app: tauri::AppHandle) -> Result<bool, String> {
    #[cfg(target_os = "ios")]
    {
        let _ = app;
        // The engine is compiled into the app binary.
        return Ok(true);
    }

    #[cfg(not(target_os = "ios"))]
    {
        let tools_dir = app_tools_dir(&app)?;
        Ok(tools_dir.join(nscb_binary_name()).exists())
    }
}

#[tauri::command]
fn import_nscb_binary(app: tauri::AppHandle, src_path: String) -> Result<(), String> {
    #[cfg(target_os = "ios")]
    {
        let _ = (app, src_path);
        return Err("iOS 版已内置转换引擎，无需导入后端程序".to_string());
    }

    #[cfg(not(target_os = "ios"))]
    {
        let src = std::path::PathBuf::from(&normalize_file_url(src_path.clone()));
        if !src.exists() {
            return Err("Selected file does not exist".to_string());
        }
        let filename = src
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or_default()
            .to_ascii_lowercase();
        if !filename.starts_with("nscb_rust") {
            return Err("Please select an nscb_rust backend binary".to_string());
        }

        let tools_dir = app_tools_dir(&app)?;
        let dst = tools_dir.join(nscb_binary_name());
        std::fs::copy(src, &dst).map_err(|e| format!("Failed to copy backend binary: {e}"))?;

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&dst, std::fs::Permissions::from_mode(0o755)).ok();
        }

        Ok(())
    }
}

#[tauri::command]
fn run_nscb(app: tauri::AppHandle, operation: String, args: Vec<String>) -> Result<(), String> {
    #[cfg(target_os = "ios")]
    {
        let args: Vec<String> = args.into_iter().map(normalize_file_url).collect();
        log_app("OP", &format!("run_nscb op={} args={:?}", operation, args));
        return ios_backend::run(app, operation, args);
    }

    #[cfg(not(target_os = "ios"))]
    {
        {
            let mut lock = running_pid()
                .lock()
                .map_err(|_| "Failed to lock runner state".to_string())?;
            if lock.is_some() {
                return Err("A process is already running".to_string());
            }

            let exe_path = nscb_exe_path(&app)?;
            let work_dir = app_root_dir()?;

            let mut cmd = Command::new(exe_path);
            cmd.args(args)
                .current_dir(work_dir)
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());
            #[cfg(target_os = "windows")]
            cmd.creation_flags(CREATE_NO_WINDOW);
            let mut child = cmd
                .spawn()
                .map_err(|e| format!("Failed to start {}: {e}", nscb_binary_name()))?;

            *lock = Some(child.id());

            let stdout = child
                .stdout
                .take()
                .ok_or_else(|| "Failed to capture stdout".to_string())?;
            let stderr = child
                .stderr
                .take()
                .ok_or_else(|| "Failed to capture stderr".to_string())?;

            let app_for_out = app.clone();
            let op_for_out = operation.clone();
            std::thread::spawn(move || {
                let mut reader = BufReader::new(stdout);
                let mut line = String::new();
                loop {
                    line.clear();
                    match reader.read_line(&mut line) {
                        Ok(0) => break,
                        Ok(_) => {
                            let trimmed = line.trim();
                            if !trimmed.is_empty() {
                                let _ = app_for_out.emit(
                                    "nscb-stdout",
                                    StdoutEvent {
                                        op: op_for_out.clone(),
                                        line: trimmed.to_string(),
                                    },
                                );
                            }
                        }
                        Err(_) => break,
                    }
                }
            });

            let app_for_err = app.clone();
            let op_for_err = operation.clone();
            std::thread::spawn(move || {
                let mut reader = BufReader::new(stderr);
                let mut buf = [0_u8; 4096];
                loop {
                    match reader.read(&mut buf) {
                        Ok(0) => break,
                        Ok(n) => {
                            let chunk = String::from_utf8_lossy(&buf[..n]).to_string();
                            if !chunk.trim().is_empty() {
                                let _ = app_for_err.emit(
                                    "nscb-stderr",
                                    StderrEvent {
                                        op: op_for_err.clone(),
                                        chunk,
                                    },
                                );
                            }
                        }
                        Err(_) => break,
                    }
                }
            });

            let op_for_done = operation.clone();
            std::thread::spawn(move || {
                let code = match child.wait() {
                    Ok(status) => status.code().unwrap_or(-1),
                    Err(_) => -1,
                };
                if let Ok(mut pid_lock) = running_pid().lock() {
                    *pid_lock = None;
                }
                let _ = app.emit(
                    "nscb-done",
                    DoneEvent {
                        op: op_for_done,
                        code,
                    },
                );
            });
        }

        Ok(())
    }
}

#[tauri::command]
fn get_backend_version(app: tauri::AppHandle) -> Result<String, String> {
    #[cfg(target_os = "ios")]
    {
        let _ = app;
        // Built-in engine, version is bound to the app build.
        return Ok("内置引擎 (built-in)".to_string());
    }

    #[cfg(not(target_os = "ios"))]
    {
        let settings = read_settings(&app)?;
        if let Some(v) = settings.get("backendVersion") {
            return Ok(v.clone());
        }
        // migrate from legacy version.txt
        let tools_dir = app_tools_dir(&app)?;
        let version_file = tools_dir.join("version.txt");
        if version_file.exists() {
            let v = std::fs::read_to_string(&version_file)
                .map(|s| s.trim().to_string())
                .map_err(|e| format!("Failed to read version: {e}"))?;
            if !v.is_empty() {
                let mut settings = settings;
                settings.insert("backendVersion".to_string(), v.clone());
                write_settings(&app, &settings)?;
            }
            let _ = std::fs::remove_file(&version_file);
            return Ok(v);
        }
        Ok(String::new())
    }
}

#[tauri::command]
fn save_backend_version(app: tauri::AppHandle, version: String) -> Result<(), String> {
    save_setting(app, "backendVersion".to_string(), version)
}

#[tauri::command]
fn download_backend(app: tauri::AppHandle, url: String) -> Result<(), String> {
    #[cfg(target_os = "ios")]
    {
        let _ = (app, url);
        return Err("iOS 版已内置转换引擎，无需下载后端".to_string());
    }

    #[cfg(not(target_os = "ios"))]
    {
        let tools_dir = app_tools_dir(&app)?;
        let dst = tools_dir.join(nscb_binary_name());

        let response =
            reqwest::blocking::get(&url).map_err(|e| format!("Download failed: {e}"))?;
        if !response.status().is_success() {
            return Err(format!("Download returned HTTP {}", response.status()));
        }
        let bytes = response
            .bytes()
            .map_err(|e| format!("Failed to read response body: {e}"))?;
        std::fs::write(&dst, &bytes)
            .map_err(|e| format!("Failed to save backend binary: {e}"))?;

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&dst, std::fs::Permissions::from_mode(0o755)).ok();
        }

        Ok(())
    }
}

#[tauri::command]
fn create_verify_filelist(app: tauri::AppHandle, target_path: String) -> Result<String, String> {
    let tools_dir = app_tools_dir(&app)?;
    let target_path = normalize_file_url(target_path);
    let stem = std::path::Path::new(&target_path)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("verify");
    let safe_stem: String = stem
        .chars()
        .map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect();
    let list_name = format!("{}-vflist.txt", safe_stem);
    let list_path = tools_dir.join(&list_name);

    // Always delete the cached result so the backend runs fresh
    let cached = tools_dir.join("INFO").join("MASSVERIFY")
        .join(format!("{}-vflist-verify.txt", safe_stem));
    let _ = std::fs::remove_file(&cached);

    std::fs::write(&list_path, format!("{}\n", target_path))
        .map_err(|e| format!("Failed to create verify filelist: {e}"))?;
    Ok(list_path.to_string_lossy().into_owned())
}

#[tauri::command]
fn read_file_text(path: String) -> Result<String, String> {
    std::fs::read_to_string(&normalize_file_url(path)).map_err(|e| format!("Failed to read file: {e}"))
}

#[tauri::command]
fn cancel_nscb() -> Result<(), String> {
    #[cfg(target_os = "ios")]
    {
        log_app("OP", "cancel_nscb requested");
        ios_backend::cancel();
        return Ok(());
    }

    #[cfg(not(target_os = "ios"))]
    {
        let pid_opt = {
            let mut lock = running_pid()
                .lock()
                .map_err(|_| "Failed to lock runner state".to_string())?;
            lock.take()
        };

        if let Some(pid) = pid_opt {
            #[cfg(target_os = "windows")]
            {
                let mut cmd = Command::new("taskkill");
                cmd.args(["/PID", &pid.to_string(), "/T", "/F"])
                    .stdout(Stdio::null())
                    .stderr(Stdio::null());
                cmd.creation_flags(CREATE_NO_WINDOW);
                let status = cmd
                    .status()
                    .map_err(|e| format!("Failed to stop process: {e}"))?;
                if !status.success() {
                    return Err("Failed to stop running process".to_string());
                }
            }

            #[cfg(not(target_os = "windows"))]
            {
                Command::new("kill")
                    .args(["-9", &pid.to_string()])
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status()
                    .map_err(|e| format!("Failed to stop process: {e}"))?;
            }
        }

        Ok(())
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DirEntryInfo {
    name: String,
    is_directory: bool,
    path: String,
    size: u64,
}

#[tauri::command]
fn list_dir(path: String) -> Result<Vec<DirEntryInfo>, String> {
    let entries = std::fs::read_dir(&path).map_err(|e| format!("Failed to read dir: {e}"))?;
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let entry_path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        let is_directory = entry.file_type().map(|t| t.is_dir()).unwrap_or(false);
        let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
        out.push(DirEntryInfo {
            name,
            is_directory,
            path: entry_path.to_string_lossy().into_owned(),
            size,
        });
    }
    Ok(out)
}

#[tauri::command]
fn get_documents_dir(app: tauri::AppHandle) -> Result<String, String> {
    let dir = app
        .path()
        .document_dir()
        .map_err(|e| format!("Failed to resolve documents dir: {e}"))?;
    std::fs::create_dir_all(&dir).ok();

    // The conversion output folder and a short readme make the app usable even
    // when the Files app does not expose the app container (unsigned/sideloaded
    // signing setups behave differently here).
    let nscb = dir.join("NSCB");
    std::fs::create_dir_all(&nscb).ok();

    let readme = dir.join("README.txt");
    if !readme.exists() {
        let _ = std::fs::write(
            &readme,
            "NSCB Desktop 文件目录\n\n\
             - NSCB/：转换输出（压缩、解压、合并、拆分等）默认写在这里\n\
             - 导入：点侧边栏「文件 / Files」页里的「导入文件 / Import」，或用操作页的拖入区域选择文件\n\
             - 导出：在「文件」页里对文件点「导出 / Export」，选择「文件」App 中的保存位置\n\n\
             提示：游戏文件（NSP/XCI/NSZ/XCZ）体积较大，建议转换前确认设备剩余空间。\n",
        );
    }

    Ok(dir.to_string_lossy().into_owned())
}

#[tauri::command]
fn ensure_dir(path: String) -> Result<(), String> {
    std::fs::create_dir_all(&path).map_err(|e| format!("Failed to create directory: {e}"))
}

#[tauri::command]
fn copy_file(source: String, destination: String) -> Result<(), String> {
    let source = normalize_file_url(source);
    let destination = normalize_file_url(destination);

    if let Some(parent) = std::path::Path::new(&destination).parent() {
        let _ = std::fs::create_dir_all(parent);
    }

    std::fs::copy(&source, &destination)
        .map(|_| ())
        .map_err(|e| format!("Failed to copy file: {e}"))
}

#[tauri::command]
fn remove_path(path: String) -> Result<(), String> {
    let path = normalize_file_url(path);
    let target = std::path::Path::new(&path);
    let result = if target.is_dir() {
        std::fs::remove_dir_all(target)
    } else {
        std::fs::remove_file(target)
    };
    result.map_err(|e| format!("Failed to remove: {e}"))
}
#[tauri::command]
fn path_exists(path: String) -> bool {
    std::path::Path::new(&path).exists()
}

fn settings_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    let tools_dir = app_tools_dir(app)?;
    Ok(tools_dir.join("settings.json"))
}

fn read_settings(app: &tauri::AppHandle) -> Result<HashMap<String, String>, String> {
    let path = settings_path(app)?;
    if !path.exists() {
        return Ok(HashMap::new());
    }
    let data = std::fs::read_to_string(&path)
        .map_err(|e| format!("Failed to read settings: {e}"))?;
    serde_json::from_str(&data).map_err(|e| format!("Failed to parse settings: {e}"))
}

fn write_settings(app: &tauri::AppHandle, settings: &HashMap<String, String>) -> Result<(), String> {
    let path = settings_path(app)?;
    let data = serde_json::to_string_pretty(settings)
        .map_err(|e| format!("Failed to serialize settings: {e}"))?;
    std::fs::write(&path, data.as_bytes())
        .map_err(|e| format!("Failed to write settings: {e}"))
}

#[tauri::command]
fn get_setting(app: tauri::AppHandle, key: String) -> Result<String, String> {
    let settings = read_settings(&app)?;
    Ok(settings.get(&key).cloned().unwrap_or_default())
}

#[tauri::command]
fn save_setting(app: tauri::AppHandle, key: String, value: String) -> Result<(), String> {
    let mut settings = read_settings(&app)?;
    if value.is_empty() {
        settings.remove(&key);
    } else {
        settings.insert(key, value);
    }
    write_settings(&app, &settings)
}

#[tauri::command]
fn get_platform() -> String {
    std::env::consts::OS.to_string()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    std::panic::set_hook(Box::new(|info| {
        let payload = format!("{info}");
        log_app("PANIC", &payload);
        eprintln!("panic: {payload}");
    }));

    tauri::Builder::default()
        .setup(|app| {
            let handle = app.handle().clone();
            let _ = APP_HANDLE.set(handle.clone());
            append_log(&handle, "INFO", "app started");
            Ok(())
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            import_keys,
            import_nscb_binary,
            get_tools_dir,
            has_keys,
            has_backend,
            get_backend_version,
            save_backend_version,
            download_backend,
            run_nscb,
            cancel_nscb,
            create_verify_filelist,
            read_file_text,
            get_platform,
            get_setting,
            save_setting,
            get_documents_dir,
            ensure_dir,
            path_exists,
            list_dir,
            copy_file,
            remove_path,
            log_event,
            read_log
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}