#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod engine;
mod pipe;
mod settings;

use engine::AirDropEngine;
use pipe::PipeBridge;
use serde_json::{json, Value};
use settings::AppSettings;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::{Manager, State, WindowEvent};

#[tauri::command]
async fn get_pipe_connected(bridge: State<'_, PipeBridge>) -> Result<bool, String> {
    Ok(bridge.is_connected().await)
}

#[tauri::command]
async fn get_engine_running(eng: State<'_, AirDropEngine>) -> Result<bool, String> {
    Ok(eng.is_running().await)
}

#[tauri::command]
async fn send_pipe_command(bridge: State<'_, PipeBridge>, payload: Value) -> Result<(), String> {
    bridge.send_json(payload).await
}

#[tauri::command]
async fn send_engine_command(eng: State<'_, AirDropEngine>, payload: Value) -> Result<(), String> {
    eng.send_cmd(payload).await
}

#[tauri::command]
async fn set_mode(bridge: State<'_, PipeBridge>, mode: String) -> Result<(), String> {
    bridge
        .send_json(json!({ "do": "mode", "mode": mode }))
        .await
}

#[tauri::command]
async fn wake_radio(
    bridge: State<'_, PipeBridge>,
    eng: State<'_, AirDropEngine>,
) -> Result<(), String> {
    let _ = bridge
        .send_json(json!({ "do": "wake", "retry": false, "fromBle": false }))
        .await;
    let _ = eng.send_cmd(json!({ "do": "look", "on": true })).await;
    Ok(())
}

#[tauri::command]
async fn restore_windows_wifi(bridge: State<'_, PipeBridge>) -> Result<(), String> {
    bridge.send_json(json!({ "do": "stop" })).await
}

#[tauri::command]
async fn get_settings() -> Result<AppSettings, String> {
    Ok(AppSettings::load())
}

#[tauri::command]
async fn save_settings(
    eng: State<'_, AirDropEngine>,
    new_settings: AppSettings,
) -> Result<AppSettings, String> {
    let prev = AppSettings::load();
    if new_settings.service_auto_start != prev.service_auto_start {
        let auto = new_settings.service_auto_start;
        tokio::task::spawn_blocking(move || settings::set_service_autostart(auto))
            .await
            .map_err(|e| e.to_string())??;
    }
    let _ = std::fs::create_dir_all(&new_settings.download_dir);
    new_settings.save()?;
    if new_settings.download_dir != prev.download_dir {
        let _ = eng
            .send_cmd(json!({ "do": "set", "folder": new_settings.download_dir }))
            .await;
    }
    Ok(AppSettings::load())
}

#[tauri::command]
async fn pick_folder(initial_dir: Option<String>) -> Result<Option<String>, String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let init = initial_dir.unwrap_or_default().replace('\'', "''");
        let ps = format!(
            "Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = '选择隔空投送文件保存目录'; if ('{}' -and (Test-Path '{}')) {{ $d.SelectedPath = '{}' }}; if ($d.ShowDialog() -eq 'OK') {{ $d.SelectedPath }}",
            init, init, init
        );
        let out = tokio::task::spawn_blocking(move || {
            std::process::Command::new("powershell.exe")
                .args(["-NoProfile", "-STA", "-Command", &ps])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
        })
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
        let raw = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if raw.is_empty() {
            Ok(None)
        } else {
            Ok(Some(raw))
        }
    }
    #[cfg(not(windows))]
    {
        let _ = initial_dir;
        Ok(None)
    }
}

#[tauri::command]
async fn pick_files() -> Result<Vec<String>, String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let ps = r#"Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.OpenFileDialog; $d.Multiselect = $true; $d.Title = '选择要通过隔空投送发送的文件'; if ($d.ShowDialog() -eq 'OK') { $d.FileNames | ConvertTo-Json -Compress } else { '[]' }"#;
        let out = tokio::task::spawn_blocking(move || {
            std::process::Command::new("powershell.exe")
                .args(["-NoProfile", "-STA", "-Command", ps])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
        })
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;

        let raw = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if raw.is_empty() || raw == "[]" {
            return Ok(vec![]);
        }
        if let Ok(arr) = serde_json::from_str::<Vec<String>>(&raw) {
            return Ok(arr);
        }
        if let Ok(single) = serde_json::from_str::<String>(&raw) {
            return Ok(vec![single]);
        }
        Ok(vec![])
    }
    #[cfg(not(windows))]
    {
        Ok(vec![])
    }
}

#[tauri::command]
async fn set_panel_visible(bridge: State<'_, PipeBridge>, visible: bool) -> Result<(), String> {
    bridge
        .send_json(json!({ "do": "panel-visible", "on": visible }))
        .await
}

fn main() {
    let bridge = PipeBridge::new();
    let engine = AirDropEngine::new();
    let closing = Arc::new(AtomicBool::new(false));

    let bridge_for_close = bridge.clone();
    let engine_for_close = engine.clone();
    let closing_flag = closing.clone();

    tauri::Builder::default()
        .manage(bridge.clone())
        .manage(engine.clone())
        .setup(move |app| {
            #[cfg(target_os = "windows")]
            if let Some(window) = app.get_webview_window("main") {
                let _ = window_vibrancy::apply_mica(&window, None)
                    .or_else(|_| window_vibrancy::apply_acrylic(&window, Some((245, 245, 247, 210))));
            }

            // Start NekoDropService automatically on launch when lifecycle management is enabled
            let cfg = AppSettings::load();
            if cfg.manage_service_lifecycle {
                std::thread::spawn(|| {
                    let _ = settings::ensure_service_running();
                });
            }

            bridge.spawn_loop(app.handle().clone());
            engine.spawn_loop(app.handle().clone());
            Ok(())
        })
        .on_window_event(move |window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if closing_flag.swap(true, Ordering::SeqCst) {
                    return;
                }
                let cfg = AppSettings::load();
                if cfg.manage_service_lifecycle {
                    api.prevent_close();
                    let _ = window.hide();
                    let app_handle = window.app_handle().clone();
                    let br = bridge_for_close.clone();
                    let eng = engine_for_close.clone();
                    tauri::async_runtime::spawn(async move {
                        let _ = eng.send_cmd(json!({ "do": "quit" })).await;
                        let _ = br.send_json(json!({ "do": "client-quit" })).await;
                        let _ = br.send_json(json!({ "do": "stop" })).await;
                        tokio::time::sleep(std::time::Duration::from_millis(800)).await;
                        let _ = tokio::task::spawn_blocking(settings::stop_service_cleanly).await;
                        app_handle.exit(0);
                    });
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_pipe_connected,
            get_engine_running,
            send_pipe_command,
            send_engine_command,
            set_mode,
            wake_radio,
            restore_windows_wifi,
            set_panel_visible,
            pick_files,
            pick_folder,
            get_settings,
            save_settings
        ])
        .run(tauri::generate_context!())
        .expect("error while running AirDrop Finder for Windows");
}
