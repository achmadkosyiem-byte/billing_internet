import React, { useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, onIdTokenChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  BarChart3,
  Boxes,
  Briefcase,
  ChevronDown,
  ChevronRight,
  DatabaseBackup,
  FileText,
  Globe,
  Handshake,
  LayoutDashboard,
  LogOut,
  MapPin,
  Menu,
  MessageSquare,
  Network,
  Receipt,
  RefreshCw,
  Router,
  Server,
  ShieldCheck,
  Ticket,
  UserCircle2,
  X,
} from 'lucide-react';
import { auth, googleProvider } from './firebase';
import {
  ensureUserProfile,
  seedInitialRtRwNetData,
  subscribeCustomers,
  subscribeDevices,
  subscribeHotspotProfiles,
  subscribeHotspotVouchers,
  subscribeInventory,
  subscribeMikrotikRouters,
  subscribeNodes,
  subscribePackages,
  subscribePartners,
  subscribePppoeAccounts,
  subscribePppoeProfiles,
  subscribeSalesLeads,
  subscribeSystemSettings,
  subscribeTickets,
  subscribeTransactions,
  subscribeUserProfile,
  subscribeVoucherSettings,
  subscribeWaLogs,
  subscribeWaSettings,
  subscribeWebsiteConfig,
} from './services/firestoreService';
import {
  getDefaultSystemSettings,
  getDefaultVoucherSettings,
  getDefaultWaSettings,
  getDefaultWebsiteConfig,
  getServerAuthToken,
  getServerSqlEngine,
  setServerDbAuth,
  subscribeLocalDb,
  syncFromServerSqlDb,
} from './services/localStoreService';
import {
  getRealtimeClientId,
  startRealtimeClient,
  subscribeRealtimeEvent,
  subscribeRealtimeStatus,
  updateRealtimeAuth,
  type RealtimeConnectionStatus,
} from './services/realtimeClient';
import {
  runAutoGenerateUpcomingInvoices,
  runAutoIsolateOverdueCustomers,
  runFullAutoSync,
  syncCustomerActiveStatusFromMikrotik,
  type FullAutoSyncResult,
} from './services/syncOrchestrator';
import type {
  AcsDevice,
  ActiveModule,
  Customer,
  FinancialTransaction,
  HotspotProfile,
  HotspotSubTab,
  HotspotVoucher,
  InternetPackage,
  InventoryItem,
  MikrotikRouter,
  MitraPartner,
  NetworkNode,
  PppoeAccount,
  PppoeProfile,
  PppoeSubTab,
  SalesLead,
  SupportTicket,
  SystemUpdateConfig,
  UserProfile,
  VoucherSettings,
  WaMessageLog,
  WaSettings,
  WebsiteConfig,
} from './types';
import { FrontWebsiteView } from './components/FrontWebsiteView';
import { LoginPortal } from './components/LoginPortal';
import { OverviewView } from './components/OverviewView';
import { AcsView } from './components/AcsView';
import { MikrotikView } from './components/MikrotikView';
import { RadiusView } from './components/RadiusView';
import { PppoeView } from './components/PppoeView';
import { HotspotView } from './components/HotspotView';
import { CustomerPortalView } from './components/CustomerPortalView';
import { NetworkMapView } from './components/NetworkMapView';
import { MitraView } from './components/MitraView';
import { SalesView } from './components/SalesView';
import { TagihanView } from './components/TagihanView';
import { KasirView } from './components/KasirView';
import { FinanceReportView } from './components/FinanceReportView';
import { InventarisView } from './components/InventarisView';
import { WaSettingsView } from './components/WaSettingsView';
import { WebsiteSettingsView } from './components/WebsiteSettingsView';
import { BackupUpdateView } from './components/BackupUpdateView';
import { DatabaseSetupWizard, type DbStatusSummary } from './components/DatabaseSetupWizard';

const ADMIN_EMAIL = 'achmadkosyiem@gmail.com';
const SESSION_KEY = 'iqomedia_local_session_v1';
const LEGACY_SESSION_KEY = 'nusanet_local_session_v1';
const MODULE_STORAGE_KEY = 'iqomedia_active_module_v1';
const LEGACY_MODULE_STORAGE_KEY = 'nusanet_active_module_v1';
const GOOGLE_ADMIN_EXP_KEY = 'iqomedia_google_admin_exp_v1';
const LEGACY_GOOGLE_ADMIN_EXP_KEY = 'nusanet_google_admin_exp_v1';
const ADMIN_SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 1 hari untuk Admin
const CUSTOMER_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 hari untuk Pelanggan

type LocalSession =
  | { mode: 'admin'; username: string; expiresAt: number }
  | {
      mode: 'pelanggan';
      customerId: string;
      customerName: string;
      customerCode: string;
      expiresAt: number;
    }
  | null;

function loadStoredSession(): LocalSession {
  try {
    const raw =
      localStorage.getItem(SESSION_KEY) ||
      sessionStorage.getItem(SESSION_KEY) ||
      localStorage.getItem(LEGACY_SESSION_KEY) ||
      sessionStorage.getItem(LEGACY_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LocalSession;
    if (!parsed || (parsed.mode !== 'admin' && parsed.mode !== 'pelanggan')) {
      localStorage.removeItem(SESSION_KEY);
      sessionStorage.removeItem(SESSION_KEY);
      localStorage.removeItem(LEGACY_SESSION_KEY);
      sessionStorage.removeItem(LEGACY_SESSION_KEY);
      return null;
    }
    const effectiveExpiresAt =
      typeof parsed.expiresAt === 'number'
        ? parsed.expiresAt
        : Date.now() + (parsed.mode === 'admin' ? ADMIN_SESSION_TTL_MS : CUSTOMER_SESSION_TTL_MS);

    if (effectiveExpiresAt <= Date.now()) {
      localStorage.removeItem(SESSION_KEY);
      sessionStorage.removeItem(SESSION_KEY);
      localStorage.removeItem(LEGACY_SESSION_KEY);
      sessionStorage.removeItem(LEGACY_SESSION_KEY);
      return null;
    }

    const normalized: LocalSession = { ...parsed, expiresAt: effectiveExpiresAt };
    localStorage.setItem(SESSION_KEY, JSON.stringify(normalized));
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(normalized));
    localStorage.removeItem(LEGACY_SESSION_KEY);
    sessionStorage.removeItem(LEGACY_SESSION_KEY);
    return normalized;
  } catch {
    return null;
  }
}

function saveStoredSession(session: LocalSession): void {
  try {
    if (session) {
      localStorage.setItem(SESSION_KEY, JSON.stringify(session));
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    } else {
      localStorage.removeItem(SESSION_KEY);
      sessionStorage.removeItem(SESSION_KEY);
    }
    localStorage.removeItem(LEGACY_SESSION_KEY);
    sessionStorage.removeItem(LEGACY_SESSION_KEY);
  } catch {
    // ignore storage errors
  }
}

function loadStoredModule(): ActiveModule {
  try {
    const saved = (sessionStorage.getItem(MODULE_STORAGE_KEY) ||
      sessionStorage.getItem(LEGACY_MODULE_STORAGE_KEY)) as ActiveModule | null;
    if (saved && saved in MODULE_META) return saved;
  } catch {
    // ignore
  }
  return 'overview';
}

const MODULE_META: Record<ActiveModule, { label: string; title: string }> = {
  overview: { label: 'Dashboard', title: 'Dashboard' },
  acs: { label: 'ACS TR-069', title: 'ACS TR-069' },
  mikrotik: { label: 'MikroTik', title: 'Router MikroTik' },
  radius: { label: 'RADIUS', title: 'Server RADIUS' },
  pppoe: { label: 'PPPoE', title: 'PPPoE & Bandwidth' },
  hotspot: { label: 'Hotspot', title: 'Hotspot & Voucher' },
  portal: { label: 'Akun & Struk', title: 'Portal Pelanggan' },
  maps: { label: 'Maps Jaringan', title: 'Maps Jaringan' },
  mitra: { label: 'Mitra', title: 'Mitra & Kolektor' },
  sales: { label: 'Sales PSB', title: 'Sales PSB' },
  tagihan: { label: 'Tagihan', title: 'Tagihan & Invoice' },
  kasir: { label: 'Kasir', title: 'Kasir' },
  keuangan: { label: 'Laporan Keuangan', title: 'Laporan Keuangan' },
  inventaris: { label: 'Inventaris', title: 'Inventaris Gudang' },
  wa_settings: { label: 'Pengaturan WA', title: 'Pengaturan WhatsApp' },
  website: { label: 'Pengaturan Website', title: 'Pengaturan Website' },
  backup_update: { label: 'Backup & Update', title: 'Backup & Update' },
};

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [dbStatusReady, setDbStatusReady] = useState(false);
  const [dbStatus, setDbStatus] = useState<DbStatusSummary | null>(null);
  const [firebaseIdToken, setFirebaseIdToken] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [localSession, setLocalSession] = useState<LocalSession>(() => loadStoredSession());
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState(false);

  const [unauthView, setUnauthView] = useState<'website' | 'login'>('website');
  const [previewWebsite, setPreviewWebsite] = useState(false);
  const [activeModule, setActiveModule] = useState<ActiveModule>(() => loadStoredModule());
  const [pppoeSubTab, setPppoeSubTab] = useState<PppoeSubTab>('pelanggan');
  const [hotspotSubTab, setHotspotSubTab] = useState<HotspotSubTab>('voucher');
  const [pppoeMenuOpen, setPppoeMenuOpen] = useState(true);
  const [hotspotMenuOpen, setHotspotMenuOpen] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Real-time data state (Firestore when Google Auth active, or Local Store for admin/portal login)
  const [websiteConfig, setWebsiteConfig] = useState<WebsiteConfig>(() =>
    getDefaultWebsiteConfig()
  );
  const [waSettings, setWaSettings] = useState<WaSettings>(() => getDefaultWaSettings());
  const [waLogs, setWaLogs] = useState<WaMessageLog[]>([]);
  const [packages, setPackages] = useState<InternetPackage[]>([]);
  const [nodes, setNodes] = useState<NetworkNode[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [devices, setDevices] = useState<AcsDevice[]>([]);
  const [pppoeProfiles, setPppoeProfiles] = useState<PppoeProfile[]>([]);
  const [pppoeAccounts, setPppoeAccounts] = useState<PppoeAccount[]>([]);
  const [hotspotProfiles, setHotspotProfiles] = useState<HotspotProfile[]>([]);
  const [hotspotVouchers, setHotspotVouchers] = useState<HotspotVoucher[]>([]);
  const [mikrotikRouters, setMikrotikRouters] = useState<MikrotikRouter[]>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [systemSettings, setSystemSettings] = useState<SystemUpdateConfig>(() =>
    getDefaultSystemSettings()
  );
  const [voucherSettings, setVoucherSettings] = useState<VoucherSettings>(() =>
    getDefaultVoucherSettings()
  );
  const [partners, setPartners] = useState<MitraPartner[]>([]);
  const [salesLeads, setSalesLeads] = useState<SalesLead[]>([]);
  const [transactions, setTransactions] = useState<FinancialTransaction[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [isLoadingData, setIsLoadingData] = useState(true);
  const [seeding, setSeeding] = useState(false);
  const [autoSyncBusy, setAutoSyncBusy] = useState(false);
  const [autoSyncResult, setAutoSyncResult] = useState<FullAutoSyncResult | null>(null);
  const [autoSyncBannerOpen, setAutoSyncBannerOpen] = useState(false);
  const [autoIsolirNotice, setAutoIsolirNotice] = useState<string | null>(null);
  const [impersonatingCustomerId, setImpersonatingCustomerId] = useState<string | null>(null);
  const [realtimeStatus, setRealtimeStatus] = useState<RealtimeConnectionStatus>('disconnected');

  useEffect(() => {
    const onQuota = () => setGmpQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  useEffect(() => {
    try {
      sessionStorage.setItem(MODULE_STORAGE_KEY, activeModule);
    } catch {
      // ignore
    }
  }, [activeModule]);

  useEffect(() => {
    let active = true;
    const loadDbStatus = async () => {
      try {
        const resp = await fetch('/api/db/status');
        if (resp.ok && active) {
          const data = (await resp.json()) as DbStatusSummary;
          setDbStatus(data);
          const sqlEngine =
            data.engine === 'mysql' || data.engine === 'postgres' ? data.engine : null;
          const requiresServerToken = Boolean(sqlEngine || data.hasAdminCredential);
          const savedToken = getServerAuthToken();

          if (requiresServerToken && !auth.currentUser) {
            if (!savedToken) {
              saveStoredSession(null);
              setLocalSession(null);
            } else {
              const checkResp = await fetch('/api/auth/session', {
                headers: { Authorization: `Bearer ${savedToken}` },
              }).catch(() => null);
              if (checkResp && checkResp.status === 401 && active) {
                setServerDbAuth(null, null, sqlEngine);
                saveStoredSession(null);
                setLocalSession(null);
              } else if (checkResp && checkResp.ok && active) {
                const sessionJson = (await checkResp.json().catch(() => null)) as {
                  role?: 'admin' | 'pelanggan';
                  expiresAt?: number;
                } | null;
                if (sessionJson?.role) {
                  setServerDbAuth(savedToken, sessionJson.role, sqlEngine);
                  if (typeof sessionJson.expiresAt === 'number') {
                    setLocalSession((prev) => {
                      if (!prev) return prev;
                      const updated = { ...prev, expiresAt: sessionJson.expiresAt as number };
                      saveStoredSession(updated);
                      return updated;
                    });
                  }
                }
              }
            }
          }

          if (sqlEngine) {
            await syncFromServerSqlDb();
          }
        }
      } catch {
        // ignore network error in static preview
      } finally {
        if (active) setDbStatusReady(true);
      }
    };
    void loadDbStatus();

    const unsub = onAuthStateChanged(auth, async (u) => {
      if (u && u.emailVerified) {
        try {
          const rawExp =
            localStorage.getItem(GOOGLE_ADMIN_EXP_KEY) ||
            localStorage.getItem(LEGACY_GOOGLE_ADMIN_EXP_KEY);
          if (rawExp && Number(rawExp) <= Date.now()) {
            localStorage.removeItem(GOOGLE_ADMIN_EXP_KEY);
            localStorage.removeItem(LEGACY_GOOGLE_ADMIN_EXP_KEY);
            await signOut(auth);
            setUser(null);
            setAuthReady(true);
            return;
          }
          if (!rawExp) {
            localStorage.setItem(GOOGLE_ADMIN_EXP_KEY, String(Date.now() + ADMIN_SESSION_TTL_MS));
          } else {
            localStorage.setItem(GOOGLE_ADMIN_EXP_KEY, rawExp);
            localStorage.removeItem(LEGACY_GOOGLE_ADMIN_EXP_KEY);
          }
        } catch {
          // ignore storage errors
        }

        setUser(u);
        setAuthReady(true);
        u.getIdToken().then((t) => setFirebaseIdToken(t)).catch(() => {});
        const isBootstrappedAdmin = u.email === ADMIN_EMAIL;
        try {
          await ensureUserProfile(
            u.uid,
            u.displayName || u.email || 'Pengguna',
            u.email || '',
            isBootstrappedAdmin
          );
        } catch (err) {
          console.error('ensureUserProfile error:', err);
        }
      } else {
        setUser(u);
        setAuthReady(true);
        setFirebaseIdToken(null);
      }
    });
    const unsubToken = onIdTokenChanged(auth, (u) => {
      if (u && u.emailVerified) {
        u.getIdToken().then((t) => setFirebaseIdToken(t)).catch(() => {});
      } else {
        setFirebaseIdToken(null);
      }
    });

    return () => {
      active = false;
      unsub();
      unsubToken();
    };
  }, []);

  const isAuthenticated = Boolean(user || localSession);

  const isAdmin = useMemo(() => {
    if (user && user.emailVerified) {
      return user.email === ADMIN_EMAIL || profile?.role === 'admin';
    }
    return localSession?.mode === 'admin';
  }, [user, profile, localSession]);

  const uid = user?.uid || (localSession?.mode === 'admin' ? 'local_admin' : localSession?.customerId || '');
  const emailVerified = Boolean(user?.emailVerified);

  useEffect(() => {
    if (!authReady) return;

    // Mode 1: Firebase Cloud Sync (Google Auth)
    if (user && emailVerified) {
      setIsLoadingData(true);
      const unsubs = [
        subscribeUserProfile(user.uid, setProfile),
        subscribeWebsiteConfig(setWebsiteConfig),
        subscribeWaSettings(isAdmin, setWaSettings),
        subscribeWaLogs(isAdmin, setWaLogs),
        subscribePackages(isAdmin, setPackages),
        subscribeNodes(setNodes),
        subscribeCustomers(user.uid, isAdmin, setCustomers),
        subscribeDevices(user.uid, isAdmin, setDevices),
        subscribePppoeProfiles(isAdmin, setPppoeProfiles),
        subscribePppoeAccounts(isAdmin, setPppoeAccounts),
        subscribeHotspotProfiles(isAdmin, setHotspotProfiles),
        subscribeHotspotVouchers(isAdmin, setHotspotVouchers),
        subscribeMikrotikRouters(isAdmin, setMikrotikRouters),
        subscribeInventory(isAdmin, setInventory),
        subscribeSystemSettings(isAdmin, setSystemSettings),
        subscribeVoucherSettings(isAdmin, setVoucherSettings),
        subscribePartners(user.uid, isAdmin, setPartners),
        subscribeSalesLeads(user.uid, isAdmin, setSalesLeads),
        subscribeTransactions(user.uid, isAdmin, setTransactions),
        subscribeTickets(user.uid, isAdmin, (list) => {
          setTickets(list);
          setIsLoadingData(false);
        }),
      ];
      return () => {
        unsubs.forEach((fn) => fn());
      };
    }

    // Mode 2: Local Credential Session OR Public Front Website
    setIsLoadingData(true);
    const unsubLocal = subscribeLocalDb((dbState) => {
      setWebsiteConfig(dbState.websiteConfig);
      setPackages(dbState.packages);
      setNodes(dbState.nodes);
      setPartners(dbState.partners);
      setSalesLeads(dbState.salesLeads);

      if (localSession?.mode === 'admin') {
        setWaSettings(dbState.waSettings);
        setSystemSettings(dbState.systemSettings);
        setVoucherSettings(dbState.voucherSettings);
        setWaLogs(dbState.waLogs);
        setCustomers(dbState.customers);
        setDevices(dbState.devices);
        setPppoeProfiles(dbState.pppoeProfiles);
        setPppoeAccounts(dbState.pppoeAccounts);
        setHotspotProfiles(dbState.hotspotProfiles);
        setHotspotVouchers(dbState.hotspotVouchers);
        setMikrotikRouters(dbState.mikrotikRouters);
        setInventory(dbState.inventory);
        setTransactions(dbState.transactions);
        setTickets(dbState.tickets);
      } else if (localSession?.mode === 'pelanggan') {
        const cid = localSession.customerId;
        setWaSettings(getDefaultWaSettings());
        setSystemSettings(getDefaultSystemSettings());
        setVoucherSettings(getDefaultVoucherSettings());
        setWaLogs([]);
        setCustomers(dbState.customers.filter((c) => c.id === cid));
        setDevices(dbState.devices.filter((d) => d.customerId === cid));
        setPppoeProfiles([]);
        setPppoeAccounts(
          dbState.pppoeAccounts
            .filter((a) => a.customerId === cid)
            .map((a) => ({ ...a, password: '' }))
        );
        setHotspotProfiles([]);
        setHotspotVouchers([]);
        setMikrotikRouters([]);
        setInventory([]);
        setTransactions(dbState.transactions.filter((t) => t.customerId === cid));
        setTickets(dbState.tickets.filter((tk) => tk.customerId === cid));
      } else {
        setWaSettings(getDefaultWaSettings());
        setSystemSettings(getDefaultSystemSettings());
        setVoucherSettings(getDefaultVoucherSettings());
        setWaLogs([]);
        setCustomers([]);
        setDevices([]);
        setPppoeProfiles([]);
        setPppoeAccounts([]);
        setHotspotProfiles([]);
        setHotspotVouchers([]);
        setMikrotikRouters([]);
        setInventory([]);
        setTransactions([]);
        setTickets([]);
      }
      setIsLoadingData(false);
    });
    return unsubLocal;
  }, [authReady, user, emailVerified, localSession, isAdmin]);

  // Real-time WebSocket connection & cross-client SQL synchronization
  const realtimeMountedRef = useRef(false);
  useEffect(() => {
    if (!authReady || !dbStatusReady) return;
    const scope: 'admin' | 'pelanggan' | 'public' = isAuthenticated
      ? isAdmin
        ? 'admin'
        : 'pelanggan'
      : 'public';
    const token = getServerAuthToken() || firebaseIdToken || null;
    if (!realtimeMountedRef.current) {
      realtimeMountedRef.current = true;
      startRealtimeClient({ token, scope });
    } else {
      updateRealtimeAuth({ token, scope });
    }
  }, [authReady, dbStatusReady, isAuthenticated, isAdmin, firebaseIdToken, localSession]);

  const [activeHotspotUsers, setActiveHotspotUsers] = useState<string[]>([]);
  const mikrotikPollStateRef = useRef({ mikrotikRouters, pppoeAccounts, customers });
  mikrotikPollStateRef.current = { mikrotikRouters, pppoeAccounts, customers };
  const mikrotikPollInFlightRef = useRef(false);
  const mikrotikLastSyncedAtRef = useRef(0);

  const triggerMikrotikActiveSync = useMemo(
    () => (force = false) => {
      const { mikrotikRouters: routers, pppoeAccounts: accounts, customers: custs } =
        mikrotikPollStateRef.current;
      if (mikrotikPollInFlightRef.current || routers.length === 0) return;
      if (accounts.length === 0 && !custs.some((c) => c.serviceType === 'hotspot_rumahan')) return;
      const nowMs = Date.now();
      if (!force && nowMs - mikrotikLastSyncedAtRef.current < 4000) return;

      mikrotikPollInFlightRef.current = true;
      mikrotikLastSyncedAtRef.current = nowMs;
      void syncCustomerActiveStatusFromMikrotik({
        mikrotikRouters: routers,
        pppoeAccounts: accounts,
        customers: custs,
      })
        .then((res) => {
          if (res.routersChecked > 0) {
            setActiveHotspotUsers(res.activeHotspotUsers || []);
          }
        })
        .catch(() => {})
        .finally(() => {
          mikrotikPollInFlightRef.current = false;
        });
    },
    []
  );

  useEffect(() => {
    const unsubStatus = subscribeRealtimeStatus(setRealtimeStatus);
    const isSqlActive = () =>
      Boolean(
        dbStatus?.engine === 'mysql' ||
          dbStatus?.engine === 'postgres' ||
          getServerSqlEngine()
      );
    const unsubDb = subscribeRealtimeEvent<{ clientId?: string | null }>('db:updated', (payload) => {
      if (payload?.clientId && payload.clientId === getRealtimeClientId()) return;
      if (isSqlActive()) {
        void syncFromServerSqlDb();
      }
    });
    const unsubMikrotik = subscribeRealtimeEvent<{
      action?: string;
      activeHotspotUsers?: string[];
    }>('mikrotik:status', (payload) => {
      if (Array.isArray(payload?.activeHotspotUsers)) {
        setActiveHotspotUsers(payload.activeHotspotUsers);
      }
      if (
        payload?.action &&
        ['push_secret', 'delete_secret', 'push_hotspot', 'push_hotspot_users', 'hotspot_kicked'].includes(payload.action)
      ) {
        window.setTimeout(() => {
          triggerMikrotikActiveSync(true);
        }, 400);
      }
    });
    const unsubReconnect = subscribeRealtimeEvent('realtime:reconnected', () => {
      if (isSqlActive()) {
        void syncFromServerSqlDb();
      }
      triggerMikrotikActiveSync(true);
    });
    return () => {
      unsubStatus();
      unsubDb();
      unsubMikrotik();
      unsubReconnect();
    };
  }, [dbStatus?.engine, triggerMikrotikActiveSync]);

  const impersonatingCustomer = useMemo(
    () =>
      impersonatingCustomerId
        ? customers.find((c) => c.id === impersonatingCustomerId) || null
        : null,
    [customers, impersonatingCustomerId]
  );

  // Enforce menu boundaries: Customer Portal for customers only unless admin is impersonating
  useEffect(() => {
    if (!authReady || !isAuthenticated) return;
    if (!isAdmin && activeModule !== 'portal') {
      setActiveModule('portal');
    } else if (isAdmin && activeModule === 'portal' && !impersonatingCustomerId) {
      setActiveModule('overview');
    }
  }, [authReady, isAuthenticated, isAdmin, activeModule, impersonatingCustomerId]);

  const initialMikrotikActiveSyncDoneRef = useRef(false);

  useEffect(() => {
    if (!isAuthenticated || !isAdmin) {
      initialMikrotikActiveSyncDoneRef.current = false;
      return;
    }
    if (isLoadingData || initialMikrotikActiveSyncDoneRef.current) return;
    if (
      mikrotikRouters.length === 0 ||
      (pppoeAccounts.length === 0 && !customers.some((c) => c.serviceType === 'hotspot_rumahan'))
    ) {
      return;
    }

    initialMikrotikActiveSyncDoneRef.current = true;
    triggerMikrotikActiveSync(true);
  }, [isAuthenticated, isAdmin, isLoadingData, mikrotikRouters, pppoeAccounts, customers, triggerMikrotikActiveSync]);

  useEffect(() => {
    if (!isAuthenticated || !isAdmin || isLoadingData) return;
    const timer = window.setInterval(() => {
      triggerMikrotikActiveSync(false);
    }, 15000);

    const handleFocusOrVisible = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      triggerMikrotikActiveSync(false);
    };
    window.addEventListener('focus', handleFocusOrVisible);
    document.addEventListener('visibilitychange', handleFocusOrVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', handleFocusOrVisible);
      document.removeEventListener('visibilitychange', handleFocusOrVisible);
    };
  }, [isAuthenticated, isAdmin, isLoadingData, triggerMikrotikActiveSync]);

  useEffect(() => {
    if (!isAuthenticated || !isAdmin || isLoadingData) return;
    if (
      activeModule === 'overview' ||
      activeModule === 'pppoe' ||
      activeModule === 'hotspot' ||
      activeModule === 'mikrotik'
    ) {
      triggerMikrotikActiveSync(false);
    }
  }, [activeModule, isAuthenticated, isAdmin, isLoadingData, triggerMikrotikActiveSync]);

  const initialAutoIsolirDoneRef = useRef(false);
  useEffect(() => {
    if (!isAuthenticated || !isAdmin) {
      initialAutoIsolirDoneRef.current = false;
      return;
    }
    if (isLoadingData || initialAutoIsolirDoneRef.current || customers.length === 0) return;

    initialAutoIsolirDoneRef.current = true;
    void (async () => {
      const parts: string[] = [];
      try {
        const genRes = await runAutoGenerateUpcomingInvoices({
          uid,
          cashierName: 'Auto H-10',
          customers,
          transactions,
          waSettings,
          brandName: websiteConfig.brandName,
          officeAddress: websiteConfig.officeAddress,
          whatsappNumber: websiteConfig.whatsappNumber,
          leadDays: 10,
        });
        if (genRes.generatedCount > 0) {
          const previewGen = genRes.names.slice(0, 4).join(', ');
          const extraGen = genRes.names.length > 4 ? ` +${genRes.names.length - 4} lainnya` : '';
          parts.push(
            `Auto-Tagihan H-10: ${genRes.generatedCount} invoice (${previewGen}${extraGen}) diterbitkan${
              genRes.waSentOk > 0 ? ` · ${genRes.waSentOk} WA terkirim` : ''
            }`
          );
        }
      } catch {
        // continue auto-renew & auto-isolir even if H-10 generation fails
      }

      try {
        const res = await runAutoIsolateOverdueCustomers({
          uid,
          customers,
          pppoeAccounts,
          devices,
          pppoeProfiles,
          transactions,
          mikrotikRouters,
          waSettings,
          brandName: websiteConfig.brandName,
          officeAddress: websiteConfig.officeAddress,
          whatsappNumber: websiteConfig.whatsappNumber,
        });
        if (res.renewedCount > 0) {
          const previewRenew = res.renewedNames.slice(0, 4).join(', ');
          const extraRenew = res.renewedNames.length > 4 ? ` +${res.renewedNames.length - 4} lainnya` : '';
          parts.push(
            `Perpanjangan Saldo Otomatis: ${res.renewedCount} pelanggan (${previewRenew}${extraRenew}) diperpanjang otomatis & dikirim faktur WA`
          );
        }
        if (res.isolatedCount > 0) {
          const previewNames = res.names.slice(0, 4).join(', ');
          const extraCount = res.names.length > 4 ? ` +${res.names.length - 4} lainnya` : '';
          parts.push(
            `Auto-Isolir Jatuh Tempo: ${res.isolatedCount} pelanggan (${previewNames}${extraCount}) otomatis terisolir`
          );
        }
        if (parts.length > 0) {
          setAutoIsolirNotice(
            `${parts.join(' · ')}${res.mikrotikSynced > 0 ? ` · ${res.mikrotikSynced} perangkat MikroTik tersinkron` : ''}.`
          );
        }
      } catch {
        if (parts.length > 0) {
          setAutoIsolirNotice(`${parts.join(' · ')}.`);
        }
      }
    })();
  }, [
    isAuthenticated,
    isAdmin,
    isLoadingData,
    uid,
    customers,
    pppoeAccounts,
    devices,
    pppoeProfiles,
    transactions,
    mikrotikRouters,
    waSettings,
    websiteConfig.brandName,
    websiteConfig.officeAddress,
    websiteConfig.whatsappNumber,
  ]);

  const handleGoogleLogin = async () => {
    setAuthError(null);
    try {
      try {
        localStorage.setItem(GOOGLE_ADMIN_EXP_KEY, String(Date.now() + ADMIN_SESSION_TTL_MS));
      } catch {
        // ignore
      }
      await signInWithPopup(auth, googleProvider);
      saveStoredSession(null);
      setLocalSession(null);
    } catch (err) {
      try {
        localStorage.removeItem(GOOGLE_ADMIN_EXP_KEY);
      } catch {
        // ignore
      }
      setAuthError(
        err instanceof Error ? err.message : 'Gagal masuk dengan Google. Coba lagi.'
      );
    }
  };

  const handleAdminCredentialLogin = (username: string, expiresAt?: number) => {
    const next: LocalSession = {
      mode: 'admin',
      username,
      expiresAt: typeof expiresAt === 'number' ? expiresAt : Date.now() + ADMIN_SESSION_TTL_MS,
    };
    saveStoredSession(next);
    setLocalSession(next);
    setPreviewWebsite(false);
    setActiveModule('overview');
  };

  const handleCustomerCredentialLogin = (customer: Customer, expiresAt?: number) => {
    const next: LocalSession = {
      mode: 'pelanggan',
      customerId: customer.id,
      customerName: customer.fullName,
      customerCode: customer.customerCode,
      expiresAt: typeof expiresAt === 'number' ? expiresAt : Date.now() + CUSTOMER_SESSION_TTL_MS,
    };
    saveStoredSession(next);
    setLocalSession(next);
    setPreviewWebsite(false);
    setActiveModule('portal');
  };

  const handleStartImpersonate = (customer: Customer) => {
    if (!isAdmin) return;
    setImpersonatingCustomerId(customer.id);
    setActiveModule('portal');
    setMobileMenuOpen(false);
  };

  const handleExitImpersonate = () => {
    setImpersonatingCustomerId(null);
    if (isAdmin && activeModule === 'portal') {
      setActiveModule('pppoe');
    }
  };

  const handleLogout = async () => {
    saveStoredSession(null);
    setImpersonatingCustomerId(null);
    try {
      sessionStorage.removeItem(MODULE_STORAGE_KEY);
      localStorage.removeItem(GOOGLE_ADMIN_EXP_KEY);
    } catch {
      // ignore
    }
    const sqlEngine =
      dbStatus?.engine === 'mysql' || dbStatus?.engine === 'postgres' ? dbStatus.engine : null;
    setServerDbAuth(null, null, sqlEngine);
    setLocalSession(null);
    setProfile(null);
    setPreviewWebsite(false);
    setUnauthView('website');
    if (auth.currentUser) {
      await signOut(auth);
    }
  };

  const handleLogoutRef = useRef(handleLogout);
  handleLogoutRef.current = handleLogout;

  // Automatic session expiration enforcement (Admin: 1 hari, Pelanggan: 30 hari)
  useEffect(() => {
    if (!isAuthenticated) return;
    const checkSessionExpiry = () => {
      if (localSession && localSession.expiresAt <= Date.now()) {
        void handleLogoutRef.current();
        return;
      }
      if (user) {
        try {
          const rawExp = localStorage.getItem(GOOGLE_ADMIN_EXP_KEY);
          if (rawExp && Number(rawExp) <= Date.now()) {
            void handleLogoutRef.current();
          }
        } catch {
          // ignore
        }
      }
    };
    checkSessionExpiry();
    const timer = window.setInterval(checkSessionExpiry, 60 * 1000);
    const onFocus = () => checkSessionExpiry();
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [isAuthenticated, localSession, user]);

  const handleSeedData = async () => {
    if (!uid) return;
    setSeeding(true);
    try {
      await seedInitialRtRwNetData(uid, user?.displayName || 'Admin Kasir');
    } finally {
      setSeeding(false);
    }
  };

  const handleRunFullAutoSync = async () => {
    if (!uid || !isAdmin || autoSyncBusy) return;
    setAutoSyncBusy(true);
    try {
      const result = await runFullAutoSync(uid, {
        mikrotikRouters,
        pppoeProfiles,
        pppoeAccounts,
        customers,
        devices,
        packages,
        nodes,
        hotspotProfiles,
        hotspotVouchers,
      });
      setAutoSyncResult(result);
      setAutoSyncBannerOpen(true);
    } finally {
      setAutoSyncBusy(false);
    }
  };

  const accountDisplayName = useMemo(() => {
    if (user) return user.displayName || user.email || 'Pengguna Google';
    if (localSession?.mode === 'admin') return 'Administrator (admin)';
    if (localSession?.mode === 'pelanggan') return localSession.customerName;
    return '';
  }, [user, localSession]);

  const accountRoleLabel = useMemo(() => {
    if (isAdmin) return user ? 'Admin Cloud · Sesi 1 Hari' : 'Admin · Sesi 1 Hari';
    if (localSession?.mode === 'pelanggan') {
      return `Pelanggan · ${localSession.customerCode} · Sesi 30 Hari`;
    }
    return 'Akun Pelanggan · Sesi 30 Hari';
  }, [isAdmin, user, localSession]);

  const navItems: {
    id: ActiveModule;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    adminOnly?: boolean;
    customerOnly?: boolean;
  }[] = [
    { id: 'overview', label: 'Dashboard', icon: LayoutDashboard, adminOnly: true },
    { id: 'acs', label: 'ACS TR-069', icon: Router, adminOnly: true },
    { id: 'mikrotik', label: 'MikroTik', icon: Server, adminOnly: true },
    { id: 'radius', label: 'RADIUS', icon: ShieldCheck, adminOnly: true },
    { id: 'pppoe', label: 'PPPoE', icon: Network, adminOnly: true },
    { id: 'hotspot', label: 'Hotspot', icon: Ticket, adminOnly: true },
    { id: 'portal', label: 'Akun & Struk', icon: UserCircle2, customerOnly: true },
    { id: 'maps', label: 'Maps Jaringan', icon: MapPin, adminOnly: true },
    { id: 'mitra', label: 'Mitra', icon: Handshake, adminOnly: true },
    { id: 'sales', label: 'Sales PSB', icon: Briefcase, adminOnly: true },
    { id: 'tagihan', label: 'Tagihan', icon: FileText, adminOnly: true },
    { id: 'kasir', label: 'Kasir', icon: Receipt, adminOnly: true },
    { id: 'keuangan', label: 'Laporan Keuangan', icon: BarChart3, adminOnly: true },
    { id: 'inventaris', label: 'Inventaris', icon: Boxes, adminOnly: true },
    { id: 'wa_settings', label: 'Pengaturan WA', icon: MessageSquare, adminOnly: true },
    { id: 'website', label: 'Pengaturan Website', icon: Globe, adminOnly: true },
    { id: 'backup_update', label: 'Backup & Update', icon: DatabaseBackup, adminOnly: true },
  ];

  const visibleNav = navItems.filter((item) =>
    isAdmin ? !item.customerOnly : !item.adminOnly
  );

  const renderNavMenu = (isMobile: boolean) =>
    visibleNav.map((item) => {
      const Icon = item.icon;
      const active = activeModule === item.id;

      if (item.id === 'pppoe') {
        return (
          <div key={item.id} className="space-y-0.5">
            <button
              type="button"
              onClick={() => {
                setActiveModule('pppoe');
                setPppoeMenuOpen((prev) => !prev);
              }}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-sky-50 text-sky-700'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-sky-600' : 'text-slate-400'}`} />
                <span className="truncate">{item.label}</span>
              </span>
              {pppoeMenuOpen ? (
                <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              )}
            </button>
            {pppoeMenuOpen && (
              <div className="pl-9 pr-1 space-y-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setActiveModule('pppoe');
                    setPppoeSubTab('profil');
                    if (isMobile) setMobileMenuOpen(false);
                  }}
                  className={`w-full text-left px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    active && pppoeSubTab === 'profil'
                      ? 'bg-sky-100/80 text-sky-800'
                      : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  Profil PPPoE
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveModule('pppoe');
                    setPppoeSubTab('pelanggan');
                    if (isMobile) setMobileMenuOpen(false);
                  }}
                  className={`w-full text-left px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    active && pppoeSubTab === 'pelanggan'
                      ? 'bg-sky-100/80 text-sky-800'
                      : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  Pelanggan PPPoE
                </button>
              </div>
            )}
          </div>
        );
      }

      if (item.id === 'hotspot') {
        return (
          <div key={item.id} className="space-y-0.5">
            <button
              type="button"
              onClick={() => {
                setActiveModule('hotspot');
                setHotspotMenuOpen((prev) => !prev);
              }}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-sky-50 text-sky-700'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-sky-600' : 'text-slate-400'}`} />
                <span className="truncate">{item.label}</span>
              </span>
              {hotspotMenuOpen ? (
                <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              )}
            </button>
            {hotspotMenuOpen && (
              <div className="pl-9 pr-1 space-y-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setActiveModule('hotspot');
                    setHotspotSubTab('profil');
                    if (isMobile) setMobileMenuOpen(false);
                  }}
                  className={`w-full text-left px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    active && hotspotSubTab === 'profil'
                      ? 'bg-sky-100/80 text-sky-800'
                      : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  Profil Hotspot
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveModule('hotspot');
                    setHotspotSubTab('voucher');
                    if (isMobile) setMobileMenuOpen(false);
                  }}
                  className={`w-full text-left px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    active && hotspotSubTab === 'voucher'
                      ? 'bg-sky-100/80 text-sky-800'
                      : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  Voucher Hotspot
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveModule('hotspot');
                    setHotspotSubTab('rumahan');
                    if (isMobile) setMobileMenuOpen(false);
                  }}
                  className={`w-full text-left px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    active && hotspotSubTab === 'rumahan'
                      ? 'bg-sky-100/80 text-sky-800'
                      : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  Hotspot Rumahan
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveModule('hotspot');
                    setHotspotSubTab('pengaturan');
                    if (isMobile) setMobileMenuOpen(false);
                  }}
                  className={`w-full text-left px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    active && hotspotSubTab === 'pengaturan'
                      ? 'bg-sky-100/80 text-sky-800'
                      : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  Pengaturan Voucher
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveModule('hotspot');
                    setHotspotSubTab('kirim_wa');
                    if (isMobile) setMobileMenuOpen(false);
                  }}
                  className={`w-full text-left px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    active && hotspotSubTab === 'kirim_wa'
                      ? 'bg-sky-100/80 text-sky-800'
                      : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  Kirim WA
                </button>
              </div>
            )}
          </div>
        );
      }

      return (
        <button
          key={item.id}
          type="button"
          onClick={() => {
            setActiveModule(item.id);
            if (isMobile) setMobileMenuOpen(false);
          }}
          className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
            active
              ? 'bg-sky-50 text-sky-700'
              : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
          }`}
        >
          <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-sky-600' : 'text-slate-400'}`} />
          <span className="truncate">{item.label}</span>
        </button>
      );
    });

  if (!authReady || !dbStatusReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="text-sm text-slate-600">Memuat sistem IQO MEDIA...</div>
      </div>
    );
  }

  if (dbStatus?.needsInitialSetup) {
    return (
      <DatabaseSetupWizard
        initialStatus={dbStatus}
        onCompleted={(res) => {
          setDbStatus(res.status);
          handleAdminCredentialLogin(res.adminUsername);
        }}
      />
    );
  }

  if (!isAuthenticated) {
    if (unauthView === 'login') {
      return (
        <LoginPortal
          brandName={websiteConfig.brandName}
          dbStatus={dbStatus}
          customers={customers}
          waSettings={waSettings}
          authError={authError}
          onAdminLoginSuccess={handleAdminCredentialLogin}
          onCustomerLoginSuccess={handleCustomerCredentialLogin}
          onGoogleLogin={handleGoogleLogin}
          onBackToWebsite={() => setUnauthView('website')}
        />
      );
    }
    return (
      <FrontWebsiteView
        config={websiteConfig}
        packages={packages}
        nodes={nodes}
        isAuthenticated={false}
        onOpenLogin={() => setUnauthView('login')}
      />
    );
  }

  if (previewWebsite) {
    return (
      <FrontWebsiteView
        config={websiteConfig}
        packages={packages}
        nodes={nodes}
        isAuthenticated={true}
        onOpenLogin={() => setPreviewWebsite(false)}
        onBackToDashboard={() => setPreviewWebsite(false)}
      />
    );
  }

  const meta = MODULE_META[activeModule];

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Google Maps Demo Quota Notice (Case A) */}
      {gmpQuotaExceeded && (
        <div className="print:hidden bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      <div className="flex flex-1 min-h-0">
        {/* Desktop Sidebar */}
        <aside className="print:hidden hidden lg:flex lg:flex-col w-64 bg-white border-r border-slate-200 shrink-0">
          <div className="h-16 px-6 flex items-center border-b border-slate-200">
            <span className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
              IQO MEDIA
            </span>
          </div>

          <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
            {renderNavMenu(false)}
          </nav>

          <div className="p-4 border-t border-slate-200 space-y-3">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-900 truncate">
                {accountDisplayName}
              </div>
              <div className="text-xs text-slate-500">{accountRoleLabel}</div>
            </div>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              Keluar
            </button>
          </div>
        </aside>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="print:hidden fixed inset-0 z-50 lg:hidden flex">
            <div className="fixed inset-0 bg-slate-900/40" onClick={() => setMobileMenuOpen(false)} />
            <div className="relative w-64 bg-white h-full flex flex-col border-r border-slate-200 z-10">
              <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200">
                <span className="text-lg font-bold text-slate-900">IQO MEDIA</span>
                <button type="button" onClick={() => setMobileMenuOpen(false)}>
                  <X className="w-5 h-5 text-slate-500" />
                </button>
              </div>
              <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
                {renderNavMenu(true)}
              </nav>
              <div className="p-4 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Keluar
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Main Content Viewport */}
        <div className="flex-1 flex flex-col min-w-0">
          {/* Top Header */}
          <header className="print:hidden h-16 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-8 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden p-1.5 text-slate-600 hover:bg-slate-100 rounded-md"
                aria-label="Buka menu"
              >
                <Menu className="w-5 h-5" />
              </button>
              <div className="min-w-0">
                <h1 className="text-base font-semibold text-slate-900 truncate">
                  {meta.title}
                </h1>
              </div>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <div
                title={
                  realtimeStatus === 'connected'
                    ? 'Koneksi real-time WebSocket aktif'
                    : realtimeStatus === 'connecting'
                      ? 'Menyambungkan koneksi real-time...'
                      : 'Koneksi real-time terputus, mencoba ulang...'
                }
                className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-600 whitespace-nowrap"
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    realtimeStatus === 'connected'
                      ? 'bg-emerald-500 animate-pulse'
                      : realtimeStatus === 'connecting'
                        ? 'bg-amber-500 animate-pulse'
                        : 'bg-slate-400'
                  }`}
                />
                <span>
                  {realtimeStatus === 'connected'
                    ? 'Live'
                    : realtimeStatus === 'connecting'
                      ? 'Menyambung'
                      : 'Offline'}
                </span>
              </div>
              {isAdmin && (
                <button
                  type="button"
                  disabled={autoSyncBusy}
                  onClick={() => void handleRunFullAutoSync()}
                  title="Sinkronkan MikroTik, GenieACS TR-069, dan Topologi OLT/ODP"
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-sky-800 bg-sky-50 border border-sky-200 hover:bg-sky-100 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${autoSyncBusy ? 'animate-spin' : ''}`} />
                  <span className="hidden md:inline">
                    {autoSyncBusy ? 'Menyinkronkan...' : 'Sinkron Semua'}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setPreviewWebsite(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Globe className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Website Depan</span>
              </button>
              {isAdmin && activeModule !== 'kasir' && (
                <button
                  type="button"
                  onClick={() => setActiveModule('kasir')}
                  className="px-4 py-2 text-xs font-medium text-white bg-sky-600 rounded-lg hover:bg-sky-700 transition-colors whitespace-nowrap shrink-0"
                >
                  Buka Kasir
                </button>
              )}
            </div>
          </header>

          {/* Module Body */}
          <main className="flex-1 p-6 max-w-[1440px] w-full mx-auto">
            {isAdmin && impersonatingCustomer && activeModule === 'portal' && (
              <div className="print:hidden mb-4 bg-amber-50 border border-amber-300 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950">
                <div>
                  <span className="font-semibold">Mode Impersonate Pelanggan Aktif:</span>{' '}
                  Sedang masuk sebagai{' '}
                  <span className="font-semibold">{impersonatingCustomer.fullName}</span> (
                  <span className="font-mono">{impersonatingCustomer.customerCode}</span>).
                </div>
                <button
                  type="button"
                  onClick={handleExitImpersonate}
                  className="px-3 py-1.5 text-xs font-semibold text-amber-950 bg-white border border-amber-300 rounded-lg hover:bg-amber-100 whitespace-nowrap"
                >
                  Kembali ke Mode Admin
                </button>
              </div>
            )}
            {autoIsolirNotice && (
              <div
                className={`print:hidden mb-4 border rounded-xl px-4 py-3 flex items-center justify-between gap-3 text-xs ${
                  autoIsolirNotice.includes('Auto-Isolir')
                    ? 'bg-red-50 border-red-200 text-red-900'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                }`}
              >
                <span>{autoIsolirNotice}</span>
                <button
                  type="button"
                  onClick={() => setAutoIsolirNotice(null)}
                  className={`p-1 rounded-md shrink-0 ${
                    autoIsolirNotice.includes('Auto-Isolir')
                      ? 'text-red-700 hover:bg-red-100'
                      : 'text-emerald-700 hover:bg-emerald-100'
                  }`}
                  aria-label="Tutup pemberitahuan"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}
            {autoSyncBannerOpen && autoSyncResult && (
              <div className="print:hidden mb-4 bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 flex items-start justify-between gap-3 text-xs text-emerald-950">
                <div className="space-y-1">
                  <div className="font-semibold">
                    Sinkronisasi Lintas Menu Selesai — {autoSyncResult.mikrotikRoutersSynced} Router MikroTik ·{' '}
                    {autoSyncResult.profilesImported} Profil PPPoE · {autoSyncResult.secretsImported} Akun PPPoE ·{' '}
                    {autoSyncResult.genieAcsDevicesSynced} ONT GenieACS ·{' '}
                    {autoSyncResult.topologyNodesUpdated} Node Topologi OLT/ODP ·{' '}
                    {autoSyncResult.radiusUsersSynced} User RADIUS
                  </div>
                  {autoSyncResult.notes.length > 0 && (
                    <div className="text-[11px] text-emerald-800">
                      {autoSyncResult.notes.join(' · ')}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setAutoSyncBannerOpen(false)}
                  className="p-1 text-emerald-700 hover:bg-emerald-100 rounded-md shrink-0"
                  aria-label="Tutup ringkasan sinkronisasi"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {activeModule === 'overview' && (
              <OverviewView
                uid={uid}
                cashierName={accountDisplayName || 'Admin'}
                isAdmin={isAdmin}
                isLoadingData={isLoadingData}
                brandName={websiteConfig.brandName}
                officeAddress={websiteConfig.officeAddress}
                whatsappNumber={websiteConfig.whatsappNumber}
                waSettings={waSettings}
                customers={customers}
                devices={devices}
                nodes={nodes}
                packages={packages}
                partners={partners}
                salesLeads={salesLeads}
                transactions={transactions}
                tickets={tickets}
                pppoeAccounts={pppoeAccounts}
                pppoeProfiles={pppoeProfiles}
                hotspotVouchers={hotspotVouchers}
                mikrotikRouters={mikrotikRouters}
                activeHotspotUsers={activeHotspotUsers}
                inventory={inventory}
                seeding={seeding}
                onSeedData={handleSeedData}
              />
            )}

            {activeModule === 'acs' && (
              <AcsView
                uid={uid}
                isAdmin={isAdmin}
                brandName={websiteConfig.brandName}
                waSettings={waSettings}
                devices={devices}
                customers={customers}
                packages={packages}
                nodes={nodes}
                pppoeAccounts={pppoeAccounts}
                pppoeProfiles={pppoeProfiles}
                mikrotikRouters={mikrotikRouters}
                onNavigate={setActiveModule}
              />
            )}

            {activeModule === 'mikrotik' && (
              <MikrotikView
                uid={uid}
                routers={mikrotikRouters}
                pppoeAccounts={pppoeAccounts}
                vouchers={hotspotVouchers}
                nodes={nodes}
                pppoeProfiles={pppoeProfiles}
                onNavigate={setActiveModule}
              />
            )}

            {activeModule === 'radius' && isAdmin && (
              <RadiusView
                mikrotikRouters={mikrotikRouters}
                pppoeProfiles={pppoeProfiles}
                pppoeAccounts={pppoeAccounts}
                customers={customers}
                hotspotProfiles={hotspotProfiles}
                hotspotVouchers={hotspotVouchers}
                onNavigate={setActiveModule}
              />
            )}

            {activeModule === 'pppoe' && (
              <PppoeView
                uid={uid}
                brandName={websiteConfig.brandName}
                waSettings={waSettings}
                activeSubTab={pppoeSubTab}
                onSubTabChange={setPppoeSubTab}
                pppoeProfiles={pppoeProfiles}
                pppoeAccounts={pppoeAccounts}
                customers={customers}
                devices={devices}
                packages={packages}
                nodes={nodes}
                mikrotikRouters={mikrotikRouters}
                onImpersonateCustomer={handleStartImpersonate}
              />
            )}

            {activeModule === 'hotspot' && (
              <HotspotView
                uid={uid}
                cashierName={accountDisplayName || 'Admin'}
                brandName={websiteConfig.brandName}
                officeAddress={websiteConfig.officeAddress}
                whatsappNumber={websiteConfig.whatsappNumber}
                activeSubTab={hotspotSubTab}
                onSubTabChange={setHotspotSubTab}
                hotspotProfiles={hotspotProfiles}
                vouchers={hotspotVouchers}
                transactions={transactions}
                waSettings={waSettings}
                voucherSettings={voucherSettings}
                mikrotikRouters={mikrotikRouters}
                customers={customers}
                nodes={nodes}
                onImpersonateCustomer={handleStartImpersonate}
              />
            )}

            {activeModule === 'portal' && (!isAdmin || Boolean(impersonatingCustomer)) && (
              <CustomerPortalView
                uid={uid}
                isAdmin={isAdmin}
                impersonating={Boolean(isAdmin && impersonatingCustomer)}
                onExitImpersonate={handleExitImpersonate}
                brandName={websiteConfig.brandName}
                officeAddress={websiteConfig.officeAddress}
                whatsappNumber={websiteConfig.whatsappNumber}
                waSettings={waSettings}
                customers={impersonatingCustomer ? [impersonatingCustomer] : customers}
                pppoeAccounts={
                  impersonatingCustomer
                    ? pppoeAccounts.filter(
                        (a) =>
                          a.customerId === impersonatingCustomer.id ||
                          a.username === impersonatingCustomer.pppoeUser
                      )
                    : pppoeAccounts
                }
                devices={
                  impersonatingCustomer
                    ? devices.filter(
                        (d) =>
                          d.customerId === impersonatingCustomer.id ||
                          d.pppoeUser === impersonatingCustomer.pppoeUser
                      )
                    : devices
                }
                transactions={
                  impersonatingCustomer
                    ? transactions.filter((t) => t.customerId === impersonatingCustomer.id)
                    : transactions
                }
                tickets={
                  impersonatingCustomer
                    ? tickets.filter((tk) => tk.customerId === impersonatingCustomer.id)
                    : tickets
                }
              />
            )}

            {activeModule === 'maps' && isAdmin && (
              <NetworkMapView
                uid={uid}
                isAdmin={isAdmin}
                nodes={nodes}
                customers={customers}
                salesLeads={salesLeads}
                mikrotikRouters={mikrotikRouters}
                pppoeAccounts={pppoeAccounts}
                devices={devices}
                onNavigate={setActiveModule}
              />
            )}

            {activeModule === 'mitra' && (
              <MitraView
                uid={uid}
                isAdmin={isAdmin}
                cashierName={accountDisplayName || 'Admin'}
                partners={partners}
              />
            )}

            {activeModule === 'sales' && (
              <SalesView
                uid={uid}
                brandName={websiteConfig.brandName}
                waSettings={waSettings}
                cashierName={accountDisplayName || 'Admin'}
                salesRepDefault={accountDisplayName || 'Sales Lapangan'}
                salesLeads={salesLeads}
                customers={customers}
                packages={packages}
                nodes={nodes}
                pppoeProfiles={pppoeProfiles}
                mikrotikRouters={mikrotikRouters}
                onNavigate={setActiveModule}
              />
            )}

            {activeModule === 'tagihan' && (
              <TagihanView
                uid={uid}
                cashierName={accountDisplayName || 'Admin'}
                brandName={websiteConfig.brandName}
                officeAddress={websiteConfig.officeAddress}
                whatsappNumber={websiteConfig.whatsappNumber}
                customers={customers}
                packages={packages}
                pppoeAccounts={pppoeAccounts}
                pppoeProfiles={pppoeProfiles}
                devices={devices}
                nodes={nodes}
                transactions={transactions}
                mikrotikRouters={mikrotikRouters}
                waSettings={waSettings}
                onNavigate={setActiveModule}
                onImpersonateCustomer={handleStartImpersonate}
              />
            )}

            {activeModule === 'kasir' && (
              <KasirView
                uid={uid}
                cashierName={accountDisplayName || 'Kasir'}
                brandName={websiteConfig.brandName}
                officeAddress={websiteConfig.officeAddress}
                whatsappNumber={websiteConfig.whatsappNumber}
                customers={customers}
                transactions={transactions}
                pppoeAccounts={pppoeAccounts}
                pppoeProfiles={pppoeProfiles}
                devices={devices}
                packages={packages}
                nodes={nodes}
                partners={partners}
                mikrotikRouters={mikrotikRouters}
                waSettings={waSettings}
                onNavigate={setActiveModule}
              />
            )}

            {activeModule === 'keuangan' && (
              <FinanceReportView transactions={transactions} customers={customers} />
            )}

            {activeModule === 'inventaris' && (
              <InventarisView
                uid={uid}
                cashierName={accountDisplayName || 'Admin'}
                inventory={inventory}
              />
            )}

            {activeModule === 'wa_settings' && (
              <WaSettingsView
                uid={uid}
                brandName={websiteConfig.brandName}
                waSettings={waSettings}
                waLogs={waLogs}
              />
            )}

            {activeModule === 'website' && (
              <WebsiteSettingsView
                uid={uid}
                config={websiteConfig}
                onPreviewWebsite={() => setPreviewWebsite(true)}
              />
            )}

            {activeModule === 'backup_update' && (
              <BackupUpdateView
                uid={uid}
                systemSettings={systemSettings}
                dbStatus={dbStatus}
                onDbStatusChange={setDbStatus}
                firebaseIdToken={firebaseIdToken}
                snapshotData={{
                  websiteConfig,
                  waSettings,
                  systemSettings,
                  voucherSettings,
                  waLogs,
                  packages,
                  nodes,
                  customers,
                  devices,
                  pppoeProfiles,
                  pppoeAccounts,
                  hotspotProfiles,
                  hotspotVouchers,
                  mikrotikRouters,
                  inventory,
                  partners,
                  salesLeads,
                  transactions,
                  tickets,
                }}
              />
            )}
          </main>
        </div>
      </div>
    </div>
  );
}
