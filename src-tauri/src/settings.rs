use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub download_dir: String,
    pub service_auto_start: bool,
    pub manage_service_lifecycle: bool,
}

impl AppSettings {
    pub fn config_path() -> PathBuf {
        let base = std::env::var("APPDATA")
            .or_else(|_| std::env::var("USERPROFILE"))
            .unwrap_or_else(|_| ".".to_string());
        PathBuf::from(base)
            .join("airdrop-finder-win")
            .join("settings.json")
    }

    pub fn system_downloads_dir() -> String {
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            if let Ok(out) = std::process::Command::new("reg")
                .args([
                    "query",
                    r"HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders",
                    "/v",
                    "{374DE290-123F-4565-9164-39C4925E467B}",
                ])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
            {
                let text = String::from_utf8_lossy(&out.stdout);
                for line in text.lines() {
                    if line.contains("{374DE290-123F-4565-9164-39C4925E467B}") {
                        if let Some(idx) = line.find("REG_") {
                            let rest = &line[idx..];
                            if let Some(val) = rest.split_whitespace().nth(1) {
                                if let Some(pos) = rest.find(val) {
                                    let raw = rest[pos..].trim();
                                    let user_profile = std::env::var("USERPROFILE")
                                        .unwrap_or_else(|_| r"C:\Users\Public".to_string());
                                    let expanded = raw.replace("%USERPROFILE%", &user_profile);
                                    if !expanded.is_empty() {
                                        return expanded;
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        let user_profile =
            std::env::var("USERPROFILE").unwrap_or_else(|_| r"C:\Users\Public".to_string());
        PathBuf::from(user_profile)
            .join("Downloads")
            .to_string_lossy()
            .to_string()
    }

    pub fn query_service_autostart() -> bool {
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            if let Ok(out) = std::process::Command::new("sc.exe")
                .args(["qc", "NekoDropService"])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
            {
                let text = String::from_utf8_lossy(&out.stdout);
                return text.contains("AUTO_START");
            }
        }
        true
    }

    pub fn load() -> Self {
        let path = Self::config_path();
        if let Ok(raw) = std::fs::read_to_string(&path) {
            if let Ok(mut parsed) = serde_json::from_str::<Self>(&raw) {
                if parsed.download_dir.trim().is_empty() {
                    parsed.download_dir = Self::system_downloads_dir();
                }
                parsed.service_auto_start = Self::query_service_autostart();
                return parsed;
            }
        }
        Self {
            download_dir: Self::system_downloads_dir(),
            service_auto_start: Self::query_service_autostart(),
            manage_service_lifecycle: true,
        }
    }

    pub fn save(&self) -> Result<(), String> {
        let path = Self::config_path();
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let json = serde_json::to_string_pretty(self).map_err(|e| e.to_string())?;
        std::fs::write(&path, json).map_err(|e| e.to_string())
    }
}

#[cfg(windows)]
fn run_sc_elevated_if_needed(args: &[&str]) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;

    let direct = std::process::Command::new("sc.exe")
        .args(args)
        .creation_flags(CREATE_NO_WINDOW)
        .status()
        .map_err(|e| e.to_string())?;
    if direct.success() {
        return Ok(());
    }

    // Fall back to UAC-elevated sc.exe when running as standard user
    let joined = args.join(" ");
    let ps_cmd = format!(
        "$p = Start-Process sc.exe -ArgumentList '{}' -Verb RunAs -WindowStyle Hidden -PassThru -Wait; exit $p.ExitCode",
        joined.replace('\'', "''")
    );
    let status = std::process::Command::new("powershell.exe")
        .args(["-NoProfile", "-Command", &ps_cmd])
        .creation_flags(CREATE_NO_WINDOW)
        .status()
        .map_err(|e| e.to_string())?;
    if status.success() {
        Ok(())
    } else {
        Err(format!("sc.exe {joined} failed (exit {:?})", status.code()))
    }
}

pub fn set_service_autostart(auto_start: bool) -> Result<(), String> {
    #[cfg(windows)]
    {
        let mode = if auto_start { "auto" } else { "demand" };
        run_sc_elevated_if_needed(&["config", "NekoDropService", "start=", mode])
    }
    #[cfg(not(windows))]
    {
        let _ = auto_start;
        Ok(())
    }
}

pub fn ensure_service_running() -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        if let Ok(out) = std::process::Command::new("sc.exe")
            .args(["query", "NekoDropService"])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        {
            let text = String::from_utf8_lossy(&out.stdout);
            if text.contains("RUNNING") || text.contains("START_PENDING") {
                return Ok(());
            }
            if !text.contains("SERVICE_NAME") {
                return Ok(());
            }
        }
        run_sc_elevated_if_needed(&["start", "NekoDropService"])
    }
    #[cfg(not(windows))]
    {
        Ok(())
    }
}

pub fn stop_service_cleanly() -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        if let Ok(out) = std::process::Command::new("sc.exe")
            .args(["query", "NekoDropService"])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        {
            let text = String::from_utf8_lossy(&out.stdout);
            if text.contains("STOPPED") || !text.contains("SERVICE_NAME") {
                return Ok(());
            }
        }
        run_sc_elevated_if_needed(&["stop", "NekoDropService"])
    }
    #[cfg(not(windows))]
    {
        Ok(())
    }
}
