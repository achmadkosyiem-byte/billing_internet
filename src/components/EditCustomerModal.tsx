import React, { useEffect, useMemo, useState } from 'react';
import { KeyRound, MapPin, Network, Phone, RefreshCw, Server, UserCheck, Wifi, X } from 'lucide-react';
import { updateCustomerProfileFull } from '../services/firestoreService';
import {
  deleteSecretFromRouters,
  fetchMikrotikProfilesForRouter,
  fetchSavedMikrotikRouterIds,
  getCachedRouterProfiles,
  pushSecretChangeToRouters,
  syncHotspotRumahanCustomerToMikrotik,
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
  PulledMikrotikProfileItem,
} from '../types';
import { formatRupiah } from '../utils/format';
import {
  buildUnifiedPlanOptions,
  filterActivePackages,
  filterProfilesForRouter,
  findUnifiedPlanOption,
} from '../utils/packageProfileSync';
import {
  calculateCustomerOpticalBudget,
  formatSplitterSummary,
  getOdpPortAvailability,
  getOpticalSignalGrade,
  pickFirstAvailableOdpPort,
} from '../utils/fiberOptics';
import { LocationMapPicker } from './LocationMapPicker';
import { OdpPortSelector } from './OdpPortSelector';
import { CascadingOdpSelector } from './CascadingOdpSelector';

interface EditCustomerModalProps {
  customer: Customer;
  customers?: Customer[];
  linkedPppoe?: PppoeAccount | null;
  linkedDevice?: AcsDevice | null;
  nodes: NetworkNode[];
  packages: InternetPackage[];
  pppoeProfiles: PppoeProfile[];
  mikrotikRouters?: MikrotikRouter[];
  onClose: () => void;
  onSaved: (summaryMessage: string) => void;
}

export const EditCustomerModal: React.FC<EditCustomerModalProps> = ({
  customer,
  customers = [],
  linkedPppoe = null,
  linkedDevice = null,
  nodes,
  packages,
  pppoeProfiles,
  mikrotikRouters = [],
  onClose,
  onSaved,
}) => {
  const [fullName, setFullName] = useState(customer.fullName);
  const [phone, setPhone] = useState(customer.phone || '');
  const [address, setAddress] = useState(customer.address || '');
  const [rtRw, setRtRw] = useState(customer.rtRw || 'RT 01 / RW 05');
  const [lat, setLat] = useState(customer.lat || -6.2312);
  const [lng, setLng] = useState(customer.lng || 106.8535);
  const [odpId, setOdpId] = useState(customer.odpId || '');
  const [odpPortNumber, setOdpPortNumber] = useState<number | undefined>(() => {
    if (customer.odpPortNumber) return customer.odpPortNumber;
    const initNode = customer.odpId ? nodes.find((n) => n.id === customer.odpId) : undefined;
    return pickFirstAvailableOdpPort(initNode, customers, customer.id);
  });
  const [branch, setBranch] = useState<PortBranchType>(customer.customerBranch || 'tap');

  const unifiedPlans = useMemo(
    () => buildUnifiedPlanOptions(pppoeProfiles, packages),
    [pppoeProfiles, packages]
  );

  const initialPlan = useMemo(
    () =>
      findUnifiedPlanOption(buildUnifiedPlanOptions(pppoeProfiles, packages), {
        profileName: linkedPppoe?.profile,
        packageId: customer.packageId,
        packageName: customer.packageName,
      }),
    [pppoeProfiles, packages, linkedPppoe?.profile, customer.packageId, customer.packageName]
  );

  const [packageId, setPackageId] = useState(
    customer.packageId || initialPlan?.packageId || packages[0]?.id || ''
  );
  const [monthlyFee, setMonthlyFee] = useState(customer.monthlyFee);
  const [dueDay, setDueDay] = useState(customer.dueDay || 10);
  const [billingStatus, setBillingStatus] = useState<BillingStatus>(customer.billingStatus);

  const isHotspotRumahan = customer.serviceType === 'hotspot_rumahan';
  const previousPppoeUser = isHotspotRumahan
    ? customer.hotspotUsername || customer.pppoeUser || ''
    : linkedPppoe?.username || customer.pppoeUser || '';
  const previousRouterId = customer.mikrotikRouterId || linkedPppoe?.mikrotikRouterId || '';
  const [pppoeUser, setPppoeUser] = useState(previousPppoeUser);
  const [pppoePassword, setPppoePassword] = useState(
    isHotspotRumahan ? customer.hotspotPassword || '' : linkedPppoe?.password || ''
  );
  const [pppoeIpAddress, setPppoeIpAddress] = useState(() => {
    const raw = (linkedPppoe?.ipAddress || '').trim();
    if (!raw || raw.startsWith('Pool:') || raw.toLowerCase().startsWith('dinamis')) return '';
    return raw;
  });
  const [pppoeProfile, setPppoeProfile] = useState(() => {
    if (isHotspotRumahan) {
      return customer.hotspotProfileName || customer.packageName || 'Hotspot-Rumahan';
    }
    const existing = linkedPppoe?.profile || '';
    if (existing && !existing.toUpperCase().includes('ISOLIR')) return existing;
    return initialPlan?.profileName || pppoeProfiles[0]?.name || '20M-Home';
  });
  const [mikrotikRouterId, setMikrotikRouterId] = useState(
    previousRouterId || mikrotikRouters[0]?.id || ''
  );
  const [liveRouterProfiles, setLiveRouterProfiles] = useState<PulledMikrotikProfileItem[]>(() =>
    getCachedRouterProfiles(previousRouterId || mikrotikRouters[0]?.id)
  );
  const [loadingProfiles, setLoadingProfiles] = useState(false);
  const [syncMikrotik, setSyncMikrotik] = useState(true);
  const [savedCredIds, setSavedCredIds] = useState<string[]>([]);
  const [routerPassword, setRouterPassword] = useState('');
  const [saveRouterCreds, setSaveRouterCreds] = useState(true);
  const [showEditMap, setShowEditMap] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    void fetchSavedMikrotikRouterIds().then((ids) => {
      if (active) setSavedCredIds(ids);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!mikrotikRouterId) {
      setLiveRouterProfiles([]);
      return;
    }
    setLiveRouterProfiles(getCachedRouterProfiles(mikrotikRouterId));
    const router = mikrotikRouters.find((r) => r.id === mikrotikRouterId);
    if (!router || !savedCredIds.includes(router.id)) return;
    let active = true;
    setLoadingProfiles(true);
    void fetchMikrotikProfilesForRouter(router)
      .then((res) => {
        if (active && res.ok) setLiveRouterProfiles(res.profiles);
      })
      .finally(() => {
        if (active) setLoadingProfiles(false);
      });
    return () => {
      active = false;
    };
  }, [mikrotikRouterId, savedCredIds, mikrotikRouters]);

  const cleanPackages = useMemo(
    () => filterActivePackages(packages, pppoeProfiles),
    [packages, pppoeProfiles]
  );

  const selectedRouterObj = useMemo(
    () => mikrotikRouters.find((r) => r.id === mikrotikRouterId),
    [mikrotikRouters, mikrotikRouterId]
  );

  const routerFilteredProfiles = useMemo(
    () =>
      filterProfilesForRouter(
        pppoeProfiles,
        mikrotikRouterId || undefined,
        selectedRouterObj?.name,
        mikrotikRouterId ? liveRouterProfiles : undefined
      ),
    [pppoeProfiles, mikrotikRouterId, selectedRouterObj?.name, liveRouterProfiles]
  );

  const routerUnifiedPlans = useMemo(
    () =>
      buildUnifiedPlanOptions(routerFilteredProfiles, cleanPackages, {
        strictRouterFilter: Boolean(mikrotikRouterId),
      }),
    [routerFilteredProfiles, cleanPackages, mikrotikRouterId]
  );

  const nodeLookup = useMemo(() => {
    const map: Record<string, NetworkNode> = {};
    nodes.forEach((n) => {
      map[n.id] = n;
    });
    return map;
  }, [nodes]);

  const selectedOdp = odpId ? nodeLookup[odpId] : undefined;

  const liveOpticalPreview = useMemo(() => {
    if (!selectedOdp) return null;
    const draftCustomer: Customer = {
      ...customer,
      fullName: fullName || customer.fullName,
      phone,
      address,
      rtRw,
      lat,
      lng,
      odpId: selectedOdp.id,
      customerBranch: branch,
    };
    return calculateCustomerOpticalBudget(draftCustomer, nodeLookup);
  }, [selectedOdp, customer, fullName, phone, address, rtRw, lat, lng, branch, nodeLookup]);

  const handleSelectOdp = (nextId: string) => {
    setOdpId(nextId);
    const nextNode = nextId ? nodeLookup[nextId] : undefined;
    if (nextNode) {
      setBranch(nextNode.splitterMode === 'dual_ratio' ? 'ratio2_tap' : 'tap');
      if (nextId === customer.odpId && customer.odpPortNumber) {
        setOdpPortNumber(customer.odpPortNumber);
      } else {
        setOdpPortNumber(pickFirstAvailableOdpPort(nextNode, customers, customer.id));
      }
    } else {
      setOdpPortNumber(undefined);
    }
  };

  const handleSelectUnifiedPlan = (nextProfileName: string) => {
    setPppoeProfile(nextProfileName);
    const plan =
      routerUnifiedPlans.find((u) => u.profileName === nextProfileName) ||
      unifiedPlans.find((u) => u.profileName === nextProfileName);
    if (plan) {
      setPackageId(plan.packageId);
      setMonthlyFee(plan.monthlyPrice);
    }
    if (!mikrotikRouterId) {
      const matchedProfile = pppoeProfiles.find(
        (p) => p.name.trim().toLowerCase() === nextProfileName.trim().toLowerCase()
      );
      if (
        matchedProfile?.mikrotikRouterId &&
        mikrotikRouters.some((r) => r.id === matchedProfile.mikrotikRouterId)
      ) {
        setMikrotikRouterId(matchedProfile.mikrotikRouterId);
      }
    }
  };

  const handleRouterChange = (nextRouterId: string) => {
    setMikrotikRouterId(nextRouterId);
    setRouterPassword('');
    const nextRouter = mikrotikRouters.find((r) => r.id === nextRouterId);
    const nextCached = nextRouterId ? getCachedRouterProfiles(nextRouterId) : [];
    const nextScoped = buildUnifiedPlanOptions(
      filterProfilesForRouter(
        pppoeProfiles,
        nextRouterId || undefined,
        nextRouter?.name,
        nextRouterId ? nextCached : undefined
      ),
      cleanPackages,
      { strictRouterFilter: Boolean(nextRouterId) }
    );
    if (nextRouterId) {
      const stillExists = nextScoped.some(
        (p) => p.profileName.trim().toLowerCase() === pppoeProfile.trim().toLowerCase()
      );
      if (!stillExists) {
        if (nextScoped[0]) {
          setPppoeProfile(nextScoped[0].profileName);
          setPackageId(nextScoped[0].packageId);
          setMonthlyFee(nextScoped[0].monthlyPrice);
        } else {
          setPppoeProfile('');
        }
      }
    } else if (!pppoeProfile && nextScoped[0]) {
      setPppoeProfile(nextScoped[0].profileName);
      setPackageId(nextScoped[0].packageId);
      setMonthlyFee(nextScoped[0].monthlyPrice);
    }
  };

  const handleRefreshRouterProfiles = () => {
    if (!selectedRouterObj) return;
    setLoadingProfiles(true);
    void fetchMikrotikProfilesForRouter(
      selectedRouterObj,
      routerPassword.trim()
        ? { password: routerPassword.trim(), saveCredentials: saveRouterCreds }
        : undefined
    )
      .then((res) => {
        if (res.ok) {
          setLiveRouterProfiles(res.profiles);
          if (routerPassword.trim() && saveRouterCreds) {
            setSavedCredIds((prev) =>
              prev.includes(selectedRouterObj.id) ? prev : [...prev, selectedRouterObj.id]
            );
          }
        }
      })
      .finally(() => {
        setLoadingProfiles(false);
      });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (fullName.trim().length < 2) {
      setError('Nama pelanggan wajib diisi (minimal 2 karakter).');
      return;
    }
    if (phone.trim().length < 5) {
      setError('Nomor WhatsApp pelanggan wajib diisi dengan benar.');
      return;
    }

    setSaving(true);
    try {
      const activePlanPool = routerUnifiedPlans.length > 0 ? routerUnifiedPlans : unifiedPlans;
      const selectedPlan =
        activePlanPool.find((u) => u.profileName === pppoeProfile) ||
        findUnifiedPlanOption(activePlanPool, { packageId });
      const selectedPkg = selectedPlan?.pkg || packages.find((p) => p.id === packageId);
      const selectedRouter =
        mikrotikRouters.find((r) => r.id === mikrotikRouterId) ||
        (mikrotikRouters.length === 1 && !mikrotikRouterId ? mikrotikRouters[0] : null);
      const previousOdp = customer.odpId ? nodeLookup[customer.odpId] : null;
      const cleanPppoeUser = pppoeUser.trim() || customer.pppoeUser;
      const chosenNormalProfile = selectedPlan?.profileName || pppoeProfile.trim();
      const nextProfile = billingStatus === 'isolir' ? 'ISOLIR-POOL' : chosenNormalProfile;

      let mkNote = '';
      let mkAssignedIp = '';
      const manualIp = pppoeIpAddress.trim();
      if (syncMikrotik && cleanPppoeUser && mikrotikRouters.length > 0) {
        if (isHotspotRumahan) {
          const mkHs = await syncHotspotRumahanCustomerToMikrotik(mikrotikRouters, {
            action: 'upsert',
            targetRouterId: selectedRouter?.id,
            routerPassword: routerPassword.trim() || undefined,
            saveCredentials: saveRouterCreds,
            username: cleanPppoeUser,
            oldUsername:
              previousPppoeUser && previousPppoeUser !== cleanPppoeUser
                ? previousPppoeUser
                : undefined,
            password: pppoePassword.trim() || customer.hotspotPassword || cleanPppoeUser,
            profileName: customer.hotspotProfileName || chosenNormalProfile || 'default',
            disabled: billingStatus === 'isolir',
            comment: `Hotspot Rumahan · ${fullName.trim()}`,
          });
          if (mkHs.succeeded === 0 && mkHs.errors.length > 0) {
            setError(
              `Gagal menulis user Hotspot ke MikroTik: ${mkHs.errors[0]}. Periksa sandi API / koneksi router, atau hilangkan centang sinkronisasi MikroTik untuk menyimpan lokal saja.`
            );
            return;
          }
          if (mkHs.succeeded > 0) {
            mkNote = selectedRouter
              ? ` · User Hotspot (${selectedRouter.name}) tersinkron`
              : ` · Tersinkron ke ${mkHs.succeeded} router MikroTik`;
          }
        } else {
          const mkPush = await pushSecretChangeToRouters(mikrotikRouters, {
            targetRouterId: selectedRouter?.id,
            routerPassword: routerPassword.trim() || undefined,
            saveCredentials: saveRouterCreds,
            username: cleanPppoeUser,
            oldUsername:
              previousPppoeUser && previousPppoeUser !== cleanPppoeUser
                ? previousPppoeUser
                : undefined,
            password: pppoePassword.trim() || undefined,
            profile: nextProfile,
            rateLimit: billingStatus === 'isolir' ? '64k/64k' : selectedPlan?.rateLimit,
            remoteAddress: manualIp || undefined,
            autoAssignFromPool: !manualIp,
            disabled: billingStatus === 'isolir',
            comment: `${fullName.trim()} (${customer.customerCode})`,
            kickActive:
              billingStatus === 'isolir' ||
              previousPppoeUser !== cleanPppoeUser ||
              (linkedPppoe ? nextProfile !== linkedPppoe.profile : false),
          });
          if (mkPush.succeeded === 0 && mkPush.errors.length > 0) {
            setError(
              `Gagal menulis secret PPPoE ke MikroTik: ${mkPush.errors[0]}. Periksa sandi API / koneksi router, atau hilangkan centang sinkronisasi MikroTik untuk menyimpan lokal saja.`
            );
            return;
          }
          if (mkPush.succeeded > 0) {
            mkAssignedIp = mkPush.assignedIp || '';
            if (routerPassword.trim() && saveRouterCreds && selectedRouter?.id) {
              setSavedCredIds((prev) =>
                prev.includes(selectedRouter.id) ? prev : [...prev, selectedRouter.id]
              );
            }
            if (
              previousRouterId &&
              selectedRouter &&
              previousRouterId !== selectedRouter.id &&
              previousPppoeUser
            ) {
              await deleteSecretFromRouters(mikrotikRouters, {
                username: previousPppoeUser,
                targetRouterId: previousRouterId,
              });
            }
            mkNote = selectedRouter
              ? ` · Secret MikroTik (${selectedRouter.name}) tersinkron`
              : ` · Tersinkron ke ${mkPush.succeeded} router MikroTik`;
          }
        }
      }

      const matchedProfObj =
        routerFilteredProfiles.find(
          (pf) => pf.name.trim().toLowerCase() === chosenNormalProfile.trim().toLowerCase()
        ) ||
        pppoeProfiles.find(
          (pf) => pf.name.trim().toLowerCase() === chosenNormalProfile.trim().toLowerCase()
        );
      const nextIpAddress =
        manualIp ||
        mkAssignedIp ||
        (matchedProfObj?.remotePool ? `Pool: ${matchedProfObj.remotePool}` : undefined);

      await updateCustomerProfileFull({
        customer,
        fullName: fullName.trim(),
        phone: phone.trim(),
        address: address.trim() || `Koordinat ${lat.toFixed(5)}, ${lng.toFixed(5)}`,
        rtRw: rtRw.trim() || 'RT 01 / RW 05',
        lat,
        lng,
        odpNode: selectedOdp || null,
        previousOdpNode: previousOdp,
        odpPortNumber: selectedOdp
          ? odpPortNumber ?? pickFirstAvailableOdpPort(selectedOdp, customers, customer.id)
          : undefined,
        customerBranch: selectedOdp ? branch : undefined,
        packageId: selectedPkg?.id || packageId || customer.packageId,
        packageName: selectedPkg?.name || chosenNormalProfile || customer.packageName,
        monthlyFee,
        dueDay,
        billingStatus,
        pppoeUser: cleanPppoeUser,
        pppoePassword: pppoePassword.trim() || undefined,
        pppoeProfile: nextProfile,
        ipAddress: nextIpAddress,
        mikrotikRouterId: selectedRouter ? selectedRouter.id : '',
        mikrotikRouterName: selectedRouter ? selectedRouter.name : '',
        linkedPppoe,
        linkedDevice,
      });

      const updatedCustomersForRadius = customers.map((c) =>
        c.id === customer.id
          ? {
              ...c,
              fullName: fullName.trim(),
              pppoeUser: cleanPppoeUser,
              billingStatus,
            }
          : c
      );
      const updatedAccountsForRadius = linkedPppoe
        ? [
            {
              ...linkedPppoe,
              username: cleanPppoeUser,
              password: pppoePassword.trim() || linkedPppoe.password,
              profile: nextProfile,
              status:
                billingStatus === 'isolir'
                  ? ('isolir' as const)
                  : linkedPppoe.status === 'isolir'
                    ? ('offline' as const)
                    : linkedPppoe.status,
            },
          ]
        : [];
      void syncUsersToRadiusServer({
        pppoeProfiles,
        pppoeAccounts: updatedAccountsForRadius,
        customers: updatedCustomersForRadius,
      }).catch(() => {});

      const resolvedPort = selectedOdp
        ? odpPortNumber ?? pickFirstAvailableOdpPort(selectedOdp, customers, customer.id)
        : undefined;
      onSaved(
        `Data pelanggan ${fullName.trim()} (${customer.customerCode}) berhasil diperbarui${
          selectedOdp
            ? ` · ODP ${selectedOdp.code}${resolvedPort ? ` (Port #${resolvedPort})` : ''}`
            : ''
        }${mkNote}.`
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan perubahan pelanggan.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3 sm:p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-4xl w-full max-h-[94vh] flex flex-col shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 shrink-0">
          <div>
            <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-sky-600" />
              Edit Data Pelanggan · {customer.customerCode}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Perbarui biodata, nomor WA, koordinat peta, sambungan ODP, tarif tagihan, dan akun PPPoE secara tersinkron.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-5 space-y-4 overflow-y-auto flex-1 min-h-0">
          {error && (
            <div className="px-3 py-2 bg-red-50 border border-red-200 text-red-700 text-xs rounded-lg">
              {error}
            </div>
          )}

          {/* Biodata */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Nama Pelanggan <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                maxLength={120}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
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
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500"
                />
              </div>
            </div>
          </div>

          {/* Koneksi ODP */}
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                <Network className="w-4 h-4 text-sky-600" />
                Sambungan ODP / Tiang Distribusi
              </div>
              {selectedOdp && (() => {
                const avail = getOdpPortAvailability(selectedOdp, customers, customer.id);
                return (
                  <span className="text-[11px] font-mono text-slate-600">
                    Tersedia {avail.availableCount}/{avail.totalPorts} port
                    {odpPortNumber ? ` · Port #${odpPortNumber}` : ''}
                  </span>
                );
              })()}
            </div>

            <div className="space-y-3">
              <CascadingOdpSelector
                nodes={nodes}
                customers={customers}
                selectedOdpId={odpId}
                onSelectOdp={handleSelectOdp}
                excludeCustomerId={customer.id}
                allowedTypes={['ODP', 'MC', 'AP', 'ODC']}
                label="Pilih ODP Tujuan (Pilih OLT → Port PON → ODP)"
                emptyOptionLabel="— Belum tersambung ke ODP —"
              />

              {selectedOdp &&
                (selectedOdp.splitterMode === 'ratio' ||
                  selectedOdp.splitterMode === 'dual_ratio') && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Cabang Splitter ODP
                    </label>
                    <select
                      value={branch}
                      onChange={(e) => setBranch(e.target.value as PortBranchType)}
                      className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                    >
                      {selectedOdp.splitterMode === 'dual_ratio' ? (
                        <>
                          <option value="ratio2_tap">
                            Ratio #2 Tap (Drop) · {selectedOdp.secondaryRatioSpec || '20:80'}
                          </option>
                          <option value="ratio2_thru">
                            Ratio #2 Thru ({selectedOdp.branch2Label || 'Jalur 2'})
                          </option>
                          <option value="ratio1_tap">
                            Ratio #1 Tap ({selectedOdp.branch1Label || 'Jalur 1'}) ·{' '}
                            {selectedOdp.splitterSpec || '50:50'}
                          </option>
                          <option value="ratio1_thru">Ratio #1 Thru</option>
                        </>
                      ) : (
                        <>
                          <option value="tap">
                            Port Tap (Drop) · {selectedOdp.splitterSpec || '10:90'}
                          </option>
                          <option value="thru">
                            Port Thru ({selectedOdp.branch1Label || 'Lanjutan'})
                          </option>
                        </>
                      )}
                    </select>
                  </div>
                )}
            </div>

            {selectedOdp && (
              <OdpPortSelector
                odpNode={selectedOdp}
                customers={customers}
                selectedPort={odpPortNumber}
                onSelectPort={setOdpPortNumber}
                excludeCustomerId={customer.id}
                compact
              />
            )}

            {selectedOdp && liveOpticalPreview?.linked && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 text-[11px]">
                <div className="text-slate-600">
                  <span className="font-semibold text-slate-800">{selectedOdp.code}</span>
                  {' · '}
                  {formatSplitterSummary(selectedOdp)}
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

          {/* Alamat & Peta (tampil saat klik Pilih dari Peta) */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                <MapPin className="w-4 h-4 text-emerald-600" />
                Lokasi Peta &amp; Alamat Rumah
                <span className="font-mono text-[11px] font-normal text-slate-500">
                  ({lat.toFixed(5)}, {lng.toFixed(5)})
                </span>
              </div>
              <div className="flex items-center gap-2">
                {selectedOdp && (
                  <button
                    type="button"
                    onClick={() => {
                      setLat(Number((selectedOdp.lat + 0.00018).toFixed(6)));
                      setLng(Number((selectedOdp.lng + 0.00018).toFixed(6)));
                    }}
                    className="text-[11px] font-medium text-sky-700 hover:underline"
                  >
                    Arahkan dekat {selectedOdp.code}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowEditMap((prev) => !prev)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                    showEditMap
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <MapPin className="w-3.5 h-3.5 text-emerald-600" />
                  {showEditMap ? 'Sembunyikan Peta' : 'Pilih dari Peta'}
                </button>
              </div>
            </div>

            {showEditMap && (
              <LocationMapPicker
                lat={lat}
                lng={lng}
                nodes={nodes}
                selectedOdpId={odpId}
                onChangeLocation={(nextLat, nextLng, resolvedAddress) => {
                  setLat(nextLat);
                  setLng(nextLng);
                  if (resolvedAddress) {
                    setAddress(resolvedAddress);
                  }
                }}
                onSelectOdp={handleSelectOdp}
              />
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Alamat Lengkap
                </label>
                <input
                  type="text"
                  maxLength={240}
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">RT / RW</label>
                <input
                  type="text"
                  maxLength={40}
                  value={rtRw}
                  onChange={(e) => setRtRw(e.target.value)}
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
                  value={lat}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v)) setLat(v);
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
                  value={lng}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v)) setLng(v);
                  }}
                  className="w-full px-3 py-1.5 text-xs font-mono border border-slate-200 rounded-lg tabular-nums"
                />
              </div>
            </div>
          </div>

          {/* Paket, Tagihan & PPPoE */}
          <div className="pt-3 border-t border-slate-200 space-y-3">
            <div className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
              <Wifi className="w-4 h-4 text-sky-600" />
              {isHotspotRumahan
                ? 'Paket Langganan, Tagihan & Hotspot Bulanan'
                : 'Paket Langganan, Tagihan & PPPoE'}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-xs font-medium text-slate-700">
                    <span className="inline-flex items-center gap-1">
                      <Server className="w-3.5 h-3.5 text-indigo-600" />
                      Router MikroTik Terdaftar
                    </span>
                  </label>
                  {mikrotikRouterId && (
                    <button
                      type="button"
                      onClick={handleRefreshRouterProfiles}
                      disabled={loadingProfiles}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-700 hover:underline disabled:opacity-60"
                    >
                      <RefreshCw className={`w-3 h-3 ${loadingProfiles ? 'animate-spin' : ''}`} />
                      {loadingProfiles ? 'Memuat...' : 'Muat Profil'}
                    </button>
                  )}
                </div>
                <select
                  value={mikrotikRouterId}
                  onChange={(e) => handleRouterChange(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                >
                  <option value="">— Semua Router / Belum Ditautkan —</option>
                  {mikrotikRouters.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} ({r.host})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-xs font-medium text-slate-700">
                    Paket / Profil PPPoE
                  </label>
                  {selectedRouterObj && (
                    <span className="text-[11px] text-indigo-700 font-medium">
                      {selectedRouterObj.name} ({routerUnifiedPlans.length})
                    </span>
                  )}
                </div>
                <select
                  value={pppoeProfile}
                  onChange={(e) => handleSelectUnifiedPlan(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                >
                  {routerUnifiedPlans.map((u) => (
                    <option key={u.profileName} value={u.profileName}>
                      {u.label}
                    </option>
                  ))}
                  {(!mikrotikRouterId || mikrotikRouterId === previousRouterId) &&
                    !routerUnifiedPlans.some((u) => u.profileName === pppoeProfile) &&
                    pppoeProfile && (
                      <option value={pppoeProfile}>
                        {pppoeProfile} — {formatRupiah(monthlyFee)}/bln
                      </option>
                    )}
                  {mikrotikRouterId &&
                    routerUnifiedPlans.length === 0 &&
                    (mikrotikRouterId !== previousRouterId || !pppoeProfile) && (
                      <option value="">
                        Belum ada profil PPPoE di {selectedRouterObj?.name || 'router ini'}
                      </option>
                    )}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Status Tagihan
                </label>
                <select
                  value={billingStatus}
                  onChange={(e) => setBillingStatus(e.target.value as BillingStatus)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                >
                  <option value="lunas">Lunas</option>
                  <option value="belum_bayar">Belum Bayar</option>
                  <option value="isolir">Terisolir</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Tarif Bulanan (Rp)
                </label>
                <input
                  type="number"
                  min={0}
                  required
                  value={monthlyFee}
                  onChange={(e) => setMonthlyFee(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Tanggal Jatuh Tempo (1–31)
                </label>
                <input
                  type="number"
                  min={1}
                  max={31}
                  required
                  value={dueDay}
                  onChange={(e) => setDueDay(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {isHotspotRumahan ? 'Username Hotspot' : 'Username PPPoE'}
                </label>
                <input
                  type="text"
                  maxLength={64}
                  value={pppoeUser}
                  onChange={(e) => setPppoeUser(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {isHotspotRumahan ? 'Password Hotspot' : 'Password PPPoE'}
                </label>
                <input
                  type="text"
                  maxLength={64}
                  value={pppoePassword}
                  onChange={(e) => setPppoePassword(e.target.value)}
                  placeholder="Kosongkan jika tetap"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Alokasi IP Remote (Opsional)
                </label>
                <input
                  type="text"
                  maxLength={45}
                  value={pppoeIpAddress}
                  onChange={(e) => setPppoeIpAddress(e.target.value)}
                  placeholder="Kosongkan = ambil dari IP Pool profil"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-700 pt-1 cursor-pointer">
              <input
                type="checkbox"
                checked={syncMikrotik}
                onChange={(e) => setSyncMikrotik(e.target.checked)}
                className="rounded border-slate-300 text-sky-600"
              />
              Sinkronkan perubahan (termasuk pindah router / hapus username lama) ke MikroTik
            </label>

            {syncMikrotik && mikrotikRouterId && !savedCredIds.includes(mikrotikRouterId) && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-medium text-amber-800">
                  <KeyRound className="w-3.5 h-3.5 shrink-0" />
                  Sandi API router ini belum tersimpan di server. Masukkan sandi agar secret bisa ditulis:
                </div>
                <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
                  <input
                    type="password"
                    maxLength={128}
                    value={routerPassword}
                    onChange={(e) => setRouterPassword(e.target.value)}
                    placeholder="Password API MikroTik..."
                    className="flex-1 px-3 py-1.5 text-xs font-mono border border-amber-300 bg-white rounded-lg"
                  />
                  <label className="flex items-center gap-1.5 text-[11px] text-amber-900 cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={saveRouterCreds}
                      onChange={(e) => setSaveRouterCreds(e.target.checked)}
                      className="rounded border-amber-300 text-amber-600"
                    />
                    Simpan ke server
                  </label>
                </div>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 whitespace-nowrap"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-50 whitespace-nowrap"
            >
              {saving ? 'Menyimpan...' : 'Simpan Perubahan Pelanggan'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
