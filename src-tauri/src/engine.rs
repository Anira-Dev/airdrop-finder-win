use crate::settings::AppSettings;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::Arc;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::{mpsc, RwLock};
use tokio::time::{sleep, Duration};

#[derive(Clone)]
pub struct AirDropEngine {
    tx: Arc<RwLock<Option<mpsc::UnboundedSender<String>>>>,
    running: Arc<RwLock<bool>>,
}

impl AirDropEngine {
    pub fn new() -> Self {
        Self {
            tx: Arc::new(RwLock::new(None)),
            running: Arc::new(RwLock::new(false)),
        }
    }

    pub async fn is_running(&self) -> bool {
        *self.running.read().await
    }

    pub async fn send_cmd(&self, payload: Value) -> Result<(), String> {
        let guard = self.tx.read().await;
        let sender = guard
            .as_ref()
            .ok_or_else(|| "AirDrop Python engine is not running".to_string())?;
        let line = serde_json::to_string(&payload).map_err(|e| e.to_string())?;
        sender.send(line).map_err(|e| e.to_string())
    }

    fn find_engine_paths() -> Option<(PathBuf, PathBuf)> {
        let candidates = [
            PathBuf::from(r"C:\Program Files\nekodrop"),
            PathBuf::from(r"C:\Users\SiRan-Dev\.gemini\antigravity\scratch\airdrop-win\stage-be200"),
        ];
        for root in candidates {
            let py = root.join("python").join("python.exe");
            let script = root.join("airdrop").join("engine.py");
            if py.exists() && script.exists() {
                return Some((py, script));
            }
        }
        None
    }

    pub fn spawn_loop(&self, app: AppHandle) {
        let eng = self.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                if let Some((py, script)) = Self::find_engine_paths() {
                    let _ = eng.run_once(&app, py, script).await;
                }
                *eng.running.write().await = false;
                *eng.tx.write().await = None;
                let _ = app.emit("nekodrop://engine-status", json!({ "running": false }));
                sleep(Duration::from_secs(3)).await;
            }
        });
    }

    async fn run_once(&self, app: &AppHandle, py: PathBuf, script: PathBuf) -> Result<(), String> {
        let computer_name =
            std::env::var("COMPUTERNAME").unwrap_or_else(|_| "Windows-BE200".to_string());
        let save_dir = PathBuf::from(AppSettings::load().download_dir);
        let _ = std::fs::create_dir_all(&save_dir);

        let mut cmd = Command::new(&py);
        cmd.arg("-u")
            .arg(&script)
            .arg("--name")
            .arg(&computer_name)
            .arg("--outdir")
            .arg(&save_dir)
            .env("NEKODROP_SERVICE_ID", "be200a1b2c3d")
            .env("NEKODROP_MEDIA_MODE", "original")
            .current_dir(script.parent().unwrap_or_else(|| std::path::Path::new(".")))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        #[cfg(windows)]
        {
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let mut child = cmd.spawn().map_err(|e| e.to_string())?;
        let mut stdin = child.stdin.take().ok_or("no stdin")?;
        let stdout = child.stdout.take().ok_or("no stdout")?;
        let stderr = child.stderr.take().ok_or("no stderr")?;

        let (tx, mut rx) = mpsc::unbounded_channel::<String>();
        *self.tx.write().await = Some(tx.clone());
        *self.running.write().await = true;
        let _ = app.emit("nekodrop://engine-status", json!({ "running": true }));

        // Automatically start looking for nearby Apple devices
        let _ = tx.send(json!({ "do": "look", "on": true }).to_string());

        let writer = tokio::spawn(async move {
            while let Some(mut line) = rx.recv().await {
                line.push('\n');
                if stdin.write_all(line.as_bytes()).await.is_err() {
                    break;
                }
                let _ = stdin.flush().await;
            }
        });

        let app_err = app.clone();
        let err_reader = tokio::spawn(async move {
            let mut lines = BufReader::new(stderr).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let _ = app_err.emit("nekodrop://log", json!({ "line": format!("[engine] {line}") }));
            }
        });

        let mut out_lines = BufReader::new(stdout).lines();
        while let Ok(Some(line)) = out_lines.next_line().await {
            if let Ok(val) = serde_json::from_str::<Value>(&line) {
                let _ = app.emit("nekodrop://engine", &val);
            } else {
                let _ = app.emit("nekodrop://log", json!({ "line": format!("[engine] {line}") }));
            }
        }

        writer.abort();
        err_reader.abort();
        let _ = child.wait().await;
        Ok(())
    }
}
