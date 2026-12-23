import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import {
  getDefaultSystemSettings,
  getDefaultVoucherSettings,
  getDefaultWaSettings,
  getDefaultWebsiteConfig,
  localAddWaLog,
  localAdjustInventoryStock,
  localApplyMikrotikActiveSnapshot,
  localAutoIsolateOverdueCustomers,
  localBatchUpdateCustomersBillingConfig,
  localConvertSalesLeadToCustomer,
  type AutoIsolirTargetInfo,
  type AutoRenewTargetInfo,
  localCreateBillingInvoice,
  localCreateCustomerAndOnt,
  localCreateHotspotCustomer,
  localCreatePppoeCustomerWithAccount,
  localCreateHotspotProfile,
  localCreateLead,
  localCreateNode,
  localCreatePartner,
  localCreatePppoeAccount,
  localCreatePppoeProfile,
  localCreateTicket,
  localDeleteCustomerCascade,
  localDeleteHotspotProfile,
  localDeleteHotspotVoucher,
  localDeleteInventoryItem,
  localDeleteMikrotikRouter,
  localDeleteNode,
  localDeletePartner,
  localDeletePppoeAccount,
  localDeletePppoeProfile,
  localGenerateHotspotBatch,
  localGenerateMonthlyInvoicesBatch,
  localImportPppoeProfilesFromMikrotik,
  localImportPppoeSecretsFromMikrotik,
  localReconcileTopologyNodes,
  localRecordGeneralTx,
  localRecordKasirPayment,
  localRequestPortalPinReset,
  localResetCustomerAccount,
  localRestoreDbSnapshot,
  localSaveInventoryItem,
  localSaveMikrotikRouter,
  localSellHotspotVoucher,
  localSettlePortalTx,
  localSyncDevicesFromGenieAcs,
  localTopUpCustomerBalance,
  localUpdateCustomerBilling,
  localUpdateCustomerBillingConfig,
  localUpdateCustomerProfileFull,
  localUpdateCustomerTopology,
  localUpdateDevice,
  localUpdateHotspotCustomer,
  localUpdateHotspotProfile,
  localUpdateHotspotVoucher,
  localUpdateInvoiceStatus,
  localUpdateLeadStage,
  localUpdateNode,
  localUpdateNodeCableWaypoints,
  localUpdatePartner,
  localUpdatePppoeProfile,
  localUpdatePppoeStatus,
  localUpdateSystemSettings,
  localUpdateVoucherSettings,
  localUpdateWaSettings,
  localUpdateWebsiteConfig,
  localWithdrawPartner,
  type LocalDbState,
} from './localStoreService';
import { generatePortalPin } from '../utils/whatsapp';
import {
  BLUEPRINT_LIMITS,
  sanitizeText,
  type AcsDevice,
  type BillingStatus,
  type Customer,
  type FinancialTransaction,
  type GenieAcsDevicePayload,
  type HotspotProfile,
  type HotspotVoucher,
  type InternetPackage,
  type InventoryCondition,
  type InventoryItem,
  type MikrotikRouter,
  type MitraPartner,
  type NetworkNode,
  type PaymentMethod,
  type PortBranchType,
  type PppoeAccount,
  type PppoeProfile,
  type PppoeStatus,
  type PulledMikrotikActiveSnapshotPayload,
  type PulledMikrotikProfileItem,
  type PulledMikrotikSecretItem,
  type SalesLead,
  type SalesStage,
  type SupportTicket,
  type SystemUpdateConfig,
  type TicketCategory,
  type TransactionStatus,
  type UserProfile,
  type VoucherSettings,
  type WaMessageLog,
  type WaSettings,
  type WebsiteConfig,
} from '../types';
import { generateInvoiceCode, getBillingPeriodInfo } from '../utils/format';
import {
  computeCustomerProrataForMonth,
  getDaysInMonth,
  type ProrataBasis,
} from '../utils/prorata';
import { generateVoucherCredential } from '../utils/voucherGenerator';

export async function ensureUserProfile(
  uid: string,
  displayName: string,
  email: string,
  isAdminUser: boolean
): Promise<void> {
  const userRef = doc(db, 'users', uid);
  const privateRef = doc(db, 'users', uid, 'private', 'contact');
  try {
    await setDoc(
      userRef,
      {
        uid,
        displayName: sanitizeText(displayName || 'Pengguna IQO MEDIA', BLUEPRINT_LIMITS.displayNameMax),
        role: isAdminUser ? 'admin' : 'pelanggan',
        ownerId: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: false }
    );
  } catch {
    // If profile already exists, update displayName safely
    try {
      await updateDoc(userRef, {
        displayName: sanitizeText(displayName || 'Pengguna IQO MEDIA', BLUEPRINT_LIMITS.displayNameMax),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
    }
  }

  try {
    await setDoc(
      privateRef,
      {
        email: sanitizeText(email, 160),
        ownerId: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: false }
    );
  } catch {
    try {
      await updateDoc(privateRef, {
        email: sanitizeText(email, 160),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/private/contact`);
    }
  }
}

export function subscribeUserProfile(
  uid: string,
  onData: (profile: UserProfile | null) => void
): Unsubscribe {
  const ref = doc(db, 'users', uid);
  return onSnapshot(
    ref,
    (snap) => {
      onData(snap.exists() ? ({ id: snap.id, ...snap.data() } as UserProfile) : null);
    },
    (error) => handleFirestoreError(error, OperationType.GET, `users/${uid}`)
  );
}

export function subscribePackages(
  isAdminUser: boolean,
  onData: (items: InternetPackage[]) => void
): Unsubscribe {
  const q = isAdminUser
    ? query(collection(db, 'packages'), limit(30))
    : query(collection(db, 'packages'), where('active', '==', true), limit(30));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as InternetPackage);
      list.sort((a, b) => a.speedMbps - b.speedMbps);
      onData(list);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, 'packages')
  );
}

export function subscribeNodes(onData: (items: NetworkNode[]) => void): Unsubscribe {
  const q = query(collection(db, 'nodes'), limit(80));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as NetworkNode);
      onData(list);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, 'nodes')
  );
}

export function subscribeCustomers(
  uid: string,
  isAdminUser: boolean,
  onData: (items: Customer[]) => void
): Unsubscribe {
  const q = isAdminUser
    ? query(collection(db, 'customers'), limit(100))
    : query(collection(db, 'customers'), where('portalUid', '==', uid), limit(20));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Customer);
      list.sort((a, b) => a.customerCode.localeCompare(b.customerCode));
      onData(list);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, 'customers')
  );
}

export function subscribeDevices(
  uid: string,
  isAdminUser: boolean,
  onData: (items: AcsDevice[]) => void
): Unsubscribe {
  const q = isAdminUser
    ? query(collection(db, 'devices'), limit(100))
    : query(collection(db, 'devices'), where('portalUid', '==', uid), limit(20));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as AcsDevice);
      list.sort((a, b) => a.serialNumber.localeCompare(b.serialNumber));
      onData(list);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, 'devices')
  );
}

export function subscribePartners(
  uid: string,
  isAdminUser: boolean,
  onData: (items: MitraPartner[]) => void
): Unsubscribe {
  const q = isAdminUser
    ? query(collection(db, 'partners'), limit(50))
    : query(collection(db, 'partners'), where('ownerId', '==', uid), limit(50));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as MitraPartner);
      list.sort((a, b) => b.activeCustomers - a.activeCustomers);
      onData(list);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, 'partners')
  );
}

export function subscribeSalesLeads(
  uid: string,
  isAdminUser: boolean,
  onData: (items: SalesLead[]) => void
): Unsubscribe {
  const q = isAdminUser
    ? query(collection(db, 'salesLeads'), limit(80))
    : query(collection(db, 'salesLeads'), where('ownerId', '==', uid), limit(50));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as SalesLead);
      onData(list);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, 'salesLeads')
  );
}

export function subscribeTransactions(
  uid: string,
  isAdminUser: boolean,
  onData: (items: FinancialTransaction[]) => void
): Unsubscribe {
  const q = isAdminUser
    ? query(collection(db, 'transactions'), orderBy('createdAt', 'desc'), limit(120))
    : query(collection(db, 'transactions'), where('portalUid', '==', uid), limit(50));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as FinancialTransaction);
      list.sort((a, b) => {
        const ta = a.createdAt?.toMillis() ?? 0;
        const tb = b.createdAt?.toMillis() ?? 0;
        return tb - ta;
      });
      onData(list);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, 'transactions')
  );
}

export function subscribeTickets(
  uid: string,
  isAdminUser: boolean,
  onData: (items: SupportTicket[]) => void
): Unsubscribe {
  const q = isAdminUser
    ? query(collection(db, 'tickets'), limit(80))
    : query(collection(db, 'tickets'), where('portalUid', '==', uid), limit(30));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as SupportTicket);
      list.sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
      onData(list);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, 'tickets')
  );
}

export function subscribeWebsiteConfig(
  onData: (config: WebsiteConfig) => void
): Unsubscribe {
  const ref = doc(db, 'websiteSettings', 'main');
  return onSnapshot(
    ref,
    (snap) => {
      if (snap.exists()) {
        const rawData = { id: snap.id, ...snap.data() } as WebsiteConfig;
        const normalizedBrand = /^(nusa\s*net(\s*(fiber|ops))?)$/i.test(
          (rawData.brandName || '').trim()
        )
          ? 'IQO MEDIA'
          : rawData.brandName || 'IQO MEDIA';
        onData({ ...rawData, brandName: normalizedBrand });
      } else {
        onData(getDefaultWebsiteConfig());
      }
    },
    (error) => handleFirestoreError(error, OperationType.GET, 'websiteSettings/main')
  );
}

export function subscribePppoeAccounts(
  isAdminUser: boolean,
  onData: (items: PppoeAccount[]) => void
): Unsubscribe {
  if (!isAdminUser) {
    onData([]);
    return () => {};
  }
  const q = query(collection(db, 'pppoeAccounts'), limit(120));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as PppoeAccount);
      list.sort((a, b) => a.username.localeCompare(b.username));
      onData(list);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, 'pppoeAccounts')
  );
}

export function subscribeHotspotVouchers(
  isAdminUser: boolean,
  onData: (items: HotspotVoucher[]) => void
): Unsubscribe {
  if (!isAdminUser) {
    onData([]);
    return () => {};
  }
  const q = query(collection(db, 'hotspotVouchers'), limit(150));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as HotspotVoucher);
      list.sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
      onData(list);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, 'hotspotVouchers')
  );
}

export function subscribePppoeProfiles(
  isAdminUser: boolean,
  onData: (items: PppoeProfile[]) => void
): Unsubscribe {
  if (!isAdminUser) {
    onData([]);
    return () => {};
  }
  const q = query(collection(db, 'pppoeProfiles'), limit(50));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as PppoeProfile);
      list.sort((a, b) => a.monthlyPrice - b.monthlyPrice);
      onData(list);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, 'pppoeProfiles')
  );
}

export function subscribeHotspotProfiles(
  isAdminUser: boolean,
  onData: (items: HotspotProfile[]) => void
): Unsubscribe {
  if (!isAdminUser) {
    onData([]);
    return () => {};
  }
  const q = query(collection(db, 'hotspotProfiles'), limit(50));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as HotspotProfile);
      list.sort((a, b) => a.price - b.price);
      onData(list);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, 'hotspotProfiles')
  );
}

export function subscribeMikrotikRouters(
  isAdminUser: boolean,
  onData: (items: MikrotikRouter[]) => void
): Unsubscribe {
  if (!isAdminUser) {
    onData([]);
    return () => {};
  }
  const q = query(collection(db, 'mikrotikRouters'), limit(30));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as MikrotikRouter);
      onData(list);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, 'mikrotikRouters')
  );
}

export function subscribeWaSettings(
  isAdminUser: boolean,
  onData: (settings: WaSettings) => void
): Unsubscribe {
  if (!isAdminUser) {
    onData(getDefaultWaSettings());
    return () => {};
  }
  const ref = doc(db, 'waSettings', 'main');
  return onSnapshot(
    ref,
    (snap) => {
      if (snap.exists()) {
        const defaults = getDefaultWaSettings();
        const data = snap.data() as Partial<WaSettings>;
        onData({
          ...defaults,
          ...data,
          tplPelangganBaru: data.tplPelangganBaru || defaults.tplPelangganBaru,
          tplResetAkun: data.tplResetAkun || defaults.tplResetAkun,
          tplTopUpSaldo: data.tplTopUpSaldo || defaults.tplTopUpSaldo,
          tplPerpanjangan: data.tplPerpanjangan || defaults.tplPerpanjangan,
          id: snap.id,
        } as WaSettings);
      } else {
        onData(getDefaultWaSettings());
      }
    },
    (error) => handleFirestoreError(error, OperationType.GET, 'waSettings/main')
  );
}

export function subscribeWaLogs(
  isAdminUser: boolean,
  onData: (items: WaMessageLog[]) => void
): Unsubscribe {
  if (!isAdminUser) {
    onData([]);
    return () => {};
  }
  const q = query(collection(db, 'waLogs'), limit(50));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as WaMessageLog);
      list.sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
      onData(list);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, 'waLogs')
  );
}

export function subscribeInventory(
  isAdminUser: boolean,
  onData: (items: InventoryItem[]) => void
): Unsubscribe {
  if (!isAdminUser) {
    onData([]);
    return () => {};
  }
  const q = query(collection(db, 'inventory'), limit(150));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as InventoryItem);
      list.sort((a, b) => a.sku.localeCompare(b.sku));
      onData(list);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, 'inventory')
  );
}

export function subscribeSystemSettings(
  isAdminUser: boolean,
  onData: (settings: SystemUpdateConfig) => void
): Unsubscribe {
  if (!isAdminUser) {
    onData(getDefaultSystemSettings());
    return () => {};
  }
  const ref = doc(db, 'systemSettings', 'main');
  return onSnapshot(
    ref,
    (snap) => {
      if (snap.exists()) {
        onData({ id: snap.id, ...snap.data() } as SystemUpdateConfig);
      } else {
        onData(getDefaultSystemSettings());
      }
    },
    (error) => handleFirestoreError(error, OperationType.GET, 'systemSettings/main')
  );
}

export function subscribeVoucherSettings(
  isAdminUser: boolean,
  onData: (settings: VoucherSettings) => void
): Unsubscribe {
  if (!isAdminUser) {
    onData(getDefaultVoucherSettings());
    return () => {};
  }
  const ref = doc(db, 'voucherSettings', 'main');
  return onSnapshot(
    ref,
    (snap) => {
      if (snap.exists()) {
        onData({
          ...getDefaultVoucherSettings(),
          ...snap.data(),
          id: snap.id,
        } as VoucherSettings);
      } else {
        onData(getDefaultVoucherSettings());
      }
    },
    (error) => handleFirestoreError(error, OperationType.GET, 'voucherSettings/main')
  );
}

// --- ACS Actions ---
export async function updateAcsDeviceCommand(
  deviceId: string,
  commandLabel: string,
  updates: Partial<Pick<AcsDevice, 'ssid' | 'status' | 'rxPowerDbm' | 'uptimeSeconds' | 'wifiClients'>>
): Promise<void> {
  if (!auth.currentUser) {
    localUpdateDevice(deviceId, sanitizeText(commandLabel, 80), {
      ...updates,
      ...(updates.ssid !== undefined ? { ssid: sanitizeText(updates.ssid, BLUEPRINT_LIMITS.ssidMax) } : {}),
    });
    return;
  }
  const path = `devices/${deviceId}`;
  try {
    const cleanUpdates: Record<string, unknown> = {
      lastCommand: sanitizeText(commandLabel, 80),
      updatedAt: serverTimestamp(),
    };
    if (updates.ssid !== undefined) {
      cleanUpdates.ssid = sanitizeText(updates.ssid, BLUEPRINT_LIMITS.ssidMax);
    }
    if (updates.status !== undefined) cleanUpdates.status = updates.status;
    if (updates.rxPowerDbm !== undefined) cleanUpdates.rxPowerDbm = updates.rxPowerDbm;
    if (updates.uptimeSeconds !== undefined) cleanUpdates.uptimeSeconds = updates.uptimeSeconds;
    if (updates.wifiClients !== undefined) cleanUpdates.wifiClients = updates.wifiClients;
    await updateDoc(doc(db, 'devices', deviceId), cleanUpdates);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// --- Kasir & Pembayaran Actions ---
export async function recordKasirPayment(params: {
  uid: string;
  cashierName: string;
  customer: Customer;
  paymentMethod: PaymentMethod;
  amount: number;
  category: string;
  description: string;
  pendingTransaction?: FinancialTransaction | null;
  linkedPppoe?: PppoeAccount | null;
  linkedDevice?: AcsDevice | null;
  linkedPartner?: MitraPartner | null;
  defaultProfileName?: string;
}): Promise<string> {
  const safeAmount = Math.max(1, Math.round(params.amount));
  const safeCategory = sanitizeText(params.category, 64);
  const safeDescription = sanitizeText(params.description, BLUEPRINT_LIMITS.descriptionMax);
  const safeCashier = sanitizeText(params.cashierName, 80);

  if (!auth.currentUser) {
    return localRecordKasirPayment({
      cashierName: safeCashier,
      customer: params.customer,
      paymentMethod: params.paymentMethod,
      amount: safeAmount,
      category: safeCategory,
      description: safeDescription,
      defaultProfileName: params.defaultProfileName,
    });
  }

  if (params.paymentMethod === 'Saldo Pelanggan') {
    const curBal = Math.max(0, Number(params.customer.balance || 0));
    if (curBal < safeAmount) {
      throw new Error(
        `Saldo pelanggan ${params.customer.fullName} tidak mencukupi (Saldo: Rp ${curBal.toLocaleString('id-ID')}, Tagihan: Rp ${safeAmount.toLocaleString('id-ID')}).`
      );
    }
  }

  const batch = writeBatch(db);
  const txId = params.pendingTransaction?.id || `tx_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
  const invoiceNumber = params.pendingTransaction?.invoiceNumber || generateInvoiceCode();

  if (params.pendingTransaction) {
    batch.update(doc(db, 'transactions', params.pendingTransaction.id), {
      amount: safeAmount,
      paymentMethod: params.paymentMethod,
      cashierName: safeCashier,
      description: safeDescription,
      status: 'lunas' as TransactionStatus,
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.set(doc(db, 'transactions', txId), {
      invoiceNumber,
      type: 'pemasukan',
      category: safeCategory,
      description: safeDescription,
      customerId: params.customer.id,
      customerName: sanitizeText(params.customer.fullName, BLUEPRINT_LIMITS.nameMax),
      amount: safeAmount,
      paymentMethod: params.paymentMethod,
      cashierName: safeCashier,
      status: 'lunas',
      portalUid: params.customer.portalUid || params.uid,
      ownerId: params.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  const custUpdate: Record<string, unknown> = {
    billingStatus: 'lunas' as BillingStatus,
    updatedAt: serverTimestamp(),
  };
  if (params.paymentMethod === 'Saldo Pelanggan') {
    custUpdate.balance = Math.max(0, Math.round((params.customer.balance || 0) - safeAmount));
  }
  batch.update(doc(db, 'customers', params.customer.id), custUpdate);

  // Auto-restore PPPoE account if isolated
  if (
    params.linkedPppoe &&
    (params.linkedPppoe.status === 'isolir' || params.linkedPppoe.profile === 'ISOLIR-POOL')
  ) {
    const restoredProfile =
      params.linkedPppoe.profile === 'ISOLIR-POOL'
        ? sanitizeText(params.defaultProfileName || '20M-Home', 64)
        : params.linkedPppoe.profile;
    batch.update(doc(db, 'pppoeAccounts', params.linkedPppoe.id), {
      status: 'offline' as PppoeStatus,
      profile: restoredProfile,
      uptime: '0m',
      rxRateMbps: 0,
      txRateMbps: 0,
      updatedAt: serverTimestamp(),
    });
  }

  // Auto-restore ACS ONT if LOS
  if (
    params.linkedDevice &&
    (params.linkedDevice.status !== 'online' || params.linkedDevice.rxPowerDbm <= -35)
  ) {
    batch.update(doc(db, 'devices', params.linkedDevice.id), {
      status: 'online',
      rxPowerDbm: params.linkedDevice.rxPowerDbm <= -35 ? -19.5 : params.linkedDevice.rxPowerDbm,
      uptimeSeconds: Math.max(60, params.linkedDevice.uptimeSeconds || 0),
      lastCommand: 'Aktivasi Lunas via Kasir',
      updatedAt: serverTimestamp(),
    });
  }

  // Credit linked Mitra partner commission when paying monthly bill
  if (
    params.linkedPartner &&
    params.linkedPartner.status === 'aktif' &&
    safeCategory === 'Tagihan Bulanan'
  ) {
    const commission = Math.round((safeAmount * (params.linkedPartner.revenueSharePct || 0)) / 100);
    if (commission > 0) {
      batch.update(doc(db, 'partners', params.linkedPartner.id), {
        walletBalance: (params.linkedPartner.walletBalance || 0) + commission,
        totalCommissionEarned: (params.linkedPartner.totalCommissionEarned || 0) + commission,
        updatedAt: serverTimestamp(),
      });
    }
  }

  try {
    await batch.commit();
    return invoiceNumber;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `transactions/${txId}`);
  }
}

export async function recordManualExpenseOrIncome(params: {
  uid: string;
  cashierName: string;
  type: 'pemasukan' | 'pengeluaran';
  category: string;
  description: string;
  amount: number;
  paymentMethod: PaymentMethod;
}): Promise<string> {
  if (!auth.currentUser) {
    return localRecordGeneralTx({
      cashierName: params.cashierName,
      type: params.type,
      category: sanitizeText(params.category, 64),
      description: sanitizeText(params.description, BLUEPRINT_LIMITS.descriptionMax),
      amount: params.amount,
      paymentMethod: params.paymentMethod,
    });
  }
  const txId = `tx_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
  const invoiceNumber = generateInvoiceCode();
  try {
    await setDoc(doc(db, 'transactions', txId), {
      invoiceNumber,
      type: params.type,
      category: sanitizeText(params.category, 64),
      description: sanitizeText(params.description, BLUEPRINT_LIMITS.descriptionMax),
      amount: Math.max(1, Math.round(params.amount)),
      paymentMethod: params.paymentMethod,
      cashierName: sanitizeText(params.cashierName, 80),
      status: 'lunas',
      ownerId: params.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return invoiceNumber;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `transactions/${txId}`);
  }
}

export async function settlePendingTransactionFromPortal(
  txId: string,
  customerId: string | undefined,
  paymentMethod: PaymentMethod
): Promise<void> {
  if (!auth.currentUser) {
    localSettlePortalTx(txId, customerId, paymentMethod);
    return;
  }
  let nextBalance: number | undefined;
  if (paymentMethod === 'Saldo Pelanggan' && customerId) {
    const [custSnap, txSnap] = await Promise.all([
      getDoc(doc(db, 'customers', customerId)),
      getDoc(doc(db, 'transactions', txId)),
    ]);
    const custData = custSnap.data() as Partial<Customer> | undefined;
    const txData = txSnap.data() as Partial<FinancialTransaction> | undefined;
    const curBal = Math.max(0, Number(custData?.balance || 0));
    const txAmt = Math.max(0, Number(txData?.amount || 0));
    if (curBal < txAmt) {
      throw new Error('Saldo pelanggan tidak mencukupi untuk melunasi tagihan ini.');
    }
    nextBalance = Math.max(0, Math.round(curBal - txAmt));
  }
  const batch = writeBatch(db);
  batch.update(doc(db, 'transactions', txId), {
    status: 'lunas',
    paymentMethod,
    updatedAt: serverTimestamp(),
  });
  if (customerId) {
    batch.update(doc(db, 'customers', customerId), {
      billingStatus: 'lunas',
      ...(typeof nextBalance === 'number' ? { balance: nextBalance } : {}),
      updatedAt: serverTimestamp(),
    });
  }
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `transactions/${txId}`);
  }
}

// --- Customer & Node & Partner & Sales Creation ---
export async function createNetworkNode(
  uid: string,
  node: Omit<NetworkNode, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const cleanCode = sanitizeText(node.code, BLUEPRINT_LIMITS.codeMax);
  const cleanName = sanitizeText(node.name, 100);
  const cleanArea = sanitizeText(node.area, BLUEPRINT_LIMITS.areaMax);
  const cleanParent = node.parentNodeId ? sanitizeText(node.parentNodeId, 128) : undefined;
  const cleanUplinkPort =
    cleanParent && node.uplinkPortLabel ? sanitizeText(node.uplinkPortLabel, 32) : undefined;
  const cleanRouterId =
    node.type === 'SERVER' && node.mikrotikRouterId
      ? sanitizeText(node.mikrotikRouterId, 128)
      : undefined;
  const cleanWaypoints = node.cableWaypoints ? sanitizeText(node.cableWaypoints, 2000) : undefined;
  const cleanSplitterMode = node.splitterMode || 'none';
  const cleanSplitterSpec =
    cleanSplitterMode !== 'none' && node.splitterSpec
      ? sanitizeText(node.splitterSpec, 24)
      : undefined;
  const cleanSecondaryRatio =
    cleanSplitterMode === 'dual_ratio' && node.secondaryRatioSpec
      ? sanitizeText(node.secondaryRatioSpec, 24)
      : undefined;
  const cleanSecondaryPlc =
    (cleanSplitterMode === 'ratio' || cleanSplitterMode === 'dual_ratio') &&
    node.secondaryPlcSpec &&
    node.secondaryPlcSpec !== 'none'
      ? sanitizeText(node.secondaryPlcSpec, 24)
      : undefined;
  const cleanBranch1Label =
    (cleanSplitterMode === 'ratio' || cleanSplitterMode === 'dual_ratio') && node.branch1Label
      ? sanitizeText(node.branch1Label, 48)
      : undefined;
  const cleanBranch2Label =
    cleanSplitterMode === 'dual_ratio' && node.branch2Label
      ? sanitizeText(node.branch2Label, 48)
      : undefined;
  const cleanBranch = node.parentPortBranch || 'auto';
  const cleanOltTx =
    typeof node.oltTxPowerDbm === 'number' && Number.isFinite(node.oltTxPowerDbm)
      ? Math.max(-10, Math.min(20, Number(node.oltTxPowerDbm.toFixed(2))))
      : undefined;
  const cleanOltPonPowers =
    node.type === 'OLT' && node.oltPonPowers
      ? sanitizeText(node.oltPonPowers, 1000) || undefined
      : undefined;
  const cleanSplice =
    typeof node.spliceCount === 'number' && Number.isFinite(node.spliceCount)
      ? Math.max(0, Math.min(20, Math.round(node.spliceCount)))
      : undefined;
  const lat = Math.max(-90, Math.min(90, Number(node.lat)));
  const lng = Math.max(-180, Math.min(180, Number(node.lng)));
  const capacityPorts = Math.max(0, Math.min(1024, Math.round(node.capacityPorts)));
  const usedPorts = Math.max(0, Math.min(1024, Math.round(node.usedPorts)));
  const coverageRadiusM = Math.max(0, Math.min(50000, Math.round(node.coverageRadiusM)));

  if (!auth.currentUser) {
    return localCreateNode({
      ...node,
      code: cleanCode,
      name: cleanName,
      area: cleanArea,
      lat,
      lng,
      capacityPorts,
      usedPorts,
      coverageRadiusM,
      parentNodeId: cleanParent,
      uplinkPortLabel: cleanUplinkPort,
      mikrotikRouterId: cleanRouterId,
      cableWaypoints: cleanWaypoints,
      splitterMode: cleanSplitterMode,
      splitterSpec: cleanSplitterSpec,
      secondaryRatioSpec: cleanSecondaryRatio,
      secondaryPlcSpec: cleanSecondaryPlc,
      branch1Label: cleanBranch1Label,
      branch2Label: cleanBranch2Label,
      parentPortBranch: cleanBranch,
      oltTxPowerDbm: cleanOltTx,
      oltPonPowers: cleanOltPonPowers,
      spliceCount: cleanSplice,
    });
  }
  const id = `node_${Date.now()}`;
  try {
    await setDoc(doc(db, 'nodes', id), {
      code: cleanCode,
      type: node.type,
      name: cleanName,
      lat,
      lng,
      ...(cleanParent ? { parentNodeId: cleanParent } : {}),
      ...(cleanUplinkPort ? { uplinkPortLabel: cleanUplinkPort } : {}),
      ...(cleanRouterId ? { mikrotikRouterId: cleanRouterId } : {}),
      ...(cleanWaypoints ? { cableWaypoints: cleanWaypoints } : {}),
      splitterMode: cleanSplitterMode,
      ...(cleanSplitterSpec ? { splitterSpec: cleanSplitterSpec } : {}),
      ...(cleanSecondaryRatio ? { secondaryRatioSpec: cleanSecondaryRatio } : {}),
      ...(cleanSecondaryPlc ? { secondaryPlcSpec: cleanSecondaryPlc } : {}),
      ...(cleanBranch1Label ? { branch1Label: cleanBranch1Label } : {}),
      ...(cleanBranch2Label ? { branch2Label: cleanBranch2Label } : {}),
      parentPortBranch: cleanBranch,
      ...(cleanOltTx !== undefined ? { oltTxPowerDbm: cleanOltTx } : {}),
      ...(cleanOltPonPowers ? { oltPonPowers: cleanOltPonPowers } : {}),
      ...(cleanSplice !== undefined ? { spliceCount: cleanSplice } : {}),
      capacityPorts,
      usedPorts,
      status: node.status,
      coverageRadiusM,
      area: cleanArea,
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `nodes/${id}`);
  }
  return id;
}

export async function updateNetworkNode(
  nodeId: string,
  updates: Omit<NetworkNode, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  const cleanCode = sanitizeText(updates.code, BLUEPRINT_LIMITS.codeMax);
  const cleanName = sanitizeText(updates.name, 100);
  const cleanArea = sanitizeText(updates.area, BLUEPRINT_LIMITS.areaMax);
  const cleanParent =
    updates.parentNodeId && updates.parentNodeId !== nodeId
      ? sanitizeText(updates.parentNodeId, 128)
      : undefined;
  const cleanUplinkPort =
    cleanParent && updates.uplinkPortLabel
      ? sanitizeText(updates.uplinkPortLabel, 32)
      : undefined;
  const cleanRouterId =
    updates.type === 'SERVER' && updates.mikrotikRouterId
      ? sanitizeText(updates.mikrotikRouterId, 128)
      : undefined;
  const cleanWaypoints =
    updates.cableWaypoints !== undefined
      ? sanitizeText(updates.cableWaypoints, 2000) || undefined
      : undefined;
  const cleanSplitterMode = updates.splitterMode || 'none';
  const cleanSplitterSpec =
    cleanSplitterMode !== 'none' && updates.splitterSpec
      ? sanitizeText(updates.splitterSpec, 24)
      : undefined;
  const cleanSecondaryRatio =
    cleanSplitterMode === 'dual_ratio' && updates.secondaryRatioSpec
      ? sanitizeText(updates.secondaryRatioSpec, 24)
      : undefined;
  const cleanSecondaryPlc =
    (cleanSplitterMode === 'ratio' || cleanSplitterMode === 'dual_ratio') &&
    updates.secondaryPlcSpec &&
    updates.secondaryPlcSpec !== 'none'
      ? sanitizeText(updates.secondaryPlcSpec, 24)
      : undefined;
  const cleanBranch1Label =
    (cleanSplitterMode === 'ratio' || cleanSplitterMode === 'dual_ratio') && updates.branch1Label
      ? sanitizeText(updates.branch1Label, 48)
      : undefined;
  const cleanBranch2Label =
    cleanSplitterMode === 'dual_ratio' && updates.branch2Label
      ? sanitizeText(updates.branch2Label, 48)
      : undefined;
  const cleanBranch = updates.parentPortBranch || 'auto';
  const cleanOltTx =
    typeof updates.oltTxPowerDbm === 'number' && Number.isFinite(updates.oltTxPowerDbm)
      ? Math.max(-10, Math.min(20, Number(updates.oltTxPowerDbm.toFixed(2))))
      : undefined;
  const cleanOltPonPowers =
    updates.type === 'OLT' && updates.oltPonPowers
      ? sanitizeText(updates.oltPonPowers, 1000) || undefined
      : undefined;
  const cleanSplice =
    typeof updates.spliceCount === 'number' && Number.isFinite(updates.spliceCount)
      ? Math.max(0, Math.min(20, Math.round(updates.spliceCount)))
      : undefined;
  const lat = Math.max(-90, Math.min(90, Number(updates.lat)));
  const lng = Math.max(-180, Math.min(180, Number(updates.lng)));
  const capacityPorts = Math.max(0, Math.min(1024, Math.round(updates.capacityPorts)));
  const usedPorts = Math.max(0, Math.min(1024, Math.round(updates.usedPorts)));
  const coverageRadiusM = Math.max(0, Math.min(50000, Math.round(updates.coverageRadiusM)));

  if (!auth.currentUser) {
    localUpdateNode(nodeId, {
      ...updates,
      code: cleanCode,
      name: cleanName,
      area: cleanArea,
      lat,
      lng,
      capacityPorts,
      usedPorts,
      coverageRadiusM,
      parentNodeId: cleanParent,
      uplinkPortLabel: cleanUplinkPort,
      mikrotikRouterId: cleanRouterId,
      cableWaypoints: cleanWaypoints,
      splitterMode: cleanSplitterMode,
      splitterSpec: cleanSplitterSpec,
      secondaryRatioSpec: cleanSecondaryRatio,
      secondaryPlcSpec: cleanSecondaryPlc,
      branch1Label: cleanBranch1Label,
      branch2Label: cleanBranch2Label,
      parentPortBranch: cleanBranch,
      oltTxPowerDbm: cleanOltTx,
      oltPonPowers: cleanOltPonPowers,
      spliceCount: cleanSplice,
    });
    return;
  }

  try {
    const payload: Record<string, unknown> = {
      code: cleanCode,
      type: updates.type,
      name: cleanName,
      lat,
      lng,
      parentNodeId: cleanParent || deleteField(),
      uplinkPortLabel: cleanUplinkPort || deleteField(),
      mikrotikRouterId: cleanRouterId || deleteField(),
      splitterMode: cleanSplitterMode,
      splitterSpec: cleanSplitterSpec || deleteField(),
      secondaryRatioSpec: cleanSecondaryRatio || deleteField(),
      secondaryPlcSpec: cleanSecondaryPlc || deleteField(),
      branch1Label: cleanBranch1Label || deleteField(),
      branch2Label: cleanBranch2Label || deleteField(),
      parentPortBranch: cleanBranch,
      oltTxPowerDbm: cleanOltTx !== undefined ? cleanOltTx : deleteField(),
      oltPonPowers: cleanOltPonPowers || deleteField(),
      spliceCount: cleanSplice !== undefined ? cleanSplice : deleteField(),
      capacityPorts,
      usedPorts,
      status: updates.status,
      coverageRadiusM,
      area: cleanArea,
      updatedAt: serverTimestamp(),
    };
    if (updates.cableWaypoints !== undefined) {
      payload.cableWaypoints = cleanWaypoints || deleteField();
    }
    await updateDoc(doc(db, 'nodes', nodeId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `nodes/${nodeId}`);
  }
}

export async function updateNodeCableWaypoints(
  nodeId: string,
  cableWaypoints: string
): Promise<void> {
  const cleanWaypoints = sanitizeText(cableWaypoints, 2000);
  if (!auth.currentUser) {
    localUpdateNodeCableWaypoints(nodeId, cleanWaypoints);
    return;
  }
  try {
    await updateDoc(doc(db, 'nodes', nodeId), {
      cableWaypoints: cleanWaypoints || deleteField(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `nodes/${nodeId}`);
  }
}

export async function deleteNetworkNode(
  nodeId: string,
  childNodes: NetworkNode[],
  linkedCustomers: Customer[]
): Promise<void> {
  if (!auth.currentUser) {
    localDeleteNode(nodeId);
    return;
  }

  const batch = writeBatch(db);
  batch.delete(doc(db, 'nodes', nodeId));
  for (const child of childNodes) {
    if (child.id !== nodeId && child.parentNodeId === nodeId) {
      batch.update(doc(db, 'nodes', child.id), {
        parentNodeId: deleteField(),
        cableWaypoints: deleteField(),
        updatedAt: serverTimestamp(),
      });
    }
  }
  for (const cust of linkedCustomers) {
    if (cust.odpId === nodeId) {
      batch.update(doc(db, 'customers', cust.id), {
        odpId: '',
        cableWaypoints: deleteField(),
        updatedAt: serverTimestamp(),
      });
    }
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `nodes/${nodeId}`);
  }
}

export async function updateCustomerTopologyLink(
  customerId: string,
  updates: {
    odpId: string;
    odpPortNumber?: number;
    lat?: number;
    lng?: number;
    cableWaypoints?: string;
    customerBranch?: PortBranchType;
    previousOdpNode?: NetworkNode | null;
    nextOdpNode?: NetworkNode | null;
  }
): Promise<void> {
  const cleanOdpId = sanitizeText(updates.odpId, 128);
  const validPort =
    cleanOdpId && typeof updates.odpPortNumber === 'number' && Number.isFinite(updates.odpPortNumber) && updates.odpPortNumber >= 1
      ? Math.min(1024, Math.round(updates.odpPortNumber))
      : undefined;
  const cleanWaypoints =
    updates.cableWaypoints !== undefined
      ? sanitizeText(updates.cableWaypoints, 2000)
      : undefined;
  const validLat =
    typeof updates.lat === 'number' && Number.isFinite(updates.lat)
      ? Math.max(-90, Math.min(90, updates.lat))
      : undefined;
  const validLng =
    typeof updates.lng === 'number' && Number.isFinite(updates.lng)
      ? Math.max(-180, Math.min(180, updates.lng))
      : undefined;

  if (!auth.currentUser) {
    localUpdateCustomerTopology(customerId, {
      odpId: cleanOdpId,
      odpPortNumber: validPort ?? (cleanOdpId ? undefined : 0),
      lat: validLat,
      lng: validLng,
      cableWaypoints: cleanWaypoints,
      customerBranch: updates.customerBranch,
    });
    return;
  }

  const payload: Record<string, unknown> = {
    odpId: cleanOdpId,
    updatedAt: serverTimestamp(),
  };
  if (validPort !== undefined) {
    payload.odpPortNumber = validPort;
  } else if (!cleanOdpId) {
    payload.odpPortNumber = deleteField();
  }
  if (validLat !== undefined) payload.lat = validLat;
  if (validLng !== undefined) payload.lng = validLng;
  if (cleanWaypoints !== undefined) {
    payload.cableWaypoints = cleanWaypoints || deleteField();
  }
  if (updates.customerBranch) {
    payload.customerBranch = updates.customerBranch;
  }

  const batch = writeBatch(db);
  batch.update(doc(db, 'customers', customerId), payload);

  const prevId = updates.previousOdpNode?.id || '';
  const nextId = updates.nextOdpNode?.id || cleanOdpId;
  if (prevId !== nextId) {
    if (updates.previousOdpNode && prevId) {
      batch.update(doc(db, 'nodes', prevId), {
        usedPorts: Math.max(0, (updates.previousOdpNode.usedPorts || 0) - 1),
        updatedAt: serverTimestamp(),
      });
    }
    if (updates.nextOdpNode && nextId) {
      batch.update(doc(db, 'nodes', nextId), {
        usedPorts: Math.min(
          Math.max(0, Math.min(1024, updates.nextOdpNode.capacityPorts || 1024)),
          Math.max(0, (updates.nextOdpNode.usedPorts || 0) + 1)
        ),
        updatedAt: serverTimestamp(),
      });
    }
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `customers/${customerId}`);
  }
}

export async function createPartner(
  uid: string,
  partner: Omit<MitraPartner, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  if (!auth.currentUser) {
    localCreatePartner({
      ...partner,
      code: sanitizeText(partner.code, 32),
      name: sanitizeText(partner.name, BLUEPRINT_LIMITS.nameMax),
      area: sanitizeText(partner.area, BLUEPRINT_LIMITS.areaMax),
    });
    return;
  }
  const id = `mitra_${Date.now()}`;
  try {
    await setDoc(doc(db, 'partners', id), {
      code: sanitizeText(partner.code, 32),
      name: sanitizeText(partner.name, BLUEPRINT_LIMITS.nameMax),
      area: sanitizeText(partner.area, BLUEPRINT_LIMITS.areaMax),
      type: partner.type,
      activeCustomers: partner.activeCustomers,
      revenueSharePct: partner.revenueSharePct,
      walletBalance: partner.walletBalance,
      totalCommissionEarned: partner.totalCommissionEarned,
      status: partner.status,
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `partners/${id}`);
  }
}

export async function updatePartner(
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
): Promise<void> {
  const cleanPayload: Partial<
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
  > = {
    ...(updates.code !== undefined ? { code: sanitizeText(updates.code.toUpperCase(), 32) } : {}),
    ...(updates.name !== undefined ? { name: sanitizeText(updates.name, BLUEPRINT_LIMITS.nameMax) } : {}),
    ...(updates.area !== undefined ? { area: sanitizeText(updates.area, BLUEPRINT_LIMITS.areaMax) } : {}),
    ...(updates.type !== undefined ? { type: updates.type } : {}),
    ...(updates.activeCustomers !== undefined
      ? { activeCustomers: Math.max(0, Math.round(Number(updates.activeCustomers) || 0)) }
      : {}),
    ...(updates.revenueSharePct !== undefined
      ? { revenueSharePct: Math.min(100, Math.max(0, Number(updates.revenueSharePct) || 0)) }
      : {}),
    ...(updates.walletBalance !== undefined
      ? { walletBalance: Math.max(0, Math.round(Number(updates.walletBalance) || 0)) }
      : {}),
    ...(updates.totalCommissionEarned !== undefined
      ? { totalCommissionEarned: Math.max(0, Math.round(Number(updates.totalCommissionEarned) || 0)) }
      : {}),
    ...(updates.status !== undefined ? { status: updates.status } : {}),
  };

  if (!auth.currentUser) {
    localUpdatePartner(partnerId, cleanPayload);
    return;
  }

  try {
    await updateDoc(doc(db, 'partners', partnerId), {
      ...cleanPayload,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `partners/${partnerId}`);
  }
}

export async function deletePartner(partnerId: string): Promise<void> {
  if (!auth.currentUser) {
    localDeletePartner(partnerId);
    return;
  }
  try {
    await deleteDoc(doc(db, 'partners', partnerId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `partners/${partnerId}`);
  }
}

export async function withdrawPartnerCommission(
  uid: string,
  cashierName: string,
  partner: MitraPartner,
  amount: number
): Promise<void> {
  if (!auth.currentUser) {
    localWithdrawPartner(cashierName, partner, amount);
    return;
  }
  const safeAmount = Math.min(partner.walletBalance, Math.max(1, Math.round(amount)));
  const txId = `tx_mitra_${Date.now()}`;
  const batch = writeBatch(db);
  batch.update(doc(db, 'partners', partner.id), {
    walletBalance: partner.walletBalance - safeAmount,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'transactions', txId), {
    invoiceNumber: generateInvoiceCode(),
    type: 'pengeluaran',
    category: 'Komisi Mitra',
    description: sanitizeText(`Pencairan komisi mitra ${partner.name} (${partner.code})`, 240),
    partnerId: partner.id,
    amount: safeAmount,
    paymentMethod: 'Transfer Bank',
    cashierName: sanitizeText(cashierName, 80),
    status: 'lunas',
    ownerId: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `partners/${partner.id}`);
  }
}

export async function createSalesLead(
  uid: string,
  lead: Omit<SalesLead, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  if (!auth.currentUser) {
    localCreateLead({
      ...lead,
      prospectName: sanitizeText(lead.prospectName, BLUEPRINT_LIMITS.nameMax),
      area: sanitizeText(lead.area, BLUEPRINT_LIMITS.areaMax),
      notes: sanitizeText(lead.notes, BLUEPRINT_LIMITS.notesMax),
    });
    return;
  }
  const id = `lead_${Date.now()}`;
  try {
    await setDoc(doc(db, 'salesLeads', id), {
      prospectName: sanitizeText(lead.prospectName, BLUEPRINT_LIMITS.nameMax),
      area: sanitizeText(lead.area, BLUEPRINT_LIMITS.areaMax),
      packageId: lead.packageId,
      packageName: sanitizeText(lead.packageName, 80),
      salesRepName: sanitizeText(lead.salesRepName, 80),
      stage: lead.stage,
      estimatedFee: lead.estimatedFee,
      commissionAmount: lead.commissionAmount,
      lat: lead.lat,
      lng: lead.lng,
      notes: sanitizeText(lead.notes, BLUEPRINT_LIMITS.notesMax),
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `salesLeads/${id}`);
  }
}

export async function updateSalesLeadStage(
  leadId: string,
  stage: SalesStage,
  notes: string
): Promise<void> {
  if (!auth.currentUser) {
    localUpdateLeadStage(leadId, stage, sanitizeText(notes, BLUEPRINT_LIMITS.notesMax));
    return;
  }
  try {
    await updateDoc(doc(db, 'salesLeads', leadId), {
      stage,
      notes: sanitizeText(notes, BLUEPRINT_LIMITS.notesMax),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `salesLeads/${leadId}`);
  }
}

export async function updateCustomerBillingStatus(
  customerId: string,
  billingStatus: BillingStatus
): Promise<void> {
  if (!auth.currentUser) {
    localUpdateCustomerBilling(customerId, billingStatus);
    return;
  }
  try {
    await updateDoc(doc(db, 'customers', customerId), {
      billingStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `customers/${customerId}`);
  }
}

export async function updateCustomerBillingConfig(
  customerId: string,
  updates: {
    packageId: string;
    packageName: string;
    monthlyFee: number;
    dueDay: number;
    billingStatus: BillingStatus;
  }
): Promise<void> {
  const clean = {
    packageId: sanitizeText(updates.packageId, 128),
    packageName: sanitizeText(updates.packageName, 80),
    monthlyFee: Math.max(0, Math.min(100000000, Math.round(updates.monthlyFee))),
    dueDay: Math.max(1, Math.min(31, Math.round(updates.dueDay))),
    billingStatus: updates.billingStatus,
  };
  if (!auth.currentUser) {
    localUpdateCustomerBillingConfig(customerId, clean);
    return;
  }
  try {
    await updateDoc(doc(db, 'customers', customerId), {
      ...clean,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `customers/${customerId}`);
  }
}

export async function batchUpdateCustomersBillingConfig(
  customerIds: string[],
  updates: {
    packageId?: string;
    packageName?: string;
    monthlyFee?: number;
    dueDay?: number;
    billingStatus?: BillingStatus;
  }
): Promise<number> {
  const uniqueIds = Array.from(new Set(customerIds.filter(Boolean)));
  if (uniqueIds.length === 0) return 0;

  const cleanPayload: Record<string, unknown> = {};
  if (updates.packageId !== undefined) {
    cleanPayload.packageId = sanitizeText(updates.packageId, 128);
  }
  if (updates.packageName !== undefined) {
    cleanPayload.packageName = sanitizeText(updates.packageName, 80);
  }
  if (typeof updates.monthlyFee === 'number') {
    cleanPayload.monthlyFee = Math.max(0, Math.min(100000000, Math.round(updates.monthlyFee)));
  }
  if (typeof updates.dueDay === 'number') {
    cleanPayload.dueDay = Math.max(1, Math.min(31, Math.round(updates.dueDay)));
  }
  if (updates.billingStatus !== undefined) {
    cleanPayload.billingStatus = updates.billingStatus;
  }
  if (Object.keys(cleanPayload).length === 0) return 0;

  if (!auth.currentUser) {
    return localBatchUpdateCustomersBillingConfig(uniqueIds, cleanPayload as {
      packageId?: string;
      packageName?: string;
      monthlyFee?: number;
      dueDay?: number;
      billingStatus?: BillingStatus;
    });
  }

  try {
    for (let i = 0; i < uniqueIds.length; i += 400) {
      const chunk = uniqueIds.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const cid of chunk) {
        batch.update(doc(db, 'customers', cid), {
          ...cleanPayload,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
    return uniqueIds.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'customers_batch_billing_config');
  }
}

export async function createBillingInvoice(params: {
  uid: string;
  cashierName: string;
  customer: Customer;
  amount: number;
  paymentMethod: PaymentMethod;
  description: string;
  status: TransactionStatus;
  preserveCustomerBillingStatus?: boolean;
}): Promise<string> {
  const safeDesc = sanitizeText(params.description, BLUEPRINT_LIMITS.descriptionMax);
  const safeCashier = sanitizeText(params.cashierName, 80);
  const safeAmount = Math.max(1000, Math.round(params.amount));
  if (!auth.currentUser) {
    return localCreateBillingInvoice({
      cashierName: safeCashier,
      customer: params.customer,
      amount: safeAmount,
      paymentMethod: params.paymentMethod,
      description: safeDesc,
      status: params.status,
      preserveCustomerBillingStatus: params.preserveCustomerBillingStatus,
    });
  }
  if (params.status === 'lunas' && params.paymentMethod === 'Saldo Pelanggan') {
    const curBal = Math.max(0, Number(params.customer.balance || 0));
    if (curBal < safeAmount) {
      throw new Error(
        `Saldo pelanggan ${params.customer.fullName} tidak mencukupi (Saldo: Rp ${curBal.toLocaleString('id-ID')}).`
      );
    }
  }
  const txId = `tx_bill_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
  const invoiceNumber = generateInvoiceCode();
  const batch = writeBatch(db);
  batch.set(doc(db, 'transactions', txId), {
    invoiceNumber,
    type: 'pemasukan',
    category: 'Tagihan Bulanan',
    description: safeDesc,
    customerId: params.customer.id,
    customerName: sanitizeText(params.customer.fullName, BLUEPRINT_LIMITS.nameMax),
    amount: safeAmount,
    paymentMethod: params.paymentMethod,
    cashierName: safeCashier,
    status: params.status,
    portalUid: params.customer.portalUid || params.uid,
    ownerId: params.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  if (!params.preserveCustomerBillingStatus) {
    if (params.status === 'lunas') {
      const custUpdate: Record<string, unknown> = {
        billingStatus: 'lunas' as BillingStatus,
        updatedAt: serverTimestamp(),
      };
      if (params.paymentMethod === 'Saldo Pelanggan') {
        custUpdate.balance = Math.max(0, Math.round((params.customer.balance || 0) - safeAmount));
      }
      batch.update(doc(db, 'customers', params.customer.id), custUpdate);
    } else if (params.status === 'pending' && params.customer.billingStatus === 'lunas') {
      batch.update(doc(db, 'customers', params.customer.id), {
        billingStatus: 'belum_bayar' as BillingStatus,
        updatedAt: serverTimestamp(),
      });
    }
  } else if (params.status === 'lunas' && params.paymentMethod === 'Saldo Pelanggan') {
    batch.update(doc(db, 'customers', params.customer.id), {
      balance: Math.max(0, Math.round((params.customer.balance || 0) - safeAmount)),
      updatedAt: serverTimestamp(),
    });
  }
  try {
    await batch.commit();
    return invoiceNumber;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `transactions/${txId}`);
  }
}

export type { GeneratedInvoiceItem } from './localStoreService';

export async function generateMonthlyInvoicesBatch(params: {
  uid: string;
  cashierName: string;
  customers: Customer[];
  existingTransactions: FinancialTransaction[];
  periodLabel: string;
  resetPaidToUnpaid: boolean;
  customerIds?: string[];
  prorataNewCustomers?: boolean;
  prorataBasis?: ProrataBasis;
  targetYear?: number;
  targetMonth?: number;
}): Promise<Array<{
  customerId: string;
  invoiceNumber: string;
  amount: number;
  description: string;
  periodLabel: string;
  isProrata: boolean;
}>> {
  const safePeriod = sanitizeText(params.periodLabel, 40) || 'Bulan Ini';
  const safeCashier = sanitizeText(params.cashierName, 80);
  const hasExplicitList = Array.isArray(params.customerIds);
  const selectedSet = hasExplicitList ? new Set(params.customerIds) : null;
  if (hasExplicitList && selectedSet && selectedSet.size === 0) {
    return [];
  }

  if (!auth.currentUser) {
    return localGenerateMonthlyInvoicesBatch({
      cashierName: safeCashier,
      periodLabel: safePeriod,
      resetPaidToUnpaid: params.resetPaidToUnpaid,
      customerIds: params.customerIds,
      prorataNewCustomers: params.prorataNewCustomers,
      prorataBasis: params.prorataBasis,
      targetYear: params.targetYear,
      targetMonth: params.targetMonth,
    });
  }

  const batch = writeBatch(db);
  let opCount = 0;
  const generatedItems: Array<{
    customerId: string;
    invoiceNumber: string;
    amount: number;
    description: string;
    periodLabel: string;
    isProrata: boolean;
  }> = [];
  const resetIds = new Set<string>();

  if (params.resetPaidToUnpaid) {
    for (const c of params.customers) {
      if (opCount >= 400) break;
      if (selectedSet && !selectedSet.has(c.id)) continue;
      if (c.billingStatus === 'lunas') {
        batch.update(doc(db, 'customers', c.id), {
          billingStatus: 'belum_bayar' as BillingStatus,
          updatedAt: serverTimestamp(),
        });
        resetIds.add(c.id);
        opCount += 1;
      }
    }
  }

  const pendingCustomerIds = new Set(
    params.existingTransactions
      .filter((t) => t.category === 'Tagihan Bulanan' && t.status === 'pending' && t.customerId)
      .map((t) => t.customerId as string)
  );

  const now = new Date();
  const refYear = params.targetYear ?? now.getFullYear();
  const refMonth = params.targetMonth ?? now.getMonth();

  const baseTs = Date.now();
  params.customers.forEach((c, idx) => {
    if (opCount >= 440) return;
    if (selectedSet && !selectedSet.has(c.id)) return;
    const isLunasSkipped = !selectedSet && !params.resetPaidToUnpaid && c.billingStatus === 'lunas';
    if (c.monthlyFee <= 0 || isLunasSkipped || pendingCustomerIds.has(c.id)) return;

    if (selectedSet && c.billingStatus === 'lunas' && !resetIds.has(c.id) && opCount < 438) {
      batch.update(doc(db, 'customers', c.id), {
        billingStatus: 'belum_bayar' as BillingStatus,
        updatedAt: serverTimestamp(),
      });
      resetIds.add(c.id);
      opCount += 1;
    }

    let finalAmount = Math.max(1000, Math.round(c.monthlyFee));
    let finalDesc = `Tagihan ${safePeriod} - ${c.fullName} (${c.packageName})`;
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
        finalDesc = `Tagihan Prorata ${prorata.calc.activeDays}/${prorata.calc.totalCycleDays} hr (${prorata.calc.periodText}) ${safePeriod} - ${c.fullName} (${c.packageName})`;
        isProrata = true;
      }
    }
    const invoiceNumber = generateInvoiceCode();
    const safeDesc = sanitizeText(finalDesc, BLUEPRINT_LIMITS.descriptionMax);
    const txId = `tx_bill_${baseTs}_${idx}`;
    batch.set(doc(db, 'transactions', txId), {
      invoiceNumber,
      type: 'pemasukan',
      category: 'Tagihan Bulanan',
      description: safeDesc,
      customerId: c.id,
      customerName: sanitizeText(c.fullName, BLUEPRINT_LIMITS.nameMax),
      amount: finalAmount,
      paymentMethod: 'QRIS' as PaymentMethod,
      cashierName: safeCashier,
      status: 'pending' as TransactionStatus,
      portalUid: c.portalUid || params.uid,
      ownerId: params.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    opCount += 1;
    generatedItems.push({
      customerId: c.id,
      invoiceNumber,
      amount: finalAmount,
      description: safeDesc,
      periodLabel: safePeriod,
      isProrata,
    });
  });

  if (opCount === 0) return [];
  try {
    await batch.commit();
    return generatedItems;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'transactions_monthly_batch');
  }
}

export async function updateInvoiceStatus(
  txId: string,
  status: TransactionStatus,
  customerId?: string,
  paymentMethod?: PaymentMethod,
  overrides?: { amount?: number; description?: string }
): Promise<void> {
  if (!auth.currentUser) {
    localUpdateInvoiceStatus(txId, status, customerId, paymentMethod, overrides);
    return;
  }
  let nextBalance: number | undefined;
  if (status === 'lunas' && paymentMethod === 'Saldo Pelanggan' && customerId) {
    const [custSnap, txSnap] = await Promise.all([
      getDoc(doc(db, 'customers', customerId)),
      getDoc(doc(db, 'transactions', txId)),
    ]);
    const custData = custSnap.data() as Partial<Customer> | undefined;
    const txData = txSnap.data() as Partial<FinancialTransaction> | undefined;
    const curBal = Math.max(0, Number(custData?.balance || 0));
    const finalAmt =
      typeof overrides?.amount === 'number' && overrides.amount >= 1000
        ? Math.round(overrides.amount)
        : Math.max(0, Number(txData?.amount || 0));
    if (curBal < finalAmt) {
      throw new Error(
        `Saldo pelanggan ${custData?.fullName || ''} tidak mencukupi (Saldo: Rp ${curBal.toLocaleString('id-ID')}).`
      );
    }
    nextBalance = Math.max(0, Math.round(curBal - finalAmt));
  }
  const batch = writeBatch(db);
  batch.update(doc(db, 'transactions', txId), {
    status,
    ...(paymentMethod ? { paymentMethod } : {}),
    ...(typeof overrides?.amount === 'number' && overrides.amount >= 1000
      ? { amount: Math.round(overrides.amount) }
      : {}),
    ...(overrides?.description
      ? { description: sanitizeText(overrides.description, BLUEPRINT_LIMITS.descriptionMax) }
      : {}),
    updatedAt: serverTimestamp(),
  });
  if (customerId && status === 'lunas') {
    batch.update(doc(db, 'customers', customerId), {
      billingStatus: 'lunas' as BillingStatus,
      ...(typeof nextBalance === 'number' ? { balance: nextBalance } : {}),
      updatedAt: serverTimestamp(),
    });
  }
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `transactions/${txId}`);
  }
}

export async function topUpCustomerBalance(params: {
  uid: string;
  customer: Customer;
  amount: number;
  paymentMethod: PaymentMethod;
  cashierName: string;
  description?: string;
}): Promise<{ invoiceNumber: string; newBalance: number }> {
  const safeAmount = Math.max(1000, Math.round(params.amount));
  const safeCashier = sanitizeText(params.cashierName || 'Admin', 80);
  const safeDesc = sanitizeText(
    params.description ||
      `Top-up Saldo Pelanggan - ${params.customer.fullName} (${params.customer.customerCode})`,
    BLUEPRINT_LIMITS.descriptionMax
  );
  if (!auth.currentUser) {
    return localTopUpCustomerBalance({
      customerId: params.customer.id,
      amount: safeAmount,
      paymentMethod: params.paymentMethod,
      cashierName: safeCashier,
      description: safeDesc,
    });
  }
  const newBalance = Math.max(0, Math.round((params.customer.balance || 0) + safeAmount));
  const txId = `tx_topup_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
  const invoiceNumber = generateInvoiceCode();
  const batch = writeBatch(db);
  batch.update(doc(db, 'customers', params.customer.id), {
    balance: newBalance,
    autoRenewFromBalance: params.customer.autoRenewFromBalance ?? true,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'transactions', txId), {
    invoiceNumber,
    type: 'pemasukan',
    category: 'Top-up Saldo',
    description: safeDesc,
    customerId: params.customer.id,
    customerName: sanitizeText(params.customer.fullName, BLUEPRINT_LIMITS.nameMax),
    amount: safeAmount,
    paymentMethod: params.paymentMethod,
    cashierName: safeCashier,
    status: 'lunas',
    portalUid: params.customer.portalUid || params.uid,
    ownerId: params.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  try {
    await batch.commit();
    return { invoiceNumber, newBalance };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `customers/${params.customer.id}`);
  }
}

export async function createHotspotCustomer(params: {
  uid: string;
  fullName: string;
  phone: string;
  address: string;
  rtRw: string;
  lat: number;
  lng: number;
  odpNode?: NetworkNode;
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
}): Promise<{ customerId: string; customerCode: string; portalPin: string }> {
  const cleanName = sanitizeText(params.fullName, BLUEPRINT_LIMITS.nameMax);
  const cleanPhone = sanitizeText(params.phone, BLUEPRINT_LIMITS.phoneMax);
  const cleanAddress = sanitizeText(params.address, BLUEPRINT_LIMITS.addressMax);
  const cleanRtRw = sanitizeText(params.rtRw || 'RT 01 / RW 05', 40);
  const cleanOdpId = params.odpNode ? sanitizeText(params.odpNode.id, 128) : '';
  const cleanHsUser = sanitizeText(params.hotspotUsername, 64);
  const cleanHsPass = sanitizeText(params.hotspotPassword, 64);
  const cleanHsProf = sanitizeText(params.hotspotProfileName, 80);
  const cleanRouterId = params.mikrotikRouterId ? sanitizeText(params.mikrotikRouterId, 128) : '';
  const cleanRouterName = params.mikrotikRouterName ? sanitizeText(params.mikrotikRouterName, 80) : '';
  const portalPin = sanitizeText(params.portalPin || '', 32) || generatePortalPin();
  const lat = Math.max(-90, Math.min(90, Number(params.lat)));
  const lng = Math.max(-180, Math.min(180, Number(params.lng)));
  const monthlyFee = Math.max(0, Math.min(100000000, Math.round(params.monthlyFee)));
  const dueDay = Math.max(1, Math.min(31, Math.round(params.dueDay || new Date().getDate())));
  const balance = Math.max(0, Math.round(params.balance || 0));
  const autoRenewFromBalance = params.autoRenewFromBalance !== false;
  const billingStatus: BillingStatus = params.billingStatus || 'belum_bayar';
  const validOdpPort =
    cleanOdpId && typeof params.odpPortNumber === 'number' && Number.isFinite(params.odpPortNumber)
      ? Math.max(1, Math.min(1024, Math.round(params.odpPortNumber)))
      : undefined;

  if (!auth.currentUser) {
    return localCreateHotspotCustomer({
      fullName: cleanName,
      phone: cleanPhone,
      address: cleanAddress,
      rtRw: cleanRtRw,
      lat,
      lng,
      odpId: cleanOdpId,
      odpPortNumber: validOdpPort,
      customerBranch: params.customerBranch,
      hotspotUsername: cleanHsUser,
      hotspotPassword: cleanHsPass,
      hotspotProfileName: cleanHsProf,
      monthlyFee,
      dueDay,
      balance,
      autoRenewFromBalance,
      billingStatus,
      mikrotikRouterId: cleanRouterId || undefined,
      mikrotikRouterName: cleanRouterName || undefined,
      portalPin,
    });
  }

  const tsNum = Date.now();
  const custId = `cust_hs_${tsNum}`;
  const customerCode = `HSR-${String(tsNum).slice(-4)}`;
  const batch = writeBatch(db);
  batch.set(doc(db, 'customers', custId), {
    customerCode,
    fullName: cleanName,
    phone: cleanPhone,
    address: cleanAddress,
    rtRw: cleanRtRw,
    lat,
    lng,
    odpId: cleanOdpId,
    ...(validOdpPort ? { odpPortNumber: validOdpPort } : {}),
    ...(params.customerBranch ? { customerBranch: params.customerBranch } : {}),
    packageId: `hs_pkg_${cleanHsProf.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
    packageName: cleanHsProf,
    monthlyFee,
    pppoeUser: cleanHsUser,
    serviceType: 'hotspot_rumahan',
    hotspotUsername: cleanHsUser,
    hotspotPassword: cleanHsPass,
    hotspotProfileName: cleanHsProf,
    balance,
    autoRenewFromBalance,
    billingStatus,
    dueDay,
    ...(cleanRouterId ? { mikrotikRouterId: cleanRouterId } : {}),
    ...(cleanRouterName ? { mikrotikRouterName: cleanRouterName } : {}),
    portalPin,
    ownerId: params.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  if (params.odpNode) {
    batch.update(doc(db, 'nodes', params.odpNode.id), {
      usedPorts: Math.min(
        Math.max(0, Math.min(1024, params.odpNode.capacityPorts || 1024)),
        Math.max(0, (params.odpNode.usedPorts || 0) + 1)
      ),
      updatedAt: serverTimestamp(),
    });
  }
  try {
    await batch.commit();
    return { customerId: custId, customerCode, portalPin };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `customers/${custId}`);
    return { customerId: custId, customerCode, portalPin };
  }
}

export async function updateHotspotCustomer(params: {
  customer: Customer;
  fullName: string;
  phone: string;
  address: string;
  rtRw: string;
  lat: number;
  lng: number;
  odpNode?: NetworkNode | null;
  previousOdpNode?: NetworkNode | null;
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
}): Promise<void> {
  const cleanName = sanitizeText(params.fullName, BLUEPRINT_LIMITS.nameMax);
  const cleanPhone = sanitizeText(params.phone, BLUEPRINT_LIMITS.phoneMax);
  const cleanAddress = sanitizeText(params.address, BLUEPRINT_LIMITS.addressMax);
  const cleanRtRw = sanitizeText(params.rtRw || 'RT 01 / RW 05', 40);
  const cleanOdpId = params.odpNode ? sanitizeText(params.odpNode.id, 128) : '';
  const cleanHsUser = sanitizeText(params.hotspotUsername, 64);
  const cleanHsPass = sanitizeText(params.hotspotPassword, 64);
  const cleanHsProf = sanitizeText(params.hotspotProfileName, 80);
  const cleanRouterId =
    params.mikrotikRouterId !== undefined ? sanitizeText(params.mikrotikRouterId, 128) : undefined;
  const cleanRouterName =
    params.mikrotikRouterName !== undefined ? sanitizeText(params.mikrotikRouterName, 80) : undefined;
  const lat = Math.max(-90, Math.min(90, Number(params.lat)));
  const lng = Math.max(-180, Math.min(180, Number(params.lng)));
  const monthlyFee = Math.max(0, Math.min(100000000, Math.round(params.monthlyFee)));
  const dueDay = Math.max(1, Math.min(31, Math.round(params.dueDay)));
  const validOdpPort =
    cleanOdpId && typeof params.odpPortNumber === 'number' && Number.isFinite(params.odpPortNumber) && params.odpPortNumber >= 1
      ? Math.min(1024, Math.round(params.odpPortNumber))
      : undefined;

  if (!auth.currentUser) {
    localUpdateHotspotCustomer({
      customerId: params.customer.id,
      fullName: cleanName,
      phone: cleanPhone,
      address: cleanAddress,
      rtRw: cleanRtRw,
      lat,
      lng,
      odpId: cleanOdpId,
      odpPortNumber: validOdpPort ?? 0,
      customerBranch: params.customerBranch,
      hotspotUsername: cleanHsUser,
      hotspotPassword: cleanHsPass,
      hotspotProfileName: cleanHsProf,
      monthlyFee,
      dueDay,
      balance: params.balance,
      autoRenewFromBalance: params.autoRenewFromBalance,
      billingStatus: params.billingStatus,
      mikrotikRouterId: cleanRouterId,
      mikrotikRouterName: cleanRouterName,
    });
    return;
  }

  const batch = writeBatch(db);
  const custUpdate: Record<string, unknown> = {
    fullName: cleanName,
    phone: cleanPhone,
    address: cleanAddress,
    rtRw: cleanRtRw,
    lat,
    lng,
    odpId: cleanOdpId,
    packageName: cleanHsProf,
    monthlyFee,
    dueDay,
    billingStatus: params.billingStatus,
    pppoeUser: cleanHsUser,
    serviceType: 'hotspot_rumahan',
    hotspotUsername: cleanHsUser,
    hotspotPassword: cleanHsPass,
    hotspotProfileName: cleanHsProf,
    ...(typeof params.balance === 'number'
      ? { balance: Math.max(0, Math.round(params.balance)) }
      : {}),
    ...(typeof params.autoRenewFromBalance === 'boolean'
      ? { autoRenewFromBalance: params.autoRenewFromBalance }
      : {}),
    updatedAt: serverTimestamp(),
  };
  if (validOdpPort !== undefined) {
    custUpdate.odpPortNumber = validOdpPort;
  } else {
    custUpdate.odpPortNumber = deleteField();
  }
  if (cleanRouterId !== undefined) {
    if (cleanRouterId) {
      custUpdate.mikrotikRouterId = cleanRouterId;
      custUpdate.mikrotikRouterName = cleanRouterName || '';
    } else {
      custUpdate.mikrotikRouterId = deleteField();
      custUpdate.mikrotikRouterName = deleteField();
    }
  }
  if (cleanOdpId && params.customerBranch) {
    custUpdate.customerBranch = params.customerBranch;
  } else if (!cleanOdpId) {
    custUpdate.customerBranch = deleteField();
  }
  batch.update(doc(db, 'customers', params.customer.id), custUpdate);

  const prevOdpId = params.customer.odpId || '';
  if (params.odpNode && params.odpNode.id !== prevOdpId) {
    batch.update(doc(db, 'nodes', params.odpNode.id), {
      usedPorts: Math.min(
        Math.max(0, Math.min(1024, params.odpNode.capacityPorts || 1024)),
        Math.max(0, (params.odpNode.usedPorts || 0) + 1)
      ),
      updatedAt: serverTimestamp(),
    });
  }
  if (params.previousOdpNode && prevOdpId && prevOdpId !== cleanOdpId) {
    batch.update(doc(db, 'nodes', params.previousOdpNode.id), {
      usedPorts: Math.max(0, (params.previousOdpNode.usedPorts || 0) - 1),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `customers/${params.customer.id}`);
  }
}

export async function createSupportTicket(params: {
  uid: string;
  customer: Customer;
  subject: string;
  category: TicketCategory;
  priority: 'normal' | 'tinggi';
}): Promise<void> {
  if (!auth.currentUser) {
    localCreateTicket({
      customer: params.customer,
      subject: sanitizeText(params.subject, BLUEPRINT_LIMITS.subjectMax),
      category: params.category,
      priority: params.priority,
    });
    return;
  }
  const id = `tkt_${Date.now()}`;
  try {
    await setDoc(doc(db, 'tickets', id), {
      customerId: params.customer.id,
      customerName: sanitizeText(params.customer.fullName, BLUEPRINT_LIMITS.nameMax),
      subject: sanitizeText(params.subject, BLUEPRINT_LIMITS.subjectMax),
      category: params.category,
      priority: params.priority,
      status: 'terbuka',
      portalUid: params.customer.portalUid || params.uid,
      ownerId: params.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `tickets/${id}`);
  }
}

export async function updateTicketStatus(
  ticketId: string,
  status: 'terbuka' | 'diproses' | 'selesai'
): Promise<void> {
  try {
    await updateDoc(doc(db, 'tickets', ticketId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `tickets/${ticketId}`);
  }
}

export async function createCustomerAndOnt(params: {
  uid: string;
  fullName: string;
  phone: string;
  address: string;
  rtRw: string;
  lat: number;
  lng: number;
  odpId: string;
  odpPortNumber?: number;
  odpNode?: NetworkNode;
  customerBranch?: PortBranchType;
  pkg: InternetPackage;
  pppoeProfile?: string;
  username?: string;
  password?: string;
  mikrotikRouterId?: string;
  mikrotikRouterName?: string;
  portalPin?: string;
}): Promise<{
  customerId: string;
  customerCode: string;
  pppoeUser: string;
  pppoePassword: string;
  portalPin: string;
}> {
  const cleanName = sanitizeText(params.fullName, BLUEPRINT_LIMITS.nameMax);
  const cleanPhone = sanitizeText(params.phone, BLUEPRINT_LIMITS.phoneMax);
  const cleanAddress = sanitizeText(params.address, BLUEPRINT_LIMITS.addressMax);
  const cleanRtRw = sanitizeText(params.rtRw || 'RT 01 / RW 05', 40);
  const cleanOdpId = sanitizeText(params.odpNode?.id || params.odpId || '', 128);
  const validOdpPort =
    cleanOdpId && typeof params.odpPortNumber === 'number' && Number.isFinite(params.odpPortNumber) && params.odpPortNumber >= 1
      ? Math.min(1024, Math.round(params.odpPortNumber))
      : undefined;
  const lat = Math.max(-90, Math.min(90, Number(params.lat)));
  const lng = Math.max(-180, Math.min(180, Number(params.lng)));
  const cleanProfile = sanitizeText(params.pppoeProfile || `${params.pkg.speedMbps}M-Home`, 64);
  const cleanRouterId = params.mikrotikRouterId ? sanitizeText(params.mikrotikRouterId, 128) : '';
  const cleanRouterName = params.mikrotikRouterName ? sanitizeText(params.mikrotikRouterName, 80) : '';
  const portalPin = sanitizeText(params.portalPin || '', 32) || generatePortalPin();

  if (!auth.currentUser) {
    return localCreateCustomerAndOnt({
      fullName: cleanName,
      phone: cleanPhone,
      address: cleanAddress,
      rtRw: cleanRtRw,
      lat,
      lng,
      odpId: cleanOdpId,
      odpPortNumber: validOdpPort,
      customerBranch: params.customerBranch,
      pkg: params.pkg,
      pppoeProfile: cleanProfile,
      username: params.username,
      password: params.password,
      mikrotikRouterId: cleanRouterId || undefined,
      mikrotikRouterName: cleanRouterName || undefined,
      portalPin,
    });
  }
  const ts = Date.now();
  const custId = `cust_${ts}`;
  const devId = `dev_${ts}`;
  const pppoeId = `pppoe_${ts}`;
  const codeSuffix = String(ts).slice(-4);
  const customerCode = `PLG-${codeSuffix}`;
  const pppoe = sanitizeText(params.username?.trim() || `user_${codeSuffix}@iqomedia.id`, 64);
  const pppoePass = sanitizeText(params.password?.trim() || `net#${codeSuffix}`, 64);
  const ipAddress = `10.10.24.${Math.floor(10 + Math.random() * 200)}`;
  const macAddress = `48:8D:36:12:${codeSuffix.slice(0, 2)}:${codeSuffix.slice(2)}`;

  const batch = writeBatch(db);
  batch.set(doc(db, 'customers', custId), {
    customerCode,
    fullName: cleanName,
    phone: cleanPhone,
    address: cleanAddress,
    rtRw: cleanRtRw,
    lat,
    lng,
    odpId: cleanOdpId,
    ...(validOdpPort ? { odpPortNumber: validOdpPort } : {}),
    ...(params.customerBranch ? { customerBranch: params.customerBranch } : {}),
    packageId: sanitizeText(params.pkg.id, 128),
    packageName: sanitizeText(params.pkg.name, 80),
    monthlyFee: Math.max(0, Math.min(100000000, Math.round(params.pkg.monthlyPrice))),
    pppoeUser: pppoe,
    billingStatus: 'belum_bayar',
    dueDay: Math.max(1, Math.min(31, new Date().getDate())),
    ...(cleanRouterId ? { mikrotikRouterId: cleanRouterId } : {}),
    ...(cleanRouterName ? { mikrotikRouterName: cleanRouterName } : {}),
    portalPin,
    ownerId: params.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'devices', devId), {
    serialNumber: `ZTEGC${codeSuffix}A9`,
    model: 'F609 v5.3',
    manufacturer: 'ZTE',
    customerId: custId,
    customerName: cleanName,
    pppoeUser: pppoe,
    ipAddress,
    macAddress,
    rxPowerDbm: -19.4,
    txPowerDbm: 2.3,
    temperatureC: 44,
    uptimeSeconds: 3600,
    ssid: sanitizeText(`IQOMEDIA_${cleanName.split(' ')[0] || 'Home'}`, 64),
    wifiClients: 2,
    firmwareVersion: 'V5.3.0P2T6',
    status: 'online',
    lastCommand: 'Provision Awal TR-069',
    ownerId: params.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'pppoeAccounts', pppoeId), {
    username: pppoe,
    password: pppoePass,
    profile: cleanProfile,
    customerId: custId,
    customerName: cleanName,
    ipAddress,
    callerId: macAddress,
    uptime: '0m',
    rxRateMbps: 0,
    txRateMbps: 0,
    status: 'offline' as PppoeStatus,
    ...(cleanRouterId ? { mikrotikRouterId: cleanRouterId } : {}),
    ...(cleanRouterName ? { mikrotikRouterName: cleanRouterName } : {}),
    ownerId: params.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  if (params.odpNode && cleanOdpId) {
    batch.update(doc(db, 'nodes', params.odpNode.id), {
      usedPorts: Math.min(
        Math.max(0, Math.min(1024, params.odpNode.capacityPorts || 1024)),
        Math.max(0, (params.odpNode.usedPorts || 0) + 1)
      ),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
    return { customerId: custId, customerCode, pppoeUser: pppoe, pppoePassword: pppoePass, portalPin };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `customers/${custId}`);
    return { customerId: custId, customerCode, pppoeUser: pppoe, pppoePassword: pppoePass, portalPin };
  }
}

export async function deleteCustomerCascade(
  customer: Customer,
  pppoeAccounts: PppoeAccount[],
  devices: AcsDevice[],
  nodes?: NetworkNode[]
): Promise<{ deletedPppoe: number; deletedDevices: number }> {
  const custUserLower = (customer.pppoeUser || '').trim().toLowerCase();
  const linkedPppoe = pppoeAccounts.filter(
    (p) =>
      p.customerId === customer.id ||
      p.customerId === customer.customerCode ||
      (custUserLower && p.username.trim().toLowerCase() === custUserLower)
  );
  const linkedDevices = devices.filter(
    (d) =>
      d.customerId === customer.id ||
      d.customerId === customer.customerCode ||
      (custUserLower && d.pppoeUser.trim().toLowerCase() === custUserLower)
  );

  if (!auth.currentUser) {
    return localDeleteCustomerCascade(customer.id);
  }

  const batch = writeBatch(db);
  batch.delete(doc(db, 'customers', customer.id));
  for (const acc of linkedPppoe) {
    batch.delete(doc(db, 'pppoeAccounts', acc.id));
  }
  for (const dev of linkedDevices) {
    batch.delete(doc(db, 'devices', dev.id));
  }

  // Free 1 port on linked ODP node when deleting customer
  const linkedOdp =
    customer.odpId && nodes ? nodes.find((n) => n.id === customer.odpId) : undefined;
  if (linkedOdp) {
    batch.update(doc(db, 'nodes', linkedOdp.id), {
      usedPorts: Math.max(0, (linkedOdp.usedPorts || 0) - 1),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
    return {
      deletedPppoe: linkedPppoe.length,
      deletedDevices: linkedDevices.length,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `customers/${customer.id}`);
  }
}

export async function deletePppoeAccountOnly(
  account: PppoeAccount,
  devices: AcsDevice[]
): Promise<{ deletedDevices: number }> {
  const userLower = (account.username || '').trim().toLowerCase();
  const linkedDevices = devices.filter(
    (d) =>
      d.customerId === account.id ||
      (userLower && (d.pppoeUser || '').trim().toLowerCase() === userLower)
  );

  if (!auth.currentUser) {
    return localDeletePppoeAccount(account.id);
  }

  const batch = writeBatch(db);
  batch.delete(doc(db, 'pppoeAccounts', account.id));
  for (const dev of linkedDevices) {
    batch.delete(doc(db, 'devices', dev.id));
  }

  try {
    await batch.commit();
    return { deletedDevices: linkedDevices.length };
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `pppoeAccounts/${account.id}`);
  }
}

export async function resetCustomerAccount(params: {
  customer: Customer;
  linkedPppoe?: PppoeAccount | null;
  linkedDevice?: AcsDevice | null;
  defaultProfileName?: string;
  newPppoePassword?: string;
  newPortalPin?: string;
  resetPppoeSession: boolean;
  resetPortalBinding: boolean;
  resetBillingToUnpaid: boolean;
  resetOnt: boolean;
}): Promise<{ portalPin: string }> {
  const cleanPass = sanitizeText(params.newPppoePassword || 'iqomedia123', 64) || 'iqomedia123';
  const nextPortalPin =
    sanitizeText(params.newPortalPin || '', 32) ||
    sanitizeText(params.customer.portalPin || '', 32) ||
    generatePortalPin();

  if (!auth.currentUser) {
    return localResetCustomerAccount({
      customerId: params.customer.id,
      defaultProfileName: params.defaultProfileName,
      newPppoePassword: cleanPass,
      newPortalPin: nextPortalPin,
      resetPppoeSession: params.resetPppoeSession,
      resetPortalBinding: params.resetPortalBinding,
      resetBillingToUnpaid: params.resetBillingToUnpaid,
      resetOnt: params.resetOnt,
    });
  }

  const batch = writeBatch(db);
  const customerUpdate: Record<string, unknown> = {
    portalPin: nextPortalPin,
    updatedAt: serverTimestamp(),
  };
  if (params.resetBillingToUnpaid) {
    customerUpdate.billingStatus = 'belum_bayar' as BillingStatus;
  }
  if (params.resetPortalBinding) {
    customerUpdate.portalUid = deleteField();
  }
  batch.update(doc(db, 'customers', params.customer.id), customerUpdate);

  if (params.resetPppoeSession && params.linkedPppoe) {
    const keepIsolir = !params.resetBillingToUnpaid && params.customer.billingStatus === 'isolir';
    const nextProfile =
      params.linkedPppoe.profile === 'ISOLIR-POOL' && params.defaultProfileName
        ? sanitizeText(params.defaultProfileName, 64)
        : params.linkedPppoe.profile;
    batch.update(doc(db, 'pppoeAccounts', params.linkedPppoe.id), {
      password: cleanPass,
      callerId: '00:00:00:00:00:00',
      uptime: '0d 00h 00m',
      rxRateMbps: 0,
      txRateMbps: 0,
      profile: nextProfile,
      status: keepIsolir ? 'isolir' : 'offline',
      updatedAt: serverTimestamp(),
    });
  }

  if (params.linkedDevice && (params.resetPortalBinding || params.resetOnt)) {
    const keepLos = !params.resetBillingToUnpaid && params.customer.billingStatus === 'isolir';
    const devUpdate: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (params.resetPortalBinding) {
      devUpdate.portalUid = deleteField();
    }
    if (params.resetOnt) {
      devUpdate.uptimeSeconds = 0;
      devUpdate.wifiClients = 0;
      devUpdate.status = keepLos ? 'los' : 'online';
      devUpdate.lastCommand = 'Reset Akun & Reboot ONT';
    }
    batch.update(doc(db, 'devices', params.linkedDevice.id), devUpdate);
  }

  try {
    await batch.commit();
    return { portalPin: nextPortalPin };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `customers/${params.customer.id}`);
    return { portalPin: nextPortalPin };
  }
}

export async function requestCustomerPortalPinReset(
  customer: Customer,
  overridePin?: string
): Promise<{ portalPin: string }> {
  const nextPin = sanitizeText(overridePin || '', 32) || generatePortalPin();
  if (!auth.currentUser) {
    const res = localRequestPortalPinReset(customer.id, nextPin);
    return { portalPin: res?.portalPin || nextPin };
  }
  try {
    await updateDoc(doc(db, 'customers', customer.id), {
      portalPin: nextPin,
      updatedAt: serverTimestamp(),
    });
    return { portalPin: nextPin };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `customers/${customer.id}`);
    return { portalPin: nextPin };
  }
}

export async function updateCustomerProfileFull(params: {
  customer: Customer;
  fullName: string;
  phone: string;
  address: string;
  rtRw: string;
  lat: number;
  lng: number;
  odpNode?: NetworkNode | null;
  previousOdpNode?: NetworkNode | null;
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
  linkedPppoe?: PppoeAccount | null;
  linkedDevice?: AcsDevice | null;
}): Promise<void> {
  const cleanName = sanitizeText(params.fullName, BLUEPRINT_LIMITS.nameMax);
  const cleanPhone = sanitizeText(params.phone, BLUEPRINT_LIMITS.phoneMax);
  const cleanAddress = sanitizeText(params.address, BLUEPRINT_LIMITS.addressMax);
  const cleanRtRw = sanitizeText(params.rtRw || 'RT 01 / RW 05', 40);
  const cleanOdpId = params.odpNode ? sanitizeText(params.odpNode.id, 128) : '';
  const validOdpPort =
    cleanOdpId && typeof params.odpPortNumber === 'number' && Number.isFinite(params.odpPortNumber) && params.odpPortNumber >= 1
      ? Math.min(1024, Math.round(params.odpPortNumber))
      : undefined;
  const cleanPkgId = sanitizeText(params.packageId || params.customer.packageId, 128);
  const cleanPkgName = sanitizeText(params.packageName || params.customer.packageName, 80);
  const cleanPppoeUser = sanitizeText(params.pppoeUser || params.customer.pppoeUser, 64);
  const cleanPppoePass = params.pppoePassword ? sanitizeText(params.pppoePassword, 64) : undefined;
  const cleanPppoeProfile = params.pppoeProfile ? sanitizeText(params.pppoeProfile, 64) : undefined;
  const cleanIpAddress = params.ipAddress ? sanitizeText(params.ipAddress, 45) : undefined;
  const cleanRouterId =
    params.mikrotikRouterId !== undefined ? sanitizeText(params.mikrotikRouterId, 128) : undefined;
  const cleanRouterName =
    params.mikrotikRouterName !== undefined ? sanitizeText(params.mikrotikRouterName, 80) : undefined;
  const lat = Math.max(-90, Math.min(90, Number(params.lat)));
  const lng = Math.max(-180, Math.min(180, Number(params.lng)));
  const monthlyFee = Math.max(0, Math.min(100000000, Math.round(params.monthlyFee)));
  const dueDay = Math.max(1, Math.min(31, Math.round(params.dueDay)));

  if (!auth.currentUser) {
    localUpdateCustomerProfileFull({
      customerId: params.customer.id,
      fullName: cleanName,
      phone: cleanPhone,
      address: cleanAddress,
      rtRw: cleanRtRw,
      lat,
      lng,
      odpId: cleanOdpId,
      odpPortNumber: validOdpPort ?? 0,
      customerBranch: params.customerBranch,
      packageId: cleanPkgId,
      packageName: cleanPkgName,
      monthlyFee,
      dueDay,
      billingStatus: params.billingStatus,
      pppoeUser: cleanPppoeUser,
      pppoePassword: cleanPppoePass,
      pppoeProfile: cleanPppoeProfile,
      ipAddress: cleanIpAddress,
      mikrotikRouterId: cleanRouterId,
      mikrotikRouterName: cleanRouterName,
    });
    return;
  }

  const batch = writeBatch(db);
  const customerUpdate: Record<string, unknown> = {
    fullName: cleanName,
    phone: cleanPhone,
    address: cleanAddress,
    rtRw: cleanRtRw,
    lat,
    lng,
    odpId: cleanOdpId,
    packageId: cleanPkgId,
    packageName: cleanPkgName,
    monthlyFee,
    dueDay,
    billingStatus: params.billingStatus,
    pppoeUser: cleanPppoeUser,
    ...(params.customer.serviceType === 'hotspot_rumahan'
      ? {
          hotspotUsername: cleanPppoeUser,
          ...(cleanPppoePass ? { hotspotPassword: cleanPppoePass } : {}),
        }
      : {}),
    updatedAt: serverTimestamp(),
  };
  if (validOdpPort !== undefined) {
    customerUpdate.odpPortNumber = validOdpPort;
  } else {
    customerUpdate.odpPortNumber = deleteField();
  }
  if (cleanRouterId !== undefined) {
    if (cleanRouterId) {
      customerUpdate.mikrotikRouterId = cleanRouterId;
      customerUpdate.mikrotikRouterName = cleanRouterName || '';
    } else {
      customerUpdate.mikrotikRouterId = deleteField();
      customerUpdate.mikrotikRouterName = deleteField();
    }
  }
  if (cleanOdpId && params.customerBranch) {
    customerUpdate.customerBranch = params.customerBranch;
  } else if (!cleanOdpId) {
    customerUpdate.customerBranch = deleteField();
  }
  batch.update(doc(db, 'customers', params.customer.id), customerUpdate);

  const prevOdpId = params.customer.odpId || '';
  if (params.odpNode && params.odpNode.id !== prevOdpId) {
    batch.update(doc(db, 'nodes', params.odpNode.id), {
      usedPorts: Math.min(
        Math.max(0, Math.min(1024, params.odpNode.capacityPorts || 1024)),
        Math.max(0, (params.odpNode.usedPorts || 0) + 1)
      ),
      updatedAt: serverTimestamp(),
    });
  }
  if (params.previousOdpNode && prevOdpId && prevOdpId !== cleanOdpId) {
    batch.update(doc(db, 'nodes', params.previousOdpNode.id), {
      usedPorts: Math.max(0, (params.previousOdpNode.usedPorts || 0) - 1),
      updatedAt: serverTimestamp(),
    });
  }

  if (params.linkedPppoe) {
    const nextStatus: PppoeStatus =
      params.billingStatus === 'isolir'
        ? 'isolir'
        : params.linkedPppoe.status === 'isolir'
          ? 'aktif'
          : params.linkedPppoe.status;
    const pppUpdate: Record<string, unknown> = {
      customerName: cleanName,
      username: cleanPppoeUser,
      status: nextStatus,
      updatedAt: serverTimestamp(),
    };
    if (cleanIpAddress) {
      pppUpdate.ipAddress = cleanIpAddress;
    }
    if (cleanRouterId !== undefined) {
      if (cleanRouterId) {
        pppUpdate.mikrotikRouterId = cleanRouterId;
        pppUpdate.mikrotikRouterName = cleanRouterName || '';
      } else {
        pppUpdate.mikrotikRouterId = deleteField();
        pppUpdate.mikrotikRouterName = deleteField();
      }
    }
    if (cleanPppoePass) pppUpdate.password = cleanPppoePass;
    if (params.billingStatus === 'isolir') {
      pppUpdate.profile = 'ISOLIR-POOL';
    } else if (cleanPppoeProfile) {
      pppUpdate.profile = cleanPppoeProfile;
    }
    batch.update(doc(db, 'pppoeAccounts', params.linkedPppoe.id), pppUpdate);
  }

  if (params.linkedDevice) {
    const devUpdate: Record<string, unknown> = {
      customerName: cleanName,
      pppoeUser: cleanPppoeUser,
      ...(cleanIpAddress ? { ipAddress: cleanIpAddress } : {}),
      updatedAt: serverTimestamp(),
    };
    if (params.billingStatus === 'isolir') {
      devUpdate.status = 'los';
      devUpdate.rxPowerDbm = -40.0;
      devUpdate.uptimeSeconds = 0;
      devUpdate.lastCommand = 'Isolir via Edit Pelanggan';
    } else if (params.customer.billingStatus === 'isolir' && params.billingStatus === 'lunas') {
      devUpdate.status = 'online';
      devUpdate.rxPowerDbm = params.linkedDevice.rxPowerDbm <= -35 ? -19.5 : params.linkedDevice.rxPowerDbm;
      devUpdate.uptimeSeconds = Math.max(60, params.linkedDevice.uptimeSeconds || 0);
      devUpdate.lastCommand = 'Aktivasi via Edit Pelanggan';
    }
    batch.update(doc(db, 'devices', params.linkedDevice.id), devUpdate);
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `customers/${params.customer.id}`);
  }
}

// --- Pengaturan Website Depan ---
export async function updateWebsiteConfig(
  uid: string,
  config: Omit<WebsiteConfig, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  const sanitized = {
    brandName: sanitizeText(config.brandName, 60),
    heroTitle: sanitizeText(config.heroTitle, 140),
    heroSubtitle: sanitizeText(config.heroSubtitle, 280),
    promoBanner: sanitizeText(config.promoBanner, 160),
    whatsappNumber: sanitizeText(config.whatsappNumber, BLUEPRINT_LIMITS.phoneMax),
    officeAddress: sanitizeText(config.officeAddress, 200),
    coverageArea: sanitizeText(config.coverageArea, 120),
    showPackages: Boolean(config.showPackages),
    showHotspotPromo: Boolean(config.showHotspotPromo),
    showLeadForm: Boolean(config.showLeadForm),
  };
  if (!auth.currentUser) {
    localUpdateWebsiteConfig(sanitized);
    return;
  }
  const ref = doc(db, 'websiteSettings', 'main');
  try {
    const existingSnap = await getDoc(ref);
    if (existingSnap.exists()) {
      await updateDoc(ref, {
        ...sanitized,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ...sanitized,
        ownerId: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'websiteSettings/main');
  }
}

// --- PPPoE Management ---
export async function createPppoeAccount(
  uid: string,
  account: Omit<PppoeAccount, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  const sanitized = {
    ...account,
    username: sanitizeText(account.username, 64),
    password: sanitizeText(account.password, 64),
    profile: sanitizeText(account.profile, 64),
    customerName: sanitizeText(account.customerName, BLUEPRINT_LIMITS.nameMax),
    ipAddress: sanitizeText(account.ipAddress, 45),
    callerId: sanitizeText(account.callerId, 32),
    uptime: sanitizeText(account.uptime, 48),
  };
  if (!auth.currentUser) {
    localCreatePppoeAccount(sanitized);
    return;
  }
  const id = `pppoe_${Date.now()}`;
  try {
    await setDoc(doc(db, 'pppoeAccounts', id), {
      ...sanitized,
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `pppoeAccounts/${id}`);
  }
}

export async function createPppoeCustomerWithAccount(params: {
  uid: string;
  existingCustomer?: Customer;
  previousOdpNode?: NetworkNode;
  fullName: string;
  phone: string;
  address: string;
  rtRw: string;
  lat: number;
  lng: number;
  odpNode?: NetworkNode;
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
}): Promise<{ customerId: string; customerCode: string; portalPin: string }> {
  const cleanName = sanitizeText(params.fullName, BLUEPRINT_LIMITS.nameMax);
  const cleanPhone = sanitizeText(params.phone, BLUEPRINT_LIMITS.phoneMax);
  const cleanAddress = sanitizeText(params.address, BLUEPRINT_LIMITS.addressMax);
  const cleanRtRw = sanitizeText(params.rtRw || 'RT 01 / RW 05', 40);
  const cleanOdpId = params.odpNode ? sanitizeText(params.odpNode.id, 128) : '';
  const cleanUsername = sanitizeText(params.username, 64);
  const cleanPassword = sanitizeText(params.password, 64);
  const cleanProfile = sanitizeText(params.profile, 64);
  const cleanIp = sanitizeText(params.ipAddress, 45);
  const cleanCallerId = sanitizeText(params.callerId, 32);
  const cleanRouterId = params.mikrotikRouterId ? sanitizeText(params.mikrotikRouterId, 128) : '';
  const cleanRouterName = params.mikrotikRouterName ? sanitizeText(params.mikrotikRouterName, 80) : '';
  const resolvedPortalPin =
    sanitizeText(params.portalPin || '', 32) ||
    sanitizeText(params.existingCustomer?.portalPin || '', 32) ||
    generatePortalPin();
  const lat = Math.max(-90, Math.min(90, Number(params.lat)));
  const lng = Math.max(-180, Math.min(180, Number(params.lng)));
  const rxRateMbps = Math.max(0, Math.min(10000, Number(params.rxRateMbps) || 0));
  const txRateMbps = Math.max(0, Math.min(10000, Number(params.txRateMbps) || 0));
  const validOdpPort =
    cleanOdpId && typeof params.odpPortNumber === 'number' && Number.isFinite(params.odpPortNumber)
      ? Math.max(1, Math.min(1024, Math.round(params.odpPortNumber)))
      : undefined;

  if (!auth.currentUser) {
    return localCreatePppoeCustomerWithAccount({
      existingCustomerId: params.existingCustomer?.id,
      fullName: cleanName,
      phone: cleanPhone,
      address: cleanAddress,
      rtRw: cleanRtRw,
      lat,
      lng,
      odpId: cleanOdpId,
      odpPortNumber: validOdpPort,
      customerBranch: params.customerBranch,
      pkg: params.pkg,
      monthlyFeeFallback: Math.max(0, Math.round(params.monthlyFeeFallback || 0)),
      username: cleanUsername,
      password: cleanPassword,
      profile: cleanProfile,
      ipAddress: cleanIp,
      callerId: cleanCallerId,
      rxRateMbps,
      txRateMbps,
      status: params.status,
      provisionOnt: params.provisionOnt,
      mikrotikRouterId: cleanRouterId || undefined,
      mikrotikRouterName: cleanRouterName || undefined,
      portalPin: resolvedPortalPin,
    });
  }

  const ts = Date.now();
  const codeSuffix = String(ts).slice(-4);
  const custId = params.existingCustomer?.id || `cust_${ts}`;
  const customerCode = params.existingCustomer?.customerCode || `PLG-${codeSuffix}`;
  const pppoeId = `pppoe_${ts}`;

  const batch = writeBatch(db);

  if (params.existingCustomer) {
    const custUpdate: Record<string, unknown> = {
      fullName: cleanName,
      phone: cleanPhone,
      address: cleanAddress,
      rtRw: cleanRtRw,
      lat,
      lng,
      odpId: cleanOdpId,
      pppoeUser: cleanUsername,
      ...(cleanRouterId ? { mikrotikRouterId: cleanRouterId } : {}),
      ...(cleanRouterName ? { mikrotikRouterName: cleanRouterName } : {}),
      ...(validOdpPort ? { odpPortNumber: validOdpPort } : !cleanOdpId ? { odpPortNumber: deleteField() } : {}),
      updatedAt: serverTimestamp(),
    };
    if (params.customerBranch) {
      custUpdate.customerBranch = params.customerBranch;
    }
    batch.update(doc(db, 'customers', custId), custUpdate);
  } else {
    batch.set(doc(db, 'customers', custId), {
      customerCode,
      fullName: cleanName,
      phone: cleanPhone,
      address: cleanAddress,
      rtRw: cleanRtRw,
      lat,
      lng,
      odpId: cleanOdpId,
      ...(validOdpPort ? { odpPortNumber: validOdpPort } : {}),
      ...(params.customerBranch ? { customerBranch: params.customerBranch } : {}),
      packageId: sanitizeText(params.pkg?.id || 'pkg_pppoe', 128),
      packageName: sanitizeText(params.pkg?.name || cleanProfile, 80),
      monthlyFee: Math.max(
        0,
        Math.min(100000000, Math.round(params.pkg?.monthlyPrice ?? params.monthlyFeeFallback))
      ),
      pppoeUser: cleanUsername,
      billingStatus: params.status === 'isolir' ? 'isolir' : 'belum_bayar',
      dueDay: Math.max(1, Math.min(31, new Date().getDate())),
      ...(cleanRouterId ? { mikrotikRouterId: cleanRouterId } : {}),
      ...(cleanRouterName ? { mikrotikRouterName: cleanRouterName } : {}),
      portalPin: resolvedPortalPin,
      ownerId: params.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  batch.set(doc(db, 'pppoeAccounts', pppoeId), {
    username: cleanUsername,
    password: cleanPassword,
    profile: cleanProfile,
    customerId: custId,
    customerName: cleanName,
    ipAddress: cleanIp,
    callerId: cleanCallerId,
    uptime: '0d 00h 01m',
    rxRateMbps,
    txRateMbps,
    status: params.status,
    ...(cleanRouterId ? { mikrotikRouterId: cleanRouterId } : {}),
    ...(cleanRouterName ? { mikrotikRouterName: cleanRouterName } : {}),
    ownerId: params.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  if (params.provisionOnt && !params.existingCustomer) {
    const devId = `dev_${ts}`;
    batch.set(doc(db, 'devices', devId), {
      serialNumber: `ZTEGC${codeSuffix}B7`,
      model: 'F609 v5.3',
      manufacturer: 'ZTE',
      customerId: custId,
      customerName: cleanName,
      pppoeUser: cleanUsername,
      ipAddress: cleanIp,
      macAddress: cleanCallerId,
      rxPowerDbm: params.status === 'isolir' ? -40.0 : -19.6,
      txPowerDbm: 2.3,
      temperatureC: 43,
      uptimeSeconds: params.status === 'isolir' ? 0 : 120,
      ssid: sanitizeText(`IQOMEDIA_${cleanName.split(' ')[0] || 'Home'}`, 64),
      wifiClients: 1,
      firmwareVersion: 'V5.3.0P2T6',
      status: params.status === 'isolir' ? 'los' : 'online',
      lastCommand: 'Auto-Provision dari PPPoE',
      ownerId: params.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  const prevOdpId = params.existingCustomer?.odpId || '';
  if (params.odpNode && params.odpNode.id !== prevOdpId) {
    const nextUsed = Math.min(
      Math.max(0, Math.min(1024, params.odpNode.capacityPorts || 1024)),
      Math.max(0, (params.odpNode.usedPorts || 0) + 1)
    );
    batch.update(doc(db, 'nodes', params.odpNode.id), {
      usedPorts: nextUsed,
      updatedAt: serverTimestamp(),
    });
  }
  if (params.previousOdpNode && prevOdpId && prevOdpId !== (params.odpNode?.id || '')) {
    batch.update(doc(db, 'nodes', params.previousOdpNode.id), {
      usedPorts: Math.max(0, (params.previousOdpNode.usedPorts || 0) - 1),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
    return { customerId: custId, customerCode, portalPin: resolvedPortalPin };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `pppoeAccounts/${pppoeId}`);
    return { customerId: custId, customerCode, portalPin: resolvedPortalPin };
  }
}

export async function convertSalesLeadToCustomer(params: {
  uid: string;
  lead: SalesLead;
  fullName: string;
  phone: string;
  address: string;
  rtRw: string;
  lat: number;
  lng: number;
  odpNode?: NetworkNode;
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
}): Promise<{ customerId: string; customerCode: string; portalPin: string }> {
  const cleanName = sanitizeText(params.fullName, BLUEPRINT_LIMITS.nameMax);
  const cleanPhone = sanitizeText(params.phone, BLUEPRINT_LIMITS.phoneMax);
  const cleanAddress = sanitizeText(params.address, BLUEPRINT_LIMITS.addressMax);
  const cleanRtRw = sanitizeText(params.rtRw || 'RT 01 / RW 05', 40);
  const cleanOdpId = params.odpNode ? sanitizeText(params.odpNode.id, 128) : '';
  const cleanUsername = sanitizeText(params.username, 64);
  const cleanPassword = sanitizeText(params.password, 64);
  const cleanProfile = sanitizeText(params.profile, 64);
  const cleanCashier = sanitizeText(params.cashierName || 'Admin', 80);
  const cleanRouterId = params.mikrotikRouterId ? sanitizeText(params.mikrotikRouterId, 128) : '';
  const cleanRouterName = params.mikrotikRouterName ? sanitizeText(params.mikrotikRouterName, 80) : '';
  const portalPin = sanitizeText(params.portalPin || '', 32) || generatePortalPin();
  const lat = Math.max(-90, Math.min(90, Number(params.lat)));
  const lng = Math.max(-180, Math.min(180, Number(params.lng)));
  const validOdpPort =
    cleanOdpId && typeof params.odpPortNumber === 'number' && Number.isFinite(params.odpPortNumber)
      ? Math.max(1, Math.min(1024, Math.round(params.odpPortNumber)))
      : undefined;

  if (!auth.currentUser) {
    return localConvertSalesLeadToCustomer({
      lead: params.lead,
      fullName: cleanName,
      phone: cleanPhone,
      address: cleanAddress,
      rtRw: cleanRtRw,
      lat,
      lng,
      odpId: cleanOdpId,
      odpPortNumber: validOdpPort,
      customerBranch: params.customerBranch,
      pkg: params.pkg,
      username: cleanUsername,
      password: cleanPassword,
      profile: cleanProfile,
      provisionOnt: params.provisionOnt,
      recordCommission: params.recordCommission,
      cashierName: cleanCashier,
      mikrotikRouterId: cleanRouterId || undefined,
      mikrotikRouterName: cleanRouterName || undefined,
      portalPin,
    });
  }

  const ts = Date.now();
  const codeSuffix = String(ts).slice(-4);
  const custId = `cust_${ts}`;
  const customerCode = `PLG-${codeSuffix}`;
  const pppoeId = `pppoe_${ts}`;
  const ipAddress = `10.10.24.${Math.floor(110 + Math.random() * 120)}`;
  const callerId = `48:8D:36:${Math.floor(10 + Math.random() * 89)}:${Math.floor(10 + Math.random() * 89)}:${Math.floor(10 + Math.random() * 89)}`;

  const batch = writeBatch(db);

  batch.set(doc(db, 'customers', custId), {
    customerCode,
    fullName: cleanName,
    phone: cleanPhone,
    address: cleanAddress,
    rtRw: cleanRtRw,
    lat,
    lng,
    odpId: cleanOdpId,
    ...(validOdpPort ? { odpPortNumber: validOdpPort } : {}),
    ...(params.customerBranch ? { customerBranch: params.customerBranch } : {}),
    packageId: sanitizeText(params.pkg?.id || params.lead.packageId || 'pkg_psb', 128),
    packageName: sanitizeText(params.pkg?.name || params.lead.packageName || cleanProfile, 80),
    monthlyFee: Math.max(
      0,
      Math.min(100000000, Math.round(params.pkg?.monthlyPrice ?? params.lead.estimatedFee))
    ),
    pppoeUser: cleanUsername,
    billingStatus: 'belum_bayar',
    dueDay: Math.max(1, Math.min(31, new Date().getDate())),
    ...(cleanRouterId ? { mikrotikRouterId: cleanRouterId } : {}),
    ...(cleanRouterName ? { mikrotikRouterName: cleanRouterName } : {}),
    portalPin,
    salesId: params.lead.id,
    ownerId: params.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'pppoeAccounts', pppoeId), {
    username: cleanUsername,
    password: cleanPassword,
    profile: cleanProfile,
    customerId: custId,
    customerName: cleanName,
    ipAddress,
    callerId,
    uptime: '0m',
    rxRateMbps: 0,
    txRateMbps: 0,
    status: 'offline' as PppoeStatus,
    ...(cleanRouterId ? { mikrotikRouterId: cleanRouterId } : {}),
    ...(cleanRouterName ? { mikrotikRouterName: cleanRouterName } : {}),
    ownerId: params.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  if (params.provisionOnt) {
    batch.set(doc(db, 'devices', `dev_${ts}`), {
      serialNumber: `ZTEGC${codeSuffix}S5`,
      model: 'F609 v5.3',
      manufacturer: 'ZTE',
      customerId: custId,
      customerName: cleanName,
      pppoeUser: cleanUsername,
      ipAddress,
      macAddress: callerId,
      rxPowerDbm: -19.5,
      txPowerDbm: 2.3,
      temperatureC: 42,
      uptimeSeconds: 120,
      ssid: sanitizeText(`IQOMEDIA_${cleanName.split(' ')[0] || 'Home'}`, 64),
      wifiClients: 1,
      firmwareVersion: 'V5.3.0P2T6',
      status: 'online',
      lastCommand: 'Aktivasi PSB Sales',
      ownerId: params.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  if (params.odpNode) {
    batch.update(doc(db, 'nodes', params.odpNode.id), {
      usedPorts: Math.min(
        Math.max(0, Math.min(1024, params.odpNode.capacityPorts || 1024)),
        Math.max(0, (params.odpNode.usedPorts || 0) + 1)
      ),
      updatedAt: serverTimestamp(),
    });
  }

  batch.update(doc(db, 'salesLeads', params.lead.id), {
    stage: 'aktif' as SalesStage,
    lat,
    lng,
    notes: sanitizeText(`${params.lead.notes} · Terpasang (${customerCode})`, BLUEPRINT_LIMITS.notesMax),
    updatedAt: serverTimestamp(),
  });

  if (params.recordCommission && params.lead.commissionAmount > 0) {
    batch.set(doc(db, 'transactions', `tx_sales_${ts}`), {
      invoiceNumber: generateInvoiceCode(),
      type: 'pengeluaran',
      category: 'Komisi Sales',
      description: sanitizeText(
        `Komisi PSB ${params.lead.salesRepName} - ${cleanName} (${customerCode})`,
        BLUEPRINT_LIMITS.descriptionMax
      ),
      customerId: custId,
      customerName: cleanName,
      amount: Math.max(1, Math.round(params.lead.commissionAmount)),
      paymentMethod: 'Tunai' as PaymentMethod,
      cashierName: cleanCashier,
      status: 'lunas' as TransactionStatus,
      ownerId: params.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
    return { customerId: custId, customerCode, portalPin };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `salesLeads/${params.lead.id}`);
    return { customerId: custId, customerCode, portalPin };
  }
}

export async function updatePppoeAccountStatus(
  account: PppoeAccount,
  status: PppoeStatus,
  profile?: string
): Promise<void> {
  if (!auth.currentUser) {
    localUpdatePppoeStatus(account.id, status, profile);
    return;
  }
  try {
    await updateDoc(doc(db, 'pppoeAccounts', account.id), {
      status,
      profile: sanitizeText(profile || account.profile, 64),
      rxRateMbps: status === 'aktif' ? account.rxRateMbps || 18.4 : 0,
      txRateMbps: status === 'aktif' ? account.txRateMbps || 4.2 : 0,
      uptime:
        status === 'aktif'
          ? account.uptime === '0d 00h 00m'
            ? '0d 00h 01m'
            : account.uptime
          : '0d 00h 00m',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `pppoeAccounts/${account.id}`);
  }
}

// --- Pengaturan Generate Voucher ---
export async function updateVoucherSettings(
  uid: string,
  settings: Omit<VoucherSettings, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  const cleanSep = settings.separator === '_' || settings.separator === '' ? settings.separator : '-';
  const sanitized: Omit<VoucherSettings, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'> = {
    prefix: sanitizeText(settings.prefix, 16),
    separator: cleanSep,
    codeLength: Math.max(4, Math.min(16, Math.round(settings.codeLength))),
    charType: settings.charType,
    userMode: settings.userMode === 'up' ? 'up' : 'vc',
    includeProfileCode: Boolean(settings.includeProfileCode),
    defaultCount: Math.max(1, Math.min(100, Math.round(settings.defaultCount))),
    defaultSoldBy: sanitizeText(settings.defaultSoldBy || 'Loket Utama', 80) || 'Loket Utama',
    hotspotDnsName: sanitizeText(settings.hotspotDnsName, 120),
    cardFooterNote: sanitizeText(settings.cardFooterNote, 160),
    showPriceOnCard: Boolean(settings.showPriceOnCard),
    cardsPerRow: Math.max(2, Math.min(4, Math.round(settings.cardsPerRow))),
  };
  if (!auth.currentUser) {
    localUpdateVoucherSettings(sanitized);
    return;
  }
  const ref = doc(db, 'voucherSettings', 'main');
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        ...sanitized,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ...sanitized,
        ownerId: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'voucherSettings/main');
  }
}

// --- Hotspot Voucher Management ---
export async function generateHotspotBatch(
  uid: string,
  params: {
    count: number;
    profileName: string;
    durationLabel: string;
    speedLimit: string;
    price: number;
    soldBy: string;
    voucherSettings?: VoucherSettings;
    mikrotikRouterId?: string;
    mikrotikRouterName?: string;
  }
): Promise<HotspotVoucher[]> {
  const activeSettings = params.voucherSettings || getDefaultVoucherSettings();
  const cleanRouterId = params.mikrotikRouterId ? sanitizeText(params.mikrotikRouterId, 128) : '';
  const cleanRouterName = params.mikrotikRouterName ? sanitizeText(params.mikrotikRouterName, 80) : '';
  if (!auth.currentUser) {
    return localGenerateHotspotBatch({
      ...params,
      profileName: sanitizeText(params.profileName, 64),
      durationLabel: sanitizeText(params.durationLabel, 40),
      speedLimit: sanitizeText(params.speedLimit, 32),
      soldBy: sanitizeText(params.soldBy, 80),
      voucherSettings: activeSettings,
      ...(cleanRouterId ? { mikrotikRouterId: cleanRouterId } : {}),
      ...(cleanRouterName ? { mikrotikRouterName: cleanRouterName } : {}),
    });
  }
  const safeCount = Math.min(100, Math.max(1, Math.round(params.count)));
  const batch = writeBatch(db);
  const created: HotspotVoucher[] = [];
  const baseTs = Date.now();
  for (let i = 0; i < safeCount; i++) {
    const id = `vch_${baseTs}_${i}`;
    const cred = generateVoucherCredential(activeSettings, params.profileName);
    const payload = {
      code: cred.code,
      ...(cred.password ? { password: cred.password } : {}),
      profileName: sanitizeText(params.profileName, 64),
      durationLabel: sanitizeText(params.durationLabel, 40),
      speedLimit: sanitizeText(params.speedLimit, 32),
      price: Math.max(500, Math.round(params.price)),
      status: 'tersedia' as const,
      soldBy: sanitizeText(params.soldBy, 80),
      ...(cleanRouterId ? { mikrotikRouterId: cleanRouterId } : {}),
      ...(cleanRouterName ? { mikrotikRouterName: cleanRouterName } : {}),
      ownerId: uid,
    };
    created.push({ id, ...payload });
    batch.set(doc(db, 'hotspotVouchers', id), {
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
  try {
    await batch.commit();
    return created;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'hotspotVouchers_batch');
  }
}

export async function updateHotspotVoucher(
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
): Promise<void> {
  const cleanCode = sanitizeText(updates.code, 40);
  const cleanPassword = updates.password ? sanitizeText(updates.password, 32) : '';
  const cleanProfile = sanitizeText(updates.profileName, 64);
  const cleanDuration = sanitizeText(updates.durationLabel, 40);
  const cleanSpeed = sanitizeText(updates.speedLimit, 32);
  const cleanPrice = Math.max(0, Math.min(10000000, Math.round(updates.price)));
  const cleanSoldBy = sanitizeText(updates.soldBy, 80);
  const cleanRouterId = updates.mikrotikRouterId ? sanitizeText(updates.mikrotikRouterId, 128) : '';
  const cleanRouterName = updates.mikrotikRouterName ? sanitizeText(updates.mikrotikRouterName, 80) : '';

  if (!auth.currentUser) {
    localUpdateHotspotVoucher(voucherId, {
      code: cleanCode,
      password: cleanPassword || undefined,
      profileName: cleanProfile,
      durationLabel: cleanDuration,
      speedLimit: cleanSpeed,
      price: cleanPrice,
      status: updates.status,
      soldBy: cleanSoldBy,
      mikrotikRouterId: cleanRouterId || undefined,
      mikrotikRouterName: cleanRouterName || undefined,
    });
    return;
  }

  const payload: Record<string, unknown> = {
    code: cleanCode,
    profileName: cleanProfile,
    durationLabel: cleanDuration,
    speedLimit: cleanSpeed,
    price: cleanPrice,
    status: updates.status,
    soldBy: cleanSoldBy,
    updatedAt: serverTimestamp(),
  };
  if (cleanPassword) payload.password = cleanPassword;
  else payload.password = deleteField();
  if (cleanRouterId) {
    payload.mikrotikRouterId = cleanRouterId;
    payload.mikrotikRouterName = cleanRouterName || '';
  } else {
    payload.mikrotikRouterId = deleteField();
    payload.mikrotikRouterName = deleteField();
  }

  try {
    await updateDoc(doc(db, 'hotspotVouchers', voucherId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `hotspotVouchers/${voucherId}`);
  }
}

export async function deleteHotspotVoucher(voucherId: string): Promise<void> {
  if (!auth.currentUser) {
    localDeleteHotspotVoucher(voucherId);
    return;
  }
  try {
    await deleteDoc(doc(db, 'hotspotVouchers', voucherId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `hotspotVouchers/${voucherId}`);
  }
}

export async function sellHotspotVoucher(
  uid: string,
  voucher: HotspotVoucher,
  cashierName: string,
  paymentMethod: PaymentMethod
): Promise<void> {
  if (!auth.currentUser) {
    localSellHotspotVoucher(voucher, cashierName, paymentMethod);
    return;
  }
  const txId = `tx_vch_${Date.now()}`;
  const batch = writeBatch(db);
  batch.update(doc(db, 'hotspotVouchers', voucher.id), {
    status: 'terpakai',
    soldBy: sanitizeText(cashierName, 80),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'transactions', txId), {
    invoiceNumber: generateInvoiceCode(),
    type: 'pemasukan',
    category: 'Voucher',
    description: sanitizeText(`Penjualan Voucher Hotspot ${voucher.profileName} (${voucher.code})`, 240),
    amount: Math.max(1, Math.round(voucher.price)),
    paymentMethod,
    cashierName: sanitizeText(cashierName, 80),
    status: 'lunas',
    ownerId: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `hotspotVouchers/${voucher.id}`);
  }
}

export function parseMbpsRateLimit(rateLimit: string): number {
  const m = (rateLimit || '').match(/(\d+(?:\.\d+)?)\s*([MmKk])/);
  if (!m) return 20;
  const val = Number(m[1]);
  if (!Number.isFinite(val) || val <= 0) return 20;
  return m[2].toLowerCase() === 'k' ? Math.max(1, Math.round(val / 1000)) : Math.max(1, Math.round(val));
}

// --- PPPoE Profiles ---
export async function createPppoeProfile(
  uid: string,
  profile: Omit<PppoeProfile, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
  existingPackages: InternetPackage[] = []
): Promise<void> {
  const cleanRouterId = sanitizeText(profile.mikrotikRouterId || '', 128);
  const cleanRouterName = sanitizeText(profile.mikrotikRouterName || '', 80);
  const sanitized = {
    name: sanitizeText(profile.name, 64),
    rateLimit: sanitizeText(profile.rateLimit, 40),
    localAddress: sanitizeText(profile.localAddress, 45),
    remotePool: sanitizeText(profile.remotePool, 64),
    sharedUsers: Math.max(1, Math.min(100, Math.round(profile.sharedUsers))),
    monthlyPrice: Math.max(0, Math.round(profile.monthlyPrice)),
    ...(cleanRouterId ? { mikrotikRouterId: cleanRouterId, mikrotikRouterName: cleanRouterName } : {}),
  };
  if (!auth.currentUser) {
    localCreatePppoeProfile(sanitized);
    return;
  }
  const ts = Date.now();
  const id = `prof_${ts}`;
  const batch = writeBatch(db);
  batch.set(doc(db, 'pppoeProfiles', id), {
    ...sanitized,
    ownerId: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  if (!sanitized.name.toUpperCase().includes('ISOLIR')) {
    const speedMbps = parseMbpsRateLimit(sanitized.rateLimit);
    const matchedPkg = existingPackages.find(
      (pk) => pk.name.trim().toLowerCase() === sanitized.name.trim().toLowerCase()
    );
    if (matchedPkg) {
      batch.update(doc(db, 'packages', matchedPkg.id), {
        name: sanitized.name,
        speedMbps,
        ...(sanitized.monthlyPrice > 0 ? { monthlyPrice: sanitized.monthlyPrice } : {}),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(doc(db, 'packages', `pkg_prof_${ts}`), {
        name: sanitized.name,
        speedMbps,
        monthlyPrice: sanitized.monthlyPrice > 0 ? sanitized.monthlyPrice : 150000,
        installationFee: 150000,
        mitraCommissionPct: 10,
        salesBonus: 35000,
        active: true,
        ownerId: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `pppoeProfiles/${id}`);
  }
}

export async function deletePppoeProfile(
  profileId: string,
  options?: { profileName?: string; packages?: InternetPackage[] }
): Promise<void> {
  if (!auth.currentUser) {
    localDeletePppoeProfile(profileId, options?.profileName);
    return;
  }
  try {
    let targetName = (options?.profileName || '').trim().toLowerCase();
    if (!targetName) {
      const snap = await getDoc(doc(db, 'pppoeProfiles', profileId));
      if (snap.exists()) {
        targetName = String((snap.data() as { name?: string }).name || '').trim().toLowerCase();
      }
    }
    const batch = writeBatch(db);
    batch.delete(doc(db, 'pppoeProfiles', profileId));

    if (targetName) {
      const slug = targetName.replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
      const candidatePkgs: Array<{ id: string; name: string }> = options?.packages
        ? options.packages
        : (await getDocs(collection(db, 'packages'))).docs.map((d) => ({
            id: d.id,
            name: String((d.data() as { name?: string }).name || ''),
          }));
      for (const pk of candidatePkgs) {
        const pkLower = pk.name.trim().toLowerCase();
        const matchByName = pkLower === targetName;
        const matchBySlug =
          Boolean(slug) && (pk.id === `pkg_prof_${slug}` || pk.id.startsWith(`pkg_mk_${slug}`));
        if (matchByName || matchBySlug) {
          batch.delete(doc(db, 'packages', pk.id));
        }
      }
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `pppoeProfiles/${profileId}`);
  }
}

export async function updatePppoeProfile(
  profileId: string,
  oldProfile: PppoeProfile,
  updates: Omit<PppoeProfile, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
  syncContext?: {
    accounts: PppoeAccount[];
    packages: InternetPackage[];
    customers: Customer[];
    syncCascade?: boolean;
  }
): Promise<{ updatedAccounts: number; updatedPackages: number; updatedCustomers: number }> {
  const cleanRouterId =
    updates.mikrotikRouterId !== undefined
      ? sanitizeText(updates.mikrotikRouterId, 128)
      : undefined;
  const cleanRouterName =
    updates.mikrotikRouterName !== undefined
      ? sanitizeText(updates.mikrotikRouterName, 80)
      : undefined;
  const sanitized = {
    name: sanitizeText(updates.name, 64),
    rateLimit: sanitizeText(updates.rateLimit, 40),
    localAddress: sanitizeText(updates.localAddress, 45),
    remotePool: sanitizeText(updates.remotePool, 64),
    sharedUsers: Math.max(1, Math.min(100, Math.round(updates.sharedUsers))),
    monthlyPrice: Math.max(0, Math.round(updates.monthlyPrice)),
    ...(cleanRouterId !== undefined ? { mikrotikRouterId: cleanRouterId } : {}),
    ...(cleanRouterName !== undefined ? { mikrotikRouterName: cleanRouterName } : {}),
  };
  const syncCascade = syncContext?.syncCascade !== false;

  if (!auth.currentUser) {
    return localUpdatePppoeProfile(profileId, oldProfile.name, sanitized, syncCascade);
  }

  let updatedAccounts = 0;
  let updatedPackages = 0;
  let updatedCustomers = 0;
  const batch = writeBatch(db);
  batch.update(doc(db, 'pppoeProfiles', profileId), {
    ...sanitized,
    updatedAt: serverTimestamp(),
  });

  if (syncCascade && syncContext) {
    const oldLower = oldProfile.name.trim().toLowerCase();
    const newLower = sanitized.name.trim().toLowerCase();
    const nextSpeed = parseMbpsRateLimit(sanitized.rateLimit);
    const affectedCustIds = new Set<string>();
    const affectedUsers = new Set<string>();

    for (const acc of syncContext.accounts) {
      if (acc.profile.trim().toLowerCase() === oldLower) {
        batch.update(doc(db, 'pppoeAccounts', acc.id), {
          profile: sanitized.name,
          updatedAt: serverTimestamp(),
        });
        updatedAccounts += 1;
        if (acc.customerId) affectedCustIds.add(acc.customerId);
        affectedUsers.add(acc.username.trim().toLowerCase());
      }
    }

    const matchedPkgIds = new Set<string>();
    for (const pkg of syncContext.packages) {
      const pkLower = pkg.name.trim().toLowerCase();
      if (pkLower === oldLower || pkLower === newLower) {
        matchedPkgIds.add(pkg.id);
        batch.update(doc(db, 'packages', pkg.id), {
          name: sanitized.name,
          speedMbps: nextSpeed,
          ...(sanitized.monthlyPrice > 0 ? { monthlyPrice: sanitized.monthlyPrice } : {}),
          updatedAt: serverTimestamp(),
        });
        updatedPackages += 1;
      }
    }

    if (matchedPkgIds.size === 0 && !sanitized.name.toUpperCase().includes('ISOLIR')) {
      batch.set(doc(db, 'packages', `pkg_prof_${Date.now()}`), {
        name: sanitized.name,
        speedMbps: nextSpeed,
        monthlyPrice: sanitized.monthlyPrice > 0 ? sanitized.monthlyPrice : 150000,
        installationFee: 150000,
        mitraCommissionPct: 10,
        salesBonus: 35000,
        active: true,
        ownerId: oldProfile.ownerId || 'admin',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      updatedPackages += 1;
    }

    if (sanitized.monthlyPrice > 0) {
      for (const cust of syncContext.customers) {
        const matchAcc =
          affectedCustIds.has(cust.id) ||
          affectedUsers.has(cust.pppoeUser.trim().toLowerCase());
        const matchPkg = matchedPkgIds.has(cust.packageId);
        if (matchAcc || matchPkg) {
          batch.update(doc(db, 'customers', cust.id), {
            ...(matchPkg ? { packageName: sanitized.name } : {}),
            monthlyFee: sanitized.monthlyPrice,
            updatedAt: serverTimestamp(),
          });
          updatedCustomers += 1;
        }
      }
    }
  }

  try {
    await batch.commit();
    return { updatedAccounts, updatedPackages, updatedCustomers };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `pppoeProfiles/${profileId}`);
    return { updatedAccounts, updatedPackages, updatedCustomers };
  }
}

export async function importPppoeProfilesFromMikrotik(
  uid: string,
  pulledProfiles: Array<PulledMikrotikProfileItem & { monthlyPrice?: number }>,
  existingProfiles: PppoeProfile[],
  existingPackages: InternetPackage[],
  syncPackages = true,
  routerMeta?: { id: string; name: string },
  syncOptions?: {
    removeMissingForRouter?: boolean;
    allRouterProfileNames?: string[];
    totalRoutersCount?: number;
  }
): Promise<{ created: number; updated: number; packagesSynced: number; removed: number }> {
  if (!auth.currentUser) {
    return localImportPppoeProfilesFromMikrotik(pulledProfiles, syncPackages, routerMeta, syncOptions);
  }

  const batch = writeBatch(db);
  let created = 0;
  let updated = 0;
  let packagesSynced = 0;
  let removed = 0;
  const baseTs = Date.now();
  const cleanRouterId = routerMeta?.id ? sanitizeText(routerMeta.id, 128) : '';
  const cleanRouterName = routerMeta?.name ? sanitizeText(routerMeta.name, 80) : '';

  pulledProfiles.slice(0, 120).forEach((item, idx) => {
    const cleanName = sanitizeText(item.name || '', 64);
    if (!cleanName) return;
    const rateLimit = sanitizeText(item.rateLimit || '20M/20M', 40);
    const localAddress = sanitizeText(item.localAddress || '10.10.24.1', 45);
    const remotePool = sanitizeText(item.remotePool || 'pool-pppoe', 64);
    const sharedUsers = Math.max(1, Math.min(100, Math.round(item.sharedUsers || 1)));

    const existing = existingProfiles.find(
      (p) => p.name.trim().toLowerCase() === cleanName.toLowerCase()
    );
    const monthlyPrice =
      typeof item.monthlyPrice === 'number' && Number.isFinite(item.monthlyPrice)
        ? Math.max(0, Math.round(item.monthlyPrice))
        : existing?.monthlyPrice ?? (cleanName.toUpperCase().includes('ISOLIR') ? 0 : 150000);

    if (existing) {
      batch.update(doc(db, 'pppoeProfiles', existing.id), {
        rateLimit,
        localAddress,
        remotePool,
        sharedUsers,
        monthlyPrice,
        ...(cleanRouterId ? { mikrotikRouterId: cleanRouterId, mikrotikRouterName: cleanRouterName } : {}),
        updatedAt: serverTimestamp(),
      });
      updated += 1;
    } else {
      const id = `prof_mk_${baseTs}_${idx}`;
      batch.set(doc(db, 'pppoeProfiles', id), {
        name: cleanName,
        rateLimit,
        localAddress,
        remotePool,
        sharedUsers,
        monthlyPrice,
        ...(cleanRouterId ? { mikrotikRouterId: cleanRouterId, mikrotikRouterName: cleanRouterName } : {}),
        ownerId: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      created += 1;
    }

    if (syncPackages && !cleanName.toUpperCase().includes('ISOLIR') && monthlyPrice > 0) {
      const speedMbps = parseMbpsRateLimit(rateLimit);
      const existingPkg = existingPackages.find(
        (pk) => pk.name.trim().toLowerCase() === cleanName.toLowerCase()
      );
      if (existingPkg) {
        batch.update(doc(db, 'packages', existingPkg.id), {
          speedMbps,
          monthlyPrice,
          updatedAt: serverTimestamp(),
        });
        packagesSynced += 1;
      } else {
        const slug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
        const pkgId = `pkg_mk_${slug || baseTs}_${idx}`;
        batch.set(doc(db, 'packages', pkgId), {
          name: cleanName,
          speedMbps,
          monthlyPrice,
          installationFee: 150000,
          mitraCommissionPct: 10,
          salesBonus: 35000,
          active: true,
          ownerId: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        packagesSynced += 1;
      }
    }
  });

  if (syncOptions?.removeMissingForRouter && cleanRouterId) {
    const presentNames = new Set(
      (syncOptions.allRouterProfileNames || pulledProfiles.map((p) => p.name))
        .map((n) => n.trim().toLowerCase())
        .filter(Boolean)
    );
    const isSingleRouter = (syncOptions.totalRoutersCount ?? 1) <= 1;
    const removedProfileIds = new Set<string>();
    const removedProfileNames = new Set<string>();

    for (const pf of existingProfiles) {
      const pfLower = pf.name.trim().toLowerCase();
      if (!pfLower || pfLower.includes('isolir')) continue;
      const belongsToRouter =
        pf.mikrotikRouterId === cleanRouterId || (isSingleRouter && !pf.mikrotikRouterId);
      if (belongsToRouter && !presentNames.has(pfLower)) {
        batch.delete(doc(db, 'pppoeProfiles', pf.id));
        removedProfileIds.add(pf.id);
        removedProfileNames.add(pfLower);
        removed += 1;
      }
    }

    if (removedProfileNames.size > 0) {
      const survivingNames = new Set<string>(presentNames);
      for (const pf of existingProfiles) {
        if (!removedProfileIds.has(pf.id)) {
          const n = pf.name.trim().toLowerCase();
          if (n) survivingNames.add(n);
        }
      }
      for (const pk of existingPackages) {
        const pkLower = pk.name.trim().toLowerCase();
        if (!pkLower || survivingNames.has(pkLower)) continue;
        const matchedRemoved = Array.from(removedProfileNames).some((name) => {
          const slug = name.replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
          return (
            pkLower === name ||
            (Boolean(slug) && (pk.id === `pkg_prof_${slug}` || pk.id.startsWith(`pkg_mk_${slug}`)))
          );
        });
        if (matchedRemoved) {
          batch.delete(doc(db, 'packages', pk.id));
        }
      }
    }
  }

  try {
    await batch.commit();
    return { created, updated, packagesSynced, removed };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'pppoeProfiles_mikrotik_import');
  }
}

export async function importPppoeSecretsFromMikrotik(
  uid: string,
  pulledSecrets: PulledMikrotikSecretItem[],
  options: {
    existingAccounts: PppoeAccount[];
    existingCustomers: Customer[];
    profiles: PppoeProfile[];
    packages: InternetPackage[];
    nodes: NetworkNode[];
    defaultOdpId?: string;
    defaultPackageId?: string;
    routerId?: string;
    routerName?: string;
  }
): Promise<{
  createdAccounts: number;
  updatedAccounts: number;
  createdCustomers: number;
  updatedCustomers: number;
}> {
  const cleanRouterId = options.routerId ? sanitizeText(options.routerId, 128) : '';
  const cleanRouterName = options.routerName ? sanitizeText(options.routerName, 80) : '';

  if (!auth.currentUser) {
    return localImportPppoeSecretsFromMikrotik(pulledSecrets, {
      defaultOdpId: options.defaultOdpId,
      defaultPackageId: options.defaultPackageId,
      routerId: cleanRouterId || undefined,
      routerName: cleanRouterName || undefined,
    });
  }

  let createdAccounts = 0;
  let updatedAccounts = 0;
  let createdCustomers = 0;
  let updatedCustomers = 0;

  const defaultOdp = options.defaultOdpId
    ? options.nodes.find((n) => n.id === options.defaultOdpId)
    : options.nodes.find((n) => n.type === 'ODP');
  const defaultPkg = options.defaultPackageId
    ? options.packages.find((p) => p.id === options.defaultPackageId)
    : options.packages[0];

  const baseTs = Date.now();
  const addedToDefaultOdp: number[] = [0];

  // Chunk into Firestore batches of <= 120 secrets (<= 240 writes per batch, safe under 500 limit)
  const chunkSize = 120;
  for (let start = 0; start < pulledSecrets.length; start += chunkSize) {
    const slice = pulledSecrets.slice(start, start + chunkSize);
    const batch = writeBatch(db);

    slice.forEach((sec, offset) => {
      const idx = start + offset;
      const username = sanitizeText(sec.username || '', 80);
      if (!username) return;
      const lowerUser = username.toLowerCase();
      const profileName = sanitizeText(sec.profile || 'default', 64);
      const matchedProfile = options.profiles.find(
        (p) => p.name.trim().toLowerCase() === profileName.toLowerCase()
      );
      const matchedPkg =
        options.packages.find((p) => p.name.trim().toLowerCase() === profileName.toLowerCase()) ||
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

      const existingCust = options.existingCustomers.find(
        (c) => c.pppoeUser.trim().toLowerCase() === lowerUser
      );
      const inferredName = sanitizeText(
        (sec.comment || username.split('@')[0] || username).replace(/[_.-]+/g, ' '),
        100
      ) || username;
      const fee =
        matchedProfile && matchedProfile.monthlyPrice > 0
          ? matchedProfile.monthlyPrice
          : matchedPkg?.monthlyPrice ?? 150000;

      let custId: string;
      let custName: string;

      if (existingCust) {
        custId = existingCust.id;
        custName = existingCust.fullName;
        const nextBill: BillingStatus = isIsolir
          ? 'isolir'
          : existingCust.billingStatus === 'isolir'
          ? 'lunas'
          : existingCust.billingStatus;
        batch.update(doc(db, 'customers', existingCust.id), {
          billingStatus: nextBill,
          ...(cleanRouterId ? { mikrotikRouterId: cleanRouterId } : {}),
          ...(cleanRouterName ? { mikrotikRouterName: cleanRouterName } : {}),
          updatedAt: serverTimestamp(),
        });
        updatedCustomers += 1;
      } else {
        custId = `cust_mk_${baseTs}_${idx}`;
        custName = inferredName;
        const numCode = String(1000 + options.existingCustomers.length + createdCustomers + 1);
        batch.set(doc(db, 'customers', custId), {
          customerCode: `PLG-${numCode}`,
          fullName: custName,
          phone: '6281200000000',
          address: sanitizeText(sec.comment || 'Sinkron dari MikroTik PPPoE', 200),
          rtRw: sanitizeText(defaultOdp?.area || 'Area MikroTik', 80),
          lat: defaultOdp ? defaultOdp.lat + (idx % 5) * 0.00012 : -6.2312,
          lng: defaultOdp ? defaultOdp.lng + (idx % 5) * 0.00012 : 106.8535,
          odpId: defaultOdp?.id || '',
          packageId: matchedPkg?.id || 'pkg_home_20',
          packageName: sanitizeText(matchedPkg?.name || profileName, 80),
          monthlyFee: Math.max(0, Math.round(fee)),
          pppoeUser: username,
          billingStatus: isIsolir ? 'isolir' : 'lunas',
          dueDay: 10,
          ...(cleanRouterId ? { mikrotikRouterId: cleanRouterId } : {}),
          ...(cleanRouterName ? { mikrotikRouterName: cleanRouterName } : {}),
          portalUid: custId,
          ownerId: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        createdCustomers += 1;
        if (defaultOdp) addedToDefaultOdp[0] += 1;
      }

      const existingAcc = options.existingAccounts.find(
        (a) => a.username.trim().toLowerCase() === lowerUser
      );
      if (existingAcc) {
        batch.update(doc(db, 'pppoeAccounts', existingAcc.id), {
          password: sanitizeText(sec.password || existingAcc.password || 'iqomedia123', 64),
          profile: profileName,
          customerId: custId,
          customerName: custName,
          ipAddress: sanitizeText(sec.ipAddress || existingAcc.ipAddress || '0.0.0.0', 45),
          callerId: sanitizeText(sec.callerId || existingAcc.callerId || '00:00:00:00:00:00', 40),
          uptime: sanitizeText(sec.uptime || (nextStatus === 'aktif' ? existingAcc.uptime : '0d 00h 00m'), 40),
          status: nextStatus,
          ...(cleanRouterId ? { mikrotikRouterId: cleanRouterId } : {}),
          ...(cleanRouterName ? { mikrotikRouterName: cleanRouterName } : {}),
          updatedAt: serverTimestamp(),
        });
        updatedAccounts += 1;
      } else {
        const accId = `pppoe_mk_${baseTs}_${idx}`;
        batch.set(doc(db, 'pppoeAccounts', accId), {
          username,
          password: sanitizeText(sec.password || 'iqomedia123', 64),
          profile: profileName,
          customerId: custId,
          customerName: custName,
          ipAddress: sanitizeText(sec.ipAddress || '0.0.0.0', 45),
          callerId: sanitizeText(sec.callerId || '00:00:00:00:00:00', 40),
          uptime: sanitizeText(sec.uptime || '0d 00h 00m', 40),
          rxRateMbps: nextStatus === 'aktif' ? 12.5 : 0,
          txRateMbps: nextStatus === 'aktif' ? 3.2 : 0,
          status: nextStatus,
          ...(cleanRouterId ? { mikrotikRouterId: cleanRouterId } : {}),
          ...(cleanRouterName ? { mikrotikRouterName: cleanRouterName } : {}),
          ownerId: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        createdAccounts += 1;
      }
    });

    if (start + chunkSize >= pulledSecrets.length && defaultOdp && addedToDefaultOdp[0] > 0) {
      batch.update(doc(db, 'nodes', defaultOdp.id), {
        usedPorts: Math.min(1024, (defaultOdp.usedPorts || 0) + addedToDefaultOdp[0]),
        updatedAt: serverTimestamp(),
      });
    }

    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'pppoeAccounts_mikrotik_import');
    }
  }

  return { createdAccounts, updatedAccounts, createdCustomers, updatedCustomers };
}

export async function applyMikrotikActiveSnapshot(
  routerId: string,
  routerName: string,
  snapshot: PulledMikrotikActiveSnapshotPayload,
  options: {
    existingAccounts: PppoeAccount[];
    existingCustomers?: Customer[];
    existingRouterActiveCount?: number;
    totalReadyRouters?: number;
    updateUptimeOnlyChanges?: boolean;
  }
): Promise<{ updatedAccounts: number; activeConnections: number }> {
  if (!auth.currentUser) {
    return localApplyMikrotikActiveSnapshot(routerId, routerName, snapshot, {
      totalReadyRouters: options.totalReadyRouters,
    });
  }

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

  const allowUnassigned = (options.totalReadyRouters ?? 1) <= 1;
  const cleanRouterId = sanitizeText(routerId, 128);
  const cleanRouterName = sanitizeText(routerName, 80);

  const pendingAccountUpdates: Array<{ id: string; payload: Record<string, unknown> }> = [];
  const pendingCustomerUpdates: Array<{ id: string; billingStatus: BillingStatus }> = [];

  for (const acc of options.existingAccounts) {
    const uname = acc.username.trim().toLowerCase();
    const secret = secretByUser.get(uname);
    const active = activeByUser.get(uname);
    const belongsToRouter =
      acc.mikrotikRouterId === routerId ||
      (!acc.mikrotikRouterId && (allowUnassigned || Boolean(secret) || Boolean(active)));
    if (!belongsToRouter) continue;

    const isIsolir = Boolean(
      secret?.isIsolir ||
        (!secret && (acc.status === 'isolir' || acc.profile.toUpperCase().includes('ISOLIR')))
    );
    const nextStatus: PppoeStatus = isIsolir ? 'isolir' : active ? 'aktif' : 'offline';
    const nextIp = sanitizeText(active?.address || acc.ipAddress || 'Dinamis', 45);
    const nextCaller = sanitizeText(active?.callerId || acc.callerId || '00:00:00:00:00:00', 32);
    const nextUptime = sanitizeText(
      active?.uptime || (nextStatus === 'aktif' ? acc.uptime || 'Aktif' : '0m'),
      48
    );
    const nextProfile = sanitizeText(secret?.profile || acc.profile, 64);

    const linkedCust = options.existingCustomers?.find(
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

    const coreChanged =
      acc.status !== nextStatus ||
      acc.ipAddress !== nextIp ||
      acc.callerId !== nextCaller ||
      acc.profile !== nextProfile ||
      usageChanged ||
      (!acc.mikrotikRouterId && Boolean(cleanRouterId));
    const uptimeChanged = Boolean(options.updateUptimeOnlyChanges && acc.uptime !== nextUptime);

    if (coreChanged || uptimeChanged) {
      pendingAccountUpdates.push({
        id: acc.id,
        payload: {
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
          ...(cleanRouterId && !acc.mikrotikRouterId
            ? { mikrotikRouterId: cleanRouterId, mikrotikRouterName: cleanRouterName }
            : {}),
          updatedAt: serverTimestamp(),
        },
      });
    }

    if (secret && acc.customerId && options.existingCustomers) {
      const cust = options.existingCustomers.find((c) => c.id === acc.customerId);
      if (cust) {
        if (isIsolir && cust.billingStatus !== 'isolir') {
          pendingCustomerUpdates.push({ id: cust.id, billingStatus: 'isolir' });
        } else if (!isIsolir && cust.billingStatus === 'isolir') {
          pendingCustomerUpdates.push({ id: cust.id, billingStatus: 'lunas' });
        }
      }
    }
  }

  const updateRouterCount =
    typeof options.existingRouterActiveCount === 'number' &&
    options.existingRouterActiveCount !== snapshot.activeCount;

  if (pendingAccountUpdates.length === 0 && pendingCustomerUpdates.length === 0 && !updateRouterCount) {
    return { updatedAccounts: 0, activeConnections: snapshot.activeCount };
  }

  const chunkSize = 400;
  for (let i = 0; i < Math.max(1, pendingAccountUpdates.length); i += chunkSize) {
    const batch = writeBatch(db);
    const slice = pendingAccountUpdates.slice(i, i + chunkSize);
    for (const item of slice) {
      batch.update(doc(db, 'pppoeAccounts', item.id), item.payload);
    }
    if (i === 0) {
      for (const cu of pendingCustomerUpdates.slice(0, 50)) {
        batch.update(doc(db, 'customers', cu.id), {
          billingStatus: cu.billingStatus,
          updatedAt: serverTimestamp(),
        });
      }
      if (updateRouterCount && cleanRouterId) {
        batch.update(doc(db, 'mikrotikRouters', cleanRouterId), {
          status: 'terhubung',
          activePppoe: snapshot.activeCount,
          updatedAt: serverTimestamp(),
        });
      }
    }
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'pppoeAccounts_mikrotik_active_sync');
    }
  }

  return {
    updatedAccounts: pendingAccountUpdates.length,
    activeConnections: snapshot.activeCount,
  };
}

export async function syncDevicesFromGenieAcs(
  uid: string,
  genieDevices: GenieAcsDevicePayload[],
  existingDevices: AcsDevice[],
  customers: Customer[],
  pppoeAccounts: PppoeAccount[]
): Promise<{ created: number; updated: number; linkedCustomers: number }> {
  if (!auth.currentUser) {
    return localSyncDevicesFromGenieAcs(genieDevices);
  }

  let created = 0;
  let updated = 0;
  let linkedCustomers = 0;
  const baseTs = Date.now();
  const chunkSize = 200;

  for (let start = 0; start < genieDevices.length; start += chunkSize) {
    const slice = genieDevices.slice(start, start + chunkSize);
    const batch = writeBatch(db);

    slice.forEach((gd, offset) => {
      const idx = start + offset;
      const cleanSn = sanitizeText(gd.serialNumber || '', 64);
      const cleanGenieId = sanitizeText(gd.genieAcsId || '', 160);
      if (!cleanSn && !cleanGenieId) return;

      const cleanPppoe = sanitizeText(gd.pppoeUser || '', 80);
      const matchedCustomer = customers.find(
        (c) =>
          (cleanPppoe && c.pppoeUser.trim().toLowerCase() === cleanPppoe.toLowerCase()) ||
          (cleanSn && c.customerCode.toLowerCase() === cleanSn.toLowerCase())
      );
      const matchedAcc = cleanPppoe
        ? pppoeAccounts.find((a) => a.username.trim().toLowerCase() === cleanPppoe.toLowerCase())
        : undefined;
      if (matchedCustomer) linkedCustomers += 1;

      const existing = existingDevices.find(
        (d) =>
          (cleanGenieId && d.genieAcsId === cleanGenieId) ||
          (cleanSn && d.serialNumber.trim().toLowerCase() === cleanSn.toLowerCase()) ||
          (cleanPppoe && d.pppoeUser.trim().toLowerCase() === cleanPppoe.toLowerCase())
      );

      const customerId =
        matchedCustomer?.id || existing?.customerId || matchedAcc?.customerId || 'unassigned';
      const customerName = sanitizeText(
        matchedCustomer?.fullName ||
          existing?.customerName ||
          matchedAcc?.customerName ||
          (cleanPppoe ? `ONT ${cleanPppoe}` : `ONT ${cleanSn}`),
        100
      );

      const payload = {
        ...(cleanGenieId ? { genieAcsId: cleanGenieId } : {}),
        serialNumber: cleanSn || existing?.serialNumber || `GACS-${baseTs}-${idx}`,
        model: sanitizeText(gd.model || existing?.model || 'ONT TR-069', 80),
        manufacturer: sanitizeText(gd.manufacturer || existing?.manufacturer || 'Generic', 60),
        customerId,
        customerName,
        pppoeUser: cleanPppoe || existing?.pppoeUser || `ont_${idx + 1}@iqomedia.id`,
        ipAddress: sanitizeText(gd.ipAddress || existing?.ipAddress || '0.0.0.0', 45),
        macAddress: sanitizeText(gd.macAddress || existing?.macAddress || '00:00:00:00:00:00', 32),
        rxPowerDbm: Math.max(-50, Math.min(10, Number(gd.rxPowerDbm ?? existing?.rxPowerDbm ?? -20))),
        txPowerDbm: Math.max(-10, Math.min(15, Number(gd.txPowerDbm ?? existing?.txPowerDbm ?? 2.1))),
        temperatureC: Math.max(-20, Math.min(120, Math.round(gd.temperatureC ?? existing?.temperatureC ?? 40))),
        uptimeSeconds: Math.max(0, Math.round(gd.uptimeSeconds ?? existing?.uptimeSeconds ?? 0)),
        ssid: sanitizeText(gd.ssid || existing?.ssid || 'IQOMEDIA_WiFi', 64),
        wifiClients: Math.max(0, Math.min(512, Math.round(gd.wifiClients ?? existing?.wifiClients ?? 0))),
        firmwareVersion: sanitizeText(gd.firmwareVersion || existing?.firmwareVersion || 'TR-069', 64),
        status: gd.status,
        lastCommand: 'Sync GenieACS TR-069',
        ...(matchedCustomer?.portalUid ? { portalUid: matchedCustomer.portalUid } : {}),
        updatedAt: serverTimestamp(),
      };

      if (existing) {
        batch.update(doc(db, 'devices', existing.id), payload);
        updated += 1;
      } else {
        const devId = `ont_gacs_${baseTs}_${idx}`;
        batch.set(doc(db, 'devices', devId), {
          ...payload,
          ownerId: uid,
          createdAt: serverTimestamp(),
        });
        created += 1;
      }
    });

    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'devices_genieacs_sync');
    }
  }

  return { created, updated, linkedCustomers };
}

export async function reconcileTopologyNodes(
  nodes: NetworkNode[],
  customers: Customer[],
  routers: MikrotikRouter[]
): Promise<{ updatedNodes: number }> {
  if (!auth.currentUser) {
    return localReconcileTopologyNodes();
  }

  const odpCounts = new Map<string, number>();
  for (const c of customers) {
    if (c.odpId) {
      odpCounts.set(c.odpId, (odpCounts.get(c.odpId) || 0) + 1);
    }
  }
  const childCounts = new Map<string, number>();
  for (const n of nodes) {
    if (n.parentNodeId) {
      childCounts.set(n.parentNodeId, (childCounts.get(n.parentNodeId) || 0) + 1);
    }
  }
  const routerMap = new Map(routers.map((r) => [r.id, r]));

  const batch = writeBatch(db);
  let updatedNodes = 0;

  for (const node of nodes) {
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
      batch.update(doc(db, 'nodes', node.id), {
        usedPorts: Math.max(0, Math.min(1024, Math.round(nextUsed))),
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      updatedNodes += 1;
    }
  }

  if (updatedNodes > 0) {
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'nodes_reconcile');
    }
  }
  return { updatedNodes };
}

// --- Hotspot Profiles ---
export async function createHotspotProfile(
  uid: string,
  profile: Omit<HotspotProfile, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  const cleanRouterId = profile.mikrotikRouterId ? sanitizeText(profile.mikrotikRouterId, 128) : '';
  const cleanRouterName = profile.mikrotikRouterName ? sanitizeText(profile.mikrotikRouterName, 80) : '';
  const sanitized = {
    name: sanitizeText(profile.name, 64),
    durationLabel: sanitizeText(profile.durationLabel, 40),
    speedLimit: sanitizeText(profile.speedLimit, 32),
    sharedUsers: Math.max(1, Math.min(100, Math.round(profile.sharedUsers))),
    price: Math.max(0, Math.round(profile.price)),
    validityLabel: sanitizeText(profile.validityLabel, 40),
    ...(cleanRouterId ? { mikrotikRouterId: cleanRouterId } : {}),
    ...(cleanRouterName ? { mikrotikRouterName: cleanRouterName } : {}),
  };
  if (!auth.currentUser) {
    localCreateHotspotProfile(sanitized);
    return;
  }
  const id = `hsp_${Date.now()}`;
  try {
    await setDoc(doc(db, 'hotspotProfiles', id), {
      ...sanitized,
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `hotspotProfiles/${id}`);
  }
}

export async function updateHotspotProfile(
  profileId: string,
  profile: Omit<HotspotProfile, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
  vouchers: HotspotVoucher[] = [],
  previousName?: string
): Promise<void> {
  const cleanName = sanitizeText(profile.name, 64);
  const cleanRouterId = profile.mikrotikRouterId ? sanitizeText(profile.mikrotikRouterId, 128) : '';
  const cleanRouterName = profile.mikrotikRouterName ? sanitizeText(profile.mikrotikRouterName, 80) : '';
  const sanitized = {
    name: cleanName,
    durationLabel: sanitizeText(profile.durationLabel, 40),
    speedLimit: sanitizeText(profile.speedLimit, 32),
    sharedUsers: Math.max(1, Math.min(100, Math.round(profile.sharedUsers))),
    price: Math.max(0, Math.round(profile.price)),
    validityLabel: sanitizeText(profile.validityLabel, 40),
  };

  if (!auth.currentUser) {
    localUpdateHotspotProfile(
      profileId,
      {
        ...sanitized,
        ...(cleanRouterId ? { mikrotikRouterId: cleanRouterId } : {}),
        ...(cleanRouterName ? { mikrotikRouterName: cleanRouterName } : {}),
      },
      previousName
    );
    return;
  }

  const batch = writeBatch(db);
  const updatePayload: Record<string, unknown> = {
    ...sanitized,
    updatedAt: serverTimestamp(),
  };
  if (cleanRouterId) {
    updatePayload.mikrotikRouterId = cleanRouterId;
    updatePayload.mikrotikRouterName = cleanRouterName || '';
  } else {
    updatePayload.mikrotikRouterId = deleteField();
    updatePayload.mikrotikRouterName = deleteField();
  }
  batch.update(doc(db, 'hotspotProfiles', profileId), updatePayload);

  if (previousName && previousName.trim().toLowerCase() !== cleanName.toLowerCase()) {
    const prevLower = previousName.trim().toLowerCase();
    const matchedVouchers = vouchers.filter(
      (v) => v.profileName.trim().toLowerCase() === prevLower
    );
    for (const v of matchedVouchers.slice(0, 350)) {
      batch.update(doc(db, 'hotspotVouchers', v.id), {
        profileName: cleanName,
        updatedAt: serverTimestamp(),
      });
    }
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `hotspotProfiles/${profileId}`);
  }
}

export async function deleteHotspotProfile(profileId: string): Promise<void> {
  if (!auth.currentUser) {
    localDeleteHotspotProfile(profileId);
    return;
  }
  try {
    await deleteDoc(doc(db, 'hotspotProfiles', profileId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `hotspotProfiles/${profileId}`);
  }
}

// --- MikroTik Routers ---
export async function saveMikrotikRouter(
  uid: string,
  router: Omit<MikrotikRouter, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
  existingId?: string,
  linkedNodes?: NetworkNode[]
): Promise<string> {
  const sanitized = {
    name: sanitizeText(router.name, 80),
    host: sanitizeText(router.host, 120),
    apiPort: Math.max(1, Math.min(65535, Math.round(router.apiPort))),
    apiMode: router.apiMode,
    username: sanitizeText(router.username, 64),
    routerOsVersion: router.routerOsVersion,
    status: router.status,
    lastLatencyMs: Math.max(0, Math.round(router.lastLatencyMs)),
    identity: sanitizeText(router.identity, 80),
    activePppoe: Math.max(0, Math.round(router.activePppoe)),
    activeHotspot: Math.max(0, Math.round(router.activeHotspot)),
    notes: sanitizeText(router.notes, 200),
  };
  if (!auth.currentUser) {
    return localSaveMikrotikRouter(sanitized, existingId);
  }
  const id = existingId || `mk_${Date.now()}`;
  const ref = doc(db, 'mikrotikRouters', id);
  const batch = writeBatch(db);
  if (existingId) {
    batch.update(ref, {
      ...sanitized,
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.set(ref, {
      ...sanitized,
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  if (linkedNodes && linkedNodes.length > 0) {
    const nextNodeStatus: NetworkNode['status'] =
      sanitized.status === 'terhubung'
        ? 'online'
        : sanitized.status === 'gangguan'
        ? 'warning'
        : 'offline';
    for (const node of linkedNodes) {
      if (node.mikrotikRouterId === id) {
        batch.update(doc(db, 'nodes', node.id), {
          status: nextNodeStatus,
          updatedAt: serverTimestamp(),
        });
      }
    }
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `mikrotikRouters/${id}`);
  }
  return id;
}

export async function deleteMikrotikRouter(routerId: string): Promise<void> {
  if (!auth.currentUser) {
    localDeleteMikrotikRouter(routerId);
    return;
  }
  try {
    await deleteDoc(doc(db, 'mikrotikRouters', routerId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `mikrotikRouters/${routerId}`);
  }
}

// --- Pengaturan & Log WhatsApp Bot ---
export async function updateWaSettings(
  uid: string,
  settings: Omit<WaSettings, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  const defWa = getDefaultWaSettings();
  const sanitized = {
    botNumber: sanitizeText(settings.botNumber, 32),
    autoSendInvoice: Boolean(settings.autoSendInvoice),
    reminderDaysBeforeDue: Math.max(
      0,
      Math.min(30, Math.round(settings.reminderDaysBeforeDue ?? 3))
    ),
    autoSendVoucher: Boolean(settings.autoSendVoucher),
    autoSendOutage: Boolean(settings.autoSendOutage),
    tplPelangganBaru: sanitizeText(settings.tplPelangganBaru || defWa.tplPelangganBaru || '', 1000),
    tplResetAkun: sanitizeText(settings.tplResetAkun || defWa.tplResetAkun || '', 1000),
    tplTopUpSaldo: sanitizeText(settings.tplTopUpSaldo || defWa.tplTopUpSaldo || '', 1000),
    tplGangguan: sanitizeText(settings.tplGangguan, 1000),
    tplVoucher: sanitizeText(settings.tplVoucher, 1000),
    tplInvoice: sanitizeText(settings.tplInvoice, 1000),
    tplPembayaran: sanitizeText(settings.tplPembayaran, 1000),
    tplIsolir: sanitizeText(settings.tplIsolir, 1000),
    tplPerpanjangan: sanitizeText(settings.tplPerpanjangan || defWa.tplPerpanjangan || '', 1000),
  };
  if (!auth.currentUser) {
    localUpdateWaSettings(sanitized);
    return;
  }
  const ref = doc(db, 'waSettings', 'main');
  try {
    const existingSnap = await getDoc(ref);
    if (existingSnap.exists()) {
      await updateDoc(ref, {
        ...sanitized,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ...sanitized,
        ownerId: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'waSettings/main');
  }
}

export async function addWaLog(
  uid: string,
  entry: Omit<WaMessageLog, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  const sanitized = {
    recipient: sanitizeText(entry.recipient, 40),
    templateType: sanitizeText(entry.templateType, 40),
    message: sanitizeText(entry.message, 1500),
    channel: entry.channel,
    status: entry.status,
    detail: sanitizeText(entry.detail, 200),
  };
  if (!auth.currentUser) {
    localAddWaLog(sanitized);
    return;
  }
  const id = `walog_${Date.now()}`;
  try {
    await setDoc(doc(db, 'waLogs', id), {
      ...sanitized,
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `waLogs/${id}`);
  }
}

// --- Inventaris Gudang ---
export async function saveInventoryItem(
  uid: string,
  item: Omit<InventoryItem, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
  existingId?: string
): Promise<void> {
  const sanitized = {
    sku: sanitizeText(item.sku, 40),
    name: sanitizeText(item.name, 120),
    category: item.category,
    unit: sanitizeText(item.unit || 'unit', 24),
    stockQty: Math.max(0, Math.min(1000000, Math.round(item.stockQty))),
    minStock: Math.max(0, Math.min(100000, Math.round(item.minStock))),
    unitPrice: Math.max(0, Math.min(1000000000, Math.round(item.unitPrice))),
    location: sanitizeText(item.location, 80),
    serialOrBatch: sanitizeText(item.serialOrBatch, 80),
    condition: item.condition,
    notes: sanitizeText(item.notes, 240),
  };
  if (!auth.currentUser) {
    localSaveInventoryItem(sanitized, existingId);
    return;
  }
  const id = existingId || `inv_${Date.now()}`;
  const ref = doc(db, 'inventory', id);
  try {
    if (existingId) {
      await updateDoc(ref, {
        ...sanitized,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ...sanitized,
        ownerId: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `inventory/${id}`);
  }
}

export async function adjustInventoryStock(
  item: InventoryItem,
  delta: number,
  note?: string
): Promise<void> {
  if (!auth.currentUser) {
    localAdjustInventoryStock(item.id, delta, note);
    return;
  }
  const nextQty = Math.max(0, Math.min(1000000, Math.round(item.stockQty + delta)));
  const nextCondition: InventoryCondition =
    nextQty === 0 ? 'habis' : item.condition === 'habis' ? 'baru' : item.condition;
  try {
    await updateDoc(doc(db, 'inventory', item.id), {
      stockQty: nextQty,
      condition: nextCondition,
      notes: note ? sanitizeText(note, 240) : item.notes,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `inventory/${item.id}`);
  }
}

export async function deleteInventoryItem(itemId: string): Promise<void> {
  if (!auth.currentUser) {
    localDeleteInventoryItem(itemId);
    return;
  }
  try {
    await deleteDoc(doc(db, 'inventory', itemId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `inventory/${itemId}`);
  }
}

// --- Pengaturan Backup & Update GitHub ---
export async function updateSystemSettings(
  uid: string,
  updates: Partial<Omit<SystemUpdateConfig, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>>
): Promise<void> {
  const cleanUpdates: Partial<Omit<SystemUpdateConfig, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>> = {
    ...(updates.githubRepo !== undefined ? { githubRepo: sanitizeText(updates.githubRepo, 120) } : {}),
    ...(updates.githubBranch !== undefined ? { githubBranch: sanitizeText(updates.githubBranch, 64) || 'main' } : {}),
    ...(updates.autoCheckUpdate !== undefined ? { autoCheckUpdate: Boolean(updates.autoCheckUpdate) } : {}),
    ...(updates.lastBackupAt !== undefined ? { lastBackupAt: sanitizeText(updates.lastBackupAt, 64) } : {}),
    ...(updates.lastCheckedAt !== undefined ? { lastCheckedAt: sanitizeText(updates.lastCheckedAt, 64) } : {}),
    ...(updates.lastKnownCommit !== undefined ? { lastKnownCommit: sanitizeText(updates.lastKnownCommit, 64) } : {}),
  };

  if (!auth.currentUser) {
    localUpdateSystemSettings(cleanUpdates);
    return;
  }

  const ref = doc(db, 'systemSettings', 'main');
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        ...cleanUpdates,
        updatedAt: serverTimestamp(),
      });
    } else {
      const def = getDefaultSystemSettings();
      await setDoc(ref, {
        githubRepo: cleanUpdates.githubRepo ?? def.githubRepo,
        githubBranch: cleanUpdates.githubBranch ?? def.githubBranch,
        autoCheckUpdate: cleanUpdates.autoCheckUpdate ?? def.autoCheckUpdate,
        lastBackupAt: cleanUpdates.lastBackupAt ?? def.lastBackupAt,
        lastCheckedAt: cleanUpdates.lastCheckedAt ?? def.lastCheckedAt,
        lastKnownCommit: cleanUpdates.lastKnownCommit ?? def.lastKnownCommit,
        ownerId: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'systemSettings/main');
  }
}

export async function restoreBackupSnapshot(
  uid: string,
  snapshot: Partial<LocalDbState>
): Promise<Record<string, number>> {
  if (!auth.currentUser) {
    return localRestoreDbSnapshot(snapshot);
  }

  const collectionsMap: { key: keyof LocalDbState; path: string }[] = [
    { key: 'packages', path: 'packages' },
    { key: 'nodes', path: 'nodes' },
    { key: 'customers', path: 'customers' },
    { key: 'devices', path: 'devices' },
    { key: 'pppoeProfiles', path: 'pppoeProfiles' },
    { key: 'pppoeAccounts', path: 'pppoeAccounts' },
    { key: 'hotspotProfiles', path: 'hotspotProfiles' },
    { key: 'hotspotVouchers', path: 'hotspotVouchers' },
    { key: 'mikrotikRouters', path: 'mikrotikRouters' },
    { key: 'inventory', path: 'inventory' },
    { key: 'partners', path: 'partners' },
    { key: 'salesLeads', path: 'salesLeads' },
    { key: 'transactions', path: 'transactions' },
    { key: 'tickets', path: 'tickets' },
  ];

  const batch = writeBatch(db);
  let opCount = 0;
  const counts: Record<string, number> = {};

  for (const col of collectionsMap) {
    const items = snapshot[col.key];
    if (!Array.isArray(items)) continue;
    let restoredForCol = 0;
    for (const rawItem of items.slice(0, 60)) {
      if (opCount >= 420) break;
      if (!rawItem || typeof rawItem !== 'object') continue;
      const obj = rawItem as unknown as Record<string, unknown>;
      const rawId = typeof obj.id === 'string' && BLUEPRINT_LIMITS.idPattern.test(obj.id) ? obj.id : `${col.key}_${Date.now()}_${opCount}`;
      const cleanDoc: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(obj)) {
        if (k === 'id' || k === 'createdAt' || k === 'updatedAt' || k === 'ownerId') continue;
        cleanDoc[k] = v;
      }
      const ref = doc(db, col.path, rawId);
      const existing = await getDoc(ref);
      if (existing.exists()) {
        batch.update(ref, {
          ...cleanDoc,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(ref, {
          ...cleanDoc,
          ownerId: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      opCount += 1;
      restoredForCol += 1;
    }
    counts[col.key] = restoredForCol;
  }

  try {
    if (opCount > 0) {
      await batch.commit();
    }
    await updateSystemSettings(uid, { lastBackupAt: new Date().toISOString() });
    return counts;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'restore_backup_batch');
  }
}

// --- Explicit User-Triggered Demo Seeding ---
export async function seedInitialRtRwNetData(uid: string, cashierName: string): Promise<void> {
  const batch = writeBatch(db);

  // 1. Packages (3 docs)
  const pkgs = [
    { id: 'pkg_home_20', name: 'Home Hemat 20 Mbps', speedMbps: 20, monthlyPrice: 150000, installationFee: 150000, mitraCommissionPct: 12, salesBonus: 35000, active: true },
    { id: 'pkg_family_50', name: 'Keluarga Lancar 50 Mbps', speedMbps: 50, monthlyPrice: 245000, installationFee: 150000, mitraCommissionPct: 15, salesBonus: 50000, active: true },
    { id: 'pkg_bisnis_100', name: 'UMKM Pro 100 Mbps', speedMbps: 100, monthlyPrice: 420000, installationFee: 200000, mitraCommissionPct: 18, salesBonus: 85000, active: true },
  ];
  for (const p of pkgs) {
    batch.set(doc(db, 'packages', p.id), {
      ...p,
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  // 2. Network Nodes (5 docs around Tebet / Pancoran Jakarta)
  const nodes = [
    { id: 'node_olt_pusat', code: 'OLT-PUSAT-01', type: 'OLT', name: 'Server NOC & OLT EPON Utama', lat: -6.2297, lng: 106.8545, capacityPorts: 16, usedPorts: 8, status: 'online', coverageRadiusM: 450, area: 'RW 05 Tebet Timur' },
    { id: 'node_odc_a', code: 'ODC-RW05-A', type: 'ODC', name: 'Kabinet ODC Jl. Tebet Barat', lat: -6.2312, lng: 106.8508, parentNodeId: 'node_olt_pusat', capacityPorts: 24, usedPorts: 14, status: 'online', coverageRadiusM: 220, area: 'RW 05 Barat' },
    { id: 'node_odp_01', code: 'ODP-RT01-01', type: 'ODP', name: 'Tiang ODP RT 01 Gang Melati', lat: -6.2328, lng: 106.8492, parentNodeId: 'node_odc_a', capacityPorts: 8, usedPorts: 6, status: 'online', coverageRadiusM: 120, area: 'RT 01 / RW 05' },
    { id: 'node_odp_02', code: 'ODP-RT03-02', type: 'ODP', name: 'Tiang ODP RT 03 Pasar Baru', lat: -6.2281, lng: 106.8576, parentNodeId: 'node_olt_pusat', capacityPorts: 8, usedPorts: 7, status: 'warning', coverageRadiusM: 120, area: 'RT 03 / RW 05' },
    { id: 'node_ap_balai', code: 'AP-BALAI-01', type: 'AP', name: 'Sector AP Hotspot Balai Warga', lat: -6.2335, lng: 106.8559, parentNodeId: 'node_olt_pusat', capacityPorts: 32, usedPorts: 18, status: 'online', coverageRadiusM: 160, area: 'RT 04 / RW 05' },
  ];
  for (const n of nodes) {
    batch.set(doc(db, 'nodes', n.id), {
      ...n,
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  // 3. Partners (3 docs)
  const partners = [
    { id: 'mitra_01', code: 'MTR-01', name: 'Kios Mas Hendra (Kolektor RW 05)', area: 'RT 01 - RT 03 / RW 05', type: 'Kolektor', activeCustomers: 28, revenueSharePct: 12, walletBalance: 685000, totalCommissionEarned: 2450000, status: 'aktif' },
    { id: 'mitra_02', code: 'MTR-02', name: 'Warnet & Reseller Berkah Jaya', area: 'RW 06 Tebet Selatan', type: 'Reseller', activeCustomers: 19, revenueSharePct: 15, walletBalance: 940000, totalCommissionEarned: 3120000, status: 'aktif' },
    { id: 'mitra_03', code: 'MTR-03', name: 'Rizky Fiber Field Tech', area: 'Semua Cluster', type: 'Teknisi Area', activeCustomers: 12, revenueSharePct: 10, walletBalance: 320000, totalCommissionEarned: 1580000, status: 'aktif' },
  ];
  for (const m of partners) {
    batch.set(doc(db, 'partners', m.id), {
      ...m,
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  // 4. Customers (4 docs)
  const customers = [
    {
      id: 'cust_01',
      customerCode: 'PLG-1001',
      fullName: 'Budi Santoso',
      phone: '0812-8841-2201',
      address: 'Jl. Melati No. 14, Tebet Timur',
      rtRw: 'RT 01 / RW 05',
      lat: -6.2331,
      lng: 106.8498,
      odpId: 'node_odp_01',
      packageId: 'pkg_family_50',
      packageName: 'Keluarga Lancar 50 Mbps',
      monthlyFee: 245000,
      pppoeUser: 'budi_1001@iqomedia.id',
      billingStatus: 'belum_bayar',
      dueDay: 10,
      portalUid: uid,
      mitraId: 'mitra_01',
    },
    {
      id: 'cust_02',
      customerCode: 'PLG-1002',
      fullName: 'Siti Aminah (Warung Berkah)',
      phone: '0813-1129-4430',
      address: 'Jl. Tebet Barat Dalam No. 8',
      rtRw: 'RT 02 / RW 05',
      lat: -6.2316,
      lng: 106.8515,
      odpId: 'node_odc_a',
      packageId: 'pkg_bisnis_100',
      packageName: 'UMKM Pro 100 Mbps',
      monthlyFee: 420000,
      pppoeUser: 'siti_1002@iqomedia.id',
      billingStatus: 'lunas',
      dueDay: 5,
      mitraId: 'mitra_01',
    },
    {
      id: 'cust_03',
      customerCode: 'PLG-1003',
      fullName: 'Agus Setiawan',
      phone: '0856-9091-7712',
      address: 'Gg. Kenanga No. 22, Pasar Baru',
      rtRw: 'RT 03 / RW 05',
      lat: -6.2286,
      lng: 106.8581,
      odpId: 'node_odp_02',
      packageId: 'pkg_home_20',
      packageName: 'Home Hemat 20 Mbps',
      monthlyFee: 150000,
      pppoeUser: 'agus_1003@iqomedia.id',
      billingStatus: 'lunas',
      dueDay: 15,
      mitraId: 'mitra_02',
    },
    {
      id: 'cust_04',
      customerCode: 'PLG-1004',
      fullName: 'Dian Pratama',
      phone: '0878-3320-1190',
      address: 'Jl. Balai Warga No. 5',
      rtRw: 'RT 04 / RW 05',
      lat: -6.2341,
      lng: 106.8565,
      odpId: 'node_ap_balai',
      packageId: 'pkg_family_50',
      packageName: 'Keluarga Lancar 50 Mbps',
      monthlyFee: 245000,
      pppoeUser: 'dian_1004@iqomedia.id',
      billingStatus: 'isolir',
      dueDay: 2,
      mitraId: 'mitra_01',
    },
  ];
  for (const c of customers) {
    batch.set(doc(db, 'customers', c.id), {
      ...c,
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  // 5. ACS TR-069 Devices (4 docs)
  const devices = [
    {
      id: 'dev_01',
      serialNumber: 'ZTEGC8812F01',
      model: 'F609 v5.3',
      manufacturer: 'ZTE',
      customerId: 'cust_01',
      customerName: 'Budi Santoso',
      pppoeUser: 'budi_1001@iqomedia.id',
      ipAddress: '10.10.24.101',
      macAddress: '48:8D:36:A1:20:01',
      rxPowerDbm: -18.7,
      txPowerDbm: 2.4,
      temperatureC: 43,
      uptimeSeconds: 1124500,
      ssid: 'Rumah_Budi_5G',
      wifiClients: 7,
      firmwareVersion: 'V5.3.0P2T6',
      status: 'online',
      lastCommand: 'Inform Periodik TR-069',
      portalUid: uid,
    },
    {
      id: 'dev_02',
      serialNumber: 'HWTC4920A102',
      model: 'HG8245H5',
      manufacturer: 'Huawei',
      customerId: 'cust_02',
      customerName: 'Siti Aminah (Warung Berkah)',
      pppoeUser: 'siti_1002@iqomedia.id',
      ipAddress: '10.10.24.102',
      macAddress: '70:72:3C:B4:11:02',
      rxPowerDbm: -17.2,
      txPowerDbm: 2.1,
      temperatureC: 46,
      uptimeSeconds: 2458200,
      ssid: 'WarungBerkah_WiFi',
      wifiClients: 14,
      firmwareVersion: 'V5R019C10S',
      status: 'online',
      lastCommand: 'GetParameterValues OK',
    },
    {
      id: 'dev_03',
      serialNumber: 'ZTEGC7701D03',
      model: 'F670L',
      manufacturer: 'ZTE',
      customerId: 'cust_03',
      customerName: 'Agus Setiawan',
      pppoeUser: 'agus_1003@iqomedia.id',
      ipAddress: '10.10.24.103',
      macAddress: '48:8D:36:C8:42:03',
      rxPowerDbm: -28.9,
      txPowerDbm: 1.8,
      temperatureC: 51,
      uptimeSeconds: 43200,
      ssid: 'Agus_HomeNet',
      wifiClients: 3,
      firmwareVersion: 'V1.1.20P1T2',
      status: 'online',
      lastCommand: 'Peringatan Redaman (-28.9 dBm)',
    },
    {
      id: 'dev_04',
      serialNumber: 'FHTT9102E04',
      model: 'AN5506-04-F',
      manufacturer: 'FiberHome',
      customerId: 'cust_04',
      customerName: 'Dian Pratama',
      pppoeUser: 'dian_1004@iqomedia.id',
      ipAddress: '0.0.0.0',
      macAddress: '00:25:9E:D1:55:04',
      rxPowerDbm: -40.0,
      txPowerDbm: 0.0,
      temperatureC: 39,
      uptimeSeconds: 0,
      ssid: 'Dian_WiFi',
      wifiClients: 0,
      firmwareVersion: 'RP2602',
      status: 'los',
      lastCommand: 'Alarm LOS / Isolir Billing',
    },
  ];
  for (const d of devices) {
    batch.set(doc(db, 'devices', d.id), {
      ...d,
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  // 6. Sales Leads (4 docs)
  const leads = [
    { id: 'lead_01', prospectName: 'Klinik Gigi Sehat', area: 'RT 02 / RW 05', packageId: 'pkg_bisnis_100', packageName: 'UMKM Pro 100 Mbps', salesRepName: 'Rama Saputra', stage: 'instalasi', estimatedFee: 620000, commissionAmount: 85000, lat: -6.2305, lng: 106.8524, notes: 'Siap tarik dropcore 75m dari ODC-RW05-A' },
    { id: 'lead_02', prospectName: 'Ibu Ratna Kosan Putri', area: 'RT 03 / RW 05', packageId: 'pkg_family_50', packageName: 'Keluarga Lancar 50 Mbps', salesRepName: 'Nadia Putri', stage: 'survey', estimatedFee: 395000, commissionAmount: 50000, lat: -6.2289, lng: 106.8569, notes: 'Cek sisa port di ODP-RT03-02' },
    { id: 'lead_03', prospectName: 'Pak Joko Bengkel', area: 'RT 01 / RW 05', packageId: 'pkg_home_20', packageName: 'Home Hemat 20 Mbps', salesRepName: 'Rama Saputra', stage: 'prospek', estimatedFee: 300000, commissionAmount: 35000, lat: -6.2336, lng: 106.8489, notes: 'Minta pemasangan akhir pekan' },
    { id: 'lead_04', prospectName: 'Laundry Express 24', area: 'RT 04 / RW 05', packageId: 'pkg_family_50', packageName: 'Keluarga Lancar 50 Mbps', salesRepName: 'Nadia Putri', stage: 'aktif', estimatedFee: 395000, commissionAmount: 50000, lat: -6.2329, lng: 106.8551, notes: 'Sudah aktif dan lunas PSB' },
  ];
  for (const l of leads) {
    batch.set(doc(db, 'salesLeads', l.id), {
      ...l,
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  // 7. Transactions (6 docs)
  const transactions = [
    { id: 'tx_seed_01', invoiceNumber: 'INV-2612-1001', type: 'pemasukan', category: 'Tagihan Bulanan', description: 'Tagihan Periode Desember - Budi Santoso', customerId: 'cust_01', customerName: 'Budi Santoso', amount: 245000, paymentMethod: 'QRIS', cashierName, status: 'pending', portalUid: uid },
    { id: 'tx_seed_02', invoiceNumber: 'INV-2612-1002', type: 'pemasukan', category: 'Tagihan Bulanan', description: 'Pembayaran UMKM Pro 100 Mbps - Siti Aminah', customerId: 'cust_02', customerName: 'Siti Aminah (Warung Berkah)', amount: 420000, paymentMethod: 'Transfer Bank', cashierName, status: 'lunas' },
    { id: 'tx_seed_03', invoiceNumber: 'INV-2612-1003', type: 'pemasukan', category: 'Tagihan Bulanan', description: 'Pembayaran Home Hemat 20 Mbps - Agus Setiawan', customerId: 'cust_03', customerName: 'Agus Setiawan', amount: 150000, paymentMethod: 'Tunai', cashierName, status: 'lunas' },
    { id: 'tx_seed_04', invoiceNumber: 'INV-2612-1004', type: 'pemasukan', category: 'Pasang Baru', description: 'Biaya PSB + Bulan Pertama - Laundry Express 24', customerName: 'Laundry Express 24', amount: 395000, paymentMethod: 'QRIS', cashierName, status: 'lunas' },
    { id: 'tx_seed_05', invoiceNumber: 'INV-2612-1005', type: 'pengeluaran', category: 'Bandwidth Upstream', description: 'Sewa Metro-E Dedicated 500 Mbps Upstream', amount: 650000, paymentMethod: 'Transfer Bank', cashierName, status: 'lunas' },
    { id: 'tx_seed_06', invoiceNumber: 'INV-2612-1006', type: 'pengeluaran', category: 'Perawatan Fiber', description: 'Pembelian kabel dropcore 1 roll + pigtail SC/UPC', amount: 215000, paymentMethod: 'Tunai', cashierName, status: 'lunas' },
  ];
  for (const t of transactions) {
    batch.set(doc(db, 'transactions', t.id), {
      ...t,
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  // 8. Support Tickets (2 docs)
  const tickets = [
    { id: 'tkt_seed_01', customerId: 'cust_01', customerName: 'Budi Santoso', subject: 'Minta ubah nama WiFi & kanal 5GHz agar tidak bentrok', category: 'Ganti Password WiFi', priority: 'normal', status: 'terbuka', portalUid: uid },
    { id: 'tkt_seed_02', customerId: 'cust_03', customerName: 'Agus Setiawan', subject: 'Redaman optik naik ke -28.9 dBm setelah hujan deras', category: 'Gangguan LOS', priority: 'tinggi', status: 'diproses' },
  ];
  for (const tk of tickets) {
    batch.set(doc(db, 'tickets', tk.id), {
      ...tk,
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  // 9. Website Settings (1 doc)
  const defWeb = getDefaultWebsiteConfig();
  batch.set(doc(db, 'websiteSettings', 'main'), {
    brandName: defWeb.brandName,
    heroTitle: defWeb.heroTitle,
    heroSubtitle: defWeb.heroSubtitle,
    promoBanner: defWeb.promoBanner,
    whatsappNumber: defWeb.whatsappNumber,
    officeAddress: defWeb.officeAddress,
    coverageArea: defWeb.coverageArea,
    showPackages: defWeb.showPackages,
    showHotspotPromo: defWeb.showHotspotPromo,
    showLeadForm: defWeb.showLeadForm,
    ownerId: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // 10. PPPoE Accounts (4 docs)
  const pppoeSeed = [
    { id: 'pppoe_01', username: 'budi_1001@iqomedia.id', password: 'budi#2026', profile: '50M-Keluarga', customerId: 'cust_01', customerName: 'Budi Santoso', ipAddress: '10.10.24.101', callerId: '48:8D:36:A1:20:01', uptime: '13d 04h 12m', rxRateMbps: 24.8, txRateMbps: 6.2, status: 'aktif' },
    { id: 'pppoe_02', username: 'siti_1002@iqomedia.id', password: 'siti#2026', profile: '100M-UMKM', customerId: 'cust_02', customerName: 'Siti Aminah (Warung Berkah)', ipAddress: '10.10.24.102', callerId: '70:72:3C:B4:11:02', uptime: '28d 10h 50m', rxRateMbps: 61.4, txRateMbps: 14.5, status: 'aktif' },
    { id: 'pppoe_03', username: 'agus_1003@iqomedia.id', password: 'agus#2026', profile: '20M-Home', customerId: 'cust_03', customerName: 'Agus Setiawan', ipAddress: '10.10.24.103', callerId: '48:8D:36:C8:42:03', uptime: '0d 12h 00m', rxRateMbps: 8.1, txRateMbps: 2.3, status: 'aktif' },
    { id: 'pppoe_04', username: 'dian_1004@iqomedia.id', password: 'dian#2026', profile: 'ISOLIR-POOL', customerId: 'cust_04', customerName: 'Dian Pratama', ipAddress: '10.99.0.14', callerId: '00:25:9E:D1:55:04', uptime: '0d 00h 00m', rxRateMbps: 0, txRateMbps: 0, status: 'isolir' },
  ];
  for (const pp of pppoeSeed) {
    batch.set(doc(db, 'pppoeAccounts', pp.id), {
      ...pp,
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  // 11. Hotspot Vouchers (5 docs)
  const voucherSeed = [
    { id: 'vch_01', code: 'IQO-3J-8841', profileName: 'Paket 3 Jam', durationLabel: '3 Jam', speedLimit: '5M/5M', price: 3000, status: 'tersedia', soldBy: 'Loket Utama' },
    { id: 'vch_02', code: 'IQO-3J-4920', profileName: 'Paket 3 Jam', durationLabel: '3 Jam', speedLimit: '5M/5M', price: 3000, status: 'terpakai', soldBy: 'Kios Mas Hendra' },
    { id: 'vch_03', code: 'IQO-1H-7714', profileName: 'Harian 24 Jam', durationLabel: '24 Jam', speedLimit: '10M/10M', price: 7000, status: 'tersedia', soldBy: 'Loket Utama' },
    { id: 'vch_04', code: 'IQO-7H-3319', profileName: 'Mingguan 7 Hari', durationLabel: '7 Hari', speedLimit: '15M/15M', price: 30000, status: 'tersedia', soldBy: 'Loket Utama' },
    { id: 'vch_05', code: 'IQO-1H-6628', profileName: 'Harian 24 Jam', durationLabel: '24 Jam', speedLimit: '10M/10M', price: 7000, status: 'terpakai', soldBy: 'Warnet Berkah Jaya' },
  ];
  for (const v of voucherSeed) {
    batch.set(doc(db, 'hotspotVouchers', v.id), {
      ...v,
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  // 12. PPPoE Profiles (4 docs)
  const pppoeProfileSeed = [
    { id: 'prof_20m', name: '20M-Home', rateLimit: '20M/20M', localAddress: '10.10.24.1', remotePool: 'pool-pppoe-home', sharedUsers: 1, monthlyPrice: 150000 },
    { id: 'prof_50m', name: '50M-Keluarga', rateLimit: '50M/50M', localAddress: '10.10.24.1', remotePool: 'pool-pppoe-home', sharedUsers: 1, monthlyPrice: 245000 },
    { id: 'prof_100m', name: '100M-UMKM', rateLimit: '100M/100M', localAddress: '10.10.24.1', remotePool: 'pool-pppoe-bisnis', sharedUsers: 1, monthlyPrice: 420000 },
    { id: 'prof_isolir', name: 'ISOLIR-POOL', rateLimit: '64k/64k', localAddress: '10.99.0.1', remotePool: 'pool-isolir', sharedUsers: 1, monthlyPrice: 0 },
  ];
  for (const pf of pppoeProfileSeed) {
    batch.set(doc(db, 'pppoeProfiles', pf.id), {
      ...pf,
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  // 13. Hotspot Profiles (4 docs)
  const hotspotProfileSeed = [
    { id: 'hs_3j', name: 'Paket 3 Jam', durationLabel: '3 Jam', speedLimit: '5M/5M', sharedUsers: 1, price: 3000, validityLabel: '1 Hari' },
    { id: 'hs_1h', name: 'Harian 24 Jam', durationLabel: '24 Jam', speedLimit: '10M/10M', sharedUsers: 1, price: 7000, validityLabel: '2 Hari' },
    { id: 'hs_7h', name: 'Mingguan 7 Hari', durationLabel: '7 Hari', speedLimit: '15M/15M', sharedUsers: 2, price: 30000, validityLabel: '7 Hari' },
    { id: 'hs_30h', name: 'Bulanan Hotspot', durationLabel: '30 Hari', speedLimit: '20M/20M', sharedUsers: 2, price: 85000, validityLabel: '30 Hari' },
  ];
  for (const hp of hotspotProfileSeed) {
    batch.set(doc(db, 'hotspotProfiles', hp.id), {
      ...hp,
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  // 14. MikroTik Router (1 doc)
  batch.set(doc(db, 'mikrotikRouters', 'mk_core_01'), {
    name: 'MikroTik CCR Core RW 05',
    host: '103.145.22.10',
    apiPort: 8728,
    apiMode: 'routeros-api',
    username: 'noc_iqomedia',
    routerOsVersion: 'v7',
    status: 'terputus',
    lastLatencyMs: 0,
    identity: 'CCR2004-IQOMEDIA-Core',
    activePppoe: 4,
    activeHotspot: 12,
    notes: 'Router gateway utama PPPoE & Hotspot RW 05',
    ownerId: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // 15. WA Settings (1 doc)
  const defWa = getDefaultWaSettings();
  batch.set(doc(db, 'waSettings', 'main'), {
    botNumber: defWa.botNumber,
    autoSendInvoice: defWa.autoSendInvoice,
    reminderDaysBeforeDue: defWa.reminderDaysBeforeDue ?? 3,
    autoSendVoucher: defWa.autoSendVoucher,
    autoSendOutage: defWa.autoSendOutage,
    tplPelangganBaru: defWa.tplPelangganBaru,
    tplResetAkun: defWa.tplResetAkun,
    tplTopUpSaldo: defWa.tplTopUpSaldo,
    tplGangguan: defWa.tplGangguan,
    tplVoucher: defWa.tplVoucher,
    tplInvoice: defWa.tplInvoice,
    tplPembayaran: defWa.tplPembayaran,
    tplIsolir: defWa.tplIsolir,
    tplPerpanjangan: defWa.tplPerpanjangan,
    ownerId: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // 16. Inventory Items (6 docs)
  const inventorySeed = [
    { id: 'inv_01', sku: 'ONT-ZTE-F609', name: 'ONT ZTE F609 v5.3 Dual Band', category: 'ONT / Modem', unit: 'unit', stockQty: 14, minStock: 5, unitPrice: 185000, location: 'Gudang Utama NOC', serialOrBatch: 'BATCH-2612-ZTE', condition: 'baru', notes: 'Siap provisioning TR-069 & PPPoE' },
    { id: 'inv_02', sku: 'ONT-HW-8245H5', name: 'ONT Huawei HG8245H5 GPON', category: 'ONT / Modem', unit: 'unit', stockQty: 8, minStock: 5, unitPrice: 210000, location: 'Gudang Utama NOC', serialOrBatch: 'BATCH-2611-HWT', condition: 'baru', notes: 'Stok cadangan paket bisnis & keluarga' },
    { id: 'inv_03', sku: 'FO-DROP-1C', name: 'Kabel Dropcore Fiber 1 Core 3 Seling', category: 'Kabel Fiber', unit: 'meter', stockQty: 1850, minStock: 500, unitPrice: 1150, location: 'Gudang Fiber', serialOrBatch: 'ROLL-DRP-09', condition: 'baru', notes: '2 roll tersisa untuk tarik PSB baru' },
    { id: 'inv_04', sku: 'ODP-PLC-1X8', name: 'Splitter PLC Modular 1:8 SC/UPC', category: 'ODP / Splitter', unit: 'pcs', stockQty: 12, minStock: 6, unitPrice: 65000, location: 'Rak ODP RW 05', serialOrBatch: 'PLC-1X8-A', condition: 'baru', notes: 'Untuk ekspansi ODP RT 03 & RT 04' },
    { id: 'inv_05', sku: 'MK-RB750GR3', name: 'MikroTik hEX RB750Gr3 Router', category: 'MikroTik / Switch', unit: 'unit', stockQty: 3, minStock: 2, unitPrice: 920000, location: 'Lemari NOC', serialOrBatch: 'MK-HEX-2026', condition: 'baru', notes: 'Cadangan failover & distribusi hotspot' },
    { id: 'inv_06', sku: 'ACC-FASTCON-SC', name: 'Fast Connector SC/UPC Biru', category: 'Aksesoris FO', unit: 'pcs', stockQty: 24, minStock: 30, unitPrice: 4500, location: 'Tas Teknisi A', serialOrBatch: 'FC-SC-04', condition: 'baru', notes: 'Stok menipis, perlu restock minggu ini' },
  ];
  for (const inv of inventorySeed) {
    batch.set(doc(db, 'inventory', inv.id), {
      ...inv,
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  // 17. System Settings (1 doc)
  const defSys = getDefaultSystemSettings();
  batch.set(doc(db, 'systemSettings', 'main'), {
    githubRepo: defSys.githubRepo,
    githubBranch: defSys.githubBranch,
    autoCheckUpdate: defSys.autoCheckUpdate,
    lastBackupAt: defSys.lastBackupAt,
    lastCheckedAt: defSys.lastCheckedAt,
    lastKnownCommit: defSys.lastKnownCommit,
    ownerId: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // 18. Voucher Settings (1 doc)
  const defVoucher = getDefaultVoucherSettings();
  batch.set(doc(db, 'voucherSettings', 'main'), {
    prefix: defVoucher.prefix,
    separator: defVoucher.separator,
    codeLength: defVoucher.codeLength,
    charType: defVoucher.charType,
    userMode: defVoucher.userMode,
    includeProfileCode: defVoucher.includeProfileCode,
    defaultCount: defVoucher.defaultCount,
    defaultSoldBy: defVoucher.defaultSoldBy,
    hotspotDnsName: defVoucher.hotspotDnsName,
    cardFooterNote: defVoucher.cardFooterNote,
    showPriceOnCard: defVoucher.showPriceOnCard,
    cardsPerRow: defVoucher.cardsPerRow,
    ownerId: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'seed_initial_data');
  }
}

function isCreatedSameDay(createdAt: Customer['createdAt'], now: Date): boolean {
  if (!createdAt || typeof createdAt.toDate !== 'function') return false;
  const d = createdAt.toDate();
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
}

export async function autoIsolateOverdueCustomers(ctx: {
  customers: Customer[];
  pppoeAccounts: PppoeAccount[];
  devices: AcsDevice[];
  pppoeProfiles?: PppoeProfile[];
  transactions?: FinancialTransaction[];
}): Promise<{
  renewedCount: number;
  renewedTargets: AutoRenewTargetInfo[];
  isolatedCount: number;
  targets: AutoIsolirTargetInfo[];
}> {
  if (!auth.currentUser) {
    return localAutoIsolateOverdueCustomers();
  }

  const now = new Date();
  const todayDay = now.getDate();
  const daysInMonth = getDaysInMonth(now.getFullYear(), now.getMonth());
  const periodKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const periodLabel = new Intl.DateTimeFormat('id-ID', {
    month: 'long',
    year: 'numeric',
  }).format(now);

  const getPendingTx = (customerId: string) =>
    ctx.transactions?.find(
      (t) =>
        t.customerId === customerId &&
        t.category === 'Tagihan Bulanan' &&
        t.status === 'pending'
    );

  // 1. Auto-renew due customers whose prepaid balance >= pending invoice (or monthlyFee)
  const dueAutoRenewCustomers = ctx.customers.filter((c) => {
    if (isCreatedSameDay(c.createdAt, now)) return false;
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
  const overdueCustomers = ctx.customers.filter((c) => {
    if (dueAutoRenewCustomers.some((r) => r.id === c.id)) return false;
    if (c.billingStatus !== 'belum_bayar') return false;
    if (isCreatedSameDay(c.createdAt, now)) return false;
    const effectiveDueDay = Math.min(Math.max(1, c.dueDay || 10), daysInMonth);
    return todayDay > effectiveDueDay;
  });

  if (dueAutoRenewCustomers.length === 0 && overdueCustomers.length === 0) {
    return {
      renewedCount: 0,
      renewedTargets: [],
      isolatedCount: 0,
      targets: [],
    };
  }

  const batch = writeBatch(db);
  const uid = auth.currentUser.uid;
  const fallbackProfile =
    ctx.pppoeProfiles?.find((p) => !p.name.toUpperCase().includes('ISOLIR'))?.name || '20M-Home';

  dueAutoRenewCustomers.forEach((c, idx) => {
    const pendingTx = getPendingTx(c.id);
    const baseFee = pendingTx && pendingTx.amount > 0 ? pendingTx.amount : c.monthlyFee;
    const fee = Math.max(1000, Math.round(baseFee));
    const newBalance = Math.max(0, Math.round((c.balance || 0) - fee));
    renewedIds.add(c.id);
    if (c.pppoeUser) renewedUsers.add(c.pppoeUser.trim().toLowerCase());

    const invoiceNumber = pendingTx?.invoiceNumber || generateInvoiceCode();

    batch.update(doc(db, 'customers', c.id), {
      billingStatus: 'lunas',
      balance: newBalance,
      lastAutoRenewPeriodKey: periodKey,
      updatedAt: serverTimestamp(),
    });

    if (pendingTx) {
      batch.update(doc(db, 'transactions', pendingTx.id), {
        amount: fee,
        paymentMethod: 'Saldo Pelanggan',
        cashierName: 'Auto-Saldo',
        description: sanitizeText(
          pendingTx.description.toLowerCase().includes('prorata')
            ? `${pendingTx.description} (Auto-Saldo)`
            : `Perpanjangan Otomatis Saldo (${periodLabel}) - ${c.fullName}`,
          BLUEPRINT_LIMITS.descriptionMax
        ),
        status: 'lunas',
        updatedAt: serverTimestamp(),
      });
    } else {
      const txId = `tx_renew_${Date.now()}_${idx}`;
      batch.set(doc(db, 'transactions', txId), {
        invoiceNumber,
        type: 'pemasukan',
        category: 'Tagihan Bulanan',
        description: sanitizeText(
          `Perpanjangan Otomatis Saldo (${periodLabel}) - ${c.fullName} (${c.packageName})`,
          BLUEPRINT_LIMITS.descriptionMax
        ),
        customerId: c.id,
        customerName: sanitizeText(c.fullName, BLUEPRINT_LIMITS.nameMax),
        amount: fee,
        paymentMethod: 'Saldo Pelanggan',
        cashierName: 'Auto-Saldo',
        status: 'lunas',
        portalUid: c.portalUid || uid,
        ownerId: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const linkedAcc = ctx.pppoeAccounts.find(
      (a) =>
        a.customerId === c.id ||
        (c.pppoeUser && a.username.trim().toLowerCase() === c.pppoeUser.trim().toLowerCase())
    );
    const restoredProfile =
      linkedAcc && linkedAcc.profile.toUpperCase().includes('ISOLIR')
        ? fallbackProfile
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
  });

  if (renewedIds.size > 0) {
    for (const acc of ctx.pppoeAccounts) {
      const matchByCust = renewedIds.has(acc.customerId);
      const matchByUser = renewedUsers.has(acc.username.trim().toLowerCase());
      if ((matchByCust || matchByUser) && (acc.status === 'isolir' || acc.profile.toUpperCase().includes('ISOLIR'))) {
        batch.update(doc(db, 'pppoeAccounts', acc.id), {
          status: 'offline',
          profile: acc.profile.toUpperCase().includes('ISOLIR') ? fallbackProfile : acc.profile,
          uptime: '0m',
          rxRateMbps: 0,
          txRateMbps: 0,
          updatedAt: serverTimestamp(),
        });
      }
    }
    for (const dev of ctx.devices) {
      const matchByCust = renewedIds.has(dev.customerId);
      const matchByUser = renewedUsers.has(dev.pppoeUser.trim().toLowerCase());
      if ((matchByCust || matchByUser) && (dev.status !== 'online' || dev.rxPowerDbm <= -35)) {
        batch.update(doc(db, 'devices', dev.id), {
          status: 'online',
          rxPowerDbm: dev.rxPowerDbm <= -35 ? -19.5 : dev.rxPowerDbm,
          uptimeSeconds: Math.max(60, dev.uptimeSeconds || 0),
          lastCommand: 'Perpanjangan Otomatis Saldo',
          updatedAt: serverTimestamp(),
        });
      }
    }
  }

  const overdueIds = new Set(overdueCustomers.map((c) => c.id));
  const overdueUsers = new Set(
    overdueCustomers.map((c) => c.pppoeUser.trim().toLowerCase()).filter(Boolean)
  );

  const targets: AutoIsolirTargetInfo[] = overdueCustomers.map((c) => {
    const linkedAcc = ctx.pppoeAccounts.find(
      (a) =>
        a.customerId === c.id ||
        (c.pppoeUser && a.username.trim().toLowerCase() === c.pppoeUser.trim().toLowerCase())
    );
    return {
      customer: { ...c, billingStatus: 'isolir' },
      pppoeUser: linkedAcc?.username || c.pppoeUser,
      mikrotikRouterId: c.mikrotikRouterId || linkedAcc?.mikrotikRouterId,
    };
  });

  for (const c of overdueCustomers) {
    batch.update(doc(db, 'customers', c.id), {
      billingStatus: 'isolir',
      updatedAt: serverTimestamp(),
    });
  }
  for (const acc of ctx.pppoeAccounts) {
    const matchByCust = overdueIds.has(acc.customerId);
    const matchByUser = overdueUsers.has(acc.username.trim().toLowerCase());
    if (matchByCust || matchByUser) {
      batch.update(doc(db, 'pppoeAccounts', acc.id), {
        status: 'isolir',
        profile: 'ISOLIR-POOL',
        uptime: '0m',
        rxRateMbps: 0,
        txRateMbps: 0,
        updatedAt: serverTimestamp(),
      });
    }
  }
  for (const dev of ctx.devices) {
    const matchByCust = overdueIds.has(dev.customerId);
    const matchByUser = overdueUsers.has(dev.pppoeUser.trim().toLowerCase());
    if (matchByCust || matchByUser) {
      batch.update(doc(db, 'devices', dev.id), {
        status: 'los',
        rxPowerDbm: -40.0,
        uptimeSeconds: 0,
        lastCommand: 'Auto-Isolir Jatuh Tempo',
        updatedAt: serverTimestamp(),
      });
    }
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'auto_isolate_overdue_customers');
  }
  return {
    renewedCount: renewedTargets.length,
    renewedTargets,
    isolatedCount: overdueCustomers.length,
    targets,
  };
}

