import type { Timestamp } from 'firebase/firestore';

export type UserRole = 'admin' | 'noc' | 'mitra' | 'sales' | 'kasir' | 'pelanggan';

export const BLUEPRINT_LIMITS = {
  idPattern: /^[a-zA-Z0-9_-]+$/,
  idMaxLen: 128,
  displayNameMax: 120,
  codeMax: 40,
  nameMax: 120,
  phoneMax: 32,
  addressMax: 240,
  areaMax: 80,
  ssidMax: 64,
  notesMax: 300,
  descriptionMax: 240,
  subjectMax: 160,
} as const;

export function sanitizeText(value: string, maxLen: number): string {
  return value.trim().slice(0, maxLen);
}

export interface UserProfile {
  id?: string;
  uid: string;
  displayName: string;
  role: UserRole;
  ownerId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface WebsiteConfig {
  id: string;
  brandName: string;
  heroTitle: string;
  heroSubtitle: string;
  promoBanner: string;
  whatsappNumber: string;
  officeAddress: string;
  coverageArea: string;
  showPackages: boolean;
  showHotspotPromo: boolean;
  showLeadForm: boolean;
  ownerId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface InternetPackage {
  id: string;
  name: string;
  speedMbps: number;
  monthlyPrice: number;
  installationFee: number;
  mitraCommissionPct: number;
  salesBonus: number;
  active: boolean;
  ownerId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type NodeType = 'SERVER' | 'OLT' | 'ODC' | 'ODP' | 'AP' | 'MC';
export type NodeStatus = 'online' | 'warning' | 'offline';
export type SplitterMode = 'none' | 'plc' | 'ratio' | 'dual_ratio';
export type PortBranchType =
  | 'auto'
  | 'tap'
  | 'thru'
  | 'ratio1_tap'
  | 'ratio1_thru'
  | 'ratio2_tap'
  | 'ratio2_thru';

export interface NetworkNode {
  id: string;
  code: string;
  type: NodeType;
  name: string;
  lat: number;
  lng: number;
  parentNodeId?: string;
  uplinkPortLabel?: string;
  mikrotikRouterId?: string;
  cableWaypoints?: string;
  splitterMode?: SplitterMode;
  splitterSpec?: string;
  secondaryRatioSpec?: string;
  secondaryPlcSpec?: string;
  branch1Label?: string;
  branch2Label?: string;
  parentPortBranch?: PortBranchType;
  oltTxPowerDbm?: number;
  oltPonPowers?: string;
  spliceCount?: number;
  capacityPorts: number;
  usedPorts: number;
  status: NodeStatus;
  coverageRadiusM: number;
  area: string;
  ownerId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type BillingStatus = 'lunas' | 'belum_bayar' | 'isolir';

export type CustomerServiceType = 'pppoe' | 'hotspot_rumahan';

export interface Customer {
  id: string;
  customerCode: string;
  fullName: string;
  phone: string;
  address: string;
  rtRw: string;
  lat: number;
  lng: number;
  odpId: string;
  odpPortNumber?: number;
  cableWaypoints?: string;
  customerBranch?: PortBranchType;
  packageId: string;
  packageName: string;
  monthlyFee: number;
  pppoeUser: string;
  billingStatus: BillingStatus;
  dueDay: number;
  balance?: number;
  autoRenewFromBalance?: boolean;
  lastAutoRenewPeriodKey?: string;
  serviceType?: CustomerServiceType;
  hotspotUsername?: string;
  hotspotPassword?: string;
  hotspotProfileName?: string;
  mikrotikRouterId?: string;
  mikrotikRouterName?: string;
  portalPin?: string;
  portalUid?: string;
  mitraId?: string;
  salesId?: string;
  ownerId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type DeviceStatus = 'online' | 'los' | 'offline';

export interface AcsDevice {
  id: string;
  serialNumber: string;
  model: string;
  manufacturer: string;
  customerId: string;
  customerName: string;
  pppoeUser: string;
  ipAddress: string;
  macAddress: string;
  rxPowerDbm: number;
  txPowerDbm: number;
  temperatureC: number;
  uptimeSeconds: number;
  ssid: string;
  wifiClients: number;
  firmwareVersion: string;
  status: DeviceStatus;
  lastCommand: string;
  genieAcsId?: string;
  portalUid?: string;
  ownerId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface GenieAcsPublicConfig {
  configured: boolean;
  nbiUrl: string;
  username: string;
  hasPassword: boolean;
  autoSyncEnabled: boolean;
  syncIntervalSec: number;
  lastSyncAt: string;
  lastStatus: 'terhubung' | 'terputus' | 'belum_diatur';
  lastMessage: string;
}

export interface GenieAcsDevicePayload {
  genieAcsId: string;
  serialNumber: string;
  manufacturer: string;
  model: string;
  pppoeUser: string;
  ipAddress: string;
  macAddress: string;
  rxPowerDbm: number;
  txPowerDbm: number;
  temperatureC: number;
  uptimeSeconds: number;
  ssid: string;
  wifiClients: number;
  firmwareVersion: string;
  status: DeviceStatus;
  lastInform: string;
}

export interface PulledMikrotikProfileItem {
  routerProfileId: string;
  name: string;
  rateLimit: string;
  localAddress: string;
  remotePool: string;
  sharedUsers: number;
  comment: string;
}

export interface PulledMikrotikPoolItem {
  id: string;
  name: string;
  ranges: string;
  nextPool: string;
}

export interface PulledMikrotikSecretItem {
  routerSecretId: string;
  username: string;
  password: string;
  profile: string;
  service: string;
  disabled: boolean;
  callerId: string;
  ipAddress: string;
  uptime: string;
  comment: string;
  status: PppoeStatus;
}

export interface PulledMikrotikActiveSessionItem {
  username: string;
  address: string;
  callerId: string;
  uptime: string;
  rxBytes?: number;
  txBytes?: number;
}

export interface PulledMikrotikSecretStateItem {
  username: string;
  profile: string;
  disabled: boolean;
  isIsolir: boolean;
}

export interface PulledMikrotikActiveSnapshotPayload {
  activeSessions: PulledMikrotikActiveSessionItem[];
  secretStates: PulledMikrotikSecretStateItem[];
  activeCount: number;
  activeHotspotUsers?: string[];
}

export type PppoeStatus = 'aktif' | 'isolir' | 'offline';

export interface PppoeAccount {
  id: string;
  username: string;
  password: string;
  profile: string;
  customerId: string;
  customerName: string;
  ipAddress: string;
  callerId: string;
  uptime: string;
  rxRateMbps: number;
  txRateMbps: number;
  status: PppoeStatus;
  mikrotikRouterId?: string;
  mikrotikRouterName?: string;
  periodUsageRxBytes?: number;
  periodUsageTxBytes?: number;
  usagePeriodKey?: string;
  lastSessionRxBytes?: number;
  lastSessionTxBytes?: number;
  ownerId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type VoucherStatus = 'tersedia' | 'terpakai' | 'kadaluarsa';
export type VoucherCharType =
  | 'alnum_upper'
  | 'alpha_upper'
  | 'alpha_lower'
  | 'numeric'
  | 'alnum_mixed';
export type VoucherUserMode = 'vc' | 'up';

export interface VoucherSettings {
  id: string;
  prefix: string;
  separator: '-' | '_' | '';
  codeLength: number;
  charType: VoucherCharType;
  userMode: VoucherUserMode;
  includeProfileCode: boolean;
  defaultCount: number;
  defaultSoldBy: string;
  hotspotDnsName: string;
  cardFooterNote: string;
  showPriceOnCard: boolean;
  cardsPerRow: number;
  ownerId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface HotspotVoucher {
  id: string;
  code: string;
  password?: string;
  profileName: string;
  durationLabel: string;
  speedLimit: string;
  price: number;
  status: VoucherStatus;
  soldBy: string;
  mikrotikRouterId?: string;
  mikrotikRouterName?: string;
  ownerId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type PartnerType = 'Reseller' | 'Kolektor' | 'Teknisi Area';

export interface MitraPartner {
  id: string;
  code: string;
  name: string;
  area: string;
  type: PartnerType;
  activeCustomers: number;
  revenueSharePct: number;
  walletBalance: number;
  totalCommissionEarned: number;
  status: 'aktif' | 'nonaktif';
  ownerId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type SalesStage = 'prospek' | 'survey' | 'instalasi' | 'aktif' | 'batal';

export interface SalesLead {
  id: string;
  prospectName: string;
  area: string;
  packageId: string;
  packageName: string;
  salesRepName: string;
  stage: SalesStage;
  estimatedFee: number;
  commissionAmount: number;
  lat: number;
  lng: number;
  notes: string;
  ownerId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type PaymentMethod = 'Tunai' | 'QRIS' | 'Transfer Bank' | 'Saldo Pelanggan';
export type TransactionStatus = 'lunas' | 'pending' | 'batal';

export interface FinancialTransaction {
  id: string;
  invoiceNumber: string;
  type: 'pemasukan' | 'pengeluaran';
  category: string;
  description: string;
  customerId?: string;
  customerName?: string;
  partnerId?: string;
  amount: number;
  paymentMethod: PaymentMethod;
  cashierName: string;
  status: TransactionStatus;
  portalUid?: string;
  ownerId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type TicketCategory =
  | 'Gangguan LOS'
  | 'Lambat'
  | 'Ganti Password WiFi'
  | 'Tagihan'
  | 'Reset Akun';

export interface SupportTicket {
  id: string;
  customerId: string;
  customerName: string;
  subject: string;
  category: TicketCategory;
  priority: 'normal' | 'tinggi';
  status: 'terbuka' | 'diproses' | 'selesai';
  portalUid?: string;
  ownerId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PppoeProfile {
  id: string;
  name: string;
  rateLimit: string;
  localAddress: string;
  remotePool: string;
  sharedUsers: number;
  monthlyPrice: number;
  mikrotikRouterId?: string;
  mikrotikRouterName?: string;
  ownerId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface HotspotProfile {
  id: string;
  name: string;
  durationLabel: string;
  speedLimit: string;
  sharedUsers: number;
  price: number;
  validityLabel: string;
  mikrotikRouterId?: string;
  mikrotikRouterName?: string;
  ownerId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type MikrotikApiMode = 'routeros-api' | 'rest-api';
export type MikrotikStatus = 'terhubung' | 'terputus' | 'gangguan';

export interface MikrotikRouter {
  id: string;
  name: string;
  host: string;
  apiPort: number;
  apiMode: MikrotikApiMode;
  username: string;
  routerOsVersion: 'v7' | 'v6';
  status: MikrotikStatus;
  lastLatencyMs: number;
  identity: string;
  activePppoe: number;
  activeHotspot: number;
  notes: string;
  ownerId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type WaTemplateKey =
  | 'pelanggan_baru'
  | 'reset_akun'
  | 'topup_saldo'
  | 'gangguan'
  | 'voucher'
  | 'invoice'
  | 'pembayaran'
  | 'perpanjangan'
  | 'isolir';

export interface WaSettings {
  id: string;
  botNumber: string;
  autoSendInvoice: boolean;
  reminderDaysBeforeDue?: number;
  autoSendVoucher: boolean;
  autoSendOutage: boolean;
  tplPelangganBaru?: string;
  tplResetAkun?: string;
  tplTopUpSaldo?: string;
  tplGangguan: string;
  tplVoucher: string;
  tplInvoice: string;
  tplPembayaran: string;
  tplPerpanjangan?: string;
  tplIsolir: string;
  ownerId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface WaMessageLog {
  id: string;
  recipient: string;
  templateType: string;
  message: string;
  channel: 'baileys-bot' | 'wa-web';
  status: 'terkirim' | 'gagal';
  detail: string;
  ownerId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type InventoryCategory =
  | 'ONT / Modem'
  | 'Kabel Fiber'
  | 'ODP / Splitter'
  | 'MikroTik / Switch'
  | 'Aksesoris FO'
  | 'Lainnya';

export type InventoryCondition = 'baru' | 'bekas_pakai' | 'perbaikan' | 'habis';

export interface InventoryItem {
  id: string;
  sku: string;
  name: string;
  category: InventoryCategory;
  unit: string;
  stockQty: number;
  minStock: number;
  unitPrice: number;
  location: string;
  serialOrBatch: string;
  condition: InventoryCondition;
  notes: string;
  ownerId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface SystemUpdateConfig {
  id: string;
  githubRepo: string;
  githubBranch: string;
  autoCheckUpdate: boolean;
  lastBackupAt: string;
  lastCheckedAt: string;
  lastKnownCommit: string;
  ownerId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type ActiveModule =
  | 'overview'
  | 'acs'
  | 'mikrotik'
  | 'radius'
  | 'pppoe'
  | 'hotspot'
  | 'inventaris'
  | 'portal'
  | 'maps'
  | 'mitra'
  | 'sales'
  | 'tagihan'
  | 'kasir'
  | 'keuangan'
  | 'wa_settings'
  | 'backup_update'
  | 'website';

export type PppoeSubTab = 'profil' | 'pelanggan';
export type HotspotSubTab = 'profil' | 'voucher' | 'rumahan' | 'pengaturan' | 'kirim_wa';

export interface RadiusNasClientPublic {
  id: string;
  name: string;
  ipAddress: string;
  hasSecret: boolean;
  secretMasked: string;
  vendor: 'mikrotik' | 'other';
  mikrotikRouterId?: string;
  coaEnabled: boolean;
  coaPort: number;
  notes?: string;
}

export interface RadiusPublicConfig {
  enabled: boolean;
  authPort: number;
  acctPort: number;
  coaPort: number;
  defaultRateLimit: string;
  isolirProfileName: string;
  isolirRateLimit: string;
  isolirPool: string;
  nasClients: RadiusNasClientPublic[];
  freeRadiusSql: {
    enabled: boolean;
    engine: 'mysql' | 'postgres';
    host: string;
    port: number;
    database: string;
    userMasked: string;
    hasPassword: boolean;
    syncedAt: string;
  };
  runtime: {
    authListening: boolean;
    acctListening: boolean;
    lastError: string | null;
    startedAt: string | null;
  };
  syncedUsersCount: number;
  lastUsersSyncAt: string;
}

export interface RadiusSyncedUserSummary {
  username: string;
  service: 'pppoe' | 'hotspot';
  profile: string;
  rateLimit: string;
  framedPool: string;
  ipAddress: string;
  status: 'aktif' | 'isolir' | 'kadaluarsa';
  customerName: string;
  sessionTimeoutSec?: number;
}

export interface RadiusAcctSession {
  sessionId: string;
  username: string;
  nasIp: string;
  framedIp: string;
  callingStationId: string;
  service: 'pppoe' | 'hotspot';
  startedAt: string;
  lastUpdateAt: string;
  sessionTimeSec: number;
  inputOctets: number;
  outputOctets: number;
  rateLimit: string;
}

export interface RadiusAuthLog {
  id: string;
  timestamp: string;
  username: string;
  nasIp: string;
  authType: 'PAP' | 'CHAP' | 'TEST';
  result: 'Accept' | 'Reject';
  service: 'pppoe' | 'hotspot' | 'unknown';
  rateLimit: string;
  replyMessage: string;
}
