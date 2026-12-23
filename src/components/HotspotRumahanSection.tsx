import React, { useEffect, useMemo, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Eye,
  EyeOff,
  Home,
  LogIn,
  MapPin,
  Network,
  Pencil,
  Plus,
  Search,
  Server,
  Trash2,
  Wallet,
  Wifi,
  X,
} from 'lucide-react';
import {
  addWaLog,
  createHotspotCustomer,
  deleteCustomerCascade,
  topUpCustomerBalance,
  updateCustomerBillingStatus,
  updateHotspotCustomer,
} from '../services/firestoreService';
import { getDefaultWaSettings } from '../services/localStoreService';
import {
  deleteHotspotVoucherFromRouters,
  fetchSavedMikrotikRouterIds,
  pushHotspotVouchersToRouters,
  syncHotspotRumahanCustomerToMikrotik,
  syncUsersToRadiusServer,
} from '../services/syncOrchestrator';
import type {
  BillingStatus,
  Customer,
  HotspotProfile,
  MikrotikRouter,
  NetworkNode,
  PaymentMethod,
  WaSettings,
} from '../types';
import { calculateNodeOpticalBudget, pickFirstAvailableOdpPort } from '../utils/fiberOptics';
import { formatRupiah } from '../utils/format';
import {
  generatePortalPin,
  sendWaInvoiceWithPdf,
  sendWelcomeCustomerWa,
  type WaInvoiceAttachmentData,
} from '../utils/whatsapp';
import { OdpPortSelector } from './OdpPortSelector';
import { CascadingOdpSelector } from './CascadingOdpSelector';
import { LocationMapPicker } from './LocationMapPicker';

interface HotspotRumahanSectionProps {
  uid: string;
  cashierName: string;
  brandName: string;
  officeAddress?: string;
  whatsappNumber?: string;
  customers: Customer[];
  hotspotProfiles: HotspotProfile[];
  nodes?: NetworkNode[];
  mikrotikRouters?: MikrotikRouter[];
  waSettings: WaSettings;
  onImpersonateCustomer?: (customer: Customer) => void;
}

export const HotspotRumahanSection: React.FC<HotspotRumahanSectionProps> = ({
  uid,
  cashierName,
  brandName,
  officeAddress,
  whatsappNumber,
  customers,
  hotspotProfiles,
  nodes = [],
  mikrotikRouters = [],
  waSettings,
  onImpersonateCustomer,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'semua' | BillingStatus>('semua');
  const [revealedPassIds, setRevealedPassIds] = useState<string[]>([]);
  const [savedRouterCredIds, setSavedRouterCredIds] = useState<string[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    tone: 'success' | 'warning' | 'error';
    text: string;
  } | null>(null);

  // Add/Edit Modal state
  const [showFormModal, setShowFormModal] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [rtRw, setRtRw] = useState('RT 01 / RW 05');
  const [lat, setLat] = useState(-6.2312);
  const [lng, setLng] = useState(106.8535);
  const [showMapPicker, setShowMapPicker] = useState(false);
  const [odpId, setOdpId] = useState('');
  const [odpPortNumber, setOdpPortNumber] = useState<number | undefined>(undefined);
  const [hotspotUsername, setHotspotUsername] = useState('');
  const [hotspotPassword, setHotspotPassword] = useState('');
  const [hotspotProfileName, setHotspotProfileName] = useState('');
  const [monthlyFee, setMonthlyFee] = useState(100000);
  const [dueDay, setDueDay] = useState(10);
  const [balance, setBalance] = useState(0);
  const [autoRenewFromBalance, setAutoRenewFromBalance] = useState(true);
  const [billingStatus, setBillingStatus] = useState<BillingStatus>('belum_bayar');
  const [routerId, setRouterId] = useState('');
  const [routerPassword, setRouterPassword] = useState('');
  const [saveRouterCreds, setSaveRouterCreds] = useState(true);
  const [syncToMikrotik, setSyncToMikrotik] = useState(true);
  const [formError, setFormError] = useState('');
  const [savingForm, setSavingForm] = useState(false);

  // Top-up Saldo Modal state
  const [topUpTarget, setTopUpTarget] = useState<Customer | null>(null);
  const [topUpAmount, setTopUpAmount] = useState(100000);
  const [topUpMethod, setTopUpMethod] = useState<PaymentMethod>('Tunai');
  const [topUpSendWa, setTopUpSendWa] = useState(true);
  const [savingTopUp, setSavingTopUp] = useState(false);

  // Delete confirmation Modal state
  const [deleteTarget, setDeleteTarget] = useState<Customer | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    void fetchSavedMikrotikRouterIds().then(setSavedRouterCredIds);
  }, []);

  const routerById = useMemo(() => {
    const map: Record<string, MikrotikRouter> = {};
    mikrotikRouters.forEach((r) => {
      map[r.id] = r;
    });
    return map;
  }, [mikrotikRouters]);

  const nodeLookup = useMemo(() => {
    const map: Record<string, NetworkNode> = {};
    nodes.forEach((n) => {
      map[n.id] = n;
    });
    return map;
  }, [nodes]);

  const odpNodes = useMemo(() => nodes.filter((n) => n.type === 'ODP'), [nodes]);

  const rumahanCustomers = useMemo(
    () => customers.filter((c) => c.serviceType === 'hotspot_rumahan'),
    [customers]
  );

  const stats = useMemo(() => {
    const total = rumahanCustomers.length;
    const aktif = rumahanCustomers.filter((c) => c.billingStatus !== 'isolir').length;
    const isolir = rumahanCustomers.filter((c) => c.billingStatus === 'isolir').length;
    const totalSaldo = rumahanCustomers.reduce((sum, c) => sum + (c.balance || 0), 0);
    return { total, aktif, isolir, totalSaldo };
  }, [rumahanCustomers]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rumahanCustomers.filter((c) => {
      if (statusFilter !== 'semua' && c.billingStatus !== statusFilter) return false;
      if (!q) return true;
      const odp = c.odpId ? nodeLookup[c.odpId] : undefined;
      return (
        c.fullName.toLowerCase().includes(q) ||
        c.customerCode.toLowerCase().includes(q) ||
        (c.hotspotUsername || c.pppoeUser || '').toLowerCase().includes(q) ||
        (c.hotspotProfileName || c.packageName || '').toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q) ||
        (odp?.code || '').toLowerCase().includes(q)
      );
    });
  }, [rumahanCustomers, statusFilter, search, nodeLookup]);

  const toggleRevealPass = (id: string) => {
    setRevealedPassIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const selectedOdpNode = odpId ? nodeLookup[odpId] || null : null;
  const needRouterPassword = Boolean(routerId && !savedRouterCredIds.includes(routerId));

  const openCreateModal = () => {
    const firstProf = hotspotProfiles[0];
    const defRouter =
      (firstProf?.mikrotikRouterId && routerById[firstProf.mikrotikRouterId]) ||
      mikrotikRouters.find((r) => savedRouterCredIds.includes(r.id) || r.status === 'terhubung') ||
      mikrotikRouters[0];
    const firstOdp = odpNodes[0];

    setEditingCustomer(null);
    setFullName('');
    setPhone('');
    setAddress('');
    setRtRw('RT 01 / RW 05');
    setLat(firstOdp ? Number((firstOdp.lat + 0.00015).toFixed(6)) : -6.2312);
    setLng(firstOdp ? Number((firstOdp.lng + 0.00015).toFixed(6)) : 106.8535);
    setShowMapPicker(false);
    setOdpId('');
    setOdpPortNumber(firstOdp ? pickFirstAvailableOdpPort(firstOdp, customers) : undefined);
    setHotspotUsername('');
    setHotspotPassword('');
    setHotspotProfileName(firstProf?.name || 'Hotspot-Rumahan');
    setMonthlyFee(firstProf?.price && firstProf.price >= 10000 ? firstProf.price : 100000);
    setDueDay(new Date().getDate());
    setBalance(0);
    setAutoRenewFromBalance(true);
    setBillingStatus('belum_bayar');
    setRouterId(defRouter?.id || '');
    setRouterPassword('');
    setSaveRouterCreds(true);
    setSyncToMikrotik(mikrotikRouters.length > 0);
    setFormError('');
    setShowFormModal(true);
  };

  const openEditModal = (c: Customer) => {
    const defRouter =
      (c.mikrotikRouterId && routerById[c.mikrotikRouterId]) ||
      mikrotikRouters.find((r) => savedRouterCredIds.includes(r.id) || r.status === 'terhubung') ||
      mikrotikRouters[0];
    const custOdp = c.odpId ? nodeLookup[c.odpId] : undefined;
    setEditingCustomer(c);
    setFullName(c.fullName);
    setPhone(c.phone);
    setAddress(c.address);
    setRtRw(c.rtRw || 'RT 01 / RW 05');
    setLat(
      typeof c.lat === 'number' && Number.isFinite(c.lat) && c.lat !== 0
        ? c.lat
        : custOdp?.lat ?? -6.2312
    );
    setLng(
      typeof c.lng === 'number' && Number.isFinite(c.lng) && c.lng !== 0
        ? c.lng
        : custOdp?.lng ?? 106.8535
    );
    setShowMapPicker(false);
    setOdpId(c.odpId || '');
    setOdpPortNumber(c.odpPortNumber);
    setHotspotUsername(c.hotspotUsername || c.pppoeUser || '');
    setHotspotPassword(c.hotspotPassword || '');
    setHotspotProfileName(c.hotspotProfileName || c.packageName || '');
    setMonthlyFee(c.monthlyFee);
    setDueDay(c.dueDay || 10);
    setBalance(c.balance || 0);
    setAutoRenewFromBalance(c.autoRenewFromBalance !== false);
    setBillingStatus(c.billingStatus);
    setRouterId(c.mikrotikRouterId || defRouter?.id || '');
    setRouterPassword('');
    setSaveRouterCreds(true);
    setSyncToMikrotik(mikrotikRouters.length > 0);
    setFormError('');
    setShowFormModal(true);
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = fullName.trim();
    const cleanUser = hotspotUsername.trim();
    const cleanPass = hotspotPassword.trim() || cleanUser;
    const cleanProf = hotspotProfileName.trim() || 'default';
    if (!cleanName || cleanUser.length < 2) {
      setFormError('Nama pelanggan dan username Hotspot minimal 2 karakter.');
      return;
    }

    setFormError('');
    setSavingForm(true);
    setNotice(null);

    try {
      const selectedRouter = routerId ? routerById[routerId] : undefined;
      const odpNode = odpId ? nodeLookup[odpId] : undefined;
      const resolvedPort = odpNode
        ? odpPortNumber ?? pickFirstAvailableOdpPort(odpNode, customers, editingCustomer?.id)
        : undefined;
      const isDisabled = billingStatus === 'isolir';

      let mkNote = '';
      let mkWarn = false;
      if (mikrotikRouters.length > 0 && syncToMikrotik) {
        const mkRes = await syncHotspotRumahanCustomerToMikrotik(mikrotikRouters, {
          action: 'upsert',
          targetRouterId: selectedRouter?.id,
          routerPassword: routerPassword.trim() || undefined,
          saveCredentials: saveRouterCreds,
          username: cleanUser,
          oldUsername: editingCustomer
            ? editingCustomer.hotspotUsername || editingCustomer.pppoeUser
            : undefined,
          password: cleanPass,
          profileName: cleanProf,
          disabled: isDisabled,
          comment: `Hotspot Rumahan · ${cleanName}`,
        });
        if (mkRes.succeeded === 0) {
          setFormError(
            mkRes.errors[0] ||
              'Gagal menyinkronkan user Hotspot Rumahan ke MikroTik. Periksa koneksi router atau matikan centang sinkronisasi MikroTik untuk simpan lokal.'
          );
          return;
        }
        mkNote = ` & disinkronkan ke MikroTik (${selectedRouter?.name || `${mkRes.succeeded} router`})`;
        if (selectedRouter && routerPassword.trim() && saveRouterCreds) {
          setSavedRouterCredIds((prev) =>
            prev.includes(selectedRouter.id) ? prev : [...prev, selectedRouter.id]
          );
        }
      }

      const resolvedLat =
        Number.isFinite(Number(lat)) && Number(lat) !== 0 ? Number(lat) : odpNode?.lat ?? -6.2312;
      const resolvedLng =
        Number.isFinite(Number(lng)) && Number(lng) !== 0 ? Number(lng) : odpNode?.lng ?? 106.8535;

      if (editingCustomer) {
        const prevOdpNode = editingCustomer.odpId ? nodeLookup[editingCustomer.odpId] || null : null;
        await updateHotspotCustomer({
          customer: editingCustomer,
          fullName: cleanName,
          phone: phone.trim() || '-',
          address: address.trim() || '-',
          rtRw: rtRw.trim() || 'RT 01 / RW 05',
          lat: resolvedLat,
          lng: resolvedLng,
          odpNode: odpNode || null,
          previousOdpNode: prevOdpNode,
          odpPortNumber: resolvedPort,
          hotspotUsername: cleanUser,
          hotspotPassword: cleanPass,
          hotspotProfileName: cleanProf,
          monthlyFee: Number(monthlyFee) || 0,
          dueDay: Number(dueDay) || 10,
          balance: Number(balance) || 0,
          autoRenewFromBalance,
          billingStatus,
          mikrotikRouterId: selectedRouter?.id || '',
          mikrotikRouterName: selectedRouter?.name || '',
        });

        const updatedList = customers.map((c) =>
          c.id === editingCustomer.id
            ? {
                ...c,
                fullName: cleanName,
                phone: phone.trim() || '-',
                lat: resolvedLat,
                lng: resolvedLng,
                pppoeUser: cleanUser,
                hotspotUsername: cleanUser,
                hotspotPassword: cleanPass,
                hotspotProfileName: cleanProf,
                packageName: cleanProf,
                monthlyFee: Number(monthlyFee) || 0,
                dueDay: Number(dueDay) || 10,
                balance: Number(balance) || 0,
                autoRenewFromBalance,
                billingStatus,
              }
            : c
        );
        void syncUsersToRadiusServer({
          pppoeProfiles: [],
          pppoeAccounts: [],
          customers: updatedList,
          hotspotProfiles,
        }).catch(() => {});

        setNotice({
          tone: mkWarn ? 'warning' : 'success',
          text: `Pelanggan Hotspot Rumahan ${cleanName} diperbarui${mkNote}.`,
        });
      } else {
        const res = await createHotspotCustomer({
          uid,
          fullName: cleanName,
          phone: phone.trim() || '-',
          address: address.trim() || '-',
          rtRw: rtRw.trim() || 'RT 01 / RW 05',
          lat: resolvedLat,
          lng: resolvedLng,
          odpNode,
          odpPortNumber: resolvedPort,
          hotspotUsername: cleanUser,
          hotspotPassword: cleanPass,
          hotspotProfileName: cleanProf,
          monthlyFee: Number(monthlyFee) || 0,
          dueDay: Number(dueDay) || 10,
          balance: Number(balance) || 0,
          autoRenewFromBalance,
          billingStatus,
          mikrotikRouterId: selectedRouter?.id || '',
          mikrotikRouterName: selectedRouter?.name || '',
        });

        const appendedCustomer: Customer = {
          id: res.customerId,
          customerCode: res.customerCode,
          fullName: cleanName,
          phone: phone.trim() || '-',
          address: address.trim() || '-',
          rtRw: rtRw.trim() || 'RT 01 / RW 05',
          lat: resolvedLat,
          lng: resolvedLng,
          odpId: odpNode?.id || '',
          odpPortNumber: resolvedPort,
          packageId: `hs_pkg_${cleanProf.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
          packageName: cleanProf,
          monthlyFee: Number(monthlyFee) || 0,
          pppoeUser: cleanUser,
          serviceType: 'hotspot_rumahan',
          hotspotUsername: cleanUser,
          hotspotPassword: cleanPass,
          hotspotProfileName: cleanProf,
          balance: Number(balance) || 0,
          autoRenewFromBalance,
          billingStatus,
          dueDay: Number(dueDay) || 10,
          mikrotikRouterId: selectedRouter?.id || '',
          mikrotikRouterName: selectedRouter?.name || '',
          ownerId: uid,
        };
        void syncUsersToRadiusServer({
          pppoeProfiles: [],
          pppoeAccounts: [],
          customers: [...customers, appendedCustomer],
          hotspotProfiles,
        }).catch(() => {});

        let welcomeNote = '';
        if (phone.trim() && phone.trim() !== '-') {
          const defaultWa = getDefaultWaSettings();
          const waRes = await sendWelcomeCustomerWa({
            phone: phone.trim(),
            template: waSettings.tplPelangganBaru || defaultWa.tplPelangganBaru || '',
            customerName: cleanName,
            customerCode: res.customerCode,
            portalPin: res.portalPin || generatePortalPin(),
            pppoePassword: cleanPass,
            packageName: cleanProf,
            brandName,
          });
          await addWaLog(uid, {
            recipient: waRes.recipient || phone.trim(),
            templateType: 'pelanggan-baru',
            message: waRes.message,
            channel: waRes.ok ? 'baileys-bot' : 'wa-web',
            status: waRes.ok ? 'terkirim' : 'gagal',
            detail: waRes.ok
              ? `Akun portal ${res.customerCode}`
              : waRes.error || 'Bot WA belum terhubung',
          }).catch(() => {});
          welcomeNote = waRes.ok
            ? ' · WA ID & Password Portal terkirim'
            : ` · WA gagal (${waRes.error || 'Bot WA belum aktif'})`;
        }

        setNotice({
          tone: 'success',
          text: `Pelanggan Hotspot Rumahan ${cleanName} (${res.customerCode}, PIN Portal: ${res.portalPin}) ditambahkan${mkNote}${welcomeNote}.`,
        });
      }

      setShowFormModal(false);
    } finally {
      setSavingForm(false);
    }
  };

  const handleToggleIsolir = async (c: Customer) => {
    const nextStatus: BillingStatus = c.billingStatus === 'isolir' ? 'lunas' : 'isolir';
    const isIsolir = nextStatus === 'isolir';
    const hsUser = (c.hotspotUsername || c.pppoeUser || '').trim();
    setBusyId(c.id);
    setNotice(null);
    try {
      await updateCustomerBillingStatus(c.id, nextStatus);
      let mkNote = '';
      if (mikrotikRouters.length > 0 && hsUser) {
        const mkRes = await pushHotspotVouchersToRouters(mikrotikRouters, {
          targetRouterId: c.mikrotikRouterId,
          users: [
            {
              code: hsUser,
              password: c.hotspotPassword || hsUser,
              profileName: c.hotspotProfileName || c.packageName || 'default',
              durationLabel: '',
              disabled: isIsolir,
              comment: `Hotspot Rumahan · ${c.customerCode} · ${isIsolir ? 'Isolir' : 'Aktif'}`,
            },
          ],
        });
        if (mkRes.succeeded > 0) {
          mkNote = ` · MikroTik (${mkRes.succeeded} router) diperbarui`;
        } else if (mkRes.errors.length > 0) {
          mkNote = ` (MikroTik: ${mkRes.errors[0]})`;
        }
      }
      void syncUsersToRadiusServer({
        pppoeProfiles: [],
        pppoeAccounts: [],
        customers: customers.map((item) =>
          item.id === c.id ? { ...item, billingStatus: nextStatus } : item
        ),
        hotspotProfiles,
      }).catch(() => {});
      setNotice({
        tone: 'success',
        text: isIsolir
          ? `Hotspot Rumahan ${c.fullName} diisolir${mkNote}.`
          : `Hotspot Rumahan ${c.fullName} diaktifkan kembali (LUNAS)${mkNote}.`,
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmTopUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topUpTarget || topUpAmount < 1000) return;
    setSavingTopUp(true);
    setNotice(null);
    try {
      const res = await topUpCustomerBalance({
        uid,
        customer: topUpTarget,
        amount: topUpAmount,
        paymentMethod: topUpMethod,
        cashierName,
      });

      let waSuffix = '';
      if (topUpSendWa && topUpTarget.phone && topUpTarget.phone !== '-') {
        const defaultWa = getDefaultWaSettings();
        const invoiceData: WaInvoiceAttachmentData = {
          invoiceNumber: res.invoiceNumber,
          brandName: brandName || 'IQO MEDIA',
          officeAddress,
          whatsappNumber,
          customerName: topUpTarget.fullName,
          customerCode: topUpTarget.customerCode,
          customerPhone: topUpTarget.phone,
          customerAddress: `${topUpTarget.address} (${topUpTarget.rtRw})`,
          packageName: `Top-up Saldo (${topUpTarget.packageName})`,
          description: `Top-up Saldo Pelanggan - ${topUpTarget.fullName}`,
          amount: topUpAmount,
          paymentMethod: topUpMethod,
          cashierName,
          remainingBalance: res.newBalance,
          statusLabel: 'LUNAS',
        };
        const waRes = await sendWaInvoiceWithPdf({
          phone: topUpTarget.phone,
          template:
            waSettings.tplTopUpSaldo ||
            defaultWa.tplTopUpSaldo ||
            waSettings.tplPembayaran ||
            defaultWa.tplPembayaran,
          invoiceData,
        });
        await addWaLog(uid, {
          recipient: waRes.recipient || topUpTarget.phone,
          templateType: 'topup-saldo',
          message: waRes.message,
          channel: waRes.ok ? 'baileys-bot' : 'wa-web',
          status: waRes.ok ? 'terkirim' : 'gagal',
          detail: waRes.ok
            ? `Top-up ${res.invoiceNumber}${waRes.withPdf ? ' (+PDF)' : ''}`
            : waRes.error || 'Bot WA belum terhubung',
        }).catch(() => {});
        waSuffix = waRes.ok
          ? ` · Faktur WA${waRes.withPdf ? ' + PDF' : ''} terkirim`
          : ' · Bot WA belum aktif';
      }

      setNotice({
        tone: 'success',
        text: `Saldo ${topUpTarget.fullName} bertambah ${formatRupiah(topUpAmount)} (Saldo kini: ${formatRupiah(
          res.newBalance
        )})${waSuffix}.`,
      });
      setTopUpTarget(null);
    } finally {
      setSavingTopUp(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setNotice(null);
    try {
      const hsUser = (deleteTarget.hotspotUsername || deleteTarget.pppoeUser || '').trim();
      const mkDel =
        mikrotikRouters.length > 0 && hsUser
          ? await deleteHotspotVoucherFromRouters(mikrotikRouters, {
              code: hsUser,
              targetRouterId: deleteTarget.mikrotikRouterId,
            })
          : { attempted: 0, succeeded: 0, deleted: 0, errors: [] as string[] };

      await deleteCustomerCascade(deleteTarget, [], [], nodes);
      void syncUsersToRadiusServer({
        pppoeProfiles: [],
        pppoeAccounts: [],
        customers: customers.filter((c) => c.id !== deleteTarget.id),
        hotspotProfiles,
      }).catch(() => {});

      setNotice({
        tone: mkDel.errors.length > 0 ? 'warning' : 'success',
        text:
          mkDel.errors.length > 0
            ? `${deleteTarget.fullName} dihapus dari aplikasi, namun MikroTik gagal: ${mkDel.errors[0]}.`
            : `Pelanggan Hotspot Rumahan ${deleteTarget.fullName} berhasil dihapus${
                (mkDel.deleted ?? 0) > 0 ? ' dari aplikasi & MikroTik' : ''
              }.`,
      });
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Pelanggan Hotspot Rumahan</span>
            <Home className="w-4 h-4 text-sky-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">{stats.total}</div>
          <div className="mt-1 text-xs text-slate-500">Langganan bulanan tanpa batas jam</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Layanan Aktif</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-emerald-700 tabular-nums">{stats.aktif}</div>
          <div className="mt-1 text-xs text-slate-500">Tersinkron ke /ip/hotspot/user</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Terisolir Tunggakan</span>
            <Ban className="w-4 h-4 text-red-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-red-700 tabular-nums">{stats.isolir}</div>
          <div className="mt-1 text-xs text-slate-500">User dinonaktifkan di MikroTik</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Total Saldo Mengendap</span>
            <Wallet className="w-4 h-4 text-indigo-600" />
          </div>
          <div className="mt-2 text-xl font-bold font-mono text-indigo-700 tabular-nums">
            {formatRupiah(stats.totalSaldo)}
          </div>
          <div className="mt-1 text-xs text-slate-500">Siap auto-perpanjang jatuh tempo</div>
        </div>
      </div>

      {notice && (
        <div
          className={`p-3.5 border text-xs rounded-lg flex items-center justify-between gap-2 ${
            notice.tone === 'error'
              ? 'bg-red-50 border-red-200 text-red-900'
              : notice.tone === 'warning'
              ? 'bg-amber-50 border-amber-200 text-amber-900'
              : 'bg-emerald-50 border-emerald-200 text-emerald-900'
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="opacity-60 hover:opacity-100 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 flex-1">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nama, username hotspot, WA, ODP..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30"
            />
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            {(['semua', 'lunas', 'belum_bayar', 'isolir'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                  statusFilter === st
                    ? 'bg-sky-600 border-sky-600 text-white'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                {st === 'semua'
                  ? 'Semua'
                  : st === 'lunas'
                  ? 'Lunas'
                  : st === 'belum_bayar'
                  ? 'Belum Bayar'
                  : 'Terisolir'}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-700 rounded-lg whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          Tambah Hotspot Rumahan
        </button>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Pelanggan &amp; Alamat</th>
                <th className="py-3 px-4">Akun Hotspot</th>
                <th className="py-3 px-4">Profil &amp; Tarif</th>
                <th className="py-3 px-4">ODP &amp; Router</th>
                <th className="py-3 px-4">Saldo &amp; Auto-Renew</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filtered.map((c) => {
                const hsUser = c.hotspotUsername || c.pppoeUser || '-';
                const hsPass = c.hotspotPassword || '-';
                const showPass = revealedPassIds.includes(c.id);
                const odp = c.odpId ? nodeLookup[c.odpId] : undefined;
                const odpBudget = odp ? calculateNodeOpticalBudget(odp, nodeLookup) : null;
                const routerLabel =
                  c.mikrotikRouterName ||
                  (c.mikrotikRouterId ? routerById[c.mikrotikRouterId]?.name : '') ||
                  '';
                const isBusy = busyId === c.id;

                return (
                  <tr key={c.id} className="hover:bg-slate-50/70">
                    <td className="py-3.5 px-4">
                      <div className="font-semibold text-slate-900">{c.fullName}</div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {c.customerCode} · {c.phone}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate max-w-[220px]">
                        {c.address} ({c.rtRw})
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="inline-flex items-center gap-1 font-mono font-semibold text-slate-900">
                        <Wifi className="w-3.5 h-3.5 text-sky-600" />
                        {hsUser}
                      </div>
                      <div className="flex items-center gap-1.5 mt-0.5 font-mono text-[11px] text-slate-500">
                        <span>{showPass ? hsPass : '••••••••'}</span>
                        <button
                          type="button"
                          onClick={() => toggleRevealPass(c.id)}
                          className="text-slate-400 hover:text-slate-700"
                          aria-label="Tampilkan sandi hotspot"
                        >
                          {showPass ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="font-semibold text-slate-900">
                        {c.hotspotProfileName || c.packageName}
                      </div>
                      <div className="font-mono font-semibold text-sky-700 tabular-nums">
                        {formatRupiah(c.monthlyFee)}/bln
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono">
                        Jatuh tempo Tgl {c.dueDay}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 space-y-1">
                      {odp ? (
                        <div className="inline-flex items-center gap-1 font-mono text-sky-700">
                          <Network className="w-3 h-3" />
                          {odp.code}
                          {c.odpPortNumber ? ` · P${c.odpPortNumber}` : ''}
                          {odpBudget?.oltSourcePort ? ` (${odpBudget.oltSourcePort})` : ''}
                        </div>
                      ) : (
                        <div className="text-slate-400">Tanpa ODP</div>
                      )}
                      {typeof c.lat === 'number' && typeof c.lng === 'number' && (
                        <div className="inline-flex items-center gap-1 font-mono text-[10px] text-emerald-700">
                          <MapPin className="w-3 h-3" />
                          {c.lat.toFixed(4)}, {c.lng.toFixed(4)}
                        </div>
                      )}
                      <div>
                        {routerLabel ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-indigo-800 bg-indigo-50 border border-indigo-200 rounded">
                            <Server className="w-3 h-3 text-indigo-600" />
                            {routerLabel}
                          </span>
                        ) : (
                          <span className="text-[11px] text-slate-400">Lokal / Semua Router</span>
                        )}
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="font-mono font-bold text-indigo-700 tabular-nums">
                        {formatRupiah(c.balance || 0)}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Auto-Renew:{' '}
                        <span
                          className={
                            c.autoRenewFromBalance !== false
                              ? 'text-emerald-700 font-semibold'
                              : 'text-slate-500'
                          }
                        >
                          {c.autoRenewFromBalance !== false ? 'Aktif' : 'Nonaktif'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setTopUpTarget(c);
                          setTopUpAmount(Math.max(10000, c.monthlyFee || 100000));
                          setTopUpMethod('Tunai');
                          setTopUpSendWa(Boolean(c.phone && c.phone !== '-'));
                        }}
                        className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded whitespace-nowrap"
                      >
                        <Wallet className="w-3 h-3" />
                        Top-up Saldo
                      </button>
                    </td>
                    <td className="py-3.5 px-4">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-md font-semibold ${
                          c.billingStatus === 'lunas'
                            ? 'bg-emerald-50 text-emerald-700'
                            : c.billingStatus === 'belum_bayar'
                            ? 'bg-amber-50 text-amber-800'
                            : 'bg-red-50 text-red-700'
                        }`}
                      >
                        {c.billingStatus === 'lunas'
                          ? 'Lunas'
                          : c.billingStatus === 'belum_bayar'
                          ? 'Belum Bayar'
                          : 'Terisolir'}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <div className="inline-flex items-center justify-end gap-1.5 flex-wrap">
                        {onImpersonateCustomer && (
                          <button
                            type="button"
                            onClick={() => onImpersonateCustomer(c)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 rounded-md whitespace-nowrap"
                          >
                            <LogIn className="w-3.5 h-3.5" />
                            Portal
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditModal(c)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-sky-700 bg-sky-50 hover:bg-sky-100 rounded-md whitespace-nowrap"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          Edit
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleToggleIsolir(c)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md disabled:opacity-50 whitespace-nowrap ${
                            c.billingStatus === 'isolir'
                              ? 'text-emerald-700 bg-emerald-50 hover:bg-emerald-100'
                              : 'text-red-700 bg-red-50 hover:bg-red-100'
                          }`}
                        >
                          <Ban className="w-3.5 h-3.5" />
                          {c.billingStatus === 'isolir' ? 'Aktifkan' : 'Isolir'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(c)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-md whitespace-nowrap"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Hapus
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    Belum ada pelanggan Hotspot Rumahan. Klik Tambah Hotspot Rumahan untuk mendaftarkan pelanggan bulanan.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add/Edit Hotspot Rumahan Modal */}
      {showFormModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleSaveForm(e)}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-3xl max-h-[94vh] overflow-y-auto p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">
                {editingCustomer
                  ? `Edit Hotspot Rumahan: ${editingCustomer.fullName}`
                  : 'Tambah Pelanggan Hotspot Rumahan'}
              </h3>
              <button
                type="button"
                onClick={() => setShowFormModal(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {formError && (
              <div className="px-3 py-2 bg-red-50 border border-red-200 text-red-700 text-xs rounded-lg">
                {formError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Nama Pelanggan
                </label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Contoh: Ibu Siti"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Nomor WhatsApp
                </label>
                <input
                  type="text"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="0812-xxxx-xxxx"
                  className="w-full px-3 py-2 font-mono border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Alamat</label>
                <input
                  type="text"
                  required
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Jl. Melati No. 12"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">RT / RW / Area</label>
                <input
                  type="text"
                  value={rtRw}
                  onChange={(e) => setRtRw(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                />
              </div>
            </div>

            {/* Hotspot Credential & Profile */}
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-3 text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Username Login Hotspot
                  </label>
                  <input
                    type="text"
                    required
                    value={hotspotUsername}
                    onChange={(e) => setHotspotUsername(e.target.value)}
                    placeholder="Contoh: rumah_siti"
                    className="w-full px-3 py-2 font-mono bg-white border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Password Login Hotspot
                  </label>
                  <input
                    type="text"
                    required
                    value={hotspotPassword}
                    onChange={(e) => setHotspotPassword(e.target.value)}
                    placeholder="Minimal 4 karakter"
                    className="w-full px-3 py-2 font-mono bg-white border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Profil Hotspot
                  </label>
                  {hotspotProfiles.length > 0 ? (
                    <select
                      value={
                        hotspotProfiles.some((p) => p.name === hotspotProfileName)
                          ? hotspotProfileName
                          : '__custom__'
                      }
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val === '__custom__') return;
                        setHotspotProfileName(val);
                        const prof = hotspotProfiles.find((p) => p.name === val);
                        if (prof) {
                          if (prof.price > 0) setMonthlyFee(prof.price);
                          if (prof.mikrotikRouterId && routerById[prof.mikrotikRouterId]) {
                            setRouterId(prof.mikrotikRouterId);
                          }
                        }
                      }}
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                    >
                      {hotspotProfiles.map((p) => (
                        <option key={p.id} value={p.name}>
                          {p.name} ({p.speedLimit} · {formatRupiah(p.price)})
                        </option>
                      ))}
                      {!hotspotProfiles.some((p) => p.name === hotspotProfileName) && (
                        <option value="__custom__">{hotspotProfileName || 'Kustom'}</option>
                      )}
                    </select>
                  ) : (
                    <input
                      type="text"
                      required
                      value={hotspotProfileName}
                      onChange={(e) => setHotspotProfileName(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                    />
                  )}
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
                    className="w-full px-3 py-2 font-mono bg-white border border-slate-200 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Jatuh Tempo (Tgl 1–31)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={31}
                    required
                    value={dueDay}
                    onChange={(e) => setDueDay(Number(e.target.value))}
                    className="w-full px-3 py-2 font-mono bg-white border border-slate-200 rounded-lg tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Saldo Awal / Saat Ini (Rp)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={balance}
                    onChange={(e) => setBalance(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full px-3 py-2 font-mono bg-white border border-slate-200 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Status Layanan
                  </label>
                  <select
                    value={billingStatus}
                    onChange={(e) => setBillingStatus(e.target.value as BillingStatus)}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                  >
                    <option value="lunas">Lunas (Aktif)</option>
                    <option value="belum_bayar">Belum Bayar (Aktif)</option>
                    <option value="isolir">Terisolir (Nonaktif di MikroTik)</option>
                  </select>
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={autoRenewFromBalance}
                  onChange={(e) => setAutoRenewFromBalance(e.target.checked)}
                  className="rounded border-slate-300 text-sky-600"
                />
                Perpanjang otomatis dari Saldo saat tanggal jatuh tempo &amp; kirim notifikasi WA
              </label>
            </div>

            {/* ODP & Port */}
            {(odpNodes.length > 0 || nodes.some((n) => n.type === 'OLT' || n.type === 'ODP')) && (
              <div className="space-y-2.5">
                <CascadingOdpSelector
                  nodes={nodes}
                  customers={customers}
                  selectedOdpId={odpId}
                  excludeCustomerId={editingCustomer?.id}
                  allowedTypes={['ODP', 'MC', 'AP', 'ODC']}
                  label="Titik ODP (Opsional: Pilih OLT → Port PON → ODP)"
                  emptyOptionLabel="— Tidak terhubung ke ODP —"
                  onSelectOdp={(nextId) => {
                    setOdpId(nextId);
                    const nextOdp = nextId ? nodeLookup[nextId] : undefined;
                    setOdpPortNumber(
                      nextOdp
                        ? pickFirstAvailableOdpPort(nextOdp, customers, editingCustomer?.id)
                        : undefined
                    );
                    if (nextOdp && !editingCustomer) {
                      setLat(Number((nextOdp.lat + 0.00015).toFixed(6)));
                      setLng(Number((nextOdp.lng + 0.00015).toFixed(6)));
                    }
                  }}
                />

                {selectedOdpNode && (
                  <OdpPortSelector
                    odpNode={selectedOdpNode}
                    customers={customers}
                    selectedPort={odpPortNumber}
                    onSelectPort={setOdpPortNumber}
                    excludeCustomerId={editingCustomer?.id}
                    compact
                  />
                )}
              </div>
            )}

            {/* Lokasi Peta / Maps Jaringan */}
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                  <MapPin className="w-4 h-4 text-emerald-600" />
                  Titik Lokasi di Maps Jaringan
                  <span className="font-mono text-[11px] font-normal text-slate-500">
                    ({lat.toFixed(5)}, {lng.toFixed(5)})
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {selectedOdpNode && (
                    <button
                      type="button"
                      onClick={() => {
                        setLat(Number((selectedOdpNode.lat + 0.00015).toFixed(6)));
                        setLng(Number((selectedOdpNode.lng + 0.00015).toFixed(6)));
                      }}
                      className="text-[11px] font-medium text-sky-700 hover:underline"
                    >
                      Arahkan dekat {selectedOdpNode.code}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowMapPicker((prev) => !prev)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                      showMapPicker
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <MapPin className="w-3.5 h-3.5 text-emerald-600" />
                    {showMapPicker ? 'Sembunyikan Peta' : 'Pilih dari Peta'}
                  </button>
                </div>
              </div>

              {showMapPicker && (
                <LocationMapPicker
                  lat={lat}
                  lng={lng}
                  nodes={nodes}
                  selectedOdpId={odpId}
                  onChangeLocation={(nextLat, nextLng, resolvedAddr) => {
                    setLat(nextLat);
                    setLng(nextLng);
                    if (resolvedAddr && !address.trim()) {
                      setAddress(resolvedAddr);
                    }
                  }}
                  onSelectOdp={(nextId) => {
                    setOdpId(nextId);
                    const nextOdp = nextId ? nodeLookup[nextId] : undefined;
                    setOdpPortNumber(
                      nextOdp
                        ? pickFirstAvailableOdpPort(nextOdp, customers, editingCustomer?.id)
                        : undefined
                    );
                  }}
                />
              )}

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
                    className="w-full px-3 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-lg tabular-nums"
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
                    className="w-full px-3 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-lg tabular-nums"
                  />
                </div>
              </div>
            </div>

            {/* MikroTik Sync */}
            {mikrotikRouters.length > 0 && (
              <div className="p-3 bg-indigo-50/70 border border-indigo-200 rounded-lg space-y-2.5 text-xs">
                <div>
                  <label className="block font-medium text-indigo-950 mb-1">
                    Router MikroTik Tujuan
                  </label>
                  <select
                    value={routerId}
                    onChange={(e) => {
                      setRouterId(e.target.value);
                      setRouterPassword('');
                    }}
                    className="w-full px-3 py-2 bg-white border border-indigo-200 rounded-lg text-slate-800"
                  >
                    <option value="">-- Semua Router Siap --</option>
                    {mikrotikRouters.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name} ({r.host}:{r.apiPort}) ·{' '}
                        {savedRouterCredIds.includes(r.id) ? 'Siap' : 'Perlu sandi API'}
                      </option>
                    ))}
                  </select>
                </div>

                {needRouterPassword && (
                  <div className="space-y-1.5">
                    <input
                      type="password"
                      value={routerPassword}
                      onChange={(e) => setRouterPassword(e.target.value)}
                      placeholder="Password API Router MikroTik"
                      className="w-full px-3 py-1.5 font-mono bg-white border border-indigo-200 rounded-lg"
                    />
                    <label className="flex items-center gap-2 text-[11px] text-indigo-900 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={saveRouterCreds}
                        onChange={(e) => setSaveRouterCreds(e.target.checked)}
                        className="rounded border-indigo-300 text-sky-600"
                      />
                      Simpan sandi API router ke server
                    </label>
                  </div>
                )}

                <label className="flex items-center gap-2 text-indigo-950 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={syncToMikrotik}
                    onChange={(e) => setSyncToMikrotik(e.target.checked)}
                    className="rounded border-indigo-300 text-sky-600"
                  />
                  Langsung sinkronkan user ke MikroTik (/ip/hotspot/user tanpa limit jam)
                </label>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowFormModal(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={savingForm}
                className="px-4 py-2 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-700 rounded-lg disabled:opacity-50 whitespace-nowrap"
              >
                {savingForm
                  ? 'Menyimpan...'
                  : editingCustomer
                  ? 'Simpan Perubahan'
                  : 'Simpan & Sinkronkan'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Top-Up Saldo Modal */}
      {topUpTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleConfirmTopUp(e)}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-slate-900">Top-up Saldo Pelanggan</h3>
                <p className="text-xs text-slate-500">
                  {topUpTarget.fullName} · Saldo sekarang{' '}
                  <strong className="font-mono text-indigo-700">
                    {formatRupiah(topUpTarget.balance || 0)}
                  </strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTopUpTarget(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-sm">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Nominal Top-up (Rp)
                </label>
                <input
                  type="number"
                  min={1000}
                  step={1000}
                  required
                  value={topUpAmount}
                  onChange={(e) => setTopUpAmount(Number(e.target.value))}
                  className="w-full px-3 py-2 font-mono border border-slate-200 rounded-lg tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Metode Pembayaran Diterima
                </label>
                <select
                  value={topUpMethod}
                  onChange={(e) => setTopUpMethod(e.target.value as PaymentMethod)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                >
                  <option value="Tunai">Tunai</option>
                  <option value="QRIS">QRIS</option>
                  <option value="Transfer Bank">Transfer Bank</option>
                </select>
              </div>
              {topUpTarget.phone && topUpTarget.phone !== '-' && (
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={topUpSendWa}
                    onChange={(e) => setTopUpSendWa(e.target.checked)}
                    className="rounded border-slate-300 text-sky-600"
                  />
                  Kirim Faktur Pembayaran (PDF) via WhatsApp
                </label>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setTopUpTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={savingTopUp}
                className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg disabled:opacity-50"
              >
                {savingTopUp ? 'Menyimpan...' : 'Simpan Top-up Saldo'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-sm p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-red-700">Hapus Hotspot Rumahan?</h3>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Pelanggan <strong>{deleteTarget.fullName}</strong> (user{' '}
              <span className="font-mono">{deleteTarget.hotspotUsername || deleteTarget.pppoeUser}</span>)
              akan dihapus dari aplikasi, port ODP dibebaskan, dan akun dihapus dari MikroTik.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg disabled:opacity-50"
              >
                {deleting ? 'Menghapus...' : 'Ya, Hapus'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
