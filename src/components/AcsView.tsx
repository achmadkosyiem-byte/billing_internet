import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Link2,
  MapPin,
  Network,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  Settings,
  ShieldAlert,
  Wifi,
  X,
} from 'lucide-react';
import type {
  AcsDevice,
  ActiveModule,
  Customer,
  GenieAcsDevicePayload,
  GenieAcsPublicConfig,
  InternetPackage,
  MikrotikRouter,
  NetworkNode,
  PortBranchType,
  PppoeAccount,
  PppoeProfile,
  PulledMikrotikProfileItem,
  WaSettings,
} from '../types';
import {
  addWaLog,
  createCustomerAndOnt,
  syncDevicesFromGenieAcs,
  updateAcsDeviceCommand,
  updateCustomerBillingStatus,
  updatePppoeAccountStatus,
} from '../services/firestoreService';
import { getDefaultWaSettings } from '../services/localStoreService';
import {
  buildAdminHeaders,
  fetchGenieAcsPublicConfig,
  fetchMikrotikProfilesForRouter,
  fetchSavedMikrotikRouterIds,
  getCachedRouterProfiles,
  parseApiJsonResponse,
  pushSecretChangeToRouters,
  runGenieAcsRemoteTask,
  syncUsersToRadiusServer,
} from '../services/syncOrchestrator';
import { subscribeRealtimeEvent } from '../services/realtimeClient';
import { formatUptime, getOpticalQuality } from '../utils/format';
import {
  calculateNodeOpticalBudget,
  getOdpPortAvailability,
  pickFirstAvailableOdpPort,
} from '../utils/fiberOptics';
import {
  buildUnifiedPlanOptions,
  filterActivePackages,
  filterProfilesForRouter,
} from '../utils/packageProfileSync';
import { sendWelcomeCustomerWa } from '../utils/whatsapp';
import { LocationMapPicker } from './LocationMapPicker';
import { OdpPortSelector } from './OdpPortSelector';
import { CascadingOdpSelector } from './CascadingOdpSelector';

interface AcsViewProps {
  uid: string;
  isAdmin: boolean;
  brandName?: string;
  waSettings?: WaSettings;
  devices: AcsDevice[];
  customers: Customer[];
  packages: InternetPackage[];
  nodes: NetworkNode[];
  pppoeAccounts: PppoeAccount[];
  pppoeProfiles: PppoeProfile[];
  mikrotikRouters?: MikrotikRouter[];
  onNavigate?: (mod: ActiveModule) => void;
}

export const AcsView: React.FC<AcsViewProps> = ({
  uid,
  isAdmin,
  brandName = 'IQO MEDIA',
  waSettings,
  devices,
  customers,
  packages,
  nodes,
  pppoeAccounts,
  pppoeProfiles,
  mikrotikRouters = [],
  onNavigate,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'online' | 'warning' | 'los'>('all');
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  const [ssidInput, setSsidInput] = useState('');
  const [wifiPassInput, setWifiPassInput] = useState('');
  const [busyAction, setBusyAction] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  // GenieACS NBI Integration state
  const [genieConfig, setGenieConfig] = useState<GenieAcsPublicConfig | null>(null);
  const [showGenieModal, setShowGenieModal] = useState(false);
  const [genieUrl, setGenieUrl] = useState('http://192.168.88.2:7557');
  const [genieUser, setGenieUser] = useState('');
  const [geniePass, setGeniePass] = useState('');
  const [genieAutoSync, setGenieAutoSync] = useState(true);
  const [genieIntervalSec, setGenieIntervalSec] = useState(120);
  const [genieBusy, setGenieBusy] = useState(false);
  const [genieTestMsg, setGenieTestMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let active = true;
    void fetchGenieAcsPublicConfig().then((cfg) => {
      if (!active || !cfg) return;
      setGenieConfig(cfg);
      if (cfg.nbiUrl) setGenieUrl(cfg.nbiUrl);
      setGenieUser(cfg.username || '');
      setGenieAutoSync(Boolean(cfg.autoSyncEnabled));
      setGenieIntervalSec(cfg.syncIntervalSec || 120);
    });
    const unsubGenie = subscribeRealtimeEvent<{ config?: GenieAcsPublicConfig }>(
      'genieacs:status',
      (payload) => {
        if (payload?.config) {
          setGenieConfig(payload.config);
        }
      }
    );
    return () => {
      active = false;
      unsubGenie();
    };
  }, []);

  const handleSyncFromGenieAcs = useCallback(
    async (silent = false) => {
      if (genieBusy) return;
      setGenieBusy(true);
      if (!silent) setFeedback(null);
      try {
        const headers = await buildAdminHeaders();
        const resp = await fetch('/api/genieacs/sync', {
          method: 'POST',
          headers,
          body: JSON.stringify({ limit: 250 }),
        });
        const json = await parseApiJsonResponse<{
          ok?: boolean;
          devices?: GenieAcsDevicePayload[];
          config?: GenieAcsPublicConfig;
          error?: string;
        }>(resp);
        if (json.config) setGenieConfig(json.config);
        if (!json.ok || !Array.isArray(json.devices)) {
          if (!silent) {
            setFeedback(json.error || 'Gagal menarik perangkat dari server GenieACS NBI.');
          }
          return;
        }
        const summary = await syncDevicesFromGenieAcs(
          uid,
          json.devices,
          devices,
          customers,
          pppoeAccounts
        );
        if (!silent) {
          setFeedback(
            `GenieACS tersinkron: ${summary.created} ONT baru, ${summary.updated} diperbarui, ${summary.linkedCustomers} otomatis tertaut ke pelanggan & PPPoE.`
          );
        }
      } catch (err) {
        if (!silent) {
          setFeedback(err instanceof Error ? err.message : 'Gagal menghubungi server GenieACS.');
        }
      } finally {
        setGenieBusy(false);
      }
    },
    [customers, devices, genieBusy, pppoeAccounts, uid]
  );

  const syncFromGenieRef = useRef(handleSyncFromGenieAcs);
  syncFromGenieRef.current = handleSyncFromGenieAcs;

  // Automatic periodic GenieACS TR-069 sync when enabled
  useEffect(() => {
    if (!isAdmin || !genieConfig?.configured || !genieConfig.autoSyncEnabled) return;
    const ms = Math.max(30, genieConfig.syncIntervalSec || 120) * 1000;
    const timer = window.setInterval(() => {
      void syncFromGenieRef.current(true);
    }, ms);
    return () => window.clearInterval(timer);
  }, [isAdmin, genieConfig?.configured, genieConfig?.autoSyncEnabled, genieConfig?.syncIntervalSec]);

  const handleTestGenieAcs = async () => {
    setGenieBusy(true);
    setGenieTestMsg(null);
    try {
      const headers = await buildAdminHeaders();
      const resp = await fetch('/api/genieacs/test', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          nbiUrl: genieUrl.trim(),
          username: genieUser.trim(),
          password: geniePass,
          saveOnTest: false,
        }),
      });
      const json = await parseApiJsonResponse<{
        ok?: boolean;
        message?: string;
        error?: string;
        latencyMs?: number;
        totalDevices?: number;
        config?: GenieAcsPublicConfig;
      }>(resp);
      if (json.config) setGenieConfig(json.config);
      setGenieTestMsg({
        ok: Boolean(json.ok),
        text:
          json.message ||
          json.error ||
          (json.ok ? 'Koneksi GenieACS berhasil.' : 'Gagal menghubungi GenieACS.'),
      });
    } catch (err) {
      setGenieTestMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Gagal menghubungi server aplikasi.',
      });
    } finally {
      setGenieBusy(false);
    }
  };

  const handleSaveGenieAcs = async (e: React.FormEvent) => {
    e.preventDefault();
    setGenieBusy(true);
    setGenieTestMsg(null);
    try {
      const headers = await buildAdminHeaders();
      const resp = await fetch('/api/genieacs/config', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          nbiUrl: genieUrl.trim(),
          username: genieUser.trim(),
          password: geniePass,
          autoSyncEnabled: genieAutoSync,
          syncIntervalSec: genieIntervalSec,
        }),
      });
      const json = await parseApiJsonResponse<{
        ok?: boolean;
        config?: GenieAcsPublicConfig;
        message?: string;
        error?: string;
      }>(resp);
      if (!json.ok) {
        setGenieTestMsg({ ok: false, text: json.error || 'Gagal menyimpan konfigurasi GenieACS.' });
        return;
      }
      if (json.config) setGenieConfig(json.config);
      setGeniePass('');
      setShowGenieModal(false);
      setFeedback(json.message || 'Konfigurasi GenieACS NBI berhasil disimpan.');
    } catch (err) {
      setGenieTestMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Gagal menyimpan pengaturan GenieACS.',
      });
    } finally {
      setGenieBusy(false);
    }
  };

  // Add New Subscriber + ONT + PPPoE + ODP modal state
  const [showAddModal, setShowAddModal] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newAddress, setNewAddress] = useState('');
  const [newRtRw, setNewRtRw] = useState('RT 01 / RW 05');
  const [newPkgId, setNewPkgId] = useState('');
  const [newOdpId, setNewOdpId] = useState('');
  const [newOdpPortNumber, setNewOdpPortNumber] = useState<number | undefined>(undefined);
  const [newBranch, setNewBranch] = useState<PortBranchType>('tap');
  const [newLat, setNewLat] = useState(-6.2312);
  const [newLng, setNewLng] = useState(106.8535);
  const [newPppoeProfile, setNewPppoeProfile] = useState('');
  const [newRouterId, setNewRouterId] = useState(mikrotikRouters[0]?.id || '');
  const [newLiveProfiles, setNewLiveProfiles] = useState<PulledMikrotikProfileItem[]>([]);
  const [showAddMap, setShowAddMap] = useState(false);

  const cleanPackages = useMemo(
    () => filterActivePackages(packages, pppoeProfiles),
    [packages, pppoeProfiles]
  );

  const unifiedPlans = useMemo(
    () => buildUnifiedPlanOptions(pppoeProfiles, packages),
    [pppoeProfiles, packages]
  );

  const selectedNewRouter = useMemo(
    () => mikrotikRouters.find((r) => r.id === newRouterId),
    [mikrotikRouters, newRouterId]
  );

  const routerFilteredProfiles = useMemo(
    () =>
      filterProfilesForRouter(
        pppoeProfiles,
        newRouterId || undefined,
        selectedNewRouter?.name,
        newRouterId ? newLiveProfiles : undefined
      ),
    [pppoeProfiles, newRouterId, selectedNewRouter?.name, newLiveProfiles]
  );

  const createModalPlans = useMemo(
    () =>
      buildUnifiedPlanOptions(routerFilteredProfiles, cleanPackages, {
        strictRouterFilter: Boolean(newRouterId),
      }),
    [routerFilteredProfiles, cleanPackages, newRouterId]
  );

  useEffect(() => {
    if (!showAddModal || !newRouterId) {
      if (!newRouterId) setNewLiveProfiles([]);
      return;
    }
    setNewLiveProfiles(getCachedRouterProfiles(newRouterId));
    const router = mikrotikRouters.find((r) => r.id === newRouterId);
    if (!router) return;
    let active = true;
    void fetchSavedMikrotikRouterIds().then((ids) => {
      if (!active || !ids.includes(router.id)) return;
      void fetchMikrotikProfilesForRouter(router).then((res) => {
        if (active && res.ok) setNewLiveProfiles(res.profiles);
      });
    });
    return () => {
      active = false;
    };
  }, [showAddModal, newRouterId, mikrotikRouters]);

  useEffect(() => {
    if (!showAddModal) return;
    if (createModalPlans.length === 0) {
      if (newRouterId && newPppoeProfile) {
        setNewPppoeProfile('');
        setNewPkgId('');
      }
      return;
    }
    const stillValid = createModalPlans.some(
      (u) => u.profileName.trim().toLowerCase() === newPppoeProfile.trim().toLowerCase()
    );
    if (!stillValid) {
      setNewPppoeProfile(createModalPlans[0].profileName);
      setNewPkgId(createModalPlans[0].packageId);
    }
  }, [showAddModal, newRouterId, createModalPlans, newPppoeProfile]);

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
    setWifiPassInput('');
    setFeedback(null);
  };

  const handleRefreshTr069 = async (device: AcsDevice) => {
    setBusyAction(true);
    setFeedback(null);
    try {
      const taskRes = await runGenieAcsRemoteTask(device, 'refresh');
      const jitter = Number(((Math.random() - 0.5) * 0.6).toFixed(1));
      const nextRx =
        device.status === 'los'
          ? -40
          : Math.max(-32, Math.min(-14, Number((device.rxPowerDbm + jitter).toFixed(1))));
      await updateAcsDeviceCommand(
        device.id,
        taskRes.executed
          ? `GenieACS Refresh: ${taskRes.ok ? 'OK' : 'Antrean'}`
          : 'GetParameterValues TR-069 OK',
        {
          rxPowerDbm: nextRx,
          uptimeSeconds: device.status === 'online' ? device.uptimeSeconds + 300 : 0,
        }
      );
      setFeedback(
        taskRes.executed
          ? `GenieACS TR-069 (${device.serialNumber}): ${taskRes.message}`
          : `Parameter TR-069 untuk ${device.serialNumber} berhasil disinkronkan.`
      );
    } finally {
      setBusyAction(false);
    }
  };

  const handleReboot = async (device: AcsDevice) => {
    setBusyAction(true);
    setFeedback(null);
    try {
      const taskRes = await runGenieAcsRemoteTask(device, 'reboot');
      await updateAcsDeviceCommand(
        device.id,
        taskRes.executed ? 'Reboot Remote via GenieACS' : 'Reboot Remote TR-069',
        {
          uptimeSeconds: 12,
          status: 'online',
          rxPowerDbm: device.rxPowerDbm <= -35 ? -20.5 : device.rxPowerDbm,
        }
      );
      setFeedback(
        taskRes.executed
          ? `GenieACS Reboot (${device.serialNumber}): ${taskRes.message}`
          : `Perintah reboot dikirim ke ${device.serialNumber}.`
      );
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
      const cleanSsid = ssidInput.trim();
      const cleanPass = wifiPassInput.trim();
      const taskRes = await runGenieAcsRemoteTask(selectedDevice, 'setSsid', {
        ssid: cleanSsid,
        wifiPassword: cleanPass.length >= 8 ? cleanPass : undefined,
      });
      await updateAcsDeviceCommand(
        selectedDevice.id,
        `SetParameterValues SSID -> ${cleanSsid}${taskRes.executed ? ' (GenieACS)' : ''}`,
        {
          ssid: cleanSsid,
        }
      );
      setWifiPassInput('');
      setFeedback(
        taskRes.executed
          ? `SSID Wi-Fi "${cleanSsid}" dikirim ke GenieACS: ${taskRes.message}`
          : `SSID Wi-Fi diperbarui ke "${cleanSsid}".`
      );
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
      const normalProf =
        pppoeProfiles.find((p) => p.name !== 'ISOLIR-POOL')?.name || '20M-Home';
      const targetProfile = isCurrentlyIsolir
        ? selectedPppoe?.profile && selectedPppoe.profile !== 'ISOLIR-POOL'
          ? selectedPppoe.profile
          : normalProf
        : 'ISOLIR-POOL';
      if (selectedPppoe) {
        await updatePppoeAccountStatus(
          selectedPppoe,
          isCurrentlyIsolir ? 'aktif' : 'isolir',
          targetProfile
        );
      }
      const mkPush = await pushSecretChangeToRouters(mikrotikRouters, {
        targetRouterId: selectedCustomer.mikrotikRouterId || selectedPppoe?.mikrotikRouterId,
        username: selectedCustomer.pppoeUser,
        profile: targetProfile,
        rateLimit: !isCurrentlyIsolir ? '64k/64k' : undefined,
        disabled: !isCurrentlyIsolir,
        kickActive: true,
      });
      const nextAccounts = selectedPppoe
        ? pppoeAccounts.map((a) =>
            a.id === selectedPppoe.id
              ? {
                  ...a,
                  status: (isCurrentlyIsolir ? 'offline' : 'isolir') as 'offline' | 'isolir',
                  profile: targetProfile,
                }
              : a
          )
        : pppoeAccounts;
      const nextCustomers = customers.map((c) =>
        c.id === selectedCustomer.id ? { ...c, billingStatus: nextBilling as 'lunas' | 'isolir' } : c
      );
      void syncUsersToRadiusServer({
        pppoeProfiles,
        pppoeAccounts: nextAccounts,
        customers: nextCustomers,
      }).catch(() => {});
      const mkNote =
        mkPush.succeeded > 0
          ? ` · MikroTik terputus & tersinkron (${mkPush.succeeded} router)`
          : mkPush.errors.length > 0
            ? ` (MikroTik gagal: ${mkPush.errors[0]})`
            : '';
      setFeedback(
        isCurrentlyIsolir
          ? `Koneksi ${selectedCustomer.fullName} (Tagihan, PPPoE & ONT) dipulihkan aktif${mkNote}.`
          : `Pelanggan ${selectedCustomer.fullName} (Tagihan, PPPoE & ONT) diisolir${mkNote}.`
      );
    } finally {
      setBusyAction(false);
    }
  };

  const openProvisionModal = () => {
    const firstOdp = odpCandidates[0];
    const initialRouter = mikrotikRouters[0];
    const scopedPlans = buildUnifiedPlanOptions(
      filterProfilesForRouter(
        pppoeProfiles,
        initialRouter?.id,
        initialRouter?.name,
        initialRouter ? getCachedRouterProfiles(initialRouter.id) : undefined
      ),
      cleanPackages,
      { strictRouterFilter: Boolean(initialRouter?.id) }
    );
    const defaultPlan = scopedPlans[0] || (!initialRouter?.id ? unifiedPlans[0] : undefined);
    setNewPkgId(defaultPlan?.packageId || '');
    setNewOdpId(firstOdp?.id || '');
    setNewOdpPortNumber(pickFirstAvailableOdpPort(firstOdp, customers));
    setNewBranch(firstOdp?.splitterMode === 'dual_ratio' ? 'ratio2_tap' : 'tap');
    setNewLat(firstOdp ? Number((firstOdp.lat + 0.00018).toFixed(6)) : -6.2312);
    setNewLng(firstOdp ? Number((firstOdp.lng + 0.00018).toFixed(6)) : 106.8535);
    setNewPppoeProfile(defaultPlan?.profileName || '');
    setNewRouterId(initialRouter?.id || '');
    setShowAddMap(false);
    setShowAddModal(true);
  };

  const handleProvisionNew = async (e: React.FormEvent) => {
    e.preventDefault();
    const activePlans = newRouterId ? createModalPlans : unifiedPlans;
    const selectedPlan =
      activePlans.find(
        (u) => u.profileName === newPppoeProfile || u.packageId === newPkgId
      ) || activePlans[0];
    const pkg =
      selectedPlan?.pkg || cleanPackages.find((p) => p.id === (newPkgId || cleanPackages[0]?.id));
    if (!pkg || !newName.trim()) return;
    setBusyAction(true);
    try {
      const targetNode = newOdpId ? nodeLookup[newOdpId] : undefined;
      const targetRouter =
        mikrotikRouters.find((r) => r.id === newRouterId) ||
        (mikrotikRouters.length === 1 ? mikrotikRouters[0] : null);
      const chosenProfile = selectedPlan?.profileName || newPppoeProfile || `${pkg.speedMbps}M-Home`;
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
        odpPortNumber: targetNode
          ? newOdpPortNumber ?? pickFirstAvailableOdpPort(targetNode, customers)
          : undefined,
        customerBranch: targetNode ? newBranch : undefined,
        pkg,
        pppoeProfile: chosenProfile,
        mikrotikRouterId: targetRouter?.id,
        mikrotikRouterName: targetRouter?.name,
      });
      const mkPush = await pushSecretChangeToRouters(mikrotikRouters, {
        targetRouterId: targetRouter?.id,
        username: res.pppoeUser,
        password: res.pppoePassword || 'iqomedia123',
        profile: chosenProfile,
        rateLimit: selectedPlan?.rateLimit,
        autoAssignFromPool: true,
        disabled: false,
        comment: `${newName.trim()} (${res.customerCode})`,
      });
      void syncUsersToRadiusServer({
        pppoeProfiles,
        pppoeAccounts: [
          ...pppoeAccounts,
          {
            id: `acs_${res.customerCode}`,
            customerId: res.customerCode,
            customerName: newName.trim(),
            username: res.pppoeUser,
            password: res.pppoePassword || 'iqomedia123',
            profile: chosenProfile,
            ipAddress: '',
            callerId: '',
            uptime: '0m',
            rxRateMbps: 0,
            txRateMbps: 0,
            status: 'aktif',
            mikrotikRouterId: targetRouter?.id,
            mikrotikRouterName: targetRouter?.name,
            ownerId: uid,
          },
        ],
        customers,
      }).catch(() => {});
      let waNote = '';
      const rawPhone = newPhone.trim();
      if (rawPhone.length >= 6) {
        const defaultWa = getDefaultWaSettings();
        const waRes = await sendWelcomeCustomerWa({
          phone: rawPhone,
          template: waSettings?.tplPelangganBaru || defaultWa.tplPelangganBaru || '',
          customerName: newName.trim(),
          customerCode: res.customerCode,
          portalPin: res.portalPin,
          pppoePassword: res.pppoePassword || 'iqomedia123',
          packageName: pkg.name,
          brandName,
        });
        await addWaLog(uid, {
          recipient: waRes.recipient || rawPhone,
          templateType: 'pelanggan-baru',
          message: waRes.message,
          channel: waRes.ok ? 'baileys-bot' : 'wa-web',
          status: waRes.ok ? 'terkirim' : 'gagal',
          detail: waRes.ok
            ? `Akun portal ${res.customerCode}`
            : waRes.error || 'Bot WA belum terhubung',
        }).catch(() => {});
        waNote = waRes.ok
          ? ' · WA ID & password portal terkirim'
          : ` · WA gagal (${waRes.error || 'Bot WA belum terhubung'})`;
      }

      setShowAddModal(false);
      setNewName('');
      setNewPhone('');
      setNewAddress('');
      const mkStatusNote =
        mkPush.succeeded > 0
          ? ` · Otomatis ditambahkan ke ${targetRouter?.name || `${mkPush.succeeded} router MikroTik`}`
          : mkPush.errors.length > 0
            ? ` · Gagal tulis secret ke MikroTik: ${mkPush.errors[0]}`
            : '';
      setFeedback(
        `Pelanggan ${res.customerCode} (Password Portal: ${res.portalPin}), ONT ACS, dan PPPoE ${res.pppoeUser} tersimpan${
          targetNode ? ` serta tersambung ke ${targetNode.code}` : ''
        }${mkStatusNote}${waNote}.`
      );
    } finally {
      setBusyAction(false);
    }
  };

  const linkedGenieCount = useMemo(
    () => devices.filter((d) => Boolean(d.genieAcsId)).length,
    [devices]
  );

  return (
    <div className="space-y-5">
      {/* GenieACS NBI TR-069 Server Bridge Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex items-start gap-3">
          <div
            className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
              genieConfig?.lastStatus === 'terhubung'
                ? 'bg-emerald-50 text-emerald-700'
                : genieConfig?.configured
                ? 'bg-amber-50 text-amber-700'
                : 'bg-slate-100 text-slate-600'
            }`}
          >
            <Server className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-slate-900">
                Koneksi GenieACS Server (TR-069 NBI)
              </h3>
              <span
                className={`text-[11px] font-semibold px-2 py-0.5 rounded-md ${
                  genieConfig?.lastStatus === 'terhubung'
                    ? 'bg-emerald-50 text-emerald-700'
                    : genieConfig?.configured
                    ? 'bg-amber-50 text-amber-700'
                    : 'bg-slate-100 text-slate-600'
                }`}
              >
                {genieConfig?.lastStatus === 'terhubung'
                  ? 'Terhubung'
                  : genieConfig?.configured
                  ? 'Terkonfigurasi'
                  : 'Belum Diatur'}
              </span>
              {genieConfig?.configured && genieConfig.autoSyncEnabled && (
                <span className="text-[11px] font-medium text-sky-700 bg-sky-50 px-2 py-0.5 rounded-md">
                  Auto-Sync tiap {genieConfig.syncIntervalSec} dtk
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5 truncate">
              {genieConfig?.configured
                ? `${genieConfig.nbiUrl} · ${linkedGenieCount} ONT${
                    genieConfig.lastSyncAt
                      ? ` · ${new Date(genieConfig.lastSyncAt).toLocaleTimeString('id-ID')}`
                      : ''
                  }`
                : 'GenieACS NBI (port 7557) belum diatur.'}
            </p>
          </div>
        </div>

        {isAdmin && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setGenieTestMsg(null);
                setShowGenieModal(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
            >
              <Settings className="w-3.5 h-3.5" />
              Pengaturan GenieACS
            </button>
            <button
              type="button"
              disabled={genieBusy || !genieConfig?.configured}
              onClick={() => void handleSyncFromGenieAcs(false)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${genieBusy ? 'animate-spin' : ''}`} />
              {genieBusy ? 'Menyinkronkan...' : 'Tarik & Sinkron GenieACS'}
            </button>
          </div>
        )}
      </div>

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
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-xs font-semibold text-slate-900">
                            {dev.serialNumber}
                          </span>
                          {dev.genieAcsId && (
                            <span
                              title={`Tertaut ke GenieACS (${dev.genieAcsId})`}
                              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-medium bg-emerald-50 text-emerald-700 rounded"
                            >
                              <Link2 className="w-2.5 h-2.5" />
                              GenieACS
                            </span>
                          )}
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
                    Ubah SSID &amp; Sandi Wi-Fi Remote (TR-069 / GenieACS)
                  </label>
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <Wifi className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={ssidInput}
                        onChange={(e) => setSsidInput(e.target.value)}
                        maxLength={64}
                        placeholder="Nama SSID Wi-Fi"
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
                  <input
                    type="password"
                    value={wifiPassInput}
                    onChange={(e) => setWifiPassInput(e.target.value)}
                    maxLength={64}
                    placeholder="Password Wi-Fi baru (opsional, min. 8 karakter untuk push GenieACS)"
                    className="w-full px-3 py-1.5 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30"
                  />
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
          <div className="bg-white border border-slate-200 rounded-xl max-w-3xl w-full max-h-[94vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 shrink-0">
              <h3 className="text-base font-semibold text-slate-900">
                Tambah Pelanggan, ONT &amp; PPPoE
              </h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={(e) => void handleProvisionNew(e)} className="p-5 space-y-3.5 text-sm overflow-y-auto flex-1 min-h-0">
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

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Router MikroTik</label>
                  <select
                    value={newRouterId}
                    onChange={(e) => {
                      const nextRid = e.target.value;
                      setNewRouterId(nextRid);
                      const nextR = mikrotikRouters.find((r) => r.id === nextRid);
                      const nextScoped = buildUnifiedPlanOptions(
                        filterProfilesForRouter(
                          pppoeProfiles,
                          nextRid || undefined,
                          nextR?.name,
                          nextRid ? getCachedRouterProfiles(nextRid) : undefined
                        ),
                        cleanPackages,
                        { strictRouterFilter: Boolean(nextRid) }
                      );
                      setNewPppoeProfile(nextScoped[0]?.profileName || '');
                      setNewPkgId(nextScoped[0]?.packageId || '');
                    }}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="">— Semua Router / Otomatis —</option>
                    {mikrotikRouters.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name} ({r.host})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Paket / Profil PPPoE *
                  </label>
                  <select
                    value={newPppoeProfile}
                    onChange={(e) => {
                      const profName = e.target.value;
                      setNewPppoeProfile(profName);
                      const matched = createModalPlans.find((u) => u.profileName === profName);
                      if (matched) setNewPkgId(matched.packageId);
                    }}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                  >
                    {createModalPlans.map((u) => (
                      <option key={u.profileName} value={u.profileName}>
                        {u.label}
                      </option>
                    ))}
                    {createModalPlans.length === 0 && (
                      <option value="">
                        {newRouterId
                          ? `Belum ada profil di ${selectedNewRouter?.name || 'router ini'}`
                          : 'Belum ada profil PPPoE aktif'}
                      </option>
                    )}
                  </select>
                </div>
              </div>

              <CascadingOdpSelector
                nodes={nodes}
                customers={customers}
                selectedOdpId={newOdpId}
                allowedTypes={['ODP', 'MC', 'AP', 'ODC']}
                label="Terhubung ke ODP (Pilih OLT → Port PON → ODP)"
                emptyOptionLabel="— Pilih ODP —"
                onSelectOdp={(nextId) => {
                  setNewOdpId(nextId);
                  const nextNode = nextId ? nodeLookup[nextId] : undefined;
                  setNewBranch(nextNode?.splitterMode === 'dual_ratio' ? 'ratio2_tap' : 'tap');
                  setNewOdpPortNumber(pickFirstAvailableOdpPort(nextNode, customers));
                }}
              />

              {newOdpId && nodeLookup[newOdpId] && (
                <OdpPortSelector
                  odpNode={nodeLookup[newOdpId]}
                  customers={customers}
                  selectedPort={newOdpPortNumber}
                  onSelectPort={setNewOdpPortNumber}
                  compact
                />
              )}

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                    <MapPin className="w-4 h-4 text-emerald-600" />
                    Titik Lokasi &amp; Alamat
                    <span className="font-mono text-[11px] font-normal text-slate-500">
                      ({newLat.toFixed(5)}, {newLng.toFixed(5)})
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowAddMap((prev) => !prev)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                      showAddMap
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <MapPin className="w-3.5 h-3.5 text-emerald-600" />
                    {showAddMap ? 'Sembunyikan Peta' : 'Pilih dari Peta'}
                  </button>
                </div>
                {showAddMap && (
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
                      setNewOdpPortNumber(pickFirstAvailableOdpPort(nextNode, customers));
                    }}
                  />
                )}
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
                  disabled={busyAction || unifiedPlans.length === 0}
                  className="px-4 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-50"
                >
                  {busyAction ? 'Menyimpan...' : 'Simpan & Provision Semua Menu'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* GenieACS NBI Configuration Modal */}
      {showGenieModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full max-h-[92vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 shrink-0">
              <h3 className="text-base font-semibold text-slate-900">
                Pengaturan GenieACS (TR-069 NBI)
              </h3>
              <button
                type="button"
                onClick={() => setShowGenieModal(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveGenieAcs(e)} className="p-5 space-y-4 text-sm overflow-y-auto flex-1 min-h-0">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  URL GenieACS NBI (HTTP/HTTPS)
                </label>
                <input
                  type="text"
                  value={genieUrl}
                  onChange={(e) => setGenieUrl(e.target.value)}
                  placeholder="http://103.x.x.x:7557 atau http://192.168.88.2:7557"
                  className="w-full px-3 py-2 font-mono text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Kosongkan kolom URL lalu simpan untuk memutus koneksi GenieACS.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Username Basic Auth (Opsional)
                  </label>
                  <input
                    type="text"
                    value={genieUser}
                    onChange={(e) => setGenieUser(e.target.value)}
                    placeholder="Kosongkan jika tanpa auth"
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Password {genieConfig?.hasPassword ? '(tersimpan — isi jika ganti)' : '(Opsional)'}
                  </label>
                  <input
                    type="password"
                    value={geniePass}
                    onChange={(e) => setGeniePass(e.target.value)}
                    placeholder={genieConfig?.hasPassword ? '••••••••' : 'Opsional'}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={genieAutoSync}
                    onChange={(e) => setGenieAutoSync(e.target.checked)}
                    className="rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                  />
                  Aktifkan Sinkronisasi Otomatis ONT GenieACS
                </label>
                <div className="flex items-center gap-1.5 text-xs">
                  <span className="text-slate-600">Interval:</span>
                  <select
                    value={genieIntervalSec}
                    onChange={(e) => setGenieIntervalSec(Number(e.target.value))}
                    className="px-2 py-1 text-xs border border-slate-200 rounded bg-white"
                  >
                    <option value={60}>60 detik</option>
                    <option value={120}>2 menit</option>
                    <option value={300}>5 menit</option>
                    <option value={600}>10 menit</option>
                  </select>
                </div>
              </div>

              {genieTestMsg && (
                <div
                  className={`px-3 py-2.5 rounded-lg text-xs border flex items-start gap-2 ${
                    genieTestMsg.ok
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-red-50 border-red-200 text-red-900'
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{genieTestMsg.text}</span>
                </div>
              )}

              <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={genieBusy || !genieUrl.trim()}
                  onClick={() => void handleTestGenieAcs()}
                  className="px-3.5 py-2 text-xs font-medium text-sky-700 bg-sky-50 hover:bg-sky-100 disabled:opacity-50 rounded-lg"
                >
                  {genieBusy ? 'Menguji...' : 'Tes Koneksi NBI'}
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowGenieModal(false)}
                    className="px-3.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={genieBusy}
                    className="px-4 py-2 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-700 disabled:opacity-50 rounded-lg"
                  >
                    Simpan Pengaturan
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
