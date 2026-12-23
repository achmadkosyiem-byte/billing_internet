import { Timestamp } from 'firebase/firestore';
import type {
  AcsDevice,
  BillingStatus,
  Customer,
  FinancialTransaction,
  GenieAcsDevicePayload,
  HotspotProfile,
  HotspotVoucher,
  InternetPackage,
  InventoryCondition,
  InventoryItem,
  MikrotikRouter,
  MitraPartner,
  NetworkNode,
  PaymentMethod,
  PortBranchType,
  PppoeAccount,
  PppoeProfile,
  PppoeStatus,
  PulledMikrotikActiveSnapshotPayload,
  PulledMikrotikProfileItem,
  PulledMikrotikSecretItem,
  SalesLead,
  SalesStage,
  SupportTicket,
  SystemUpdateConfig,
  TicketCategory,
  TransactionStatus,
  VoucherSettings,
  WaMessageLog,
  WaSettings,
  WebsiteConfig,
} from '../types';
import { generateInvoiceCode, getBillingPeriodInfo } from '../utils/format';
import {
  computeCustomerProrataForMonth,
  getDaysInMonth,
  type ProrataBasis,
} from '../utils/prorata';
import { generateVoucherCredential } from '../utils/voucherGenerator';
import { generatePortalPin } from '../utils/whatsapp';
import { getRealtimeClientId } from './realtimeClient';

const STORAGE_KEY = 'iqomedia_local_db_v1';
const LEGACY_STORAGE_KEY = 'nusanet_local_db_v3';

export interface LocalDbState {
  websiteConfig: WebsiteConfig;
  waSettings: WaSettings;
  systemSettings: SystemUpdateConfig;
  voucherSettings: VoucherSettings;
  waLogs: WaMessageLog[];
  packages: InternetPackage[];
  nodes: NetworkNode[];
  customers: Customer[];
  devices: AcsDevice[];
  pppoeProfiles: PppoeProfile[];
  pppoeAccounts: PppoeAccount[];
  hotspotProfiles: HotspotProfile[];
  hotspotVouchers: HotspotVoucher[];
  mikrotikRouters: MikrotikRouter[];
  inventory: InventoryItem[];
  partners: MitraPartner[];
  salesLeads: SalesLead[];
  transactions: FinancialTransaction[];
  tickets: SupportTicket[];
}

type Listener = (state: LocalDbState) => void;
const listeners = new Set<Listener>();

function nowTs(): Timestamp {
  return Timestamp.now();
}

export function getDefaultWebsiteConfig(): WebsiteConfig {
  const ts = nowTs();
  return {
    id: 'main',
    brandName: 'IQO MEDIA',
    heroTitle: 'Internet Fiber RT-RW Net Stabil untuk Rumah dan Usaha Warga',
    heroSubtitle:
      'Koneksi fiber optik berkecepatan simetris dengan pemantauan jaringan 24 jam, pemasangan cepat di lingkungan RW 05, dan pembayaran tagihan tanpa antre.',
    promoBanner: 'Gratis biaya survey lokasi & diskon pemasangan 50% untuk warga RT 01 - RT 05',
    whatsappNumber: '0812-8800-9900',
    officeAddress: 'Jl. Tebet Timur Dalam No. 12, Jakarta Selatan',
    coverageArea: 'RW 05 Tebet Timur & Sekitarnya',
    showPackages: true,
    showHotspotPromo: true,
    showLeadForm: true,
    ownerId: 'local_admin',
    createdAt: ts,
    updatedAt: ts,
  };
}

export function getDefaultWaSettings(): WaSettings {
  const ts = nowTs();
  return {
    id: 'main',
    botNumber: 'Belum terhubung',
    autoSendInvoice: true,
    reminderDaysBeforeDue: 3,
    autoSendVoucher: true,
    autoSendOutage: true,
    tplPelangganBaru:
      'Selamat datang di *{{brand}}*, {{nama}}!\n\nAkun layanan & Portal Pelanggan Anda telah aktif:\n• Paket: {{paket}}\n• ID Pelanggan: *{{kode_pelanggan}}*\n• Password Portal: *{{password_portal}}*\n• Password PPPoE/Hotspot: {{password_pppoe}}\n• URL Portal: {{url_portal}}\n\nGunakan ID Pelanggan & Password di atas untuk cek tagihan, ubah Wi-Fi, dan lapor gangguan.',
    tplResetAkun:
      'Halo {{nama}}, permintaan reset akun Portal Pelanggan *{{brand}}* berhasil diproses.\n\nBerikut kredensial terbaru Anda:\n• ID Pelanggan: *{{kode_pelanggan}}*\n• Password Portal Baru: *{{password_portal}}*\n• Password PPPoE/Wi-Fi: {{password_pppoe}}\n• URL Portal: {{url_portal}}\n\nHarap simpan data ini dengan aman.',
    tplTopUpSaldo:
      'Isi ulang saldo berhasil! Halo {{nama}} ({{kode_pelanggan}}), top-up saldo sebesar *{{nominal}}* via {{metode}} telah diterima.\n• Saldo Saat Ini: *{{sisa_saldo}}*\n\n{{faktur}}\n\nTerima kasih — {{brand}}.',
    tplGangguan:
      'Yth. {{nama}}, saat ini terdapat gangguan di area {{area}} ({{kendala}}). Tim teknisi {{brand}} sedang melakukan penanganan. Terima kasih atas pengertiannya.',
    tplVoucher:
      'Terima kasih telah membeli voucher {{brand}}.\nKode Voucher: *{{kode_voucher}}*\nPaket: {{profil}} ({{durasi}} · {{kecepatan}})\nHarga: {{harga}}\nSilakan login di halaman portal Wi-Fi.',
    tplInvoice:
      'Halo {{nama}} ({{kode_pelanggan}}), tagihan internet {{paket}} periode bulan ini sebesar *{{tagihan}}* (No. {{invoice}}) jatuh tempo tanggal {{jatuh_tempo}}. Terima kasih — {{brand}}.',
    tplPembayaran:
      'Pembayaran diterima! Terima kasih {{nama}}, invoice *{{invoice}}* sebesar *{{tagihan}}* via {{metode}} telah LUNAS.\n\n{{faktur}}\n\nTerima kasih — {{brand}}.',
    tplIsolir:
      'Pemberitahuan {{brand}}: Layanan untuk {{nama}} ({{kode_pelanggan}}) saat ini berstatus isolir karena tagihan {{tagihan}} belum terselesaikan. Segera lakukan pembayaran untuk aktivasi otomatis.',
    tplPerpanjangan:
      'Perpanjangan otomatis berhasil! Halo {{nama}} ({{kode_pelanggan}}), paket *{{paket}}* periode {{periode}} telah diperpanjang otomatis dari Saldo Pelanggan sebesar *{{tagihan}}*. Sisa saldo Anda: *{{sisa_saldo}}*.\n\n{{faktur}}\n\nTerima kasih — {{brand}}.',
    ownerId: 'local_admin',
    createdAt: ts,
    updatedAt: ts,
  };
}

export function getDefaultSystemSettings(): SystemUpdateConfig {
  const ts = nowTs();
  return {
    id: 'main',
    githubRepo: 'achmadkosyiem-byte/billing_internet',
    githubBranch: 'main',
    autoCheckUpdate: true,
    lastBackupAt: '',
    lastCheckedAt: '',
    lastKnownCommit: '',
    ownerId: 'local_admin',
    createdAt: ts,
    updatedAt: ts,
  };
}

export function getDefaultVoucherSettings(): VoucherSettings {
  const ts = nowTs();
  return {
    id: 'main',
    prefix: 'IQO',
    separator: '-',
    codeLength: 6,
    charType: 'alnum_upper',
    userMode: 'vc',
    includeProfileCode: false,
    defaultCount: 10,
    defaultSoldBy: 'Loket Utama',
    hotspotDnsName: 'hotspot.iqomedia.id',
    cardFooterNote: 'Buka browser ke hotspot.iqomedia.id untuk login Wi-Fi',
    showPriceOnCard: true,
    cardsPerRow: 3,
    ownerId: 'local_admin',
    createdAt: ts,
    updatedAt: ts,
  };
}

function buildInitialState(): LocalDbState {
  const ts = nowTs();
  return {
    websiteConfig: getDefaultWebsiteConfig(),
    waSettings: getDefaultWaSettings(),
    systemSettings: getDefaultSystemSettings(),
    voucherSettings: getDefaultVoucherSettings(),
    waLogs: [],
    packages: [
      { id: 'pkg_home_20', name: 'Home Hemat 20 Mbps', speedMbps: 20, monthlyPrice: 150000, installationFee: 150000, mitraCommissionPct: 12, salesBonus: 35000, active: true, ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'pkg_family_50', name: 'Keluarga Lancar 50 Mbps', speedMbps: 50, monthlyPrice: 245000, installationFee: 150000, mitraCommissionPct: 15, salesBonus: 50000, active: true, ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'pkg_bisnis_100', name: 'UMKM Pro 100 Mbps', speedMbps: 100, monthlyPrice: 420000, installationFee: 200000, mitraCommissionPct: 18, salesBonus: 85000, active: true, ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
    ],
    nodes: [
      { id: 'node_olt_pusat', code: 'OLT-PUSAT-01', type: 'OLT', name: 'Server NOC & OLT EPON Utama', lat: -6.2297, lng: 106.8545, oltTxPowerDbm: 7, capacityPorts: 16, usedPorts: 8, status: 'online', coverageRadiusM: 450, area: 'RW 05 Tebet Timur', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'node_odc_a', code: 'ODC-RW05-A', type: 'ODC', name: 'Kabinet ODC Jl. Tebet Barat', lat: -6.2312, lng: 106.8508, parentNodeId: 'node_olt_pusat', uplinkPortLabel: 'PON 1', splitterMode: 'plc', splitterSpec: '1:4', capacityPorts: 24, usedPorts: 14, status: 'online', coverageRadiusM: 220, area: 'RW 05 Barat', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'node_odp_01', code: 'ODP-RT01-01', type: 'ODP', name: 'Tiang ODP RT 01 Gang Melati', lat: -6.2328, lng: 106.8492, parentNodeId: 'node_odc_a', splitterMode: 'plc', splitterSpec: '1:8', capacityPorts: 8, usedPorts: 6, status: 'online', coverageRadiusM: 120, area: 'RT 01 / RW 05', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'node_odp_02', code: 'ODP-RT03-02', type: 'ODP', name: 'Tiang ODP RT 03 Pasar Baru', lat: -6.2281, lng: 106.8576, parentNodeId: 'node_olt_pusat', uplinkPortLabel: 'PON 2', splitterMode: 'dual_ratio', splitterSpec: '30:70', secondaryRatioSpec: '20:80', secondaryPlcSpec: '1:8', branch1Label: 'Ke Utara', branch2Label: 'Ke Barat', capacityPorts: 8, usedPorts: 7, status: 'warning', coverageRadiusM: 120, area: 'RT 03 / RW 05', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'node_ap_balai', code: 'AP-BALAI-01', type: 'AP', name: 'Sector AP Hotspot Balai Warga', lat: -6.2335, lng: 106.8559, parentNodeId: 'node_olt_pusat', uplinkPortLabel: 'PON 3', capacityPorts: 32, usedPorts: 18, status: 'online', coverageRadiusM: 160, area: 'RT 04 / RW 05', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
    ],
    partners: [
      { id: 'mitra_01', code: 'MTR-01', name: 'Kios Mas Hendra (Kolektor RW 05)', area: 'RT 01 - RT 03 / RW 05', type: 'Kolektor', activeCustomers: 28, revenueSharePct: 12, walletBalance: 685000, totalCommissionEarned: 2450000, status: 'aktif', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'mitra_02', code: 'MTR-02', name: 'Warnet & Reseller Berkah Jaya', area: 'RW 06 Tebet Selatan', type: 'Reseller', activeCustomers: 19, revenueSharePct: 15, walletBalance: 940000, totalCommissionEarned: 3120000, status: 'aktif', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'mitra_03', code: 'MTR-03', name: 'Rizky Fiber Field Tech', area: 'Semua Cluster', type: 'Teknisi Area', activeCustomers: 12, revenueSharePct: 10, walletBalance: 320000, totalCommissionEarned: 1580000, status: 'aktif', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
    ],
    customers: [
      { id: 'cust_01', customerCode: 'PLG-1001', fullName: 'Budi Santoso', phone: '0812-8841-2201', address: 'Jl. Melati No. 14, Tebet Timur', rtRw: 'RT 01 / RW 05', lat: -6.2331, lng: 106.8498, odpId: 'node_odp_01', packageId: 'pkg_family_50', packageName: 'Keluarga Lancar 50 Mbps', monthlyFee: 245000, pppoeUser: 'budi_1001@iqomedia.id', billingStatus: 'belum_bayar', dueDay: 10, portalUid: 'cust_01', mitraId: 'mitra_01', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'cust_02', customerCode: 'PLG-1002', fullName: 'Siti Aminah (Warung Berkah)', phone: '0813-1129-4430', address: 'Jl. Tebet Barat Dalam No. 8', rtRw: 'RT 02 / RW 05', lat: -6.2316, lng: 106.8515, odpId: 'node_odc_a', packageId: 'pkg_bisnis_100', packageName: 'UMKM Pro 100 Mbps', monthlyFee: 420000, pppoeUser: 'siti_1002@iqomedia.id', billingStatus: 'lunas', dueDay: 5, portalUid: 'cust_02', mitraId: 'mitra_01', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'cust_03', customerCode: 'PLG-1003', fullName: 'Agus Setiawan', phone: '0856-9091-7712', address: 'Gg. Kenanga No. 22, Pasar Baru', rtRw: 'RT 03 / RW 05', lat: -6.2286, lng: 106.8581, odpId: 'node_odp_02', packageId: 'pkg_home_20', packageName: 'Home Hemat 20 Mbps', monthlyFee: 150000, pppoeUser: 'agus_1003@iqomedia.id', billingStatus: 'lunas', dueDay: 15, portalUid: 'cust_03', mitraId: 'mitra_02', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'cust_04', customerCode: 'PLG-1004', fullName: 'Dian Pratama', phone: '0878-3320-1190', address: 'Jl. Balai Warga No. 5', rtRw: 'RT 04 / RW 05', lat: -6.2341, lng: 106.8565, odpId: 'node_ap_balai', packageId: 'pkg_family_50', packageName: 'Keluarga Lancar 50 Mbps', monthlyFee: 245000, pppoeUser: 'dian_1004@iqomedia.id', billingStatus: 'isolir', dueDay: 2, portalUid: 'cust_04', mitraId: 'mitra_01', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
    ],
    devices: [
      { id: 'dev_01', serialNumber: 'ZTEGC8812F01', model: 'F609 v5.3', manufacturer: 'ZTE', customerId: 'cust_01', customerName: 'Budi Santoso', pppoeUser: 'budi_1001@iqomedia.id', ipAddress: '10.10.24.101', macAddress: '48:8D:36:A1:20:01', rxPowerDbm: -18.7, txPowerDbm: 2.4, temperatureC: 43, uptimeSeconds: 1124500, ssid: 'Rumah_Budi_5G', wifiClients: 7, firmwareVersion: 'V5.3.0P2T6', status: 'online', lastCommand: 'Inform Periodik TR-069', portalUid: 'cust_01', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'dev_02', serialNumber: 'HWTC4920A102', model: 'HG8245H5', manufacturer: 'Huawei', customerId: 'cust_02', customerName: 'Siti Aminah (Warung Berkah)', pppoeUser: 'siti_1002@iqomedia.id', ipAddress: '10.10.24.102', macAddress: '70:72:3C:B4:11:02', rxPowerDbm: -17.2, txPowerDbm: 2.1, temperatureC: 46, uptimeSeconds: 2458200, ssid: 'WarungBerkah_WiFi', wifiClients: 14, firmwareVersion: 'V5R019C10S', status: 'online', lastCommand: 'GetParameterValues OK', portalUid: 'cust_02', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'dev_03', serialNumber: 'ZTEGC7701D03', model: 'F670L', manufacturer: 'ZTE', customerId: 'cust_03', customerName: 'Agus Setiawan', pppoeUser: 'agus_1003@iqomedia.id', ipAddress: '10.10.24.103', macAddress: '48:8D:36:C8:42:03', rxPowerDbm: -28.9, txPowerDbm: 1.8, temperatureC: 51, uptimeSeconds: 43200, ssid: 'Agus_HomeNet', wifiClients: 3, firmwareVersion: 'V1.1.20P1T2', status: 'online', lastCommand: 'Peringatan Redaman (-28.9 dBm)', portalUid: 'cust_03', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'dev_04', serialNumber: 'FHTT9102E04', model: 'AN5506-04-F', manufacturer: 'FiberHome', customerId: 'cust_04', customerName: 'Dian Pratama', pppoeUser: 'dian_1004@iqomedia.id', ipAddress: '0.0.0.0', macAddress: '00:25:9E:D1:55:04', rxPowerDbm: -40.0, txPowerDbm: 0.0, temperatureC: 39, uptimeSeconds: 0, ssid: 'Dian_WiFi', wifiClients: 0, firmwareVersion: 'RP2602', status: 'los', lastCommand: 'Alarm LOS / Isolir Billing', portalUid: 'cust_04', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
    ],
    pppoeProfiles: [
      { id: 'prof_20m', name: '20M-Home', rateLimit: '20M/20M', localAddress: '10.10.24.1', remotePool: 'pool-pppoe-home', sharedUsers: 1, monthlyPrice: 150000, ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'prof_50m', name: '50M-Keluarga', rateLimit: '50M/50M', localAddress: '10.10.24.1', remotePool: 'pool-pppoe-home', sharedUsers: 1, monthlyPrice: 245000, ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'prof_100m', name: '100M-UMKM', rateLimit: '100M/100M', localAddress: '10.10.24.1', remotePool: 'pool-pppoe-bisnis', sharedUsers: 1, monthlyPrice: 420000, ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'prof_isolir', name: 'ISOLIR-POOL', rateLimit: '64k/64k', localAddress: '10.99.0.1', remotePool: 'pool-isolir', sharedUsers: 1, monthlyPrice: 0, ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
    ],
    pppoeAccounts: [
      { id: 'pppoe_01', username: 'budi_1001@iqomedia.id', password: 'budi#2026', profile: '50M-Keluarga', customerId: 'cust_01', customerName: 'Budi Santoso', ipAddress: '10.10.24.101', callerId: '48:8D:36:A1:20:01', uptime: '13d 04h 12m', rxRateMbps: 24.8, txRateMbps: 6.2, status: 'aktif', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'pppoe_02', username: 'siti_1002@iqomedia.id', password: 'siti#2026', profile: '100M-UMKM', customerId: 'cust_02', customerName: 'Siti Aminah (Warung Berkah)', ipAddress: '10.10.24.102', callerId: '70:72:3C:B4:11:02', uptime: '28d 10h 50m', rxRateMbps: 61.4, txRateMbps: 14.5, status: 'aktif', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'pppoe_03', username: 'agus_1003@iqomedia.id', password: 'agus#2026', profile: '20M-Home', customerId: 'cust_03', customerName: 'Agus Setiawan', ipAddress: '10.10.24.103', callerId: '48:8D:36:C8:42:03', uptime: '0d 12h 00m', rxRateMbps: 8.1, txRateMbps: 2.3, status: 'aktif', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'pppoe_04', username: 'dian_1004@iqomedia.id', password: 'dian#2026', profile: 'ISOLIR-POOL', customerId: 'cust_04', customerName: 'Dian Pratama', ipAddress: '10.99.0.14', callerId: '00:25:9E:D1:55:04', uptime: '0d 00h 00m', rxRateMbps: 0, txRateMbps: 0, status: 'isolir', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
    ],
    hotspotProfiles: [
      { id: 'hs_3j', name: 'Paket 3 Jam', durationLabel: '3 Jam', speedLimit: '5M/5M', sharedUsers: 1, price: 3000, validityLabel: '1 Hari', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'hs_1h', name: 'Harian 24 Jam', durationLabel: '24 Jam', speedLimit: '10M/10M', sharedUsers: 1, price: 7000, validityLabel: '2 Hari', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'hs_7h', name: 'Mingguan 7 Hari', durationLabel: '7 Hari', speedLimit: '15M/15M', sharedUsers: 2, price: 30000, validityLabel: '7 Hari', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'hs_30h', name: 'Bulanan Hotspot', durationLabel: '30 Hari', speedLimit: '20M/20M', sharedUsers: 2, price: 85000, validityLabel: '30 Hari', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
    ],
    hotspotVouchers: [
      { id: 'vch_01', code: 'IQO-3J-8841', profileName: 'Paket 3 Jam', durationLabel: '3 Jam', speedLimit: '5M/5M', price: 3000, status: 'tersedia', soldBy: 'Loket Utama', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'vch_02', code: 'IQO-3J-4920', profileName: 'Paket 3 Jam', durationLabel: '3 Jam', speedLimit: '5M/5M', price: 3000, status: 'terpakai', soldBy: 'Kios Mas Hendra', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'vch_03', code: 'IQO-1H-7714', profileName: 'Harian 24 Jam', durationLabel: '24 Jam', speedLimit: '10M/10M', price: 7000, status: 'tersedia', soldBy: 'Loket Utama', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'vch_04', code: 'IQO-7H-3319', profileName: 'Mingguan 7 Hari', durationLabel: '7 Hari', speedLimit: '15M/15M', price: 30000, status: 'tersedia', soldBy: 'Loket Utama', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'vch_05', code: 'IQO-1H-6628', profileName: 'Harian 24 Jam', durationLabel: '24 Jam', speedLimit: '10M/10M', price: 7000, status: 'terpakai', soldBy: 'Warnet Berkah Jaya', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
    ],
    mikrotikRouters: [
      { id: 'mk_core_01', name: 'MikroTik CCR Core RW 05', host: '103.145.22.10', apiPort: 8728, apiMode: 'routeros-api', username: 'noc_iqomedia', routerOsVersion: 'v7', status: 'terputus', lastLatencyMs: 0, identity: 'CCR2004-IQOMEDIA-Core', activePppoe: 4, activeHotspot: 12, notes: 'Router gateway utama PPPoE & Hotspot RW 05', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
    ],
    inventory: [
      { id: 'inv_01', sku: 'ONT-ZTE-F609', name: 'ONT ZTE F609 v5.3 Dual Band', category: 'ONT / Modem', unit: 'unit', stockQty: 14, minStock: 5, unitPrice: 185000, location: 'Gudang Utama NOC', serialOrBatch: 'BATCH-2612-ZTE', condition: 'baru', notes: 'Siap provisioning TR-069 & PPPoE', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'inv_02', sku: 'ONT-HW-8245H5', name: 'ONT Huawei HG8245H5 GPON', category: 'ONT / Modem', unit: 'unit', stockQty: 8, minStock: 5, unitPrice: 210000, location: 'Gudang Utama NOC', serialOrBatch: 'BATCH-2611-HWT', condition: 'baru', notes: 'Stok cadangan paket bisnis & keluarga', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'inv_03', sku: 'FO-DROP-1C', name: 'Kabel Dropcore Fiber 1 Core 3 Seling', category: 'Kabel Fiber', unit: 'meter', stockQty: 1850, minStock: 500, unitPrice: 1150, location: 'Gudang Fiber', serialOrBatch: 'ROLL-DRP-09', condition: 'baru', notes: '2 roll tersisa untuk tarik PSB baru', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'inv_04', sku: 'ODP-PLC-1X8', name: 'Splitter PLC Modular 1:8 SC/UPC', category: 'ODP / Splitter', unit: 'pcs', stockQty: 12, minStock: 6, unitPrice: 65000, location: 'Rak ODP RW 05', serialOrBatch: 'PLC-1X8-A', condition: 'baru', notes: 'Untuk ekspansi ODP RT 03 & RT 04', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'inv_05', sku: 'MK-RB750GR3', name: 'MikroTik hEX RB750Gr3 Router', category: 'MikroTik / Switch', unit: 'unit', stockQty: 3, minStock: 2, unitPrice: 920000, location: 'Lemari NOC', serialOrBatch: 'MK-HEX-2026', condition: 'baru', notes: 'Cadangan failover & distribusi hotspot', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'inv_06', sku: 'ACC-FASTCON-SC', name: 'Fast Connector SC/UPC Biru', category: 'Aksesoris FO', unit: 'pcs', stockQty: 24, minStock: 30, unitPrice: 4500, location: 'Tas Teknisi A', serialOrBatch: 'FC-SC-04', condition: 'baru', notes: 'Stok menipis, perlu restock minggu ini', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
    ],
    salesLeads: [
      { id: 'lead_01', prospectName: 'Klinik Gigi Sehat', area: 'RT 02 / RW 05', packageId: 'pkg_bisnis_100', packageName: 'UMKM Pro 100 Mbps', salesRepName: 'Rama Saputra', stage: 'instalasi', estimatedFee: 620000, commissionAmount: 85000, lat: -6.2305, lng: 106.8524, notes: 'Siap tarik dropcore 75m dari ODC-RW05-A', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'lead_02', prospectName: 'Ibu Ratna Kosan Putri', area: 'RT 03 / RW 05', packageId: 'pkg_family_50', packageName: 'Keluarga Lancar 50 Mbps', salesRepName: 'Nadia Putri', stage: 'survey', estimatedFee: 395000, commissionAmount: 50000, lat: -6.2289, lng: 106.8569, notes: 'Cek sisa port di ODP-RT03-02', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'lead_03', prospectName: 'Pak Joko Bengkel', area: 'RT 01 / RW 05', packageId: 'pkg_home_20', packageName: 'Home Hemat 20 Mbps', salesRepName: 'Rama Saputra', stage: 'prospek', estimatedFee: 300000, commissionAmount: 35000, lat: -6.2336, lng: 106.8489, notes: 'Minta pemasangan akhir pekan', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'lead_04', prospectName: 'Laundry Express 24', area: 'RT 04 / RW 05', packageId: 'pkg_family_50', packageName: 'Keluarga Lancar 50 Mbps', salesRepName: 'Nadia Putri', stage: 'aktif', estimatedFee: 395000, commissionAmount: 50000, lat: -6.2329, lng: 106.8551, notes: 'Sudah aktif dan lunas PSB', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
    ],
    transactions: [
      { id: 'tx_seed_01', invoiceNumber: 'INV-2612-1001', type: 'pemasukan', category: 'Tagihan Bulanan', description: 'Tagihan Periode Desember - Budi Santoso', customerId: 'cust_01', customerName: 'Budi Santoso', amount: 245000, paymentMethod: 'QRIS', cashierName: 'Admin', status: 'pending', portalUid: 'cust_01', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'tx_seed_02', invoiceNumber: 'INV-2612-1002', type: 'pemasukan', category: 'Tagihan Bulanan', description: 'Pembayaran UMKM Pro 100 Mbps - Siti Aminah', customerId: 'cust_02', customerName: 'Siti Aminah (Warung Berkah)', amount: 420000, paymentMethod: 'Transfer Bank', cashierName: 'Admin', status: 'lunas', portalUid: 'cust_02', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'tx_seed_03', invoiceNumber: 'INV-2612-1003', type: 'pemasukan', category: 'Tagihan Bulanan', description: 'Pembayaran Home Hemat 20 Mbps - Agus Setiawan', customerId: 'cust_03', customerName: 'Agus Setiawan', amount: 150000, paymentMethod: 'Tunai', cashierName: 'Admin', status: 'lunas', portalUid: 'cust_03', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'tx_seed_04', invoiceNumber: 'INV-2612-1004', type: 'pemasukan', category: 'Pasang Baru', description: 'Biaya PSB + Bulan Pertama - Laundry Express 24', customerName: 'Laundry Express 24', amount: 395000, paymentMethod: 'QRIS', cashierName: 'Admin', status: 'lunas', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'tx_seed_05', invoiceNumber: 'INV-2612-1005', type: 'pengeluaran', category: 'Bandwidth Upstream', description: 'Sewa Metro-E Dedicated 500 Mbps Upstream', amount: 650000, paymentMethod: 'Transfer Bank', cashierName: 'Admin', status: 'lunas', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'tx_seed_06', invoiceNumber: 'INV-2612-1006', type: 'pengeluaran', category: 'Perawatan Fiber', description: 'Pembelian kabel dropcore 1 roll + pigtail SC/UPC', amount: 215000, paymentMethod: 'Tunai', cashierName: 'Admin', status: 'lunas', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
    ],
    tickets: [
      { id: 'tkt_seed_01', customerId: 'cust_01', customerName: 'Budi Santoso', subject: 'Minta ubah nama WiFi & kanal 5GHz agar tidak bentrok', category: 'Ganti Password WiFi', priority: 'normal', status: 'terbuka', portalUid: 'cust_01', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
      { id: 'tkt_seed_02', customerId: 'cust_03', customerName: 'Agus Setiawan', subject: 'Redaman optik naik ke -28.9 dBm setelah hujan deras', category: 'Gangguan LOS', priority: 'tinggi', status: 'diproses', portalUid: 'cust_03', ownerId: 'local_admin', createdAt: ts, updatedAt: ts },
    ],
  };
}

function hydrateTimestamps(raw: LocalDbState): LocalDbState {
  const revive = <T extends { createdAt?: unknown; updatedAt?: unknown }>(item: T): T => {
    const rev = (val: unknown): Timestamp => {
      if (val instanceof Timestamp) return val;
      if (val && typeof val === 'object' && 'seconds' in val) {
        const s = (val as { seconds: number; nanoseconds?: number }).seconds;
        return new Timestamp(s, (val as { nanoseconds?: number }).nanoseconds || 0);
      }
      return Timestamp.now();
    };
    return {
      ...item,
      createdAt: rev(item.createdAt),
      updatedAt: rev(item.updatedAt),
    };
  };

  const defaults = buildInitialState();
  const waRaw = raw.waSettings || defaults.waSettings;
  const waSettingsHydrated: WaSettings = revive({
    ...defaults.waSettings,
    ...waRaw,
    tplPerpanjangan: waRaw.tplPerpanjangan || defaults.waSettings.tplPerpanjangan,
    reminderDaysBeforeDue:
      typeof waRaw.reminderDaysBeforeDue === 'number' ? waRaw.reminderDaysBeforeDue : 3,
  });
  const rawWeb = raw.websiteConfig || defaults.websiteConfig;
  const normalizedWeb: WebsiteConfig = {
    ...rawWeb,
    brandName: /^(nusa\s*net(\s*(fiber|ops))?)$/i.test((rawWeb.brandName || '').trim())
      ? 'IQO MEDIA'
      : rawWeb.brandName || 'IQO MEDIA',
  };
  const rawVoucher = raw.voucherSettings || {};
  const normalizedVoucher = {
    ...defaults.voucherSettings,
    ...rawVoucher,
    prefix:
      (rawVoucher as Partial<VoucherSettings>).prefix === 'NSN'
        ? 'IQO'
        : (rawVoucher as Partial<VoucherSettings>).prefix ?? defaults.voucherSettings.prefix,
    hotspotDnsName:
      (rawVoucher as Partial<VoucherSettings>).hotspotDnsName === 'hotspot.nusanet.id'
        ? 'hotspot.iqomedia.id'
        : (rawVoucher as Partial<VoucherSettings>).hotspotDnsName ??
          defaults.voucherSettings.hotspotDnsName,
    cardFooterNote:
      (rawVoucher as Partial<VoucherSettings>).cardFooterNote ===
      'Buka browser ke hotspot.nusanet.id untuk login Wi-Fi'
        ? 'Buka browser ke hotspot.iqomedia.id untuk login Wi-Fi'
        : (rawVoucher as Partial<VoucherSettings>).cardFooterNote ??
          defaults.voucherSettings.cardFooterNote,
  };
  return {
    websiteConfig: revive(normalizedWeb),
    waSettings: waSettingsHydrated,
    systemSettings: revive(raw.systemSettings || defaults.systemSettings),
    voucherSettings: revive(normalizedVoucher),
    waLogs: (raw.waLogs || defaults.waLogs).map(revive),
    packages: (raw.packages || defaults.packages).map(revive),
    nodes: (raw.nodes || defaults.nodes).map(revive),
    customers: (raw.customers || defaults.customers).map(revive),
    devices: (raw.devices || defaults.devices).map(revive),
    pppoeProfiles: (raw.pppoeProfiles || defaults.pppoeProfiles).map(revive),
    pppoeAccounts: (raw.pppoeAccounts || defaults.pppoeAccounts).map(revive),
    hotspotProfiles: (raw.hotspotProfiles || defaults.hotspotProfiles).map(revive),
    hotspotVouchers: (raw.hotspotVouchers || defaults.hotspotVouchers).map(revive),
    mikrotikRouters: (raw.mikrotikRouters || defaults.mikrotikRouters).map(revive),
    inventory: (raw.inventory || defaults.inventory).map(revive),
    partners: (raw.partners || defaults.partners).map(revive),
    salesLeads: (raw.salesLeads || defaults.salesLeads).map(revive),
    transactions: (raw.transactions || defaults.transactions).map(revive),
    tickets: (raw.tickets || defaults.tickets).map(revive),
  };
}

const SERVER_AUTH_STORAGE_KEY = 'iqomedia_server_auth_v1';
const LEGACY_SERVER_AUTH_STORAGE_KEY = 'nusanet_server_auth_v1';

interface StoredServerAuth {
  token: string | null;
  role: 'admin' | 'pelanggan' | null;
  engine: 'mysql' | 'postgres' | null;
}

function loadStoredServerAuth(): StoredServerAuth {
  try {
    const raw =
      localStorage.getItem(SERVER_AUTH_STORAGE_KEY) ||
      localStorage.getItem(LEGACY_SERVER_AUTH_STORAGE_KEY);
    if (!raw) return { token: null, role: null, engine: null };
    const parsed = JSON.parse(raw) as Partial<StoredServerAuth>;
    return {
      token: typeof parsed.token === 'string' && parsed.token ? parsed.token : null,
      role: parsed.role === 'admin' || parsed.role === 'pelanggan' ? parsed.role : null,
      engine: parsed.engine === 'mysql' || parsed.engine === 'postgres' ? parsed.engine : null,
    };
  } catch {
    return { token: null, role: null, engine: null };
  }
}

const initialServerAuth = loadStoredServerAuth();

let memoryDbCache: LocalDbState | null = null;
let serverAuthToken: string | null = initialServerAuth.token;
let serverRole: 'admin' | 'pelanggan' | null = initialServerAuth.role;
let serverSqlEngine: 'mysql' | 'postgres' | null = initialServerAuth.engine;
let pendingSyncTimer: ReturnType<typeof setTimeout> | null = null;
let isApplyingRemoteState = false;

export function setServerDbAuth(
  token: string | null,
  role: 'admin' | 'pelanggan' | null,
  engine: 'mysql' | 'postgres' | null
): void {
  serverAuthToken = token;
  serverRole = role;
  serverSqlEngine = engine;
  try {
    if (token && role) {
      localStorage.setItem(SERVER_AUTH_STORAGE_KEY, JSON.stringify({ token, role, engine }));
    } else {
      localStorage.removeItem(SERVER_AUTH_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function getServerAuthToken(): string | null {
  return serverAuthToken;
}

export function getServerSqlEngine(): 'mysql' | 'postgres' | null {
  return serverSqlEngine;
}

export function hydrateExternalDbState(rawState: Partial<LocalDbState>): LocalDbState {
  isApplyingRemoteState = true;
  try {
    const current = getLocalDb();
    const merged = hydrateTimestamps({
      ...current,
      ...rawState,
    } as LocalDbState);
    memoryDbCache = merged;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
    } catch {
      // ignore storage quota errors
    }
    listeners.forEach((fn) => fn(merged));
    return merged;
  } finally {
    isApplyingRemoteState = false;
  }
}

export async function syncFromServerSqlDb(): Promise<boolean> {
  try {
    const headers: Record<string, string> = {};
    if (serverAuthToken) {
      headers.Authorization = `Bearer ${serverAuthToken}`;
    }
    const resp = await fetch('/api/db/state', { headers });
    if (!resp.ok) return false;
    const json = (await resp.json()) as {
      ok?: boolean;
      sqlActive?: boolean;
      engine?: 'mysql' | 'postgres' | null;
      state?: Partial<LocalDbState> | null;
    };
    if (!json.ok || !json.sqlActive) return false;
    if (json.engine === 'mysql' || json.engine === 'postgres') {
      serverSqlEngine = json.engine;
    }
    if (json.state && typeof json.state === 'object') {
      hydrateExternalDbState(json.state);
    }
    return true;
  } catch {
    return false;
  }
}

function scheduleServerSqlPush(next: LocalDbState): void {
  if (isApplyingRemoteState) return;
  if (!serverSqlEngine || !serverAuthToken || !serverRole) return;
  if (pendingSyncTimer) {
    clearTimeout(pendingSyncTimer);
  }
  const snapshot = next;
  pendingSyncTimer = setTimeout(() => {
    pendingSyncTimer = null;
    if (!serverSqlEngine || !serverAuthToken || !serverRole) return;
    if (serverRole === 'admin') {
      void fetch('/api/db/state', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${serverAuthToken}`,
          'X-Realtime-Client-Id': getRealtimeClientId(),
        },
        body: JSON.stringify({ state: snapshot }),
      }).catch(() => {});
    } else if (serverRole === 'pelanggan') {
      void fetch('/api/db/customer-sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${serverAuthToken}`,
          'X-Realtime-Client-Id': getRealtimeClientId(),
        },
        body: JSON.stringify({
          customers: snapshot.customers,
          devices: snapshot.devices,
          transactions: snapshot.transactions,
          tickets: snapshot.tickets,
        }),
      }).catch(() => {});
    }
  }, 300);
}

export function getLocalDb(): LocalDbState {
  if (memoryDbCache) return memoryDbCache;
  try {
    const raw =
      localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_STORAGE_KEY);
    if (raw) {
      const hydrated = hydrateTimestamps(JSON.parse(raw) as LocalDbState);
      memoryDbCache = hydrated;
      if (!localStorage.getItem(STORAGE_KEY)) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(hydrated));
      }
      return hydrated;
    }
  } catch {
    // Fallback
  }
  const initial = buildInitialState();
  memoryDbCache = initial;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(initial));
  } catch {
    // ignore
  }
  return initial;
}

function saveLocalDb(next: LocalDbState): void {
  memoryDbCache = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
  listeners.forEach((fn) => fn(next));
  scheduleServerSqlPush(next);
}

export function subscribeLocalDb(listener: Listener): () => void {
  listeners.add(listener);
  listener(getLocalDb());
  return () => {
    listeners.delete(listener);
  };
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (evt) => {
    if (evt.key !== STORAGE_KEY || !evt.newValue) return;
    try {
      const parsed = hydrateTimestamps(JSON.parse(evt.newValue) as LocalDbState);
      isApplyingRemoteState = true;
      try {
        memoryDbCache = parsed;
        listeners.forEach((fn) => fn(parsed));
      } finally {
        isApplyingRemoteState = false;
      }
    } catch {
      // ignore malformed cross-tab storage update
    }
  });
}

export type UnifiedAuthResult =
  | { role: 'admin'; username: string }
  | { role: 'pelanggan'; customer: Customer }
  | null;

/**
 * Single unified login resolver: automatically recognizes admin/admin
 * or any Customer ID / PPPoE username + PIN/Phone without requiring a role selector.
 */
export function authenticateUnifiedLogin(
  identifier: string,
  secret: string,
  overrideCustomers?: Customer[]
): UnifiedAuthResult {
  const idClean = identifier.trim().toLowerCase();
  const secClean = secret.trim();
  if (!idClean || !secClean) return null;

  if (idClean === 'admin' && secClean === 'admin') {
    return { role: 'admin', username: 'admin' };
  }

  const pool =
    overrideCustomers && overrideCustomers.length > 0
      ? overrideCustomers
      : getLocalDb().customers;
  const matched = pool.find(
    (c) =>
      c.customerCode.toLowerCase() === idClean ||
      c.pppoeUser.toLowerCase() === idClean ||
      c.id.toLowerCase() === idClean
  );
  if (!matched) return null;

  const pinField = typeof matched.portalPin === 'string' ? matched.portalPin.trim() : '';
  const expectedPin = pinField || '123456';
  const secDigits = secClean.replace(/\D/g, '');
  const phoneDigits = matched.phone.replace(/\D/g, '');
  const validSecret =
    secClean === expectedPin ||
    (!pinField && secClean === '123456') ||
    secClean === matched.phone ||
    (secDigits.length >= 4 && phoneDigits.endsWith(secDigits));

  return validSecret ? { role: 'pelanggan', customer: matched } : null;
}

export function localUpdateWebsiteConfig(
  updates: Omit<WebsiteConfig, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): void {
  const db = getLocalDb();
  db.websiteConfig = {
    ...db.websiteConfig,
    ...updates,
    updatedAt: nowTs(),
  };
  saveLocalDb(db);
}

export function localCreatePppoeProfile(
  profile: Omit<PppoeProfile, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): void {
  const db = getLocalDb();
  const ts = nowTs();
  db.pppoeProfiles.push({
    ...profile,
    id: `prof_${Date.now()}`,
    ownerId: 'local_admin',
    createdAt: ts,
    updatedAt: ts,
  });

  if (!profile.name.toUpperCase().includes('ISOLIR')) {
    const speedMbps = parseSpeedMbpsFromRateLimit(profile.rateLimit);
    const existingPkg = db.packages.find(
      (pk) => pk.name.trim().toLowerCase() === profile.name.trim().toLowerCase()
    );
    if (existingPkg) {
      existingPkg.name = profile.name;
      existingPkg.speedMbps = speedMbps;
      if (profile.monthlyPrice > 0) existingPkg.monthlyPrice = profile.monthlyPrice;
      existingPkg.updatedAt = ts;
    } else {
      db.packages.push({
        id: `pkg_prof_${Date.now()}`,
        name: profile.name,
        speedMbps,
        monthlyPrice: profile.monthlyPrice > 0 ? profile.monthlyPrice : 150000,
        installationFee: 150000,
        mitraCommissionPct: 10,
        salesBonus: 35000,
        active: true,
        ownerId: 'local_admin',
        createdAt: ts,
        updatedAt: ts,
      });
    }
  }

  saveLocalDb(db);
}

export function localDeletePppoeProfile(profileId: string, profileNameHint?: string): void {
  const db = getLocalDb();
  const target = db.pppoeProfiles.find((p) => p.id === profileId);
  const targetName = (target?.name || profileNameHint || '').trim().toLowerCase();
  db.pppoeProfiles = db.pppoeProfiles.filter((p) => p.id !== profileId);
  if (targetName) {
    const stillExists = db.pppoeProfiles.some(
      (p) => p.name.trim().toLowerCase() === targetName
    );
    if (!stillExists) {
      const slug = targetName.replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
      db.packages = db.packages.filter((pk) => {
        const pkLower = pk.name.trim().toLowerCase();
        if (pkLower === targetName) return false;
        if (slug && (pk.id === `pkg_prof_${slug}` || pk.id.startsWith(`pkg_mk_${slug}`))) {
          return false;
        }
        return true;
      });
    }
  }
  saveLocalDb(db);
}

export function localCreateHotspotProfile(
  profile: Omit<HotspotProfile, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): void {
  const db = getLocalDb();
  const ts = nowTs();
  db.hotspotProfiles.push({
    ...profile,
    id: `hsp_${Date.now()}`,
    ownerId: 'local_admin',
    createdAt: ts,
    updatedAt: ts,
  });
  saveLocalDb(db);
}

export function localUpdateHotspotProfile(
  profileId: string,
  updates: Omit<HotspotProfile, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
  previousName?: string
): void {
  const db = getLocalDb();
  const ts = nowTs();
  db.hotspotProfiles = db.hotspotProfiles.map((p) => {
    if (p.id !== profileId) return p;
    const next: HotspotProfile = {
      ...p,
      ...updates,
      updatedAt: ts,
    };
    if (!updates.mikrotikRouterId) delete next.mikrotikRouterId;
    if (!updates.mikrotikRouterName) delete next.mikrotikRouterName;
    return next;
  });
  if (previousName && previousName.trim().toLowerCase() !== updates.name.trim().toLowerCase()) {
    const prevLower = previousName.trim().toLowerCase();
    db.hotspotVouchers = db.hotspotVouchers.map((v) =>
      v.profileName.trim().toLowerCase() === prevLower
        ? { ...v, profileName: updates.name, updatedAt: ts }
        : v
    );
  }
  saveLocalDb(db);
}

export function localDeleteHotspotProfile(profileId: string): void {
  const db = getLocalDb();
  db.hotspotProfiles = db.hotspotProfiles.filter((p) => p.id !== profileId);
  saveLocalDb(db);
}

export function localSaveMikrotikRouter(
  router: Omit<MikrotikRouter, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
  existingId?: string
): string {
  const db = getLocalDb();
  const ts = nowTs();
  const routerId = existingId || `mk_${Date.now()}`;
  if (existingId) {
    db.mikrotikRouters = db.mikrotikRouters.map((r) =>
      r.id === existingId ? { ...r, ...router, updatedAt: ts } : r
    );
  } else {
    db.mikrotikRouters.unshift({
      ...router,
      id: routerId,
      ownerId: 'local_admin',
      createdAt: ts,
      updatedAt: ts,
    });
  }
  // Sync linked SERVER node status on Network Map
  const nextNodeStatus: NetworkNode['status'] =
    router.status === 'terhubung'
      ? 'online'
      : router.status === 'gangguan'
      ? 'warning'
      : 'offline';
  db.nodes = db.nodes.map((n) => {
    if (n.mikrotikRouterId !== routerId) return n;
    return {
      ...n,
      status: nextNodeStatus,
      updatedAt: ts,
    };
  });
  saveLocalDb(db);
  return routerId;
}

export function localDeleteMikrotikRouter(routerId: string): void {
  const db = getLocalDb();
  db.mikrotikRouters = db.mikrotikRouters.filter((r) => r.id !== routerId);
  saveLocalDb(db);
}

export function localUpdateWaSettings(
  updates: Omit<WaSettings, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): void {
  const db = getLocalDb();
  db.waSettings = {
    ...db.waSettings,
    ...updates,
    updatedAt: nowTs(),
  };
  saveLocalDb(db);
}

export function localAddWaLog(
  entry: Omit<WaMessageLog, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): void {
  const db = getLocalDb();
  const ts = nowTs();
  db.waLogs.unshift({
    ...entry,
    id: `walog_${Date.now()}`,
    ownerId: 'local_admin',
    createdAt: ts,
    updatedAt: ts,
  });
  db.waLogs = db.waLogs.slice(0, 50);
  saveLocalDb(db);
}

export function localCreatePppoeAccount(
  account: Omit<PppoeAccount, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): void {
  const db = getLocalDb();
  const ts = nowTs();
  db.pppoeAccounts.unshift({
    ...account,
    id: `pppoe_${Date.now()}`,
    ownerId: 'local_admin',
    createdAt: ts,
    updatedAt: ts,
  });
  saveLocalDb(db);
}

export function localUpdatePppoeStatus(
  accountId: string,
  status: PppoeStatus,
  profile?: string
): void {
  const db = getLocalDb();
  const ts = nowTs();
  db.pppoeAccounts = db.pppoeAccounts.map((acc) => {
    if (acc.id !== accountId) return acc;
    return {
      ...acc,
      status,
      profile: profile || acc.profile,
      rxRateMbps: status === 'aktif' ? acc.rxRateMbps || 18.4 : 0,
      txRateMbps: status === 'aktif' ? acc.txRateMbps || 4.2 : 0,
      uptime: status === 'aktif' ? (acc.uptime === '0d 00h 00m' ? '0d 00h 01m' : acc.uptime) : '0d 00h 00m',
      updatedAt: ts,
    };
  });
  saveLocalDb(db);
}

export function localUpdateVoucherSettings(
  updates: Omit<VoucherSettings, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): void {
  const db = getLocalDb();
  db.voucherSettings = {
    ...db.voucherSettings,
    ...updates,
    updatedAt: nowTs(),
  };
  saveLocalDb(db);
}

export function localGenerateHotspotBatch(params: {
  count: number;
  profileName: string;
  durationLabel: string;
  speedLimit: string;
  price: number;
  soldBy: string;
  voucherSettings?: VoucherSettings;
  mikrotikRouterId?: string;
  mikrotikRouterName?: string;
}): HotspotVoucher[] {
  const db = getLocalDb();
  const ts = nowTs();
  const settings = params.voucherSettings || db.voucherSettings || getDefaultVoucherSettings();
  const created: HotspotVoucher[] = [];
  const safeCount = Math.min(100, Math.max(1, Math.round(params.count)));
  for (let i = 0; i < safeCount; i++) {
    const cred = generateVoucherCredential(settings, params.profileName);
    const v: HotspotVoucher = {
      id: `vch_${Date.now()}_${i}`,
      code: cred.code,
      ...(cred.password ? { password: cred.password } : {}),
      profileName: params.profileName,
      durationLabel: params.durationLabel,
      speedLimit: params.speedLimit,
      price: params.price,
      status: 'tersedia',
      soldBy: params.soldBy,
      ...(params.mikrotikRouterId ? { mikrotikRouterId: params.mikrotikRouterId } : {}),
      ...(params.mikrotikRouterName ? { mikrotikRouterName: params.mikrotikRouterName } : {}),
      ownerId: 'local_admin',
      createdAt: ts,
      updatedAt: ts,
    };
    created.push(v);
    db.hotspotVouchers.unshift(v);
  }
  saveLocalDb(db);
  return created;
}

export function localUpdateHotspotVoucher(
  voucherId: string,
  updates: {
    code: string;
    password?: string;
    profileName: string;
    durationLabel: string;
    speedLimit: string;
    price: number;
    status: HotspotVoucher['status'];
    soldBy: string;
    mikrotikRouterId?: string;
    mikrotikRouterName?: string;
  }
): void {
  const db = getLocalDb();
  const ts = nowTs();
  db.hotspotVouchers = db.hotspotVouchers.map((v) => {
    if (v.id !== voucherId) return v;
    const next: HotspotVoucher = {
      ...v,
      code: updates.code,
      profileName: updates.profileName,
      durationLabel: updates.durationLabel,
      speedLimit: updates.speedLimit,
      price: updates.price,
      status: updates.status,
      soldBy: updates.soldBy,
      updatedAt: ts,
    };
    if (updates.password) next.password = updates.password;
    else delete next.password;
    if (updates.mikrotikRouterId) next.mikrotikRouterId = updates.mikrotikRouterId;
    else delete next.mikrotikRouterId;
    if (updates.mikrotikRouterName) next.mikrotikRouterName = updates.mikrotikRouterName;
    else delete next.mikrotikRouterName;
    return next;
  });
  saveLocalDb(db);
}

export function localDeleteHotspotVoucher(voucherId: string): void {
  const db = getLocalDb();
  db.hotspotVouchers = db.hotspotVouchers.filter((v) => v.id !== voucherId);
  saveLocalDb(db);
}

export function localSellHotspotVoucher(
  voucher: HotspotVoucher,
  cashierName: string,
  paymentMethod: PaymentMethod
): void {
  const db = getLocalDb();
  const ts = nowTs();
  db.hotspotVouchers = db.hotspotVouchers.map((v) =>
    v.id === voucher.id ? { ...v, status: 'terpakai', soldBy: cashierName, updatedAt: ts } : v
  );
  db.transactions.unshift({
    id: `tx_vch_${Date.now()}`,
    invoiceNumber: generateInvoiceCode(),
    type: 'pemasukan',
    category: 'Voucher',
    description: `Penjualan Voucher Hotspot ${voucher.profileName} (${voucher.code})`,
    amount: Math.max(1, voucher.price),
    paymentMethod,
    cashierName,
    status: 'lunas',
    ownerId: 'local_admin',
    createdAt: ts,
    updatedAt: ts,
  });
  saveLocalDb(db);
}

export function localUpdateDevice(
  deviceId: string,
  commandLabel: string,
  updates: Partial<Pick<AcsDevice, 'ssid' | 'status' | 'rxPowerDbm' | 'uptimeSeconds' | 'wifiClients'>>
): void {
  const db = getLocalDb();
  db.devices = db.devices.map((d) =>
    d.id === deviceId
      ? { ...d, ...updates, lastCommand: commandLabel, updatedAt: nowTs() }
      : d
  );
  saveLocalDb(db);
}

export function localRecordKasirPayment(params: {
  cashierName: string;
  customer: Customer;
  paymentMethod: PaymentMethod;
  amount: number;
  category: string;
  description: string;
  defaultProfileName?: string;
}): string {
  const db = getLocalDb();
  const ts = nowTs();
  const safeAmount = Math.max(1, Math.round(params.amount));
  const targetCustomer = db.customers.find((c) => c.id === params.customer.id);
  if (params.paymentMethod === 'Saldo Pelanggan') {
    const curBal = Math.max(0, Number(targetCustomer?.balance ?? params.customer.balance ?? 0));
    if (curBal < safeAmount) {
      throw new Error(
        `Saldo pelanggan ${params.customer.fullName} tidak mencukupi (Saldo: Rp ${curBal.toLocaleString('id-ID')}, Tagihan: Rp ${safeAmount.toLocaleString('id-ID')}).`
      );
    }
  }

  // If paying Tagihan Bulanan and there is an existing pending monthly invoice, settle it cleanly
  const existingPending =
    params.category === 'Tagihan Bulanan'
      ? db.transactions.find(
          (t) =>
            t.customerId === params.customer.id &&
            t.category === 'Tagihan Bulanan' &&
            t.status === 'pending'
        )
      : undefined;

  let invoiceNumber = existingPending?.invoiceNumber || generateInvoiceCode();

  if (existingPending) {
    db.transactions = db.transactions.map((t) =>
      t.id === existingPending.id
        ? {
            ...t,
            amount: safeAmount,
            paymentMethod: params.paymentMethod,
            cashierName: params.cashierName,
            description: params.description,
            status: 'lunas',
            updatedAt: ts,
          }
        : t
    );
  } else {
    db.transactions.unshift({
      id: `tx_${Date.now()}`,
      invoiceNumber,
      type: 'pemasukan',
      category: params.category,
      description: params.description,
      customerId: params.customer.id,
      customerName: params.customer.fullName,
      amount: safeAmount,
      paymentMethod: params.paymentMethod,
      cashierName: params.cashierName,
      status: 'lunas',
      portalUid: params.customer.portalUid || params.customer.id,
      ownerId: 'local_admin',
      createdAt: ts,
      updatedAt: ts,
    });
  }

  // Mark customer billing lunas & deduct saldo if paid using Saldo Pelanggan
  db.customers = db.customers.map((c) => {
    if (c.id !== params.customer.id) return c;
    const nextBalance =
      params.paymentMethod === 'Saldo Pelanggan'
        ? Math.max(0, (c.balance || 0) - safeAmount)
        : c.balance;
    return {
      ...c,
      billingStatus: 'lunas',
      ...(typeof nextBalance === 'number' ? { balance: nextBalance } : {}),
      updatedAt: ts,
    };
  });

  // Auto-restore PPPoE account from isolir -> aktif
  db.pppoeAccounts = db.pppoeAccounts.map((acc) => {
    if (acc.customerId !== params.customer.id && acc.username !== params.customer.pppoeUser) {
      return acc;
    }
    if (acc.status !== 'isolir' && acc.profile !== 'ISOLIR-POOL') return acc;
    const restoredProfile =
      acc.profile === 'ISOLIR-POOL'
        ? params.defaultProfileName || db.pppoeProfiles.find((p) => p.name !== 'ISOLIR-POOL')?.name || '20M-Home'
        : acc.profile;
    return {
      ...acc,
      status: 'offline',
      profile: restoredProfile,
      uptime: '0m',
      rxRateMbps: 0,
      txRateMbps: 0,
      updatedAt: ts,
    };
  });

  // Auto-restore ACS ONT from los -> online
  db.devices = db.devices.map((dev) => {
    if (dev.customerId !== params.customer.id && dev.pppoeUser !== params.customer.pppoeUser) {
      return dev;
    }
    if (dev.status === 'online' && dev.rxPowerDbm > -35) return dev;
    return {
      ...dev,
      status: 'online',
      rxPowerDbm: dev.rxPowerDbm <= -35 ? -19.5 : dev.rxPowerDbm,
      uptimeSeconds: Math.max(60, dev.uptimeSeconds),
      lastCommand: 'Aktivasi Lunas via Kasir',
      updatedAt: ts,
    };
  });

  // Credit linked Mitra partner commission if customer belongs to a Mitra
  if (params.customer.mitraId && params.category === 'Tagihan Bulanan') {
    db.partners = db.partners.map((p) => {
      if (p.id !== params.customer.mitraId || p.status !== 'aktif') return p;
      const commission = Math.round((safeAmount * (p.revenueSharePct || 0)) / 100);
      if (commission <= 0) return p;
      return {
        ...p,
        walletBalance: (p.walletBalance || 0) + commission,
        totalCommissionEarned: (p.totalCommissionEarned || 0) + commission,
        updatedAt: ts,
      };
    });
  }

  saveLocalDb(db);
  return invoiceNumber;
}

export function localRecordGeneralTx(params: {
  cashierName: string;
  type: 'pemasukan' | 'pengeluaran';
  category: string;
  description: string;
  amount: number;
  paymentMethod: PaymentMethod;
}): string {
  const db = getLocalDb();
  const invoiceNumber = generateInvoiceCode();
  const ts = nowTs();
  db.transactions.unshift({
    id: `tx_${Date.now()}`,
    invoiceNumber,
    type: params.type,
    category: params.category,
    description: params.description,
    amount: Math.max(1, Math.round(params.amount)),
    paymentMethod: params.paymentMethod,
    cashierName: params.cashierName,
    status: 'lunas',
    ownerId: 'local_admin',
    createdAt: ts,
    updatedAt: ts,
  });
  saveLocalDb(db);
  return invoiceNumber;
}

export function localSettlePortalTx(
  txId: string,
  customerId: string | undefined,
  paymentMethod: PaymentMethod
): void {
  const db = getLocalDb();
  const ts = nowTs();
  const tx = db.transactions.find((t) => t.id === txId);
  if (paymentMethod === 'Saldo Pelanggan' && customerId && tx) {
    const cust = db.customers.find((c) => c.id === customerId);
    const curBal = Math.max(0, Number(cust?.balance || 0));
    if (curBal < tx.amount) {
      throw new Error('Saldo pelanggan tidak mencukupi untuk melunasi tagihan ini.');
    }
  }
  db.transactions = db.transactions.map((t) =>
    t.id === txId ? { ...t, status: 'lunas', paymentMethod, updatedAt: ts } : t
  );
  if (customerId) {
    db.customers = db.customers.map((c) => {
      if (c.id !== customerId) return c;
      const nextBalance =
        paymentMethod === 'Saldo Pelanggan' && tx
          ? Math.max(0, (c.balance || 0) - tx.amount)
          : c.balance;
      return {
        ...c,
        billingStatus: 'lunas',
        ...(typeof nextBalance === 'number' ? { balance: nextBalance } : {}),
        updatedAt: ts,
      };
    });
  }
  saveLocalDb(db);
}

export function localCreateNode(
  node: Omit<NetworkNode, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): string {
  const db = getLocalDb();
  const ts = nowTs();
  const id = `node_${Date.now()}`;
  db.nodes.push({
    ...node,
    id,
    ownerId: 'local_admin',
    createdAt: ts,
    updatedAt: ts,
  });
  saveLocalDb(db);
  return id;
}

export function localUpdateNode(
  nodeId: string,
  updates: Omit<NetworkNode, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): void {
  const db = getLocalDb();
  const ts = nowTs();
  db.nodes = db.nodes.map((n) => {
    if (n.id !== nodeId) return n;
    const next: NetworkNode = {
      ...n,
      code: updates.code,
      type: updates.type,
      name: updates.name,
      lat: updates.lat,
      lng: updates.lng,
      capacityPorts: updates.capacityPorts,
      usedPorts: updates.usedPorts,
      status: updates.status,
      coverageRadiusM: updates.coverageRadiusM,
      area: updates.area,
      updatedAt: ts,
    };
    if (updates.parentNodeId && updates.parentNodeId !== nodeId) {
      next.parentNodeId = updates.parentNodeId;
    } else {
      delete next.parentNodeId;
    }
    if (next.parentNodeId && updates.uplinkPortLabel) {
      next.uplinkPortLabel = updates.uplinkPortLabel;
    } else {
      delete next.uplinkPortLabel;
    }
    if (updates.type === 'SERVER' && updates.mikrotikRouterId) {
      next.mikrotikRouterId = updates.mikrotikRouterId;
    } else {
      delete next.mikrotikRouterId;
    }
    if (updates.cableWaypoints !== undefined) {
      if (updates.cableWaypoints) next.cableWaypoints = updates.cableWaypoints;
      else delete next.cableWaypoints;
    }
    if (updates.splitterMode && updates.splitterMode !== 'none') {
      next.splitterMode = updates.splitterMode;
    } else {
      next.splitterMode = updates.splitterMode || 'none';
    }
    if (updates.splitterSpec) next.splitterSpec = updates.splitterSpec;
    else delete next.splitterSpec;
    if (updates.splitterMode === 'dual_ratio' && updates.secondaryRatioSpec) {
      next.secondaryRatioSpec = updates.secondaryRatioSpec;
    } else {
      delete next.secondaryRatioSpec;
    }
    if (updates.secondaryPlcSpec && updates.secondaryPlcSpec !== 'none') {
      next.secondaryPlcSpec = updates.secondaryPlcSpec;
    } else {
      delete next.secondaryPlcSpec;
    }
    if (
      (updates.splitterMode === 'ratio' || updates.splitterMode === 'dual_ratio') &&
      updates.branch1Label
    ) {
      next.branch1Label = updates.branch1Label;
    } else {
      delete next.branch1Label;
    }
    if (updates.splitterMode === 'dual_ratio' && updates.branch2Label) {
      next.branch2Label = updates.branch2Label;
    } else {
      delete next.branch2Label;
    }
    if (updates.parentPortBranch) next.parentPortBranch = updates.parentPortBranch;
    else delete next.parentPortBranch;
    if (typeof updates.oltTxPowerDbm === 'number' && Number.isFinite(updates.oltTxPowerDbm)) {
      next.oltTxPowerDbm = updates.oltTxPowerDbm;
    } else {
      delete next.oltTxPowerDbm;
    }
    if (updates.type === 'OLT' && updates.oltPonPowers) {
      next.oltPonPowers = updates.oltPonPowers;
    } else {
      delete next.oltPonPowers;
    }
    if (typeof updates.spliceCount === 'number' && Number.isFinite(updates.spliceCount)) {
      next.spliceCount = updates.spliceCount;
    } else {
      delete next.spliceCount;
    }
    return next;
  });
  saveLocalDb(db);
}

export function localUpdateNodeCableWaypoints(nodeId: string, cableWaypoints: string): void {
  const db = getLocalDb();
  const ts = nowTs();
  db.nodes = db.nodes.map((n) => {
    if (n.id !== nodeId) return n;
    const next = { ...n, updatedAt: ts };
    if (cableWaypoints) next.cableWaypoints = cableWaypoints;
    else delete next.cableWaypoints;
    return next;
  });
  saveLocalDb(db);
}

export function localDeleteNode(nodeId: string): void {
  const db = getLocalDb();
  const ts = nowTs();
  db.nodes = db.nodes
    .filter((n) => n.id !== nodeId)
    .map((n) => {
      if (n.parentNodeId !== nodeId) return n;
      const copy = { ...n, updatedAt: ts };
      delete copy.parentNodeId;
      delete copy.cableWaypoints;
      return copy;
    });
  db.customers = db.customers.map((c) => {
    if (c.odpId !== nodeId) return c;
    const copy = { ...c, odpId: '', updatedAt: ts };
    delete copy.cableWaypoints;
    return copy;
  });
  saveLocalDb(db);
}

export function localUpdateCustomerTopology(
  customerId: string,
  updates: {
    odpId: string;
    odpPortNumber?: number;
    lat?: number;
    lng?: number;
    cableWaypoints?: string;
    customerBranch?: PortBranchType;
  }
): void {
  const db = getLocalDb();
  const ts = nowTs();
  const existingCust = db.customers.find((c) => c.id === customerId);
  const previousOdpId = existingCust?.odpId || '';

  db.customers = db.customers.map((c) => {
    if (c.id !== customerId) return c;
    const next: Customer = {
      ...c,
      odpId: updates.odpId,
      ...(typeof updates.lat === 'number' && Number.isFinite(updates.lat) ? { lat: updates.lat } : {}),
      ...(typeof updates.lng === 'number' && Number.isFinite(updates.lng) ? { lng: updates.lng } : {}),
      updatedAt: ts,
    };
    if (updates.odpId && typeof updates.odpPortNumber === 'number' && updates.odpPortNumber >= 1) {
      next.odpPortNumber = Math.round(updates.odpPortNumber);
    } else if (!updates.odpId || updates.odpPortNumber === 0) {
      delete next.odpPortNumber;
    }
    if (updates.cableWaypoints !== undefined) {
      if (updates.cableWaypoints) next.cableWaypoints = updates.cableWaypoints;
      else delete next.cableWaypoints;
    }
    if (updates.customerBranch) {
      next.customerBranch = updates.customerBranch;
    }
    return next;
  });

  if (previousOdpId !== updates.odpId) {
    db.nodes = db.nodes.map((n) => {
      if (previousOdpId && n.id === previousOdpId) {
        return { ...n, usedPorts: Math.max(0, (n.usedPorts || 0) - 1), updatedAt: ts };
      }
      if (updates.odpId && n.id === updates.odpId) {
        return {
          ...n,
          usedPorts: Math.min(n.capacityPorts || 1024, (n.usedPorts || 0) + 1),
          updatedAt: ts,
        };
      }
      return n;
    });
  }

  saveLocalDb(db);
}

export function localCreatePartner(
  partner: Omit<MitraPartner, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): void {
  const db = getLocalDb();
  const ts = nowTs();
  db.partners.push({
    ...partner,
    id: `mitra_${Date.now()}`,
    ownerId: 'local_admin',
    createdAt: ts,
    updatedAt: ts,
  });
  saveLocalDb(db);
}

export function localUpdatePartner(
  partnerId: string,
  updates: Partial<
    Pick<
      MitraPartner,
      | 'code'
      | 'name'
      | 'area'
      | 'type'
      | 'activeCustomers'
      | 'revenueSharePct'
      | 'walletBalance'
      | 'totalCommissionEarned'
      | 'status'
    >
  >
): void {
  const db = getLocalDb();
  const ts = nowTs();
  db.partners = db.partners.map((p) =>
    p.id === partnerId
      ? {
          ...p,
          ...updates,
          updatedAt: ts,
        }
      : p
  );
  saveLocalDb(db);
}

export function localDeletePartner(partnerId: string): void {
  const db = getLocalDb();
  const ts = nowTs();
  db.partners = db.partners.filter((p) => p.id !== partnerId);
  db.customers = db.customers.map((c) =>
    c.mitraId === partnerId ? { ...c, mitraId: '', updatedAt: ts } : c
  );
  saveLocalDb(db);
}

export function localWithdrawPartner(
  cashierName: string,
  partner: MitraPartner,
  amount: number
): void {
  const db = getLocalDb();
  const ts = nowTs();
  const safeAmount = Math.min(partner.walletBalance, Math.max(1, Math.round(amount)));
  db.partners = db.partners.map((p) =>
    p.id === partner.id
      ? { ...p, walletBalance: p.walletBalance - safeAmount, updatedAt: ts }
      : p
  );
  db.transactions.unshift({
    id: `tx_mitra_${Date.now()}`,
    invoiceNumber: generateInvoiceCode(),
    type: 'pengeluaran',
    category: 'Komisi Mitra',
    description: `Pencairan komisi mitra ${partner.name} (${partner.code})`,
    partnerId: partner.id,
    amount: safeAmount,
    paymentMethod: 'Transfer Bank',
    cashierName,
    status: 'lunas',
    ownerId: 'local_admin',
    createdAt: ts,
    updatedAt: ts,
  });
  saveLocalDb(db);
}

export function localCreateLead(
  lead: Omit<SalesLead, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): void {
  const db = getLocalDb();
  const ts = nowTs();
  db.salesLeads.unshift({
    ...lead,
    id: `lead_${Date.now()}`,
    ownerId: 'local_admin',
    createdAt: ts,
    updatedAt: ts,
  });
  saveLocalDb(db);
}

export function localUpdateLeadStage(leadId: string, stage: SalesStage, notes: string): void {
  const db = getLocalDb();
  const ts = nowTs();
  db.salesLeads = db.salesLeads.map((l) =>
    l.id === leadId ? { ...l, stage, notes, updatedAt: ts } : l
  );
  saveLocalDb(db);
}

export function localUpdateCustomerBilling(customerId: string, billingStatus: BillingStatus): void {
  const db = getLocalDb();
  const ts = nowTs();
  db.customers = db.customers.map((c) =>
    c.id === customerId ? { ...c, billingStatus, updatedAt: ts } : c
  );
  saveLocalDb(db);
}

export function localUpdateCustomerBillingConfig(
  customerId: string,
  updates: {
    packageId: string;
    packageName: string;
    monthlyFee: number;
    dueDay: number;
    billingStatus: BillingStatus;
  }
): void {
  const db = getLocalDb();
  const ts = nowTs();
  db.customers = db.customers.map((c) =>
    c.id === customerId
      ? {
          ...c,
          packageId: updates.packageId,
          packageName: updates.packageName,
          monthlyFee: Math.max(0, Math.round(updates.monthlyFee)),
          dueDay: Math.max(1, Math.min(31, Math.round(updates.dueDay))),
          billingStatus: updates.billingStatus,
          updatedAt: ts,
        }
      : c
  );
  saveLocalDb(db);
}

export function localBatchUpdateCustomersBillingConfig(
  customerIds: string[],
  updates: {
    packageId?: string;
    packageName?: string;
    monthlyFee?: number;
    dueDay?: number;
    billingStatus?: BillingStatus;
  }
): number {
  const targetSet = new Set(customerIds.filter(Boolean));
  if (targetSet.size === 0) return 0;
  const db = getLocalDb();
  const ts = nowTs();
  let updated = 0;
  db.customers = db.customers.map((c) => {
    if (!targetSet.has(c.id)) return c;
    updated += 1;
    return {
      ...c,
      ...(updates.packageId !== undefined ? { packageId: updates.packageId } : {}),
      ...(updates.packageName !== undefined ? { packageName: updates.packageName } : {}),
      ...(typeof updates.monthlyFee === 'number'
        ? { monthlyFee: Math.max(0, Math.round(updates.monthlyFee)) }
        : {}),
      ...(typeof updates.dueDay === 'number'
        ? { dueDay: Math.max(1, Math.min(31, Math.round(updates.dueDay))) }
        : {}),
      ...(updates.billingStatus !== undefined ? { billingStatus: updates.billingStatus } : {}),
      updatedAt: ts,
    };
  });
  if (updated > 0) saveLocalDb(db);
  return updated;
}

export function localCreateBillingInvoice(params: {
  cashierName: string;
  customer: Customer;
  amount: number;
  paymentMethod: PaymentMethod;
  description: string;
  status: TransactionStatus;
  preserveCustomerBillingStatus?: boolean;
}): string {
  const db = getLocalDb();
  const ts = nowTs();
  const safeAmount = Math.max(1000, Math.round(params.amount));
  if (params.status === 'lunas' && params.paymentMethod === 'Saldo Pelanggan') {
    const cust = db.customers.find((c) => c.id === params.customer.id);
    const curBal = Math.max(0, Number(cust?.balance ?? params.customer.balance ?? 0));
    if (curBal < safeAmount) {
      throw new Error(
        `Saldo pelanggan ${params.customer.fullName} tidak mencukupi (Saldo: Rp ${curBal.toLocaleString('id-ID')}).`
      );
    }
  }
  const invoiceNumber = generateInvoiceCode();
  db.transactions.unshift({
    id: `tx_bill_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
    invoiceNumber,
    type: 'pemasukan',
    category: 'Tagihan Bulanan',
    description: params.description,
    customerId: params.customer.id,
    customerName: params.customer.fullName,
    amount: safeAmount,
    paymentMethod: params.paymentMethod,
    cashierName: params.cashierName,
    status: params.status,
    portalUid: params.customer.portalUid || params.customer.id,
    ownerId: 'local_admin',
    createdAt: ts,
    updatedAt: ts,
  });
  if (!params.preserveCustomerBillingStatus) {
    if (params.status === 'lunas') {
      db.customers = db.customers.map((c) => {
        if (c.id !== params.customer.id) return c;
        const nextBalance =
          params.paymentMethod === 'Saldo Pelanggan'
            ? Math.max(0, (c.balance || 0) - safeAmount)
            : c.balance;
        return {
          ...c,
          billingStatus: 'lunas',
          ...(typeof nextBalance === 'number' ? { balance: nextBalance } : {}),
          updatedAt: ts,
        };
      });
    } else if (params.status === 'pending') {
      db.customers = db.customers.map((c) =>
        c.id === params.customer.id && c.billingStatus === 'lunas'
          ? { ...c, billingStatus: 'belum_bayar', updatedAt: ts }
          : c
      );
    }
  } else if (params.status === 'lunas' && params.paymentMethod === 'Saldo Pelanggan') {
    db.customers = db.customers.map((c) =>
      c.id === params.customer.id
        ? { ...c, balance: Math.max(0, (c.balance || 0) - safeAmount), updatedAt: ts }
        : c
    );
  }
  saveLocalDb(db);
  return invoiceNumber;
}

export interface GeneratedInvoiceItem {
  customerId: string;
  invoiceNumber: string;
  amount: number;
  description: string;
  periodLabel: string;
  isProrata: boolean;
}

export function localGenerateMonthlyInvoicesBatch(params: {
  cashierName: string;
  periodLabel: string;
  resetPaidToUnpaid: boolean;
  customerIds?: string[];
  prorataNewCustomers?: boolean;
  prorataBasis?: ProrataBasis;
  targetYear?: number;
  targetMonth?: number;
}): GeneratedInvoiceItem[] {
  const db = getLocalDb();
  const ts = nowTs();
  const hasExplicitList = Array.isArray(params.customerIds);
  const selectedSet = hasExplicitList ? new Set(params.customerIds) : null;
  if (hasExplicitList && selectedSet && selectedSet.size === 0) {
    return [];
  }

  if (params.resetPaidToUnpaid) {
    db.customers = db.customers.map((c) => {
      if (selectedSet && !selectedSet.has(c.id)) return c;
      return c.billingStatus === 'lunas' ? { ...c, billingStatus: 'belum_bayar', updatedAt: ts } : c;
    });
  }
  const pendingCustomerIds = new Set(
    db.transactions
      .filter((t) => t.category === 'Tagihan Bulanan' && t.status === 'pending' && t.customerId)
      .map((t) => t.customerId as string)
  );
  const now = new Date();
  const refYear = params.targetYear ?? now.getFullYear();
  const refMonth = params.targetMonth ?? now.getMonth();

  const generatedItems: GeneratedInvoiceItem[] = [];
  const generatedForPaidIds = new Set<string>();
  db.customers.forEach((c, idx) => {
    if (selectedSet && !selectedSet.has(c.id)) return;
    if (c.monthlyFee <= 0 || pendingCustomerIds.has(c.id)) {
      return;
    }
    if (!selectedSet && c.billingStatus === 'lunas') {
      return;
    }
    if (c.billingStatus === 'lunas') {
      generatedForPaidIds.add(c.id);
    }
    let finalAmount = Math.max(1000, Math.round(c.monthlyFee));
    let finalDesc = `Tagihan ${params.periodLabel} - ${c.fullName} (${c.packageName})`;
    let isProrata = false;
    if (params.prorataNewCustomers) {
      const prorata = computeCustomerProrataForMonth({
        monthlyFee: c.monthlyFee,
        createdAt: c.createdAt,
        targetYear: refYear,
        targetMonth: refMonth,
        basis: params.prorataBasis || 'calendar',
      });
      if (prorata.applied && prorata.calc) {
        finalAmount = prorata.amount;
        finalDesc = `Tagihan Prorata ${prorata.calc.activeDays}/${prorata.calc.totalCycleDays} hr (${prorata.calc.periodText}) ${params.periodLabel} - ${c.fullName} (${c.packageName})`;
        isProrata = true;
      }
    }
    const invoiceNumber = generateInvoiceCode();
    const safeDesc = finalDesc.slice(0, 240);
    db.transactions.unshift({
      id: `tx_bill_${Date.now()}_${idx}`,
      invoiceNumber,
      type: 'pemasukan',
      category: 'Tagihan Bulanan',
      description: safeDesc,
      customerId: c.id,
      customerName: c.fullName,
      amount: finalAmount,
      paymentMethod: 'QRIS',
      cashierName: params.cashierName,
      status: 'pending',
      portalUid: c.portalUid || c.id,
      ownerId: 'local_admin',
      createdAt: ts,
      updatedAt: ts,
    });
    generatedItems.push({
      customerId: c.id,
      invoiceNumber,
      amount: finalAmount,
      description: safeDesc,
      periodLabel: params.periodLabel,
      isProrata,
    });
  });
  if (generatedForPaidIds.size > 0) {
    db.customers = db.customers.map((c) =>
      generatedForPaidIds.has(c.id) ? { ...c, billingStatus: 'belum_bayar', updatedAt: ts } : c
    );
  }
  saveLocalDb(db);
  return generatedItems;
}

export function localUpdateInvoiceStatus(
  txId: string,
  status: TransactionStatus,
  customerId?: string,
  paymentMethod?: PaymentMethod,
  overrides?: { amount?: number; description?: string }
): void {
  const db = getLocalDb();
  const ts = nowTs();
  const targetTx = db.transactions.find((t) => t.id === txId);
  const finalAmount =
    typeof overrides?.amount === 'number' && overrides.amount >= 1000
      ? Math.round(overrides.amount)
      : targetTx?.amount || 0;
  if (status === 'lunas' && paymentMethod === 'Saldo Pelanggan' && customerId && finalAmount > 0) {
    const cust = db.customers.find((c) => c.id === customerId);
    const curBal = Math.max(0, Number(cust?.balance || 0));
    if (curBal < finalAmount) {
      throw new Error(
        `Saldo pelanggan ${cust?.fullName || ''} tidak mencukupi (Saldo: Rp ${curBal.toLocaleString('id-ID')}).`
      );
    }
  }
  db.transactions = db.transactions.map((t) =>
    t.id === txId
      ? {
          ...t,
          status,
          ...(paymentMethod ? { paymentMethod } : {}),
          ...(typeof overrides?.amount === 'number' && overrides.amount >= 1000
            ? { amount: Math.round(overrides.amount) }
            : {}),
          ...(overrides?.description ? { description: overrides.description.slice(0, 240) } : {}),
          updatedAt: ts,
        }
      : t
  );
  if (customerId && status === 'lunas') {
    db.customers = db.customers.map((c) => {
      if (c.id !== customerId) return c;
      const nextBalance =
        paymentMethod === 'Saldo Pelanggan' && finalAmount > 0
          ? Math.max(0, (c.balance || 0) - finalAmount)
          : c.balance;
      return {
        ...c,
        billingStatus: 'lunas',
        ...(typeof nextBalance === 'number' ? { balance: nextBalance } : {}),
        updatedAt: ts,
      };
    });
  }
  saveLocalDb(db);
}

export function localTopUpCustomerBalance(params: {
  customerId: string;
  amount: number;
  paymentMethod: PaymentMethod;
  cashierName: string;
  description?: string;
}): { invoiceNumber: string; newBalance: number } {
  const db = getLocalDb();
  const ts = nowTs();
  const safeAmount = Math.max(1000, Math.round(params.amount));
  const target = db.customers.find((c) => c.id === params.customerId);
  if (!target) {
    throw new Error('Pelanggan tidak ditemukan.');
  }
  const newBalance = Math.max(0, Math.round((target.balance || 0) + safeAmount));
  const invoiceNumber = generateInvoiceCode();

  db.customers = db.customers.map((c) =>
    c.id === params.customerId
      ? {
          ...c,
          balance: newBalance,
          autoRenewFromBalance: c.autoRenewFromBalance ?? true,
          updatedAt: ts,
        }
      : c
  );

  db.transactions.unshift({
    id: `tx_topup_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
    invoiceNumber,
    type: 'pemasukan',
    category: 'Top-up Saldo',
    description:
      params.description ||
      `Top-up Saldo Pelanggan - ${target.fullName} (${target.customerCode})`,
    customerId: target.id,
    customerName: target.fullName,
    amount: safeAmount,
    paymentMethod: params.paymentMethod,
    cashierName: params.cashierName,
    status: 'lunas',
    portalUid: target.portalUid || target.id,
    ownerId: 'local_admin',
    createdAt: ts,
    updatedAt: ts,
  });

  saveLocalDb(db);
  return { invoiceNumber, newBalance };
}

export function localCreateHotspotCustomer(params: {
  fullName: string;
  phone: string;
  address: string;
  rtRw: string;
  lat: number;
  lng: number;
  odpId: string;
  odpPortNumber?: number;
  customerBranch?: PortBranchType;
  hotspotUsername: string;
  hotspotPassword: string;
  hotspotProfileName: string;
  monthlyFee: number;
  dueDay: number;
  balance?: number;
  autoRenewFromBalance?: boolean;
  billingStatus?: BillingStatus;
  mikrotikRouterId?: string;
  mikrotikRouterName?: string;
  portalPin?: string;
}): { customerId: string; customerCode: string; portalPin: string } {
  const db = getLocalDb();
  const tsNum = Date.now();
  const ts = nowTs();
  const custId = `cust_hs_${tsNum}`;
  const codeSuffix = String(tsNum).slice(-4);
  const customerCode = `HSR-${codeSuffix}`;
  const cleanUser = params.hotspotUsername.trim();
  const portalPin = (params.portalPin || '').trim().slice(0, 32) || generatePortalPin();

  db.customers.unshift({
    id: custId,
    customerCode,
    fullName: params.fullName,
    phone: params.phone,
    address: params.address,
    rtRw: params.rtRw || 'RT 01 / RW 05',
    lat: params.lat,
    lng: params.lng,
    odpId: params.odpId,
    ...(params.odpId && typeof params.odpPortNumber === 'number' && params.odpPortNumber >= 1
      ? { odpPortNumber: Math.round(params.odpPortNumber) }
      : {}),
    ...(params.customerBranch ? { customerBranch: params.customerBranch } : {}),
    packageId: `hs_pkg_${params.hotspotProfileName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
    packageName: params.hotspotProfileName,
    monthlyFee: Math.max(0, Math.round(params.monthlyFee)),
    pppoeUser: cleanUser,
    serviceType: 'hotspot_rumahan',
    hotspotUsername: cleanUser,
    hotspotPassword: params.hotspotPassword,
    hotspotProfileName: params.hotspotProfileName,
    balance: Math.max(0, Math.round(params.balance || 0)),
    autoRenewFromBalance: params.autoRenewFromBalance !== false,
    billingStatus: params.billingStatus || 'belum_bayar',
    dueDay: Math.max(1, Math.min(31, Math.round(params.dueDay || new Date().getDate()))),
    ...(params.mikrotikRouterId ? { mikrotikRouterId: params.mikrotikRouterId } : {}),
    ...(params.mikrotikRouterName ? { mikrotikRouterName: params.mikrotikRouterName } : {}),
    portalPin,
    portalUid: custId,
    ownerId: 'local_admin',
    createdAt: ts,
    updatedAt: ts,
  });

  if (params.odpId) {
    db.nodes = db.nodes.map((n) =>
      n.id === params.odpId
        ? {
            ...n,
            usedPorts: Math.min(n.capacityPorts || 1024, (n.usedPorts || 0) + 1),
            updatedAt: ts,
          }
        : n
    );
  }

  saveLocalDb(db);
  return { customerId: custId, customerCode, portalPin };
}

export function localUpdateHotspotCustomer(params: {
  customerId: string;
  fullName: string;
  phone: string;
  address: string;
  rtRw: string;
  lat: number;
  lng: number;
  odpId: string;
  odpPortNumber?: number;
  customerBranch?: PortBranchType;
  hotspotUsername: string;
  hotspotPassword: string;
  hotspotProfileName: string;
  monthlyFee: number;
  dueDay: number;
  balance?: number;
  autoRenewFromBalance?: boolean;
  billingStatus: BillingStatus;
  mikrotikRouterId?: string;
  mikrotikRouterName?: string;
}): void {
  const db = getLocalDb();
  const ts = nowTs();
  const target = db.customers.find((c) => c.id === params.customerId);
  if (!target) return;
  const previousOdpId = target.odpId || '';
  const nextOdpId = params.odpId || '';
  const cleanUser = params.hotspotUsername.trim();

  db.customers = db.customers.map((c) => {
    if (c.id !== params.customerId) return c;
    const next: Customer = {
      ...c,
      fullName: params.fullName,
      phone: params.phone,
      address: params.address,
      rtRw: params.rtRw || c.rtRw,
      lat: params.lat,
      lng: params.lng,
      odpId: nextOdpId,
      packageName: params.hotspotProfileName,
      monthlyFee: Math.max(0, Math.round(params.monthlyFee)),
      dueDay: Math.max(1, Math.min(31, Math.round(params.dueDay))),
      billingStatus: params.billingStatus,
      pppoeUser: cleanUser,
      serviceType: 'hotspot_rumahan',
      hotspotUsername: cleanUser,
      hotspotPassword: params.hotspotPassword,
      hotspotProfileName: params.hotspotProfileName,
      ...(typeof params.balance === 'number'
        ? { balance: Math.max(0, Math.round(params.balance)) }
        : {}),
      ...(typeof params.autoRenewFromBalance === 'boolean'
        ? { autoRenewFromBalance: params.autoRenewFromBalance }
        : {}),
      updatedAt: ts,
    };
    if (nextOdpId && typeof params.odpPortNumber === 'number' && params.odpPortNumber >= 1) {
      next.odpPortNumber = Math.round(params.odpPortNumber);
    } else if (!nextOdpId || params.odpPortNumber === 0) {
      delete next.odpPortNumber;
    }
    if (params.mikrotikRouterId !== undefined) {
      if (params.mikrotikRouterId) {
        next.mikrotikRouterId = params.mikrotikRouterId;
        next.mikrotikRouterName = params.mikrotikRouterName || '';
      } else {
        delete next.mikrotikRouterId;
        delete next.mikrotikRouterName;
      }
    }
    if (nextOdpId && params.customerBranch) {
      next.customerBranch = params.customerBranch;
    } else if (!nextOdpId) {
      delete next.customerBranch;
    }
    return next;
  });

  if (nextOdpId !== previousOdpId) {
    db.nodes = db.nodes.map((n) => {
      if (nextOdpId && n.id === nextOdpId) {
        return {
          ...n,
          usedPorts: Math.min(n.capacityPorts || 1024, (n.usedPorts || 0) + 1),
          updatedAt: ts,
        };
      }
      if (previousOdpId && n.id === previousOdpId) {
        return {
          ...n,
          usedPorts: Math.max(0, (n.usedPorts || 0) - 1),
          updatedAt: ts,
        };
      }
      return n;
    });
  }

  saveLocalDb(db);
}

export function localCreateTicket(params: {
  customer: Customer;
  subject: string;
  category: TicketCategory;
  priority: 'normal' | 'tinggi';
}): void {
  const db = getLocalDb();
  const ts = nowTs();
  db.tickets.unshift({
    id: `tkt_${Date.now()}`,
    customerId: params.customer.id,
    customerName: params.customer.fullName,
    subject: params.subject,
    category: params.category,
    priority: params.priority,
    status: 'terbuka',
    portalUid: params.customer.portalUid || params.customer.id,
    ownerId: 'local_admin',
    createdAt: ts,
    updatedAt: ts,
  });
  saveLocalDb(db);
}

export function localCreateCustomerAndOnt(params: {
  fullName: string;
  phone: string;
  address: string;
  rtRw: string;
  lat: number;
  lng: number;
  odpId: string;
  odpPortNumber?: number;
  customerBranch?: PortBranchType;
  pkg: InternetPackage;
  pppoeProfile?: string;
  username?: string;
  password?: string;
  mikrotikRouterId?: string;
  mikrotikRouterName?: string;
  portalPin?: string;
}): {
  customerId: string;
  customerCode: string;
  pppoeUser: string;
  pppoePassword: string;
  portalPin: string;
} {
  const db = getLocalDb();
  const tsNum = Date.now();
  const ts = nowTs();
  const custId = `cust_${tsNum}`;
  const codeSuffix = String(tsNum).slice(-4);
  const customerCode = `PLG-${codeSuffix}`;
  const pppoe = params.username?.trim() || `user_${codeSuffix}@iqomedia.id`;
  const pppoePass = params.password?.trim() || `net#${codeSuffix}`;
  const portalPin = (params.portalPin || '').trim().slice(0, 32) || generatePortalPin();
  const ipAddress = `10.10.24.${Math.floor(10 + Math.random() * 200)}`;
  const macAddress = `48:8D:36:12:${codeSuffix.slice(0, 2)}:${codeSuffix.slice(2)}`;

  db.customers.unshift({
    id: custId,
    customerCode,
    fullName: params.fullName,
    phone: params.phone,
    address: params.address,
    rtRw: params.rtRw,
    lat: params.lat,
    lng: params.lng,
    odpId: params.odpId,
    ...(params.odpId && typeof params.odpPortNumber === 'number' && params.odpPortNumber >= 1
      ? { odpPortNumber: Math.round(params.odpPortNumber) }
      : {}),
    ...(params.customerBranch ? { customerBranch: params.customerBranch } : {}),
    packageId: params.pkg.id,
    packageName: params.pkg.name,
    monthlyFee: params.pkg.monthlyPrice,
    pppoeUser: pppoe,
    billingStatus: 'belum_bayar',
    dueDay: Math.max(1, Math.min(31, new Date().getDate())),
    ...(params.mikrotikRouterId ? { mikrotikRouterId: params.mikrotikRouterId } : {}),
    ...(params.mikrotikRouterName ? { mikrotikRouterName: params.mikrotikRouterName } : {}),
    portalPin,
    portalUid: custId,
    ownerId: 'local_admin',
    createdAt: ts,
    updatedAt: ts,
  });

  db.devices.unshift({
    id: `dev_${tsNum}`,
    serialNumber: `ZTEGC${codeSuffix}A9`,
    model: 'F609 v5.3',
    manufacturer: 'ZTE',
    customerId: custId,
    customerName: params.fullName,
    pppoeUser: pppoe,
    ipAddress,
    macAddress,
    rxPowerDbm: -19.4,
    txPowerDbm: 2.3,
    temperatureC: 44,
    uptimeSeconds: 3600,
    ssid: `IQOMEDIA_${params.fullName.split(' ')[0] || 'Home'}`.slice(0, 64),
    wifiClients: 2,
    firmwareVersion: 'V5.3.0P2T6',
    status: 'online',
    lastCommand: 'Provision Awal TR-069',
    portalUid: custId,
    ownerId: 'local_admin',
    createdAt: ts,
    updatedAt: ts,
  });

  db.pppoeAccounts.unshift({
    id: `pppoe_${tsNum}`,
    username: pppoe,
    password: pppoePass,
    profile: params.pppoeProfile || `${params.pkg.speedMbps}M-Home`,
    customerId: custId,
    customerName: params.fullName,
    ipAddress,
    callerId: macAddress,
    uptime: '0m',
    rxRateMbps: 0,
    txRateMbps: 0,
    status: 'offline',
    ...(params.mikrotikRouterId ? { mikrotikRouterId: params.mikrotikRouterId } : {}),
    ...(params.mikrotikRouterName ? { mikrotikRouterName: params.mikrotikRouterName } : {}),
    ownerId: 'local_admin',
    createdAt: ts,
    updatedAt: ts,
  });

  if (params.odpId) {
    db.nodes = db.nodes.map((n) =>
      n.id === params.odpId
        ? {
            ...n,
            usedPorts: Math.min(n.capacityPorts || 1024, (n.usedPorts || 0) + 1),
            updatedAt: ts,
          }
        : n
    );
  }

  saveLocalDb(db);
  return { customerId: custId, customerCode, pppoeUser: pppoe, pppoePassword: pppoePass, portalPin };
}

export function localCreatePppoeCustomerWithAccount(params: {
  existingCustomerId?: string;
  fullName: string;
  phone: string;
  address: string;
  rtRw: string;
  lat: number;
  lng: number;
  odpId: string;
  odpPortNumber?: number;
  customerBranch?: PortBranchType;
  pkg?: InternetPackage;
  monthlyFeeFallback: number;
  username: string;
  password: string;
  profile: string;
  ipAddress: string;
  callerId: string;
  rxRateMbps: number;
  txRateMbps: number;
  status: PppoeStatus;
  provisionOnt?: boolean;
  mikrotikRouterId?: string;
  mikrotikRouterName?: string;
  portalPin?: string;
}): { customerId: string; customerCode: string; portalPin: string } {
  const db = getLocalDb();
  const tsNum = Date.now();
  const ts = nowTs();
  const codeSuffix = String(tsNum).slice(-4);
  let customerId = params.existingCustomerId || `cust_${tsNum}`;
  let customerCode = `PLG-${codeSuffix}`;
  let previousOdpId = '';
  let resolvedPortalPin = (params.portalPin || '').trim().slice(0, 32) || generatePortalPin();

  const existing = params.existingCustomerId
    ? db.customers.find((c) => c.id === params.existingCustomerId)
    : undefined;

  if (existing) {
    customerId = existing.id;
    customerCode = existing.customerCode;
    previousOdpId = existing.odpId || '';
    resolvedPortalPin = (existing.portalPin || '').trim() || resolvedPortalPin;
    db.customers = db.customers.map((c) => {
      if (c.id !== existing.id) return c;
      const next: Customer = {
        ...c,
        fullName: params.fullName || c.fullName,
        phone: params.phone || c.phone,
        address: params.address || c.address,
        rtRw: params.rtRw || c.rtRw,
        lat: params.lat,
        lng: params.lng,
        odpId: params.odpId,
        pppoeUser: params.username,
        ...(params.mikrotikRouterId ? { mikrotikRouterId: params.mikrotikRouterId } : {}),
        ...(params.mikrotikRouterName ? { mikrotikRouterName: params.mikrotikRouterName } : {}),
        updatedAt: ts,
      };
      if (params.odpId && typeof params.odpPortNumber === 'number' && params.odpPortNumber >= 1) {
        next.odpPortNumber = Math.round(params.odpPortNumber);
      } else if (!params.odpId) {
        delete next.odpPortNumber;
      }
      if (params.customerBranch) next.customerBranch = params.customerBranch;
      return next;
    });
  } else {
    db.customers.unshift({
      id: customerId,
      customerCode,
      fullName: params.fullName,
      phone: params.phone,
      address: params.address,
      rtRw: params.rtRw || 'RT 01 / RW 05',
      lat: params.lat,
      lng: params.lng,
      odpId: params.odpId,
      ...(params.odpId && typeof params.odpPortNumber === 'number' && params.odpPortNumber >= 1
        ? { odpPortNumber: Math.round(params.odpPortNumber) }
        : {}),
      ...(params.customerBranch ? { customerBranch: params.customerBranch } : {}),
      packageId: params.pkg?.id || 'pkg_pppoe',
      packageName: params.pkg?.name || params.profile,
      monthlyFee: params.pkg?.monthlyPrice ?? params.monthlyFeeFallback,
      pppoeUser: params.username,
      billingStatus: params.status === 'isolir' ? 'isolir' : 'belum_bayar',
      dueDay: Math.max(1, Math.min(31, new Date().getDate())),
      ...(params.mikrotikRouterId ? { mikrotikRouterId: params.mikrotikRouterId } : {}),
      ...(params.mikrotikRouterName ? { mikrotikRouterName: params.mikrotikRouterName } : {}),
      portalPin: resolvedPortalPin,
      portalUid: customerId,
      ownerId: 'local_admin',
      createdAt: ts,
      updatedAt: ts,
    });
  }

  db.pppoeAccounts.unshift({
    id: `pppoe_${tsNum}`,
    username: params.username,
    password: params.password,
    profile: params.profile,
    customerId,
    customerName: params.fullName,
    ipAddress: params.ipAddress,
    callerId: params.callerId,
    uptime: '0d 00h 01m',
    rxRateMbps: params.rxRateMbps,
    txRateMbps: params.txRateMbps,
    status: params.status,
    ...(params.mikrotikRouterId ? { mikrotikRouterId: params.mikrotikRouterId } : {}),
    ...(params.mikrotikRouterName ? { mikrotikRouterName: params.mikrotikRouterName } : {}),
    ownerId: 'local_admin',
    createdAt: ts,
    updatedAt: ts,
  });

  // Optionally auto-provision ACS ONT device so ACS TR-069 stays synced
  const alreadyHasDevice = db.devices.some((d) => d.customerId === customerId);
  if (params.provisionOnt && !alreadyHasDevice) {
    db.devices.unshift({
      id: `dev_${tsNum}`,
      serialNumber: `ZTEGC${codeSuffix}B7`,
      model: 'F609 v5.3',
      manufacturer: 'ZTE',
      customerId,
      customerName: params.fullName,
      pppoeUser: params.username,
      ipAddress: params.ipAddress,
      macAddress: params.callerId,
      rxPowerDbm: params.status === 'isolir' ? -40.0 : -19.6,
      txPowerDbm: 2.3,
      temperatureC: 43,
      uptimeSeconds: params.status === 'isolir' ? 0 : 120,
      ssid: `IQOMEDIA_${params.fullName.split(' ')[0] || 'Home'}`.slice(0, 64),
      wifiClients: 1,
      firmwareVersion: 'V5.3.0P2T6',
      status: params.status === 'isolir' ? 'los' : 'online',
      lastCommand: 'Auto-Provision dari PPPoE',
      portalUid: customerId,
      ownerId: 'local_admin',
      createdAt: ts,
      updatedAt: ts,
    });
  }

  // Update usedPorts on selected ODP when newly connected
  if (params.odpId !== previousOdpId) {
    db.nodes = db.nodes.map((n) => {
      if (params.odpId && n.id === params.odpId) {
        return {
          ...n,
          usedPorts: Math.min(n.capacityPorts || 1024, (n.usedPorts || 0) + 1),
          updatedAt: ts,
        };
      }
      if (previousOdpId && n.id === previousOdpId) {
        return {
          ...n,
          usedPorts: Math.max(0, (n.usedPorts || 0) - 1),
          updatedAt: ts,
        };
      }
      return n;
    });
  }

  saveLocalDb(db);
  return { customerId, customerCode, portalPin: resolvedPortalPin };
}

export function localConvertSalesLeadToCustomer(params: {
  lead: SalesLead;
  fullName: string;
  phone: string;
  address: string;
  rtRw: string;
  lat: number;
  lng: number;
  odpId: string;
  odpPortNumber?: number;
  customerBranch?: PortBranchType;
  pkg?: InternetPackage;
  username: string;
  password: string;
  profile: string;
  provisionOnt: boolean;
  recordCommission: boolean;
  cashierName: string;
  mikrotikRouterId?: string;
  mikrotikRouterName?: string;
  portalPin?: string;
}): { customerId: string; customerCode: string; portalPin: string } {
  const res = localCreatePppoeCustomerWithAccount({
    fullName: params.fullName,
    phone: params.phone,
    address: params.address,
    rtRw: params.rtRw,
    lat: params.lat,
    lng: params.lng,
    odpId: params.odpId,
    odpPortNumber: params.odpPortNumber,
    customerBranch: params.customerBranch,
    pkg: params.pkg,
    monthlyFeeFallback: params.pkg?.monthlyPrice ?? params.lead.estimatedFee,
    username: params.username,
    password: params.password,
    profile: params.profile,
    ipAddress: `10.10.24.${Math.floor(110 + Math.random() * 120)}`,
    callerId: `48:8D:36:${Math.floor(10 + Math.random() * 89)}:${Math.floor(10 + Math.random() * 89)}:${Math.floor(10 + Math.random() * 89)}`,
    rxRateMbps: 0,
    txRateMbps: 0,
    status: 'offline',
    provisionOnt: params.provisionOnt,
    mikrotikRouterId: params.mikrotikRouterId,
    mikrotikRouterName: params.mikrotikRouterName,
    portalPin: params.portalPin,
  });

  const db = getLocalDb();
  const ts = nowTs();
  db.salesLeads = db.salesLeads.map((l) =>
    l.id === params.lead.id
      ? {
          ...l,
          stage: 'aktif',
          lat: params.lat,
          lng: params.lng,
          notes: `${l.notes} · Terpasang (${res.customerCode})`.slice(0, 300),
          updatedAt: ts,
        }
      : l
  );

  if (params.recordCommission && params.lead.commissionAmount > 0) {
    db.transactions.unshift({
      id: `tx_sales_${Date.now()}`,
      invoiceNumber: generateInvoiceCode(),
      type: 'pengeluaran',
      category: 'Komisi Sales',
      description: `Komisi PSB ${params.lead.salesRepName} - ${params.fullName} (${res.customerCode})`,
      customerId: res.customerId,
      customerName: params.fullName,
      amount: Math.max(1, Math.round(params.lead.commissionAmount)),
      paymentMethod: 'Tunai',
      cashierName: params.cashierName,
      status: 'lunas',
      ownerId: 'local_admin',
      createdAt: ts,
      updatedAt: ts,
    });
  }

  saveLocalDb(db);
  return res;
}

export function localDeleteCustomerCascade(customerId: string): {
  deletedPppoe: number;
  deletedDevices: number;
} {
  const db = getLocalDb();
  const ts = nowTs();
  const target = db.customers.find((c) => c.id === customerId);
  const targetPppoe = target?.pppoeUser;
  const targetOdpId = target?.odpId;

  const beforePppoe = db.pppoeAccounts.length;
  const beforeDev = db.devices.length;

  db.customers = db.customers.filter((c) => c.id !== customerId);
  db.pppoeAccounts = db.pppoeAccounts.filter(
    (p) => p.customerId !== customerId && (!targetPppoe || p.username !== targetPppoe)
  );
  db.devices = db.devices.filter(
    (d) => d.customerId !== customerId && (!targetPppoe || d.pppoeUser !== targetPppoe)
  );
  if (targetOdpId) {
    db.nodes = db.nodes.map((n) =>
      n.id === targetOdpId
        ? { ...n, usedPorts: Math.max(0, (n.usedPorts || 0) - 1), updatedAt: ts }
        : n
    );
  }

  saveLocalDb(db);
  return {
    deletedPppoe: beforePppoe - db.pppoeAccounts.length,
    deletedDevices: beforeDev - db.devices.length,
  };
}

export function localDeletePppoeAccount(accountId: string): {
  deletedDevices: number;
} {
  const db = getLocalDb();
  const target = db.pppoeAccounts.find((p) => p.id === accountId);
  const targetUserLower = (target?.username || '').trim().toLowerCase();
  const beforeDev = db.devices.length;

  db.pppoeAccounts = db.pppoeAccounts.filter((p) => p.id !== accountId);
  if (targetUserLower) {
    db.devices = db.devices.filter(
      (d) => (d.pppoeUser || '').trim().toLowerCase() !== targetUserLower
    );
  }

  saveLocalDb(db);
  return {
    deletedDevices: beforeDev - db.devices.length,
  };
}

export function localResetCustomerAccount(params: {
  customerId: string;
  defaultProfileName?: string;
  newPppoePassword?: string;
  newPortalPin?: string;
  resetPppoeSession: boolean;
  resetPortalBinding: boolean;
  resetBillingToUnpaid: boolean;
  resetOnt: boolean;
}): { portalPin: string } {
  const db = getLocalDb();
  const ts = nowTs();
  const target = db.customers.find((c) => c.id === params.customerId);
  const nextPortalPin =
    (params.newPortalPin || '').trim().slice(0, 32) ||
    (target?.portalPin || '').trim() ||
    generatePortalPin();
  if (!target) return { portalPin: nextPortalPin };

  const nextBilling: BillingStatus = params.resetBillingToUnpaid
    ? 'belum_bayar'
    : target.billingStatus;

  db.customers = db.customers.map((c) => {
    if (c.id !== params.customerId) return c;
    return {
      ...c,
      billingStatus: nextBilling,
      portalPin: nextPortalPin,
      ...(params.resetPortalBinding ? { portalUid: c.id } : {}),
      updatedAt: ts,
    };
  });

  if (params.resetPppoeSession) {
    const cleanPass = (params.newPppoePassword || 'iqomedia123').trim().slice(0, 64) || 'iqomedia123';
    db.pppoeAccounts = db.pppoeAccounts.map((acc) => {
      if (acc.customerId !== target.id && acc.username !== target.pppoeUser) return acc;
      const keepIsolir = !params.resetBillingToUnpaid && target.billingStatus === 'isolir';
      const nextProfile =
        acc.profile === 'ISOLIR-POOL' && params.defaultProfileName
          ? params.defaultProfileName
          : acc.profile;
      return {
        ...acc,
        password: cleanPass,
        callerId: '00:00:00:00:00:00',
        uptime: '0d 00h 00m',
        rxRateMbps: 0,
        txRateMbps: 0,
        profile: nextProfile,
        status: keepIsolir ? 'isolir' : 'offline',
        updatedAt: ts,
      };
    });
  }

  if (params.resetOnt || params.resetPortalBinding) {
    db.devices = db.devices.map((dev) => {
      if (dev.customerId !== target.id && dev.pppoeUser !== target.pppoeUser) return dev;
      const keepLos = !params.resetBillingToUnpaid && target.billingStatus === 'isolir';
      return {
        ...dev,
        ...(params.resetPortalBinding ? { portalUid: target.id } : {}),
        ...(params.resetOnt
          ? {
              uptimeSeconds: 0,
              wifiClients: 0,
              status: keepLos ? 'los' : 'online',
              lastCommand: 'Reset Akun & Reboot ONT',
            }
          : {}),
        updatedAt: ts,
      };
    });
  }

  saveLocalDb(db);
  return { portalPin: nextPortalPin };
}

export function localRequestPortalPinReset(
  identifierOrId: string,
  overridePin?: string
): { customer: Customer; portalPin: string } | null {
  const db = getLocalDb();
  const norm = identifierOrId.trim().toLowerCase();
  const normDigits = identifierOrId.replace(/\D/g, '');
  if (!norm) return null;
  const matched = db.customers.find((c) => {
    const cDigits = (c.phone || '').replace(/\D/g, '');
    return (
      c.id.toLowerCase() === norm ||
      c.customerCode.toLowerCase() === norm ||
      c.pppoeUser.toLowerCase() === norm ||
      (c.hotspotUsername || '').toLowerCase() === norm ||
      (normDigits.length >= 8 &&
        (cDigits === normDigits ||
          (normDigits.startsWith('0') && cDigits === `62${normDigits.slice(1)}`) ||
          (cDigits.startsWith('0') && normDigits === `62${cDigits.slice(1)}`)))
    );
  });
  if (!matched) return null;
  const nextPin = (overridePin || '').trim().slice(0, 32) || generatePortalPin();
  const ts = nowTs();
  const updatedCustomer: Customer = {
    ...matched,
    portalPin: nextPin,
    updatedAt: ts,
  };
  db.customers = db.customers.map((c) => (c.id === matched.id ? updatedCustomer : c));
  saveLocalDb(db);
  return { customer: updatedCustomer, portalPin: nextPin };
}

export function localUpdateCustomerProfileFull(params: {
  customerId: string;
  fullName: string;
  phone: string;
  address: string;
  rtRw: string;
  lat: number;
  lng: number;
  odpId: string;
  odpPortNumber?: number;
  customerBranch?: PortBranchType;
  packageId: string;
  packageName: string;
  monthlyFee: number;
  dueDay: number;
  billingStatus: BillingStatus;
  pppoeUser: string;
  pppoePassword?: string;
  pppoeProfile?: string;
  ipAddress?: string;
  mikrotikRouterId?: string;
  mikrotikRouterName?: string;
}): void {
  const db = getLocalDb();
  const ts = nowTs();
  const target = db.customers.find((c) => c.id === params.customerId);
  if (!target) return;

  const previousOdpId = target.odpId || '';
  const previousPppoeUser = target.pppoeUser || '';
  const nextOdpId = params.odpId || '';
  const nextPppoeUser = params.pppoeUser.trim() || previousPppoeUser;

  db.customers = db.customers.map((c) => {
    if (c.id !== params.customerId) return c;
    const next: Customer = {
      ...c,
      fullName: params.fullName,
      phone: params.phone,
      address: params.address,
      rtRw: params.rtRw,
      lat: params.lat,
      lng: params.lng,
      odpId: nextOdpId,
      packageId: params.packageId,
      packageName: params.packageName,
      monthlyFee: Math.max(0, Math.round(params.monthlyFee)),
      dueDay: Math.max(1, Math.min(31, Math.round(params.dueDay))),
      billingStatus: params.billingStatus,
      pppoeUser: nextPppoeUser,
      ...(c.serviceType === 'hotspot_rumahan'
        ? {
            hotspotUsername: nextPppoeUser,
            ...(params.pppoePassword ? { hotspotPassword: params.pppoePassword } : {}),
          }
        : {}),
      updatedAt: ts,
    };
    if (nextOdpId && typeof params.odpPortNumber === 'number' && params.odpPortNumber >= 1) {
      next.odpPortNumber = Math.round(params.odpPortNumber);
    } else if (!nextOdpId || params.odpPortNumber === 0) {
      delete next.odpPortNumber;
    }
    if (params.mikrotikRouterId !== undefined) {
      if (params.mikrotikRouterId) {
        next.mikrotikRouterId = params.mikrotikRouterId;
        next.mikrotikRouterName = params.mikrotikRouterName || '';
      } else {
        delete next.mikrotikRouterId;
        delete next.mikrotikRouterName;
      }
    }
    if (nextOdpId && params.customerBranch) {
      next.customerBranch = params.customerBranch;
    } else if (!nextOdpId) {
      delete next.customerBranch;
    }
    return next;
  });

  // Update ODP port usage if ODP changed
  if (nextOdpId !== previousOdpId) {
    db.nodes = db.nodes.map((n) => {
      if (nextOdpId && n.id === nextOdpId) {
        return {
          ...n,
          usedPorts: Math.min(n.capacityPorts || 1024, (n.usedPorts || 0) + 1),
          updatedAt: ts,
        };
      }
      if (previousOdpId && n.id === previousOdpId) {
        return {
          ...n,
          usedPorts: Math.max(0, (n.usedPorts || 0) - 1),
          updatedAt: ts,
        };
      }
      return n;
    });
  }

  // Sync linked PPPoE accounts
  db.pppoeAccounts = db.pppoeAccounts.map((acc) => {
    const isLinked =
      acc.customerId === target.id ||
      (previousPppoeUser && acc.username.toLowerCase() === previousPppoeUser.toLowerCase());
    if (!isLinked) return acc;
    const nextStatus: PppoeStatus =
      params.billingStatus === 'isolir'
        ? 'isolir'
        : acc.status === 'isolir'
          ? 'aktif'
          : acc.status;
    const nextAcc: PppoeAccount = {
      ...acc,
      customerName: params.fullName,
      username: nextPppoeUser,
      ...(params.pppoePassword && params.pppoePassword.trim()
        ? { password: params.pppoePassword.trim() }
        : {}),
      ...(params.pppoeProfile && params.pppoeProfile.trim()
        ? { profile: params.billingStatus === 'isolir' ? 'ISOLIR-POOL' : params.pppoeProfile.trim() }
        : params.billingStatus === 'isolir'
          ? { profile: 'ISOLIR-POOL' }
          : {}),
      ...(params.ipAddress && params.ipAddress.trim() ? { ipAddress: params.ipAddress.trim() } : {}),
      status: nextStatus,
      updatedAt: ts,
    };
    if (params.mikrotikRouterId !== undefined) {
      if (params.mikrotikRouterId) {
        nextAcc.mikrotikRouterId = params.mikrotikRouterId;
        nextAcc.mikrotikRouterName = params.mikrotikRouterName || '';
      } else {
        delete nextAcc.mikrotikRouterId;
        delete nextAcc.mikrotikRouterName;
      }
    }
    return nextAcc;
  });

  // Sync linked ACS devices
  db.devices = db.devices.map((dev) => {
    const isLinked =
      dev.customerId === target.id ||
      (previousPppoeUser && dev.pppoeUser.toLowerCase() === previousPppoeUser.toLowerCase());
    if (!isLinked) return dev;
    return {
      ...dev,
      customerName: params.fullName,
      pppoeUser: nextPppoeUser,
      ...(params.ipAddress && params.ipAddress.trim() ? { ipAddress: params.ipAddress.trim() } : {}),
      ...(params.billingStatus === 'isolir'
        ? { status: 'los' as const, rxPowerDbm: -40.0, uptimeSeconds: 0, lastCommand: 'Isolir via Edit Pelanggan' }
        : target.billingStatus === 'isolir' && params.billingStatus === 'lunas'
          ? {
              status: 'online' as const,
              rxPowerDbm: dev.rxPowerDbm <= -35 ? -19.5 : dev.rxPowerDbm,
              uptimeSeconds: Math.max(60, dev.uptimeSeconds || 0),
              lastCommand: 'Aktivasi via Edit Pelanggan',
            }
          : {}),
      updatedAt: ts,
    };
  });

  saveLocalDb(db);
}

// --- Inventaris Gudang ---
export function localSaveInventoryItem(
  item: Omit<InventoryItem, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
  existingId?: string
): void {
  const db = getLocalDb();
  const ts = nowTs();
  if (existingId) {
    db.inventory = db.inventory.map((it) =>
      it.id === existingId ? { ...it, ...item, updatedAt: ts } : it
    );
  } else {
    db.inventory.unshift({
      ...item,
      id: `inv_${Date.now()}`,
      ownerId: 'local_admin',
      createdAt: ts,
      updatedAt: ts,
    });
  }
  saveLocalDb(db);
}

export function localAdjustInventoryStock(
  itemId: string,
  delta: number,
  note?: string
): void {
  const db = getLocalDb();
  const ts = nowTs();
  db.inventory = db.inventory.map((it) => {
    if (it.id !== itemId) return it;
    const nextQty = Math.max(0, Math.round(it.stockQty + delta));
    const nextCondition: InventoryCondition =
      nextQty === 0 ? 'habis' : it.condition === 'habis' ? 'baru' : it.condition;
    return {
      ...it,
      stockQty: nextQty,
      condition: nextCondition,
      notes: note ? note.slice(0, 240) : it.notes,
      updatedAt: ts,
    };
  });
  saveLocalDb(db);
}

export function localDeleteInventoryItem(itemId: string): void {
  const db = getLocalDb();
  db.inventory = db.inventory.filter((it) => it.id !== itemId);
  saveLocalDb(db);
}

// --- Pengaturan Sistem, Backup & Restore ---
export function localUpdateSystemSettings(
  updates: Partial<Omit<SystemUpdateConfig, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>>
): void {
  const db = getLocalDb();
  db.systemSettings = {
    ...db.systemSettings,
    ...updates,
    updatedAt: nowTs(),
  };
  saveLocalDb(db);
}

export function localRestoreDbSnapshot(snapshot: Partial<LocalDbState>): Record<string, number> {
  const current = getLocalDb();
  const nextRaw: LocalDbState = {
    websiteConfig: snapshot.websiteConfig || current.websiteConfig,
    waSettings: snapshot.waSettings || current.waSettings,
    systemSettings: {
      ...(snapshot.systemSettings || current.systemSettings),
      lastBackupAt: new Date().toISOString(),
    },
    voucherSettings: snapshot.voucherSettings || current.voucherSettings,
    waLogs: Array.isArray(snapshot.waLogs) ? snapshot.waLogs : current.waLogs,
    packages: Array.isArray(snapshot.packages) ? snapshot.packages : current.packages,
    nodes: Array.isArray(snapshot.nodes) ? snapshot.nodes : current.nodes,
    customers: Array.isArray(snapshot.customers) ? snapshot.customers : current.customers,
    devices: Array.isArray(snapshot.devices) ? snapshot.devices : current.devices,
    pppoeProfiles: Array.isArray(snapshot.pppoeProfiles) ? snapshot.pppoeProfiles : current.pppoeProfiles,
    pppoeAccounts: Array.isArray(snapshot.pppoeAccounts) ? snapshot.pppoeAccounts : current.pppoeAccounts,
    hotspotProfiles: Array.isArray(snapshot.hotspotProfiles) ? snapshot.hotspotProfiles : current.hotspotProfiles,
    hotspotVouchers: Array.isArray(snapshot.hotspotVouchers) ? snapshot.hotspotVouchers : current.hotspotVouchers,
    mikrotikRouters: Array.isArray(snapshot.mikrotikRouters) ? snapshot.mikrotikRouters : current.mikrotikRouters,
    inventory: Array.isArray(snapshot.inventory) ? snapshot.inventory : current.inventory,
    partners: Array.isArray(snapshot.partners) ? snapshot.partners : current.partners,
    salesLeads: Array.isArray(snapshot.salesLeads) ? snapshot.salesLeads : current.salesLeads,
    transactions: Array.isArray(snapshot.transactions) ? snapshot.transactions : current.transactions,
    tickets: Array.isArray(snapshot.tickets) ? snapshot.tickets : current.tickets,
  };
  const hydrated = hydrateTimestamps(nextRaw);
  saveLocalDb(hydrated);
  return {
    customers: hydrated.customers.length,
    devices: hydrated.devices.length,
    pppoeAccounts: hydrated.pppoeAccounts.length,
    hotspotVouchers: hydrated.hotspotVouchers.length,
    inventory: hydrated.inventory.length,
    transactions: hydrated.transactions.length,
  };
}

// --- Sinkronisasi Profil & Pelanggan MikroTik, GenieACS TR-069, dan Topologi ---
function parseSpeedMbpsFromRateLimit(rateLimit: string): number {
  const m = (rateLimit || '').match(/(\d+(?:\.\d+)?)\s*([MmKk])/);
  if (!m) return 20;
  const val = Number(m[1]);
  if (!Number.isFinite(val) || val <= 0) return 20;
  return m[2].toLowerCase() === 'k' ? Math.max(1, Math.round(val / 1000)) : Math.max(1, Math.round(val));
}

export function localUpdatePppoeProfile(
  profileId: string,
  oldName: string,
  updates: Omit<PppoeProfile, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
  syncCascade = true
): { updatedAccounts: number; updatedPackages: number; updatedCustomers: number } {
  const db = getLocalDb();
  const ts = nowTs();
  let updatedAccounts = 0;
  let updatedPackages = 0;
  let updatedCustomers = 0;

  db.pppoeProfiles = db.pppoeProfiles.map((p) =>
    p.id === profileId ? { ...p, ...updates, updatedAt: ts } : p
  );

  if (syncCascade) {
    const oldLower = oldName.trim().toLowerCase();
    const nextSpeed = parseSpeedMbpsFromRateLimit(updates.rateLimit);
    const affectedCustomerIds = new Set<string>();
    const affectedUsernames = new Set<string>();

    db.pppoeAccounts = db.pppoeAccounts.map((acc) => {
      if (acc.profile.trim().toLowerCase() === oldLower) {
        updatedAccounts += 1;
        if (acc.customerId) affectedCustomerIds.add(acc.customerId);
        affectedUsernames.add(acc.username.trim().toLowerCase());
        return {
          ...acc,
          profile: updates.name,
          updatedAt: ts,
        };
      }
      return acc;
    });

    const matchedPkgIds = new Set<string>();
    const newLower = updates.name.trim().toLowerCase();
    db.packages = db.packages.map((pkg) => {
      const pkLower = pkg.name.trim().toLowerCase();
      if (
        pkLower === oldLower ||
        pkLower === newLower ||
        pkg.id === `pkg_mk_${oldLower.replace(/[^a-z0-9]/g, '_')}`
      ) {
        matchedPkgIds.add(pkg.id);
        updatedPackages += 1;
        return {
          ...pkg,
          name: updates.name,
          speedMbps: nextSpeed,
          monthlyPrice: updates.monthlyPrice > 0 ? updates.monthlyPrice : pkg.monthlyPrice,
          updatedAt: ts,
        };
      }
      return pkg;
    });

    if (matchedPkgIds.size === 0 && !updates.name.toUpperCase().includes('ISOLIR')) {
      const createdPkgId = `pkg_prof_${Date.now()}`;
      db.packages.push({
        id: createdPkgId,
        name: updates.name,
        speedMbps: nextSpeed,
        monthlyPrice: updates.monthlyPrice > 0 ? updates.monthlyPrice : 150000,
        installationFee: 150000,
        mitraCommissionPct: 10,
        salesBonus: 35000,
        active: true,
        ownerId: 'local_admin',
        createdAt: ts,
        updatedAt: ts,
      });
      updatedPackages += 1;
    }

    if (updates.monthlyPrice > 0) {
      db.customers = db.customers.map((c) => {
        const matchByAcc =
          affectedCustomerIds.has(c.id) ||
          affectedUsernames.has(c.pppoeUser.trim().toLowerCase());
        const matchByPkg = matchedPkgIds.has(c.packageId);
        if (!matchByAcc && !matchByPkg) return c;
        updatedCustomers += 1;
        return {
          ...c,
          packageName: matchByPkg ? updates.name : c.packageName,
          monthlyFee: updates.monthlyPrice,
          updatedAt: ts,
        };
      });
    }
  }

  saveLocalDb(db);
  return { updatedAccounts, updatedPackages, updatedCustomers };
}

export function localImportPppoeProfilesFromMikrotik(
  pulled: Array<PulledMikrotikProfileItem & { monthlyPrice?: number }>,
  syncPackages = true,
  routerMeta?: { id: string; name: string },
  syncOptions?: {
    removeMissingForRouter?: boolean;
    allRouterProfileNames?: string[];
    totalRoutersCount?: number;
  }
): { created: number; updated: number; packagesSynced: number; removed: number } {
  const db = getLocalDb();
  const ts = nowTs();
  let created = 0;
  let updated = 0;
  let packagesSynced = 0;
  let removed = 0;
  const cleanRouterId = routerMeta?.id ? routerMeta.id.trim().slice(0, 128) : '';
  const cleanRouterName = routerMeta?.name ? routerMeta.name.trim().slice(0, 80) : '';

  pulled.forEach((item, idx) => {
    const cleanName = (item.name || '').trim().slice(0, 64);
    if (!cleanName) return;
    const rateLimit = (item.rateLimit || '20M/20M').trim().slice(0, 40);
    const localAddress = (item.localAddress || '10.10.24.1').trim().slice(0, 45);
    const remotePool = (item.remotePool || 'pool-pppoe').trim().slice(0, 64);
    const sharedUsers = Math.max(1, Math.min(100, Math.round(item.sharedUsers || 1)));

    const existing = db.pppoeProfiles.find(
      (p) => p.name.trim().toLowerCase() === cleanName.toLowerCase()
    );
    const monthlyPrice =
      typeof item.monthlyPrice === 'number' && Number.isFinite(item.monthlyPrice)
        ? Math.max(0, Math.round(item.monthlyPrice))
        : existing?.monthlyPrice ?? (cleanName.toUpperCase().includes('ISOLIR') ? 0 : 150000);

    if (existing) {
      existing.rateLimit = rateLimit;
      existing.localAddress = localAddress;
      existing.remotePool = remotePool;
      existing.sharedUsers = sharedUsers;
      existing.monthlyPrice = monthlyPrice;
      if (cleanRouterId) {
        existing.mikrotikRouterId = cleanRouterId;
        existing.mikrotikRouterName = cleanRouterName;
      }
      existing.updatedAt = ts;
      updated += 1;
    } else {
      db.pppoeProfiles.push({
        id: `prof_mk_${Date.now()}_${idx}`,
        name: cleanName,
        rateLimit,
        localAddress,
        remotePool,
        sharedUsers,
        monthlyPrice,
        ...(cleanRouterId
          ? { mikrotikRouterId: cleanRouterId, mikrotikRouterName: cleanRouterName }
          : {}),
        ownerId: 'local_admin',
        createdAt: ts,
        updatedAt: ts,
      });
      created += 1;
    }

    if (syncPackages && !cleanName.toUpperCase().includes('ISOLIR') && monthlyPrice > 0) {
      const speedMbps = parseSpeedMbpsFromRateLimit(rateLimit);
      const existingPkg = db.packages.find(
        (pk) => pk.name.trim().toLowerCase() === cleanName.toLowerCase()
      );
      if (existingPkg) {
        existingPkg.speedMbps = speedMbps;
        existingPkg.monthlyPrice = monthlyPrice;
        existingPkg.updatedAt = ts;
        packagesSynced += 1;
      } else {
        const slug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
        db.packages.push({
          id: `pkg_mk_${slug || 'mk'}_${idx}`,
          name: cleanName,
          speedMbps,
          monthlyPrice,
          installationFee: 150000,
          mitraCommissionPct: 10,
          salesBonus: 35000,
          active: true,
          ownerId: 'local_admin',
          createdAt: ts,
          updatedAt: ts,
        });
        packagesSynced += 1;
      }
    }
  });

  if (syncOptions?.removeMissingForRouter && cleanRouterId) {
    const presentNames = new Set(
      (syncOptions.allRouterProfileNames || pulled.map((p) => p.name))
        .map((n) => n.trim().toLowerCase())
        .filter(Boolean)
    );
    const isSingleRouter = (syncOptions.totalRoutersCount ?? 1) <= 1;
    const removedNames = new Set<string>();

    db.pppoeProfiles = db.pppoeProfiles.filter((pf) => {
      const pfLower = pf.name.trim().toLowerCase();
      if (!pfLower || pfLower.includes('isolir')) return true;
      const belongs =
        pf.mikrotikRouterId === cleanRouterId || (isSingleRouter && !pf.mikrotikRouterId);
      if (belongs && !presentNames.has(pfLower)) {
        removedNames.add(pfLower);
        removed += 1;
        return false;
      }
      return true;
    });

    if (removedNames.size > 0) {
      const surviving = new Set(db.pppoeProfiles.map((p) => p.name.trim().toLowerCase()));
      db.packages = db.packages.filter((pk) => {
        const pkLower = pk.name.trim().toLowerCase();
        if (!pkLower || surviving.has(pkLower)) return true;
        return !Array.from(removedNames).some((name) => {
          const slug = name.replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
          return (
            pkLower === name ||
            (Boolean(slug) && (pk.id === `pkg_prof_${slug}` || pk.id.startsWith(`pkg_mk_${slug}`)))
          );
        });
      });
    }
  }

  saveLocalDb(db);
  return { created, updated, packagesSynced, removed };
}

export function localImportPppoeSecretsFromMikrotik(
  pulled: PulledMikrotikSecretItem[],
  options?: {
    defaultOdpId?: string;
    defaultPackageId?: string;
    routerId?: string;
    routerName?: string;
  }
): {
  createdAccounts: number;
  updatedAccounts: number;
  createdCustomers: number;
  updatedCustomers: number;
} {
  const db = getLocalDb();
  const ts = nowTs();
  let createdAccounts = 0;
  let updatedAccounts = 0;
  let createdCustomers = 0;
  let updatedCustomers = 0;

  const defaultOdp = options?.defaultOdpId
    ? db.nodes.find((n) => n.id === options.defaultOdpId)
    : db.nodes.find((n) => n.type === 'ODP');
  const defaultPkg = options?.defaultPackageId
    ? db.packages.find((p) => p.id === options.defaultPackageId)
    : db.packages[0];

  pulled.forEach((sec, idx) => {
    const username = (sec.username || '').trim().slice(0, 80);
    if (!username) return;
    const lowerUser = username.toLowerCase();
    const profileName = (sec.profile || 'default').trim().slice(0, 64);
    const matchedProfile = db.pppoeProfiles.find(
      (p) => p.name.trim().toLowerCase() === profileName.toLowerCase()
    );
    const matchedPkg =
      db.packages.find((p) => p.name.trim().toLowerCase() === profileName.toLowerCase()) ||
      defaultPkg;
    const isIsolir =
      sec.disabled ||
      sec.status === 'isolir' ||
      profileName.toUpperCase().includes('ISOLIR');
    const nextStatus: PppoeStatus = isIsolir
      ? 'isolir'
      : sec.status === 'aktif'
      ? 'aktif'
      : 'offline';

    let customer = db.customers.find(
      (c) => c.pppoeUser.trim().toLowerCase() === lowerUser
    );
    const inferredName = (sec.comment || username.split('@')[0] || username)
      .replace(/[_.-]+/g, ' ')
      .trim()
      .slice(0, 100);
    const fee =
      matchedProfile && matchedProfile.monthlyPrice > 0
        ? matchedProfile.monthlyPrice
        : matchedPkg?.monthlyPrice ?? 150000;

    if (customer) {
      customer.billingStatus = isIsolir
        ? 'isolir'
        : customer.billingStatus === 'isolir'
        ? 'lunas'
        : customer.billingStatus;
      if (options?.routerId) customer.mikrotikRouterId = options.routerId;
      if (options?.routerName) customer.mikrotikRouterName = options.routerName;
      customer.updatedAt = ts;
      updatedCustomers += 1;
    } else {
      const custId = `cust_mk_${Date.now()}_${idx}`;
      const numCode = String(1000 + db.customers.length + 1);
      customer = {
        id: custId,
        customerCode: `PLG-${numCode}`,
        fullName: inferredName || username,
        phone: '6281200000000',
        address: sec.comment ? sec.comment.slice(0, 200) : 'Sinkron dari MikroTik PPPoE',
        rtRw: defaultOdp?.area || 'Area MikroTik',
        lat: defaultOdp ? defaultOdp.lat + (idx % 5) * 0.00012 : -6.2312,
        lng: defaultOdp ? defaultOdp.lng + (idx % 5) * 0.00012 : 106.8535,
        odpId: defaultOdp?.id || '',
        packageId: matchedPkg?.id || 'pkg_home_20',
        packageName: matchedPkg?.name || profileName,
        monthlyFee: fee,
        pppoeUser: username,
        billingStatus: isIsolir ? 'isolir' : 'lunas',
        dueDay: 10,
        ...(options?.routerId ? { mikrotikRouterId: options.routerId } : {}),
        ...(options?.routerName ? { mikrotikRouterName: options.routerName } : {}),
        portalUid: custId,
        ownerId: 'local_admin',
        createdAt: ts,
        updatedAt: ts,
      };
      db.customers.unshift(customer);
      createdCustomers += 1;
    }

    const existingAcc = db.pppoeAccounts.find(
      (a) => a.username.trim().toLowerCase() === lowerUser
    );
    if (existingAcc) {
      existingAcc.password = (sec.password || existingAcc.password || 'iqomedia123').slice(0, 64);
      existingAcc.profile = profileName;
      existingAcc.customerId = customer.id;
      existingAcc.customerName = customer.fullName;
      existingAcc.ipAddress = (sec.ipAddress || existingAcc.ipAddress || '0.0.0.0').slice(0, 45);
      existingAcc.callerId = (sec.callerId || existingAcc.callerId || '00:00:00:00:00:00').slice(0, 40);
      existingAcc.uptime = (sec.uptime || (nextStatus === 'aktif' ? existingAcc.uptime : '0d 00h 00m')).slice(0, 40);
      existingAcc.status = nextStatus;
      if (options?.routerId) existingAcc.mikrotikRouterId = options.routerId;
      if (options?.routerName) existingAcc.mikrotikRouterName = options.routerName;
      existingAcc.updatedAt = ts;
      updatedAccounts += 1;
    } else {
      db.pppoeAccounts.unshift({
        id: `pppoe_mk_${Date.now()}_${idx}`,
        username,
        password: (sec.password || 'iqomedia123').slice(0, 64),
        profile: profileName,
        customerId: customer.id,
        customerName: customer.fullName,
        ipAddress: (sec.ipAddress || '0.0.0.0').slice(0, 45),
        callerId: (sec.callerId || '00:00:00:00:00:00').slice(0, 40),
        uptime: (sec.uptime || '0d 00h 00m').slice(0, 40),
        rxRateMbps: nextStatus === 'aktif' ? 12.5 : 0,
        txRateMbps: nextStatus === 'aktif' ? 3.2 : 0,
        status: nextStatus,
        ...(options?.routerId ? { mikrotikRouterId: options.routerId } : {}),
        ...(options?.routerName ? { mikrotikRouterName: options.routerName } : {}),
        ownerId: 'local_admin',
        createdAt: ts,
        updatedAt: ts,
      });
      createdAccounts += 1;
    }
  });

  // Reconcile ODP usedPorts automatically
  const odpCounts = new Map<string, number>();
  for (const c of db.customers) {
    if (c.odpId) {
      odpCounts.set(c.odpId, (odpCounts.get(c.odpId) || 0) + 1);
    }
  }
  db.nodes = db.nodes.map((n) =>
    n.type === 'ODP' || n.type === 'MC' || n.type === 'AP'
      ? { ...n, usedPorts: odpCounts.get(n.id) || 0, updatedAt: ts }
      : n
  );

  saveLocalDb(db);
  return { createdAccounts, updatedAccounts, createdCustomers, updatedCustomers };
}

export function localApplyMikrotikActiveSnapshot(
  routerId: string,
  routerName: string,
  snapshot: PulledMikrotikActiveSnapshotPayload,
  options?: { totalReadyRouters?: number }
): { updatedAccounts: number; activeConnections: number } {
  const db = getLocalDb();
  const ts = nowTs();
  const activeByUser = new Map<string, (typeof snapshot.activeSessions)[number]>();
  for (const s of snapshot.activeSessions) {
    const key = s.username.trim().toLowerCase();
    if (key) activeByUser.set(key, s);
  }
  const secretByUser = new Map<string, (typeof snapshot.secretStates)[number]>();
  for (const st of snapshot.secretStates) {
    const key = st.username.trim().toLowerCase();
    if (key) secretByUser.set(key, st);
  }

  let updatedAccounts = 0;
  const allowUnassigned = (options?.totalReadyRouters ?? 1) <= 1;
  const affectedIsolirByCust = new Map<string, boolean>();

  db.pppoeAccounts = db.pppoeAccounts.map((acc) => {
    const uname = acc.username.trim().toLowerCase();
    const secret = secretByUser.get(uname);
    const active = activeByUser.get(uname);
    const belongsToRouter =
      acc.mikrotikRouterId === routerId ||
      (!acc.mikrotikRouterId && (allowUnassigned || Boolean(secret) || Boolean(active)));
    if (!belongsToRouter) return acc;

    const isIsolir = Boolean(
      secret?.isIsolir ||
        (!secret && (acc.status === 'isolir' || acc.profile.toUpperCase().includes('ISOLIR')))
    );
    const nextStatus: PppoeStatus = isIsolir ? 'isolir' : active ? 'aktif' : 'offline';
    const nextIp = active?.address || acc.ipAddress || 'Dinamis';
    const nextCaller = active?.callerId || acc.callerId || '00:00:00:00:00:00';
    const nextUptime = active?.uptime || (nextStatus === 'aktif' ? acc.uptime || 'Aktif' : '0m');
    const nextProfile = secret?.profile || acc.profile;

    const linkedCust = db.customers.find(
      (c) =>
        (acc.customerId && c.id === acc.customerId) ||
        (c.pppoeUser && c.pppoeUser.trim().toLowerCase() === uname)
    );
    const dueDay = linkedCust?.dueDay || 10;
    const { periodKey: nextPeriodKey } = getBillingPeriodInfo(dueDay);
    const samePeriod = acc.usagePeriodKey === nextPeriodKey;
    const baseRx = samePeriod ? Math.max(0, Math.round(acc.periodUsageRxBytes || 0)) : 0;
    const baseTx = samePeriod ? Math.max(0, Math.round(acc.periodUsageTxBytes || 0)) : 0;
    const prevLastRx = samePeriod ? Math.max(0, Math.round(acc.lastSessionRxBytes || 0)) : 0;
    const prevLastTx = samePeriod ? Math.max(0, Math.round(acc.lastSessionTxBytes || 0)) : 0;

    let nextPeriodRx = baseRx;
    let nextPeriodTx = baseTx;
    let nextLastRx = prevLastRx;
    let nextLastTx = prevLastTx;

    if (active && (typeof active.rxBytes === 'number' || typeof active.txBytes === 'number')) {
      const curRx =
        typeof active.rxBytes === 'number' && Number.isFinite(active.rxBytes) && active.rxBytes >= 0
          ? Math.round(active.rxBytes)
          : 0;
      const curTx =
        typeof active.txBytes === 'number' && Number.isFinite(active.txBytes) && active.txBytes >= 0
          ? Math.round(active.txBytes)
          : 0;
      const deltaRx = curRx >= prevLastRx ? curRx - prevLastRx : curRx;
      const deltaTx = curTx >= prevLastTx ? curTx - prevLastTx : curTx;
      nextPeriodRx = baseRx + deltaRx;
      nextPeriodTx = baseTx + deltaTx;
      nextLastRx = curRx;
      nextLastTx = curTx;
    } else if (!active) {
      nextLastRx = 0;
      nextLastTx = 0;
    }

    const usageChanged =
      acc.usagePeriodKey !== nextPeriodKey ||
      (acc.periodUsageRxBytes || 0) !== nextPeriodRx ||
      (acc.periodUsageTxBytes || 0) !== nextPeriodTx ||
      (acc.lastSessionRxBytes || 0) !== nextLastRx ||
      (acc.lastSessionTxBytes || 0) !== nextLastTx;

    if (acc.customerId && secret) {
      affectedIsolirByCust.set(acc.customerId, isIsolir);
    }

    const changed =
      acc.status !== nextStatus ||
      acc.ipAddress !== nextIp ||
      acc.callerId !== nextCaller ||
      acc.uptime !== nextUptime ||
      acc.profile !== nextProfile ||
      usageChanged ||
      (!acc.mikrotikRouterId && Boolean(routerId));

    if (!changed) return acc;
    updatedAccounts += 1;
    return {
      ...acc,
      status: nextStatus,
      ipAddress: nextIp,
      callerId: nextCaller,
      uptime: nextUptime,
      profile: nextProfile,
      rxRateMbps: nextStatus === 'aktif' ? acc.rxRateMbps || 12.5 : 0,
      txRateMbps: nextStatus === 'aktif' ? acc.txRateMbps || 3.2 : 0,
      usagePeriodKey: nextPeriodKey,
      periodUsageRxBytes: nextPeriodRx,
      periodUsageTxBytes: nextPeriodTx,
      lastSessionRxBytes: nextLastRx,
      lastSessionTxBytes: nextLastTx,
      ...(routerId && !acc.mikrotikRouterId
        ? { mikrotikRouterId: routerId, mikrotikRouterName: routerName }
        : {}),
      updatedAt: ts,
    };
  });

  if (affectedIsolirByCust.size > 0) {
    db.customers = db.customers.map((c) => {
      if (!affectedIsolirByCust.has(c.id)) return c;
      const shouldIsolir = affectedIsolirByCust.get(c.id);
      if (shouldIsolir && c.billingStatus !== 'isolir') {
        return { ...c, billingStatus: 'isolir', updatedAt: ts };
      }
      if (!shouldIsolir && c.billingStatus === 'isolir') {
        return { ...c, billingStatus: 'lunas', updatedAt: ts };
      }
      return c;
    });
  }

  db.mikrotikRouters = db.mikrotikRouters.map((r) =>
    r.id === routerId
      ? {
          ...r,
          status: 'terhubung',
          activePppoe: snapshot.activeCount,
          updatedAt: ts,
        }
      : r
  );

  saveLocalDb(db);
  return { updatedAccounts, activeConnections: snapshot.activeCount };
}

export function localSyncDevicesFromGenieAcs(
  genieDevices: GenieAcsDevicePayload[]
): { created: number; updated: number; linkedCustomers: number } {
  const db = getLocalDb();
  const ts = nowTs();
  let created = 0;
  let updated = 0;
  let linkedCustomers = 0;

  genieDevices.forEach((gd, idx) => {
    const cleanSn = (gd.serialNumber || '').trim().slice(0, 64);
    const cleanGenieId = (gd.genieAcsId || '').trim().slice(0, 160);
    if (!cleanSn && !cleanGenieId) return;

    const cleanPppoe = (gd.pppoeUser || '').trim().slice(0, 80);
    const matchedCustomer = db.customers.find(
      (c) =>
        (cleanPppoe && c.pppoeUser.trim().toLowerCase() === cleanPppoe.toLowerCase()) ||
        (cleanSn && c.customerCode.toLowerCase() === cleanSn.toLowerCase())
    );
    const matchedAcc = cleanPppoe
      ? db.pppoeAccounts.find(
          (a) => a.username.trim().toLowerCase() === cleanPppoe.toLowerCase()
        )
      : undefined;

    if (matchedCustomer) linkedCustomers += 1;

    const existing = db.devices.find(
      (d) =>
        (cleanGenieId && d.genieAcsId === cleanGenieId) ||
        (cleanSn && d.serialNumber.trim().toLowerCase() === cleanSn.toLowerCase()) ||
        (cleanPppoe && d.pppoeUser.trim().toLowerCase() === cleanPppoe.toLowerCase())
    );

    const customerId = matchedCustomer?.id || existing?.customerId || matchedAcc?.customerId || 'unassigned';
    const customerName =
      matchedCustomer?.fullName ||
      existing?.customerName ||
      matchedAcc?.customerName ||
      (cleanPppoe ? `ONT ${cleanPppoe}` : `ONT ${cleanSn}`);

    if (existing) {
      existing.genieAcsId = cleanGenieId || existing.genieAcsId;
      existing.serialNumber = cleanSn || existing.serialNumber;
      existing.model = (gd.model || existing.model || 'ONT TR-069').slice(0, 80);
      existing.manufacturer = (gd.manufacturer || existing.manufacturer || 'Generic').slice(0, 60);
      existing.customerId = customerId;
      existing.customerName = customerName.slice(0, 100);
      existing.pppoeUser = cleanPppoe || existing.pppoeUser;
      existing.ipAddress = (gd.ipAddress || existing.ipAddress || '0.0.0.0').slice(0, 45);
      existing.macAddress = (gd.macAddress || existing.macAddress || '00:00:00:00:00:00').slice(0, 32);
      existing.rxPowerDbm = Number.isFinite(gd.rxPowerDbm) ? gd.rxPowerDbm : existing.rxPowerDbm;
      existing.txPowerDbm = Number.isFinite(gd.txPowerDbm) ? gd.txPowerDbm : existing.txPowerDbm;
      existing.temperatureC = Number.isFinite(gd.temperatureC) ? gd.temperatureC : existing.temperatureC;
      existing.uptimeSeconds = Number.isFinite(gd.uptimeSeconds) ? gd.uptimeSeconds : existing.uptimeSeconds;
      existing.ssid = (gd.ssid || existing.ssid || 'IQOMEDIA_WiFi').slice(0, 64);
      existing.wifiClients = Number.isFinite(gd.wifiClients) ? gd.wifiClients : existing.wifiClients;
      existing.firmwareVersion = (gd.firmwareVersion || existing.firmwareVersion || 'TR-069').slice(0, 64);
      existing.status = gd.status;
      existing.lastCommand = 'Sync GenieACS TR-069';
      existing.portalUid = matchedCustomer?.portalUid || existing.portalUid;
      existing.updatedAt = ts;
      updated += 1;
    } else {
      db.devices.unshift({
        id: `ont_gacs_${Date.now()}_${idx}`,
        genieAcsId: cleanGenieId,
        serialNumber: cleanSn || `GACS-${Date.now()}-${idx}`,
        model: (gd.model || 'ONT TR-069').slice(0, 80),
        manufacturer: (gd.manufacturer || 'Generic').slice(0, 60),
        customerId,
        customerName: customerName.slice(0, 100),
        pppoeUser: cleanPppoe || `ont_${idx + 1}@iqomedia.id`,
        ipAddress: (gd.ipAddress || '0.0.0.0').slice(0, 45),
        macAddress: (gd.macAddress || '00:00:00:00:00:00').slice(0, 32),
        rxPowerDbm: Number.isFinite(gd.rxPowerDbm) ? gd.rxPowerDbm : -20,
        txPowerDbm: Number.isFinite(gd.txPowerDbm) ? gd.txPowerDbm : 2.1,
        temperatureC: Number.isFinite(gd.temperatureC) ? gd.temperatureC : 40,
        uptimeSeconds: Number.isFinite(gd.uptimeSeconds) ? gd.uptimeSeconds : 0,
        ssid: (gd.ssid || 'IQOMEDIA_WiFi').slice(0, 64),
        wifiClients: Number.isFinite(gd.wifiClients) ? gd.wifiClients : 0,
        firmwareVersion: (gd.firmwareVersion || 'TR-069').slice(0, 64),
        status: gd.status,
        lastCommand: 'Sync GenieACS TR-069',
        portalUid: matchedCustomer?.portalUid,
        ownerId: 'local_admin',
        createdAt: ts,
        updatedAt: ts,
      });
      created += 1;
    }
  });

  saveLocalDb(db);
  return { created, updated, linkedCustomers };
}

export function localReconcileTopologyNodes(): { updatedNodes: number } {
  const db = getLocalDb();
  const ts = nowTs();
  let updatedNodes = 0;

  const odpCounts = new Map<string, number>();
  for (const c of db.customers) {
    if (c.odpId) {
      odpCounts.set(c.odpId, (odpCounts.get(c.odpId) || 0) + 1);
    }
  }
  const childCounts = new Map<string, number>();
  for (const n of db.nodes) {
    if (n.parentNodeId) {
      childCounts.set(n.parentNodeId, (childCounts.get(n.parentNodeId) || 0) + 1);
    }
  }
  const routerMap = new Map(db.mikrotikRouters.map((r) => [r.id, r]));

  db.nodes = db.nodes.map((node) => {
    let nextUsed = node.usedPorts;
    let nextStatus = node.status;

    if (node.type === 'ODP' || node.type === 'AP') {
      nextUsed = odpCounts.get(node.id) || 0;
    } else if (node.type === 'MC') {
      nextUsed = (odpCounts.get(node.id) || 0) + (childCounts.get(node.id) || 0);
    } else if (node.type === 'OLT' || node.type === 'ODC') {
      nextUsed = childCounts.get(node.id) || 0;
    } else if (node.type === 'SERVER' && node.mikrotikRouterId) {
      const mk = routerMap.get(node.mikrotikRouterId);
      if (mk) {
        nextStatus =
          mk.status === 'terhubung'
            ? 'online'
            : mk.status === 'gangguan'
            ? 'warning'
            : 'offline';
      }
    }

    if (nextUsed !== node.usedPorts || nextStatus !== node.status) {
      updatedNodes += 1;
      return {
        ...node,
        usedPorts: nextUsed,
        status: nextStatus,
        updatedAt: ts,
      };
    }
    return node;
  });

  if (updatedNodes > 0) saveLocalDb(db);
  return { updatedNodes };
}

function isSameCalendarDay(ts: Timestamp | undefined, refDate: Date): boolean {
  if (!ts || typeof ts.toDate !== 'function') return false;
  const d = ts.toDate();
  return (
    d.getFullYear() === refDate.getFullYear() &&
    d.getMonth() === refDate.getMonth() &&
    d.getDate() === refDate.getDate()
  );
}

export interface AutoIsolirTargetInfo {
  customer: Customer;
  pppoeUser: string;
  mikrotikRouterId?: string;
}

export interface AutoRenewTargetInfo {
  customer: Customer;
  invoiceNumber: string;
  amount: number;
  newBalance: number;
  periodLabel: string;
  pppoeUser: string;
  restoredProfile?: string;
  mikrotikRouterId?: string;
}

export function localAutoIsolateOverdueCustomers(): {
  renewedCount: number;
  renewedTargets: AutoRenewTargetInfo[];
  isolatedCount: number;
  targets: AutoIsolirTargetInfo[];
} {
  const db = getLocalDb();
  const now = new Date();
  const todayDay = now.getDate();
  const daysInMonth = getDaysInMonth(now.getFullYear(), now.getMonth());
  const periodKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const periodLabel = new Intl.DateTimeFormat('id-ID', {
    month: 'long',
    year: 'numeric',
  }).format(now);
  const ts = nowTs();

  const getPendingTx = (customerId: string) =>
    db.transactions.find(
      (t) =>
        t.customerId === customerId &&
        t.category === 'Tagihan Bulanan' &&
        t.status === 'pending'
    );

  // 1. Auto-renew due customers whose prepaid balance >= pending invoice (or monthlyFee)
  const dueAutoRenewCustomers = db.customers.filter((c) => {
    if (isSameCalendarDay(c.createdAt, now)) return false;
    if (c.monthlyFee <= 0) return false;
    if (c.autoRenewFromBalance === false) return false;
    if (c.billingStatus === 'lunas') return false;
    if (c.lastAutoRenewPeriodKey === periodKey) return false;
    const effectiveDueDay = Math.min(Math.max(1, c.dueDay || 10), daysInMonth);
    if (todayDay < effectiveDueDay) return false;
    const pendingTx = getPendingTx(c.id);
    const requiredFee = pendingTx && pendingTx.amount > 0 ? pendingTx.amount : c.monthlyFee;
    return (c.balance || 0) >= requiredFee;
  });

  const renewedTargets: AutoRenewTargetInfo[] = [];
  const renewedIds = new Set<string>();
  const renewedUsers = new Set<string>();
  const renewedBalanceMap = new Map<string, number>();

  for (const c of dueAutoRenewCustomers) {
    const pendingTx = getPendingTx(c.id);
    const baseFee = pendingTx && pendingTx.amount > 0 ? pendingTx.amount : c.monthlyFee;
    const fee = Math.max(1000, Math.round(baseFee));
    const newBalance = Math.max(0, Math.round((c.balance || 0) - fee));
    renewedIds.add(c.id);
    renewedBalanceMap.set(c.id, newBalance);
    if (c.pppoeUser) renewedUsers.add(c.pppoeUser.trim().toLowerCase());

    const invoiceNumber = pendingTx?.invoiceNumber || generateInvoiceCode();

    if (pendingTx) {
      db.transactions = db.transactions.map((t) =>
        t.id === pendingTx.id
          ? {
              ...t,
              amount: fee,
              paymentMethod: 'Saldo Pelanggan',
              cashierName: 'Auto-Saldo',
              description: pendingTx.description.toLowerCase().includes('prorata')
                ? `${pendingTx.description} (Auto-Saldo)`
                : `Perpanjangan Otomatis Saldo (${periodLabel}) - ${c.fullName}`,
              status: 'lunas',
              updatedAt: ts,
            }
          : t
      );
    } else {
      db.transactions.unshift({
        id: `tx_renew_${Date.now()}_${renewedTargets.length}`,
        invoiceNumber,
        type: 'pemasukan',
        category: 'Tagihan Bulanan',
        description: `Perpanjangan Otomatis Saldo (${periodLabel}) - ${c.fullName} (${c.packageName})`,
        customerId: c.id,
        customerName: c.fullName,
        amount: fee,
        paymentMethod: 'Saldo Pelanggan',
        cashierName: 'Auto-Saldo',
        status: 'lunas',
        portalUid: c.portalUid || c.id,
        ownerId: 'local_admin',
        createdAt: ts,
        updatedAt: ts,
      });
    }

    const linkedAcc = db.pppoeAccounts.find(
      (a) =>
        a.customerId === c.id ||
        (c.pppoeUser && a.username.trim().toLowerCase() === c.pppoeUser.trim().toLowerCase())
    );
    const restoredProfile =
      linkedAcc && linkedAcc.profile === 'ISOLIR-POOL'
        ? db.pppoeProfiles.find((p) => !p.name.toUpperCase().includes('ISOLIR'))?.name || '20M-Home'
        : linkedAcc?.profile || c.packageName;

    renewedTargets.push({
      customer: {
        ...c,
        billingStatus: 'lunas',
        balance: newBalance,
        lastAutoRenewPeriodKey: periodKey,
      },
      invoiceNumber,
      amount: fee,
      newBalance,
      periodLabel,
      pppoeUser: linkedAcc?.username || c.pppoeUser,
      restoredProfile,
      mikrotikRouterId: c.mikrotikRouterId || linkedAcc?.mikrotikRouterId,
    });
  }

  if (renewedIds.size > 0) {
    db.customers = db.customers.map((c) => {
      if (!renewedIds.has(c.id)) return c;
      return {
        ...c,
        billingStatus: 'lunas',
        balance: renewedBalanceMap.get(c.id) ?? c.balance ?? 0,
        lastAutoRenewPeriodKey: periodKey,
        updatedAt: ts,
      };
    });

    db.pppoeAccounts = db.pppoeAccounts.map((acc) => {
      const matchByCust = renewedIds.has(acc.customerId);
      const matchByUser = renewedUsers.has(acc.username.trim().toLowerCase());
      if (!matchByCust && !matchByUser) return acc;
      if (acc.status !== 'isolir' && !acc.profile.toUpperCase().includes('ISOLIR')) return acc;
      const restoredProf =
        acc.profile.toUpperCase().includes('ISOLIR')
          ? db.pppoeProfiles.find((p) => !p.name.toUpperCase().includes('ISOLIR'))?.name ||
            '20M-Home'
          : acc.profile;
      return {
        ...acc,
        status: 'offline',
        profile: restoredProf,
        uptime: '0m',
        rxRateMbps: 0,
        txRateMbps: 0,
        updatedAt: ts,
      };
    });

    db.devices = db.devices.map((dev) => {
      const matchByCust = renewedIds.has(dev.customerId);
      const matchByUser = renewedUsers.has(dev.pppoeUser.trim().toLowerCase());
      if (!matchByCust && !matchByUser) return dev;
      if (dev.status === 'online' && dev.rxPowerDbm > -35) return dev;
      return {
        ...dev,
        status: 'online',
        rxPowerDbm: dev.rxPowerDbm <= -35 ? -19.5 : dev.rxPowerDbm,
        uptimeSeconds: Math.max(60, dev.uptimeSeconds || 0),
        lastCommand: 'Perpanjangan Otomatis Saldo',
        updatedAt: ts,
      };
    });
  }

  // 2. Auto-isolate overdue customers who do NOT have enough balance
  const overdueCustomers = db.customers.filter((c) => {
    if (renewedIds.has(c.id)) return false;
    if (c.billingStatus !== 'belum_bayar') return false;
    if (isSameCalendarDay(c.createdAt, now)) return false;
    const effectiveDueDay = Math.min(Math.max(1, c.dueDay || 10), daysInMonth);
    return todayDay > effectiveDueDay;
  });

  if (overdueCustomers.length === 0) {
    if (renewedIds.size > 0) saveLocalDb(db);
    return {
      renewedCount: renewedTargets.length,
      renewedTargets,
      isolatedCount: 0,
      targets: [],
    };
  }

  const overdueIds = new Set(overdueCustomers.map((c) => c.id));
  const overdueUsers = new Set(
    overdueCustomers.map((c) => c.pppoeUser.trim().toLowerCase()).filter(Boolean)
  );

  const targets: AutoIsolirTargetInfo[] = overdueCustomers.map((c) => {
    const linkedAcc = db.pppoeAccounts.find(
      (a) =>
        a.customerId === c.id ||
        (c.pppoeUser && a.username.toLowerCase() === c.pppoeUser.toLowerCase())
    );
    return {
      customer: { ...c, billingStatus: 'isolir' },
      pppoeUser: linkedAcc?.username || c.pppoeUser,
      mikrotikRouterId: c.mikrotikRouterId || linkedAcc?.mikrotikRouterId,
    };
  });

  db.customers = db.customers.map((c) =>
    overdueIds.has(c.id) ? { ...c, billingStatus: 'isolir', updatedAt: ts } : c
  );

  db.pppoeAccounts = db.pppoeAccounts.map((acc) => {
    const matchByCust = overdueIds.has(acc.customerId);
    const matchByUser = overdueUsers.has(acc.username.trim().toLowerCase());
    if (!matchByCust && !matchByUser) return acc;
    return {
      ...acc,
      status: 'isolir',
      profile: 'ISOLIR-POOL',
      uptime: '0m',
      rxRateMbps: 0,
      txRateMbps: 0,
      updatedAt: ts,
    };
  });

  db.devices = db.devices.map((dev) => {
    const matchByCust = overdueIds.has(dev.customerId);
    const matchByUser = overdueUsers.has(dev.pppoeUser.trim().toLowerCase());
    if (!matchByCust && !matchByUser) return dev;
    return {
      ...dev,
      status: 'los',
      rxPowerDbm: -40.0,
      uptimeSeconds: 0,
      lastCommand: 'Auto-Isolir Jatuh Tempo',
      updatedAt: ts,
    };
  });

  saveLocalDb(db);
  return {
    renewedCount: renewedTargets.length,
    renewedTargets,
    isolatedCount: overdueCustomers.length,
    targets,
  };
}
