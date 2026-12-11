use serde_json::{json, Value};
use std::sync::Arc;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::sync::{mpsc, RwLock};
use tokio::time::{sleep, Duration};

const PIPE_PATH: &str = r"\\.\pipe\nekodrop";

#[derive(Clone)]
pub struct PipeBridge {
    tx: Arc<RwLock<Option<mpsc::UnboundedSender<String>>>>,
    connected: Arc<RwLock<bool>>,
}

impl PipeBridge {
    pub fn new() -> Self {
        Self {
            tx: Arc::new(RwLock::new(None)),
            connected: Arc::new(RwLock::new(false)),
        }
    }

    pub async fn is_connected(&self) -> bool {
        *self.connected.read().await
    }

    pub async fn send_json(&self, payload: Value) -> Result<(), String> {
        let guard = self.tx.read().await;
        let sender = guard
            .as_ref()
            .ok_or_else(|| "NekoDropService named pipe is not connected".to_string())?;
        let line = serde_json::to_string(&payload).map_err(|e| e.to_string())?;
        sender.send(line).map_err(|e| e.to_string())
    }

    pub fn spawn_loop(&self, app: AppHandle) {
        let bridge = self.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                #[cfg(windows)]
                {
                    if let Err(err) = bridge.connect_and_pump(&app).await {
                        let _ = app.emit(
                            "nekodrop://connection",
                            json!({ "connected": false, "reason": err }),
                        );
                    }
                }
                #[cfg(not(windows))]
                {
                    let _ = app.emit(
                        "nekodrop://connection",
                        json!({ "connected": false, "reason": "Named pipe is Windows-only" }),
                    );
                }

                *bridge.connected.write().await = false;
                *bridge.tx.write().await = None;
                sleep(Duration::from_secs(2)).await;
            }
        });
    }

    #[cfg(windows)]
    async fn connect_and_pump(&self, app: &AppHandle) -> Result<(), String> {
        use tokio::net::windows::named_pipe::ClientOptions;

        let client = ClientOptions::new()
            .open(PIPE_PATH)
            .map_err(|e| format!("Cannot open {PIPE_PATH}: {e}"))?;

        let (reader_half, mut writer_half) = tokio::io::split(client);
        let (tx, mut rx) = mpsc::unbounded_channel::<String>();

        *self.tx.write().await = Some(tx.clone());
        *self.connected.write().await = true;
        let _ = app.emit("nekodrop://connection", json!({ "connected": true }));

        // Register desktop client with NekoDropService, wake radio, and request initial snapshot + cards
        let _ = tx.send(json!({ "do": "client-open" }).to_string());
        let _ = tx.send(json!({ "do": "panel-visible", "on": true }).to_string());
        let _ = tx.send(json!({ "do": "wake", "retry": false, "fromBle": false }).to_string());
        let _ = tx.send(json!({ "do": "status" }).to_string());
        let _ = tx.send(json!({ "do": "cards" }).to_string());

        let writer_task = tokio::spawn(async move {
            while let Some(mut line) = rx.recv().await {
                line.push('\n');
                if writer_half.write_all(line.as_bytes()).await.is_err() {
                    break;
                }
                if writer_half.flush().await.is_err() {
                    break;
                }
            }
        });

        let mut lines = BufReader::new(reader_half).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            if let Ok(parsed) = serde_json::from_str::<Value>(&line) {
                let event = parsed
                    .get("event")
                    .and_then(|v| v.as_str())
                    .unwrap_or("state");
                match event {
                    "log" => {
                        let _ = app.emit("nekodrop://log", &parsed);
                    }
                    "cards" => {
                        let _ = app.emit("nekodrop://cards", &parsed);
                    }
                    "wifi-connect" => {
                        let _ = app.emit("nekodrop://wifi-connect", &parsed);
                    }
                    _ => {
                        let _ = app.emit("nekodrop://state", &parsed);
                    }
                }
            }
        }

        writer_task.abort();
        Ok(())
    }
}
