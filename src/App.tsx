import React, { useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  FileText,
  Folder,
  HardDrive,
  Laptop,
  Monitor,
  Radio,
  RotateCcw,
  Settings,
  Smartphone,
  Tablet,
  Terminal,
  Upload,
  Wifi,
  X,
  Zap,
} from "lucide-react";
import { AirDropIcon } from "./components/AirDropIcon";
import {
  AppSettingsData,
  getAppSettings,
  invokeCommand,
  listenEvent,
  pickFiles,
  pickFolder,
  restoreWindowsWifi,
  saveAppSettings,
  sendEngineCommand,
  setFastTransferMode,
  setServiceMode,
  wakeServiceRadio,
  windowAction,
} from "./bridge";
import {
  AirDropDevice,
  Discoverability,
  IncomingRequest,
  LogEntry,
  NetMode,
  ServiceState,
  SidebarSection,
  TransferRecord,
} from "./types";

const INITIAL_DEVICES: AirDropDevice[] = [];

const INITIAL_HISTORY: TransferRecord[] = [];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function nowTime(): string {
  return new Date().toLocaleTimeString("zh-CN", { hour12: false });
}

export default function App() {
  const [section, setSection] = useState<SidebarSection>("airdrop");
  const [discoverability, setDiscoverability] = useState<Discoverability>("everyone");
  const [devices, setDevices] = useState<AirDropDevice[]>(INITIAL_DEVICES);
  const [history, setHistory] = useState<TransferRecord[]>(INITIAL_HISTORY);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [incoming, setIncoming] = useState<IncomingRequest | null>(null);
  const [activeRx, setActiveRx] = useState<{
    id: string;
    sender: string;
    fileName: string;
    done: number;
    total: number;
    pct: number;
    mbps: number;
  } | null>(null);
  const [showDiag, setShowDiag] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [appSettings, setAppSettings] = useState<AppSettingsData>({
    downloadDir: "",
    serviceAutoStart: true,
    manageServiceLifecycle: true,
  });
  const [settingsMsg, setSettingsMsg] = useState<string>("");
  const [fastTransfer, setFastTransfer] = useState(false);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const logIdRef = useRef(1);
  const sendPeerMapRef = useRef<Record<string, { peerId: string; peerName: string; fileName: string; startMs: number }>>({});
  const rxStartMapRef = useRef<Record<string, { sender: string; fileName: string; total: number; startMs: number }>>({});

  const [service, setService] = useState<ServiceState>({
    pipeConnected: false,
    demoMode: true,
    mode: "concurrent",
    radioState: "待机（演示预览）",
    cardName: "Intel(R) Wi-Fi 7 BE200 320MHz",
    pciId: "8086:272B",
    awdlChannel: 149,
    awdlWidth: 80,
    lateListener: true,
    ampduEnabled: true,
    wifiSsid: "Home-WiFi-7",
  });

  const [logs, setLogs] = useState<LogEntry[]>([
    {
      id: 0,
      time: nowTime(),
      text: "card 8086:272B (GL/FM) -> iwlwifi-gl-c0-fm-c0-100.ucode [late_listener=1, mld_ampdu=1]",
      level: "ok",
    },
  ]);

  const pushLog = (text: string, level: LogEntry["level"] = "info") => {
    const id = logIdRef.current++;
    setLogs((prev) => [{ id, time: nowTime(), text, level }, ...prev].slice(0, 120));
  };

  // Wire up real NekoDropService named pipe events when running in Tauri
  useEffect(() => {
    const cleanups: (() => void)[] = [];

    (async () => {
      const loaded = await getAppSettings();
      if (loaded) setAppSettings(loaded);

      const connected = await invokeCommand<boolean>("get_pipe_connected");
      if (connected) {
        setService((s) => ({ ...s, pipeConnected: true, demoMode: false, radioState: "已连接 NekoDropService" }));
      }

      cleanups.push(
        await listenEvent<{ connected: boolean; reason?: string }>("nekodrop://connection", (p) => {
          setService((s) => ({
            ...s,
            pipeConnected: p.connected,
            demoMode: !p.connected,
            radioState: p.connected ? "已连接 NekoDropService" : "未检测到服务（演示模式）",
          }));
          pushLog(
            p.connected
              ? "已连接 \\\\.\\pipe\\nekodrop"
              : `命名管道未连接（${p.reason ?? "等待服务启动"}），已切换演示预览`,
            p.connected ? "ok" : "warn"
          );
        })
      );

      cleanups.push(
        await listenEvent<Record<string, unknown>>("nekodrop://state", (st) => {
          if (typeof st.highThroughput === "boolean") {
            setFastTransfer(st.highThroughput);
          }
          setService((s) => ({
            ...s,
            mode: ((st.mode as string)?.toLowerCase() as NetMode) || s.mode,
            radioState: (st.state as string) || s.radioState,
            awdlChannel: (st.channel as number) || s.awdlChannel,
            wifiSsid: (st.ssid as string) || s.wifiSsid,
          }));
        })
      );

      cleanups.push(
        await listenEvent<{ line?: string }>("nekodrop://log", (ev) => {
          if (ev.line) {
            const lvl: LogEntry["level"] =
              ev.line.includes("error") || ev.line.includes("SYSASSERT")
                ? "error"
                : ev.line.includes("associated") || ev.line.includes("open")
                ? "ok"
                : "info";
            pushLog(ev.line, lvl);
          }
        })
      );

      cleanups.push(
        await listenEvent<Record<string, unknown>>("nekodrop://engine", (ev) => {
          const kind = ev.event as string;
          if (kind === "link") {
            const up = Boolean(ev.up);
            pushLog(`awdl0 虚拟链路：${up ? "已就绪 (UP)" : "等待启动"}`, up ? "ok" : "warn");
            if (up) {
              setDevices((prev) => prev.filter((d) => !d.id.startsWith("dev-")));
            }
          } else if (kind === "peer") {
            const id = String(ev.id ?? "");
            const name = String(ev.name ?? "Apple 设备");
            const model = String(ev.model ?? "Apple");
            const lower = (name + " " + model).toLowerCase();
            const devKind: AirDropDevice["kind"] = lower.includes("ipad")
              ? "ipad"
              : lower.includes("mac")
              ? "mac"
              : "iphone";
            const accents = [
              "linear-gradient(135deg, #007aff, #5856d6)",
              "linear-gradient(135deg, #34c759, #00a896)",
              "linear-gradient(135deg, #ff9500, #ff2d55)",
              "linear-gradient(135deg, #af52de, #007aff)",
            ];
            setDevices((prev) => {
              const real = prev.filter((d) => !d.id.startsWith("dev-"));
              const idx = real.findIndex((d) => d.id === id);
              if (idx >= 0) {
                const copy = [...real];
                copy[idx] = { ...copy[idx], name, model, kind: devKind };
                return copy;
              }
              const slots = [
                { x: 50, y: 28 },
                { x: 30, y: 38 },
                { x: 70, y: 38 },
                { x: 38, y: 22 },
                { x: 62, y: 22 },
              ];
              const pos = slots[real.length % slots.length];
              return [
                ...real,
                {
                  id,
                  name,
                  model,
                  kind: devKind,
                  avatarText: name.slice(0, 2).toUpperCase(),
                  accent: accents[real.length % accents.length],
                  x: pos.x,
                  y: pos.y,
                  status: "idle",
                  progress: 0,
                },
              ];
            });
            pushLog(`发现真实 Apple 设备：${name} (${model})`, "ok");
          } else if (kind === "peer_gone") {
            const id = String(ev.id ?? "");
            setDevices((prev) => prev.filter((d) => d.id !== id));
          } else if (kind === "asked") {
            const id = String(ev.id ?? "");
            const senderName = String(ev.sender ?? "Apple 设备");
            const senderModel = String(ev.model ?? "iPhone");
            const rawFiles = Array.isArray(ev.files) ? (ev.files as Record<string, unknown>[]) : [];
            const files = rawFiles.map((f) => ({
              name: String(f.name ?? "文件"),
              sizeBytes: Number(f.size ?? 0),
              kind: "document" as const,
            }));
            const totalBytes = files.reduce((a, b) => a + b.sizeBytes, 0);
            const rxLabel =
              files.length === 0
                ? "隔空投送项目"
                : files.length === 1
                ? files[0].name
                : `${files[0].name} 等 ${files.length} 个项目`;
            rxStartMapRef.current[id] = { sender: senderName, fileName: rxLabel, total: totalBytes, startMs: Date.now() };
            setIncoming({ id, senderName, senderModel, files: files.length ? files : [{ name: "隔空投送项目", sizeBytes: 0, kind: "document" }] });
            pushLog(`收到真实隔空投送请求：${senderName} (${files.length} 个项目)`, "ok");
          } else if (kind === "incoming") {
            const id = String(ev.id ?? "");
            const done = Number(ev.done ?? 0);
            const total = Number(ev.total ?? 0);
            const pct = total > 0 ? Math.min(99, Math.round((done / total) * 100)) : 0;
            const info = rxStartMapRef.current[id];
            const elapsed = Math.max(0.1, (Date.now() - (info?.startMs ?? Date.now())) / 1000);
            const mbps = +(done / (1024 * 1024) / elapsed).toFixed(1);
            setActiveRx({
              id,
              sender: info?.sender ?? "Apple 设备",
              fileName: info?.fileName ?? "隔空投送文件",
              done,
              total,
              pct,
              mbps,
            });
            pushLog(`正在接收 [${id}]：${pct}% (${formatBytes(done)} / ${formatBytes(total)}, ${mbps} MB/s)`, "info");
          } else if (kind === "send") {
            const id = String(ev.id ?? "");
            const state = String(ev.state ?? "");
            const done = Number(ev.done ?? 0);
            const total = Number(ev.total ?? 0);
            const reason = ev.reason ? String(ev.reason) : "";
            const meta = sendPeerMapRef.current[id];
            if (meta) {
              const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
              const elapsed = Math.max(0.1, (Date.now() - meta.startMs) / 1000);
              const mbps = done > 0 ? +(done / (1024 * 1024) / elapsed).toFixed(1) : 0;
              if (state === "asking") {
                setDevices((prev) =>
                  prev.map((d) => (d.id === meta.peerId ? { ...d, status: "waiting", progress: 0, statusLabel: "等待对方接受…" } : d))
                );
                pushLog(`等待 ${meta.peerName} 确认接收 ${meta.fileName}…`, "info");
              } else if (state === "sending" || state === "finishing") {
                setDevices((prev) =>
                  prev.map((d) =>
                    d.id === meta.peerId
                      ? { ...d, status: "sending", progress: state === "finishing" ? 99 : pct, speedMbps: mbps, statusLabel: `${mbps} MB/s · ${pct}%` }
                      : d
                  )
                );
              } else if (state === "done" || state === "sent") {
                setDevices((prev) =>
                  prev.map((d) => (d.id === meta.peerId ? { ...d, status: "done", progress: 100, statusLabel: "已发送" } : d))
                );
                setHistory((h) => [
                  {
                    id: `tr-${Date.now()}`,
                    direction: "sent",
                    peerName: meta.peerName,
                    fileName: meta.fileName,
                    sizeBytes: total,
                    timestamp: `今天 ${nowTime().slice(0, 5)}`,
                    status: "completed",
                    speedLabel: `${mbps} MB/s (实测)`,
                  },
                  ...h.filter((r) => !r.id.startsWith("tr-1") && !r.id.startsWith("tr-2")),
                ]);
                pushLog(`真实发送成功：${meta.fileName} -> ${meta.peerName} (${mbps} MB/s)`, "ok");
                delete sendPeerMapRef.current[id];
                setTimeout(() => {
                  setDevices((prev) =>
                    prev.map((d) => (d.id === meta.peerId ? { ...d, status: "idle", progress: 0, statusLabel: undefined } : d))
                  );
                }, 3000);
              } else if (state === "declined" || state === "failed" || state === "cancelled") {
                setDevices((prev) =>
                  prev.map((d) =>
                    d.id === meta.peerId
                      ? { ...d, status: "declined", progress: 0, statusLabel: state === "declined" ? "已拒绝" : `失败: ${reason || state}` }
                      : d
                  )
                );
                pushLog(`发送未完成 (${state}${reason ? `: ${reason}` : ""}) -> ${meta.peerName}`, "error");
                delete sendPeerMapRef.current[id];
                setTimeout(() => {
                  setDevices((prev) =>
                    prev.map((d) => (d.id === meta.peerId ? { ...d, status: "idle", progress: 0, statusLabel: undefined } : d))
                  );
                }, 4000);
              }
            }
          } else if (kind === "stored") {
            const id = String(ev.id ?? "");
            const folder = String(ev.folder ?? "Downloads");
            const info = rxStartMapRef.current[id];
            const storedFiles = Array.isArray(ev.files) ? (ev.files as unknown[]) : [];
            const firstStored = storedFiles.length > 0 ? String(storedFiles[0]).split(/[\\/]/).pop() : undefined;
            const fileName = info?.fileName ?? firstStored ?? "已接收文件";
            const sizeBytes = Number(ev.total ?? info?.total ?? 0);
            const elapsed = Math.max(0.1, (Date.now() - (info?.startMs ?? Date.now())) / 1000);
            const mbps = sizeBytes > 0 ? +(sizeBytes / (1024 * 1024) / elapsed).toFixed(1) : 0;
            pushLog(`接收完成！${fileName} 已保存到 ${folder}${mbps > 0 ? ` (${mbps} MB/s)` : ""}`, "ok");
            setHistory((h) => [
              {
                id: `tr-${Date.now()}`,
                direction: "received",
                peerName: info?.sender ?? String(ev.sender ?? "Apple 设备"),
                fileName,
                sizeBytes,
                timestamp: `今天 ${nowTime().slice(0, 5)}`,
                status: "completed",
                speedLabel: mbps > 0 ? `${mbps} MB/s (实测)` : "BE200 AWDL",
              },
              ...h,
            ]);
            delete rxStartMapRef.current[id];
            setActiveRx((cur) => (cur && cur.id === id ? null : cur));
          } else if (kind === "lost") {
            const id = String(ev.id ?? "");
            setActiveRx((cur) => (cur && cur.id === id ? null : cur));
            pushLog(`接收中断：${String(ev.reason ?? "unknown")}`, "error");
          }
        })
      );
    })();

    return () => cleanups.forEach((fn) => fn());
  }, []);

  const handleModeChange = async (next: NetMode) => {
    setService((s) => ({ ...s, mode: next }));
    pushLog(
      `切换 BE200 模式 -> ${
        next === "concurrent"
          ? "并发上网 (late_listener + MLD A-MPDU)"
          : next === "ondemand"
          ? "按需模式 (传输时接管网卡)"
          : "已关闭 (交还 Windows Intel 驱动)"
      }`,
      "ok"
    );
    await setServiceMode(next);
  };

  const handleSaveSettings = async (patch: Partial<AppSettingsData>) => {
    const next = { ...appSettings, ...patch };
    setAppSettings(next);
    setSettingsMsg("正在保存…");
    try {
      const saved = await saveAppSettings(next);
      if (saved) setAppSettings(saved);
      setSettingsMsg("已保存生效");
      pushLog(
        `设置已更新：保存目录=${(saved ?? next).downloadDir}，开机自启=${(saved ?? next).serviceAutoStart ? "开" : "关"}，随软件启停=${(saved ?? next).manageServiceLifecycle ? "开" : "关"}`,
        "ok"
      );
      setTimeout(() => setSettingsMsg(""), 2200);
    } catch (e) {
      setSettingsMsg(`保存失败：${String(e)}`);
      pushLog(`保存设置失败：${String(e)}`, "error");
    }
  };

  const handleChooseDownloadDir = async () => {
    const picked = await pickFolder(appSettings.downloadDir);
    if (picked) {
      await handleSaveSettings({ downloadDir: picked });
    }
  };

  const handleToggleFastTransfer = async () => {
    const next = !fastTransfer;
    setFastTransfer(next);
    pushLog(
      next
        ? "已开启「高速传输模式」：大文件传输期间自动省电让出射频（~6 MB/s），传完 1.5 秒自动恢复 Wi-Fi"
        : "已切换「上网优先模式」：传输期间保持 Wi-Fi 不断网（--no-sta-yield）",
      "ok"
    );
    await setFastTransferMode(next);
  };

  const handleWake = async () => {
    pushLog("发送 wake 指令：触发 BLE Continuity 广播与 AWDL ch149 扫描", "info");
    await wakeServiceRadio();
  };

  const handleRestoreWifi = async () => {
    setService((s) => ({ ...s, mode: "off", radioState: "已交还 Windows Wi-Fi" }));
    pushLog("已执行 stop：安全还原 Intel(R) Wi-Fi 7 BE200 到 Windows 原生驱动", "warn");
    await restoreWindowsWifi();
  };

  const sendRealPathsToDevice = async (device: AirDropDevice, paths: string[]) => {
    if (!paths.length) return;
    const txId = `s${Date.now()}`;
    const baseName = paths[0].split(/[\\/]/).pop() || paths[0];
    const label = paths.length === 1 ? baseName : `${baseName} 等 ${paths.length} 个项目`;
    sendPeerMapRef.current[txId] = {
      peerId: device.id,
      peerName: device.name,
      fileName: label,
      startMs: Date.now(),
    };
    setDevices((prev) =>
      prev.map((d) => (d.id === device.id ? { ...d, status: "waiting", progress: 0, statusLabel: "正在连接…" } : d))
    );
    pushLog(`调用真实 AirDrop 引擎发送：${label} -> ${device.name}`, "info");
    await sendEngineCommand({ do: "send", id: txId, peer: device.id, files: paths });
  };

  const handleDeviceClick = async (dev: AirDropDevice) => {
    if (service.pipeConnected && !dev.id.startsWith("dev-")) {
      const paths = await pickFiles();
      if (paths.length > 0) {
        await sendRealPathsToDevice(dev, paths);
      }
      return;
    }
    setSelectedDeviceId(dev.id);
    fileInputRef.current?.click();
  };

  const startSendToDevice = (device: AirDropDevice, fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    const totalSize = files.reduce((acc, f) => acc + f.size, 0);
    const label = files.length === 1 ? files[0].name : `${files[0].name} 等 ${files.length} 个项目`;

    pushLog(
      `开始向 ${device.name} 发送：${label} (${formatBytes(totalSize)}) [MLD TX A-MPDU VHT80]`,
      "info"
    );

    setDevices((prev) =>
      prev.map((d) =>
        d.id === device.id
          ? { ...d, status: "waiting", progress: 0, statusLabel: "正在等待…" }
          : d
      )
    );

    // Smooth transfer progress feedback (live pipe command or preview simulation)
    setTimeout(() => {
      setDevices((prev) =>
        prev.map((d) =>
          d.id === device.id
            ? { ...d, status: "sending", progress: 8, speedMbps: 26.4, statusLabel: "正在发送…" }
            : d
        )
      );

      let pct = 8;
      const timer = setInterval(() => {
        pct += Math.floor(Math.random() * 14) + 10;
        if (pct >= 100) {
          clearInterval(timer);
          setDevices((prev) =>
            prev.map((d) =>
              d.id === device.id
                ? { ...d, status: "done", progress: 100, statusLabel: "已发送" }
                : d
            )
          );
          setHistory((h) => [
            {
              id: `tr-${Date.now()}`,
              direction: "sent",
              peerName: device.name,
              fileName: label,
              sizeBytes: totalSize || 2_450_000,
              timestamp: `今天 ${nowTime().slice(0, 5)}`,
              status: "completed",
              speedLabel: "27.8 MB/s (MLD A-MPDU)",
            },
            ...h,
          ]);
          pushLog(`发送完成：${label} -> ${device.name}`, "ok");
          setTimeout(() => {
            setDevices((prev) =>
              prev.map((d) =>
                d.id === device.id
                  ? { ...d, status: "idle", progress: 0, statusLabel: undefined }
                  : d
              )
            );
          }, 2600);
        } else {
          const speed = +(22 + Math.random() * 11).toFixed(1);
          setDevices((prev) =>
            prev.map((d) =>
              d.id === device.id
                ? { ...d, status: "sending", progress: pct, speedMbps: speed, statusLabel: `${speed} MB/s` }
                : d
            )
          );
        }
      }, 280);
    }, 650);
  };

  const triggerSimulateIncoming = () => {
    setIncoming({
      id: `req-${Date.now()}`,
      senderName: "SiRan 的 iPhone",
      senderModel: "iPhone 16 Pro",
      files: [
        { name: "IMG_2026_1211.HEIC", sizeBytes: 5_420_000, kind: "image" },
        { name: "Clip_4K60.MOV", sizeBytes: 42_800_000, kind: "video" },
      ],
    });
    pushLog("收到隔空投送请求：SiRan 的 iPhone 想要共享 2 个项目 (48.2 MB)", "info");
  };

  const handleAnswerIncoming = async (accept: boolean) => {
    if (!incoming) return;
    const req = incoming;
    setIncoming(null);
    if (!req.id.startsWith("req-")) {
      await sendEngineCommand({ do: "answer", id: req.id, accept });
      pushLog(`${accept ? "已接受" : "已拒绝"}真实隔空投送：${req.senderName}`, accept ? "ok" : "warn");
      return;
    }
    if (!accept) {
      pushLog(`已拒绝来自 ${req.senderName} 的隔空投送`, "warn");
      return;
    }
    const total = req.files.reduce((a, b) => a + b.sizeBytes, 0);
    pushLog(`已接受来自 ${req.senderName} 的文件，保存到 下载\\AirDrop`, "ok");
    setHistory((h) => [
      {
        id: `tr-${Date.now()}`,
        direction: "received",
        peerName: req.senderName,
        fileName:
          req.files.length === 1
            ? req.files[0].name
            : `${req.files[0].name} 等 ${req.files.length} 个项目`,
        sizeBytes: total,
        timestamp: `今天 ${nowTime().slice(0, 5)}`,
        status: "completed",
        speedLabel: "19.6 MB/s (MLD RX BA)",
      },
      ...h,
    ]);
  };

  const renderDeviceKindIcon = (kind: AirDropDevice["kind"]) => {
    if (kind === "iphone") return <Smartphone size={12} />;
    if (kind === "ipad") return <Tablet size={12} />;
    return <Laptop size={12} />;
  };

  const sidebarItems: { id: SidebarSection; label: string; icon: React.ReactNode; badge?: number }[] = [
    { id: "airdrop", label: "隔空投送", icon: <AirDropIcon size={17} />, badge: devices.length },
    { id: "recents", label: "最近使用", icon: <Clock size={16} /> },
    { id: "downloads", label: "下载", icon: <Download size={16} />, badge: history.length },
    { id: "desktop", label: "桌面", icon: <Monitor size={16} /> },
    { id: "documents", label: "文稿", icon: <FileText size={16} /> },
  ];

  return (
    <div className="finder-shell">
      {/* Hidden file picker for click-to-send */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        style={{ display: "none" }}
        onChange={(e) => {
          const dev = devices.find((d) => d.id === selectedDeviceId);
          if (dev && e.target.files) startSendToDevice(dev, e.target.files);
          e.target.value = "";
        }}
      />

      {/* macOS Finder Translucent Sidebar */}
      <aside className="finder-sidebar">
        <div className="traffic-lights">
          <button
            className="traffic-btn close"
            title="关闭"
            onClick={() => windowAction("close")}
          >
            ×
          </button>
          <button
            className="traffic-btn minimize"
            title="最小化"
            onClick={() => windowAction("minimize")}
          >
            −
          </button>
          <button
            className="traffic-btn maximize"
            title="全屏/缩放"
            onClick={() => windowAction("maximize")}
          >
            +
          </button>
        </div>

        <div className="sidebar-group-title">个人收藏</div>
        <nav className="sidebar-nav">
          {sidebarItems.map((item) => (
            <button
              key={item.id}
              className={`sidebar-item ${section === item.id ? "active" : ""}`}
              onClick={() => setSection(item.id)}
            >
              {item.icon}
              <span>{item.label}</span>
              {item.badge !== undefined && <span className="sidebar-badge">{item.badge}</span>}
            </button>
          ))}
        </nav>

        <div className="sidebar-group-title" style={{ marginTop: 14 }}>
          位置
        </div>
        <div className="sidebar-nav">
          <button className="sidebar-item" onClick={() => setShowDiag((v) => !v)}>
            <HardDrive size={16} />
            <span>BE200 无线电</span>
          </button>
          <button className="sidebar-item" onClick={() => setShowSettings(true)}>
            <Settings size={16} />
            <span>偏好设置</span>
          </button>
        </div>

        {/* Live BE200 Hardware Card */}
        <div className="be200-card">
          <div className="be200-header">
            <span>
              <span className={`status-dot ${service.pipeConnected ? "online" : "demo"}`} />
              {service.pipeConnected ? "服务已连接" : "演示预览"}
            </span>
            <span>{service.pciId}</span>
          </div>
          <div className="be200-title" title={service.cardName}>
            Intel Wi-Fi 7 BE200
          </div>
          <div className="be200-tags">
            <span className="be200-tag">ch{service.awdlChannel} · {service.awdlWidth}MHz</span>
            {service.lateListener && <span className="be200-tag green">late_listener</span>}
            {service.ampduEnabled && <span className="be200-tag green">MLD A-MPDU</span>}
          </div>
        </div>
      </aside>

      {/* Main Finder Content */}
      <main className="finder-main">
        {/* Top Finder Toolbar */}
        <header className="finder-toolbar">
          <div className="toolbar-left">
            <div className="nav-arrows">
              <button
                className="icon-btn"
                title="返回"
                onClick={() => setSection("airdrop")}
              >
                <ChevronLeft size={18} />
              </button>
              <button className="icon-btn" title="前进" disabled>
                <ChevronRight size={18} />
              </button>
            </div>
            <span className="toolbar-title">
              {sidebarItems.find((i) => i.id === section)?.label ?? "隔空投送"}
            </span>
          </div>

          <div className="toolbar-right">
            <div className="segmented" title="Intel BE200 工作模式">
              <button
                className={service.mode === "concurrent" ? "active" : ""}
                onClick={() => handleModeChange("concurrent")}
              >
                并发上网
              </button>
              <button
                className={service.mode === "ondemand" ? "active" : ""}
                onClick={() => handleModeChange("ondemand")}
              >
                按需模式
              </button>
              <button
                className={service.mode === "off" ? "active" : ""}
                onClick={() => handleModeChange("off")}
              >
                关闭
              </button>
            </div>

            <button
              className={`pill-btn ${fastTransfer ? "primary" : ""}`}
              onClick={handleToggleFastTransfer}
              title={
                fastTransfer
                  ? "当前：高速传输模式（传大文件时暂休 Wi-Fi 提速至 ~6 MB/s，传完 1.5 秒自动恢复）"
                  : "当前：上网优先模式（传输期间不断网，适合小文件；点击切换高速模式）"
              }
            >
              <Zap size={13} />
              {fastTransfer ? "高速模式：开" : "高速模式：关"}
            </button>

            <button className="pill-btn" onClick={handleWake} title="广播 BLE 唤醒附近苹果设备">
              <Radio size={14} />
              扫描
            </button>

            <button
              className={`icon-btn ${showSettings ? "active" : ""}`}
              onClick={() => setShowSettings(true)}
              title="偏好设置（保存目录 / 服务自启与启停）"
            >
              <Settings size={16} />
            </button>

            <button
              className={`icon-btn ${showDiag ? "active" : ""}`}
              onClick={() => setShowDiag((v) => !v)}
              title="BE200 固件与驱动实时日志"
            >
              <Terminal size={16} />
            </button>
          </div>
        </header>

        {/* Demo Mode Notice Bar */}
        {service.demoMode && (
          <div className="demo-banner">
            <span>
              <strong>BE200 演示预览模式</strong> — 未检测到运行中的 <code>NekoDropService</code>（
              <code>\\.\pipe\nekodrop</code>），可直接拖放文件到设备头像体验完整交互。
            </span>
            <button className="pill-btn primary" onClick={triggerSimulateIncoming}>
              模拟收到隔空投送
            </button>
          </div>
        )}

        {/* Section Content */}
        {section === "airdrop" ? (
          <section className="airdrop-stage">
            {/* Concentric macOS AirDrop Radar */}
            <div className="radar-origin">
              <div className="radar-ring r1" />
              <div className="radar-ring r2" />
              <div className="radar-ring r3" />
              <div className="radar-ring r4" />
              <div className="radar-ring r5" />
              {discoverability !== "off" && service.mode !== "off" && (
                <>
                  <div className="radar-pulse" />
                  <div className="radar-pulse delay" />
                </>
              )}
            </div>

            <div className="radar-center-badge">
              <AirDropIcon size={32} />
            </div>

            {/* Nearby Apple Devices */}
            {service.mode !== "off" &&
              devices.map((dev) => {
                const radius = 33;
                const circumference = 2 * Math.PI * radius;
                const dashOffset = circumference * (1 - dev.progress / 100);
                const isTransferring =
                  dev.status === "sending" || dev.status === "receiving" || dev.status === "waiting";

                return (
                  <div
                    key={dev.id}
                    className={`device-node ${dragOverId === dev.id ? "drag-over" : ""}`}
                    style={{ left: `${dev.x}%`, top: `${dev.y}%` }}
                    onClick={() => handleDeviceClick(dev)}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragOverId(dev.id);
                    }}
                    onDragLeave={() => setDragOverId((cur) => (cur === dev.id ? null : cur))}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragOverId(null);
                      if (e.dataTransfer.files?.length) {
                        startSendToDevice(dev, e.dataTransfer.files);
                      }
                    }}
                  >
                    <div className="device-avatar-wrap">
                      {isTransferring && (
                        <svg className="progress-ring-svg" width="72" height="72" viewBox="0 0 72 72">
                          <circle
                            cx="36"
                            cy="36"
                            r={radius}
                            fill="none"
                            stroke="rgba(0,122,255,0.18)"
                            strokeWidth="3.5"
                          />
                          <circle
                            cx="36"
                            cy="36"
                            r={radius}
                            fill="none"
                            stroke="#007aff"
                            strokeWidth="3.5"
                            strokeLinecap="round"
                            strokeDasharray={circumference}
                            strokeDashoffset={dashOffset}
                            style={{ transition: "stroke-dashoffset 0.22s linear" }}
                          />
                        </svg>
                      )}
                      <div className="device-avatar" style={{ background: dev.accent }}>
                        {dev.avatarText}
                      </div>
                      <div className="device-kind-pill">{renderDeviceKindIcon(dev.kind)}</div>
                    </div>

                    <div className="device-name">{dev.name}</div>
                    <div
                      className={`device-sub ${
                        isTransferring ? "active" : dev.status === "done" ? "done" : ""
                      }`}
                    >
                      {dev.statusLabel ?? dev.model}
                    </div>
                  </div>
                );
              })}

            {/* Live Incoming Receive Progress Pill on Main Radar */}
            {activeRx && (
              <div
                style={{
                  position: "absolute",
                  top: 18,
                  left: "50%",
                  transform: "translateX(-50%)",
                  zIndex: 12,
                  width: 340,
                  padding: "12px 16px",
                  borderRadius: 12,
                  background: "var(--bg-card)",
                  border: "1px solid rgba(0,122,255,0.28)",
                  boxShadow: "0 10px 28px rgba(0,122,255,0.16)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, fontWeight: 600 }}>
                  <span>正在接收来自 {activeRx.sender}</span>
                  <span style={{ color: "var(--apple-blue)" }}>
                    {activeRx.mbps} MB/s · {activeRx.pct}%
                  </span>
                </div>
                <div style={{ fontSize: 11, color: "var(--text-secondary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {activeRx.fileName} ({formatBytes(activeRx.done)} / {formatBytes(activeRx.total)})
                </div>
                <div style={{ height: 5, borderRadius: 99, background: "rgba(0,122,255,0.14)", overflow: "hidden" }}>
                  <div
                    style={{
                      width: `${activeRx.pct}%`,
                      height: "100%",
                      background: "var(--apple-blue)",
                      transition: "width 0.18s linear",
                    }}
                  />
                </div>
              </div>
            )}

            {/* macOS Finder Bottom Discoverability Bar */}
            <footer className="discover-footer">
              <div className="discover-row">
                <span>允许这些人发现我：</span>
                <select
                  className="discover-select"
                  value={discoverability}
                  onChange={(e) => {
                    const val = e.target.value as Discoverability;
                    setDiscoverability(val);
                    pushLog(`可见性已设为：${val}`, "info");
                  }}
                >
                  <option value="everyone">所有人 ▾</option>
                  <option value="contacts">仅限联系人 ▾</option>
                  <option value="off">不允许任何人 ▾</option>
                </select>
              </div>
              <div className="discover-hint">
                轻点设备以选择文件发送，或直接将文件拖放到设备头像上。
                {service.mode === "concurrent"
                  ? "当前 BE200 已启用并发模式（late_listener）与 MLD A-MPDU 加速。"
                  : service.mode === "ondemand"
                  ? "当前为按需模式：传输大文件更稳定，完成后自动交还 Windows Wi-Fi。"
                  : "无线电已关闭，请切换到并发或按需模式以发现附近的 Apple 设备。"}
              </div>
            </footer>
          </section>
        ) : (
          <section className="history-view">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontSize: 13, color: "var(--text-secondary)" }}>
                共 {history.length} 条隔空投送记录
              </span>
              <button className="pill-btn" onClick={() => setSection("airdrop")}>
                返回隔空投送雷达
              </button>
            </div>
            <div className="history-list">
              <div className="history-row head">
                <span />
                <span>名称</span>
                <span>设备</span>
                <span>大小</span>
                <span>速率</span>
                <span>时间</span>
              </div>
              {history.map((rec) => (
                <div key={rec.id} className="history-row">
                  <span style={{ color: rec.direction === "sent" ? "var(--apple-blue)" : "var(--apple-green)" }}>
                    {rec.direction === "sent" ? <Upload size={15} /> : <Download size={15} />}
                  </span>
                  <span style={{ fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {rec.fileName}
                  </span>
                  <span style={{ color: "var(--text-secondary)" }}>{rec.peerName}</span>
                  <span style={{ color: "var(--text-secondary)" }}>{formatBytes(rec.sizeBytes)}</span>
                  <span style={{ color: "var(--apple-blue)", fontSize: 11, fontWeight: 600 }}>
                    {rec.speedLabel}
                  </span>
                  <span style={{ color: "var(--text-tertiary)", fontSize: 12 }}>{rec.timestamp}</span>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* BE200 Diagnostics & Live Firmware Log Drawer */}
        {showDiag && (
          <aside className="diag-drawer">
            <div className="diag-header">
              <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <Wifi size={15} color="#007aff" />
                Intel BE200 诊断控制台
              </span>
              <button className="icon-btn" onClick={() => setShowDiag(false)}>
                <X size={15} />
              </button>
            </div>
            <div className="diag-grid">
              <div className="diag-stat">
                <span>PCI ID / 射频</span>
                <strong>8086:272B (GL/FM)</strong>
              </div>
              <div className="diag-stat">
                <span>固件镜像</span>
                <strong>gl-c0-fm-c0-100</strong>
              </div>
              <div className="diag-stat">
                <span>并发防崩策略</span>
                <strong style={{ color: "#1f9d45" }}>late_listener = ON</strong>
              </div>
              <div className="diag-stat">
                <span>发送聚合 (TX)</span>
                <strong style={{ color: "#1f9d45" }}>MLD A-MPDU = ON</strong>
              </div>
            </div>
            <div style={{ padding: "8px 14px", borderBottom: "1px solid var(--border-hairline)", display: "flex", gap: 8 }}>
              <button className="pill-btn danger" onClick={handleRestoreWifi} style={{ flex: 1, justifyContent: "center" }}>
                <RotateCcw size={13} />
                一键还原 Windows Wi-Fi
              </button>
            </div>
            <div className="diag-logs">
              {logs.map((l) => (
                <div key={l.id} className={`log-line ${l.level}`}>
                  [{l.time}] {l.text}
                </div>
              ))}
            </div>
          </aside>
        )}

        {/* macOS-style Settings Sheet */}
        {showSettings && (
          <div className="sheet-backdrop" onClick={() => setShowSettings(false)}>
            <div
              className="airdrop-sheet"
              style={{ width: 440, textAlign: "left", alignItems: "stretch", gap: 14 }}
              onClick={(e) => e.stopPropagation()}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontSize: 15, fontWeight: 700, display: "flex", alignItems: "center", gap: 6 }}>
                  <Settings size={16} color="#007aff" />
                  偏好设置
                </span>
                <button className="icon-btn" onClick={() => setShowSettings(false)}>
                  <X size={15} />
                </button>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ fontSize: 12, fontWeight: 600 }}>文件接收目录</div>
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <input
                    type="text"
                    readOnly
                    value={appSettings.downloadDir || "系统默认下载目录"}
                    style={{
                      flex: 1,
                      padding: "6px 10px",
                      borderRadius: 7,
                      border: "1px solid var(--border-strong)",
                      background: "var(--bg-window)",
                      color: "var(--text-primary)",
                      fontSize: 12,
                    }}
                  />
                  <button className="pill-btn primary" onClick={handleChooseDownloadDir}>
                    选择目录
                  </button>
                </div>
                <div style={{ fontSize: 11, color: "var(--text-tertiary)" }}>
                  修改后立即生效，收到的隔空投送文件将直接存入该目录。
                </div>
              </div>

              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  padding: "10px 12px",
                  borderRadius: 10,
                  background: "rgba(128,128,128,0.06)",
                  gap: 12,
                }}
              >
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>NekoDropService 开机自启动</div>
                  <div style={{ fontSize: 11, color: "var(--text-secondary)", marginTop: 2 }}>
                    关闭后服务设为手动启动（切换时可能会弹出一次 UAC 授权）
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={appSettings.serviceAutoStart}
                  onChange={(e) => handleSaveSettings({ serviceAutoStart: e.target.checked })}
                  style={{ width: 17, height: 17, accentColor: "#007aff", cursor: "pointer" }}
                />
              </div>

              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  padding: "10px 12px",
                  borderRadius: 10,
                  background: "rgba(128,128,128,0.06)",
                  gap: 12,
                }}
              >
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>随软件自动启停后台服务</div>
                  <div style={{ fontSize: 11, color: "var(--text-secondary)", marginTop: 2 }}>
                    打开软件时自动启动 NekoDropService，关闭窗口时自动还回 Wi-Fi 并停止服务
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={appSettings.manageServiceLifecycle}
                  onChange={(e) => handleSaveSettings({ manageServiceLifecycle: e.target.checked })}
                  style={{ width: 17, height: 17, accentColor: "#007aff", cursor: "pointer" }}
                />
              </div>

              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 2 }}>
                <span style={{ fontSize: 12, color: "var(--apple-blue)", fontWeight: 500 }}>{settingsMsg}</span>
                <button className="pill-btn primary" onClick={() => setShowSettings(false)}>
                  完成
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Incoming AirDrop macOS Sheet */}
        {incoming && (
          <div className="sheet-backdrop">
            <div className="airdrop-sheet">
              <AirDropIcon size={36} className="" />
              <div style={{ fontSize: 15, fontWeight: 700 }}>隔空投送</div>
              <div style={{ fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.45 }}>
                “<strong>{incoming.senderName}</strong>”想要共享 {incoming.files.length} 个项目
              </div>
              <div className="sheet-preview">
                <Folder size={28} color="#007aff" />
                <div style={{ fontSize: 13, fontWeight: 600 }}>
                  {incoming.files[0].name}
                  {incoming.files.length > 1 ? ` 等 ${incoming.files.length} 项` : ""}
                </div>
                <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                  {incoming.files.reduce((a, b) => a + b.sizeBytes, 0) > 0
                    ? `总计 ${formatBytes(incoming.files.reduce((a, b) => a + b.sizeBytes, 0))}`
                    : "文件夹 / 原片包"} · 通过 BE200 AWDL ch149
                </div>
              </div>
              <div className="sheet-actions">
                <button className="sheet-btn decline" onClick={() => handleAnswerIncoming(false)}>
                  拒绝
                </button>
                <button className="sheet-btn accept" onClick={() => handleAnswerIncoming(true)}>
                  接受
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
