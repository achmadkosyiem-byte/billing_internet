import React, { useMemo, useState } from 'react';
import {
  Activity,
  MapPin,
  Network,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Wifi,
  X,
} from 'lucide-react';
import type {
  AcsDevice,
  ActiveModule,
  Customer,
  InternetPackage,
  NetworkNode,
  PortBranchType,
  PppoeAccount,
  PppoeProfile,
} from '../types';
import {
  createCustomerAndOnt,
  updateAcsDeviceCommand,
  updateCustomerBillingStatus,
  updatePppoeAccountStatus,
} from '../services/firestoreService';
import { formatUptime, getOpticalQuality } from '../utils/format';
import { calculateNodeOpticalBudget } from '../utils/fiberOptics';
import { LocationMapPicker } from './LocationMapPicker';

interface AcsViewProps {
  uid: string;
  isAdmin: boolean;
  devices: AcsDevice[];
  customers: Customer[];
  packages: InternetPackage[];
  nodes: NetworkNode[];
  pppoeAccounts: PppoeAccount[];
  pppoeProfiles: PppoeProfile[];
  onNavigate?: (mod: ActiveModule) => void;
}

export const AcsView: React.FC<AcsViewProps> = ({
  uid,
  isAdmin,
  devices,
  customers,
  packages,
  nodes,
  pppoeAccounts,
  pppoeProfiles,
  onNavigate,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'online' | 'warning' | 'los'>('all');
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  const [ssidInput, setSsidInput] = useState('');
  const [busyAction, setBusyAction] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Add New Subscriber + ONT + PPPoE + ODP modal state
  const [showAddModal, setShowAddModal] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newAddress, setNewAddress] = useState('');
  const [newRtRw, setNewRtRw] = useState('RT 01 / RW 05');
  const [newPkgId, setNewPkgId] = useState('');
  const [newOdpId, setNewOdpId] = useState('');
  const [newBranch, setNewBranch] = useState<PortBranchType>('tap');
  const [newLat, setNewLat] = useState(-6.2312);
  const [newLng, setNewLng] = useState(106.8535);
  const [newPppoeProfile, setNewPppoeProfile] = useState('');

  const nodeLookup = useMemo(() => {
    const map: Record<string, NetworkNode> = {};
    nodes.forEach((n) => {
      map[n.id] = n;
    });
    return map;
  }, [nodes]);

  const odpCandidates = useMemo(() => {
    const order: Record<string, number> = { ODP: 0, ODC: 1, AP: 2, OLT: 3, SERVER: 4 };
    return nodes
      .filter((n) => n.type !== 'SERVER')
      .slice()
      .sort((a, b) => (order[a.type] ?? 9) - (order[b.type] ?? 9) || a.code.localeCompare(b.code));
  }, [nodes]);

  const filteredDevices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return devices.filter((d) => {
      if (statusFilter === 'online' && (d.status !== 'online' || d.rxPowerDbm < -27)) return false;
      if (statusFilter === 'warning' && !(d.status === 'online' && d.rxPowerDbm < -27)) return false;
      if (statusFilter === 'los' && d.status === 'online') return false;
      if (!q) return true;
      const cust = customers.find((c) => c.id === d.customerId || c.pppoeUser === d.pppoeUser);
      const odp = cust?.odpId ? nodeLookup[cust.odpId] : undefined;
      return (
        d.serialNumber.toLowerCase().includes(q) ||
        d.customerName.toLowerCase().includes(q) ||
        d.pppoeUser.toLowerCase().includes(q) ||
        d.ssid.toLowerCase().includes(q) ||
        (odp?.code || '').toLowerCase().includes(q)
      );
    });
  }, [devices, customers, nodeLookup, search, statusFilter]);

  const selectedDevice = useMemo(
    () => devices.find((d) => d.id === selectedDeviceId) || null,
    [devices, selectedDeviceId]
  );

  const selectedCustomer = useMemo(
    () =>
      selectedDevice
        ? customers.find(
            (c) => c.id === selectedDevice.customerId || c.pppoeUser === selectedDevice.pppoeUser
          ) || null
        : null,
    [customers, selectedDevice]
  );

  const selectedPppoe = useMemo(
    () =>
      selectedDevice
        ? pppoeAccounts.find(
            (p) => p.customerId === selectedDevice.customerId || p.username === selectedDevice.pppoeUser
          ) || null
        : null,
    [pppoeAccounts, selectedDevice]
  );

  const selectedOdp = useMemo(
    () => (selectedCustomer?.odpId ? nodeLookup[selectedCustomer.odpId] || null : null),
    [selectedCustomer, nodeLookup]
  );

  const handleSelectDevice = (device: AcsDevice) => {
    setSelectedDeviceId(device.id);
    setSsidInput(device.ssid);
    setFeedback(null);
  };

  const handleRefreshTr069 = async (device: AcsDevice) => {
    setBusyAction(true);
    setFeedback(null);
    try {
      const jitter = Number(((Math.random() - 0.5) * 0.6).toFixed(1));
      const nextRx =
        device.status === 'los'
          ? -40
          : Math.max(-32, Math.min(-14, Number((device.rxPowerDbm + jitter).toFixed(1))));
      await updateAcsDeviceCommand(device.id, 'GetParameterValues TR-069 OK', {
        rxPowerDbm: nextRx,
        uptimeSeconds: device.status === 'online' ? device.uptimeSeconds + 300 : 0,
      });
      setFeedback(`Parameter TR-069 untuk ${device.serialNumber} berhasil disinkronkan.`);
    } finally {
      setBusyAction(false);
    }
  };

  const handleReboot = async (device: AcsDevice) => {
    setBusyAction(true);
    setFeedback(null);
    try {
      await updateAcsDeviceCommand(device.id, 'Reboot Remote TR-069', {
        uptimeSeconds: 12,
        status: 'online',
        rxPowerDbm: device.rxPowerDbm <= -35 ? -20.5 : device.rxPowerDbm,
      });
      setFeedback(`Perintah reboot dikirim ke ${device.serialNumber}.`);
    } finally {
      setBusyAction(false);
    }
  };

  const handleUpdateSsid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDevice || !ssidInput.trim()) return;
    setBusyAction(true);
    setFeedback(null);
    try {
      await updateAcsDeviceCommand(selectedDevice.id, `SetParameterValues SSID -> ${ssidInput.trim()}`, {
        ssid: ssidInput.trim(),
      });
      setFeedback(`SSID Wi-Fi diperbarui ke "${ssidInput.trim()}".`);
    } finally {
      setBusyAction(false);
    }
  };

  const handleToggleIsolir = async () => {
    if (!selectedDevice || !selectedCustomer) return;
    setBusyAction(true);
    setFeedback(null);
    try {
      const isCurrentlyIsolir =
        selectedCustomer.billingStatus === 'isolir' || selectedPppoe?.status === 'isolir';
      const nextBilling = isCurrentlyIsolir ? 'lunas' : 'isolir';
      await updateCustomerBillingStatus(selectedCustomer.id, nextBilling);
      await updateAcsDeviceCommand(
        selectedDevice.id,
        isCurrentlyIsolir ? 'Pulihkan PPPoE Aktif' : 'Isolir PPPoE Billing',
        {
          status: isCurrentlyIsolir ? 'online' : 'los',
          rxPowerDbm: isCurrentlyIsolir ? -19.5 : -40.0,
          uptimeSeconds: isCurrentlyIsolir ? 60 : 0,
        }
      );
      if (selectedPppoe) {
        const normalProf =
          pppoeProfiles.find((p) => p.name !== 'ISOLIR-POOL')?.name || '20M-Home';
        await updatePppoeAccountStatus(
          selectedPppoe,
          isCurrentlyIsolir ? 'aktif' : 'isolir',
          isCurrentlyIsolir
            ? selectedPppoe.profile === 'ISOLIR-POOL'
              ? normalProf
              : selectedPppoe.profile
            : 'ISOLIR-POOL'
        );
      }
      setFeedback(
        isCurrentlyIsolir
          ? `Koneksi ${selectedCustomer.fullName} (Tagihan, PPPoE & ONT) dipulihkan aktif.`
          : `Pelanggan ${selectedCustomer.fullName} (Tagihan, PPPoE & ONT) berhasil diisolir.`
      );
    } finally {
      setBusyAction(false);
    }
  };

  const openProvisionModal = () => {
    const firstOdp = odpCandidates[0];
    setNewPkgId(packages[0]?.id || '');
    setNewOdpId(firstOdp?.id || '');
    setNewBranch(firstOdp?.splitterMode === 'dual_ratio' ? 'ratio2_tap' : 'tap');
    setNewLat(firstOdp ? Number((firstOdp.lat + 0.00018).toFixed(6)) : -6.2312);
    setNewLng(firstOdp ? Number((firstOdp.lng + 0.00018).toFixed(6)) : 106.8535);
    setNewPppoeProfile(
      pppoeProfiles.find((p) => p.name !== 'ISOLIR-POOL')?.name ||
        (packages[0] ? `${packages[0].speedMbps}M-Home` : '20M-Home')
    );
    setShowAddModal(true);
  };

  const handleProvisionNew = async (e: React.FormEvent) => {
    e.preventDefault();
    const pkg = packages.find((p) => p.id === (newPkgId || packages[0]?.id));
    if (!pkg || !newName.trim()) return;
    setBusyAction(true);
    try {
      const targetNode = newOdpId ? nodeLookup[newOdpId] : undefined;
      const res = await createCustomerAndOnt({
        uid,
        fullName: newName.trim(),
        phone: newPhone.trim() || '081200000000',
        address: newAddress.trim() || `Koordinat ${newLat.toFixed(5)}, ${newLng.toFixed(5)}`,
        rtRw: newRtRw.trim() || 'RT 01 / RW 05',
        lat: newLat,
        lng: newLng,
        odpId: targetNode?.id || '',
        odpNode: targetNode,
        customerBranch: targetNode ? newBranch : undefined,
        pkg,
        pppoeProfile: newPppoeProfile || `${pkg.speedMbps}M-Home`,
      });
      setShowAddModal(false);
      setNewName('');
      setNewPhone('');
      setNewAddress('');
      setFeedback(
        `Pelanggan ${res.customerCode}, ONT ACS, dan PPPoE ${res.pppoeUser} tersimpan${
          targetNode ? ` serta tersambung ke ${targetNode.code}` : ''
        }.`
      );
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                { id: 'all', label: 'Semua ONT' },
                { id: 'online', label: 'Optimal' },
                { id: 'warning', label: 'Redaman Tinggi' },
                { id: 'los', label: 'LOS / Offline' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  statusFilter === tab.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari SN, PPPoE, pelanggan, atau ODP..."
              className="pl-9 pr-3 py-1.5 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500 w-64"
            />
          </div>
        </div>

        {isAdmin && (
          <button
            type="button"
            onClick={openProvisionModal}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-sky-600 rounded-lg hover:bg-sky-700 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            Provision Pelanggan &amp; ONT
          </button>
        )}
      </div>

      {feedback && (
        <div className="px-4 py-2.5 bg-sky-50 border border-sky-200 text-sky-900 text-xs rounded-lg flex items-center justify-between">
          <span>{feedback}</span>
          <button type="button" onClick={() => setFeedback(null)} className="text-sky-700 hover:text-sky-900">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
        {/* Device Table */}
        <div className={`${selectedDevice ? 'xl:col-span-2' : 'xl:col-span-3'} bg-white border border-slate-200 rounded-xl overflow-hidden`}>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-3 px-4">Perangkat / SN</th>
                  <th className="py-3 px-4">Pelanggan, PPPoE &amp; ODP</th>
                  <th className="py-3 px-4">SSID Wi-Fi</th>
                  <th className="py-3 px-4 text-right">Rx Power</th>
                  <th className="py-3 px-4 text-right">Uptime</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredDevices.map((dev) => {
                  const optical = getOpticalQuality(dev.rxPowerDbm);
                  const isSelected = dev.id === selectedDeviceId;
                  const cust = customers.find(
                    (c) => c.id === dev.customerId || c.pppoeUser === dev.pppoeUser
                  );
                  const odp = cust?.odpId ? nodeLookup[cust.odpId] : undefined;
                  const odpBudget = odp ? calculateNodeOpticalBudget(odp, nodeLookup) : null;
                  const acc = pppoeAccounts.find(
                    (p) => p.customerId === dev.customerId || p.username === dev.pppoeUser
                  );
                  return (
                    <tr
                      key={dev.id}
                      onClick={() => handleSelectDevice(dev)}
                      className={`cursor-pointer transition-colors ${
                        isSelected ? 'bg-sky-50/60' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="py-3 px-4">
                        <div className="font-mono text-xs font-semibold text-slate-900">
                          {dev.serialNumber}
                        </div>
                        <div className="text-xs text-slate-500">
                          {dev.manufacturer} · {dev.model}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">{dev.customerName}</div>
                        <div className="font-mono text-xs text-slate-500">{dev.pppoeUser}</div>
                        <div className="flex flex-wrap items-center gap-x-2 mt-0.5 text-[11px]">
                          {odp && (
                            <span className="inline-flex items-center gap-1 font-mono text-sky-700">
                              <Network className="w-3 h-3" />
                              {odp.code}
                              {odpBudget?.oltSourcePort ? ` · ${odpBudget.oltSourcePort}` : ''}
                            </span>
                          )}
                          {acc && (
                            <span
                              className={`font-medium capitalize ${
                                acc.status === 'aktif'
                                  ? 'text-emerald-700'
                                  : acc.status === 'isolir'
                                    ? 'text-red-700'
                                    : 'text-slate-500'
                              }`}
                            >
                              PPPoE {acc.status}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="text-slate-800 font-medium text-xs">{dev.ssid}</div>
                        <div className="text-xs text-slate-500 tabular-nums">
                          {dev.wifiClients} klien terhubung
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className={`font-mono text-xs font-semibold tabular-nums ${optical.toneClass}`}>
                          {dev.rxPowerDbm.toFixed(1)} dBm
                        </div>
                        <div className="text-xs text-slate-500">{optical.label}</div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 tabular-nums">
                        {formatUptime(dev.uptimeSeconds)}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`text-xs font-semibold uppercase ${
                            dev.status === 'online'
                              ? 'text-emerald-700'
                              : dev.status === 'los'
                              ? 'text-red-700'
                              : 'text-slate-500'
                          }`}
                        >
                          {dev.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleSelectDevice(dev);
                          }}
                          className="px-2.5 py-1 text-xs font-medium text-sky-700 hover:bg-sky-50 rounded-md whitespace-nowrap"
                        >
                          Kelola
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {filteredDevices.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-sm text-slate-500">
                      Tidak ada perangkat ONT yang sesuai filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Remote TR-069 Control Panel */}
        {selectedDevice && (
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
            <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-200">
              <div>
                <div className="font-mono text-xs text-sky-700 font-semibold">
                  {selectedDevice.serialNumber}
                </div>
                <h3 className="text-base font-semibold text-slate-900 mt-0.5">
                  {selectedDevice.customerName}
                </h3>
                <div className="text-xs text-slate-500 font-mono">
                  {selectedDevice.ipAddress} · {selectedDevice.macAddress}
                </div>
                {selectedOdp && (
                  <div className="text-[11px] font-mono text-sky-700 mt-1 inline-flex items-center gap-1">
                    <Network className="w-3 h-3" />
                    Tersambung ke {selectedOdp.code} ({selectedOdp.name})
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedDeviceId(null)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-md"
                aria-label="Tutup panel"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="p-3 bg-slate-50 rounded-lg space-y-1">
                <div className="text-slate-500">Rx / Tx Optik</div>
                <div className="font-mono font-semibold text-slate-900 tabular-nums">
                  {selectedDevice.rxPowerDbm.toFixed(1)} / {selectedDevice.txPowerDbm.toFixed(1)} dBm
                </div>
              </div>
              <div className="p-3 bg-slate-50 rounded-lg space-y-1">
                <div className="text-slate-500">Suhu / Firmware</div>
                <div className="font-mono font-semibold text-slate-900 tabular-nums">
                  {selectedDevice.temperatureC}°C · {selectedDevice.firmwareVersion}
                </div>
              </div>
              <div className="p-3 bg-slate-50 rounded-lg space-y-1">
                <div className="text-slate-500">Status Billing</div>
                <div className="font-semibold uppercase text-slate-900">
                  {selectedCustomer?.billingStatus.replace('_', ' ') || '-'}
                </div>
              </div>
              <div className="p-3 bg-slate-50 rounded-lg space-y-1">
                <div className="text-slate-500">Status PPPoE</div>
                <div className="font-semibold uppercase text-slate-900">
                  {selectedPppoe ? `${selectedPppoe.status} (${selectedPppoe.profile})` : '-'}
                </div>
              </div>
            </div>

            <div className="text-xs text-slate-500 flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="truncate">Perintah terakhir: {selectedDevice.lastCommand}</span>
            </div>

            {isAdmin && (
              <>
                <form onSubmit={(e) => void handleUpdateSsid(e)} className="space-y-2 pt-2 border-t border-slate-200">
                  <label className="block text-xs font-medium text-slate-700">
                    Ubah SSID Wi-Fi Remote (TR-069)
                  </label>
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <Wifi className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={ssidInput}
                        onChange={(e) => setSsidInput(e.target.value)}
                        maxLength={64}
                        className="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={busyAction}
                      className="px-3.5 py-2 text-xs font-medium text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      Simpan
                    </button>
                  </div>
                </form>

                <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-slate-200">
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => void handleRefreshTr069(selectedDevice)}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Sync TR-069
                  </button>
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => void handleReboot(selectedDevice)}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Reboot ONT
                  </button>
                </div>

                {selectedCustomer && (
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => void handleToggleIsolir()}
                    className={`w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors ${
                      selectedCustomer.billingStatus === 'isolir' || selectedPppoe?.status === 'isolir'
                        ? 'text-emerald-800 bg-emerald-50 hover:bg-emerald-100'
                        : 'text-red-800 bg-red-50 hover:bg-red-100'
                    }`}
                  >
                    <ShieldAlert className="w-3.5 h-3.5" />
                    {selectedCustomer.billingStatus === 'isolir' || selectedPppoe?.status === 'isolir'
                      ? 'Buka Isolir (Sync Tagihan + PPPoE + ONT)'
                      : 'Isolir Pelanggan (Sync Tagihan + PPPoE + ONT)'}
                  </button>
                )}

                {onNavigate && (
                  <div className="grid grid-cols-3 gap-1.5 pt-2 border-t border-slate-100 text-[11px]">
                    <button
                      type="button"
                      onClick={() => onNavigate('pppoe')}
                      className="px-2 py-1.5 font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
                    >
                      Buka PPPoE
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate('tagihan')}
                      className="px-2 py-1.5 font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
                    >
                      Buka Tagihan
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate('maps')}
                      className="px-2 py-1.5 font-medium text-sky-700 bg-sky-50 hover:bg-sky-100 rounded-md"
                    >
                      Lihat di Peta
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* Provision New Customer & ONT Modal (Synced with PPPoE & Map ODP) */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full max-h-[92vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 shrink-0">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Provision Pelanggan, ONT ACS &amp; PPPoE Baru
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Otomatis membuat data pelanggan, ONT TR-069, secret PPPoE, dan menyambungkan ke ODP di peta.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={(e) => void handleProvisionNew(e)} className="p-5 space-y-3.5 text-sm overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Nama Lengkap *</label>
                  <input
                    required
                    type="text"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="Contoh: Pak Ahmad Fauzi"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">No. WhatsApp *</label>
                  <input
                    required
                    type="tel"
                    value={newPhone}
                    onChange={(e) => setNewPhone(e.target.value)}
                    placeholder="081234567890"
                    className="w-full px-3 py-2 font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Paket Internet</label>
                  <select
                    value={newPkgId}
                    onChange={(e) => setNewPkgId(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                  >
                    {packages.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Profil PPPoE</label>
                  <select
                    value={newPppoeProfile}
                    onChange={(e) => setNewPppoeProfile(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                  >
                    {pppoeProfiles.length === 0 && <option value="20M-Home">20M-Home</option>}
                    {pppoeProfiles.map((pf) => (
                      <option key={pf.id} value={pf.name}>
                        {pf.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Terhubung ke ODP</label>
                  <select
                    value={newOdpId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setNewOdpId(nextId);
                      const nextNode = nextId ? nodeLookup[nextId] : undefined;
                      setNewBranch(nextNode?.splitterMode === 'dual_ratio' ? 'ratio2_tap' : 'tap');
                    }}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="">— Pilih ODP —</option>
                    {odpCandidates.map((n) => (
                      <option key={n.id} value={n.id}>
                        [{n.type}] {n.code} ({n.usedPorts}/{n.capacityPorts})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-2">
                <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                  <MapPin className="w-4 h-4 text-emerald-600" />
                  Pilih Titik Lokasi &amp; Alamat dari Peta
                </label>
                <LocationMapPicker
                  lat={newLat}
                  lng={newLng}
                  nodes={nodes}
                  selectedOdpId={newOdpId}
                  onChangeLocation={(lat, lng, addr) => {
                    setNewLat(lat);
                    setNewLng(lng);
                    if (addr) setNewAddress(addr);
                  }}
                  onSelectOdp={(odpId) => {
                    setNewOdpId(odpId);
                    const nextNode = odpId ? nodeLookup[odpId] : undefined;
                    setNewBranch(nextNode?.splitterMode === 'dual_ratio' ? 'ratio2_tap' : 'tap');
                  }}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Alamat Pemasangan</label>
                  <input
                    type="text"
                    value={newAddress}
                    onChange={(e) => setNewAddress(e.target.value)}
                    placeholder="Klik lokasi di peta atau ketik alamat..."
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">RT / RW</label>
                  <input
                    type="text"
                    value={newRtRw}
                    onChange={(e) => setNewRtRw(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30"
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={busyAction || packages.length === 0}
                  className="px-4 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-50"
                >
                  {busyAction ? 'Menyimpan...' : 'Simpan & Provision Semua Menu'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
