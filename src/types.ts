export type NetMode = "concurrent" | "ondemand" | "off";
export type Discoverability = "everyone" | "contacts" | "off";
export type SidebarSection = "airdrop" | "recents" | "downloads" | "desktop" | "documents";

export interface AirDropDevice {
  id: string;
  name: string;
  model: string;
  kind: "iphone" | "ipad" | "mac";
  avatarText: string;
  accent: string;
  rssi?: number;
  /** Position on radar canvas in percentage (x: 15..85, y: 18..62) */
  x: number;
  y: number;
  status: "idle" | "waiting" | "sending" | "receiving" | "done" | "declined";
  progress: number; // 0..100
  speedMbps?: number;
  statusLabel?: string;
}

export interface IncomingRequest {
  id: string;
  senderName: string;
  senderModel: string;
  files: { name: string; sizeBytes: number; kind: "image" | "video" | "document" }[];
}

export interface TransferRecord {
  id: string;
  direction: "sent" | "received";
  peerName: string;
  fileName: string;
  sizeBytes: number;
  timestamp: string;
  status: "completed" | "failed" | "cancelled";
  speedLabel: string;
}

export interface ServiceState {
  pipeConnected: boolean;
  demoMode: boolean;
  mode: NetMode;
  radioState: string;
  cardName: string;
  pciId: string;
  awdlChannel: number;
  awdlWidth: number;
  lateListener: boolean;
  ampduEnabled: boolean;
  wifiSsid?: string;
}

export interface LogEntry {
  id: number;
  time: string;
  text: string;
  level: "info" | "ok" | "warn" | "error";
}
