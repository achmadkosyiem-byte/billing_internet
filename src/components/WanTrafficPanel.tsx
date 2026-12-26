import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  Pause,
  Play,
  RefreshCw,
  Router,
} from 'lucide-react';
import {
  fetchMikrotikInterfaces,
  fetchMikrotikInterfaceTraffic,
  type MikrotikInterfaceItem,
} from '../services/syncOrchestrator';
import type { MikrotikRouter } from '../types';

interface WanTrafficPanelProps {
  routers: MikrotikRouter[];
}

interface TrafficPoint {
  timeLabel: string;
  rxMbps: number;
  txMbps: number;
}

const STORAGE_ROUTER_KEY = 'iqo_wan_monitor_router_id';
const STORAGE_IFACE_KEY = 'iqo_wan_monitor_interface';
const MAX_POINTS = 30;

function formatRate(mbps: number): string {
  if (!Number.isFinite(mbps) || mbps <= 0) return '0.00 Mbps';
  if (mbps < 1) {
    return `${(mbps * 1000).toFixed(0)} Kbps`;
  }
  return `${mbps.toFixed(2)} Mbps`;
}

function buildAreaPath(values: number[], width: number, height: number, maxVal: number): string {
  if (values.length === 0) return '';
  const padTop = 8;
  const usableH = Math.max(10, height - padTop - 4);
  const stepX = values.length > 1 ? width / (values.length - 1) : width;
  const coords = values.map((v, idx) => {
    const x = values.length > 1 ? idx * stepX : width;
    const ratio = maxVal > 0 ? Math.min(1, Math.max(0, v / maxVal)) : 0;
    const y = padTop + usableH - ratio * usableH;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return `M 0,${height} L ${coords.join(' L ')} L ${width},${height} Z`;
}

function buildLinePath(values: number[], width: number, height: number, maxVal: number): string {
  if (values.length === 0) return '';
  const padTop = 8;
  const usableH = Math.max(10, height - padTop - 4);
  const stepX = values.length > 1 ? width / (values.length - 1) : width;
  return values
    .map((v, idx) => {
      const x = values.length > 1 ? idx * stepX : width;
      const ratio = maxVal > 0 ? Math.min(1, Math.max(0, v / maxVal)) : 0;
      const y = padTop + usableH - ratio * usableH;
      return `${idx === 0 ? 'M' : 'L'} ${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

export const WanTrafficPanel: React.FC<WanTrafficPanelProps> = ({ routers }) => {
  const [selectedRouterId, setSelectedRouterId] = useState<string>(() => {
    try {
      return localStorage.getItem(STORAGE_ROUTER_KEY) || '';
    } catch {
      return '';
    }
  });
  const [selectedInterface, setSelectedInterface] = useState<string>(() => {
    try {
      return localStorage.getItem(STORAGE_IFACE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [interfaces, setInterfaces] = useState<MikrotikInterfaceItem[]>([]);
  const [loadingInterfaces, setLoadingInterfaces] = useState(false);
  const [ifaceError, setIfaceError] = useState<string | null>(null);
  const [trafficError, setTrafficError] = useState<string | null>(null);
  const [isLive, setIsLive] = useState(true);
  const [pollIntervalMs, setPollIntervalMs] = useState<number>(3000);
  const [history, setHistory] = useState<TrafficPoint[]>([]);
  const [lastSample, setLastSample] = useState<{
    rxMbps: number;
    txMbps: number;
    rxPps: number;
    txPps: number;
    running: boolean;
    mode: 'monitor' | 'counter';
    updatedAt: string;
  } | null>(null);

  const prevCounterRef = useRef<{
    key: string;
    rxBytes: number;
    txBytes: number;
    atMs: number;
  } | null>(null);

  const selectedRouter = useMemo(() => {
    if (routers.length === 0) return null;
    return routers.find((r) => r.id === selectedRouterId) || routers[0];
  }, [routers, selectedRouterId]);

  // Keep selectedRouterId valid when routers change
  useEffect(() => {
    if (routers.length === 0) return;
    if (!routers.some((r) => r.id === selectedRouterId)) {
      setSelectedRouterId(routers[0].id);
    }
  }, [routers, selectedRouterId]);

  const loadInterfaces = useCallback(async (router: MikrotikRouter) => {
    setLoadingInterfaces(true);
    setIfaceError(null);
    const res = await fetchMikrotikInterfaces(router);
    setLoadingInterfaces(false);
    if (!res.ok) {
      setInterfaces([]);
      setIfaceError(res.error || 'Gagal memuat daftar interface.');
      return;
    }
    setInterfaces(res.interfaces);
    setSelectedInterface((prev) => {
      if (prev && res.interfaces.some((i) => i.name === prev)) return prev;
      const preferred =
        res.interfaces.find(
          (i) =>
            i.running &&
            (i.name.toLowerCase().includes('wan') ||
              i.name.toLowerCase().startsWith('pppoe-out') ||
              i.comment.toLowerCase().includes('wan'))
        ) ||
        res.interfaces.find(
          (i) => i.running && (i.type === 'ether' || i.name.toLowerCase().startsWith('eth'))
        ) ||
        res.interfaces[0];
      const next = preferred?.name || '';
      try {
        if (next) localStorage.setItem(STORAGE_IFACE_KEY, next);
      } catch {
        // ignore storage error
      }
      return next;
    });
  }, []);

  useEffect(() => {
    if (!selectedRouter) {
      setInterfaces([]);
      return;
    }
    try {
      localStorage.setItem(STORAGE_ROUTER_KEY, selectedRouter.id);
    } catch {
      // ignore storage error
    }
    prevCounterRef.current = null;
    setHistory([]);
    setLastSample(null);
    setTrafficError(null);
    void loadInterfaces(selectedRouter);
  }, [selectedRouter, loadInterfaces]);

  const sampleTrafficOnce = useCallback(async () => {
    if (!selectedRouter || !selectedInterface) return;
    const res = await fetchMikrotikInterfaceTraffic(selectedRouter, selectedInterface);
    if (!res.ok) {
      setTrafficError(res.error || 'Gagal membaca trafik interface.');
      return;
    }
    setTrafficError(null);

    let rxMbps = res.rxMbps ?? 0;
    let txMbps = res.txMbps ?? 0;
    const mode = res.mode || 'monitor';
    const key = `${selectedRouter.id}::${selectedInterface}`;

    if (mode === 'counter') {
      const nowMs = Date.now();
      const prev = prevCounterRef.current;
      const rxBytes = res.rxBytesTotal ?? 0;
      const txBytes = res.txBytesTotal ?? 0;
      if (prev && prev.key === key && nowMs > prev.atMs) {
        const dtSec = (nowMs - prev.atMs) / 1000;
        const dRx = Math.max(0, rxBytes - prev.rxBytes);
        const dTx = Math.max(0, txBytes - prev.txBytes);
        rxMbps = Number(((dRx * 8) / dtSec / 1_000_000).toFixed(2));
        txMbps = Number(((dTx * 8) / dtSec / 1_000_000).toFixed(2));
      } else {
        rxMbps = 0;
        txMbps = 0;
      }
      prevCounterRef.current = { key, rxBytes, txBytes, atMs: nowMs };
    }

    const nowTime = new Intl.DateTimeFormat('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(new Date());

    setLastSample({
      rxMbps,
      txMbps,
      rxPps: res.rxPacketsPerSec ?? 0,
      txPps: res.txPacketsPerSec ?? 0,
      running: res.running !== false,
      mode,
      updatedAt: nowTime,
    });
    setHistory((prev) => {
      const next = [...prev, { timeLabel: nowTime, rxMbps, txMbps }];
      return next.length > MAX_POINTS ? next.slice(next.length - MAX_POINTS) : next;
    });
  }, [selectedRouter, selectedInterface]);

  useEffect(() => {
    if (!isLive || !selectedRouter || !selectedInterface) return;
    void sampleTrafficOnce();
    const timer = window.setInterval(() => {
      void sampleTrafficOnce();
    }, pollIntervalMs);
    return () => window.clearInterval(timer);
  }, [isLive, selectedRouter, selectedInterface, pollIntervalMs, sampleTrafficOnce]);

  const peakRx = useMemo(() => history.reduce((m, p) => Math.max(m, p.rxMbps), 0), [history]);
  const peakTx = useMemo(() => history.reduce((m, p) => Math.max(m, p.txMbps), 0), [history]);
  const chartMax = useMemo(() => {
    const raw = Math.max(peakRx, peakTx, 1);
    return Math.ceil(raw * 1.2);
  }, [peakRx, peakTx]);

  const chartWidth = 640;
  const chartHeight = 148;
  const rxValues = history.map((p) => p.rxMbps);
  const txValues = history.map((p) => p.txMbps);

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-sky-50 border border-sky-100 flex items-center justify-center shrink-0">
            <Activity className="w-4 h-4 text-sky-600" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Trafik WAN (Live MikroTik)</h3>
            <p className="text-xs text-slate-500">
              Pilih router MikroTik lalu pilih interface (ether / SFP / PPPoE-out) untuk memonitor arus trafik.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5">
            <Router className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <select
              value={selectedRouter?.id || ''}
              onChange={(e) => {
                setSelectedRouterId(e.target.value);
                setSelectedInterface('');
              }}
              disabled={routers.length === 0}
              aria-label="Pilih Router MikroTik"
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-800 max-w-[190px]"
            >
              {routers.length === 0 && <option value="">Belum ada MikroTik</option>}
              {routers.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} ({r.host})
                </option>
              ))}
            </select>
          </div>

          <select
            value={selectedInterface}
            onChange={(e) => {
              const next = e.target.value;
              setSelectedInterface(next);
              prevCounterRef.current = null;
              setHistory([]);
              setLastSample(null);
              try {
                localStorage.setItem(STORAGE_IFACE_KEY, next);
              } catch {
                // ignore
              }
            }}
            disabled={!selectedRouter || loadingInterfaces || interfaces.length === 0}
            aria-label="Pilih Interface Ether / WAN"
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-800 max-w-[220px]"
          >
            {loadingInterfaces && <option value="">Memuat interface...</option>}
            {!loadingInterfaces && interfaces.length === 0 && (
              <option value="">-- Pilih eth/WAN --</option>
            )}
            {interfaces.map((iface) => (
              <option key={iface.name} value={iface.name}>
                {iface.name}
                {iface.comment ? ` — ${iface.comment}` : ''}
                {iface.running ? ' (UP)' : iface.disabled ? ' (OFF)' : ' (DOWN)'}
              </option>
            ))}
          </select>

          <select
            value={pollIntervalMs}
            onChange={(e) => setPollIntervalMs(Number(e.target.value) || 3000)}
            aria-label="Interval refresh trafik"
            className="px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700"
          >
            <option value={2000}>2 dtk</option>
            <option value={3000}>3 dtk</option>
            <option value={5000}>5 dtk</option>
          </select>

          <button
            type="button"
            disabled={!selectedRouter || loadingInterfaces}
            onClick={() => selectedRouter && void loadInterfaces(selectedRouter)}
            title="Muat ulang daftar interface MikroTik"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingInterfaces ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            disabled={!selectedRouter || !selectedInterface}
            onClick={() => setIsLive((prev) => !prev)}
            className={`inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg disabled:opacity-50 ${
              isLive
                ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
            }`}
          >
            {isLive ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {isLive ? 'Live' : 'Jeda'}
          </button>
        </div>
      </div>

      {routers.length === 0 ? (
        <div className="px-5 py-8 text-center text-xs text-slate-500">
          Tambahkan router MikroTik terlebih dahulu di menu <strong>MikroTik</strong> untuk memonitor trafik WAN secara langsung.
        </div>
      ) : (
        <div className="p-5 space-y-4">
          {(ifaceError || trafficError) && (
            <div className="px-3.5 py-2.5 bg-amber-50 border border-amber-200 text-amber-900 rounded-lg text-xs">
              {ifaceError || trafficError} — pastikan kredensial API router sudah tersimpan di menu <strong>MikroTik</strong>.
            </div>
          )}

          {/* Live Readout Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3 bg-emerald-50/70 border border-emerald-200 rounded-lg">
              <div className="flex items-center gap-1 text-[11px] font-medium text-emerald-800">
                <ArrowDown className="w-3.5 h-3.5" />
                Download (RX)
              </div>
              <div className="text-lg font-mono font-semibold text-emerald-950 tabular-nums mt-0.5">
                {lastSample ? formatRate(lastSample.rxMbps) : '0.00 Mbps'}
              </div>
              <div className="text-[11px] text-emerald-700 font-mono tabular-nums">
                Peak: {formatRate(peakRx)}
              </div>
            </div>

            <div className="p-3 bg-sky-50/70 border border-sky-200 rounded-lg">
              <div className="flex items-center gap-1 text-[11px] font-medium text-sky-800">
                <ArrowUp className="w-3.5 h-3.5" />
                Upload (TX)
              </div>
              <div className="text-lg font-mono font-semibold text-sky-950 tabular-nums mt-0.5">
                {lastSample ? formatRate(lastSample.txMbps) : '0.00 Mbps'}
              </div>
              <div className="text-[11px] text-sky-700 font-mono tabular-nums">
                Peak: {formatRate(peakTx)}
              </div>
            </div>

            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
              <div className="text-[11px] font-medium text-slate-600">Paket / detik</div>
              <div className="text-sm font-mono font-semibold text-slate-900 tabular-nums mt-1">
                {lastSample ? `↓ ${lastSample.rxPps} · ↑ ${lastSample.txPps}` : '-'}
              </div>
              <div className="text-[11px] text-slate-500">
                {lastSample?.mode === 'counter' ? 'Counter delta' : 'Monitor live'}
              </div>
            </div>

            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
              <div className="text-[11px] font-medium text-slate-600">Interface &amp; Waktu</div>
              <div className="text-sm font-mono font-semibold text-slate-900 truncate mt-1">
                {selectedInterface || '-'}
              </div>
              <div className="text-[11px] text-slate-500 font-mono">
                {lastSample ? `${lastSample.running ? 'UP' : 'DOWN'} · ${lastSample.updatedAt}` : 'Menunggu data...'}
              </div>
            </div>
          </div>

          {/* SVG Traffic Flow Graph */}
          <div className="border border-slate-200 rounded-lg bg-slate-50/60 p-3">
            <div className="flex items-center justify-between text-[11px] text-slate-500 mb-2">
              <div className="flex items-center gap-3">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                  RX (Download)
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-sky-500" />
                  TX (Upload)
                </span>
              </div>
              <span className="font-mono tabular-nums">Skala maks: {chartMax} Mbps</span>
            </div>

            {history.length < 2 ? (
              <div className="h-[148px] flex items-center justify-center text-xs text-slate-400">
                {selectedInterface
                  ? 'Mengumpulkan sampel trafik real-time...'
                  : 'Pilih interface MikroTik untuk mulai memonitor grafik.'}
              </div>
            ) : (
              <svg
                viewBox={`0 0 ${chartWidth} ${chartHeight}`}
                className="w-full h-[148px] overflow-visible"
                preserveAspectRatio="none"
                role="img"
                aria-label={`Grafik trafik WAN ${selectedInterface}`}
              >
                {[0.25, 0.5, 0.75, 1].map((g) => {
                  const y = 8 + (chartHeight - 12) * (1 - g);
                  return (
                    <line
                      key={g}
                      x1="0"
                      y1={y}
                      x2={chartWidth}
                      y2={y}
                      stroke="#e2e8f0"
                      strokeDasharray="4 4"
                      strokeWidth="1"
                    />
                  );
                })}
                <path
                  d={buildAreaPath(rxValues, chartWidth, chartHeight, chartMax)}
                  fill="rgba(16, 185, 129, 0.16)"
                />
                <path
                  d={buildAreaPath(txValues, chartWidth, chartHeight, chartMax)}
                  fill="rgba(14, 165, 233, 0.14)"
                />
                <path
                  d={buildLinePath(rxValues, chartWidth, chartHeight, chartMax)}
                  fill="none"
                  stroke="#059669"
                  strokeWidth="2.2"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
                <path
                  d={buildLinePath(txValues, chartWidth, chartHeight, chartMax)}
                  fill="none"
                  stroke="#0284c7"
                  strokeWidth="2"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              </svg>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
