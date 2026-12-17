use std::collections::BTreeMap;
use std::env;
use std::ffi::OsString;
use std::io::{self, BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, Command, ExitCode, Stdio};
use std::thread;
use std::time::{Duration, Instant};

const SPEC_PREFIX: &str = "NED_CLI_SPEC:";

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

#[derive(Debug, PartialEq)]
enum JsonValue {
    Null,
    Bool(bool),
    Number(i64),
    Str(String),
    Array(Vec<JsonValue>),
    Object(BTreeMap<String, JsonValue>),
}

impl JsonValue {
    fn as_str(&self) -> Option<&str> {
        match self {
            JsonValue::Str(s) => Some(s.as_str()),
            _ => None,
        }
    }

    fn as_bool(&self) -> Option<bool> {
        match self {
            JsonValue::Bool(b) => Some(*b),
            _ => None,
        }
    }

    fn as_i64(&self) -> Option<i64> {
        match self {
            JsonValue::Number(n) => Some(*n),
            _ => None,
        }
    }

    fn as_array(&self) -> Option<&[JsonValue]> {
        match self {
            JsonValue::Array(a) => Some(a.as_slice()),
            _ => None,
        }
    }

    fn as_object(&self) -> Option<&BTreeMap<String, JsonValue>> {
        match self {
            JsonValue::Object(o) => Some(o),
            _ => None,
        }
    }
}

struct JsonParser<'a> {
    bytes: &'a [u8],
    pos: usize,
}

impl<'a> JsonParser<'a> {
    fn new(input: &'a str) -> Self {
        Self {
            bytes: input.as_bytes(),
            pos: 0,
        }
    }

    fn skip_ws(&mut self) {
        while self.pos < self.bytes.len() {
            match self.bytes[self.pos] {
                b' ' | b'\t' | b'\r' | b'\n' => self.pos += 1,
                _ => break,
            }
        }
    }

    fn peek(&self) -> Option<u8> {
        self.bytes.get(self.pos).copied()
    }

    fn parse_value(&mut self) -> Result<JsonValue, String> {
        self.skip_ws();
        match self.peek() {
            Some(b'"') => self.parse_string().map(JsonValue::Str),
            Some(b'{') => self.parse_object(),
            Some(b'[') => self.parse_array(),
            Some(b't') => {
                self.expect_bytes(b"true")?;
                Ok(JsonValue::Bool(true))
            }
            Some(b'f') => {
                self.expect_bytes(b"false")?;
                Ok(JsonValue::Bool(false))
            }
            Some(b'n') => {
                self.expect_bytes(b"null")?;
                Ok(JsonValue::Null)
            }
            Some(b'-' | b'0'..=b'9') => self.parse_number(),
            Some(c) => Err(format!("unexpected JSON token '{}' at {}", c as char, self.pos)),
            None => Err("unexpected end of JSON".to_string()),
        }
    }

    fn expect_bytes(&mut self, expected: &[u8]) -> Result<(), String> {
        if self.bytes.get(self.pos..self.pos + expected.len()) == Some(expected) {
            self.pos += expected.len();
            Ok(())
        } else {
            Err(format!("expected {:?} at {}", std::str::from_utf8(expected), self.pos))
        }
    }

    fn parse_hex4(&mut self) -> Result<u16, String> {
        let slice = self
            .bytes
            .get(self.pos..self.pos + 4)
            .ok_or_else(|| "truncated \\u escape".to_string())?;
        let s = std::str::from_utf8(slice).map_err(|_| "invalid \\u escape".to_string())?;
        let val = u16::from_str_radix(s, 16).map_err(|_| format!("invalid hex escape {}", s))?;
        self.pos += 4;
        Ok(val)
    }

    fn parse_string(&mut self) -> Result<String, String> {
        if self.peek() != Some(b'"') {
            return Err("expected '\"'".to_string());
        }
        self.pos += 1;
        let mut out = String::new();
        while self.pos < self.bytes.len() {
            let b = self.bytes[self.pos];
            if b == b'"' {
                self.pos += 1;
                return Ok(out);
            }
            if b == b'\\' {
                self.pos += 1;
                let esc = *self
                    .bytes
                    .get(self.pos)
                    .ok_or_else(|| "unterminated escape".to_string())?;
                self.pos += 1;
                match esc {
                    b'"' => out.push('"'),
                    b'\\' => out.push('\\'),
                    b'/' => out.push('/'),
                    b'b' => out.push('\u{0008}'),
                    b'f' => out.push('\u{000C}'),
                    b'n' => out.push('\n'),
                    b'r' => out.push('\r'),
                    b't' => out.push('\t'),
                    b'u' => {
                        let first = self.parse_hex4()?;
                        if (0xD800..=0xDBFF).contains(&first) {
                            self.expect_bytes(b"\\u")?;
                            let second = self.parse_hex4()?;
                            if !(0xDC00..=0xDFFF).contains(&second) {
                                return Err("invalid UTF-16 surrogate pair".to_string());
                            }
                            let cp = 0x10000
                                + (((first as u32 - 0xD800) << 10) | (second as u32 - 0xDC00));
                            let ch = char::from_u32(cp)
                                .ok_or_else(|| "invalid Unicode code point".to_string())?;
                            out.push(ch);
                        } else {
                            let ch = char::from_u32(first as u32)
                                .ok_or_else(|| "invalid Unicode scalar".to_string())?;
                            out.push(ch);
                        }
                    }
                    _ => return Err(format!("invalid escape \\{}", esc as char)),
                }
            } else {
                let start = self.pos;
                while self.pos < self.bytes.len()
                    && self.bytes[self.pos] != b'"'
                    && self.bytes[self.pos] != b'\\'
                {
                    self.pos += 1;
                }
                let chunk = std::str::from_utf8(&self.bytes[start..self.pos])
                    .map_err(|_| "invalid UTF-8 in JSON string".to_string())?;
                out.push_str(chunk);
            }
        }
        Err("unterminated JSON string".to_string())
    }

    fn parse_number(&mut self) -> Result<JsonValue, String> {
        let start = self.pos;
        if self.peek() == Some(b'-') {
            self.pos += 1;
        }
        while let Some(b'0'..=b'9') = self.peek() {
            self.pos += 1;
        }
        let s = std::str::from_utf8(&self.bytes[start..self.pos])
            .map_err(|_| "invalid number".to_string())?;
        let n = s.parse::<i64>().map_err(|_| format!("invalid integer {}", s))?;
        Ok(JsonValue::Number(n))
    }

    fn parse_array(&mut self) -> Result<JsonValue, String> {
        self.pos += 1; // '['
        let mut items = Vec::new();
        loop {
            self.skip_ws();
            if self.peek() == Some(b']') {
                self.pos += 1;
                return Ok(JsonValue::Array(items));
            }
            items.push(self.parse_value()?);
            self.skip_ws();
            match self.peek() {
                Some(b',') => self.pos += 1,
                Some(b']') => {
                    self.pos += 1;
                    return Ok(JsonValue::Array(items));
                }
                _ => return Err(format!("expected ',' or ']' at {}", self.pos)),
            }
        }
    }

    fn parse_object(&mut self) -> Result<JsonValue, String> {
        self.pos += 1; // '{'
        let mut map = BTreeMap::new();
        loop {
            self.skip_ws();
            if self.peek() == Some(b'}') {
                self.pos += 1;
                return Ok(JsonValue::Object(map));
            }
            let key = self.parse_string()?;
            self.skip_ws();
            if self.peek() != Some(b':') {
                return Err(format!("expected ':' at {}", self.pos));
            }
            self.pos += 1;
            let val = self.parse_value()?;
            map.insert(key, val);
            self.skip_ws();
            match self.peek() {
                Some(b',') => self.pos += 1,
                Some(b'}') => {
                    self.pos += 1;
                    return Ok(JsonValue::Object(map));
                }
                _ => return Err(format!("expected ',' or '}}' at {}", self.pos)),
            }
        }
    }
}

fn parse_json(input: &str) -> Result<JsonValue, String> {
    let mut parser = JsonParser::new(input);
    let val = parser.parse_value()?;
    parser.skip_ws();
    if parser.pos != parser.bytes.len() {
        return Err(format!("trailing JSON bytes at {}", parser.pos));
    }
    Ok(val)
}

#[derive(Debug, PartialEq)]
enum PrepareSpec {
    Exit {
        code: u8,
        stdout: Option<String>,
        stderr: Option<String>,
    },
    Exec {
        program: String,
        cwd: String,
        args: Vec<String>,
        env_set: BTreeMap<String, String>,
        env_remove: Vec<String>,
        keep_helper: bool,
    },
}

fn parse_prepare_spec(json_str: &str) -> Result<PrepareSpec, String> {
    let parsed = parse_json(json_str)?;
    let obj = parsed
        .as_object()
        .ok_or_else(|| "launch spec must be a JSON object".to_string())?;
    let action = obj
        .get("action")
        .and_then(JsonValue::as_str)
        .ok_or_else(|| "launch spec missing action".to_string())?;

    match action {
        "exit" => {
            let code = obj.get("code").and_then(JsonValue::as_i64).unwrap_or(0);
            let stdout = obj.get("stdout").and_then(JsonValue::as_str).map(str::to_string);
            let stderr = obj.get("stderr").and_then(JsonValue::as_str).map(str::to_string);
            Ok(PrepareSpec::Exit {
                code: (code & 0xff) as u8,
                stdout,
                stderr,
            })
        }
        "exec" => {
            let program = obj
                .get("program")
                .and_then(JsonValue::as_str)
                .ok_or_else(|| "exec spec missing program".to_string())?
                .to_string();
            let cwd = obj
                .get("cwd")
                .and_then(JsonValue::as_str)
                .ok_or_else(|| "exec spec missing cwd".to_string())?
                .to_string();
            let mut args = Vec::new();
            if let Some(arr) = obj.get("args").and_then(JsonValue::as_array) {
                for item in arr {
                    let s = item
                        .as_str()
                        .ok_or_else(|| "exec spec args must be strings".to_string())?;
                    args.push(s.to_string());
                }
            }
            let mut env_set = BTreeMap::new();
            if let Some(env_obj) = obj.get("envSet").and_then(JsonValue::as_object) {
                for (k, v) in env_obj {
                    let s = v
                        .as_str()
                        .ok_or_else(|| format!("envSet[{}] must be a string", k))?;
                    env_set.insert(k.clone(), s.to_string());
                }
            }
            let mut env_remove = Vec::new();
            if let Some(arr) = obj.get("envRemove").and_then(JsonValue::as_array) {
                for item in arr {
                    let s = item
                        .as_str()
                        .ok_or_else(|| "envRemove entries must be strings".to_string())?;
                    env_remove.push(s.to_string());
                }
            }
            let keep_helper = obj
                .get("keepHelper")
                .and_then(JsonValue::as_bool)
                .unwrap_or(true);
            Ok(PrepareSpec::Exec {
                program,
                cwd,
                args,
                env_set,
                env_remove,
                keep_helper,
            })
        }
        other => Err(format!("unsupported launch spec action: {}", other)),
    }
}

#[cfg(windows)]
mod win32 {
    use std::ffi::{c_void, OsStr};
    use std::mem;
    use std::os::windows::ffi::OsStrExt;
    use std::os::windows::io::AsRawHandle;
    use std::process::Child;
    use std::ptr;

    type HANDLE = isize;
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
    const STD_INPUT_HANDLE: DWORD = 0xFFFF_FFF6;
    const STD_OUTPUT_HANDLE: DWORD = 0xFFFF_FFF5;
    const INVALID_HANDLE_VALUE: HANDLE = -1;
    const TH32CS_SNAPPROCESS: DWORD = 0x0000_0002;
    const MAX_PATH: usize = 260;
    const JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS: DWORD = 9;
    const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE: DWORD = 0x0000_2000;

    pub const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    #[repr(C)]
    struct ProcessEntry32W {
        dw_size: DWORD,
        cnt_usage: DWORD,
        th32_process_id: DWORD,
        th32_default_heap_id: usize,
        th32_module_id: DWORD,
        cnt_threads: DWORD,
        th32_parent_process_id: DWORD,
        pc_pri_class_base: LONG,
        dw_flags: DWORD,
        sz_exe_file: [u16; MAX_PATH],
    }

    #[repr(C)]
    pub(super) struct JobObjectBasicLimitInformation {
        per_process_user_time_limit: i64,
        per_job_user_time_limit: i64,
        limit_flags: DWORD,
        minimum_working_set_size: usize,
        maximum_working_set_size: usize,
        active_process_limit: DWORD,
        affinity: usize,
        priority_class: DWORD,
        scheduling_class: DWORD,
    }

    #[repr(C)]
    struct IoCounters {
        read_operation_count: u64,
        write_operation_count: u64,
        other_operation_count: u64,
        read_transfer_count: u64,
        write_transfer_count: u64,
        other_transfer_count: u64,
    }

    #[repr(C)]
    pub(super) struct JobObjectExtendedLimitInformation {
        basic_limit_information: JobObjectBasicLimitInformation,
        io_info: IoCounters,
        process_memory_limit: usize,
        job_memory_limit: usize,
        peak_process_memory_used: usize,
        peak_job_memory_used: usize,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn SetConsoleCtrlHandler(
            handler: Option<extern "system" fn(DWORD) -> BOOL>,
            add: BOOL,
        ) -> BOOL;
        fn GetStdHandle(std_handle: DWORD) -> HANDLE;
        fn GetConsoleMode(console_handle: HANDLE, mode: *mut DWORD) -> BOOL;
        fn SetConsoleMode(console_handle: HANDLE, mode: DWORD) -> BOOL;
        fn GetCurrentProcessId() -> DWORD;
        fn CreateToolhelp32Snapshot(flags: DWORD, process_id: DWORD) -> HANDLE;
        fn Process32FirstW(snapshot: HANDLE, entry: *mut ProcessEntry32W) -> BOOL;
        fn Process32NextW(snapshot: HANDLE, entry: *mut ProcessEntry32W) -> BOOL;
        fn CreateJobObjectW(job_attributes: *mut c_void, name: *const u16) -> HANDLE;
        fn SetInformationJobObject(
            job: HANDLE,
            info_class: DWORD,
            info: *const c_void,
            info_len: DWORD,
        ) -> BOOL;
        fn AssignProcessToJobObject(job: HANDLE, process: HANDLE) -> BOOL;
        fn CloseHandle(handle: HANDLE) -> BOOL;
    }

    pub struct ChildJobObject {
        handle: HANDLE,
    }

    impl ChildJobObject {
        pub fn create_kill_on_close() -> Option<Self> {
            let handle = unsafe { CreateJobObjectW(ptr::null_mut(), ptr::null()) };
            if handle == 0 || handle == INVALID_HANDLE_VALUE {
                return None;
            }
            let mut info: JobObjectExtendedLimitInformation = unsafe { mem::zeroed() };
            info.basic_limit_information.limit_flags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let ok = unsafe {
                SetInformationJobObject(
                    handle,
                    JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS,
                    (&info as *const JobObjectExtendedLimitInformation).cast::<c_void>(),
                    mem::size_of::<JobObjectExtendedLimitInformation>() as DWORD,
                )
            };
            if ok == 0 {
                unsafe {
                    let _ = CloseHandle(handle);
                }
                return None;
            }
            Some(Self { handle })
        }

        pub fn assign(&self, child: &Child) -> bool {
            let proc_handle = child.as_raw_handle() as HANDLE;
            if proc_handle == 0 || proc_handle == INVALID_HANDLE_VALUE {
                return false;
            }
            unsafe { AssignProcessToJobObject(self.handle, proc_handle) != 0 }
        }
    }

    impl Drop for ChildJobObject {
        fn drop(&mut self) {
            if self.handle != 0 && self.handle != INVALID_HANDLE_VALUE {
                unsafe {
                    let _ = CloseHandle(self.handle);
                }
                self.handle = 0;
            }
        }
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

    pub struct ConsoleModeGuard {
        stdin_handle: HANDLE,
        stdin_mode: Option<DWORD>,
        stdout_handle: HANDLE,
        stdout_mode: Option<DWORD>,
    }

    impl ConsoleModeGuard {
        pub fn capture() -> Self {
            let stdin_handle = unsafe { GetStdHandle(STD_INPUT_HANDLE) };
            let mut in_mode: DWORD = 0;
            let stdin_mode = if stdin_handle != 0
                && stdin_handle != INVALID_HANDLE_VALUE
                && unsafe { GetConsoleMode(stdin_handle, &mut in_mode) } != 0
            {
                Some(in_mode)
            } else {
                None
            };

            let stdout_handle = unsafe { GetStdHandle(STD_OUTPUT_HANDLE) };
            let mut out_mode: DWORD = 0;
            let stdout_mode = if stdout_handle != 0
                && stdout_handle != INVALID_HANDLE_VALUE
                && unsafe { GetConsoleMode(stdout_handle, &mut out_mode) } != 0
            {
                Some(out_mode)
            } else {
                None
            };

            Self {
                stdin_handle,
                stdin_mode,
                stdout_handle,
                stdout_mode,
            }
        }
    }

    impl Drop for ConsoleModeGuard {
        fn drop(&mut self) {
            if let Some(mode) = self.stdin_mode {
                unsafe {
                    let _ = SetConsoleMode(self.stdin_handle, mode);
                }
            }
            if let Some(mode) = self.stdout_mode {
                unsafe {
                    let _ = SetConsoleMode(self.stdout_handle, mode);
                }
            }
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
    pub fn is_stdout_console() -> bool {
        let stdout_handle = unsafe { GetStdHandle(STD_OUTPUT_HANDLE) };
        let mut out_mode: DWORD = 0;
        stdout_handle != 0
            && stdout_handle != INVALID_HANDLE_VALUE
            && unsafe { GetConsoleMode(stdout_handle, &mut out_mode) } != 0
    }

    pub fn has_orca_ancestor() -> bool {
        let snap = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
        if snap == 0 || snap == INVALID_HANDLE_VALUE {
            return false;
        }
        let mut table: std::collections::BTreeMap<DWORD, (DWORD, String)> =
            std::collections::BTreeMap::new();
        let mut entry = ProcessEntry32W {
            dw_size: std::mem::size_of::<ProcessEntry32W>() as DWORD,
            cnt_usage: 0,
            th32_process_id: 0,
            th32_default_heap_id: 0,
            th32_module_id: 0,
            cnt_threads: 0,
            th32_parent_process_id: 0,
            pc_pri_class_base: 0,
            dw_flags: 0,
            sz_exe_file: [0u16; MAX_PATH],
        };
        let mut ok = unsafe { Process32FirstW(snap, &mut entry) };
        while ok != 0 {
            let end = entry
                .sz_exe_file
                .iter()
                .position(|&c| c == 0)
                .unwrap_or(MAX_PATH);
            let name = String::from_utf16_lossy(&entry.sz_exe_file[..end]);
            table.insert(entry.th32_process_id, (entry.th32_parent_process_id, name));
            ok = unsafe { Process32NextW(snap, &mut entry) };
        }
        unsafe {
            let _ = CloseHandle(snap);
        }

        let mut pid = unsafe { GetCurrentProcessId() };
        for _ in 0..4 {
            let Some((parent_pid, _)) = table.get(&pid) else {
                break;
            };
            if *parent_pid == 0 || *parent_pid == pid {
                break;
            }
            if let Some((_, parent_name)) = table.get(parent_pid) {
                if super::is_orca_process_name(parent_name) {
                    return true;
                }
            }
            pid = *parent_pid;
        }
        false
    }
}

#[allow(dead_code)]
fn is_orca_process_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    let stem = lower.strip_suffix(".exe").unwrap_or(&lower);
    stem == "orca" || stem == "orcad" || stem.starts_with("orca-")
}

#[allow(dead_code)]
fn is_version_query(args: &[OsString]) -> bool {
    args.iter().any(|a| {
        let s = a.to_string_lossy();
        s == "--version" || s == "-v"
    })
}

fn wait_helper_bounded(helper: &mut Child, timeout: Duration) {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        match helper.try_wait() {
            Ok(Some(_)) => return,
            Ok(None) => thread::sleep(Duration::from_millis(25)),
            Err(_) => return,
        }
    }
    let _ = helper.kill();
    let _ = helper.wait();
}

fn resolve_runtime_paths() -> Result<(PathBuf, PathBuf), String> {
    let env_node = env::var_os("NED_CLI_NODE_EXECUTABLE").map(PathBuf::from);
    let env_script = env::var_os("NED_CLI_SCRIPT").map(PathBuf::from);
    if let (Some(node), Some(script)) = (env_node, env_script) {
        return Ok((node, script));
    }

    let exe_path = env::current_exe().map_err(|e| e.to_string())?;
    let install_dir = exe_path
        .parent()
        .and_then(|p| p.parent())
        .ok_or_else(|| "invalid installation layout".to_string())?;

    let host_exe = install_dir.join(if cfg!(windows) { "Ned.exe" } else { "Ned" });
    let cli_script = install_dir.join("resources").join("ned").join("cli.cjs");
    Ok((host_exe, cli_script))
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

    let (host_exe, cli_script) = match resolve_runtime_paths() {
        Ok(pair) => pair,
        Err(err) => {
            eprintln!("Ned CLI launcher error: {}", err);
            return ExitCode::from(1);
        }
    };

    if !host_exe.exists() || !cli_script.exists() {
        eprintln!(
            "Ned CLI launcher error: missing runtime files ({} / {})",
            host_exe.display(),
            cli_script.display()
        );
        return ExitCode::from(1);
    }

    let mut helper_cmd = Command::new(&host_exe);
    helper_cmd
        .arg(&cli_script)
        .arg("--internal-prepare")
        .args(&args)
        .env("ELECTRON_RUN_AS_NODE", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        helper_cmd.creation_flags(win32::CREATE_NO_WINDOW);
        let stdout_is_console = win32::is_stdout_console();
        helper_cmd.env("NED_STDOUT_IS_TTY", if stdout_is_console { "1" } else { "0" });
        if !stdout_is_console && is_version_query(&args) && win32::has_orca_ancestor() {
            helper_cmd.env("NED_OPENCODE_VERSION_COMPAT", "1");
        }
    }

    let mut helper = match helper_cmd.spawn() {
        Ok(child) => child,
        Err(err) => {
            eprintln!("Ned CLI launcher error: failed to start Ned helper ({})", err);
            return ExitCode::from(1);
        }
    };

    let mut helper_stdin = helper.stdin.take();
    let helper_stdout = match helper.stdout.take() {
        Some(s) => s,
        None => {
            helper_stdin.take();
            wait_helper_bounded(&mut helper, Duration::from_secs(2));
            eprintln!("Ned CLI launcher error: helper stdout unavailable");
            return ExitCode::from(1);
        }
    };

    let mut reader = BufReader::new(helper_stdout);
    let mut line = String::new();
    let mut spec_json: Option<String> = None;
    loop {
        line.clear();
        match reader.read_line(&mut line) {
            Ok(0) => break,
            Ok(_) => {
                let trimmed = line.trim_end_matches(&['\r', '\n'][..]);
                if let Some(rest) = trimmed.strip_prefix(SPEC_PREFIX) {
                    spec_json = Some(rest.to_string());
                    break;
                }
                if !trimmed.is_empty() {
                    let _ = writeln!(io::stdout(), "{}", trimmed);
                }
            }
            Err(err) => {
                eprintln!("Ned CLI launcher error: failed reading helper output ({})", err);
                break;
            }
        }
    }
    drop(reader);

    let spec = match spec_json {
        Some(raw) => match parse_prepare_spec(&raw) {
            Ok(s) => s,
            Err(err) => {
                helper_stdin.take();
                wait_helper_bounded(&mut helper, Duration::from_secs(2));
                eprintln!("Ned CLI launcher error: invalid launch spec ({})", err);
                return ExitCode::from(1);
            }
        },
        None => {
            helper_stdin.take();
            let exit = helper.wait().ok().and_then(|s| s.code()).unwrap_or(1);
            return ExitCode::from(if exit == 0 { 1 } else { (exit & 0xff) as u8 });
        }
    };

    match spec {
        PrepareSpec::Exit {
            code,
            stdout,
            stderr,
        } => {
            if let Some(out) = stdout {
                let _ = io::stdout().write_all(out.as_bytes());
                let _ = io::stdout().flush();
            }
            if let Some(err) = stderr {
                let _ = io::stderr().write_all(err.as_bytes());
                let _ = io::stderr().flush();
            }
            helper_stdin.take();
            wait_helper_bounded(&mut helper, Duration::from_secs(3));
            ExitCode::from(code)
        }
        PrepareSpec::Exec {
            program,
            cwd,
            args: child_args,
            env_set,
            env_remove,
            keep_helper,
        } => {
            #[cfg(windows)]
            win32::install_console_ctrl_handler();
            #[cfg(windows)]
            let _console_guard = win32::ConsoleModeGuard::capture();
            // Create a KILL_ON_JOB_CLOSE Job Object AFTER the helper emitted NED_CLI_SPEC so
            // any auto-started detached shared Ned host stays outside this launcher's job.
            #[cfg(windows)]
            let child_job = win32::ChildJobObject::create_kill_on_close();

            if keep_helper {
                #[cfg(windows)]
                if let Some(ref job) = child_job {
                    let _ = job.assign(&helper);
                }
            }

            let mut child_cmd = Command::new(&program);
            child_cmd
                .args(&child_args)
                .current_dir(&cwd)
                .stdin(Stdio::inherit())
                .stdout(Stdio::inherit())
                .stderr(Stdio::inherit());
            for key in &env_remove {
                child_cmd.env_remove(key);
            }
            for (k, v) in &env_set {
                child_cmd.env(k, v);
            }

            let mut child = match child_cmd.spawn() {
                Ok(child) => child,
                Err(err) => {
                    #[cfg(windows)]
                    drop(_console_guard);
                    eprintln!(
                        "Ned CLI launcher error: failed to start CLI engine '{}' ({})",
                        program, err
                    );
                    helper_stdin.take();
                    wait_helper_bounded(&mut helper, Duration::from_secs(3));
                    return ExitCode::from(1);
                }
            };

            #[cfg(windows)]
            if let Some(ref job) = child_job {
                let _ = job.assign(&child);
            }

            // When the helper handed off its lease (e.g. `ned acp`), reap it immediately so
            // no redundant Ned.exe helper process lingers alongside agent.cjs.
            if !keep_helper {
                helper_stdin.take();
                wait_helper_bounded(&mut helper, Duration::from_secs(3));
            }

            let exit_code = match child.wait() {
                Ok(status) => match status.code() {
                    Some(c) => (c & 0xff) as u8,
                    None => 1,
                },
                Err(err) => {
                    eprintln!(
                        "Ned CLI launcher error: failed waiting for CLI engine '{}' ({})",
                        program, err
                    );
                    1
                }
            };

            #[cfg(windows)]
            drop(_console_guard);

            if keep_helper {
                // Closing helper stdin signals cli.cjs to detach the CLI session and close CliRelay.
                helper_stdin.take();
                wait_helper_bounded(&mut helper, Duration::from_secs(5));
            }
            #[cfg(windows)]
            drop(child_job);
            ExitCode::from(exit_code)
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

        let (removed, removed_changed) =
            update_path_list(&added, &target.to_ascii_uppercase(), false);
        assert!(removed_changed);
        assert_eq!(removed, existing);
    }

    #[test]
    fn parse_prepare_spec_handles_exec_unicode_escapes_and_exit() {
        let raw = r#"{"action":"exec","program":"C:\\Program Files\\Ned\\resources\\opencode-cli.exe","cwd":"C:\\작업\\프로젝트","args":["--server","http://127.0.0.1:54321","--prompt","첫 줄\n둘째 줄 \"인용\""],"envSet":{"NED_CLI_VERSION":"Ned 0.5.0 \u00b7 rebuild 1","OPENCODE_PASSWORD":"secret"},"envRemove":["ELECTRON_RUN_AS_NODE"]}"#;
        let spec = parse_prepare_spec(raw).expect("valid exec spec");
        match spec {
            PrepareSpec::Exec {
                program,
                cwd,
                args,
                env_set,
                env_remove,
                keep_helper,
            } => {
                assert_eq!(program, "C:\\Program Files\\Ned\\resources\\opencode-cli.exe");
                assert_eq!(cwd, "C:\\작업\\프로젝트");
                assert_eq!(
                    args,
                    vec![
                        "--server",
                        "http://127.0.0.1:54321",
                        "--prompt",
                        "첫 줄\n둘째 줄 \"인용\""
                    ]
                );
                assert_eq!(
                    env_set.get("NED_CLI_VERSION").map(String::as_str),
                    Some("Ned 0.5.0 · rebuild 1")
                );
                assert_eq!(env_remove, vec!["ELECTRON_RUN_AS_NODE"]);
                assert!(keep_helper);
            }
            _ => panic!("expected Exec"),
        }

        let acp_raw = r#"{"action":"exec","program":"C:\\Ned\\Ned.exe","cwd":"C:\\proj","args":["agent.cjs"],"envSet":{},"envRemove":[],"keepHelper":false}"#;
        match parse_prepare_spec(acp_raw).expect("valid acp handoff spec") {
            PrepareSpec::Exec { keep_helper, .. } => assert!(!keep_helper),
            _ => panic!("expected Exec"),
        }

        let exit_raw = r#"{"action":"exit","code":2,"stderr":"오류 메시지\n"}"#;
        assert_eq!(
            parse_prepare_spec(exit_raw).expect("valid exit spec"),
            PrepareSpec::Exit {
                code: 2,
                stdout: None,
                stderr: Some("오류 메시지\n".to_string()),
            }
        );
    }

    #[test]
    fn orca_process_and_version_detection() {
        assert!(is_orca_process_name("Orca.exe"));
        assert!(is_orca_process_name("orcad.exe"));
        assert!(is_orca_process_name("orca-process-host.exe"));
        assert!(!is_orca_process_name("pwsh.exe"));
        assert!(!is_orca_process_name("powershell.exe"));
        assert!(!is_orca_process_name("cmd.exe"));
        assert!(!is_orca_process_name("Ned.exe"));

        assert!(is_version_query(&[OsString::from("--version")]));
        assert!(is_version_query(&[OsString::from("-v")]));
        assert!(!is_version_query(&[OsString::from("acp")]));
    }

    #[cfg(windows)]
    #[test]
    fn win32_job_object_layout_and_creation() {
        assert_eq!(
            std::mem::size_of::<win32::JobObjectBasicLimitInformation>(),
            64
        );
        assert_eq!(
            std::mem::size_of::<win32::JobObjectExtendedLimitInformation>(),
            144
        );
        let job = win32::ChildJobObject::create_kill_on_close();
        assert!(job.is_some(), "CreateJobObjectW + SetInformationJobObject failed");
    }
}
