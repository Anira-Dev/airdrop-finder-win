import { NetMode } from "./types";

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function invokeCommand<T = void>(
  cmd: string,
  args?: Record<string, unknown>
): Promise<T | null> {
  if (!isTauriRuntime()) return null;
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

export async function listenEvent<T>(
  eventName: string,
  handler: (payload: T) => void
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  const unlisten = await listen<T>(eventName, (event) => handler(event.payload));
  return unlisten;
}

export async function setServiceMode(mode: NetMode): Promise<void> {
  await invokeCommand("set_mode", { mode });
}

export async function setFastTransferMode(on: boolean): Promise<void> {
  await invokeCommand("send_pipe_command", { payload: { do: "high-throughput", on } });
}

export async function wakeServiceRadio(): Promise<void> {
  await invokeCommand("wake_radio");
}

export async function restoreWindowsWifi(): Promise<void> {
  await invokeCommand("restore_windows_wifi");
}

export async function sendEngineCommand(payload: Record<string, unknown>): Promise<void> {
  await invokeCommand("send_engine_command", { payload });
}

export async function pickFiles(): Promise<string[]> {
  return (await invokeCommand<string[]>("pick_files")) ?? [];
}

export interface AppSettingsData {
  downloadDir: string;
  serviceAutoStart: boolean;
  manageServiceLifecycle: boolean;
}

export async function getAppSettings(): Promise<AppSettingsData | null> {
  return invokeCommand<AppSettingsData>("get_settings");
}

export async function saveAppSettings(newSettings: AppSettingsData): Promise<AppSettingsData | null> {
  return invokeCommand<AppSettingsData>("save_settings", { newSettings });
}

export async function pickFolder(initialDir?: string): Promise<string | null> {
  return invokeCommand<string | null>("pick_folder", { initialDir: initialDir ?? null });
}

export async function windowAction(action: "minimize" | "maximize" | "close"): Promise<void> {
  if (!isTauriRuntime()) return;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const win = getCurrentWindow();
  if (action === "minimize") await win.minimize();
  else if (action === "maximize") await win.toggleMaximize();
  else if (action === "close") await win.close();
}
