import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, CheckCircle2, MapPin, Network, Phone, Plus, X } from 'lucide-react';
import type {
  ActiveModule,
  Customer,
  InternetPackage,
  MikrotikRouter,
  NetworkNode,
  PortBranchType,
  PppoeProfile,
  PulledMikrotikProfileItem,
  SalesLead,
  SalesStage,
} from '../types';
import {
  convertSalesLeadToCustomer,
  createSalesLead,
  updateSalesLeadStage,
} from '../services/firestoreService';
import {
  fetchMikrotikProfilesForRouter,
  fetchSavedMikrotikRouterIds,
  getCachedRouterProfiles,
  pushSecretChangeToRouters,
  syncUsersToRadiusServer,
} from '../services/syncOrchestrator';
import { formatRupiah } from '../utils/format';
import { getOdpPortAvailability, pickFirstAvailableOdpPort } from '../utils/fiberOptics';
import {
  buildUnifiedPlanOptions,
  filterActivePackages,
  filterProfilesForRouter,
  findUnifiedPlanOption,
} from '../utils/packageProfileSync';
import { LocationMapPicker } from './LocationMapPicker';
import { OdpPortSelector } from './OdpPortSelector';

interface SalesViewProps {
  uid: string;
  cashierName: string;
  salesRepDefault: string;
  salesLeads: SalesLead[];
  customers?: Customer[];
  packages: InternetPackage[];
  nodes: NetworkNode[];
  pppoeProfiles: PppoeProfile[];
  mikrotikRouters?: MikrotikRouter[];
  onNavigate?: (mod: ActiveModule) => void;
}

const STAGE_NEXT: Partial<Record<SalesStage, SalesStage>> = {
  prospek: 'survey',
  survey: 'instalasi',
  instalasi: 'aktif',
};

const STAGE_LABELS: Record<SalesStage, string> = {
  prospek: 'Prospek',
  survey: 'Survey ODP',
  instalasi: 'Instalasi Fiber',
  aktif: 'Aktif / Closing',
  batal: 'Batal',
};

export const SalesView: React.FC<SalesViewProps> = ({
  uid,
  cashierName,
  salesRepDefault,
  salesLeads,
  customers = [],
  packages,
  nodes,
  pppoeProfiles,
  mikrotikRouters = [],
  onNavigate,
}) => {
  const [stageFilter, setStageFilter] = useState<'all' | SalesStage>('all');
  const [showAdd, setShowAdd] = useState(false);
  const [prospectName, setProspectName] = useState('');
  const [area, setArea] = useState('RT 01 / RW 05');
  const [pkgId, setPkgId] = useState('');
  const [repName, setRepName] = useState(salesRepDefault);
  const [notes, setNotes] = useState('');
  const [leadLat, setLeadLat] = useState(-6.2312);
  const [leadLng, setLeadLng] = useState(106.8535);
  const [showAddMap, setShowAddMap] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Conversion modal: Instalasi -> Aktif (creates Customer + PPPoE + ACS ONT + ODP link + optional Commission)
  const [convertTarget, setConvertTarget] = useState<SalesLead | null>(null);
  const [convPhone, setConvPhone] = useState('');
  const [convAddress, setConvAddress] = useState('');
  const [convRtRw, setConvRtRw] = useState('RT 01 / RW 05');
  const [convLat, setConvLat] = useState(-6.2312);
  const [convLng, setConvLng] = useState(106.8535);
  const [convOdpId, setConvOdpId] = useState('');
  const [convOdpPortNumber, setConvOdpPortNumber] = useState<number | undefined>(undefined);
  const [convBranch, setConvBranch] = useState<PortBranchType>('tap');
  const [convUsername, setConvUsername] = useState('');
  const [convPassword, setConvPassword] = useState('');
  const [convProfile, setConvProfile] = useState('');
  const [convRouterId, setConvRouterId] = useState(mikrotikRouters[0]?.id || '');
  const [convLiveProfiles, setConvLiveProfiles] = useState<PulledMikrotikProfileItem[]>([]);
  const [convProvisionOnt, setConvProvisionOnt] = useState(true);
  const [convRecordCommission, setConvRecordCommission] = useState(true);
  const [showConvertMap, setShowConvertMap] = useState(false);

  const cleanPackagesForPlans = useMemo(
    () => filterActivePackages(packages, pppoeProfiles),
    [packages, pppoeProfiles]
  );

  const unifiedPlans = useMemo(
    () => buildUnifiedPlanOptions(pppoeProfiles, packages),
    [pppoeProfiles, packages]
  );

  const selectedConvRouter = useMemo(
    () => mikrotikRouters.find((r) => r.id === convRouterId),
    [mikrotikRouters, convRouterId]
  );

  const convRouterProfiles = useMemo(
    () =>
      filterProfilesForRouter(
        pppoeProfiles,
        convRouterId || undefined,
        selectedConvRouter?.name,
        convRouterId ? convLiveProfiles : undefined
      ),
    [pppoeProfiles, convRouterId, selectedConvRouter?.name, convLiveProfiles]
  );

  const convModalPlans = useMemo(
    () =>
      buildUnifiedPlanOptions(convRouterProfiles, cleanPackagesForPlans, {
        strictRouterFilter: Boolean(convRouterId),
      }),
    [convRouterProfiles, cleanPackagesForPlans, convRouterId]
  );

  useEffect(() => {
    if (!convertTarget || !convRouterId) {
      if (!convRouterId) setConvLiveProfiles([]);
      return;
    }
    setConvLiveProfiles(getCachedRouterProfiles(convRouterId));
    const router = mikrotikRouters.find((r) => r.id === convRouterId);
    if (!router) return;
    let active = true;
    void fetchSavedMikrotikRouterIds().then((ids) => {
      if (!active || !ids.includes(router.id)) return;
      void fetchMikrotikProfilesForRouter(router).then((res) => {
        if (active && res.ok) setConvLiveProfiles(res.profiles);
      });
    });
    return () => {
      active = false;
    };
  }, [convertTarget, convRouterId, mikrotikRouters]);

  useEffect(() => {
    if (!convertTarget) return;
    if (convModalPlans.length === 0) {
      if (convRouterId && convProfile) setConvProfile('');
      return;
    }
    const stillValid = convModalPlans.some(
      (u) => u.profileName.trim().toLowerCase() === convProfile.trim().toLowerCase()
    );
    if (!stillValid) {
      setConvProfile(convModalPlans[0].profileName);
    }
  }, [convertTarget, convRouterId, convModalPlans, convProfile]);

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

  const filtered = useMemo(() => {
    if (stageFilter === 'all') return salesLeads;
    return salesLeads.filter((l) => l.stage === stageFilter);
  }, [salesLeads, stageFilter]);

  const activeLeads = salesLeads.filter((l) => l.stage === 'aktif');
  const pipelineValue = salesLeads
    .filter((l) => l.stage !== 'batal')
    .reduce((acc, l) => acc + l.estimatedFee, 0);
  const earnedBonus = activeLeads.reduce((acc, l) => acc + l.commissionAmount, 0);

  const cleanPackages = useMemo(
    () => filterActivePackages(packages, pppoeProfiles),
    [packages, pppoeProfiles]
  );

  const openAddModal = () => {
    const defaultOdp = odpCandidates[0];
    setPkgId(unifiedPlans[0]?.profileName || cleanPackages[0]?.id || '');
    setLeadLat(defaultOdp ? Number((defaultOdp.lat + 0.0002).toFixed(6)) : -6.2312);
    setLeadLng(defaultOdp ? Number((defaultOdp.lng + 0.0002).toFixed(6)) : 106.8535);
    setShowAddMap(false);
    setShowAdd(true);
  };

  const handleAddLead = async (e: React.FormEvent) => {
    e.preventDefault();
    const selectedPlan =
      unifiedPlans.find((u) => u.profileName === pkgId || u.packageId === pkgId) || unifiedPlans[0];
    const pkg =
      selectedPlan?.pkg || cleanPackages.find((p) => p.id === (pkgId || cleanPackages[0]?.id));
    if (!pkg || !prospectName.trim()) return;
    setBusy(true);
    try {
      await createSalesLead(uid, {
        prospectName: prospectName.trim(),
        area: area.trim() || 'RW 05',
        packageId: pkg.id,
        packageName: pkg.name,
        salesRepName: repName.trim() || salesRepDefault,
        stage: 'prospek',
        estimatedFee: pkg.monthlyPrice + pkg.installationFee,
        commissionAmount: pkg.salesBonus,
        lat: leadLat,
        lng: leadLng,
        notes: notes.trim() || 'Prospek pasang baru dari lapangan',
      });
      setShowAdd(false);
      setProspectName('');
      setNotes('');
      setFeedback('Prospek baru tersimpan dan titik lokasinya langsung muncul di Peta Topologi.');
    } finally {
      setBusy(false);
    }
  };

  const openConvertModal = (lead: SalesLead) => {
    const firstOdp = odpCandidates[0];
    const suffix = String(Math.floor(100 + Math.random() * 899));
    const slugWord =
      lead.prospectName
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, '')
        .split(/\s+/)[0] || 'user';
    const matchedPlan = findUnifiedPlanOption(unifiedPlans, {
      packageId: lead.packageId,
      packageName: lead.packageName,
    });
    setConvertTarget(lead);
    setConvPhone('');
    setConvAddress(lead.area);
    setConvRtRw(lead.area.slice(0, 40) || 'RT 01 / RW 05');
    setConvLat(lead.lat);
    setConvLng(lead.lng);
    setShowConvertMap(false);
    setConvOdpId(firstOdp?.id || '');
    setConvOdpPortNumber(pickFirstAvailableOdpPort(firstOdp, customers));
    setConvBranch(firstOdp?.splitterMode === 'dual_ratio' ? 'ratio2_tap' : 'tap');
    setConvUsername(`${slugWord}_${suffix}@iqomedia.id`);
    setConvPassword(`net#${Math.floor(1000 + Math.random() * 8999)}`);
    const initialConvProfile =
      matchedPlan?.profileName ||
      pppoeProfiles.find((p) => p.name !== 'ISOLIR-POOL')?.name ||
      '20M-Home';
    const matchedProfObj = pppoeProfiles.find(
      (p) => p.name.trim().toLowerCase() === initialConvProfile.trim().toLowerCase()
    );
    const preferredRouterId =
      matchedProfObj?.mikrotikRouterId &&
      mikrotikRouters.some((r) => r.id === matchedProfObj.mikrotikRouterId)
        ? matchedProfObj.mikrotikRouterId
        : mikrotikRouters[0]?.id || '';
    const prefRouterObj = mikrotikRouters.find((r) => r.id === preferredRouterId);
    const scopedConvPlans = buildUnifiedPlanOptions(
      filterProfilesForRouter(
        pppoeProfiles,
        preferredRouterId || undefined,
        prefRouterObj?.name,
        preferredRouterId ? getCachedRouterProfiles(preferredRouterId) : undefined
      ),
      cleanPackagesForPlans,
      { strictRouterFilter: Boolean(preferredRouterId) }
    );
    const scopedMatch =
      findUnifiedPlanOption(scopedConvPlans, {
        profileName: initialConvProfile,
        packageId: lead.packageId,
        packageName: lead.packageName,
      }) || scopedConvPlans[0];
    setConvProfile(scopedMatch?.profileName || (preferredRouterId ? '' : initialConvProfile));
    setConvRouterId(preferredRouterId);
    setConvProvisionOnt(true);
    setConvRecordCommission(lead.commissionAmount > 0);
  };

  const handleAdvance = async (lead: SalesLead) => {
    const next = STAGE_NEXT[lead.stage];
    if (!next) return;
    if (next === 'aktif') {
      openConvertModal(lead);
      return;
    }
    setBusy(true);
    try {
      await updateSalesLeadStage(lead.id, next, lead.notes);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmConvert = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!convertTarget || !convPhone.trim() || !convUsername.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      const activePlans = convRouterId ? convModalPlans : unifiedPlans;
      const selectedPlan =
        activePlans.find((u) => u.profileName === convProfile) ||
        findUnifiedPlanOption(activePlans, {
          packageId: convertTarget.packageId,
          packageName: convertTarget.packageName,
        });
      const pkg =
        selectedPlan?.pkg ||
        cleanPackages.find((p) => p.id === convertTarget.packageId) ||
        cleanPackages[0];
      const odpNode = convOdpId ? nodeLookup[convOdpId] : undefined;
      const targetRouter =
        mikrotikRouters.find((r) => r.id === convRouterId) ||
        (mikrotikRouters.length === 1 ? mikrotikRouters[0] : null);
      const finalUsername = convUsername.trim();
      const finalPassword = convPassword.trim() || 'iqomedia123';
      const finalProfile = selectedPlan?.profileName || convProfile || '20M-Home';
      const res = await convertSalesLeadToCustomer({
        uid,
        lead: convertTarget,
        fullName: convertTarget.prospectName,
        phone: convPhone.trim(),
        address: convAddress.trim() || convertTarget.area,
        rtRw: convRtRw.trim() || 'RT 01 / RW 05',
        lat: convLat,
        lng: convLng,
        odpNode,
        odpPortNumber: odpNode
          ? convOdpPortNumber ?? pickFirstAvailableOdpPort(odpNode, customers)
          : undefined,
        customerBranch: odpNode ? convBranch : undefined,
        pkg,
        username: finalUsername,
        password: finalPassword,
        profile: finalProfile,
        mikrotikRouterId: targetRouter?.id,
        mikrotikRouterName: targetRouter?.name,
        provisionOnt: convProvisionOnt,
        recordCommission: convRecordCommission,
        cashierName,
      });
      const mkPush = await pushSecretChangeToRouters(mikrotikRouters, {
        targetRouterId: targetRouter?.id,
        username: finalUsername,
        password: finalPassword,
        profile: finalProfile,
        rateLimit: selectedPlan?.rateLimit,
        autoAssignFromPool: true,
        disabled: false,
        comment: `${convertTarget.prospectName} (${res.customerCode})`,
      });
      void syncUsersToRadiusServer({
        pppoeProfiles,
        pppoeAccounts: [
          {
            id: `sales_${res.customerCode}`,
            customerId: res.customerCode,
            customerName: convertTarget.prospectName,
            username: finalUsername,
            password: finalPassword,
            profile: finalProfile,
            ipAddress: '',
            callerId: '',
            uptime: '0m',
            rxRateMbps: 0,
            txRateMbps: 0,
            status: 'offline',
            mikrotikRouterId: targetRouter?.id,
            mikrotikRouterName: targetRouter?.name,
            ownerId: uid,
          },
        ],
        customers: [],
      }).catch(() => {});
      setConvertTarget(null);
      const mkStatusNote =
        mkPush.succeeded > 0
          ? `, MikroTik (${targetRouter?.name || `${mkPush.succeeded} router`})`
          : mkPush.errors.length > 0
            ? ` (MikroTik belum tersinkron: ${mkPush.errors[0]})`
            : '';
      setFeedback(
        `Closing berhasil! ${convertTarget.prospectName} (${res.customerCode}) otomatis aktif di PPPoE, Tagihan, Peta${
          odpNode ? ` (${odpNode.code})` : ''
        }${convProvisionOnt ? ', ACS ONT' : ''}${mkStatusNote}${
          convRecordCommission && convertTarget.commissionAmount > 0 ? ', dan Komisi Sales tercatat di Keuangan' : ''
        }.`
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <div className="text-xs text-slate-500">Total Prospek PSB</div>
          <div className="text-2xl font-semibold text-slate-900 tabular-nums">
            {salesLeads.length}
          </div>
          <div className="text-xs text-slate-500 tabular-nums">
            {activeLeads.length} closing aktif
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <div className="text-xs text-slate-500">Nilai Pipeline Pemasangan</div>
          <div className="text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {formatRupiah(pipelineValue)}
          </div>
          <div className="text-xs text-slate-500">Estimasi PSB + iuran perdana</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <div className="text-xs text-slate-500">Komisi Sales Tervalidasi</div>
          <div className="text-2xl font-semibold text-emerald-700 font-mono tabular-nums">
            {formatRupiah(earnedBonus)}
          </div>
          <div className="text-xs text-slate-500">Dari prospek berstatus aktif</div>
        </div>
      </div>

      {feedback && (
        <div className="px-4 py-3 bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs rounded-xl flex items-center justify-between gap-3">
          <span>{feedback}</span>
          <div className="flex items-center gap-2 shrink-0">
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('pppoe')}
                className="font-semibold text-sky-700 hover:underline"
              >
                Buka PPPoE
              </button>
            )}
            <button type="button" onClick={() => setFeedback(null)} className="text-emerald-700">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Filter & Add */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {(['all', 'prospek', 'survey', 'instalasi', 'aktif'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStageFilter(st)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                stageFilter === st
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {st === 'all' ? 'Semua Tahap' : STAGE_LABELS[st]}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={openAddModal}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-sky-600 rounded-lg hover:bg-sky-700 whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          Input Prospek Sales
        </button>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                <th className="py-3 px-4">Calon Pelanggan</th>
                <th className="py-3 px-4">Paket &amp; Sales</th>
                <th className="py-3 px-4 text-right">Estimasi PSB</th>
                <th className="py-3 px-4 text-right">Komisi Sales</th>
                <th className="py-3 px-4">Tahapan</th>
                <th className="py-3 px-4 text-right">Tindak Lanjut</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filtered.map((lead) => {
                const nextStage = STAGE_NEXT[lead.stage];
                return (
                  <tr key={lead.id} className="hover:bg-slate-50">
                    <td className="py-3.5 px-4">
                      <div className="font-medium text-slate-900">{lead.prospectName}</div>
                      <div className="text-xs text-slate-500">
                        {lead.area} · {lead.notes}
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="text-xs font-medium text-slate-900">{lead.packageName}</div>
                      <div className="text-xs text-slate-500">Sales: {lead.salesRepName}</div>
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-800">
                      {formatRupiah(lead.estimatedFee)}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-emerald-700 font-medium">
                      {formatRupiah(lead.commissionAmount)}
                    </td>
                    <td className="py-3.5 px-4">
                      <span
                        className={`text-xs font-semibold ${
                          lead.stage === 'aktif'
                            ? 'text-emerald-700'
                            : lead.stage === 'instalasi'
                            ? 'text-sky-700'
                            : lead.stage === 'batal'
                            ? 'text-red-700'
                            : 'text-amber-700'
                        }`}
                      >
                        {STAGE_LABELS[lead.stage]}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      {nextStage ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleAdvance(lead)}
                          className={`inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                            nextStage === 'aktif'
                              ? 'text-white bg-emerald-600 hover:bg-emerald-700'
                              : 'text-sky-700 bg-sky-50 hover:bg-sky-100'
                          }`}
                        >
                          {nextStage === 'aktif' ? (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Aktivasi &amp; Sambung ODP
                            </>
                          ) : (
                            <>
                              Lanjut: {STAGE_LABELS[nextStage]}
                              <ArrowRight className="w-3.5 h-3.5" />
                            </>
                          )}
                        </button>
                      ) : (
                        <span className="text-xs text-emerald-700 font-medium">Terpasang</span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-sm text-slate-500">
                    Belum ada prospek pada tahapan ini.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add Prospek Modal with Map Picker */}
      {showAdd && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 shrink-0">
              <div>
                <h3 className="text-base font-semibold text-slate-900">Input Prospek Pasang Baru</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Titik lokasi prospek otomatis muncul di Peta Topologi agar teknisi mudah cek jarak ODP.
                </p>
              </div>
              <button type="button" onClick={() => setShowAdd(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={(e) => void handleAddLead(e)} className="p-5 space-y-3.5 text-sm overflow-y-auto flex-1 min-h-0">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Nama Calon Pelanggan *</label>
                  <input
                    required
                    type="text"
                    value={prospectName}
                    onChange={(e) => setProspectName(e.target.value)}
                    placeholder="Contoh: Kedai Kopi Nusantara"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Nama Sales</label>
                  <input
                    type="text"
                    value={repName}
                    onChange={(e) => setRepName(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Area / Alamat Singkat</label>
                  <input
                    type="text"
                    value={area}
                    onChange={(e) => setArea(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Paket / Profil PPPoE Diminati
                  </label>
                  <select
                    value={pkgId}
                    onChange={(e) => setPkgId(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                  >
                    {unifiedPlans.map((u) => (
                      <option key={u.profileName} value={u.profileName}>
                        {u.label} (Bonus {formatRupiah(u.pkg.salesBonus)})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                    <MapPin className="w-4 h-4 text-emerald-600" />
                    Titik Lokasi Calon Pelanggan
                    <span className="font-mono text-[11px] font-normal text-slate-500">
                      ({leadLat.toFixed(5)}, {leadLng.toFixed(5)})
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
                    lat={leadLat}
                    lng={leadLng}
                    nodes={nodes}
                    selectedOdpId=""
                    onChangeLocation={(lat, lng, addr) => {
                      setLeadLat(lat);
                      setLeadLng(lng);
                      if (addr) setArea(addr.slice(0, 80));
                    }}
                  />
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Catatan Survey</label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Jarak dari tiang ODP terdekat..."
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                />
              </div>
              <div className="pt-2 border-t border-slate-100 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAdd(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={busy || unifiedPlans.length === 0}
                  className="px-4 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700"
                >
                  {busy ? 'Menyimpan...' : 'Simpan Prospek ke Peta'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Closing / Activation Modal: Converts Sales Lead -> Live Customer + PPPoE + ACS ONT + ODP + Finance */}
      {convertTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 shrink-0">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Aktivasi Pemasangan: {convertTarget.prospectName}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Otomatis mendaftarkan pelanggan ke Tagihan, PPPoE, ACS ONT, Peta ODP, dan jurnal Komisi Sales.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConvertTarget(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={(e) => void handleConfirmConvert(e)} className="p-5 space-y-3.5 text-sm overflow-y-auto flex-1 min-h-0">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    No. WhatsApp Pelanggan *
                  </label>
                  <div className="relative">
                    <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      required
                      type="tel"
                      value={convPhone}
                      onChange={(e) => setConvPhone(e.target.value)}
                      placeholder="081234567890"
                      className="w-full pl-9 pr-3 py-2 font-mono border border-slate-200 rounded-lg"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Tersambung ke ODP *
                  </label>
                  <div className="relative">
                    <Network className="w-4 h-4 text-sky-600 absolute left-3 top-1/2 -translate-y-1/2" />
                    <select
                      value={convOdpId}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        setConvOdpId(nextId);
                        const n = nextId ? nodeLookup[nextId] : undefined;
                        setConvBranch(n?.splitterMode === 'dual_ratio' ? 'ratio2_tap' : 'tap');
                        setConvOdpPortNumber(pickFirstAvailableOdpPort(n, customers));
                      }}
                      className="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                    >
                      <option value="">— Pilih ODP Tujuan —</option>
                      {odpCandidates.map((n) => {
                        const avail = getOdpPortAvailability(n, customers);
                        return (
                          <option key={n.id} value={n.id}>
                            [{n.type}] {n.code} — {n.name} (Tersedia {avail.availableCount}/{avail.totalPorts} port)
                          </option>
                        );
                      })}
                    </select>
                  </div>
                </div>
              </div>

              {convOdpId && nodeLookup[convOdpId] && (
                <OdpPortSelector
                  odpNode={nodeLookup[convOdpId]}
                  customers={customers}
                  selectedPort={convOdpPortNumber}
                  onSelectPort={setConvOdpPortNumber}
                  compact
                />
              )}

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                    <MapPin className="w-4 h-4 text-emerald-600" />
                    Titik Rumah &amp; Alamat
                    <span className="font-mono text-[11px] font-normal text-slate-500">
                      ({convLat.toFixed(5)}, {convLng.toFixed(5)})
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowConvertMap((prev) => !prev)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                      showConvertMap
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <MapPin className="w-3.5 h-3.5 text-emerald-600" />
                    {showConvertMap ? 'Sembunyikan Peta' : 'Pilih dari Peta'}
                  </button>
                </div>
                {showConvertMap && (
                  <LocationMapPicker
                    lat={convLat}
                    lng={convLng}
                    nodes={nodes}
                    selectedOdpId={convOdpId}
                    onChangeLocation={(lat, lng, addr) => {
                      setConvLat(lat);
                      setConvLng(lng);
                      if (addr) setConvAddress(addr);
                    }}
                    onSelectOdp={(odpId) => {
                      setConvOdpId(odpId);
                      const n = odpId ? nodeLookup[odpId] : undefined;
                      setConvBranch(n?.splitterMode === 'dual_ratio' ? 'ratio2_tap' : 'tap');
                      setConvOdpPortNumber(pickFirstAvailableOdpPort(n, customers));
                    }}
                  />
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Alamat Lengkap</label>
                  <input
                    type="text"
                    value={convAddress}
                    onChange={(e) => setConvAddress(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">RT / RW</label>
                  <input
                    type="text"
                    value={convRtRw}
                    onChange={(e) => setConvRtRw(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-200">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Username PPPoE *</label>
                  <input
                    required
                    type="text"
                    value={convUsername}
                    onChange={(e) => setConvUsername(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Password PPPoE *</label>
                  <input
                    required
                    type="text"
                    value={convPassword}
                    onChange={(e) => setConvPassword(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Router MikroTik</label>
                  <select
                    value={convRouterId}
                    onChange={(e) => {
                      const nextRid = e.target.value;
                      setConvRouterId(nextRid);
                      const nextR = mikrotikRouters.find((r) => r.id === nextRid);
                      const nextScoped = buildUnifiedPlanOptions(
                        filterProfilesForRouter(
                          pppoeProfiles,
                          nextRid || undefined,
                          nextR?.name,
                          nextRid ? getCachedRouterProfiles(nextRid) : undefined
                        ),
                        cleanPackagesForPlans,
                        { strictRouterFilter: Boolean(nextRid) }
                      );
                      setConvProfile(nextScoped[0]?.profileName || '');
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
                    value={convProfile}
                    onChange={(e) => {
                      const nextProf = e.target.value;
                      setConvProfile(nextProf);
                      if (!convRouterId) {
                        const matchedProf = pppoeProfiles.find(
                          (p) => p.name.trim().toLowerCase() === nextProf.trim().toLowerCase()
                        );
                        if (
                          matchedProf?.mikrotikRouterId &&
                          mikrotikRouters.some((r) => r.id === matchedProf.mikrotikRouterId)
                        ) {
                          setConvRouterId(matchedProf.mikrotikRouterId);
                        }
                      }
                    }}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                  >
                    {convModalPlans.map((u) => (
                      <option key={u.profileName} value={u.profileName}>
                        {u.label}
                      </option>
                    ))}
                    {convModalPlans.length === 0 && (
                      <option value="">
                        {convRouterId
                          ? `Belum ada profil di ${selectedConvRouter?.name || 'router ini'}`
                          : 'Belum ada profil PPPoE aktif'}
                      </option>
                    )}
                  </select>
                </div>
              </div>

              <div className="space-y-2 text-xs text-slate-700">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={convProvisionOnt}
                    onChange={(e) => setConvProvisionOnt(e.target.checked)}
                    className="rounded border-slate-300 text-sky-600"
                  />
                  Daftarkan perangkat ONT di menu ACS TR-069 sekaligus
                </label>
                {convertTarget.commissionAmount > 0 && (
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={convRecordCommission}
                      onChange={(e) => setConvRecordCommission(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600"
                    />
                    Catat pengeluaran Komisi Sales ({formatRupiah(convertTarget.commissionAmount)}) otomatis ke Jurnal Keuangan
                  </label>
                )}
              </div>

              <div className="pt-2 border-t border-slate-100 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConvertTarget(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-50"
                >
                  {busy ? 'Mengaktifkan...' : 'Aktifkan Pelanggan di Semua Menu'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
