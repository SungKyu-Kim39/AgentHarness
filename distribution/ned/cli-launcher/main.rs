use std::env;
use std::ffi::OsString;
use std::path::PathBuf;
use std::process::{Command, ExitCode};

fn normalize_path_entry(entry: &str) -> String {
    let trimmed = entry.trim();
    let trimmed = trimmed.trim_matches('"');
    let mut s = trimmed.replace('/', "\\");
    while s.len() > 3 && s.ends_with('\\') {
        s.pop();
    }
    s.to_ascii_lowercase()
}

fn update_path_list(existing: &str, target: &str, add: bool) -> (String, bool) {
    let target_norm = normalize_path_entry(target);
    let mut entries: Vec<String> = Vec::new();
    let mut had_target = false;

    for raw in existing.split(';') {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        if normalize_path_entry(trimmed) == target_norm {
            had_target = true;
            if add && !entries.iter().any(|e| normalize_path_entry(e) == target_norm) {
                entries.push(trimmed.to_string());
            }
            continue;
        }
        entries.push(trimmed.to_string());
    }

    if add && !had_target {
        entries.push(target.trim().to_string());
    }

    let next = entries.join(";");
    let changed = next != existing;
    (next, changed)
}

#[cfg(windows)]
mod win32 {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr;

    type HKEY = isize;
    type HWND = isize;
    type DWORD = u32;
    type LONG = i32;
    type BOOL = i32;

    const HKEY_CURRENT_USER: HKEY = 0x8000_0001u32 as isize;
    const KEY_READ: DWORD = 0x0002_0019;
    const KEY_WRITE: DWORD = 0x0002_0006;
    const ERROR_SUCCESS: LONG = 0;
    const ERROR_FILE_NOT_FOUND: LONG = 2;
    const REG_SZ: DWORD = 1;
    const REG_EXPAND_SZ: DWORD = 2;
    const HWND_BROADCAST: HWND = 0xffff;
    const WM_SETTINGCHANGE: u32 = 0x001A;
    const SMTO_ABORTIFHUNG: u32 = 0x0002;
    const CTRL_C_EVENT: DWORD = 0;
    const CTRL_BREAK_EVENT: DWORD = 1;

    #[link(name = "kernel32")]
    extern "system" {
        fn SetConsoleCtrlHandler(
            handler: Option<extern "system" fn(DWORD) -> BOOL>,
            add: BOOL,
        ) -> BOOL;
    }

    #[link(name = "advapi32")]
    extern "system" {
        fn RegOpenKeyExW(
            hkey: HKEY,
            subkey: *const u16,
            options: DWORD,
            sam: DWORD,
            result: *mut HKEY,
        ) -> LONG;
        fn RegQueryValueExW(
            hkey: HKEY,
            value_name: *const u16,
            reserved: *mut DWORD,
            value_type: *mut DWORD,
            data: *mut u8,
            data_len: *mut DWORD,
        ) -> LONG;
        fn RegSetValueExW(
            hkey: HKEY,
            value_name: *const u16,
            reserved: DWORD,
            value_type: DWORD,
            data: *const u8,
            data_len: DWORD,
        ) -> LONG;
        fn RegCloseKey(hkey: HKEY) -> LONG;
    }

    #[link(name = "user32")]
    extern "system" {
        fn SendMessageTimeoutW(
            hwnd: HWND,
            msg: u32,
            wparam: usize,
            lparam: isize,
            flags: u32,
            timeout: u32,
            result: *mut usize,
        ) -> isize;
    }

    extern "system" fn ignore_ctrl_c(ctrl_type: DWORD) -> BOOL {
        if ctrl_type == CTRL_C_EVENT || ctrl_type == CTRL_BREAK_EVENT {
            1
        } else {
            0
        }
    }

    pub fn install_console_ctrl_handler() {
        unsafe {
            let _ = SetConsoleCtrlHandler(Some(ignore_ctrl_c), 1);
        }
    }

    fn to_wide(s: &str) -> Vec<u16> {
        OsStr::new(s).encode_wide().chain(Some(0)).collect()
    }

    pub fn modify_user_path(target_dir: &str, add: bool) -> Result<(), String> {
        let subkey = to_wide("Environment");
        let value_name = to_wide("Path");
        let mut hkey: HKEY = 0;
        let open_rc = unsafe {
            RegOpenKeyExW(
                HKEY_CURRENT_USER,
                subkey.as_ptr(),
                0,
                KEY_READ | KEY_WRITE,
                &mut hkey,
            )
        };
        if open_rc != ERROR_SUCCESS {
            return Err(format!("RegOpenKeyExW failed with code {}", open_rc));
        }

        let result = (|| -> Result<(), String> {
            let mut val_type: DWORD = REG_EXPAND_SZ;
            let mut byte_len: DWORD = 0;
            let query_rc = unsafe {
                RegQueryValueExW(
                    hkey,
                    value_name.as_ptr(),
                    ptr::null_mut(),
                    &mut val_type,
                    ptr::null_mut(),
                    &mut byte_len,
                )
            };

            let existing = if query_rc == ERROR_FILE_NOT_FOUND {
                val_type = REG_EXPAND_SZ;
                String::new()
            } else if query_rc == ERROR_SUCCESS {
                if val_type != REG_SZ && val_type != REG_EXPAND_SZ {
                    val_type = REG_EXPAND_SZ;
                }
                let mut buf = vec![0u8; byte_len as usize];
                let mut actual_len = byte_len;
                let read_rc = unsafe {
                    RegQueryValueExW(
                        hkey,
                        value_name.as_ptr(),
                        ptr::null_mut(),
                        &mut val_type,
                        buf.as_mut_ptr(),
                        &mut actual_len,
                    )
                };
                if read_rc != ERROR_SUCCESS {
                    return Err(format!("RegQueryValueExW read failed with code {}", read_rc));
                }
                let words: Vec<u16> = buf[..(actual_len as usize & !1)]
                    .chunks_exact(2)
                    .map(|c| u16::from_le_bytes([c[0], c[1]]))
                    .collect();
                let end = words.iter().position(|&c| c == 0).unwrap_or(words.len());
                String::from_utf16_lossy(&words[..end])
            } else {
                return Err(format!("RegQueryValueExW size query failed with code {}", query_rc));
            };

            let (updated, changed) = super::update_path_list(&existing, target_dir, add);
            if !changed {
                return Ok(());
            }

            let wide = to_wide(&updated);
            let bytes: Vec<u8> = wide.iter().flat_map(|w| w.to_le_bytes()).collect();
            let write_rc = unsafe {
                RegSetValueExW(
                    hkey,
                    value_name.as_ptr(),
                    0,
                    val_type,
                    bytes.as_ptr(),
                    bytes.len() as DWORD,
                )
            };
            if write_rc != ERROR_SUCCESS {
                return Err(format!("RegSetValueExW failed with code {}", write_rc));
            }

            let env_wide = to_wide("Environment");
            let mut broadcast_result: usize = 0;
            unsafe {
                let _ = SendMessageTimeoutW(
                    HWND_BROADCAST,
                    WM_SETTINGCHANGE,
                    0,
                    env_wide.as_ptr() as isize,
                    SMTO_ABORTIFHUNG,
                    2000,
                    &mut broadcast_result,
                );
            }
            Ok(())
        })();

        unsafe {
            let _ = RegCloseKey(hkey);
        }
        result
    }
}

fn main() -> ExitCode {
    let args: Vec<OsString> = env::args_os().skip(1).collect();

    if args.len() == 2 {
        let flag = args[0].to_string_lossy();
        if flag == "--internal-path-add" || flag == "--internal-path-remove" {
            let add = flag == "--internal-path-add";
            let target = args[1].to_string_lossy();
            #[cfg(windows)]
            {
                if let Err(err) = win32::modify_user_path(&target, add) {
                    eprintln!("Ned PATH update failed: {}", err);
                    return ExitCode::from(1);
                }
                return ExitCode::SUCCESS;
            }
            #[cfg(not(windows))]
            {
                let _ = (add, target, update_path_list("", "", false));
                return ExitCode::SUCCESS;
            }
        }
    }

    #[cfg(windows)]
    win32::install_console_ctrl_handler();

    let exe_path = match env::current_exe() {
        Ok(p) => p,
        Err(err) => {
            eprintln!("Ned CLI launcher error: {}", err);
            return ExitCode::from(1);
        }
    };

    let install_dir: PathBuf = match exe_path.parent().and_then(|p| p.parent()) {
        Some(p) => p.to_path_buf(),
        None => {
            eprintln!("Ned CLI launcher error: invalid installation layout");
            return ExitCode::from(1);
        }
    };

    let host_exe = install_dir.join(if cfg!(windows) { "Ned.exe" } else { "Ned" });
    let cli_script = install_dir.join("resources").join("ned").join("cli.cjs");

    if !host_exe.exists() || !cli_script.exists() {
        eprintln!(
            "Ned CLI launcher error: missing runtime files ({} / {})",
            host_exe.display(),
            cli_script.display()
        );
        return ExitCode::from(1);
    }

    let status = Command::new(&host_exe)
        .arg(&cli_script)
        .args(&args)
        .env("ELECTRON_RUN_AS_NODE", "1")
        .status();

    match status {
        Ok(exit) => match exit.code() {
            Some(code) => ExitCode::from((code & 0xff) as u8),
            None => ExitCode::from(1),
        },
        Err(err) => {
            eprintln!("Ned CLI launcher error: failed to start Ned host ({})", err);
            ExitCode::from(1)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn path_add_and_remove_preserves_long_path_and_deduplicates() {
        let mut long_segments = Vec::new();
        for i in 0..120 {
            long_segments.push(format!("C:\\Tools\\Segment_{:03}\\bin", i));
        }
        let existing = long_segments.join(";");
        assert!(existing.len() > 2500);

        let target = "C:\\Users\\Alice\\AppData\\Local\\Programs\\Ned\\bin";
        let (added, changed) = update_path_list(&existing, target, true);
        assert!(changed);
        assert!(added.ends_with(target));
        assert!(added.contains("C:\\Tools\\Segment_000\\bin"));
        assert!(added.contains("C:\\Tools\\Segment_079\\bin"));

        let (added_again, changed_again) = update_path_list(&added, &format!("{}\\", target), true);
        assert!(!changed_again);
        assert_eq!(added_again, added);

        let (removed, removed_changed) = update_path_list(&added, &target.to_ascii_uppercase(), false);
        assert!(removed_changed);
        assert_eq!(removed, existing);
    }
}
