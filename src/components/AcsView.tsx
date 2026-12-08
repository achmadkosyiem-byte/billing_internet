import React, { useMemo, useState } from 'react';
import {
  Activity,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Wifi,
  X,
} from 'lucide-react';
import type { AcsDevice, Customer, InternetPackage, NetworkNode } from '../types';
import {
  createCustomerAndOnt,
  updateAcsDeviceCommand,
  updateCustomerBillingStatus,
} from '../services/firestoreService';
import { formatUptime, getOpticalQuality } from '../utils/format';

interface AcsViewProps {
  uid: string;
  isAdmin: boolean;
  devices: AcsDevice[];
  customers: Customer[];
  packages: InternetPackage[];
  nodes: NetworkNode[];
}

export const AcsView: React.FC<AcsViewProps> = ({
  uid,
  isAdmin,
  devices,
  customers,
  packages,
  nodes,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'online' | 'warning' | 'los'>('all');
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  const [ssidInput, setSsidInput] = useState('');
  const [busyAction, setBusyAction] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Add New Subscriber + ONT modal state
  const [showAddModal, setShowAddModal] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newAddress, setNewAddress] = useState('');
  const [newRtRw, setNewRtRw] = useState('RT 01 / RW 05');
  const [newPkgId, setNewPkgId] = useState('');
  const [newOdpId, setNewOdpId] = useState('');

  const filteredDevices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return devices.filter((d) => {
      if (statusFilter === 'online' && (d.status !== 'online' || d.rxPowerDbm < -27)) return false;
      if (statusFilter === 'warning' && !(d.status === 'online' && d.rxPowerDbm < -27)) return false;
      if (statusFilter === 'los' && d.status === 'online') return false;
      if (!q) return true;
      return (
        d.serialNumber.toLowerCase().includes(q) ||
        d.customerName.toLowerCase().includes(q) ||
        d.pppoeUser.toLowerCase().includes(q) ||
        d.ssid.toLowerCase().includes(q)
      );
    });
  }, [devices, search, statusFilter]);

  const selectedDevice = useMemo(
    () => devices.find((d) => d.id === selectedDeviceId) || null,
    [devices, selectedDeviceId]
  );

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === selectedDevice?.customerId) || null,
    [customers, selectedDevice]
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
      const isCurrentlyIsolir = selectedCustomer.billingStatus === 'isolir';
      const nextBilling = isCurrentlyIsolir ? 'belum_bayar' : 'isolir';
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
      setFeedback(
        isCurrentlyIsolir
          ? `Koneksi ${selectedCustomer.fullName} dipulihkan.`
          : `Pelanggan ${selectedCustomer.fullName} diisolir.`
      );
    } finally {
      setBusyAction(false);
    }
  };

  const handleProvisionNew = async (e: React.FormEvent) => {
    e.preventDefault();
    const pkg = packages.find((p) => p.id === (newPkgId || packages[0]?.id));
    if (!pkg || !newName.trim()) return;
    setBusyAction(true);
    try {
      const targetNode = nodes.find((n) => n.id === (newOdpId || nodes[0]?.id));
      const baseLat = targetNode?.lat ?? -6.231;
      const baseLng = targetNode?.lng ?? 106.854;
      await createCustomerAndOnt({
        uid,
        fullName: newName.trim(),
        phone: newPhone.trim() || '0812-0000-0000',
        address: newAddress.trim() || 'Area RW 05',
        rtRw: newRtRw.trim() || 'RT 01 / RW 05',
        lat: baseLat + (Math.random() - 0.5) * 0.0018,
        lng: baseLng + (Math.random() - 0.5) * 0.0018,
        odpId: targetNode?.id || 'node_odp_01',
        pkg,
      });
      setShowAddModal(false);
      setNewName('');
      setNewPhone('');
      setNewAddress('');
      setFeedback('Pelanggan baru dan perangkat ONT berhasil diprovisioning.');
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
              placeholder="Cari SN, PPPoE, atau pelanggan..."
              className="pl-9 pr-3 py-1.5 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500 w-64"
            />
          </div>
        </div>

        {isAdmin && (
          <button
            type="button"
            onClick={() => {
              setNewPkgId(packages[0]?.id || '');
              setNewOdpId(nodes[0]?.id || '');
              setShowAddModal(true);
            }}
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
                  <th className="py-3 px-4">Pelanggan &amp; PPPoE</th>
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

        {/* Selected Device Detail Panel */}
        {selectedDevice && (
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
            <div className="flex items-start justify-between gap-2 pb-4 border-b border-slate-200">
              <div>
                <div className="font-mono text-xs text-slate-500">{selectedDevice.serialNumber}</div>
                <h3 className="text-base font-semibold text-slate-900">
                  {selectedDevice.customerName}
                </h3>
                <div className="text-xs text-slate-500 mt-0.5">
                  {selectedDevice.manufacturer} {selectedDevice.model} · FW {selectedDevice.firmwareVersion}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDeviceId(null)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
                aria-label="Tutup panel"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="p-3 bg-slate-50 rounded-lg">
                <div className="text-slate-500">IP WAN PPPoE</div>
                <div className="font-mono font-semibold text-slate-900 mt-0.5 tabular-nums">
                  {selectedDevice.ipAddress}
                </div>
              </div>
              <div className="p-3 bg-slate-50 rounded-lg">
                <div className="text-slate-500">MAC Address</div>
                <div className="font-mono font-semibold text-slate-900 mt-0.5">
                  {selectedDevice.macAddress}
                </div>
              </div>
              <div className="p-3 bg-slate-50 rounded-lg">
                <div className="text-slate-500">Rx / Tx Optik</div>
                <div className="font-mono font-semibold text-slate-900 mt-0.5 tabular-nums">
                  {selectedDevice.rxPowerDbm.toFixed(1)} / {selectedDevice.txPowerDbm.toFixed(1)} dBm
                </div>
              </div>
              <div className="p-3 bg-slate-50 rounded-lg">
                <div className="text-slate-500">Suhu Perangkat</div>
                <div className="font-mono font-semibold text-slate-900 mt-0.5 tabular-nums">
                  {selectedDevice.temperatureC} °C
                </div>
              </div>
            </div>

            <div className="text-xs text-slate-500 flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-slate-400" />
              <span>Perintah terakhir: {selectedDevice.lastCommand}</span>
            </div>

            {/* SSID Form */}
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
                    className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30"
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

            {/* Remote Actions */}
            <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200">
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

            {isAdmin && selectedCustomer && (
              <button
                type="button"
                disabled={busyAction}
                onClick={() => void handleToggleIsolir()}
                className={`w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  selectedCustomer.billingStatus === 'isolir'
                    ? 'text-emerald-800 bg-emerald-50 hover:bg-emerald-100'
                    : 'text-red-800 bg-red-50 hover:bg-red-100'
                }`}
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                {selectedCustomer.billingStatus === 'isolir'
                  ? 'Pulihkan Koneksi Pelanggan'
                  : 'Isolir Pelanggan (Suspend PPPoE)'}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Provision New Customer & ONT Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                Provision Pelanggan &amp; ONT Baru
              </h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleProvisionNew(e)} className="space-y-3 text-sm">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Nama Lengkap</label>
                <input
                  required
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Contoh: Pak Ahmad Fauzi"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">No. WhatsApp</label>
                  <input
                    type="text"
                    value={newPhone}
                    onChange={(e) => setNewPhone(e.target.value)}
                    placeholder="0812-xxxx-xxxx"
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
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Alamat Pemasangan</label>
                <input
                  type="text"
                  value={newAddress}
                  onChange={(e) => setNewAddress(e.target.value)}
                  placeholder="Jl. Mawar No. 10"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Paket Internet</label>
                  <select
                    value={newPkgId}
                    onChange={(e) => setNewPkgId(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    {packages.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Terhubung ke ODP</label>
                  <select
                    value={newOdpId}
                    onChange={(e) => setNewOdpId(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    {nodes.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.code}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="pt-2 flex justify-end gap-2">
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
                  className="px-4 py-2 text-xs font-medium text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-50"
                >
                  {busyAction ? 'Menyimpan...' : 'Simpan & Provision'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
