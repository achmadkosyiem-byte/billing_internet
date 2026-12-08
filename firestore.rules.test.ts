/**
 * Phase 0 Security Rules Verification Suite (Dirty Dozen Adversarial Payloads)
 * Designed for @firebase/rules-unit-testing against Firestore Emulator.
 */

export interface AdversarialCase {
  id: number;
  name: string;
  collectionPath: string;
  operation: 'create' | 'update' | 'get' | 'list';
  payload?: Record<string, unknown>;
  expectedResult: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_TESTS: AdversarialCase[] = [
  {
    id: 1,
    name: 'Unverified Admin Email Spoof',
    collectionPath: 'customers/cust_1',
    operation: 'get',
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Self-Assigned Admin Role on User Registration',
    collectionPath: 'users/user_attacker',
    operation: 'create',
    payload: {
      uid: 'user_attacker',
      displayName: 'Attacker',
      role: 'admin',
      ownerId: 'user_attacker',
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Shadow Ghost Field Injection on Package',
    collectionPath: 'packages/pkg_shadow',
    operation: 'create',
    payload: {
      name: 'Paket Ghost',
      speedMbps: 50,
      monthlyPrice: 150000,
      installationFee: 100000,
      mitraCommissionPct: 10,
      salesBonus: 25000,
      active: true,
      isFreeBypass: true,
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Client-Forged Timestamp on Transaction',
    collectionPath: 'transactions/tx_forged',
    operation: 'create',
    payload: {
      invoiceNumber: 'INV-9999',
      type: 'pemasukan',
      category: 'Tagihan Bulanan',
      description: 'Forged time',
      amount: 100000,
      paymentMethod: 'Tunai',
      cashierName: 'Fake',
      status: 'lunas',
      createdAt: '2020-01-01T00:00:00Z',
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'OwnerId Hijack on Sales Lead Create',
    collectionPath: 'salesLeads/lead_hijack',
    operation: 'create',
    payload: {
      prospectName: 'Budi',
      area: 'RW 05',
      packageId: 'pkg_1',
      packageName: 'Home 20 Mbps',
      salesRepName: 'Attacker',
      stage: 'prospek',
      estimatedFee: 150000,
      commissionAmount: 25000,
      lat: -6.2,
      lng: 106.8,
      notes: 'Hijack attempt',
      ownerId: 'victim_uid',
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Immutable ownerId Mutation on Update',
    collectionPath: 'customers/cust_1',
    operation: 'update',
    payload: { ownerId: 'attacker_uid' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'ID Poisoning with Oversized Path Variable',
    collectionPath: `nodes/${'x'.repeat(200)}`,
    operation: 'create',
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Blanket List Scraping on Customers PII',
    collectionPath: 'customers',
    operation: 'list',
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Cross-Tenant PII Read on Private Contact',
    collectionPath: 'users/user_b/private/contact',
    operation: 'get',
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Terminal State Reversal on Paid Transaction',
    collectionPath: 'transactions/tx_paid',
    operation: 'update',
    payload: { status: 'pending' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Value Poisoning on Device SSID Update',
    collectionPath: 'devices/dev_1',
    operation: 'update',
    payload: { ssid: 'S'.repeat(250) },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Orphaned Support Ticket Creation',
    collectionPath: 'tickets/tkt_orphan',
    operation: 'create',
    payload: {
      customerId: 'nonexistent_cust',
      customerName: 'Ghost',
      subject: 'Orphan Ticket',
      category: 'Gangguan LOS',
      priority: 'tinggi',
      status: 'terbuka',
    },
    expectedResult: 'PERMISSION_DENIED',
  },
];
