import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Ban,
  CheckCircle2,
  ChevronDown,
  Download,
  Eye,
  EyeOff,
  Gauge,
  KeyRound,
  LogIn,
  MapPin,
  Network,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  RotateCcw,
  Router,
  Search,
  Server,
  ShieldAlert,
  Trash2,
  UserPlus,
  Users,
  Wifi,
  X,
} from 'lucide-react';
import {
  addWaLog,
  createPppoeCustomerWithAccount,
  createPppoeProfile,
  deleteCustomerCascade,
  deletePppoeAccountOnly,
  deletePppoeProfile,
  importPppoeProfilesFromMikrotik,
  importPppoeSecretsFromMikrotik,
  resetCustomerAccount,
  updateAcsDeviceCommand,
  updateCustomerBillingStatus,
  updatePppoeAccountStatus,
  updatePppoeProfile,
} from '../services/firestoreService';
import { getDefaultWaSettings } from '../services/localStoreService';
import {
  buildAdminHeaders,
  deleteProfileFromRouters,
  deleteSecretFromRouters,
  fetchMikrotikIpPools,
  fetchMikrotikProfilesForRouter,
  fetchSavedMikrotikRouterIds,
  getCachedRouterProfiles,
  getKnownPoolsForRouter,
  parseApiJsonResponse,
  pushProfileChangeToRouters,
  pushSecretChangeToRouters,
  runGenieAcsRemoteTask,
  syncCustomerActiveStatusFromMikrotik,
  syncUsersToRadiusServer,
} from '../services/syncOrchestrator';
import type {
  AcsDevice,
  BillingStatus,
  Customer,
  InternetPackage,
  MikrotikRouter,
  NetworkNode,
  PortBranchType,
  PppoeAccount,
  PppoeProfile,
  PppoeStatus,
  PppoeSubTab,
  PulledMikrotikPoolItem,
  PulledMikrotikProfileItem,
  PulledMikrotikSecretItem,
  WaSettings,
} from '../types';
import {
  formatBytes,
  formatRupiah,
  formatUptime,
  getBillingPeriodInfo,
  getOpticalQuality,
} from '../utils/format';
import {
  calculateCustomerOpticalBudget,
  calculateNodeOpticalBudget,
  formatSplitterSummary,
  getOdpPortAvailability,
  getOpticalSignalGrade,
  pickFirstAvailableOdpPort,
} from '../utils/fiberOptics';
import { allocateFreeIpFromRanges, derivePoolSubnetFallback } from '../utils/ipPoolAllocator';
import {
  buildUnifiedPlanOptions,
  filterActivePackages,
  filterProfilesForRouter,
  findUnifiedPlanOption,
} from '../utils/packageProfileSync';
import {
  generatePortalPin,
  sendResetAccountWa,
  sendWelcomeCustomerWa,
} from '../utils/whatsapp';
import { LocationMapPicker } from './LocationMapPicker';
import { EditCustomerModal } from './EditCustomerModal';
import { OdpPortSelector } from './OdpPortSelector';
import { CascadingOdpSelector } from './CascadingOdpSelector';

interface PppoeViewProps {
  uid: string;
  brandName?: string;
  waSettings?: WaSettings;
  activeSubTab: PppoeSubTab;
  onSubTabChange: (tab: PppoeSubTab) => void;
  pppoeProfiles: PppoeProfile[];
  pppoeAccounts: PppoeAccount[];
  customers: Customer[];
  devices: AcsDevice[];
  packages: InternetPackage[];
  nodes: NetworkNode[];
  mikrotikRouters?: MikrotikRouter[];
  onImpersonateCustomer?: (customer: Customer) => void;
}

export const PppoeView: React.FC<PppoeViewProps> = ({
  uid,
  brandName = 'IQO MEDIA',
  waSettings,
  activeSubTab,
  onSubTabChange,
  pppoeProfiles,
  pppoeAccounts,
  customers,
  devices,
  packages,
  nodes,
  mikrotikRouters = [],
  onImpersonateCustomer,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'semua' | PppoeStatus>('semua');
  const [visiblePasswords, setVisiblePasswords] = useState<Record<string, boolean>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selectedAcsAccountId, setSelectedAcsAccountId] = useState<string | null>(null);
  const [acsSsidInput, setAcsSsidInput] = useState('');
  const [acsWifiPassInput, setAcsWifiPassInput] = useState('');
  const [acsBusy, setAcsBusy] = useState(false);
  const [acsFeedback, setAcsFeedback] = useState<string | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [editingProfile, setEditingProfile] = useState<PppoeProfile | null>(null);
  const [pppoeFeedback, setPppoeFeedback] = useState<string | null>(null);
  const [pppoeFeedbackTone, setPppoeFeedbackTone] = useState<'success' | 'warning' | 'error'>('success');
  const [pppoeFeedbackWaLink, setPppoeFeedbackWaLink] = useState<string | null>(null);
  const [syncingActive, setSyncingActive] = useState(false);
  const [openActionMenu, setOpenActionMenu] = useState<{
    id: string;
    top: number;
    bottom: number;
    right: number;
    openUp: boolean;
  } | null>(null);

  useEffect(() => {
    if (!openActionMenu) return;
    const handleOutsideClick = (ev: MouseEvent) => {
      const target = ev.target as HTMLElement | null;
      if (target?.closest('[data-pppoe-action-menu]')) return;
      setOpenActionMenu(null);
    };
    const handleKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setOpenActionMenu(null);
    };
    const handleClose = () => setOpenActionMenu(null);
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleKey);
    window.addEventListener('scroll', handleClose, true);
    window.addEventListener('resize', handleClose);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKey);
      window.removeEventListener('scroll', handleClose, true);
      window.removeEventListener('resize', handleClose);
    };
  }, [openActionMenu]);

  const notifyFeedback = (
    text: string | null,
    tone: 'success' | 'warning' | 'error' = 'success',
    waLink?: string | null
  ) => {
    setPppoeFeedbackTone(tone);
    setPppoeFeedback(text);
    setPppoeFeedbackWaLink(waLink || null);
  };

  // Pull from MikroTik modals (Profil & Pelanggan)
  const [savedRouterCredIds, setSavedRouterCredIds] = useState<string[]>([]);
  const [showPullProfilesModal, setShowPullProfilesModal] = useState(false);
  const [showPullSecretsModal, setShowPullSecretsModal] = useState(false);
  const [pullRouterId, setPullRouterId] = useState(mikrotikRouters[0]?.id || '');
  const [pullPassword, setPullPassword] = useState('');
  const [pullSaveCreds, setPullSaveCreds] = useState(true);
  const [pullBusy, setPullBusy] = useState(false);
  const [pullError, setPullError] = useState('');

  // Pulled Profiles preview
  const [pulledProfiles, setPulledProfiles] = useState<
    Array<PulledMikrotikProfileItem & { selected: boolean; monthlyPrice: number }>
  >([]);
  const [pulledRouterProfileNames, setPulledRouterProfileNames] = useState<string[]>([]);
  const [pulledProfilesFetchedOk, setPulledProfilesFetchedOk] = useState(false);
  const [syncPulledToPackages, setSyncPulledToPackages] = useState(true);
  const [reconcileRemovedProfiles, setReconcileRemovedProfiles] = useState(true);

  // Pulled Secrets preview
  const [pulledSecrets, setPulledSecrets] = useState<
    Array<PulledMikrotikSecretItem & { selected: boolean }>
  >([]);
  const [pullDefaultOdpId, setPullDefaultOdpId] = useState('');
  const [pullDefaultPkgId, setPullDefaultPkgId] = useState('');

  useEffect(() => {
    void fetchSavedMikrotikRouterIds().then(setSavedRouterCredIds);
  }, []);

  useEffect(() => {
    if (!pullRouterId && mikrotikRouters.length > 0) {
      setPullRouterId(mikrotikRouters[0].id);
    }
  }, [mikrotikRouters, pullRouterId]);

  // Reset & Delete Customer modal states
  const [resetTarget, setResetTarget] = useState<{ cust: Customer; acc: PppoeAccount } | null>(null);
  const [resetPassword, setResetPassword] = useState('iqomedia123');
  const [resetPortalPin, setResetPortalPin] = useState('');
  const [resetSendWa, setResetSendWa] = useState(true);
  const [resetPortalBinding, setResetPortalBinding] = useState(true);
  const [resetBillingToUnpaid, setResetBillingToUnpaid] = useState(false);
  const [resetOnt, setResetOnt] = useState(false);
  const [resettingAccount, setResettingAccount] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{
    cust: Customer | null;
    acc: PppoeAccount;
  } | null>(null);
  const [deletingCustomer, setDeletingCustomer] = useState(false);
  const [editCustomerTarget, setEditCustomerTarget] = useState<{
    cust: Customer;
    acc: PppoeAccount;
  } | null>(null);

  // Create PPPoE account + customer form state
  const [createMode, setCreateMode] = useState<'new' | 'existing'>('new');
  const [selectedCustomerId, setSelectedCustomerId] = useState(customers[0]?.id || '');
  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [custAddress, setCustAddress] = useState('');
  const [custRtRw, setCustRtRw] = useState('RT 01 / RW 05');
  const [custLat, setCustLat] = useState(-6.2312);
  const [custLng, setCustLng] = useState(106.8535);
  const [custOdpId, setCustOdpId] = useState('');
  const [custOdpPortNumber, setCustOdpPortNumber] = useState<number | undefined>(undefined);
  const [custBranch, setCustBranch] = useState<PortBranchType>('tap');
  const [custPackageId, setCustPackageId] = useState(packages[0]?.id || '');
  const [username, setUsername] = useState('');
  const [usernameTouched, setUsernameTouched] = useState(false);
  const [usernameSuffix, setUsernameSuffix] = useState('101');
  const [password, setPassword] = useState('');
  const [profile, setProfile] = useState(pppoeProfiles[0]?.name || '50M-Keluarga');
  const [targetRouterId, setTargetRouterId] = useState(mikrotikRouters[0]?.id || '');
  const [targetRouterPassword, setTargetRouterPassword] = useState('');
  const [saveTargetRouterCreds, setSaveTargetRouterCreds] = useState(true);
  const [syncSecretToMikrotik, setSyncSecretToMikrotik] = useState(true);
  const [ipAddress, setIpAddress] = useState('');
  const [createLivePools, setCreateLivePools] = useState<PulledMikrotikPoolItem[]>([]);
  const [createLiveProfiles, setCreateLiveProfiles] = useState<PulledMikrotikProfileItem[]>([]);
  const [loadingCreateProfiles, setLoadingCreateProfiles] = useState(false);
  const [showCreateMap, setShowCreateMap] = useState(false);
  const [provisionOnt, setProvisionOnt] = useState(true);
  const [createError, setCreateError] = useState('');
  const [creating, setCreating] = useState(false);

  // Create/Edit PPPoE profile form state
  const [profName, setProfName] = useState('');
  const [profRate, setProfRate] = useState('30M/30M');
  const [profLocalAddr, setProfLocalAddr] = useState('10.10.24.1');
  const [profPool, setProfPool] = useState('pool-pppoe-home');
  const [profShared, setProfShared] = useState(1);
  const [profPrice, setProfPrice] = useState(185000);
  const [profTargetRouterId, setProfTargetRouterId] = useState('');
  const [profRouterPassword, setProfRouterPassword] = useState('');
  const [profSaveCreds, setProfSaveCreds] = useState(true);
  const [profSyncToMikrotik, setProfSyncToMikrotik] = useState(true);
  const [profSyncCascade, setProfSyncCascade] = useState(true);
  const [profError, setProfError] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [routerIpPools, setRouterIpPools] = useState<PulledMikrotikPoolItem[]>([]);
  const [loadingIpPools, setLoadingIpPools] = useState(false);
  const [ipPoolsNote, setIpPoolsNote] = useState('');
  const [useManualPool, setUseManualPool] = useState(false);

  const routerById = useMemo(() => {
    const map: Record<string, MikrotikRouter> = {};
    mikrotikRouters.forEach((r) => {
      map[r.id] = r;
    });
    return map;
  }, [mikrotikRouters]);

  const resolveRouterLabel = (cust?: Customer | null, acc?: PppoeAccount | null): string => {
    if (cust?.mikrotikRouterName) return cust.mikrotikRouterName;
    if (acc?.mikrotikRouterName) return acc.mikrotikRouterName;
    const rid = cust?.mikrotikRouterId || acc?.mikrotikRouterId || '';
    return rid && routerById[rid] ? routerById[rid].name : '';
  };

  const resolveProfileRouterLabel = (pf: PppoeProfile): string => {
    if (pf.mikrotikRouterName) return pf.mikrotikRouterName;
    if (pf.mikrotikRouterId && routerById[pf.mikrotikRouterId]) {
      return routerById[pf.mikrotikRouterId].name;
    }
    return '';
  };

  const availablePoolsForModal = useMemo(
    () => getKnownPoolsForRouter(profTargetRouterId, pppoeProfiles, routerIpPools),
    [profTargetRouterId, pppoeProfiles, routerIpPools]
  );

  const syncRadiusSafely = (
    profilesOverride?: PppoeProfile[],
    accountsOverride?: PppoeAccount[],
    customersOverride?: Customer[]
  ) => {
    void syncUsersToRadiusServer({
      pppoeProfiles: profilesOverride || pppoeProfiles,
      pppoeAccounts: accountsOverride || pppoeAccounts,
      customers: customersOverride || customers,
    }).catch(() => {});
  };

  const handleDeleteProfileRow = async (pf: PppoeProfile) => {
    setBusyId(pf.id);
    setPppoeFeedback(null);
    try {
      const mkDel =
        mikrotikRouters.length > 0
          ? await deleteProfileFromRouters(mikrotikRouters, {
              profileName: pf.name,
              targetRouterId: pf.mikrotikRouterId,
            })
          : { attempted: 0, succeeded: 0, deleted: 0, errors: [] };

      await deletePppoeProfile(pf.id, { profileName: pf.name, packages });
      const nextProfiles = pppoeProfiles.filter((item) => item.id !== pf.id);
      syncRadiusSafely(nextProfiles);

      if (mkDel.errors.length > 0) {
        notifyFeedback(
          `Profil PPPoE "${pf.name}" & paket terkait dihapus di aplikasi, namun gagal dihapus di MikroTik: ${mkDel.errors.join('; ')}.`,
          'error'
        );
      } else if (mikrotikRouters.length > 0 && mkDel.succeeded === 0) {
        notifyFeedback(
          `Profil PPPoE "${pf.name}" dihapus di aplikasi, namun belum tersambung ke router MikroTik untuk penghapusan otomatis.`,
          'warning'
        );
      } else {
        const mkNote =
          (mkDel.deleted ?? 0) > 0
            ? ` (terhapus juga dari ${mkDel.deleted} router MikroTik)`
            : mkDel.succeeded > 0
              ? ` (bersih di ${mkDel.succeeded} router MikroTik)`
              : '';
        notifyFeedback(
          `Profil PPPoE "${pf.name}" & paket terkait dihapus${mkNote} serta disinkronkan ke RADIUS.`,
          'success'
        );
      }
    } finally {
      setBusyId(null);
    }
  };

  const nodeLookup = useMemo(() => {
    const map: Record<string, NetworkNode> = {};
    nodes.forEach((n) => {
      map[n.id] = n;
    });
    return map;
  }, [nodes]);

  const odpCandidates = useMemo(() => {
    const order: Record<string, number> = { ODP: 0, MC: 1, ODC: 2, AP: 3, OLT: 4, SERVER: 5 };
    return nodes
      .filter((n) => n.type !== 'SERVER')
      .slice()
      .sort((a, b) => {
        const oa = order[a.type] ?? 9;
        const ob = order[b.type] ?? 9;
        if (oa !== ob) return oa - ob;
        return a.code.localeCompare(b.code);
      });
  }, [nodes]);

  const getDefaultBranchForOdp = (odp?: NetworkNode): PortBranchType =>
    odp?.splitterMode === 'dual_ratio' ? 'ratio2_tap' : 'tap';

  const selectedOdpNode = custOdpId ? nodeLookup[custOdpId] : undefined;

  const liveOpticalPreview = useMemo(() => {
    if (!selectedOdpNode) return null;
    const draftCustomer: Customer = {
      id: 'draft_pppoe',
      customerCode: 'PLG-NEW',
      fullName: custName || 'Pelanggan Baru',
      phone: custPhone,
      address: custAddress,
      rtRw: custRtRw,
      lat: custLat,
      lng: custLng,
      odpId: selectedOdpNode.id,
      customerBranch: custBranch,
      packageId: custPackageId || 'pkg',
      packageName: profile,
      monthlyFee: 0,
      pppoeUser: username,
      billingStatus: 'belum_bayar',
      dueDay: 10,
      ownerId: uid,
    };
    return calculateCustomerOpticalBudget(draftCustomer, nodeLookup);
  }, [
    selectedOdpNode,
    custName,
    custPhone,
    custAddress,
    custRtRw,
    custLat,
    custLng,
    custBranch,
    custPackageId,
    profile,
    username,
    uid,
    nodeLookup,
  ]);

  const cleanPackages = useMemo(
    () => filterActivePackages(packages, pppoeProfiles),
    [packages, pppoeProfiles]
  );

  const unifiedPlans = useMemo(
    () => buildUnifiedPlanOptions(pppoeProfiles, cleanPackages),
    [pppoeProfiles, cleanPackages]
  );

  const selectedCreateRouter = useMemo(
    () => mikrotikRouters.find((r) => r.id === targetRouterId),
    [mikrotikRouters, targetRouterId]
  );

  const routerFilteredProfiles = useMemo(
    () =>
      filterProfilesForRouter(
        pppoeProfiles,
        targetRouterId || undefined,
        selectedCreateRouter?.name,
        targetRouterId ? createLiveProfiles : undefined
      ),
    [pppoeProfiles, targetRouterId, selectedCreateRouter?.name, createLiveProfiles]
  );

  const createModalPlans = useMemo(
    () =>
      buildUnifiedPlanOptions(routerFilteredProfiles, cleanPackages, {
        strictRouterFilter: Boolean(targetRouterId),
      }),
    [routerFilteredProfiles, cleanPackages, targetRouterId]
  );

  useEffect(() => {
    if (!showCreateModal) return;
    if (createModalPlans.length === 0) {
      if (targetRouterId && profile) {
        setProfile('');
        setCustPackageId('');
      }
      return;
    }
    const stillValid = createModalPlans.some(
      (p) => p.profileName.trim().toLowerCase() === profile.trim().toLowerCase()
    );
    if (!stillValid) {
      setProfile(createModalPlans[0].profileName);
      setCustPackageId(createModalPlans[0].packageId);
    }
  }, [showCreateModal, targetRouterId, createModalPlans, profile]);

  const profileNames = useMemo(
    () => pppoeProfiles.map((p) => p.name),
    [pppoeProfiles]
  );

  const selectedCreateProfileObj = useMemo(() => {
    const key = profile.trim().toLowerCase();
    if (!key) return null;
    return (
      routerFilteredProfiles.find((pf) => pf.name.trim().toLowerCase() === key) ||
      pppoeProfiles.find((pf) => pf.name.trim().toLowerCase() === key) ||
      null
    );
  }, [routerFilteredProfiles, pppoeProfiles, profile]);

  const selectedCreatePoolName = selectedCreateProfileObj?.remotePool?.trim() || '';

  const selectedCreatePoolItem = useMemo(() => {
    if (!selectedCreatePoolName) return null;
    const known = getKnownPoolsForRouter(
      targetRouterId,
      routerFilteredProfiles,
      createLivePools
    );
    return (
      known.find((p) => p.name.trim().toLowerCase() === selectedCreatePoolName.toLowerCase()) || null
    );
  }, [selectedCreatePoolName, targetRouterId, routerFilteredProfiles, createLivePools]);

  const estimatedNextPoolIp = useMemo(() => {
    const used = pppoeAccounts.map((a) => a.ipAddress);
    const localAddr = selectedCreateProfileObj?.localAddress || '';
    if (selectedCreatePoolItem?.ranges) {
      const hit = allocateFreeIpFromRanges(selectedCreatePoolItem.ranges, used, localAddr);
      if (hit) return hit;
    }
    if (localAddr) {
      return derivePoolSubnetFallback(localAddr, used);
    }
    return null;
  }, [pppoeAccounts, selectedCreateProfileObj, selectedCreatePoolItem]);

  const stats = useMemo(() => {
    const aktif = pppoeAccounts.filter((a) => a.status === 'aktif').length;
    const isolir = pppoeAccounts.filter((a) => a.status === 'isolir').length;
    const offline = pppoeAccounts.filter((a) => a.status === 'offline').length;
    const totalRx = pppoeAccounts.reduce(
      (acc, a) => acc + (a.status === 'aktif' ? a.rxRateMbps : 0),
      0
    );
    const totalTx = pppoeAccounts.reduce(
      (acc, a) => acc + (a.status === 'aktif' ? a.txRateMbps : 0),
      0
    );
    return { aktif, isolir, offline, totalRx, totalTx };
  }, [pppoeAccounts]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return pppoeAccounts.filter((a) => {
      const matchStatus = statusFilter === 'semua' || a.status === statusFilter;
      const linkedCust = customers.find(
        (c) => c.id === a.customerId || c.pppoeUser === a.username
      );
      const linkedOdp = linkedCust?.odpId ? nodeLookup[linkedCust.odpId] : undefined;
      const matchSearch =
        !q ||
        a.username.toLowerCase().includes(q) ||
        a.customerName.toLowerCase().includes(q) ||
        a.ipAddress.toLowerCase().includes(q) ||
        a.profile.toLowerCase().includes(q) ||
        (linkedCust?.phone || '').toLowerCase().includes(q) ||
        (linkedCust?.address || '').toLowerCase().includes(q) ||
        (linkedOdp?.code || '').toLowerCase().includes(q);
      return matchStatus && matchSearch;
    });
  }, [pppoeAccounts, customers, nodeLookup, search, statusFilter]);

  const findDeviceForAccount = (acc: PppoeAccount): AcsDevice | null =>
    devices.find((d) => d.customerId === acc.customerId || d.pppoeUser === acc.username) || null;

  const selectedAccount = useMemo(
    () => pppoeAccounts.find((a) => a.id === selectedAcsAccountId) || null,
    [pppoeAccounts, selectedAcsAccountId]
  );

  const selectedDevice = useMemo(
    () => (selectedAccount ? findDeviceForAccount(selectedAccount) : null),
    [selectedAccount, devices]
  );

  const selectedCustomer = useMemo(
    () =>
      selectedAccount
        ? customers.find(
            (c) => c.id === selectedAccount.customerId || c.pppoeUser === selectedAccount.username
          ) || null
        : null,
    [customers, selectedAccount]
  );

  const handleOpenAcsDrawer = (acc: PppoeAccount) => {
    const dev = findDeviceForAccount(acc);
    setSelectedAcsAccountId(acc.id);
    setAcsSsidInput(dev?.ssid || '');
    setAcsWifiPassInput('');
    setAcsFeedback(null);
  };

  const handleAcsSync = async (dev: AcsDevice) => {
    setAcsBusy(true);
    setAcsFeedback(null);
    try {
      const taskRes = await runGenieAcsRemoteTask(dev, 'refresh');
      const jitter = Number(((Math.random() - 0.5) * 0.6).toFixed(1));
      const nextRx =
        dev.status === 'los'
          ? -40
          : Math.max(-32, Math.min(-14, Number((dev.rxPowerDbm + jitter).toFixed(1))));
      await updateAcsDeviceCommand(
        dev.id,
        taskRes.executed ? 'Sync GenieACS via Pelanggan PPPoE' : 'Sync TR-069 dari Pelanggan PPPoE',
        {
          rxPowerDbm: nextRx,
          uptimeSeconds: dev.status === 'online' ? dev.uptimeSeconds + 300 : 0,
        }
      );
      setAcsFeedback(
        taskRes.executed
          ? `GenieACS (${dev.serialNumber}): ${taskRes.message}`
          : `Parameter TR-069 ONT ${dev.serialNumber} berhasil disinkronkan.`
      );
    } finally {
      setAcsBusy(false);
    }
  };

  const handleAcsReboot = async (dev: AcsDevice) => {
    setAcsBusy(true);
    setAcsFeedback(null);
    try {
      const taskRes = await runGenieAcsRemoteTask(dev, 'reboot');
      await updateAcsDeviceCommand(
        dev.id,
        taskRes.executed ? 'Reboot GenieACS via PPPoE' : 'Reboot ONT via PPPoE ACS',
        {
          uptimeSeconds: 10,
          status: 'online',
          rxPowerDbm: dev.rxPowerDbm <= -35 ? -20.2 : dev.rxPowerDbm,
        }
      );
      setAcsFeedback(
        taskRes.executed
          ? `GenieACS Reboot (${dev.serialNumber}): ${taskRes.message}`
          : `Perintah reboot ONT ${dev.serialNumber} dikirim.`
      );
    } finally {
      setAcsBusy(false);
    }
  };

  const handleAcsSaveSsid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDevice || !acsSsidInput.trim()) return;
    const cleanSsid = acsSsidInput.trim();
    const cleanPass = acsWifiPassInput.trim();
    if (cleanPass && cleanPass.length < 8) {
      setAcsFeedback('Sandi Wi-Fi minimal 8 karakter.');
      return;
    }
    setAcsBusy(true);
    setAcsFeedback(null);
    try {
      const taskRes = await runGenieAcsRemoteTask(selectedDevice, 'setSsid', {
        ssid: cleanSsid,
        wifiPassword: cleanPass || undefined,
      });
      await updateAcsDeviceCommand(
        selectedDevice.id,
        `Ubah Wi-Fi via PPPoE -> ${cleanSsid}${cleanPass ? ' + Sandi' : ''}${
          taskRes.executed ? ' (GenieACS)' : ''
        }`,
        { ssid: cleanSsid }
      );
      setAcsWifiPassInput('');
      setAcsFeedback(
        taskRes.executed
          ? `Wi-Fi "${cleanSsid}" dikirim ke GenieACS: ${taskRes.message}`
          : `Pengaturan Wi-Fi berhasil diubah menjadi "${cleanSsid}".`
      );
    } finally {
      setAcsBusy(false);
    }
  };

  const handleToggleStatus = async (account: PppoeAccount, nextStatus: PppoeStatus) => {
    setBusyId(account.id);
    try {
      const fallbackNormal = profileNames.find((n) => n !== 'ISOLIR-POOL') || '50M-Keluarga';
      const nextProfile =
        nextStatus === 'isolir'
          ? 'ISOLIR-POOL'
          : account.profile === 'ISOLIR-POOL'
            ? fallbackNormal
            : account.profile;
      const nextStoredStatus: PppoeStatus =
        nextStatus === 'aktif' ? 'offline' : nextStatus;
      await updatePppoeAccountStatus(account, nextStoredStatus, nextProfile);

      const linkedCust = customers.find(
        (c) => c.id === account.customerId || c.pppoeUser === account.username
      );
      const linkedDev = findDeviceForAccount(account);
      if (linkedCust && (nextStatus === 'isolir' || nextStatus === 'aktif')) {
        await updateCustomerBillingStatus(
          linkedCust.id,
          nextStatus === 'isolir' ? 'isolir' : 'lunas'
        );
      }
      if (linkedDev && (nextStatus === 'isolir' || nextStatus === 'aktif')) {
        await updateAcsDeviceCommand(
          linkedDev.id,
          nextStatus === 'isolir' ? 'Isolir PPPoE + ACS' : 'Aktivasi PPPoE + ACS',
          {
            status: nextStatus === 'isolir' ? 'los' : 'online',
            rxPowerDbm:
              nextStatus === 'isolir'
                ? -40.0
                : linkedDev.rxPowerDbm <= -35
                  ? -19.5
                  : linkedDev.rxPowerDbm,
            uptimeSeconds: nextStatus === 'isolir' ? 0 : Math.max(60, linkedDev.uptimeSeconds),
          }
        );
      }
      const mkPush = await pushSecretChangeToRouters(mikrotikRouters, {
        targetRouterId: linkedCust?.mikrotikRouterId || account.mikrotikRouterId,
        username: account.username,
        profile: nextProfile,
        rateLimit: nextStatus === 'isolir' ? '64k/64k' : undefined,
        disabled: nextStatus === 'isolir',
        kickActive: true,
      });
      if (nextStatus === 'aktif' && mkPush.succeeded > 0) {
        await syncCustomerActiveStatusFromMikrotik({
          mikrotikRouters,
          pppoeAccounts,
          customers,
        }).catch(() => {});
      }
      const nextAccountsForRadius = pppoeAccounts.map((a) =>
        a.id === account.id ? { ...a, status: nextStoredStatus, profile: nextProfile } : a
      );
      const nextCustomersForRadius = linkedCust
        ? customers.map((c) =>
            c.id === linkedCust.id && (nextStatus === 'isolir' || nextStatus === 'aktif')
              ? { ...c, billingStatus: (nextStatus === 'isolir' ? 'isolir' : 'lunas') as BillingStatus }
              : c
          )
        : customers;
      syncRadiusSafely(undefined, nextAccountsForRadius, nextCustomersForRadius);
      const mkFailed = mikrotikRouters.length > 0 && mkPush.succeeded === 0 && mkPush.errors.length > 0;
      const mkNote =
        mkPush.succeeded > 0
          ? ` · MikroTik terputus & tersinkron (${mkPush.succeeded} router)`
          : mkFailed
            ? ` · MikroTik gagal: ${mkPush.errors[0]}`
            : '';
      const msg =
        nextStatus === 'isolir'
          ? `Sesi PPPoE, Tagihan & ONT ${account.username} diisolir${mkNote}.`
          : nextStatus === 'aktif'
          ? `Isolir dibuka & secret ${account.username} diaktifkan (status menjadi Aktif otomatis saat terhubung di MikroTik)${mkNote}.`
          : `Sesi PPPoE ${account.username} diputus sementara${mkNote}.`;
      notifyFeedback(msg, mkFailed ? 'warning' : 'success');
      if (selectedAcsAccountId === account.id) {
        setAcsFeedback(msg);
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleSyncActiveMikrotik = async () => {
    setSyncingActive(true);
    setPppoeFeedback(null);
    try {
      const res = await syncCustomerActiveStatusFromMikrotik({
        mikrotikRouters,
        pppoeAccounts,
        customers,
        updateUptimeOnlyChanges: true,
      });
      if (res.routersChecked === 0) {
        setPppoeFeedback(
          res.notes[0] ||
            'Belum ada router MikroTik dengan kredensial tersimpan. Simpan sandi API router lewat menu MikroTik atau Tarik dari MikroTik.'
        );
      } else {
        setPppoeFeedback(
          `Status aktif MikroTik diperbarui: ${res.activeConnections} sesi online dari ${res.routersChecked} router (${res.updatedAccounts} akun diperbarui).${
            res.notes.length > 0 ? ` Catatan: ${res.notes.join('; ')}` : ''
          }`
        );
      }
    } finally {
      setSyncingActive(false);
    }
  };

  const openResetModal = (cust: Customer, acc: PppoeAccount) => {
    const dev = findDeviceForAccount(acc);
    setResetTarget({ cust, acc });
    setResetPassword('iqomedia123');
    setResetPortalPin(generatePortalPin());
    setResetSendWa(Boolean(cust.phone && cust.phone !== '-'));
    setResetPortalBinding(true);
    setResetBillingToUnpaid(false);
    setResetOnt(Boolean(dev));
  };

  const handleConfirmResetAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    const { cust, acc } = resetTarget;
    const linkedDev = findDeviceForAccount(acc);
    const matchedPlan = findUnifiedPlanOption(unifiedPlans, {
      profileName: acc.profile,
      packageId: cust.packageId,
      packageName: cust.packageName,
    });
    const matchingPkg = packages.find((p) => p.id === cust.packageId);
    const defaultProfileName =
      matchedPlan?.profileName ||
      pppoeProfiles.find((p) => p.name !== 'ISOLIR-POOL')?.name ||
      (matchingPkg ? `${matchingPkg.speedMbps}M-Home` : '20M-Home');

    setResettingAccount(true);
    setPppoeFeedback(null);
    try {
      const nextPass = resetPassword.trim() || 'iqomedia123';
      const nextPin = resetPortalPin.trim() || generatePortalPin();
      const resetRes = await resetCustomerAccount({
        customer: cust,
        linkedPppoe: acc,
        linkedDevice: linkedDev,
        defaultProfileName,
        newPppoePassword: nextPass,
        newPortalPin: nextPin,
        resetPppoeSession: true,
        resetPortalBinding,
        resetBillingToUnpaid,
        resetOnt: Boolean(resetOnt && linkedDev),
      });
      const mkPush = await pushSecretChangeToRouters(mikrotikRouters, {
        targetRouterId: cust.mikrotikRouterId || acc.mikrotikRouterId,
        username: acc.username,
        password: nextPass,
        profile: resetBillingToUnpaid && acc.profile === 'ISOLIR-POOL' ? defaultProfileName : acc.profile,
        disabled: false,
        kickActive: true,
      });
      syncRadiusSafely();
      if (resetOnt && linkedDev) {
        await runGenieAcsRemoteTask(linkedDev, 'reboot');
      }

      let waNote = '';
      if (resetSendWa && cust.phone && cust.phone !== '-') {
        const defaultWa = getDefaultWaSettings();
        const waRes = await sendResetAccountWa({
          phone: cust.phone,
          template: waSettings?.tplResetAkun || defaultWa.tplResetAkun || '',
          customerName: cust.fullName,
          customerCode: cust.customerCode,
          portalPin: resetRes.portalPin,
          pppoePassword: nextPass,
          packageName: cust.packageName,
          brandName,
        });
        await addWaLog(uid, {
          recipient: waRes.recipient || cust.phone,
          templateType: 'reset-akun',
          message: waRes.message,
          channel: waRes.ok ? 'baileys-bot' : 'wa-web',
          status: waRes.ok ? 'terkirim' : 'gagal',
          detail: waRes.ok
            ? `Reset akun ${cust.customerCode}`
            : waRes.error || 'Bot WA belum terhubung',
        }).catch(() => {});
        waNote = waRes.ok
          ? ' · WA ID & Password Portal terkirim'
          : ' · WA tercatat (Bot WA belum terhubung)';
      }

      notifyFeedback(
        `Akun ${cust.fullName} (${cust.customerCode}) berhasil direset · Password Portal: ${resetRes.portalPin} · Password PPPoE: ${nextPass}${
          mkPush.succeeded > 0 ? ` · Tersinkron ke ${mkPush.succeeded} router MikroTik` : ''
        }${waNote}.`,
        'success'
      );
      setResetTarget(null);
    } finally {
      setResettingAccount(false);
    }
  };

  const handleConfirmDeleteCustomer = async () => {
    if (!deleteTarget) return;
    setDeletingCustomer(true);
    setPppoeFeedback(null);
    try {
      const cust = deleteTarget.cust;
      const acc = deleteTarget.acc;

      if (cust) {
        const relatedAccounts = pppoeAccounts.filter(
          (p) =>
            p.id === acc.id ||
            p.customerId === cust.id ||
            p.customerId === cust.customerCode ||
            (cust.pppoeUser &&
              p.username.trim().toLowerCase() === cust.pppoeUser.trim().toLowerCase())
        );
        const allUsernames = Array.from(
          new Set(
            [cust.pppoeUser, acc.username, ...relatedAccounts.map((a) => a.username)]
              .map((u) => (u || '').trim())
              .filter(Boolean)
          )
        );
        const targetUser = allUsernames[0] || '';
        const targetRouter =
          cust.mikrotikRouterId ||
          acc.mikrotikRouterId ||
          relatedAccounts.find((a) => a.mikrotikRouterId)?.mikrotikRouterId;

        const mkDel = targetUser
          ? await deleteSecretFromRouters(mikrotikRouters, {
              username: targetUser,
              additionalUsernames: allUsernames.slice(1),
              targetRouterId: targetRouter,
            })
          : { attempted: 0, succeeded: 0, deleted: 0, errors: [] as string[] };
        const res = await deleteCustomerCascade(cust, pppoeAccounts, devices, nodes);
        const removedLower = new Set(allUsernames.map((u) => u.toLowerCase()));
        void syncUsersToRadiusServer({
          pppoeProfiles,
          pppoeAccounts: pppoeAccounts.filter(
            (a) =>
              a.id !== acc.id &&
              a.customerId !== cust.id &&
              !removedLower.has(a.username.trim().toLowerCase())
          ),
          customers: customers.filter((c) => c.id !== cust.id),
        }).catch(() => {});
        if (selectedCustomer?.id === cust.id || selectedAcsAccountId === acc.id) {
          setSelectedAcsAccountId(null);
        }

        const baseMsg = `Pelanggan ${cust.fullName} (${cust.customerCode}) dihapus beserta ${res.deletedPppoe} akun PPPoE, ${res.deletedDevices} ONT, port ODP dibebaskan`;
        if (mkDel.errors && mkDel.errors.length > 0) {
          notifyFeedback(
            `${baseMsg}, namun gagal menghapus secret MikroTik: ${mkDel.errors.join('; ')}.`,
            'error'
          );
        } else if ((mkDel.deleted ?? 0) > 0) {
          notifyFeedback(
            `${baseMsg}, dan secret MikroTik (${allUsernames.join(', ')}) ikut terhapus (${mkDel.succeeded} router).`,
            'success'
          );
        } else if (mkDel.succeeded > 0) {
          notifyFeedback(
            `${baseMsg} (secret sudah tidak ada / bersih di ${mkDel.succeeded} router MikroTik).`,
            'success'
          );
        } else {
          notifyFeedback(`${baseMsg}.`, 'success');
        }
      } else {
        const targetUser = (acc.username || '').trim();
        const mkDel = targetUser
          ? await deleteSecretFromRouters(mikrotikRouters, {
              username: targetUser,
              targetRouterId: acc.mikrotikRouterId,
            })
          : { attempted: 0, succeeded: 0, deleted: 0, errors: [] as string[] };
        const res = await deletePppoeAccountOnly(acc, devices);
        void syncUsersToRadiusServer({
          pppoeProfiles,
          pppoeAccounts: pppoeAccounts.filter((a) => a.id !== acc.id),
          customers,
        }).catch(() => {});
        if (selectedAcsAccountId === acc.id) {
          setSelectedAcsAccountId(null);
        }

        const baseMsg = `Akun PPPoE ${acc.username} dihapus${
          res.deletedDevices > 0 ? ` beserta ${res.deletedDevices} ONT terkait` : ''
        }`;
        if (mkDel.errors && mkDel.errors.length > 0) {
          notifyFeedback(
            `${baseMsg}, namun gagal menghapus secret MikroTik: ${mkDel.errors.join('; ')}.`,
            'error'
          );
        } else if ((mkDel.deleted ?? 0) > 0) {
          notifyFeedback(
            `${baseMsg}, dan secret MikroTik ikut terhapus (${mkDel.succeeded} router).`,
            'success'
          );
        } else if (mkDel.succeeded > 0) {
          notifyFeedback(
            `${baseMsg} (secret sudah tidak ada / bersih di ${mkDel.succeeded} router MikroTik).`,
            'success'
          );
        } else {
          notifyFeedback(`${baseMsg}.`, 'success');
        }
      }

      setDeleteTarget(null);
    } finally {
      setDeletingCustomer(false);
    }
  };

  const makeUsernameSlug = (fullName: string, suffix: string) => {
    const firstWord = fullName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, '')
      .split(/\s+/)[0];
    return `${firstWord || 'user'}_${suffix}@iqomedia.id`;
  };

  const applyExistingCustomerToForm = (cust: Customer | undefined, suffix: string) => {
    if (!cust) return;
    setSelectedCustomerId(cust.id);
    setCustName(cust.fullName);
    setCustPhone(cust.phone || '');
    setCustAddress(cust.address || '');
    setCustRtRw(cust.rtRw || 'RT 01 / RW 05');
    setCustLat(cust.lat);
    setCustLng(cust.lng);
    const linkedOdp = cust.odpId ? nodeLookup[cust.odpId] : odpCandidates[0];
    setCustOdpId(linkedOdp?.id || '');
    setCustOdpPortNumber(
      linkedOdp
        ? cust.odpPortNumber ?? pickFirstAvailableOdpPort(linkedOdp, customers, cust.id)
        : undefined
    );
    setCustBranch(cust.customerBranch || getDefaultBranchForOdp(linkedOdp));
    const matchedPlan = findUnifiedPlanOption(unifiedPlans, {
      packageId: cust.packageId,
      packageName: cust.packageName,
    });
    const preferred =
      (cust.mikrotikRouterId && routerById[cust.mikrotikRouterId]) ||
      pickPreferredRouterForProfile(matchedPlan?.profileName);
    const scopedPlans = preferred
      ? buildUnifiedPlanOptions(
          filterProfilesForRouter(
            pppoeProfiles,
            preferred.id,
            preferred.name,
            getCachedRouterProfiles(preferred.id)
          ),
          cleanPackages,
          { strictRouterFilter: true }
        )
      : unifiedPlans;
    const scopedMatch =
      findUnifiedPlanOption(scopedPlans, {
        profileName: matchedPlan?.profileName,
        packageId: cust.packageId,
        packageName: cust.packageName,
      }) || scopedPlans[0];
    setCustPackageId(scopedMatch?.packageId || matchedPlan?.packageId || cust.packageId || '');
    setProfile(scopedMatch?.profileName || '');
    if (preferred) {
      setTargetRouterId(preferred.id);
      setTargetRouterPassword('');
      refreshCreateRouterData(preferred.id);
    }
    setUsername(cust.pppoeUser || makeUsernameSlug(cust.fullName, suffix));
    setUsernameTouched(true);
  };

  const pickPreferredRouterForProfile = (profileName?: string): MikrotikRouter | undefined => {
    if (profileName) {
      const matchedProf = pppoeProfiles.find(
        (p) => p.name.trim().toLowerCase() === profileName.trim().toLowerCase()
      );
      if (matchedProf?.mikrotikRouterId && routerById[matchedProf.mikrotikRouterId]) {
        return routerById[matchedProf.mikrotikRouterId];
      }
    }
    return (
      mikrotikRouters.find((r) => savedRouterCredIds.includes(r.id) || r.status === 'terhubung') ||
      mikrotikRouters[0]
    );
  };

  const refreshCreateRouterData = (
    routerId: string,
    options?: { password?: string; saveCredentials?: boolean; forceLive?: boolean }
  ) => {
    if (!routerId) {
      setCreateLivePools([]);
      setCreateLiveProfiles([]);
      setLoadingCreateProfiles(false);
      return;
    }
    setCreateLiveProfiles(getCachedRouterProfiles(routerId));
    const router = mikrotikRouters.find((r) => r.id === routerId);
    if (!router) {
      setCreateLivePools([]);
      setLoadingCreateProfiles(false);
      return;
    }
    const inlinePass = options?.password?.trim() || '';
    const hasSaved = savedRouterCredIds.includes(router.id);
    if (!hasSaved && !inlinePass) {
      setCreateLivePools([]);
      setLoadingCreateProfiles(false);
      return;
    }
    setLoadingCreateProfiles(true);
    const reqOpts = inlinePass
      ? { password: inlinePass, saveCredentials: Boolean(options?.saveCredentials) }
      : undefined;
    void Promise.all([
      fetchMikrotikIpPools(router, reqOpts),
      fetchMikrotikProfilesForRouter(router, reqOpts),
    ])
      .then(([poolRes, profRes]) => {
        if (poolRes.ok) setCreateLivePools(poolRes.pools);
        if (profRes.ok) setCreateLiveProfiles(profRes.profiles);
        if ((poolRes.ok || profRes.ok) && inlinePass && options?.saveCredentials) {
          setSavedRouterCredIds((prev) =>
            prev.includes(router.id) ? prev : [...prev, router.id]
          );
        }
      })
      .finally(() => {
        setLoadingCreateProfiles(false);
      });
  };

  const handleOpenCreate = () => {
    const suffix = String(Math.floor(100 + Math.random() * 899));
    setUsernameSuffix(suffix);
    const defaultOdp = odpCandidates[0];
    const preferredRouter =
      mikrotikRouters.find((r) => savedRouterCredIds.includes(r.id) || r.status === 'terhubung') ||
      mikrotikRouters[0] ||
      pickPreferredRouterForProfile();
    const initialScopedProfiles = filterProfilesForRouter(
      pppoeProfiles,
      preferredRouter?.id,
      preferredRouter?.name,
      preferredRouter ? getCachedRouterProfiles(preferredRouter.id) : undefined
    );
    const initialPlans = buildUnifiedPlanOptions(initialScopedProfiles, cleanPackages, {
      strictRouterFilter: Boolean(preferredRouter?.id),
    });
    const firstPlan = initialPlans[0];
    const initialProfName = firstPlan?.profileName || '';
    setCreateMode('new');
    setSelectedCustomerId(customers[0]?.id || '');
    setCustName('');
    setCustPhone('');
    setCustAddress('');
    setCustRtRw('RT 01 / RW 05');
    setCustOdpId(defaultOdp?.id || '');
    setCustOdpPortNumber(pickFirstAvailableOdpPort(defaultOdp, customers));
    setCustBranch(getDefaultBranchForOdp(defaultOdp));
    setCustLat(defaultOdp ? Number((defaultOdp.lat + 0.00018).toFixed(6)) : -6.2312);
    setCustLng(defaultOdp ? Number((defaultOdp.lng + 0.00018).toFixed(6)) : 106.8535);
    setCustPackageId(firstPlan?.packageId || '');
    setUsername(`user_${suffix}@iqomedia.id`);
    setUsernameTouched(false);
    setPassword(`net#${Math.floor(1000 + Math.random() * 8999)}`);
    setProfile(initialProfName);
    setTargetRouterId(preferredRouter?.id || '');
    setTargetRouterPassword('');
    setSaveTargetRouterCreds(true);
    setSyncSecretToMikrotik(mikrotikRouters.length > 0);
    setIpAddress('');
    setShowCreateMap(false);
    setProvisionOnt(true);
    setCreateError('');
    setShowCreateModal(true);
    if (preferredRouter?.id) {
      refreshCreateRouterData(preferredRouter.id);
    } else {
      setCreateLivePools([]);
      setCreateLiveProfiles([]);
    }
  };

  const handleSwitchCreateMode = (nextMode: 'new' | 'existing') => {
    setCreateMode(nextMode);
    setCreateError('');
    setShowCreateMap(false);
    if (nextMode === 'existing' && customers.length > 0) {
      const target = customers.find((c) => c.id === selectedCustomerId) || customers[0];
      applyExistingCustomerToForm(target, usernameSuffix);
      setIpAddress('');
    } else if (nextMode === 'new') {
      const defaultOdp = odpCandidates[0];
      const activeRouter =
        mikrotikRouters.find((r) => r.id === targetRouterId) ||
        mikrotikRouters.find((r) => savedRouterCredIds.includes(r.id) || r.status === 'terhubung') ||
        mikrotikRouters[0];
      const scopedPlans = buildUnifiedPlanOptions(
        filterProfilesForRouter(
          pppoeProfiles,
          activeRouter?.id,
          activeRouter?.name,
          activeRouter ? getCachedRouterProfiles(activeRouter.id) : undefined
        ),
        cleanPackages,
        { strictRouterFilter: Boolean(activeRouter?.id) }
      );
      const firstPlan = scopedPlans[0];
      setCustName('');
      setCustPhone('');
      setCustAddress('');
      setCustRtRw('RT 01 / RW 05');
      setCustOdpId(defaultOdp?.id || '');
      setCustBranch(getDefaultBranchForOdp(defaultOdp));
      setCustLat(defaultOdp ? Number((defaultOdp.lat + 0.00018).toFixed(6)) : -6.2312);
      setCustLng(defaultOdp ? Number((defaultOdp.lng + 0.00018).toFixed(6)) : 106.8535);
      setCustPackageId(firstPlan?.packageId || '');
      setProfile(firstPlan?.profileName || '');
      if (activeRouter?.id) {
        setTargetRouterId(activeRouter.id);
        refreshCreateRouterData(activeRouter.id);
      }
      setIpAddress('');
      setUsername(`user_${usernameSuffix}@iqomedia.id`);
      setUsernameTouched(false);
    }
  };

  const handleSelectOdp = (nextOdpId: string) => {
    setCustOdpId(nextOdpId);
    const nextNode = nextOdpId ? nodeLookup[nextOdpId] : undefined;
    setCustBranch(getDefaultBranchForOdp(nextNode));
    const excludeId = createMode === 'existing' ? selectedCustomerId : undefined;
    setCustOdpPortNumber(pickFirstAvailableOdpPort(nextNode, customers, excludeId));
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError('');

    const trimmedName = custName.trim();
    const trimmedPhone = custPhone.trim();
    const trimmedAddress = custAddress.trim();
    const trimmedUsername = username.trim();
    const trimmedPassword = password.trim();

    if (trimmedName.length < 2) {
      setCreateError('Nama pelanggan wajib diisi (minimal 2 karakter).');
      return;
    }
    if (trimmedPhone.length < 6) {
      setCreateError('Nomor WhatsApp wajib diisi dengan benar (contoh: 08123456789).');
      return;
    }
    if (trimmedUsername.length < 2 || trimmedPassword.length < 1) {
      setCreateError('Username dan password PPPoE wajib diisi.');
      return;
    }

    const selectedPlan = findUnifiedPlanOption(createModalPlans, {
      profileName: profile,
      packageId: custPackageId,
    });
    const chosenProfileName = selectedPlan?.profileName || profile.trim();
    if (!chosenProfileName) {
      setCreateError(
        targetRouterId
          ? `Router ${selectedCreateRouter?.name || 'terpilih'} belum memiliki profil PPPoE. Tarik/tambahkan profil untuk router tersebut terlebih dahulu.`
          : 'Pilih Paket / Profil PPPoE terlebih dahulu (tambahkan profil jika belum ada).'
      );
      return;
    }

    setCreating(true);
    const existingCust =
      createMode === 'existing'
        ? customers.find((c) => c.id === selectedCustomerId)
        : undefined;
    const pkg =
      selectedPlan?.pkg ||
      cleanPackages.find((p) => p.id === custPackageId) ||
      cleanPackages.find((p) => p.id === existingCust?.packageId);
    const matchedProfile =
      routerFilteredProfiles.find(
        (p) => p.name.trim().toLowerCase() === chosenProfileName.toLowerCase()
      ) ||
      pppoeProfiles.find(
        (p) => p.name.trim().toLowerCase() === chosenProfileName.toLowerCase()
      );
    const odpNode = custOdpId ? nodeLookup[custOdpId] : undefined;
    const previousOdpNode = existingCust?.odpId ? nodeLookup[existingCust.odpId] : undefined;
    const selectedRouter =
      mikrotikRouters.find((r) => r.id === targetRouterId) ||
      (mikrotikRouters.length === 1 ? mikrotikRouters[0] : null);

    try {
      const manualIp = ipAddress.trim();
      let mkSucceeded = 0;
      let mkTargetLabel = '';
      let mkAssignedIp = '';
      if (mikrotikRouters.length > 0 && syncSecretToMikrotik) {
        const mkPush = await pushSecretChangeToRouters(mikrotikRouters, {
          targetRouterId: selectedRouter?.id,
          routerPassword: targetRouterPassword.trim() || undefined,
          saveCredentials: saveTargetRouterCreds,
          username: trimmedUsername,
          password: trimmedPassword,
          profile: chosenProfileName,
          rateLimit: matchedProfile?.rateLimit || selectedPlan?.rateLimit,
          remoteAddress: manualIp || undefined,
          autoAssignFromPool: !manualIp,
          disabled: chosenProfileName === 'ISOLIR-POOL',
          comment: existingCust
            ? `${trimmedName} (${existingCust.customerCode})`
            : `${trimmedName} (IQO MEDIA PPPoE)`,
        });
        if (mkPush.succeeded === 0) {
          setCreateError(
            mkPush.errors[0] ||
              'Gagal menulis secret PPPoE ke MikroTik. Periksa IP/Port/Password API router atau hapus centang sinkronisasi MikroTik untuk simpan lokal saja.'
          );
          return;
        }
        mkSucceeded = mkPush.succeeded;
        mkTargetLabel = selectedRouter?.name || `${mkPush.succeeded} router`;
        mkAssignedIp = mkPush.assignedIp || '';
        if (targetRouterPassword.trim() && saveTargetRouterCreds && selectedRouter) {
          setSavedRouterCredIds((prev) =>
            prev.includes(selectedRouter.id) ? prev : [...prev, selectedRouter.id]
          );
        }
      }

      const finalIpAddress =
        manualIp ||
        mkAssignedIp ||
        estimatedNextPoolIp ||
        (matchedProfile?.remotePool ? `Pool: ${matchedProfile.remotePool}` : 'Dinamis (Pool)');

      const result = await createPppoeCustomerWithAccount({
        uid,
        existingCustomer: existingCust,
        previousOdpNode,
        fullName: trimmedName,
        phone: trimmedPhone,
        address: trimmedAddress || `Koordinat ${custLat.toFixed(5)}, ${custLng.toFixed(5)}`,
        rtRw: custRtRw.trim() || 'RT 01 / RW 05',
        lat: custLat,
        lng: custLng,
        odpNode,
        odpPortNumber: odpNode
          ? custOdpPortNumber ?? pickFirstAvailableOdpPort(odpNode, customers, existingCust?.id)
          : undefined,
        customerBranch: odpNode ? custBranch : undefined,
        pkg,
        monthlyFeeFallback:
          selectedPlan?.monthlyPrice ?? matchedProfile?.monthlyPrice ?? pkg?.monthlyPrice ?? 150000,
        username: trimmedUsername,
        password: trimmedPassword,
        profile: chosenProfileName,
        ipAddress: finalIpAddress,
        callerId: `48:8D:36:${Math.floor(10 + Math.random() * 89)}:${Math.floor(10 + Math.random() * 89)}:${Math.floor(10 + Math.random() * 89)}`,
        rxRateMbps: 0,
        txRateMbps: 0,
        status: chosenProfileName === 'ISOLIR-POOL' ? 'isolir' : 'offline',
        mikrotikRouterId: selectedRouter?.id,
        mikrotikRouterName: selectedRouter?.name,
        provisionOnt: createMode === 'new' && provisionOnt,
      });

      void syncUsersToRadiusServer({
        pppoeProfiles,
        pppoeAccounts: [
          ...pppoeAccounts,
          {
            id: `new_${result.customerCode}`,
            customerId: result.customerCode,
            customerName: trimmedName,
            username: trimmedUsername,
            password: trimmedPassword,
            profile: chosenProfileName,
            ipAddress: finalIpAddress,
            callerId: '',
            uptime: '0m',
            rxRateMbps: 0,
            txRateMbps: 0,
            status: chosenProfileName === 'ISOLIR-POOL' ? 'isolir' : 'offline',
            mikrotikRouterId: selectedRouter?.id,
            mikrotikRouterName: selectedRouter?.name,
            ownerId: uid,
          },
        ],
        customers,
      }).catch(() => {});

      let waNote = '';
      let waFallbackLink: string | null = null;
      if (createMode === 'new' && trimmedPhone.length >= 6) {
        const defaultWa = getDefaultWaSettings();
        const waRes = await sendWelcomeCustomerWa({
          phone: trimmedPhone,
          template: waSettings?.tplPelangganBaru || defaultWa.tplPelangganBaru || '',
          customerName: trimmedName,
          customerCode: result.customerCode,
          portalPin: result.portalPin,
          pppoePassword: trimmedPassword,
          packageName: pkg?.name || chosenProfileName,
          brandName,
        });
        await addWaLog(uid, {
          recipient: waRes.recipient || trimmedPhone,
          templateType: 'pelanggan-baru',
          message: waRes.message,
          channel: waRes.ok ? 'baileys-bot' : 'wa-web',
          status: waRes.ok ? 'terkirim' : 'gagal',
          detail: waRes.ok
            ? `Akun portal ${result.customerCode}`
            : waRes.error || 'Bot WA belum terhubung',
        }).catch(() => {});
        waNote = waRes.ok
          ? ' · WA ID & Password Portal terkirim'
          : ` · WA gagal (${waRes.error || 'Bot WA belum aktif'})`;
        if (!waRes.ok) waFallbackLink = waRes.fallbackUrl;
      }

      const mkNote =
        mkSucceeded > 0
          ? ` · Secret ditulis ke MikroTik (${mkTargetLabel}${finalIpAddress ? `, IP ${finalIpAddress}` : ''})`
          : '';
      notifyFeedback(
        odpNode
          ? `Pelanggan ${trimmedName} (${result.customerCode}, PIN Portal: ${result.portalPin}), PPPoE${createMode === 'new' && provisionOnt ? ' & ONT ACS' : ''} tersimpan serta langsung tersambung ke ${odpNode.code}${mkNote}${waNote}.`
          : `Pelanggan ${trimmedName} (${result.customerCode}, PIN Portal: ${result.portalPin}) & PPPoE ${trimmedUsername} berhasil disimpan${mkNote}${waNote}.`,
        waFallbackLink ? 'warning' : 'success',
        waFallbackLink
      );
      setShowCreateModal(false);
    } catch {
      setCreateError('Gagal menyimpan data pelanggan PPPoE. Periksa isian lalu coba lagi.');
    } finally {
      setCreating(false);
    }
  };

  const loadPoolsForRouter = async (
    routerId: string,
    inlinePassword?: string,
    preserveCurrentPool = false
  ) => {
    const knownPools = getKnownPoolsForRouter(routerId, pppoeProfiles);
    const pickDefaultPool = (pools: PulledMikrotikPoolItem[]) => {
      if (pools.length === 0) {
        if (!preserveCurrentPool) setProfPool('');
        return;
      }
      setProfPool((prev) => {
        if (preserveCurrentPool && prev && pools.some((p) => p.name === prev)) return prev;
        if (preserveCurrentPool && prev) return prev;
        return pools[0].name;
      });
    };

    const latestSavedIds = await fetchSavedMikrotikRouterIds();
    if (latestSavedIds.length > 0) {
      setSavedRouterCredIds((prev) => {
        const merged = new Set([...prev, ...latestSavedIds]);
        return Array.from(merged);
      });
    }

    const router = mikrotikRouters.find((r) => r.id === routerId);
    if (!router) {
      const readyRouters = mikrotikRouters.filter((r) => latestSavedIds.includes(r.id));
      if (readyRouters.length === 0) {
        setRouterIpPools([]);
        pickDefaultPool(knownPools);
        setIpPoolsNote(
          knownPools.length > 0
            ? `Menampilkan ${knownPools.length} pool tersimpan. Pilih 1 router atau simpan sandi API di menu MikroTik untuk menarik /ip/pool live.`
            : mikrotikRouters.length > 0
              ? 'Pilih 1 router MikroTik untuk mengambil daftar IP Pool otomatis.'
              : ''
        );
        return;
      }

      setLoadingIpPools(true);
      setIpPoolsNote('');
      try {
        const results = await Promise.all(
          readyRouters.map((r) => fetchMikrotikIpPools(r))
        );
        const liveCombined: PulledMikrotikPoolItem[] = [];
        const seenNames = new Set<string>();
        results.forEach((r) => {
          if (!r.ok) return;
          r.pools.forEach((pool) => {
            const key = pool.name.trim().toLowerCase();
            if (key && !seenNames.has(key)) {
              seenNames.add(key);
              liveCombined.push(pool);
            }
          });
        });
        setRouterIpPools(liveCombined);
        const merged = getKnownPoolsForRouter('', pppoeProfiles, liveCombined);
        pickDefaultPool(merged);
        setUseManualPool(false);
        setIpPoolsNote(
          liveCombined.length > 0
            ? `Ditemukan ${liveCombined.length} IP Pool dari ${readyRouters.length} router MikroTik.`
            : 'Belum ada IP Pool yang terbaca dari router MikroTik.'
        );
      } finally {
        setLoadingIpPools(false);
      }
      return;
    }

    // Immediately show cached/registered pools for the selected router before live fetch completes
    setRouterIpPools([]);
    pickDefaultPool(knownPools);
    setUseManualPool(false);

    const cleanPass = (inlinePassword || '').trim();
    const hasSavedCred = latestSavedIds.includes(router.id) || savedRouterCredIds.includes(router.id);
    if (!hasSavedCred && !cleanPass) {
      setIpPoolsNote(
        knownPools.length > 0
          ? `Menampilkan ${knownPools.length} pool tersimpan dari ${router.name}. Isi Password API & klik "Muat Pool" untuk refresh live dari router.`
          : `Masukkan Password API MikroTik lalu klik "Muat Pool" untuk memuat /ip/pool dari ${router.name}.`
      );
      return;
    }

    setLoadingIpPools(true);
    setIpPoolsNote('');
    try {
      const res = await fetchMikrotikIpPools(router, {
        password: cleanPass || undefined,
        saveCredentials: profSaveCreds && Boolean(cleanPass),
      });
      if (res.ok) {
        setRouterIpPools(res.pools);
        const merged = getKnownPoolsForRouter(router.id, pppoeProfiles, res.pools);
        if (cleanPass && profSaveCreds) {
          setSavedRouterCredIds((prev) =>
            prev.includes(router.id) ? prev : [...prev, router.id]
          );
        }
        if (merged.length > 0) {
          setIpPoolsNote(`Ditemukan ${res.pools.length} IP Pool terdaftar di ${router.name}.`);
          setUseManualPool(false);
          pickDefaultPool(merged);
        } else {
          setIpPoolsNote(`Router ${router.name} belum memiliki /ip/pool di IP -> Pool.`);
          setProfPool('');
        }
      } else {
        setRouterIpPools([]);
        setIpPoolsNote(
          knownPools.length > 0
            ? `Menampilkan ${knownPools.length} pool tersimpan (${res.error || `gagal refresh live dari ${router.name}`}).`
            : res.error || `Gagal mengambil IP Pool dari ${router.name}.`
        );
      }
    } finally {
      setLoadingIpPools(false);
    }
  };

  const openCreateProfileModal = () => {
    const defaultRouter =
      mikrotikRouters.find((r) => savedRouterCredIds.includes(r.id) || r.status === 'terhubung') ||
      mikrotikRouters[0];
    const initialKnown = getKnownPoolsForRouter(defaultRouter?.id || '', pppoeProfiles);
    setEditingProfile(null);
    setProfName('');
    setProfRate('30M/30M');
    setProfLocalAddr('10.10.24.1');
    setProfPool(initialKnown[0]?.name || '');
    setProfShared(1);
    setProfPrice(185000);
    setProfTargetRouterId(defaultRouter?.id || '');
    setProfRouterPassword('');
    setProfSaveCreds(true);
    setProfSyncToMikrotik(mikrotikRouters.length > 0);
    setProfSyncCascade(true);
    setProfError('');
    setRouterIpPools([]);
    setIpPoolsNote('');
    setUseManualPool(false);
    setShowProfileModal(true);
    void loadPoolsForRouter(defaultRouter?.id || '', undefined, false);
  };

  const openEditProfileModal = (pf: PppoeProfile) => {
    const defaultRouter =
      (pf.mikrotikRouterId ? mikrotikRouters.find((r) => r.id === pf.mikrotikRouterId) : undefined) ||
      mikrotikRouters.find((r) => savedRouterCredIds.includes(r.id) || r.status === 'terhubung') ||
      mikrotikRouters[0];
    setEditingProfile(pf);
    setProfName(pf.name);
    setProfRate(pf.rateLimit);
    setProfLocalAddr(pf.localAddress);
    setProfPool(pf.remotePool);
    setProfShared(pf.sharedUsers);
    setProfPrice(pf.monthlyPrice);
    setProfTargetRouterId(defaultRouter?.id || '');
    setProfRouterPassword('');
    setProfSaveCreds(true);
    setProfSyncToMikrotik(mikrotikRouters.length > 0);
    setProfSyncCascade(true);
    setProfError('');
    setRouterIpPools([]);
    setIpPoolsNote('');
    setUseManualPool(false);
    setShowProfileModal(true);
    void loadPoolsForRouter(defaultRouter?.id || '', undefined, true);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profName.trim()) return;
    const chosenPool = profPool.trim() || availablePoolsForModal[0]?.name || '';
    if (!chosenPool) {
      setProfError('Pilih Remote IP Pool dari router MikroTik terlebih dahulu (klik "Ambil Pool").');
      return;
    }
    setSavingProfile(true);
    setProfError('');
    try {
      const selectedRouter = mikrotikRouters.find((r) => r.id === profTargetRouterId) || null;
      const payload = {
        name: profName.trim(),
        rateLimit: profRate.trim() || '20M/20M',
        localAddress: profLocalAddr.trim() || '10.10.24.1',
        remotePool: chosenPool,
        sharedUsers: Number(profShared) || 1,
        monthlyPrice: Number(profPrice) || 0,
        mikrotikRouterId: selectedRouter?.id || '',
        mikrotikRouterName: selectedRouter?.name || '',
      };

      let mkNote = '';
      if (mikrotikRouters.length > 0 && profSyncToMikrotik) {
        const mkPush = await pushProfileChangeToRouters(mikrotikRouters, {
          targetRouterId: selectedRouter?.id || undefined,
          password: profRouterPassword.trim() || undefined,
          saveCredentials: profSaveCreds,
          oldName: editingProfile?.name,
          ...payload,
        });
        if (mkPush.succeeded === 0) {
          setProfError(
            mkPush.errors[0] ||
              'Gagal menulis profil ke MikroTik. Periksa IP/Port/Password API atau hapus centang tulis ke MikroTik untuk simpan lokal.'
          );
          return;
        }
        if (profRouterPassword.trim() && profSaveCreds && selectedRouter) {
          setSavedRouterCredIds((prev) =>
            prev.includes(selectedRouter.id) ? prev : [...prev, selectedRouter.id]
          );
        }
        mkNote = selectedRouter
          ? ` · Ditulis ke MikroTik ${selectedRouter.name}`
          : ` · Ditulis ke ${mkPush.succeeded} router MikroTik`;
      }

      if (editingProfile) {
        const res = await updatePppoeProfile(editingProfile.id, editingProfile, payload, {
          accounts: pppoeAccounts,
          packages,
          customers,
          syncCascade: profSyncCascade,
        });
        const nextProfiles = pppoeProfiles.map((pf) =>
          pf.id === editingProfile.id ? { ...pf, ...payload } : pf
        );
        syncRadiusSafely(nextProfiles);
        notifyFeedback(
          `Profil "${payload.name}" diperbarui (${res.updatedAccounts} PPPoE, ${res.updatedPackages} paket, ${res.updatedCustomers} tarif pelanggan & RADIUS tersinkron${mkNote}).`,
          'success'
        );
      } else {
        await createPppoeProfile(uid, payload, packages);
        const nextProfiles: PppoeProfile[] = [
          ...pppoeProfiles,
          { id: `prof_${Date.now()}`, ...payload, ownerId: uid },
        ];
        syncRadiusSafely(nextProfiles);
        notifyFeedback(
          `Profil "${payload.name}", Paket Internet & RADIUS tersinkron${mkNote}.`,
          'success'
        );
      }
      setProfName('');
      setEditingProfile(null);
      setShowProfileModal(false);
    } finally {
      setSavingProfile(false);
    }
  };

  const handleOpenPullProfiles = () => {
    setPullError('');
    setPulledProfiles([]);
    setPulledRouterProfileNames([]);
    setPulledProfilesFetchedOk(false);
    setReconcileRemovedProfiles(true);
    setPullPassword('');
    if (!pullRouterId && mikrotikRouters[0]) setPullRouterId(mikrotikRouters[0].id);
    setShowPullProfilesModal(true);
  };

  const handleFetchProfilesFromMikrotik = async () => {
    const router = mikrotikRouters.find((r) => r.id === pullRouterId);
    if (!router) {
      setPullError('Pilih router MikroTik yang terdaftar terlebih dahulu.');
      return;
    }
    setPullBusy(true);
    setPullError('');
    setPulledProfilesFetchedOk(false);
    try {
      const headers = await buildAdminHeaders();
      const resp = await fetch('/api/mikrotik/pull-profiles', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          routerId: router.id,
          host: router.host,
          port: router.apiPort,
          apiPort: router.apiPort,
          apiMode: router.apiMode,
          username: router.username,
          password: pullPassword,
          saveCredentials: pullSaveCreds,
        }),
      });
      const json = await parseApiJsonResponse<{
        ok?: boolean;
        profiles?: PulledMikrotikProfileItem[];
        error?: string;
      }>(resp);
      if (!json.ok || !Array.isArray(json.profiles)) {
        setPullError(json.error || 'Gagal menarik profil PPPoE dari MikroTik.');
        return;
      }
      if (pullSaveCreds && pullPassword) {
        setSavedRouterCredIds((prev) => (prev.includes(router.id) ? prev : [...prev, router.id]));
      }
      void fetchMikrotikIpPools(router, {
        password: pullPassword || undefined,
        saveCredentials: pullSaveCreds && Boolean(pullPassword),
      });
      setPulledRouterProfileNames(json.profiles.map((pf) => pf.name));
      setPulledProfilesFetchedOk(true);
      setPulledProfiles(
        json.profiles.map((pf) => {
          const existing = pppoeProfiles.find(
            (e) => e.name.trim().toLowerCase() === pf.name.trim().toLowerCase()
          );
          const isIsolir = pf.name.toUpperCase().includes('ISOLIR');
          return {
            ...pf,
            selected: true,
            monthlyPrice: existing?.monthlyPrice ?? (isIsolir ? 0 : 150000),
          };
        })
      );
    } catch (err) {
      setPullError(err instanceof Error ? err.message : 'Gagal menghubungi server aplikasi.');
    } finally {
      setPullBusy(false);
    }
  };

  const handleCommitPulledProfiles = async () => {
    const chosen = pulledProfiles.filter((p) => p.selected);
    if (chosen.length === 0 && !(reconcileRemovedProfiles && pulledProfilesFetchedOk)) return;
    setPullBusy(true);
    try {
      const pullRouter = mikrotikRouters.find((r) => r.id === pullRouterId) || null;
      const res = await importPppoeProfilesFromMikrotik(
        uid,
        chosen,
        pppoeProfiles,
        packages,
        syncPulledToPackages,
        pullRouter ? { id: pullRouter.id, name: pullRouter.name } : undefined,
        {
          removeMissingForRouter: reconcileRemovedProfiles && pulledProfilesFetchedOk,
          allRouterProfileNames: pulledRouterProfileNames,
          totalRoutersCount: mikrotikRouters.length,
        }
      );
      syncRadiusSafely();
      setShowPullProfilesModal(false);
      setPulledProfiles([]);
      setPulledProfilesFetchedOk(false);
      notifyFeedback(
        `Berhasil sinkron dari MikroTik${pullRouter ? ` (${pullRouter.name})` : ''}: ${res.created} profil baru, ${res.updated} diperbarui, ${res.removed} profil terhapus di MikroTik dibersihkan, ${res.packagesSynced} paket tagihan & RADIUS tersinkron.`,
        'success'
      );
    } finally {
      setPullBusy(false);
    }
  };

  const handleOpenPullSecrets = () => {
    setPullError('');
    setPulledSecrets([]);
    setPullPassword('');
    if (!pullRouterId && mikrotikRouters[0]) setPullRouterId(mikrotikRouters[0].id);
    setPullDefaultOdpId(odpCandidates[0]?.id || '');
    setPullDefaultPkgId(cleanPackages[0]?.id || '');
    setShowPullSecretsModal(true);
  };

  const handleFetchSecretsFromMikrotik = async () => {
    const router = mikrotikRouters.find((r) => r.id === pullRouterId);
    if (!router) {
      setPullError('Pilih router MikroTik yang terdaftar terlebih dahulu.');
      return;
    }
    setPullBusy(true);
    setPullError('');
    try {
      const headers = await buildAdminHeaders();
      const resp = await fetch('/api/mikrotik/pull-secrets', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          routerId: router.id,
          host: router.host,
          port: router.apiPort,
          apiPort: router.apiPort,
          apiMode: router.apiMode,
          username: router.username,
          password: pullPassword,
          saveCredentials: pullSaveCreds,
        }),
      });
      const json = await parseApiJsonResponse<{
        ok?: boolean;
        secrets?: PulledMikrotikSecretItem[];
        error?: string;
      }>(resp);
      if (!json.ok || !Array.isArray(json.secrets)) {
        setPullError(json.error || 'Gagal menarik data pelanggan PPPoE dari MikroTik.');
        return;
      }
      if (pullSaveCreds && pullPassword) {
        setSavedRouterCredIds((prev) => (prev.includes(router.id) ? prev : [...prev, router.id]));
      }
      setPulledSecrets(json.secrets.map((s) => ({ ...s, selected: true })));
      if (json.secrets.length === 0) {
        setPullError('Tidak ditemukan PPPoE Secret pada router MikroTik tersebut.');
      }
    } catch (err) {
      setPullError(err instanceof Error ? err.message : 'Gagal menghubungi server aplikasi.');
    } finally {
      setPullBusy(false);
    }
  };

  const handleCommitPulledSecrets = async () => {
    const chosen = pulledSecrets.filter((s) => s.selected);
    if (chosen.length === 0) return;
    setPullBusy(true);
    try {
      const pullRouter = mikrotikRouters.find((r) => r.id === pullRouterId) || null;
      const res = await importPppoeSecretsFromMikrotik(uid, chosen, {
        existingAccounts: pppoeAccounts,
        existingCustomers: customers,
        profiles: pppoeProfiles,
        packages,
        nodes,
        defaultOdpId: pullDefaultOdpId || undefined,
        defaultPackageId: pullDefaultPkgId || undefined,
        routerId: pullRouter?.id,
        routerName: pullRouter?.name,
      });
      syncRadiusSafely();
      setShowPullSecretsModal(false);
      setPulledSecrets([]);
      setPppoeFeedback(
        `Tarik MikroTik${pullRouter ? ` (${pullRouter.name})` : ''} selesai: ${res.createdAccounts} PPPoE baru, ${res.updatedAccounts} diperbarui (${res.createdCustomers} pelanggan baru, ${res.updatedCustomers} tagihan tersinkron).`
      );
    } finally {
      setPullBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Submenu Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          <button
            type="button"
            onClick={() => onSubTabChange('profil')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              activeSubTab === 'profil'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Gauge className="w-3.5 h-3.5 text-sky-600" />
            Profil PPPoE
          </button>
          <button
            type="button"
            onClick={() => onSubTabChange('pelanggan')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              activeSubTab === 'pelanggan'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Users className="w-3.5 h-3.5 text-sky-600" />
            Pelanggan PPPoE
          </button>
        </div>

        <div className="text-xs text-slate-500 tabular-nums">
          {pppoeProfiles.length} Profil Bandwidth · {pppoeAccounts.length} Pelanggan PPPoE
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Total Secret PPPoE</span>
            <Wifi className="w-4 h-4 text-sky-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {pppoeAccounts.length}
          </div>
          <div className="mt-1 text-xs text-slate-500">{pppoeProfiles.length} profil aktif</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Aktif (Koneksi MikroTik)</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-emerald-700 tabular-nums">
            {stats.aktif}
          </div>
          <div className="mt-1 text-xs text-slate-500">{stats.offline} offline · {stats.isolir} isolir</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Status Isolir</span>
            <ShieldAlert className="w-4 h-4 text-red-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-red-700 tabular-nums">{stats.isolir}</div>
          <div className="mt-1 text-xs text-slate-500">Dialihkan ke pool isolir</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Trafik Agregat Sesi</span>
            <Activity className="w-4 h-4 text-sky-600" />
          </div>
          <div className="mt-2 text-xl font-bold text-slate-900 tabular-nums">
            ↓ {stats.totalRx.toFixed(1)} Mbps
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            ↑ {stats.totalTx.toFixed(1)} Mbps upload
          </div>
        </div>
      </div>

      {activeSubTab === 'profil' ? (
        <>
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm font-semibold text-slate-900">Daftar Profil PPPoE</div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleOpenPullProfiles}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Tarik Profil dari MikroTik
              </button>
              <button
                type="button"
                onClick={openCreateProfileModal}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                Tambah Profil PPPoE
              </button>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">Nama Profil</th>
                    <th className="py-3 px-4">Rate Limit (Rx/Tx)</th>
                    <th className="py-3 px-4">Local Address</th>
                    <th className="py-3 px-4">Remote Pool</th>
                    <th className="py-3 px-4">Router MikroTik</th>
                    <th className="py-3 px-4">Shared</th>
                    <th className="py-3 px-4">Tarif / Bulan</th>
                    <th className="py-3 px-4 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {pppoeProfiles.map((pf) => {
                    const userCount = pppoeAccounts.filter(
                      (a) => a.profile.trim().toLowerCase() === pf.name.trim().toLowerCase()
                    ).length;
                    const profRouterLabel = resolveProfileRouterLabel(pf);
                    return (
                      <tr key={pf.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900">{pf.name}</div>
                          <div className="text-[11px] text-slate-500">{userCount} pelanggan aktif</div>
                        </td>
                        <td className="py-3 px-4 font-mono text-sky-700 font-semibold">
                          {pf.rateLimit}
                        </td>
                        <td className="py-3 px-4 font-mono text-slate-600">{pf.localAddress}</td>
                        <td className="py-3 px-4 font-mono text-slate-600">{pf.remotePool}</td>
                        <td className="py-3 px-4">
                          {profRouterLabel ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-md whitespace-nowrap">
                              <Server className="w-3 h-3 text-indigo-600 shrink-0" />
                              {profRouterLabel}
                            </span>
                          ) : (
                            <span className="text-[11px] text-slate-400">Semua / Lokal</span>
                          )}
                        </td>
                        <td className="py-3 px-4 tabular-nums text-slate-700">{pf.sharedUsers}</td>
                        <td className="py-3 px-4 font-semibold text-slate-900 tabular-nums">
                          {pf.monthlyPrice > 0 ? formatRupiah(pf.monthlyPrice) : 'Pool Isolir'}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditProfileModal(pf)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-sky-700 bg-sky-50 hover:bg-sky-100 rounded-md whitespace-nowrap"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              Edit
                            </button>
                            <button
                              type="button"
                              disabled={busyId === pf.id}
                              onClick={() => void handleDeleteProfileRow(pf)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs text-red-700 hover:bg-red-50 rounded-md disabled:opacity-50 whitespace-nowrap"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              {busyId === pf.id ? 'Menghapus...' : 'Hapus'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {pppoeProfiles.length === 0 && (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-500">
                        Belum ada profil PPPoE. Tambahkan profil baru atau tarik langsung dari MikroTik.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : (
        <>
          {/* Filter & Actions */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3 flex-1">
              <div className="relative flex-1 min-w-[220px] max-w-sm">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari username PPPoE, nama, atau IP..."
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500"
                />
              </div>

              <div className="flex items-center gap-1.5">
                {(['semua', 'aktif', 'isolir', 'offline'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-lg capitalize transition-colors whitespace-nowrap ${
                      statusFilter === st
                        ? 'bg-sky-600 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={syncingActive}
                onClick={() => void handleSyncActiveMikrotik()}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 disabled:opacity-60 transition-colors whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingActive ? 'animate-spin' : ''}`} />
                {syncingActive ? 'Mengecek...' : 'Sync Status Aktif MikroTik'}
              </button>
              <button
                type="button"
                onClick={handleOpenPullSecrets}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Tarik dari MikroTik
              </button>
              <button
                type="button"
                onClick={handleOpenCreate}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 transition-colors whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                Tambah Pelanggan PPPoE
              </button>
            </div>
          </div>

          {/* PPPoE + Integrated ACS Grid */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
            <div
              className={`${
                selectedAccount ? 'xl:col-span-2' : 'xl:col-span-3'
              } bg-white border border-slate-200 rounded-xl overflow-hidden`}
            >
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-4">Pelanggan &amp; Username</th>
                      <th className="py-3 px-4">Password</th>
                      <th className="py-3 px-4">Profil Bandwidth</th>
                      <th className="py-3 px-4">Perangkat ACS &amp; Optik</th>
                      <th className="py-3 px-4">Uptime, Trafik &amp; Pemakaian</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Aksi Sesi &amp; ACS</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {filtered.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-10 text-center text-slate-500">
                          Tidak ada pelanggan PPPoE yang cocok dengan filter pencarian.
                        </td>
                      </tr>
                    ) : (
                      filtered.map((acc) => {
                        const showPw = Boolean(visiblePasswords[acc.id]);
                        const isBusy = busyId === acc.id;
                        const dev = findDeviceForAccount(acc);
                        const linkedCust =
                          customers.find(
                            (c) =>
                              c.id === acc.customerId ||
                              c.customerCode === acc.customerId ||
                              (c.pppoeUser &&
                                c.pppoeUser.trim().toLowerCase() === acc.username.trim().toLowerCase())
                          ) || null;
                        const linkedOdp =
                          linkedCust?.odpId ? nodeLookup[linkedCust.odpId] || null : null;
                        const linkedOdpBudget = linkedOdp
                          ? calculateNodeOpticalBudget(linkedOdp, nodeLookup)
                          : null;
                        const optical = dev ? getOpticalQuality(dev.rxPowerDbm) : null;
                        const isSelected = selectedAcsAccountId === acc.id;
                        const routerLabel = resolveRouterLabel(linkedCust, acc);
                        const billingPeriod = getBillingPeriodInfo(linkedCust?.dueDay || 10);
                        const isSameUsagePeriod = acc.usagePeriodKey === billingPeriod.periodKey;
                        const periodRxBytes = isSameUsagePeriod ? acc.periodUsageRxBytes || 0 : 0;
                        const periodTxBytes = isSameUsagePeriod ? acc.periodUsageTxBytes || 0 : 0;
                        const periodTotalBytes = periodRxBytes + periodTxBytes;
                        return (
                          <tr
                            key={acc.id}
                            className={`transition-colors ${
                              isSelected ? 'bg-sky-50/70' : 'hover:bg-slate-50/70'
                            }`}
                          >
                            <td className="py-3 px-4">
                              <div className="font-semibold text-slate-900">{acc.customerName}</div>
                              <div className="font-mono text-slate-500 mt-0.5">{acc.username}</div>
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-1 text-[11px] text-slate-500">
                                {linkedCust?.phone && (
                                  <span className="inline-flex items-center gap-1 font-mono text-emerald-700">
                                    <Phone className="w-3 h-3" />
                                    {linkedCust.phone}
                                  </span>
                                )}
                                {linkedOdp ? (
                                  <span className="inline-flex items-center gap-1 font-mono font-medium text-sky-700">
                                    <Network className="w-3 h-3" />
                                    {linkedOdp.code}
                                    {linkedCust?.odpPortNumber ? ` · P${linkedCust.odpPortNumber}` : ''}
                                    {linkedOdpBudget?.oltSourcePort
                                      ? ` · ${linkedOdpBudget.oltSourcePort}`
                                      : ''}
                                  </span>
                                ) : (
                                  <span className="text-slate-400">ODP belum ditautkan</span>
                                )}
                                {routerLabel ? (
                                  <span className="inline-flex items-center gap-1 font-mono font-medium text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded">
                                    <Server className="w-3 h-3" />
                                    Secret: {routerLabel}
                                  </span>
                                ) : (
                                  <span className="text-slate-400">Router belum ditautkan</span>
                                )}
                              </div>
                            </td>

                            <td className="py-3 px-4">
                              <div className="inline-flex items-center gap-1.5 font-mono text-slate-700">
                                <span>{showPw ? acc.password : '••••••••'}</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setVisiblePasswords((prev) => ({ ...prev, [acc.id]: !showPw }))
                                  }
                                  className="p-1 text-slate-400 hover:text-slate-700"
                                  aria-label="Tampilkan sandi"
                                >
                                  {showPw ? (
                                    <EyeOff className="w-3.5 h-3.5" />
                                  ) : (
                                    <Eye className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              </div>
                            </td>

                            <td className="py-3 px-4">
                              <div className="font-medium text-slate-800">{acc.profile}</div>
                              <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                                {acc.ipAddress}
                              </div>
                            </td>

                            <td className="py-3 px-4">
                              {dev && optical ? (
                                <div>
                                  <div className="font-mono text-slate-800 font-medium">
                                    {dev.serialNumber}
                                  </div>
                                  <div className="flex items-center gap-1.5 text-[11px] mt-0.5">
                                    <span className={`font-mono font-semibold tabular-nums ${optical.toneClass}`}>
                                      {dev.rxPowerDbm.toFixed(1)} dBm
                                    </span>
                                    <span className="text-slate-400">·</span>
                                    <span className="text-slate-600 truncate max-w-[110px]">
                                      {dev.ssid}
                                    </span>
                                  </div>
                                </div>
                              ) : (
                                <span className="text-slate-400">ONT belum tertaut</span>
                              )}
                            </td>

                            <td className="py-3 px-4 tabular-nums">
                              <div className="text-slate-700">{acc.uptime}</div>
                              <div className="text-[11px] text-slate-500">
                                ↓ {acc.rxRateMbps.toFixed(1)}M · ↑ {acc.txRateMbps.toFixed(1)}M
                              </div>
                              <div
                                className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded"
                                title={`Periode tagihan ${billingPeriod.periodLabel} · Download ${formatBytes(periodRxBytes)} / Upload ${formatBytes(periodTxBytes)}`}
                              >
                                <span>Pemakaian: {formatBytes(periodTotalBytes)}</span>
                                <span className="text-indigo-400">·</span>
                                <span className="text-[10px] text-indigo-600">
                                  ↓{formatBytes(periodRxBytes)} ↑{formatBytes(periodTxBytes)}
                                </span>
                              </div>
                              <div className="text-[10px] text-slate-400 mt-0.5">
                                Periode {billingPeriod.periodLabel}
                              </div>
                            </td>

                            <td className="py-3 px-4">
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-md font-semibold text-[11px] ${
                                  acc.status === 'aktif'
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : acc.status === 'isolir'
                                      ? 'bg-red-50 text-red-700'
                                      : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                {acc.status === 'aktif'
                                  ? 'Aktif (Online MikroTik)'
                                  : acc.status === 'isolir'
                                    ? 'Isolir'
                                    : 'Offline'}
                              </span>
                            </td>

                            <td className="py-3 px-4 text-right">
                              <div className="inline-flex justify-end" data-pppoe-action-menu>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  aria-label={`Aksi untuk ${acc.customerName || acc.username}`}
                                  aria-expanded={openActionMenu?.id === acc.id}
                                  onClick={(e) => {
                                    if (openActionMenu?.id === acc.id) {
                                      setOpenActionMenu(null);
                                      return;
                                    }
                                    const rect = e.currentTarget.getBoundingClientRect();
                                    const spaceBelow = window.innerHeight - rect.bottom;
                                    const openUp = spaceBelow < 290 && rect.top > 290;
                                    setOpenActionMenu({
                                      id: acc.id,
                                      top: rect.top,
                                      bottom: rect.bottom,
                                      right: Math.max(8, window.innerWidth - rect.right),
                                      openUp,
                                    });
                                  }}
                                  className={`inline-flex items-center justify-center w-8 h-8 rounded-lg border transition-colors disabled:opacity-50 ${
                                    openActionMenu?.id === acc.id
                                      ? 'bg-slate-900 border-slate-900 text-white'
                                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                                  }`}
                                >
                                  <ChevronDown
                                    className={`w-4 h-4 transition-transform ${
                                      openActionMenu?.id === acc.id ? 'rotate-180' : ''
                                    }`}
                                  />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Floating Row Action Dropdown Menu */}
            {openActionMenu && (() => {
              const targetAcc = filtered.find((item) => item.id === openActionMenu.id);
              if (!targetAcc) return null;
              const targetCust = customers.find(
                (c) =>
                  c.id === targetAcc.customerId ||
                  (targetAcc.username &&
                    c.pppoeUser.trim().toLowerCase() === targetAcc.username.trim().toLowerCase())
              );
              const targetBusy = busyId === targetAcc.id;
              const targetSelected = selectedAcsAccountId === targetAcc.id;
              return (
                <div
                  data-pppoe-action-menu
                  style={{
                    position: 'fixed',
                    right: openActionMenu.right,
                    ...(openActionMenu.openUp
                      ? { bottom: window.innerHeight - openActionMenu.top + 6 }
                      : { top: openActionMenu.bottom + 6 }),
                  }}
                  className="z-50 w-44 bg-white border border-slate-200 rounded-xl shadow-lg py-1.5 text-xs"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setOpenActionMenu(null);
                      handleOpenAcsDrawer(targetAcc);
                    }}
                    className={`w-full flex items-center gap-2 px-3 py-2 text-left font-medium transition-colors ${
                      targetSelected
                        ? 'bg-sky-50 text-sky-700'
                        : 'text-slate-700 hover:bg-sky-50 hover:text-sky-700'
                    }`}
                  >
                    <Router className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                    ACS
                  </button>

                  {targetAcc.status === 'aktif' ? (
                    <>
                      <button
                        type="button"
                        disabled={targetBusy}
                        onClick={() => {
                          setOpenActionMenu(null);
                          void handleToggleStatus(targetAcc, 'isolir');
                        }}
                        className="w-full flex items-center gap-2 px-3 py-2 text-left font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                      >
                        <Ban className="w-3.5 h-3.5 shrink-0" />
                        Isolir
                      </button>
                      <button
                        type="button"
                        disabled={targetBusy}
                        onClick={() => {
                          setOpenActionMenu(null);
                          void handleToggleStatus(targetAcc, 'offline');
                        }}
                        className="w-full flex items-center gap-2 px-3 py-2 text-left font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                      >
                        <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                        Putus
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={targetBusy}
                      onClick={() => {
                        setOpenActionMenu(null);
                        void handleToggleStatus(targetAcc, 'aktif');
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-left font-medium text-emerald-700 hover:bg-emerald-50 disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      Aktifkan
                    </button>
                  )}

                  {targetCust && (
                    <>
                      <div className="my-1 border-t border-slate-100" />
                      {onImpersonateCustomer && (
                        <button
                          type="button"
                          disabled={targetBusy}
                          onClick={() => {
                            setOpenActionMenu(null);
                            onImpersonateCustomer(targetCust);
                          }}
                          className="w-full flex items-center gap-2 px-3 py-2 text-left font-medium text-teal-800 hover:bg-teal-50 disabled:opacity-50"
                        >
                          <LogIn className="w-3.5 h-3.5 shrink-0" />
                          Portal
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={targetBusy}
                        onClick={() => {
                          setOpenActionMenu(null);
                          setEditCustomerTarget({ cust: targetCust, acc: targetAcc });
                        }}
                        className="w-full flex items-center gap-2 px-3 py-2 text-left font-medium text-indigo-700 hover:bg-indigo-50 disabled:opacity-50"
                      >
                        <Pencil className="w-3.5 h-3.5 shrink-0" />
                        Edit
                      </button>
                      <button
                        type="button"
                        disabled={targetBusy}
                        onClick={() => {
                          setOpenActionMenu(null);
                          openResetModal(targetCust, targetAcc);
                        }}
                        className="w-full flex items-center gap-2 px-3 py-2 text-left font-medium text-amber-800 hover:bg-amber-50 disabled:opacity-50"
                      >
                        <KeyRound className="w-3.5 h-3.5 shrink-0" />
                        Reset
                      </button>
                    </>
                  )}

                  <div className="my-1 border-t border-slate-100" />
                  <button
                    type="button"
                    disabled={targetBusy}
                    onClick={() => {
                      setOpenActionMenu(null);
                      setDeleteTarget({ cust: targetCust || null, acc: targetAcc });
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 text-left font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    Hapus
                  </button>
                </div>
              );
            })()}

            {/* Integrated ACS TR-069 Panel inside Pelanggan PPPoE */}
            {selectedAccount && (
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-200">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-sky-700">
                      ACS TR-069 Terintegrasi
                    </div>
                    <h3 className="text-base font-semibold text-slate-900 mt-0.5">
                      {selectedAccount.customerName}
                    </h3>
                    <div className="text-xs font-mono text-slate-500">
                      {selectedAccount.username}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedAcsAccountId(null)}
                    className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
                    aria-label="Tutup panel ACS"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {acsFeedback && (
                  <div className="px-3 py-2 bg-sky-50 border border-sky-200 text-sky-900 text-xs rounded-lg">
                    {acsFeedback}
                  </div>
                )}

                {selectedDevice ? (
                  <>
                    <div className="grid grid-cols-2 gap-2.5 text-xs">
                      <div className="p-3 bg-slate-50 rounded-lg">
                        <div className="text-slate-500">Serial ONT</div>
                        <div className="font-mono font-semibold text-slate-900 mt-0.5">
                          {selectedDevice.serialNumber}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {selectedDevice.manufacturer} {selectedDevice.model}
                        </div>
                      </div>
                      <div className="p-3 bg-slate-50 rounded-lg">
                        <div className="text-slate-500">Redaman Rx / Tx</div>
                        <div
                          className={`font-mono font-semibold mt-0.5 tabular-nums ${
                            getOpticalQuality(selectedDevice.rxPowerDbm).toneClass
                          }`}
                        >
                          {selectedDevice.rxPowerDbm.toFixed(1)} / {selectedDevice.txPowerDbm.toFixed(1)} dBm
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {getOpticalQuality(selectedDevice.rxPowerDbm).label}
                        </div>
                      </div>
                      <div className="p-3 bg-slate-50 rounded-lg">
                        <div className="text-slate-500">Klien Wi-Fi &amp; Suhu</div>
                        <div className="font-mono font-semibold text-slate-900 mt-0.5 tabular-nums">
                          {selectedDevice.wifiClients} unit · {selectedDevice.temperatureC}°C
                        </div>
                      </div>
                      <div className="p-3 bg-slate-50 rounded-lg">
                        <div className="text-slate-500">Uptime ONT</div>
                        <div className="font-mono font-semibold text-slate-900 mt-0.5 tabular-nums">
                          {formatUptime(selectedDevice.uptimeSeconds)}
                        </div>
                      </div>
                    </div>

                    <div className="text-xs text-slate-500 flex items-center gap-1.5">
                      <Activity className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="truncate">Log ACS: {selectedDevice.lastCommand}</span>
                    </div>

                    <form
                      onSubmit={(e) => void handleAcsSaveSsid(e)}
                      className="space-y-2 pt-2 border-t border-slate-200"
                    >
                      <label className="block text-xs font-medium text-slate-700">
                        Ubah SSID &amp; Sandi Wi-Fi Remote (TR-069)
                      </label>
                      <div className="space-y-2">
                        <div className="relative">
                          <Wifi className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={acsSsidInput}
                            onChange={(e) => setAcsSsidInput(e.target.value)}
                            maxLength={64}
                            placeholder="Nama Wi-Fi (SSID)"
                            className="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30"
                          />
                        </div>
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={acsWifiPassInput}
                            onChange={(e) => setAcsWifiPassInput(e.target.value)}
                            maxLength={63}
                            placeholder="Sandi Wi-Fi baru (opsional, min 8 kar)"
                            className="flex-1 px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30"
                          />
                          <button
                            type="submit"
                            disabled={acsBusy}
                            className="px-3 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-50 whitespace-nowrap shrink-0"
                          >
                            Simpan
                          </button>
                        </div>
                      </div>
                    </form>

                    <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200">
                      <button
                        type="button"
                        disabled={acsBusy}
                        onClick={() => void handleAcsSync(selectedDevice)}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        Sync TR-069
                      </button>
                      <button
                        type="button"
                        disabled={acsBusy}
                        onClick={() => void handleAcsReboot(selectedDevice)}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 rounded-lg transition-colors whitespace-nowrap"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Reboot ONT
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="p-4 bg-slate-50 rounded-lg text-xs text-slate-600 space-y-1">
                    <div className="font-semibold text-slate-800">ONT Belum Tertaut ke ACS</div>
                    <p>
                      Pelanggan ini belum memiliki perangkat ONT di database ACS. Lakukan provisioning ONT dari menu ACS TR-069 dengan username PPPoE yang sama.
                    </p>
                  </div>
                )}

                <div className="pt-2 border-t border-slate-200 flex items-center justify-between gap-2">
                  <div className="text-xs text-slate-500">
                    Billing:{' '}
                    <span className="font-semibold uppercase text-slate-800">
                      {selectedCustomer?.billingStatus.replace('_', ' ') || selectedAccount.status}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={busyId === selectedAccount.id}
                    onClick={() =>
                      void handleToggleStatus(
                        selectedAccount,
                        selectedAccount.status === 'isolir' ? 'aktif' : 'isolir'
                      )
                    }
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap ${
                      selectedAccount.status === 'isolir'
                        ? 'text-emerald-800 bg-emerald-50 hover:bg-emerald-100'
                        : 'text-red-800 bg-red-50 hover:bg-red-100'
                    }`}
                  >
                    <ShieldAlert className="w-3.5 h-3.5" />
                    {selectedAccount.status === 'isolir'
                      ? 'Aktifkan PPPoE & ONT'
                      : 'Isolir PPPoE & ONT'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {/* Create PPPoE Customer Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-4xl w-full max-h-[94vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 shrink-0">
              <h3 className="text-base font-semibold text-slate-900">
                Tambah Pelanggan PPPoE
              </h3>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-md"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleCreateSubmit(e)}
              className="p-5 space-y-4 overflow-y-auto flex-1 min-h-0"
            >
              {/* Mode Switch: Pelanggan Baru vs Pelanggan Lama */}
              {customers.length > 0 && (
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
                  <button
                    type="button"
                    onClick={() => handleSwitchCreateMode('new')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                      createMode === 'new'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <UserPlus className="w-3.5 h-3.5 text-sky-600" />
                    Pelanggan Baru
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSwitchCreateMode('existing')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                      createMode === 'existing'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Users className="w-3.5 h-3.5 text-sky-600" />
                    Tautkan Pelanggan Lama
                  </button>
                </div>
              )}

              {createMode === 'existing' && customers.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Pilih Pelanggan Terdaftar
                  </label>
                  <select
                    value={selectedCustomerId}
                    onChange={(e) => {
                      const nextCust = customers.find((c) => c.id === e.target.value);
                      applyExistingCustomerToForm(nextCust, usernameSuffix);
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.customerCode} — {c.fullName} ({c.phone || 'Tanpa WA'})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {createError && (
                <div className="px-3 py-2 bg-red-50 border border-red-200 text-red-700 text-xs rounded-lg">
                  {createError}
                </div>
              )}

              {/* Section 1: Nama & No WA */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Nama Pelanggan <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={custName}
                    onChange={(e) => {
                      const nextName = e.target.value;
                      setCustName(nextName);
                      if (createMode === 'new' && !usernameTouched) {
                        setUsername(makeUsernameSlug(nextName, usernameSuffix));
                      }
                    }}
                    placeholder="Contoh: Budi Santoso"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    No. WhatsApp <span className="text-red-500">*</span>
                  </label>
                  <div className="relative">
                    <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="tel"
                      required
                      maxLength={32}
                      value={custPhone}
                      onChange={(e) => setCustPhone(e.target.value)}
                      placeholder="081234567890"
                      className="w-full pl-9 pr-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500"
                    />
                  </div>
                </div>
              </div>

              {/* Section 2: Sambungkan ke ODP */}
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                    <Network className="w-4 h-4 text-sky-600" />
                    Tersambung ke ODP / Tiang Distribusi
                  </div>
                  {selectedOdpNode && (() => {
                    const excludeId = createMode === 'existing' ? selectedCustomerId : undefined;
                    const avail = getOdpPortAvailability(selectedOdpNode, customers, excludeId);
                    return (
                      <span className="text-[11px] font-mono text-slate-600">
                        Tersedia {avail.availableCount}/{avail.totalPorts} port
                        {custOdpPortNumber ? ` · Port #${custOdpPortNumber}` : ''}
                      </span>
                    );
                  })()}
                </div>

                <div className="space-y-3">
                  <CascadingOdpSelector
                    nodes={nodes}
                    customers={customers}
                    selectedOdpId={custOdpId}
                    onSelectOdp={handleSelectOdp}
                    excludeCustomerId={createMode === 'existing' ? selectedCustomerId : undefined}
                    allowedTypes={['ODP', 'MC', 'AP', 'ODC']}
                    label="Pilih ODP Tujuan (Pilih OLT → Port PON → ODP)"
                    emptyOptionLabel="— Belum tersambung ke ODP —"
                  />

                  {selectedOdpNode &&
                    (selectedOdpNode.splitterMode === 'ratio' ||
                      selectedOdpNode.splitterMode === 'dual_ratio') && (
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Port Cabang Splitter ODP
                        </label>
                        <select
                          value={custBranch}
                          onChange={(e) => setCustBranch(e.target.value as PortBranchType)}
                          className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                        >
                          {selectedOdpNode.splitterMode === 'dual_ratio' ? (
                            <>
                              <option value="ratio2_tap">
                                Ratio #2 Tap (Drop) · {selectedOdpNode.secondaryRatioSpec || '20:80'}
                              </option>
                              <option value="ratio2_thru">
                                Ratio #2 Thru ({selectedOdpNode.branch2Label || 'Jalur 2'})
                              </option>
                              <option value="ratio1_tap">
                                Ratio #1 Tap ({selectedOdpNode.branch1Label || 'Jalur 1'}) · {selectedOdpNode.splitterSpec || '50:50'}
                              </option>
                              <option value="ratio1_thru">Ratio #1 Thru</option>
                            </>
                          ) : (
                            <>
                              <option value="tap">
                                Port Tap (Drop) · {selectedOdpNode.splitterSpec || '10:90'}
                              </option>
                              <option value="thru">
                                Port Thru ({selectedOdpNode.branch1Label || 'Lanjutan'})
                              </option>
                            </>
                          )}
                        </select>
                      </div>
                    )}
                </div>

                {selectedOdpNode && (
                  <OdpPortSelector
                    odpNode={selectedOdpNode}
                    customers={customers}
                    selectedPort={custOdpPortNumber}
                    onSelectPort={setCustOdpPortNumber}
                    excludeCustomerId={createMode === 'existing' ? selectedCustomerId : undefined}
                    compact
                  />
                )}

                {selectedOdpNode && liveOpticalPreview?.linked && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 text-[11px]">
                    <div className="text-slate-600">
                      <span className="font-semibold text-slate-800">{selectedOdpNode.code}</span>
                      {' · '}
                      {formatSplitterSummary(selectedOdpNode)}
                      {liveOpticalPreview.oltSourceCode && (
                        <>
                          {' · '}
                          <span className="font-mono text-sky-700">
                            {liveOpticalPreview.oltSourceCode}
                            {liveOpticalPreview.oltSourcePort
                              ? ` (${liveOpticalPreview.oltSourcePort})`
                              : ''}
                          </span>
                        </>
                      )}
                    </div>
                    <div className="flex items-center gap-2 font-mono">
                      <span className="text-slate-600">
                        Dropcore ~{liveOpticalPreview.dropLengthMeters} m
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded border font-semibold ${
                          getOpticalSignalGrade(liveOpticalPreview.estimatedRxDbm).badgeClass
                        }`}
                      >
                        Est. Rx {liveOpticalPreview.estimatedRxDbm.toFixed(1)} dBm
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {/* Section 3: Alamat & Pilih dari Peta (opsional / muncul saat klik Pilih dari Peta) */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                    <MapPin className="w-4 h-4 text-emerald-600" />
                    Lokasi &amp; Alamat Pemasangan
                    <span className="font-mono text-[11px] font-normal text-slate-500">
                      ({custLat.toFixed(5)}, {custLng.toFixed(5)})
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {selectedOdpNode && (
                      <button
                        type="button"
                        onClick={() => {
                          setCustLat(Number((selectedOdpNode.lat + 0.00018).toFixed(6)));
                          setCustLng(Number((selectedOdpNode.lng + 0.00018).toFixed(6)));
                        }}
                        className="text-[11px] font-medium text-sky-700 hover:underline"
                      >
                        Arahkan dekat {selectedOdpNode.code}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowCreateMap((prev) => !prev)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                        showCreateMap
                          ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <MapPin className="w-3.5 h-3.5 text-emerald-600" />
                      {showCreateMap ? 'Sembunyikan Peta' : 'Pilih dari Peta'}
                    </button>
                  </div>
                </div>

                {showCreateMap && (
                  <LocationMapPicker
                    lat={custLat}
                    lng={custLng}
                    nodes={nodes}
                    selectedOdpId={custOdpId}
                    onChangeLocation={(nextLat, nextLng, resolvedAddress) => {
                      setCustLat(nextLat);
                      setCustLng(nextLng);
                      if (resolvedAddress) {
                        setCustAddress(resolvedAddress);
                      }
                    }}
                    onSelectOdp={handleSelectOdp}
                  />
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Alamat Lengkap (terisi otomatis dari peta / bisa diedit)
                    </label>
                    <input
                      type="text"
                      maxLength={240}
                      value={custAddress}
                      onChange={(e) => setCustAddress(e.target.value)}
                      placeholder="Klik lokasi di peta atau ketik alamat jalan / nomor rumah"
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      RT / RW
                    </label>
                    <input
                      type="text"
                      maxLength={40}
                      value={custRtRw}
                      onChange={(e) => setCustRtRw(e.target.value)}
                      placeholder="RT 01 / RW 05"
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Latitude
                    </label>
                    <input
                      type="number"
                      step="0.000001"
                      value={custLat}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v)) setCustLat(v);
                      }}
                      className="w-full px-3 py-1.5 text-xs font-mono border border-slate-200 rounded-lg tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Longitude
                    </label>
                    <input
                      type="number"
                      step="0.000001"
                      value={custLng}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v)) setCustLng(v);
                      }}
                      className="w-full px-3 py-1.5 text-xs font-mono border border-slate-200 rounded-lg tabular-nums"
                    />
                  </div>
                </div>
              </div>

              {/* Section 4: Kredensial PPPoE & Paket */}
              <div className="pt-3 border-t border-slate-200 space-y-3">
                <div className="text-xs font-semibold text-slate-800">
                  Kredensial Secret PPPoE &amp; Paket Langganan
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Username PPPoE <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={64}
                      value={username}
                      onChange={(e) => {
                        setUsername(e.target.value);
                        setUsernameTouched(true);
                      }}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Password PPPoE <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={64}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label className="block text-xs font-medium text-slate-700">
                        <span className="inline-flex items-center gap-1">
                          <Server className="w-3.5 h-3.5 text-indigo-600" />
                          Router MikroTik Tujuan
                        </span>
                      </label>
                      {targetRouterId && (
                        <button
                          type="button"
                          onClick={() =>
                            refreshCreateRouterData(targetRouterId, {
                              password: targetRouterPassword.trim() || undefined,
                              saveCredentials: saveTargetRouterCreds,
                              forceLive: true,
                            })
                          }
                          disabled={loadingCreateProfiles}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-700 hover:underline disabled:opacity-60"
                        >
                          <RefreshCw
                            className={`w-3 h-3 ${loadingCreateProfiles ? 'animate-spin' : ''}`}
                          />
                          {loadingCreateProfiles ? 'Memuat...' : 'Muat Profil Router'}
                        </button>
                      )}
                    </div>
                    <select
                      value={targetRouterId}
                      onChange={(e) => {
                        const nextRid = e.target.value;
                        setTargetRouterId(nextRid);
                        setTargetRouterPassword('');
                        const nextRouter = mikrotikRouters.find((r) => r.id === nextRid);
                        const nextScoped = buildUnifiedPlanOptions(
                          filterProfilesForRouter(
                            pppoeProfiles,
                            nextRid || undefined,
                            nextRouter?.name,
                            nextRid ? getCachedRouterProfiles(nextRid) : undefined
                          ),
                          cleanPackages,
                          { strictRouterFilter: Boolean(nextRid) }
                        );
                        setProfile(nextScoped[0]?.profileName || '');
                        setCustPackageId(nextScoped[0]?.packageId || '');
                        refreshCreateRouterData(nextRid);
                      }}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                    >
                      <option value="">— Semua Router Terdaftar —</option>
                      {mikrotikRouters.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name} ({r.host})
                          {savedRouterCredIds.includes(r.id) ? ' · Siap' : ' · Belum ada sandi'}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label className="block text-xs font-medium text-slate-700">
                        Paket / Profil PPPoE <span className="text-red-500">*</span>
                      </label>
                      {selectedCreateRouter && (
                        <span className="text-[11px] text-indigo-700 font-medium">
                          Khusus {selectedCreateRouter.name} ({createModalPlans.length})
                        </span>
                      )}
                    </div>
                    <select
                      value={profile}
                      onChange={(e) => {
                        const nextProf = e.target.value;
                        setProfile(nextProf);
                        const matched = findUnifiedPlanOption(createModalPlans, {
                          profileName: nextProf,
                        });
                        if (matched) setCustPackageId(matched.packageId);
                        if (!targetRouterId) {
                          const matchedProfObj = pppoeProfiles.find(
                            (pf) => pf.name.trim().toLowerCase() === nextProf.trim().toLowerCase()
                          );
                          if (
                            matchedProfObj?.mikrotikRouterId &&
                            routerById[matchedProfObj.mikrotikRouterId]
                          ) {
                            setTargetRouterId(matchedProfObj.mikrotikRouterId);
                            setTargetRouterPassword('');
                            refreshCreateRouterData(matchedProfObj.mikrotikRouterId);
                          }
                        }
                      }}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                    >
                      {createModalPlans.map((plan) => (
                        <option key={plan.profileName} value={plan.profileName}>
                          {plan.label}
                        </option>
                      ))}
                      {createModalPlans.length === 0 && (
                        <option value="">
                          {targetRouterId
                            ? `Belum ada profil PPPoE di ${selectedCreateRouter?.name || 'router ini'}`
                            : 'Belum ada paket / profil PPPoE aktif (tambahkan di Profil PPPoE)'}
                        </option>
                      )}
                    </select>
                  </div>

                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label className="block text-xs font-medium text-slate-700">
                        Alokasi IP Remote (Opsional)
                      </label>
                      {estimatedNextPoolIp && (
                        <button
                          type="button"
                          onClick={() => setIpAddress(estimatedNextPoolIp)}
                          className="text-[11px] font-medium text-sky-700 hover:underline"
                        >
                          Isi {estimatedNextPoolIp}
                        </button>
                      )}
                    </div>
                    <input
                      type="text"
                      maxLength={45}
                      value={ipAddress}
                      onChange={(e) => setIpAddress(e.target.value)}
                      placeholder={
                        selectedCreatePoolName
                          ? `Kosongkan = dari pool ${selectedCreatePoolName}`
                          : 'Kosongkan = ambil otomatis dari IP Pool profil'
                      }
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                    />
                    <p className="mt-1 text-[11px] text-slate-500">
                      {selectedCreatePoolName ? (
                        <>
                          Kosongkan agar otomatis diambilkan dari pool{' '}
                          <span className="font-mono font-medium text-slate-700">
                            {selectedCreatePoolName}
                          </span>
                          {estimatedNextPoolIp ? ` (est. ${estimatedNextPoolIp})` : ''}.
                        </>
                      ) : (
                        'Kosongkan untuk alokasi otomatis dari IP Pool profil PPPoE.'
                      )}
                    </p>
                  </div>
                </div>

                {mikrotikRouters.length > 0 && targetRouterId && !savedRouterCredIds.includes(targetRouterId) && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg space-y-2 text-xs">
                    <div className="font-medium text-amber-900">
                      Password API MikroTik untuk router ini belum tersimpan di server. Isi sekali di sini agar secret langsung tertulis:
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 items-center">
                      <input
                        type="password"
                        value={targetRouterPassword}
                        onChange={(e) => setTargetRouterPassword(e.target.value)}
                        placeholder="Password API RouterOS..."
                        className="w-full px-3 py-1.5 text-xs bg-white border border-amber-300 rounded-lg"
                      />
                      <label className="flex items-center gap-2 text-amber-900 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={saveTargetRouterCreds}
                          onChange={(e) => setSaveTargetRouterCreds(e.target.checked)}
                          className="rounded border-amber-300 text-sky-600"
                        />
                        Simpan sandi aman di server
                      </label>
                    </div>
                  </div>
                )}

                {mikrotikRouters.length > 0 && (
                  <label className="flex items-center gap-2 text-xs text-slate-700 pt-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={syncSecretToMikrotik}
                      onChange={(e) => setSyncSecretToMikrotik(e.target.checked)}
                      className="rounded border-slate-300 text-sky-600"
                    />
                    Langsung tulis PPPoE Secret ke router MikroTik saat menyimpan
                  </label>
                )}

                {createMode === 'new' && (
                  <label className="flex items-center gap-2 text-xs text-slate-700 pt-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={provisionOnt}
                      onChange={(e) => setProvisionOnt(e.target.checked)}
                      className="rounded border-slate-300 text-sky-600"
                    />
                    Sekaligus daftarkan perangkat ONT di menu ACS TR-069 agar langsung tersinkron
                  </label>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 whitespace-nowrap"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="px-4 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-50 whitespace-nowrap"
                >
                  {creating ? 'Menyimpan...' : 'Simpan & Sambungkan ke ODP'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create / Edit PPPoE Profile Modal */}
      {showProfileModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full max-h-[92vh] overflow-y-auto p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                {editingProfile ? `Edit Profil PPPoE: ${editingProfile.name}` : 'Tambah Profil PPPoE'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowProfileModal(false);
                  setEditingProfile(null);
                  setProfError('');
                }}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {profError && (
              <div className="px-3.5 py-2.5 bg-red-50 border border-red-200 text-red-800 text-xs rounded-lg">
                {profError}
              </div>
            )}

            <form onSubmit={(e) => void handleSaveProfile(e)} className="space-y-3.5">
              {mikrotikRouters.length > 0 && (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="block text-xs font-medium text-slate-700">
                      <span className="inline-flex items-center gap-1">
                        <Server className="w-3.5 h-3.5 text-indigo-600" />
                        Router MikroTik Tujuan
                      </span>
                    </label>
                    <button
                      type="button"
                      disabled={loadingIpPools}
                      onClick={() =>
                        void loadPoolsForRouter(profTargetRouterId, profRouterPassword, true)
                      }
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-700 hover:underline disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`w-3 h-3 ${loadingIpPools ? 'animate-spin' : ''}`}
                      />
                      {loadingIpPools ? 'Mengambil Pool...' : 'Ambil Pool'}
                    </button>
                  </div>
                  <select
                    value={profTargetRouterId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setProfTargetRouterId(nextId);
                      setProfRouterPassword('');
                      setProfError('');
                      void loadPoolsForRouter(nextId, undefined, Boolean(editingProfile));
                    }}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="">— Semua Router Terdaftar —</option>
                    {mikrotikRouters.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name} ({r.host}:{r.apiPort})
                        {savedRouterCredIds.includes(r.id) ? ' · Siap' : ' · Belum ada sandi'}
                      </option>
                    ))}
                  </select>

                  {profTargetRouterId && !savedRouterCredIds.includes(profTargetRouterId) && (
                    <div className="space-y-2 pt-1">
                      <div className="text-[11px] text-amber-800">
                        Password API MikroTik untuk router ini belum tersimpan. Isi sekali untuk memuat Pool &amp; menulis profil:
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="password"
                          value={profRouterPassword}
                          onChange={(e) => setProfRouterPassword(e.target.value)}
                          placeholder="Password API RouterOS..."
                          className="flex-1 px-2.5 py-1.5 text-xs bg-white border border-amber-300 rounded-lg"
                        />
                        <button
                          type="button"
                          disabled={loadingIpPools || !profRouterPassword.trim()}
                          onClick={() =>
                            void loadPoolsForRouter(
                              profTargetRouterId,
                              profRouterPassword,
                              Boolean(editingProfile)
                            )
                          }
                          className="px-2.5 py-1.5 text-[11px] font-semibold text-white bg-sky-600 hover:bg-sky-700 disabled:opacity-50 rounded-lg whitespace-nowrap"
                        >
                          Muat Pool
                        </button>
                      </div>
                      <label className="flex items-center gap-2 text-[11px] text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={profSaveCreds}
                          onChange={(e) => setProfSaveCreds(e.target.checked)}
                          className="rounded border-slate-300 text-sky-600"
                        />
                        Simpan sandi aman di server
                      </label>
                    </div>
                  )}

                  {ipPoolsNote && (
                    <div className="text-[11px] text-slate-600">{ipPoolsNote}</div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Nama Profil
                  </label>
                  <input
                    type="text"
                    required
                    value={profName}
                    onChange={(e) => setProfName(e.target.value)}
                    placeholder="30M-Hemat"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Rate Limit (Rx/Tx)
                  </label>
                  <input
                    type="text"
                    required
                    value={profRate}
                    onChange={(e) => setProfRate(e.target.value)}
                    placeholder="30M/30M"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Local Address
                  </label>
                  <input
                    type="text"
                    required
                    value={profLocalAddr}
                    onChange={(e) => setProfLocalAddr(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <label className="block text-xs font-medium text-slate-700">
                      Remote IP Pool
                    </label>
                    <button
                      type="button"
                      onClick={() => setUseManualPool((v) => !v)}
                      className="text-[11px] text-sky-700 hover:underline"
                    >
                      {useManualPool ? 'Pilih dari List Router' : 'Input Manual'}
                    </button>
                  </div>
                  {!useManualPool ? (
                    <select
                      required
                      value={profPool}
                      onChange={(e) => setProfPool(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg bg-white"
                    >
                      {availablePoolsForModal.length === 0 && !profPool && (
                        <option value="">
                          {loadingIpPools
                            ? 'Memuat daftar IP Pool MikroTik...'
                            : '— Belum ada pool terdaftar (klik Ambil Pool) —'}
                        </option>
                      )}
                      {availablePoolsForModal.map((pool) => (
                        <option key={`${pool.id || pool.name}_${pool.name}`} value={pool.name}>
                          {pool.name}
                          {pool.ranges ? ` (${pool.ranges})` : ' (terdaftar di MikroTik)'}
                        </option>
                      ))}
                      {profPool &&
                        !availablePoolsForModal.some(
                          (p) => p.name.toLowerCase() === profPool.trim().toLowerCase()
                        ) && (
                          <option value={profPool}>{profPool} (saat ini)</option>
                        )}
                    </select>
                  ) : (
                    <input
                      type="text"
                      required
                      value={profPool}
                      onChange={(e) => setProfPool(e.target.value)}
                      placeholder="pool-pppoe-home"
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                    />
                  )}
                  {availablePoolsForModal.length > 0 && (
                    <div className="mt-1 text-[11px] text-slate-500">
                      {availablePoolsForModal.length} pool terbaca:{' '}
                      <span className="font-mono text-slate-700">
                        {availablePoolsForModal.map((p) => p.name).join(', ')}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Shared Users
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    required
                    value={profShared}
                    onChange={(e) => setProfShared(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Harga Bulanan (Rp)
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={profPrice}
                    onChange={(e) => setProfPrice(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg tabular-nums"
                  />
                </div>
              </div>

              {mikrotikRouters.length > 0 && (
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={profSyncToMikrotik}
                    onChange={(e) => setProfSyncToMikrotik(e.target.checked)}
                    className="rounded border-slate-300 text-sky-600"
                  />
                  Langsung tulis profil PPPoE ke router MikroTik saat menyimpan
                </label>
              )}

              {editingProfile && (
                <label className="flex items-start gap-2 p-3 bg-sky-50 border border-sky-200 rounded-lg text-xs text-sky-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={profSyncCascade}
                    onChange={(e) => setProfSyncCascade(e.target.checked)}
                    className="mt-0.5 rounded border-sky-300 text-sky-600"
                  />
                  <span>
                    Sinkronkan perubahan otomatis ke semua akun PPPoE terkait, paket tagihan, tarif pelanggan &amp; router MikroTik.
                  </span>
                </label>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowProfileModal(false);
                    setEditingProfile(null);
                    setProfError('');
                  }}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 whitespace-nowrap"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingProfile}
                  className="px-4 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-50 whitespace-nowrap"
                >
                  {savingProfile
                    ? 'Menyimpan...'
                    : editingProfile
                    ? 'Simpan & Sinkronkan'
                    : 'Simpan Profil'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Tarik Profil PPPoE dari MikroTik */}
      {showPullProfilesModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 shrink-0">
              <h3 className="text-base font-semibold text-slate-900">
                Tarik Profil PPPoE dari MikroTik
              </h3>
              <button
                type="button"
                onClick={() => setShowPullProfilesModal(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto text-xs">
              {mikrotikRouters.length === 0 ? (
                <div className="p-4 bg-amber-50 border border-amber-200 text-amber-900 rounded-lg">
                  Belum ada router MikroTik yang terdaftar. Daftarkan router terlebih dahulu di menu <strong>MikroTik</strong>.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Pilih Router MikroTik
                    </label>
                    <select
                      value={pullRouterId}
                      onChange={(e) => setPullRouterId(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                    >
                      {mikrotikRouters.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name} ({r.host}:{r.apiPort})
                          {savedRouterCredIds.includes(r.id) ? ' · Sandi Tersimpan' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Password API MikroTik{' '}
                      {savedRouterCredIds.includes(pullRouterId) ? '(opsional, sudah tersimpan)' : ''}
                    </label>
                    <input
                      type="password"
                      value={pullPassword}
                      onChange={(e) => setPullPassword(e.target.value)}
                      placeholder={
                        savedRouterCredIds.includes(pullRouterId)
                          ? 'Kosongkan untuk pakai sandi tersimpan'
                          : 'Masukkan password API RouterOS'
                      }
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                    />
                  </div>
                  <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2 pt-1">
                    <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={pullSaveCreds}
                        onChange={(e) => setPullSaveCreds(e.target.checked)}
                        className="rounded border-slate-300 text-sky-600"
                      />
                      Simpan sandi aman di server agar perubahan berikutnya sinkron otomatis
                    </label>
                    <button
                      type="button"
                      disabled={pullBusy}
                      onClick={() => void handleFetchProfilesFromMikrotik()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 font-semibold text-white bg-sky-600 hover:bg-sky-700 disabled:opacity-50 rounded-lg"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${pullBusy ? 'animate-spin' : ''}`} />
                      {pullBusy ? 'Menarik...' : 'Tarik Daftar Profil'}
                    </button>
                  </div>
                </div>
              )}

              {pullError && (
                <div className="px-3.5 py-2.5 bg-red-50 border border-red-200 text-red-800 rounded-lg">
                  {pullError}
                </div>
              )}

              {pulledProfilesFetchedOk && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-semibold text-slate-800">
                      Ditemukan {pulledProfiles.length} profil di MikroTik (pilih &amp; sesuaikan harga bulanan):
                    </div>
                    <div className="flex flex-wrap items-center gap-4">
                      <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={syncPulledToPackages}
                          onChange={(e) => setSyncPulledToPackages(e.target.checked)}
                          className="rounded border-slate-300 text-sky-600"
                        />
                        Sinkronkan juga ke Paket Internet
                      </label>
                      <label className="inline-flex items-center gap-1.5 text-red-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={reconcileRemovedProfiles}
                          onChange={(e) => setReconcileRemovedProfiles(e.target.checked)}
                          className="rounded border-slate-300 text-red-600"
                        />
                        Hapus di aplikasi profil &amp; paket yang sudah dihapus di MikroTik router ini
                      </label>
                    </div>
                  </div>
                  {pulledProfiles.length > 0 ? (
                    <div className="border border-slate-200 rounded-lg overflow-x-auto max-h-64 overflow-y-auto">
                      <table className="w-full text-left border-collapse">
                        <thead className="bg-slate-50 border-b border-slate-200 sticky top-0">
                          <tr>
                            <th className="py-2 px-3 w-8"></th>
                            <th className="py-2 px-3">Nama Profil</th>
                            <th className="py-2 px-3">Rate Limit</th>
                            <th className="py-2 px-3">Local / Pool</th>
                            <th className="py-2 px-3">Harga / Bulan (Rp)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {pulledProfiles.map((pf, idx) => (
                            <tr key={`${pf.name}_${idx}`} className="hover:bg-slate-50">
                              <td className="py-2 px-3">
                                <input
                                  type="checkbox"
                                  checked={pf.selected}
                                  onChange={(e) =>
                                    setPulledProfiles((prev) =>
                                      prev.map((item, i) =>
                                        i === idx ? { ...item, selected: e.target.checked } : item
                                      )
                                    )
                                  }
                                  className="rounded border-slate-300 text-sky-600"
                                />
                              </td>
                              <td className="py-2 px-3 font-semibold text-slate-900">{pf.name}</td>
                              <td className="py-2 px-3 font-mono text-sky-700">{pf.rateLimit || '-'}</td>
                              <td className="py-2 px-3 font-mono text-slate-500">
                                {pf.localAddress || '-'} / {pf.remotePool || '-'}
                              </td>
                              <td className="py-2 px-3">
                                <input
                                  type="number"
                                  min={0}
                                  value={pf.monthlyPrice}
                                  onChange={(e) =>
                                    setPulledProfiles((prev) =>
                                      prev.map((item, i) =>
                                        i === idx
                                          ? { ...item, monthlyPrice: Math.max(0, Number(e.target.value) || 0) }
                                          : item
                                      )
                                    )
                                  }
                                  className="w-28 px-2 py-1 font-mono border border-slate-200 rounded bg-white"
                                />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="px-3.5 py-2.5 bg-amber-50 border border-amber-200 text-amber-900 rounded-lg">
                      Router MikroTik ini belum memiliki profil PPPoE custom. Centang opsi hapus di atas lalu klik Sinkronkan untuk membersihkan profil/paket router ini yang sudah dihapus di MikroTik.
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 flex justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowPullProfilesModal(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                Tutup
              </button>
              {pulledProfilesFetchedOk && (
                <button
                  type="button"
                  disabled={
                    pullBusy ||
                    (pulledProfiles.every((p) => !p.selected) && !reconcileRemovedProfiles)
                  }
                  onClick={() => void handleCommitPulledProfiles()}
                  className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg"
                >
                  {pullBusy
                    ? 'Menyimpan...'
                    : `Sinkronkan (${pulledProfiles.filter((p) => p.selected).length} Profil)`}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal: Tarik Data Pelanggan PPPoE dari MikroTik */}
      {showPullSecretsModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-3xl w-full max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 shrink-0">
              <h3 className="text-base font-semibold text-slate-900">
                Tarik Pelanggan PPPoE dari MikroTik
              </h3>
              <button
                type="button"
                onClick={() => setShowPullSecretsModal(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto text-xs">
              {mikrotikRouters.length === 0 ? (
                <div className="p-4 bg-amber-50 border border-amber-200 text-amber-900 rounded-lg">
                  Belum ada router MikroTik yang terdaftar. Daftarkan router terlebih dahulu di menu <strong>MikroTik</strong>.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Pilih Router MikroTik
                    </label>
                    <select
                      value={pullRouterId}
                      onChange={(e) => setPullRouterId(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                    >
                      {mikrotikRouters.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name} ({r.host}:{r.apiPort})
                          {savedRouterCredIds.includes(r.id) ? ' · Sandi Tersimpan' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Password API MikroTik{' '}
                      {savedRouterCredIds.includes(pullRouterId) ? '(opsional, sudah tersimpan)' : ''}
                    </label>
                    <input
                      type="password"
                      value={pullPassword}
                      onChange={(e) => setPullPassword(e.target.value)}
                      placeholder={
                        savedRouterCredIds.includes(pullRouterId)
                          ? 'Kosongkan untuk pakai sandi tersimpan'
                          : 'Masukkan password API RouterOS'
                      }
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                    />
                  </div>
                  <div className="md:col-span-3">
                    <CascadingOdpSelector
                      nodes={nodes}
                      customers={customers}
                      selectedOdpId={pullDefaultOdpId}
                      onSelectOdp={setPullDefaultOdpId}
                      allowedTypes={['ODP', 'MC', 'AP', 'ODC']}
                      label="ODP Default untuk Pelanggan Baru (OLT → Port PON → ODP)"
                      emptyOptionLabel="— Tanpa ODP Default —"
                      compact
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Paket Tagihan Default (jika nama profil belum cocok)
                    </label>
                    <select
                      value={pullDefaultPkgId}
                      onChange={(e) => setPullDefaultPkgId(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                    >
                      {cleanPackages.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({formatRupiah(p.monthlyPrice)})
                        </option>
                      ))}
                      {cleanPackages.length === 0 && (
                        <option value="">Belum ada paket aktif</option>
                      )}
                    </select>
                  </div>
                  <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2 pt-1">
                    <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={pullSaveCreds}
                        onChange={(e) => setPullSaveCreds(e.target.checked)}
                        className="rounded border-slate-300 text-sky-600"
                      />
                      Simpan sandi aman di server untuk sinkronisasi otomatis
                    </label>
                    <button
                      type="button"
                      disabled={pullBusy}
                      onClick={() => void handleFetchSecretsFromMikrotik()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 font-semibold text-white bg-sky-600 hover:bg-sky-700 disabled:opacity-50 rounded-lg"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${pullBusy ? 'animate-spin' : ''}`} />
                      {pullBusy ? 'Menarik...' : 'Tarik Pelanggan PPPoE'}
                    </button>
                  </div>
                </div>
              )}

              {pullError && (
                <div className="px-3.5 py-2.5 bg-red-50 border border-red-200 text-red-800 rounded-lg">
                  {pullError}
                </div>
              )}

              {pulledSecrets.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-800">
                      Ditemukan {pulledSecrets.length} pelanggan PPPoE di MikroTik:
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const allChecked = pulledSecrets.every((s) => s.selected);
                        setPulledSecrets((prev) => prev.map((s) => ({ ...s, selected: !allChecked })));
                      }}
                      className="text-sky-700 hover:underline font-medium"
                    >
                      {pulledSecrets.every((s) => s.selected) ? 'Hapus Semua Pilihan' : 'Pilih Semua'}
                    </button>
                  </div>
                  <div className="border border-slate-200 rounded-lg overflow-x-auto max-h-64 overflow-y-auto">
                    <table className="w-full text-left border-collapse">
                      <thead className="bg-slate-50 border-b border-slate-200 sticky top-0">
                        <tr>
                          <th className="py-2 px-3 w-8"></th>
                          <th className="py-2 px-3">Username / Comment</th>
                          <th className="py-2 px-3">Profil</th>
                          <th className="py-2 px-3">IP &amp; Uptime</th>
                          <th className="py-2 px-3">Status</th>
                          <th className="py-2 px-3">Sinkron</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {pulledSecrets.map((sec, idx) => {
                          const exists = pppoeAccounts.some(
                            (a) => a.username.trim().toLowerCase() === sec.username.trim().toLowerCase()
                          );
                          return (
                            <tr key={`${sec.username}_${idx}`} className="hover:bg-slate-50">
                              <td className="py-2 px-3">
                                <input
                                  type="checkbox"
                                  checked={sec.selected}
                                  onChange={(e) =>
                                    setPulledSecrets((prev) =>
                                      prev.map((item, i) =>
                                        i === idx ? { ...item, selected: e.target.checked } : item
                                      )
                                    )
                                  }
                                  className="rounded border-slate-300 text-sky-600"
                                />
                              </td>
                              <td className="py-2 px-3">
                                <div className="font-mono font-semibold text-slate-900">
                                  {sec.username}
                                </div>
                                {sec.comment && (
                                  <div className="text-[11px] text-slate-500">{sec.comment}</div>
                                )}
                              </td>
                              <td className="py-2 px-3 font-medium text-slate-700">{sec.profile}</td>
                              <td className="py-2 px-3 font-mono text-slate-500">
                                {sec.ipAddress || '-'} · {sec.uptime || '0d'}
                              </td>
                              <td className="py-2 px-3">
                                <span
                                  className={`font-semibold capitalize ${
                                    sec.status === 'aktif'
                                      ? 'text-emerald-700'
                                      : sec.status === 'isolir'
                                      ? 'text-red-700'
                                      : 'text-slate-500'
                                  }`}
                                >
                                  {sec.status}
                                </span>
                              </td>
                              <td className="py-2 px-3">
                                <span
                                  className={`text-[11px] font-medium px-1.5 py-0.5 rounded ${
                                    exists
                                      ? 'bg-sky-50 text-sky-700'
                                      : 'bg-emerald-50 text-emerald-700'
                                  }`}
                                >
                                  {exists ? 'Perbarui' : 'Baru'}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 flex justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowPullSecretsModal(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                Tutup
              </button>
              {pulledSecrets.length > 0 && (
                <button
                  type="button"
                  disabled={pullBusy || pulledSecrets.every((s) => !s.selected)}
                  onClick={() => void handleCommitPulledSecrets()}
                  className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg"
                >
                  {pullBusy
                    ? 'Mengimpor...'
                    : `Impor ${pulledSecrets.filter((s) => s.selected).length} Pelanggan Terpilih`}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Feedback Banner for Customer Reset / Delete / MikroTik Sync */}
      {pppoeFeedback && (
        <div
          className={`fixed bottom-4 right-4 z-40 max-w-md px-4 py-3 text-xs rounded-xl shadow-lg flex flex-col gap-2 border ${
            pppoeFeedbackTone === 'error'
              ? 'bg-red-50 border-red-200 text-red-900'
              : pppoeFeedbackTone === 'warning'
                ? 'bg-amber-50 border-amber-200 text-amber-900'
                : 'bg-emerald-50 border-emerald-200 text-emerald-900'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <span>{pppoeFeedback}</span>
            <button
              type="button"
              onClick={() => {
                setPppoeFeedback(null);
                setPppoeFeedbackWaLink(null);
              }}
              className="opacity-70 hover:opacity-100 shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          {pppoeFeedbackWaLink && (
            <a
              href={pppoeFeedbackWaLink}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 w-fit"
            >
              Kirim ID & Password via WhatsApp Web
            </a>
          )}
        </div>
      )}

      {/* Modal: Reset Akun Pelanggan */}
      {resetTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleConfirmResetAccount(e)}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-slate-900">Reset Akun Pelanggan</h3>
                <p className="text-xs text-slate-500">
                  {resetTarget.cust.fullName} ({resetTarget.cust.customerCode})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs text-slate-700">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-1.5">
                  <div className="font-semibold text-slate-900">
                    Password PPPoE ({resetTarget.acc.username})
                  </div>
                  <input
                    type="text"
                    required
                    maxLength={64}
                    value={resetPassword}
                    onChange={(e) => setResetPassword(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                  />
                </div>
                <div className="p-3 bg-sky-50/70 border border-sky-200 rounded-lg space-y-1.5">
                  <div className="font-semibold text-slate-900">
                    Password / PIN Portal Baru
                  </div>
                  <input
                    type="text"
                    required
                    minLength={4}
                    maxLength={32}
                    value={resetPortalPin}
                    onChange={(e) => setResetPortalPin(e.target.value)}
                    placeholder="Contoh: 482910"
                    className="w-full px-3 py-1.5 text-xs font-mono bg-white border border-sky-300 rounded-md"
                  />
                </div>
              </div>

              <label className="flex items-start gap-2.5 p-3 bg-emerald-50/70 border border-emerald-200 rounded-lg cursor-pointer">
                <input
                  type="checkbox"
                  checked={resetSendWa}
                  onChange={(e) => setResetSendWa(e.target.checked)}
                  disabled={!resetTarget.cust.phone || resetTarget.cust.phone === '-'}
                  className="mt-0.5 rounded border-slate-300 text-emerald-600"
                />
                <span>
                  Kirim ID Pelanggan ({resetTarget.cust.customerCode}) &amp; Password Portal baru ke WhatsApp ({resetTarget.cust.phone || '-'}).
                </span>
              </label>

              <label className="flex items-start gap-2.5 p-3 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer">
                <input
                  type="checkbox"
                  checked={resetPortalBinding}
                  onChange={(e) => setResetPortalBinding(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-sky-600"
                />
                <span>
                  Perbarui PIN login portal pelanggan dan catat pembaruan kredensial akun.
                </span>
              </label>

              <label className="flex items-start gap-2.5 p-3 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer">
                <input
                  type="checkbox"
                  checked={resetOnt}
                  onChange={(e) => setResetOnt(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-sky-600"
                />
                <span>Reset uptime &amp; reboot ONT ACS TR-069 jika tertaut.</span>
              </label>

              <label className="flex items-start gap-2.5 p-3 bg-amber-50/70 border border-amber-200 rounded-lg cursor-pointer">
                <input
                  type="checkbox"
                  checked={resetBillingToUnpaid}
                  onChange={(e) => setResetBillingToUnpaid(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-amber-600"
                />
                <span>Ubah status tagihan menjadi Belum Bayar (buka isolir jika aktif).</span>
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={resettingAccount}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-amber-600 rounded-lg hover:bg-amber-700 disabled:opacity-50"
              >
                <KeyRound className="w-3.5 h-3.5" />
                {resettingAccount ? 'Mereset...' : 'Reset Akun Sekarang'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Konfirmasi Hapus Pelanggan / Akun PPPoE */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="text-base font-semibold text-red-700">
                {deleteTarget.cust ? 'Hapus Pelanggan Permanen' : 'Hapus Akun PPPoE Permanen'}
              </h3>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-900 space-y-1.5">
              {deleteTarget.cust ? (
                <>
                  <div className="font-semibold text-sm">
                    {deleteTarget.cust.fullName} ({deleteTarget.cust.customerCode})
                  </div>
                  <div>
                    PPPoE: <span className="font-mono">{deleteTarget.cust.pppoeUser}</span>
                  </div>
                  <p className="text-red-800 pt-1">
                    Data pelanggan, akun PPPoE, secret MikroTik, dan perangkat ONT ACS terkait akan dihapus permanen.
                  </p>
                </>
              ) : (
                <>
                  <div className="font-semibold text-sm">
                    {deleteTarget.acc.customerName}
                  </div>
                  <div>
                    PPPoE: <span className="font-mono">{deleteTarget.acc.username}</span>
                    {deleteTarget.acc.mikrotikRouterName ? ` · Router ${deleteTarget.acc.mikrotikRouterName}` : ''}
                  </div>
                  <p className="text-red-800 pt-1">
                    Akun PPPoE ini beserta secret di MikroTik dan perangkat ONT terkait (jika ada) akan dihapus permanen.
                  </p>
                </>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deletingCustomer}
                onClick={() => void handleConfirmDeleteCustomer()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {deletingCustomer
                  ? 'Menghapus...'
                  : deleteTarget.cust
                    ? 'Ya, Hapus Pelanggan'
                    : 'Ya, Hapus Akun PPPoE'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Modal: Edit Pelanggan Lengkap */}
      {editCustomerTarget && (
        <EditCustomerModal
          customer={editCustomerTarget.cust}
          customers={customers}
          linkedPppoe={editCustomerTarget.acc}
          linkedDevice={findDeviceForAccount(editCustomerTarget.acc)}
          nodes={nodes}
          packages={packages}
          pppoeProfiles={pppoeProfiles}
          mikrotikRouters={mikrotikRouters}
          onClose={() => setEditCustomerTarget(null)}
          onSaved={(msg) => {
            syncRadiusSafely();
            setPppoeFeedback(msg);
          }}
        />
      )}
    </div>
  );
};
