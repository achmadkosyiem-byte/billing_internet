import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Coins,
  ExternalLink,
  Gauge,
  Home,
  MessageSquare,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  Save,
  Search,
  Send,
  Server,
  Settings,
  ShoppingBag,
  Ticket,
  Trash2,
  X,
} from 'lucide-react';
import {
  addWaLog,
  createHotspotProfile,
  deleteHotspotProfile,
  deleteHotspotVoucher,
  generateHotspotBatch,
  sellHotspotVoucher,
  updateHotspotProfile,
  updateHotspotVoucher,
  updateVoucherSettings,
} from '../services/firestoreService';
import { getDefaultVoucherSettings } from '../services/localStoreService';
import {
  deleteHotspotProfileFromRouters,
  deleteHotspotVoucherFromRouters,
  fetchSavedMikrotikRouterIds,
  pushHotspotProfileToRouters,
  pushHotspotVouchersToRouters,
  syncUsersToRadiusServer,
} from '../services/syncOrchestrator';
import type {
  Customer,
  FinancialTransaction,
  HotspotProfile,
  HotspotSubTab,
  HotspotVoucher,
  MikrotikRouter,
  NetworkNode,
  PaymentMethod,
  VoucherCharType,
  VoucherSettings,
  VoucherStatus,
  VoucherUserMode,
  WaSettings,
} from '../types';
import { formatRupiah } from '../utils/format';
import { generateVoucherCredential } from '../utils/voucherGenerator';
import { buildWaWebUrl, renderWaTemplate, sendViaWaBot } from '../utils/whatsapp';
import { HotspotRumahanSection } from './HotspotRumahanSection';

interface HotspotViewProps {
  uid: string;
  cashierName: string;
  brandName: string;
  officeAddress?: string;
  whatsappNumber?: string;
  activeSubTab: HotspotSubTab;
  onSubTabChange: (tab: HotspotSubTab) => void;
  hotspotProfiles: HotspotProfile[];
  vouchers: HotspotVoucher[];
  transactions: FinancialTransaction[];
  waSettings: WaSettings;
  voucherSettings: VoucherSettings;
  mikrotikRouters?: MikrotikRouter[];
  customers?: Customer[];
  nodes?: NetworkNode[];
  onImpersonateCustomer?: (customer: Customer) => void;
}

export const HotspotView: React.FC<HotspotViewProps> = ({
  uid,
  cashierName,
  brandName,
  officeAddress,
  whatsappNumber,
  activeSubTab,
  onSubTabChange,
  hotspotProfiles,
  vouchers,
  transactions,
  waSettings,
  voucherSettings,
  mikrotikRouters = [],
  customers = [],
  nodes = [],
  onImpersonateCustomer,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'semua' | VoucherStatus>('semua');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('Tunai');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    tone: 'success' | 'warning' | 'error';
    text: string;
  } | null>(null);
  const [showBatchModal, setShowBatchModal] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [editingProfile, setEditingProfile] = useState<HotspotProfile | null>(null);
  const [editingVoucher, setEditingVoucher] = useState<HotspotVoucher | null>(null);
  const [deleteTargetVoucher, setDeleteTargetVoucher] = useState<HotspotVoucher | null>(null);
  const [savedRouterCredIds, setSavedRouterCredIds] = useState<string[]>([]);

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

  const pickDefaultRouter = (profileRouterId?: string): MikrotikRouter | undefined => {
    if (profileRouterId && routerById[profileRouterId]) {
      return routerById[profileRouterId];
    }
    return (
      mikrotikRouters.find((r) => savedRouterCredIds.includes(r.id) || r.status === 'terhubung') ||
      mikrotikRouters[0]
    );
  };

  const resolveProfileRouterLabel = (hp: HotspotProfile): string => {
    if (hp.mikrotikRouterName) return hp.mikrotikRouterName;
    if (hp.mikrotikRouterId && routerById[hp.mikrotikRouterId]) {
      return routerById[hp.mikrotikRouterId].name;
    }
    return '';
  };

  const resolveVoucherRouterLabel = (v: HotspotVoucher): string => {
    if (v.mikrotikRouterName) return v.mikrotikRouterName;
    if (v.mikrotikRouterId && routerById[v.mikrotikRouterId]) {
      return routerById[v.mikrotikRouterId].name;
    }
    const matchedProf = hotspotProfiles.find(
      (p) => p.name.trim().toLowerCase() === v.profileName.trim().toLowerCase()
    );
    if (matchedProf) return resolveProfileRouterLabel(matchedProf);
    return '';
  };

  const syncRadiusHotspotSafely = (
    profilesOverride?: HotspotProfile[],
    vouchersOverride?: HotspotVoucher[]
  ) => {
    void syncUsersToRadiusServer({
      pppoeProfiles: [],
      pppoeAccounts: [],
      customers: [],
      hotspotProfiles: profilesOverride || hotspotProfiles,
      hotspotVouchers: vouchersOverride || vouchers,
    }).catch(() => {});
  };

  // Batch generator state
  const [selectedProfileId, setSelectedProfileId] = useState(hotspotProfiles[0]?.id || '');
  const [quantity, setQuantity] = useState(voucherSettings.defaultCount || 10);
  const [soldBy, setSoldBy] = useState(voucherSettings.defaultSoldBy || 'Loket Utama');
  const [batchRouterId, setBatchRouterId] = useState('');
  const [batchRouterPassword, setBatchRouterPassword] = useState('');
  const [batchSaveCreds, setBatchSaveCreds] = useState(true);
  const [batchSyncToMikrotik, setBatchSyncToMikrotik] = useState(true);
  const [batchError, setBatchError] = useState('');
  const [generating, setGenerating] = useState(false);

  // Voucher edit modal state
  const [vEditCode, setVEditCode] = useState('');
  const [vEditPassword, setVEditPassword] = useState('');
  const [vEditProfileName, setVEditProfileName] = useState('');
  const [vEditDuration, setVEditDuration] = useState('');
  const [vEditSpeed, setVEditSpeed] = useState('');
  const [vEditPrice, setVEditPrice] = useState(5000);
  const [vEditStatus, setVEditStatus] = useState<VoucherStatus>('tersedia');
  const [vEditSoldBy, setVEditSoldBy] = useState('Loket Utama');
  const [vEditRouterId, setVEditRouterId] = useState('');
  const [vEditRouterPassword, setVEditRouterPassword] = useState('');
  const [vEditSaveCreds, setVEditSaveCreds] = useState(true);
  const [vEditSyncToMikrotik, setVEditSyncToMikrotik] = useState(true);
  const [vEditError, setVEditError] = useState('');
  const [savingVoucherEdit, setSavingVoucherEdit] = useState(false);
  const [deletingVoucher, setDeletingVoucher] = useState(false);

  // Voucher generation settings form state
  const [vsPrefix, setVsPrefix] = useState(voucherSettings.prefix);
  const [vsSeparator, setVsSeparator] = useState<'-' | '_' | ''>(voucherSettings.separator);
  const [vsCodeLength, setVsCodeLength] = useState(voucherSettings.codeLength);
  const [vsCharType, setVsCharType] = useState<VoucherCharType>(voucherSettings.charType);
  const [vsUserMode, setVsUserMode] = useState<VoucherUserMode>(voucherSettings.userMode);
  const [vsIncludeProfileCode, setVsIncludeProfileCode] = useState(voucherSettings.includeProfileCode);
  const [vsDefaultCount, setVsDefaultCount] = useState(voucherSettings.defaultCount);
  const [vsDefaultSoldBy, setVsDefaultSoldBy] = useState(voucherSettings.defaultSoldBy);
  const [vsHotspotDnsName, setVsHotspotDnsName] = useState(voucherSettings.hotspotDnsName);
  const [vsCardFooterNote, setVsCardFooterNote] = useState(voucherSettings.cardFooterNote);
  const [vsShowPriceOnCard, setVsShowPriceOnCard] = useState(voucherSettings.showPriceOnCard);
  const [vsCardsPerRow, setVsCardsPerRow] = useState(voucherSettings.cardsPerRow);
  const [savingVoucherSettings, setSavingVoucherSettings] = useState(false);
  const [previewNonce, setPreviewNonce] = useState(0);

  // Hotspot profile form state
  const [hpName, setHpName] = useState('');
  const [hpDuration, setHpDuration] = useState('6 Jam');
  const [hpSpeed, setHpSpeed] = useState('10M/10M');
  const [hpShared, setHpShared] = useState(1);
  const [hpPrice, setHpPrice] = useState(5000);
  const [hpValidity, setHpValidity] = useState('1 Hari');
  const [hpTargetRouterId, setHpTargetRouterId] = useState('');
  const [hpRouterPassword, setHpRouterPassword] = useState('');
  const [hpSaveCreds, setHpSaveCreds] = useState(true);
  const [hpSyncToMikrotik, setHpSyncToMikrotik] = useState(true);
  const [hpError, setHpError] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  // Kirim WA Voucher state
  const [waVoucherId, setWaVoucherId] = useState(vouchers[0]?.id || '');
  const [waPhone, setWaPhone] = useState('0812-8841-2201');
  const [waMessage, setWaMessage] = useState('');
  const [sendingWa, setSendingWa] = useState(false);
  const [waStatusNote, setWaStatusNote] = useState<{
    ok: boolean;
    message: string;
    fallbackUrl?: string;
  } | null>(null);

  useEffect(() => {
    setVsPrefix(voucherSettings.prefix);
    setVsSeparator(voucherSettings.separator);
    setVsCodeLength(voucherSettings.codeLength);
    setVsCharType(voucherSettings.charType);
    setVsUserMode(voucherSettings.userMode);
    setVsIncludeProfileCode(voucherSettings.includeProfileCode);
    setVsDefaultCount(voucherSettings.defaultCount);
    setVsDefaultSoldBy(voucherSettings.defaultSoldBy);
    setVsHotspotDnsName(voucherSettings.hotspotDnsName);
    setVsCardFooterNote(voucherSettings.cardFooterNote);
    setVsShowPriceOnCard(voucherSettings.showPriceOnCard);
    setVsCardsPerRow(voucherSettings.cardsPerRow);
    setQuantity(voucherSettings.defaultCount);
    setSoldBy(voucherSettings.defaultSoldBy);
  }, [voucherSettings]);

  useEffect(() => {
    if (!selectedProfileId && hotspotProfiles.length > 0) {
      setSelectedProfileId(hotspotProfiles[0].id);
    }
  }, [hotspotProfiles, selectedProfileId]);

  useEffect(() => {
    if (!waVoucherId && vouchers.length > 0) {
      setWaVoucherId(vouchers[0].id);
    }
  }, [vouchers, waVoucherId]);

  const selectedWaVoucher = useMemo(
    () => vouchers.find((v) => v.id === waVoucherId) || vouchers[0] || null,
    [vouchers, waVoucherId]
  );

  useEffect(() => {
    if (!selectedWaVoucher) return;
    setWaMessage(
      renderWaTemplate(waSettings.tplVoucher, {
        kode_voucher: selectedWaVoucher.code,
        profil: selectedWaVoucher.profileName,
        durasi: selectedWaVoucher.durationLabel,
        kecepatan: selectedWaVoucher.speedLimit,
        harga: formatRupiah(selectedWaVoucher.price),
        brand: brandName,
      })
    );
  }, [selectedWaVoucher, waSettings.tplVoucher, brandName]);

  const stats = useMemo(() => {
    const tersedia = vouchers.filter((v) => v.status === 'tersedia').length;
    const terpakai = vouchers.filter((v) => v.status === 'terpakai').length;
    const voucherIncome = transactions
      .filter((t) => t.type === 'pemasukan' && t.category === 'Voucher' && t.status === 'lunas')
      .reduce((acc, t) => acc + t.amount, 0);
    const stockValue = vouchers
      .filter((v) => v.status === 'tersedia')
      .reduce((acc, v) => acc + v.price, 0);
    return { tersedia, terpakai, voucherIncome, stockValue };
  }, [vouchers, transactions]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return vouchers.filter((v) => {
      const matchStatus = statusFilter === 'semua' || v.status === statusFilter;
      const routerLabel = resolveVoucherRouterLabel(v).toLowerCase();
      const matchSearch =
        !q ||
        v.code.toLowerCase().includes(q) ||
        v.profileName.toLowerCase().includes(q) ||
        v.soldBy.toLowerCase().includes(q) ||
        routerLabel.includes(q);
      return matchStatus && matchSearch;
    });
  }, [vouchers, search, statusFilter, hotspotProfiles, routerById]);

  const openCreateProfileModal = () => {
    const defRouter = pickDefaultRouter();
    setEditingProfile(null);
    setHpName('');
    setHpDuration('6 Jam');
    setHpSpeed('10M/10M');
    setHpShared(1);
    setHpPrice(5000);
    setHpValidity('1 Hari');
    setHpTargetRouterId(defRouter?.id || '');
    setHpRouterPassword('');
    setHpSaveCreds(true);
    setHpSyncToMikrotik(mikrotikRouters.length > 0);
    setHpError('');
    setShowProfileModal(true);
  };

  const openEditProfileModal = (hp: HotspotProfile) => {
    const defRouter = pickDefaultRouter(hp.mikrotikRouterId);
    setEditingProfile(hp);
    setHpName(hp.name);
    setHpDuration(hp.durationLabel);
    setHpSpeed(hp.speedLimit);
    setHpShared(hp.sharedUsers);
    setHpPrice(hp.price);
    setHpValidity(hp.validityLabel);
    setHpTargetRouterId(hp.mikrotikRouterId || defRouter?.id || '');
    setHpRouterPassword('');
    setHpSaveCreds(true);
    setHpSyncToMikrotik(mikrotikRouters.length > 0);
    setHpError('');
    setShowProfileModal(true);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = hpName.trim();
    if (!cleanName) return;
    setHpError('');
    setSavingProfile(true);
    try {
      const selectedRouter = hpTargetRouterId ? routerById[hpTargetRouterId] : undefined;
      let mkSyncedCount = 0;

      if (mikrotikRouters.length > 0 && hpSyncToMikrotik) {
        const mkRes = await pushHotspotProfileToRouters(mikrotikRouters, {
          targetRouterId: selectedRouter?.id,
          password: hpRouterPassword.trim() || undefined,
          saveCredentials: hpSaveCreds,
          oldName: editingProfile ? editingProfile.name : undefined,
          name: cleanName,
          rateLimit: hpSpeed.trim() || '5M/5M',
          sharedUsers: Number(hpShared) || 1,
          durationLabel: hpDuration.trim() || '3 Jam',
          validityLabel: hpValidity.trim() || '1 Hari',
        });
        if (mkRes.succeeded === 0) {
          setHpError(
            mkRes.errors[0] ||
              'Gagal menulis profil Hotspot ke MikroTik. Periksa IP/Port/Password API router atau hapus centang sinkronisasi MikroTik untuk simpan lokal.'
          );
          return;
        }
        mkSyncedCount = mkRes.succeeded;
        if (selectedRouter && hpRouterPassword.trim() && hpSaveCreds) {
          setSavedRouterCredIds((prev) =>
            prev.includes(selectedRouter.id) ? prev : [...prev, selectedRouter.id]
          );
        }
      }

      const payload = {
        name: cleanName,
        durationLabel: hpDuration.trim() || '3 Jam',
        speedLimit: hpSpeed.trim() || '5M/5M',
        sharedUsers: Number(hpShared) || 1,
        price: Number(hpPrice) || 0,
        validityLabel: hpValidity.trim() || '1 Hari',
        mikrotikRouterId: selectedRouter?.id || '',
        mikrotikRouterName: selectedRouter?.name || '',
      };

      if (editingProfile) {
        await updateHotspotProfile(editingProfile.id, payload, vouchers, editingProfile.name);
        const nextProfiles = hotspotProfiles.map((p) =>
          p.id === editingProfile.id ? { ...p, ...payload } : p
        );
        syncRadiusHotspotSafely(nextProfiles, vouchers);
        setNotice({
          tone: 'success',
          text: `Profil Hotspot "${cleanName}" diperbarui${
            mkSyncedCount > 0
              ? ` & ditulis ke MikroTik (${selectedRouter?.name || `${mkSyncedCount} router`})`
              : ''
          }.`,
        });
      } else {
        await createHotspotProfile(uid, payload);
        syncRadiusHotspotSafely(
          [...hotspotProfiles, { ...payload, id: `hsp_${Date.now()}`, ownerId: uid }],
          vouchers
        );
        setNotice({
          tone: 'success',
          text: `Profil Hotspot "${cleanName}" dibuat${
            mkSyncedCount > 0
              ? ` & langsung ditulis ke MikroTik (${selectedRouter?.name || `${mkSyncedCount} router`})`
              : ''
          }.`,
        });
      }
      setShowProfileModal(false);
    } finally {
      setSavingProfile(false);
    }
  };

  const handleDeleteProfileRow = async (hp: HotspotProfile) => {
    setBusyId(hp.id);
    setNotice(null);
    try {
      const mkDel =
        mikrotikRouters.length > 0
          ? await deleteHotspotProfileFromRouters(mikrotikRouters, {
              profileName: hp.name,
              targetRouterId: hp.mikrotikRouterId,
            })
          : { attempted: 0, succeeded: 0, deleted: 0, errors: [] as string[] };

      await deleteHotspotProfile(hp.id);
      const nextProfiles = hotspotProfiles.filter((item) => item.id !== hp.id);
      syncRadiusHotspotSafely(nextProfiles, vouchers);

      if (mkDel.errors.length > 0) {
        setNotice({
          tone: 'warning',
          text: `Profil Hotspot "${hp.name}" dihapus dari aplikasi, namun MikroTik gagal: ${mkDel.errors.join('; ')}.`,
        });
      } else if ((mkDel.deleted ?? 0) > 0) {
        setNotice({
          tone: 'success',
          text: `Profil Hotspot "${hp.name}" dihapus dari aplikasi & MikroTik (${mkDel.succeeded} router).`,
        });
      } else {
        setNotice({
          tone: 'success',
          text: `Profil Hotspot "${hp.name}" berhasil dihapus.`,
        });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleSellVoucher = async (voucher: HotspotVoucher) => {
    setBusyId(voucher.id);
    setNotice(null);
    try {
      await sellHotspotVoucher(uid, voucher, cashierName, paymentMethod);
      setNotice({
        tone: 'success',
        text: `Voucher ${voucher.code} (${voucher.profileName}) terjual via ${paymentMethod} dan tercatat di Laporan Keuangan.`,
      });
    } finally {
      setBusyId(null);
    }
  };

  const openGenerateBatchModal = () => {
    const prof = hotspotProfiles.find((p) => p.id === selectedProfileId) || hotspotProfiles[0];
    const defRouter = pickDefaultRouter(prof?.mikrotikRouterId);
    setQuantity(voucherSettings.defaultCount || 10);
    setSoldBy(voucherSettings.defaultSoldBy || 'Loket Utama');
    setBatchRouterId(defRouter?.id || '');
    setBatchRouterPassword('');
    setBatchSaveCreds(true);
    setBatchSyncToMikrotik(mikrotikRouters.length > 0);
    setBatchError('');
    setShowBatchModal(true);
  };

  const handleGenerateBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    setGenerating(true);
    setBatchError('');
    setNotice(null);
    const profile =
      hotspotProfiles.find((p) => p.id === selectedProfileId) ||
      hotspotProfiles[0] || {
        name: 'Paket 3 Jam',
        durationLabel: '3 Jam',
        speedLimit: '5M/5M',
        price: 3000,
      };
    const selectedRouter = batchRouterId ? routerById[batchRouterId] : undefined;

    try {
      const created = await generateHotspotBatch(uid, {
        count: quantity,
        profileName: profile.name,
        durationLabel: profile.durationLabel,
        speedLimit: profile.speedLimit,
        price: profile.price,
        soldBy: soldBy.trim() || voucherSettings.defaultSoldBy || 'Loket Utama',
        voucherSettings,
        mikrotikRouterId: selectedRouter?.id || '',
        mikrotikRouterName: selectedRouter?.name || '',
      });

      let mkNote = '';
      let tone: 'success' | 'warning' = 'success';
      if (mikrotikRouters.length > 0 && batchSyncToMikrotik) {
        const mkRes = await pushHotspotVouchersToRouters(mikrotikRouters, {
          targetRouterId: selectedRouter?.id,
          routerPassword: batchRouterPassword.trim() || undefined,
          saveCredentials: batchSaveCreds,
          users: created.map((v) => ({
            code: v.code,
            password: v.password || v.code,
            profileName: v.profileName,
            durationLabel: v.durationLabel,
            speedLimit: v.speedLimit,
            status: v.status,
            comment: `${v.soldBy} · ${v.durationLabel}`,
          })),
        });
        if (mkRes.succeeded > 0) {
          mkNote = ` · Langsung ditulis ke MikroTik (${
            selectedRouter?.name || `${mkRes.succeeded} router`
          })`;
          if (selectedRouter && batchRouterPassword.trim() && batchSaveCreds) {
            setSavedRouterCredIds((prev) =>
              prev.includes(selectedRouter.id) ? prev : [...prev, selectedRouter.id]
            );
          }
        } else {
          tone = 'warning';
          mkNote = ` · Catatan MikroTik: ${mkRes.errors[0] || 'belum tersinkron ke router'}`;
        }
      }

      syncRadiusHotspotSafely(hotspotProfiles, [...created, ...vouchers]);
      setShowBatchModal(false);
      setNotice({
        tone,
        text: `Berhasil membuat ${created.length} voucher hotspot untuk profil ${profile.name}${mkNote}.`,
      });
    } finally {
      setGenerating(false);
    }
  };

  const openEditVoucherModal = (v: HotspotVoucher) => {
    const matchedProf = hotspotProfiles.find(
      (p) => p.name.trim().toLowerCase() === v.profileName.trim().toLowerCase()
    );
    const defRouter = pickDefaultRouter(v.mikrotikRouterId || matchedProf?.mikrotikRouterId);
    setEditingVoucher(v);
    setVEditCode(v.code);
    setVEditPassword(v.password || '');
    setVEditProfileName(v.profileName);
    setVEditDuration(v.durationLabel);
    setVEditSpeed(v.speedLimit);
    setVEditPrice(v.price);
    setVEditStatus(v.status);
    setVEditSoldBy(v.soldBy);
    setVEditRouterId(v.mikrotikRouterId || defRouter?.id || '');
    setVEditRouterPassword('');
    setVEditSaveCreds(true);
    setVEditSyncToMikrotik(mikrotikRouters.length > 0);
    setVEditError('');
  };

  const handleSaveVoucherEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingVoucher) return;
    const cleanCode = vEditCode.trim();
    if (cleanCode.length < 2) {
      setVEditError('Kode voucher / username wajib diisi minimal 2 karakter.');
      return;
    }
    const cleanProfile = vEditProfileName.trim() || 'default';
    setVEditError('');
    setSavingVoucherEdit(true);

    try {
      const selectedRouter = vEditRouterId ? routerById[vEditRouterId] : undefined;
      let mkSyncedCount = 0;

      if (mikrotikRouters.length > 0 && vEditSyncToMikrotik) {
        const mkRes = await pushHotspotVouchersToRouters(mikrotikRouters, {
          targetRouterId: selectedRouter?.id,
          routerPassword: vEditRouterPassword.trim() || undefined,
          saveCredentials: vEditSaveCreds,
          users: [
            {
              oldCode: editingVoucher.code,
              code: cleanCode,
              password: vEditPassword.trim() || cleanCode,
              profileName: cleanProfile,
              durationLabel: vEditDuration.trim() || editingVoucher.durationLabel,
              speedLimit: vEditSpeed.trim() || editingVoucher.speedLimit,
              status: vEditStatus,
              comment: `${vEditSoldBy.trim() || 'Loket Utama'} · ${
                vEditDuration.trim() || editingVoucher.durationLabel
              }`,
            },
          ],
        });
        if (mkRes.succeeded === 0) {
          setVEditError(
            mkRes.errors[0] ||
              'Gagal memperbarui voucher di MikroTik. Periksa koneksi/sandi API atau hapus centang sinkronisasi MikroTik.'
          );
          return;
        }
        mkSyncedCount = mkRes.succeeded;
        if (selectedRouter && vEditRouterPassword.trim() && vEditSaveCreds) {
          setSavedRouterCredIds((prev) =>
            prev.includes(selectedRouter.id) ? prev : [...prev, selectedRouter.id]
          );
        }
      }

      const payload = {
        code: cleanCode,
        password: vEditPassword.trim() || undefined,
        profileName: cleanProfile,
        durationLabel: vEditDuration.trim() || editingVoucher.durationLabel,
        speedLimit: vEditSpeed.trim() || editingVoucher.speedLimit,
        price: Number(vEditPrice) || 0,
        status: vEditStatus,
        soldBy: vEditSoldBy.trim() || 'Loket Utama',
        mikrotikRouterId: selectedRouter?.id || '',
        mikrotikRouterName: selectedRouter?.name || '',
      };

      await updateHotspotVoucher(editingVoucher.id, payload);
      const nextVouchers = vouchers.map((item) =>
        item.id === editingVoucher.id ? { ...item, ...payload } : item
      );
      syncRadiusHotspotSafely(hotspotProfiles, nextVouchers);
      setEditingVoucher(null);
      setNotice({
        tone: 'success',
        text: `Voucher ${cleanCode} berhasil diperbarui${
          mkSyncedCount > 0
            ? ` & tersinkron ke MikroTik (${selectedRouter?.name || `${mkSyncedCount} router`})`
            : ''
        }.`,
      });
    } finally {
      setSavingVoucherEdit(false);
    }
  };

  const handleConfirmDeleteVoucher = async () => {
    if (!deleteTargetVoucher) return;
    setDeletingVoucher(true);
    setNotice(null);
    try {
      const targetRouterId =
        deleteTargetVoucher.mikrotikRouterId ||
        hotspotProfiles.find(
          (p) => p.name.trim().toLowerCase() === deleteTargetVoucher.profileName.trim().toLowerCase()
        )?.mikrotikRouterId;

      const mkDel =
        mikrotikRouters.length > 0
          ? await deleteHotspotVoucherFromRouters(mikrotikRouters, {
              code: deleteTargetVoucher.code,
              targetRouterId,
            })
          : { attempted: 0, succeeded: 0, deleted: 0, errors: [] as string[] };

      await deleteHotspotVoucher(deleteTargetVoucher.id);
      const nextVouchers = vouchers.filter((item) => item.id !== deleteTargetVoucher.id);
      syncRadiusHotspotSafely(hotspotProfiles, nextVouchers);

      if (mkDel.errors.length > 0) {
        setNotice({
          tone: 'warning',
          text: `Voucher ${deleteTargetVoucher.code} dihapus di aplikasi, namun gagal dihapus di MikroTik: ${mkDel.errors.join('; ')}.`,
        });
      } else if ((mkDel.deleted ?? 0) > 0) {
        setNotice({
          tone: 'success',
          text: `Voucher ${deleteTargetVoucher.code} berhasil dihapus dari aplikasi & MikroTik (${mkDel.succeeded} router).`,
        });
      } else {
        setNotice({
          tone: 'success',
          text: `Voucher ${deleteTargetVoucher.code} berhasil dihapus.`,
        });
      }
      setDeleteTargetVoucher(null);
    } finally {
      setDeletingVoucher(false);
    }
  };

  const previewSamples = useMemo(() => {
    const sampleProfile = hotspotProfiles[0]?.name || 'Paket 3 Jam';
    const draftRule = {
      prefix: vsPrefix,
      separator: vsSeparator,
      codeLength: vsCodeLength,
      charType: vsCharType,
      userMode: vsUserMode,
      includeProfileCode: vsIncludeProfileCode,
    };
    return [
      generateVoucherCredential(draftRule, sampleProfile),
      generateVoucherCredential(draftRule, sampleProfile),
      generateVoucherCredential(draftRule, sampleProfile),
    ];
  }, [
    vsPrefix,
    vsSeparator,
    vsCodeLength,
    vsCharType,
    vsUserMode,
    vsIncludeProfileCode,
    hotspotProfiles,
    previewNonce,
  ]);

  const handleSaveVoucherSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingVoucherSettings(true);
    setNotice(null);
    try {
      await updateVoucherSettings(uid, {
        prefix: vsPrefix,
        separator: vsSeparator,
        codeLength: Number(vsCodeLength) || 6,
        charType: vsCharType,
        userMode: vsUserMode,
        includeProfileCode: vsIncludeProfileCode,
        defaultCount: Number(vsDefaultCount) || 10,
        defaultSoldBy: vsDefaultSoldBy.trim() || 'Loket Utama',
        hotspotDnsName: vsHotspotDnsName.trim(),
        cardFooterNote: vsCardFooterNote.trim(),
        showPriceOnCard: vsShowPriceOnCard,
        cardsPerRow: Number(vsCardsPerRow) || 3,
      });
      setNotice({
        tone: 'success',
        text: 'Pengaturan generate & cetak voucher berhasil disimpan.',
      });
    } finally {
      setSavingVoucherSettings(false);
    }
  };

  const handleResetVoucherSettings = () => {
    const def = getDefaultVoucherSettings();
    setVsPrefix(def.prefix);
    setVsSeparator(def.separator);
    setVsCodeLength(def.codeLength);
    setVsCharType(def.charType);
    setVsUserMode(def.userMode);
    setVsIncludeProfileCode(def.includeProfileCode);
    setVsDefaultCount(def.defaultCount);
    setVsDefaultSoldBy(def.defaultSoldBy);
    setVsHotspotDnsName(def.hotspotDnsName);
    setVsCardFooterNote(def.cardFooterNote);
    setVsShowPriceOnCard(def.showPriceOnCard);
    setVsCardsPerRow(def.cardsPerRow);
    setPreviewNonce((n) => n + 1);
  };

  const handleSendVoucherWa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!waPhone.trim() || !waMessage.trim()) return;
    setSendingWa(true);
    setWaStatusNote(null);
    try {
      const res = await sendViaWaBot(waPhone, waMessage);
      if (res.ok) {
        await addWaLog(uid, {
          recipient: res.recipient || waPhone,
          templateType: 'Kirim Voucher Hotspot',
          message: waMessage,
          channel: 'baileys-bot',
          status: 'terkirim',
          detail: `Kode ${selectedWaVoucher?.code || ''} dikirim via Bot WA`,
        });
        setWaStatusNote({
          ok: true,
          message: `Voucher ${selectedWaVoucher?.code || ''} berhasil dikirim ke ${res.recipient || waPhone} via Bot WhatsApp.`,
        });
      } else {
        const fallbackUrl = buildWaWebUrl(waPhone, waMessage);
        await addWaLog(uid, {
          recipient: waPhone,
          templateType: 'Kirim Voucher Hotspot',
          message: waMessage,
          channel: 'wa-web',
          status: 'gagal',
          detail: res.error || 'Bot WhatsApp belum terhubung',
        });
        setWaStatusNote({
          ok: false,
          message:
            res.error ||
            'Bot WhatsApp belum terhubung. Scan QR di menu Pengaturan WA atau kirim lewat WhatsApp Web.',
          fallbackUrl,
        });
      }
    } finally {
      setSendingWa(false);
    }
  };

  const profileNeedPassword = Boolean(
    hpTargetRouterId && !savedRouterCredIds.includes(hpTargetRouterId)
  );
  const batchNeedPassword = Boolean(
    batchRouterId && !savedRouterCredIds.includes(batchRouterId)
  );
  const vEditNeedPassword = Boolean(
    vEditRouterId && !savedRouterCredIds.includes(vEditRouterId)
  );

  return (
    <div className="space-y-6">
      {/* Submenu Switcher */}
      <div className="print:hidden flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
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
            Profil Hotspot
          </button>
          <button
            type="button"
            onClick={() => onSubTabChange('voucher')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              activeSubTab === 'voucher'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Ticket className="w-3.5 h-3.5 text-sky-600" />
            Voucher Hotspot
          </button>
          <button
            type="button"
            onClick={() => onSubTabChange('rumahan')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              activeSubTab === 'rumahan'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Home className="w-3.5 h-3.5 text-sky-600" />
            Hotspot Rumahan
          </button>
          <button
            type="button"
            onClick={() => onSubTabChange('pengaturan')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              activeSubTab === 'pengaturan'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Settings className="w-3.5 h-3.5 text-sky-600" />
            Pengaturan Voucher
          </button>
          <button
            type="button"
            onClick={() => onSubTabChange('kirim_wa')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              activeSubTab === 'kirim_wa'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5 text-sky-600" />
            Kirim WA
          </button>
        </div>

        <div className="text-xs text-slate-500 tabular-nums">
          {hotspotProfiles.length} Profil Hotspot · {stats.tersedia} Voucher Siap Jual ·{' '}
          {customers.filter((c) => c.serviceType === 'hotspot_rumahan').length} Hotspot Rumahan
        </div>
      </div>

      {/* KPI Strip (Voucher & Profil) */}
      {activeSubTab !== 'rumahan' && (
      <div className="print:hidden grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Stok Voucher Tersedia</span>
            <Ticket className="w-4 h-4 text-sky-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {stats.tersedia}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            Nilai stok {formatRupiah(stats.stockValue)}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Voucher Terjual / Terpakai</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-emerald-700 tabular-nums">
            {stats.terpakai}
          </div>
          <div className="mt-1 text-xs text-slate-500">Total kode aktif terjual</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Omzet Voucher Tercatat</span>
            <Coins className="w-4 h-4 text-sky-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {formatRupiah(stats.voucherIncome)}
          </div>
          <div className="mt-1 text-xs text-slate-500">Masuk ke kas real-time</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500 mb-1.5">Metode Bayar Penjualan Cepat</div>
          <select
            value={paymentMethod}
            onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
            className="w-full px-3 py-1.5 text-xs font-medium border border-slate-200 rounded-lg bg-slate-50"
          >
            <option value="Tunai">Tunai Loket</option>
            <option value="QRIS">QRIS Instan</option>
            <option value="Transfer Bank">Transfer Bank</option>
          </select>
        </div>
      </div>
      )}

      {notice && (
        <div
          className={`print:hidden p-3.5 border text-xs rounded-lg flex items-center justify-between gap-2 ${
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

      {/* SUBTAB 1: PROFIL HOTSPOT */}
      {activeSubTab === 'profil' && (
        <>
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm font-semibold text-slate-900">Daftar Profil Hotspot</div>
            <button
              type="button"
              onClick={openCreateProfileModal}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              Tambah Profil Hotspot
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">Nama Profil</th>
                    <th className="py-3 px-4">Durasi Sesi</th>
                    <th className="py-3 px-4">Limit Kecepatan</th>
                    <th className="py-3 px-4">Shared Device</th>
                    <th className="py-3 px-4">Masa Berlaku</th>
                    <th className="py-3 px-4">Router MikroTik</th>
                    <th className="py-3 px-4">Harga Jual</th>
                    <th className="py-3 px-4 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {hotspotProfiles.map((hp) => {
                    const routerLabel = resolveProfileRouterLabel(hp);
                    return (
                      <tr key={hp.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-semibold text-slate-900">{hp.name}</td>
                        <td className="py-3 px-4 text-slate-700">{hp.durationLabel}</td>
                        <td className="py-3 px-4 font-mono text-sky-700 font-semibold">
                          {hp.speedLimit}
                        </td>
                        <td className="py-3 px-4 tabular-nums text-slate-700">
                          {hp.sharedUsers} perangkat
                        </td>
                        <td className="py-3 px-4 text-slate-600">{hp.validityLabel}</td>
                        <td className="py-3 px-4">
                          {routerLabel ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-md whitespace-nowrap">
                              <Server className="w-3 h-3 text-indigo-600 shrink-0" />
                              {routerLabel}
                            </span>
                          ) : (
                            <span className="text-[11px] text-slate-400">Semua / Lokal</span>
                          )}
                        </td>
                        <td className="py-3 px-4 font-semibold text-slate-900 tabular-nums">
                          {formatRupiah(hp.price)}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditProfileModal(hp)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-sky-700 bg-sky-50 hover:bg-sky-100 rounded-md whitespace-nowrap"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              Edit
                            </button>
                            <button
                              type="button"
                              disabled={busyId === hp.id}
                              onClick={() => void handleDeleteProfileRow(hp)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs text-red-700 hover:bg-red-50 rounded-md disabled:opacity-50 whitespace-nowrap"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              {busyId === hp.id ? 'Menghapus...' : 'Hapus'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {hotspotProfiles.length === 0 && (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-500">
                        Belum ada profil hotspot terdaftar.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* SUBTAB 2: VOUCHER HOTSPOT */}
      {activeSubTab === 'voucher' && (
        <>
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3 flex-1">
              <div className="relative flex-1 min-w-[200px] max-w-sm">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari kode voucher, paket, mitra, atau router..."
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500"
                />
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                {(['semua', 'tersedia', 'terpakai', 'kadaluarsa'] as const).map((st) => (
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

            <div className="print:hidden flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => onSubTabChange('pengaturan')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap"
              >
                <Settings className="w-3.5 h-3.5 text-sky-600" />
                Pengaturan Generate
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                Cetak Kartu Voucher
              </button>
              <button
                type="button"
                onClick={openGenerateBatchModal}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                Generate Batch Voucher
              </button>
            </div>
          </div>

          <div className="print:hidden bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">Kode Voucher / Login</th>
                    <th className="py-3 px-4">Paket &amp; Durasi</th>
                    <th className="py-3 px-4">Limit Kecepatan</th>
                    <th className="py-3 px-4">Harga</th>
                    <th className="py-3 px-4">Loket / Mitra</th>
                    <th className="py-3 px-4">Router MikroTik</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {filtered.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-slate-500">
                        Belum ada voucher hotspot untuk filter ini.
                      </td>
                    </tr>
                  ) : (
                    filtered.map((v) => {
                      const routerLabel = resolveVoucherRouterLabel(v);
                      return (
                        <tr key={v.id} className="hover:bg-slate-50/70">
                          <td className="py-3 px-4">
                            <div className="font-mono font-bold text-slate-900">{v.code}</div>
                            {v.password && (
                              <div className="font-mono text-[11px] text-slate-500">
                                Pass: {v.password}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-semibold text-slate-900">{v.profileName}</div>
                            <div className="text-slate-500">Masa aktif {v.durationLabel}</div>
                          </td>
                          <td className="py-3 px-4 font-mono text-slate-700">{v.speedLimit}</td>
                          <td className="py-3 px-4 font-semibold text-slate-900 tabular-nums">
                            {formatRupiah(v.price)}
                          </td>
                          <td className="py-3 px-4 text-slate-600">{v.soldBy}</td>
                          <td className="py-3 px-4">
                            {routerLabel ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-md whitespace-nowrap">
                                <Server className="w-3 h-3 text-indigo-600 shrink-0" />
                                MikroTik: {routerLabel}
                              </span>
                            ) : (
                              <span className="inline-flex items-center px-2 py-0.5 text-[11px] font-medium text-slate-500 bg-slate-100 rounded-md whitespace-nowrap">
                                Lokal
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                                v.status === 'tersedia'
                                  ? 'bg-sky-50 text-sky-700'
                                  : v.status === 'terpakai'
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-red-50 text-red-700'
                              }`}
                            >
                              {v.status === 'tersedia'
                                ? 'Tersedia'
                                : v.status === 'terpakai'
                                ? 'Terjual'
                                : 'Kadaluarsa'}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right">
                            <div className="inline-flex items-center justify-end gap-1.5 flex-wrap">
                              {v.status === 'tersedia' && (
                                <button
                                  type="button"
                                  disabled={busyId === v.id}
                                  onClick={() => void handleSellVoucher(v)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-700 rounded-md disabled:opacity-50 whitespace-nowrap"
                                >
                                  <ShoppingBag className="w-3.5 h-3.5" />
                                  {busyId === v.id ? 'Memproses...' : 'Jual'}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => openEditVoucherModal(v)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-md whitespace-nowrap"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTargetVoucher(v)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 rounded-md whitespace-nowrap"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                Hapus
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setWaVoucherId(v.id);
                                  onSubTabChange('kirim_wa');
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded-md whitespace-nowrap"
                              >
                                <MessageSquare className="w-3.5 h-3.5" />
                                Kirim WA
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

          {/* Printable Voucher Cards Grid */}
          <div
            className={`hidden print:grid gap-3 ${
              voucherSettings.cardsPerRow === 2
                ? 'grid-cols-2'
                : voucherSettings.cardsPerRow === 4
                ? 'grid-cols-4'
                : 'grid-cols-3'
            }`}
          >
            {filtered.map((v) => (
              <div
                key={`print_${v.id}`}
                className="border border-slate-400 rounded-lg p-3 text-slate-900 break-inside-avoid space-y-1.5"
              >
                <div className="flex items-center justify-between border-b border-slate-300 pb-1">
                  <span className="text-[11px] font-bold uppercase tracking-wide">{brandName}</span>
                  {voucherSettings.showPriceOnCard && (
                    <span className="text-[11px] font-bold tabular-nums">
                      {formatRupiah(v.price)}
                    </span>
                  )}
                </div>
                <div className="text-[10px] text-slate-600">
                  {v.profileName} · {v.durationLabel} · {v.speedLimit}
                </div>
                <div className="bg-slate-100 border border-slate-300 rounded px-2 py-1.5 text-center">
                  <div className="text-[9px] uppercase text-slate-500">
                    {v.password ? 'Username' : 'Kode Voucher'}
                  </div>
                  <div className="font-mono text-sm font-bold tracking-wider">{v.code}</div>
                  {v.password && (
                    <div className="font-mono text-xs text-slate-800 mt-0.5">
                      Pass: <span className="font-bold">{v.password}</span>
                    </div>
                  )}
                </div>
                {voucherSettings.hotspotDnsName && (
                  <div className="text-[10px] font-mono text-center text-slate-700">
                    Login: {voucherSettings.hotspotDnsName}
                  </div>
                )}
                {voucherSettings.cardFooterNote && (
                  <div className="text-[9px] text-center text-slate-500 leading-tight">
                    {voucherSettings.cardFooterNote}
                  </div>
                )}
              </div>
            ))}
          </div>
        </>
      )}

      {/* SUBTAB 2B: PENGATURAN GENERATE VOUCHER */}
      {activeSubTab === 'pengaturan' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <form
            onSubmit={(e) => void handleSaveVoucherSettings(e)}
            className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-6 space-y-6"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <h2 className="text-base font-semibold text-slate-900">
                Pengaturan Generate &amp; Cetak Voucher
              </h2>
              <button
                type="button"
                onClick={handleResetVoucherSettings}
                className="px-3 py-1.5 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                Reset Default
              </button>
            </div>

            {/* Format Kode */}
            <div className="space-y-4">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                1. Format &amp; Pola Kode Voucher
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Awalan / Prefix Kode
                  </label>
                  <input
                    type="text"
                    maxLength={16}
                    value={vsPrefix}
                    onChange={(e) => setVsPrefix(e.target.value)}
                    placeholder="IQO (kosongkan jika tanpa prefix)"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Pemisah Segmen
                  </label>
                  <select
                    value={vsSeparator}
                    onChange={(e) => setVsSeparator(e.target.value as '-' | '_' | '')}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="-">Tanda Hubung (-)</option>
                    <option value="_">Garis Bawah (_)</option>
                    <option value="">Tanpa Pemisah</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Panjang Kode Acak (4–16)
                  </label>
                  <input
                    type="number"
                    min={4}
                    max={16}
                    required
                    value={vsCodeLength}
                    onChange={(e) => setVsCodeLength(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Jenis Karakter Kode
                  </label>
                  <select
                    value={vsCharType}
                    onChange={(e) => setVsCharType(e.target.value as VoucherCharType)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="alnum_upper">Huruf Kapital + Angka (A-Z, 2-9)</option>
                    <option value="alpha_upper">Huruf Kapital Saja (A-Z)</option>
                    <option value="alpha_lower">Huruf Kecil Saja (a-z)</option>
                    <option value="numeric">Angka Saja (0-9)</option>
                    <option value="alnum_mixed">Campuran Besar/Kecil + Angka</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Mode Login Hotspot
                  </label>
                  <select
                    value={vsUserMode}
                    onChange={(e) => setVsUserMode(e.target.value as VoucherUserMode)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="vc">Kode Voucher Tunggal (Username = Password)</option>
                    <option value="up">Username &amp; Password Terpisah</option>
                  </select>
                </div>
              </div>

              <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={vsIncludeProfileCode}
                  onChange={(e) => setVsIncludeProfileCode(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-sky-600"
                />
                Sertakan singkatan nama profil hotspot di dalam kode voucher (mis. IQO-P3J-...)
              </label>
            </div>

            {/* Default Batch & Loket */}
            <div className="pt-4 border-t border-slate-200 space-y-4">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                2. Default Generate Batch
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Jumlah Default per Generate (1–100)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    required
                    value={vsDefaultCount}
                    onChange={(e) => setVsDefaultCount(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Loket / Mitra Penjual Default
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={vsDefaultSoldBy}
                    onChange={(e) => setVsDefaultSoldBy(e.target.value)}
                    placeholder="Loket Utama"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
              </div>
            </div>

            {/* Pengaturan Cetak Kartu */}
            <div className="pt-4 border-t border-slate-200 space-y-4">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                3. Pengaturan Cetak Kartu Voucher
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    DNS / Link Portal Login Hotspot
                  </label>
                  <input
                    type="text"
                    maxLength={120}
                    value={vsHotspotDnsName}
                    onChange={(e) => setVsHotspotDnsName(e.target.value)}
                    placeholder="hotspot.iqomedia.id"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Kolom Cetak per Baris
                  </label>
                  <select
                    value={vsCardsPerRow}
                    onChange={(e) => setVsCardsPerRow(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    <option value={2}>2 Kartu / Baris (Besar)</option>
                    <option value={3}>3 Kartu / Baris (Standar)</option>
                    <option value={4}>4 Kartu / Baris (Hemat Kertas)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Catatan Kaki Kartu Voucher
                </label>
                <input
                  type="text"
                  maxLength={160}
                  value={vsCardFooterNote}
                  onChange={(e) => setVsCardFooterNote(e.target.value)}
                  placeholder="Buka browser ke hotspot.iqomedia.id untuk login Wi-Fi"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>

              <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={vsShowPriceOnCard}
                  onChange={(e) => setVsShowPriceOnCard(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-sky-600"
                />
                Tampilkan harga jual di kartu cetak voucher
              </label>
            </div>

            <div className="pt-2 flex flex-wrap items-center gap-3">
              <button
                type="submit"
                disabled={savingVoucherSettings}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-700 rounded-lg disabled:opacity-50"
              >
                <Save className="w-4 h-4" />
                {savingVoucherSettings ? 'Menyimpan...' : 'Simpan Pengaturan Voucher'}
              </button>
              <button
                type="button"
                onClick={() => onSubTabChange('voucher')}
                className="px-4 py-2.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                Ke Daftar &amp; Generate Voucher
              </button>
            </div>
          </form>

          {/* Live Preview Panel */}
          <div className="space-y-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">Preview Kode Generate</h3>
                  <p className="text-[11px] text-slate-500">Simulasi hasil kode sesuai pengaturan</p>
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewNonce((n) => n + 1)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-sky-700 bg-sky-50 hover:bg-sky-100 rounded-md"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Acak
                </button>
              </div>

              <div className="space-y-2">
                {previewSamples.map((sample, idx) => (
                  <div
                    key={idx}
                    className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between gap-2"
                  >
                    <div>
                      <div className="text-[10px] text-slate-500">
                        {vsUserMode === 'up' ? 'Username' : `Contoh #${idx + 1}`}
                      </div>
                      <div className="font-mono text-xs font-bold text-slate-900">{sample.code}</div>
                    </div>
                    {sample.password && (
                      <div className="text-right">
                        <div className="text-[10px] text-slate-500">Password</div>
                        <div className="font-mono text-xs font-semibold text-sky-700">
                          {sample.password}
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="text-sm font-semibold text-slate-900">Preview Kartu Cetak</div>
              <div className="border-2 border-dashed border-slate-300 rounded-lg p-3.5 space-y-2 bg-slate-50/60">
                <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
                  <span className="text-xs font-bold uppercase text-slate-900">{brandName}</span>
                  {vsShowPriceOnCard && (
                    <span className="text-xs font-bold text-sky-700 tabular-nums">
                      {formatRupiah(hotspotProfiles[0]?.price || 3000)}
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-slate-600">
                  {hotspotProfiles[0]?.name || 'Paket 3 Jam'} ·{' '}
                  {hotspotProfiles[0]?.durationLabel || '3 Jam'} ·{' '}
                  {hotspotProfiles[0]?.speedLimit || '5M/5M'}
                </div>
                <div className="bg-white border border-slate-200 rounded-md px-3 py-2 text-center">
                  <div className="text-[10px] uppercase text-slate-400">
                    {vsUserMode === 'up' ? 'Username' : 'Kode Voucher'}
                  </div>
                  <div className="font-mono text-sm font-bold text-slate-900 tracking-wider">
                    {previewSamples[0]?.code}
                  </div>
                  {previewSamples[0]?.password && (
                    <div className="font-mono text-xs text-slate-700 mt-1">
                      Pass: <span className="font-bold">{previewSamples[0].password}</span>
                    </div>
                  )}
                </div>
                {vsHotspotDnsName && (
                  <div className="text-[11px] font-mono text-center text-slate-700">
                    Login: {vsHotspotDnsName}
                  </div>
                )}
                {vsCardFooterNote && (
                  <div className="text-[10px] text-center text-slate-500">{vsCardFooterNote}</div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB 3: KIRIM WA VOUCHER */}
      {activeSubTab === 'kirim_wa' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 max-w-2xl space-y-5">
          <h2 className="text-base font-semibold text-slate-900">
            Kirim Voucher Hotspot via WhatsApp
          </h2>

          {waStatusNote && (
            <div
              className={`p-3.5 rounded-lg border text-xs space-y-2 ${
                waStatusNote.ok
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-amber-50 border-amber-200 text-amber-900'
              }`}
            >
              <div>{waStatusNote.message}</div>
              {waStatusNote.fallbackUrl && (
                <a
                  href={waStatusNote.fallbackUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 font-semibold text-sky-700 hover:underline"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Kirim Lewat WhatsApp Web (wa.me)
                </a>
              )}
            </div>
          )}

          <form onSubmit={(e) => void handleSendVoucherWa(e)} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Pilih Kode Voucher
                </label>
                <select
                  value={waVoucherId}
                  onChange={(e) => setWaVoucherId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white font-mono"
                >
                  {vouchers.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.code} — {v.profileName} ({formatRupiah(v.price)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Nomor WhatsApp Pembeli
                </label>
                <input
                  type="text"
                  required
                  value={waPhone}
                  onChange={(e) => setWaPhone(e.target.value)}
                  placeholder="0812-xxxx-xxxx"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Pesan WhatsApp (Sesuai Template Pengaturan WA)
              </label>
              <textarea
                rows={5}
                required
                value={waMessage}
                onChange={(e) => setWaMessage(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="submit"
                disabled={sendingWa || vouchers.length === 0}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-50 whitespace-nowrap"
              >
                <Send className="w-3.5 h-3.5" />
                {sendingWa ? 'Mengirim...' : 'Kirim Voucher via Bot WA'}
              </button>
              <a
                href={buildWaWebUrl(waPhone, waMessage)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Kirim via WhatsApp Web
              </a>
            </div>
          </form>
        </div>
      )}

      {/* SUBTAB 4: HOTSPOT RUMAHAN */}
      {activeSubTab === 'rumahan' && (
        <HotspotRumahanSection
          uid={uid}
          cashierName={cashierName}
          brandName={brandName}
          officeAddress={officeAddress}
          whatsappNumber={whatsappNumber}
          customers={customers}
          hotspotProfiles={hotspotProfiles}
          nodes={nodes}
          mikrotikRouters={mikrotikRouters}
          waSettings={waSettings}
          onImpersonateCustomer={onImpersonateCustomer}
        />
      )}

      {/* Generate Batch Modal */}
      {showBatchModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                Generate Batch Voucher Hotspot
              </h3>
              <button
                type="button"
                onClick={() => setShowBatchModal(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {batchError && (
              <div className="px-3 py-2 bg-red-50 border border-red-200 text-red-700 text-xs rounded-lg">
                {batchError}
              </div>
            )}

            <form onSubmit={(e) => void handleGenerateBatch(e)} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Pilih Profil Hotspot
                </label>
                <select
                  value={selectedProfileId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setSelectedProfileId(nextId);
                    const nextProf = hotspotProfiles.find((p) => p.id === nextId);
                    if (nextProf?.mikrotikRouterId && routerById[nextProf.mikrotikRouterId]) {
                      setBatchRouterId(nextProf.mikrotikRouterId);
                      setBatchRouterPassword('');
                    }
                  }}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                >
                  {hotspotProfiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {p.speedLimit} · {formatRupiah(p.price)}
                    </option>
                  ))}
                </select>
              </div>

              {mikrotikRouters.length > 0 && (
                <div className="p-3 bg-indigo-50/70 border border-indigo-200 rounded-lg space-y-2.5">
                  <div>
                    <label className="block text-xs font-medium text-indigo-950 mb-1">
                      Router MikroTik Tujuan Penulisan Voucher
                    </label>
                    <select
                      value={batchRouterId}
                      onChange={(e) => {
                        setBatchRouterId(e.target.value);
                        setBatchRouterPassword('');
                      }}
                      className="w-full px-3 py-2 text-xs border border-indigo-200 rounded-lg bg-white text-slate-800"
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

                  {batchNeedPassword && (
                    <div className="space-y-1.5">
                      <input
                        type="password"
                        value={batchRouterPassword}
                        onChange={(e) => setBatchRouterPassword(e.target.value)}
                        placeholder="Password API Router (wajib jika belum disimpan)"
                        className="w-full px-3 py-1.5 text-xs font-mono border border-indigo-200 rounded-lg bg-white"
                      />
                      <label className="flex items-center gap-2 text-[11px] text-indigo-900 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={batchSaveCreds}
                          onChange={(e) => setBatchSaveCreds(e.target.checked)}
                          className="w-3.5 h-3.5 rounded border-indigo-300 text-sky-600"
                        />
                        Simpan sandi API router ke server
                      </label>
                    </div>
                  )}

                  <label className="flex items-center gap-2 text-xs text-indigo-950 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={batchSyncToMikrotik}
                      onChange={(e) => setBatchSyncToMikrotik(e.target.checked)}
                      className="w-4 h-4 rounded border-indigo-300 text-sky-600"
                    />
                    Langsung tulis voucher ke MikroTik (/ip/hotspot/user)
                  </label>
                </div>
              )}

              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-600 flex items-center justify-between gap-2">
                <span>
                  Pola Aktif:{' '}
                  <strong className="font-mono text-slate-900">
                    {voucherSettings.prefix ? `${voucherSettings.prefix}${voucherSettings.separator}` : ''}
                    {voucherSettings.includeProfileCode ? `PROF${voucherSettings.separator}` : ''}
                    {'X'.repeat(voucherSettings.codeLength)}
                  </strong>{' '}
                  ({voucherSettings.userMode === 'up' ? 'User + Pass' : 'Voucher'})
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setShowBatchModal(false);
                    onSubTabChange('pengaturan');
                  }}
                  className="text-sky-700 font-semibold hover:underline shrink-0"
                >
                  Ubah Pengaturan
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Jumlah Voucher (1–100)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    required
                    value={quantity}
                    onChange={(e) => setQuantity(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Loket / Mitra Penjual
                  </label>
                  <input
                    type="text"
                    required
                    value={soldBy}
                    onChange={(e) => setSoldBy(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowBatchModal(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 whitespace-nowrap"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={generating}
                  className="px-4 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-50 whitespace-nowrap"
                >
                  {generating ? 'Membuat & Sinkron...' : `Generate ${quantity} Voucher`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create / Edit Hotspot Profile Modal */}
      {showProfileModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                {editingProfile ? `Edit Profil Hotspot: ${editingProfile.name}` : 'Tambah Profil Hotspot'}
              </h3>
              <button
                type="button"
                onClick={() => setShowProfileModal(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {hpError && (
              <div className="px-3 py-2 bg-red-50 border border-red-200 text-red-700 text-xs rounded-lg">
                {hpError}
              </div>
            )}

            <form onSubmit={(e) => void handleSaveProfile(e)} className="space-y-3.5">
              {mikrotikRouters.length > 0 && (
                <div className="p-3 bg-indigo-50/70 border border-indigo-200 rounded-lg space-y-2.5">
                  <div>
                    <label className="block text-xs font-medium text-indigo-950 mb-1">
                      Router MikroTik Tujuan
                    </label>
                    <select
                      value={hpTargetRouterId}
                      onChange={(e) => {
                        setHpTargetRouterId(e.target.value);
                        setHpRouterPassword('');
                      }}
                      className="w-full px-3 py-2 text-xs border border-indigo-200 rounded-lg bg-white text-slate-800"
                    >
                      <option value="">-- Semua Router Siap / Lokal --</option>
                      {mikrotikRouters.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name} ({r.host}:{r.apiPort}) ·{' '}
                          {savedRouterCredIds.includes(r.id) ? 'Siap' : 'Perlu sandi API'}
                        </option>
                      ))}
                    </select>
                  </div>

                  {profileNeedPassword && (
                    <div className="space-y-1.5">
                      <input
                        type="password"
                        value={hpRouterPassword}
                        onChange={(e) => setHpRouterPassword(e.target.value)}
                        placeholder="Password API Router MikroTik"
                        className="w-full px-3 py-1.5 text-xs font-mono border border-indigo-200 rounded-lg bg-white"
                      />
                      <label className="flex items-center gap-2 text-[11px] text-indigo-900 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={hpSaveCreds}
                          onChange={(e) => setHpSaveCreds(e.target.checked)}
                          className="w-3.5 h-3.5 rounded border-indigo-300 text-sky-600"
                        />
                        Simpan sandi API router ke server
                      </label>
                    </div>
                  )}

                  <label className="flex items-center gap-2 text-xs text-indigo-950 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={hpSyncToMikrotik}
                      onChange={(e) => setHpSyncToMikrotik(e.target.checked)}
                      className="w-4 h-4 rounded border-indigo-300 text-sky-600"
                    />
                    Langsung tulis profil Hotspot ke router MikroTik saat menyimpan
                  </label>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Nama Paket Hotspot
                  </label>
                  <input
                    type="text"
                    required
                    value={hpName}
                    onChange={(e) => setHpName(e.target.value)}
                    placeholder="Paket 6 Jam"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Durasi Sesi
                  </label>
                  <input
                    type="text"
                    required
                    value={hpDuration}
                    onChange={(e) => setHpDuration(e.target.value)}
                    placeholder="6 Jam"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Limit Kecepatan
                  </label>
                  <input
                    type="text"
                    required
                    value={hpSpeed}
                    onChange={(e) => setHpSpeed(e.target.value)}
                    placeholder="10M/10M"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Masa Berlaku
                  </label>
                  <input
                    type="text"
                    required
                    value={hpValidity}
                    onChange={(e) => setHpValidity(e.target.value)}
                    placeholder="1 Hari"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Shared Device
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    required
                    value={hpShared}
                    onChange={(e) => setHpShared(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Harga Jual (Rp)
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={hpPrice}
                    onChange={(e) => setHpPrice(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg tabular-nums"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowProfileModal(false)}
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
                    ? 'Simpan Perubahan'
                    : 'Simpan Profil'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Voucher Modal */}
      {editingVoucher && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Edit Voucher Hotspot</h3>
              <button
                type="button"
                onClick={() => setEditingVoucher(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {vEditError && (
              <div className="px-3 py-2 bg-red-50 border border-red-200 text-red-700 text-xs rounded-lg">
                {vEditError}
              </div>
            )}

            <form onSubmit={(e) => void handleSaveVoucherEdit(e)} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Kode Voucher / Username
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={32}
                    value={vEditCode}
                    onChange={(e) => setVEditCode(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Password (opsional)
                  </label>
                  <input
                    type="text"
                    maxLength={64}
                    value={vEditPassword}
                    onChange={(e) => setVEditPassword(e.target.value)}
                    placeholder="Kosongkan = sama dgn kode"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Profil Hotspot
                </label>
                {hotspotProfiles.length > 0 ? (
                  <select
                    value={
                      hotspotProfiles.some(
                        (p) => p.name.trim().toLowerCase() === vEditProfileName.trim().toLowerCase()
                      )
                        ? hotspotProfiles.find(
                            (p) =>
                              p.name.trim().toLowerCase() === vEditProfileName.trim().toLowerCase()
                          )?.name || vEditProfileName
                        : '__custom__'
                    }
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === '__custom__') return;
                      const matched = hotspotProfiles.find((p) => p.name === val);
                      if (matched) {
                        setVEditProfileName(matched.name);
                        setVEditDuration(matched.durationLabel);
                        setVEditSpeed(matched.speedLimit);
                        setVEditPrice(matched.price);
                        if (matched.mikrotikRouterId && !vEditRouterId) {
                          setVEditRouterId(matched.mikrotikRouterId);
                        }
                      }
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    {hotspotProfiles.map((p) => (
                      <option key={p.id} value={p.name}>
                        {p.name} ({p.speedLimit} · {p.durationLabel})
                      </option>
                    ))}
                    {!hotspotProfiles.some(
                      (p) => p.name.trim().toLowerCase() === vEditProfileName.trim().toLowerCase()
                    ) && <option value="__custom__">{vEditProfileName} (Kustom)</option>}
                  </select>
                ) : (
                  <input
                    type="text"
                    required
                    value={vEditProfileName}
                    onChange={(e) => setVEditProfileName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Durasi Sesi
                  </label>
                  <input
                    type="text"
                    required
                    value={vEditDuration}
                    onChange={(e) => setVEditDuration(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Limit Kecepatan
                  </label>
                  <input
                    type="text"
                    required
                    value={vEditSpeed}
                    onChange={(e) => setVEditSpeed(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Harga (Rp)
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={vEditPrice}
                    onChange={(e) => setVEditPrice(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                  <select
                    value={vEditStatus}
                    onChange={(e) => setVEditStatus(e.target.value as VoucherStatus)}
                    className="w-full px-2.5 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="tersedia">Tersedia</option>
                    <option value="terpakai">Terjual</option>
                    <option value="kadaluarsa">Kadaluarsa</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Loket / Mitra
                  </label>
                  <input
                    type="text"
                    required
                    value={vEditSoldBy}
                    onChange={(e) => setVEditSoldBy(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              {mikrotikRouters.length > 0 && (
                <div className="p-3 bg-indigo-50/70 border border-indigo-200 rounded-lg space-y-2">
                  <div>
                    <label className="block text-xs font-medium text-indigo-950 mb-1">
                      Router MikroTik Tujuan
                    </label>
                    <select
                      value={vEditRouterId}
                      onChange={(e) => {
                        setVEditRouterId(e.target.value);
                        setVEditRouterPassword('');
                      }}
                      className="w-full px-3 py-2 text-xs border border-indigo-200 rounded-lg bg-white text-slate-800"
                    >
                      <option value="">-- Lokal / Semua Router Siap --</option>
                      {mikrotikRouters.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name} ({r.host}:{r.apiPort}) ·{' '}
                          {savedRouterCredIds.includes(r.id) ? 'Siap' : 'Perlu sandi API'}
                        </option>
                      ))}
                    </select>
                  </div>

                  {vEditNeedPassword && (
                    <div className="space-y-1.5">
                      <input
                        type="password"
                        value={vEditRouterPassword}
                        onChange={(e) => setVEditRouterPassword(e.target.value)}
                        placeholder="Password API Router MikroTik"
                        className="w-full px-3 py-1.5 text-xs font-mono border border-indigo-200 rounded-lg bg-white"
                      />
                      <label className="flex items-center gap-2 text-[11px] text-indigo-900 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={vEditSaveCreds}
                          onChange={(e) => setVEditSaveCreds(e.target.checked)}
                          className="w-3.5 h-3.5 rounded border-indigo-300 text-sky-600"
                        />
                        Simpan sandi API router ke server
                      </label>
                    </div>
                  )}

                  <label className="flex items-center gap-2 text-xs text-indigo-950 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={vEditSyncToMikrotik}
                      onChange={(e) => setVEditSyncToMikrotik(e.target.checked)}
                      className="w-4 h-4 rounded border-indigo-300 text-sky-600"
                    />
                    Sinkronkan perubahan ke MikroTik (/ip/hotspot/user)
                  </label>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingVoucher(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 whitespace-nowrap"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingVoucherEdit}
                  className="px-4 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-50 whitespace-nowrap"
                >
                  {savingVoucherEdit ? 'Menyimpan...' : 'Simpan Voucher'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Voucher Confirmation Modal */}
      {deleteTargetVoucher && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-sm w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Hapus Voucher Hotspot?</h3>
              <button
                type="button"
                onClick={() => setDeleteTargetVoucher(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="text-xs text-slate-600 space-y-1.5">
              <p>
                Voucher <strong className="font-mono text-slate-900">{deleteTargetVoucher.code}</strong>{' '}
                (Profil {deleteTargetVoucher.profileName}) akan dihapus dari daftar aplikasi
                {resolveVoucherRouterLabel(deleteTargetVoucher)
                  ? ` serta dari router MikroTik ${resolveVoucherRouterLabel(deleteTargetVoucher)}`
                  : ' & router MikroTik terhubung'}
                .
              </p>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={deletingVoucher}
                onClick={() => setDeleteTargetVoucher(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 whitespace-nowrap"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deletingVoucher}
                onClick={() => void handleConfirmDeleteVoucher()}
                className="px-4 py-2 text-xs font-semibold text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-50 whitespace-nowrap"
              >
                {deletingVoucher ? 'Menghapus...' : 'Ya, Hapus Voucher'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
