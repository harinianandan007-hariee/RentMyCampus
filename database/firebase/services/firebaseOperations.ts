import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import * as XLSX from 'xlsx';
import { z } from 'zod';
import { db, handleFirestoreError, OperationType, storage, toIsoString } from '../firebase';
import { DEFAULT_PRINTING_RATES, OFFICIAL_CATEGORIES } from '../../../shared/constants/categories';
import { OFFICIAL_PRODUCTS_SEED } from '../../../shared/constants/catalogueSeed';
import { generateAndUploadInvoicePdf } from './invoicePdf';
import {
  calculateRentalDays,
  resolvePurchaseUnitPrice,
  roundCurrency,
  sanitizeQuantity,
} from '../../../shared/utils/pricing';
import type {
  CartItem,
  Category,
  Invoice,
  Order,
  OrderItemSnapshot,
  PaymentRecord,
  PrintingRates,
  Product,
  ProductClassification,
  UserProfile,
} from '../../../shared/types/database';

function generateDocCode(prefix: string): string {
  const stamp = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  const rand = Math.random().toString(36).slice(2, 7).toUpperCase();
  return `${prefix}-${stamp}-${rand}`;
}

function buildOrderItemsSummary(items: OrderItemSnapshot[]): string {
  if (!items || items.length === 0) return 'Campus Order';
  const totalUnits = items.reduce((sum, item) => sum + Math.max(1, Number(item.quantity || 1)), 0);
  const parts = items.slice(0, 3).map((item) => `${item.productName} × ${item.quantity}`);
  const suffix = items.length > 3 ? ` +${items.length - 3} more` : '';
  return `${totalUnits} item(s): ${parts.join(', ')}${suffix}`.slice(0, 380);
}

export async function recordUserActivity(
  uid: string,
  action: string,
  details: Record<string, unknown> = {}
) {
  try {
    await addDoc(collection(db, 'users', uid, 'activity_history'), {
      action,
      details,
      createdAt: serverTimestamp(),
    });
  } catch {
    // Activity logging is best-effort and must not block login/checkout UX
  }
}

export interface PendingRegistrationDraft {
  fullName: string;
  registerNumber: string;
  role: 'buyer' | 'seller';
  phone?: string | null;
  department?: string | null;
  yearOfStudy?: string | null;
}

export const REGISTER_NUMBER_REGEX = /^[A-Z0-9][A-Z0-9_-]{2,39}$/;

export function normalizeRegisterNumber(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

export function isValidRegisterNumberFormat(raw: string): boolean {
  return REGISTER_NUMBER_REGEX.test(normalizeRegisterNumber(raw));
}

const pendingRegistrationDrafts = new Map<string, PendingRegistrationDraft>();
const inFlightProfileSync = new Map<string, Promise<UserProfile>>();

export function setPendingRegistrationDraft(email: string, draft: PendingRegistrationDraft) {
  const key = email.trim().toLowerCase();
  if (key) pendingRegistrationDrafts.set(key, draft);
}

export function getPendingRegistrationDraft(email: string): PendingRegistrationDraft | undefined {
  const key = email.trim().toLowerCase();
  return key ? pendingRegistrationDrafts.get(key) : undefined;
}

export function clearPendingRegistrationDraft(email: string) {
  const key = email.trim().toLowerCase();
  if (key) pendingRegistrationDrafts.delete(key);
}

function mapUserDocToProfile(id: string, d: Record<string, any>): UserProfile {
  return {
    id,
    uid: d.uid,
    email: d.email,
    fullName: d.fullName,
    registerNumber: d.registerNumber ?? d.collegeId ?? null,
    phone: d.phone ?? null,
    collegeId: d.collegeId ?? d.registerNumber ?? null,
    department: d.department ?? null,
    yearOfStudy: d.yearOfStudy ?? null,
    hostelOrBlock: d.hostelOrBlock ?? null,
    role: d.role,
    status: d.status,
    emailVerified: Boolean(d.emailVerified),
    createdAt: toIsoString(d.createdAt),
    updatedAt: toIsoString(d.updatedAt),
    lastLoginAt: toIsoString(d.lastLoginAt),
  };
}

export async function getUserProfileIfExists(uid: string): Promise<UserProfile | null> {
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    return mapUserDocToProfile(snap.id, snap.data());
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${uid}`);
  }
}

export async function completeRegisterNumberRegistration(params: {
  uid: string;
  email: string;
  fullName: string;
  registerNumber: string;
  indexId: string;
  sealedPayload: string;
  emailVerified: boolean;
  role: 'buyer' | 'seller';
  phone?: string | null;
  department?: string | null;
  yearOfStudy?: string | null;
}): Promise<UserProfile> {
  const normalizedRegNo = normalizeRegisterNumber(params.registerNumber);
  if (!REGISTER_NUMBER_REGEX.test(normalizedRegNo)) {
    throw new Error('Register Number must be 3–40 characters (letters, numbers, hyphens, or underscores).');
  }

  const userRef = doc(db, 'users', params.uid);
  const regRef = doc(db, 'register_numbers', normalizedRegNo);
  const indexRef = doc(db, 'auth_reg_index', params.indexId);
  const normalizedEmail = params.email.trim().toLowerCase();

  try {
    await runTransaction(db, async (tx) => {
      const [userSnap, regSnap, idxSnap] = await Promise.all([
        tx.get(userRef),
        tx.get(regRef),
        tx.get(indexRef),
      ]);

      if (regSnap.exists() && regSnap.data()?.uid !== params.uid) {
        throw new Error('This Register Number is already registered to another account.');
      }
      if (idxSnap.exists() && idxSnap.data()?.uid !== params.uid) {
        throw new Error('This Register Number is already registered to another account.');
      }
      if (userSnap.exists()) {
        throw new Error('An account profile already exists for this user. Please sign in normally.');
      }

      tx.set(userRef, {
        uid: params.uid,
        email: normalizedEmail,
        fullName: params.fullName.trim() || normalizedEmail.split('@')[0] || 'MSAJCE User',
        registerNumber: normalizedRegNo,
        phone: params.phone?.trim() || null,
        collegeId: normalizedRegNo,
        department: params.department || null,
        yearOfStudy: params.yearOfStudy || null,
        hostelOrBlock: null,
        role: params.role,
        status: params.emailVerified ? 'active' : 'pending_verification',
        emailVerified: Boolean(params.emailVerified),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        lastLoginAt: serverTimestamp(),
      });

      tx.set(regRef, {
        registerNumber: normalizedRegNo,
        uid: params.uid,
        createdAt: serverTimestamp(),
      });

      tx.set(indexRef, {
        uid: params.uid,
        sealedPayload: params.sealedPayload,
        createdAt: serverTimestamp(),
      });
    });

    clearPendingRegistrationDraft(normalizedEmail);
    await recordUserActivity(params.uid, 'account_registered', {
      role: params.role,
      registerNumber: normalizedRegNo,
      emailVerified: params.emailVerified,
    });

    const created = await getDoc(userRef);
    return mapUserDocToProfile(created.id, created.data()!);
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes('already registered') ||
        err.message.includes('already exists') ||
        err.message.includes('PERMISSION_DENIED') ||
        err.message.includes('permission-denied'))
    ) {
      if (err.message.includes('already')) {
        throw err;
      }
      throw new Error('This Register Number is already registered or unavailable. Please sign in or verify your details.');
    }
    handleFirestoreError(err, OperationType.WRITE, `users/${params.uid}`);
  }
}

export async function ensureUserProfileDoc(params: {
  uid: string;
  email: string;
  fullName: string;
  emailVerified: boolean;
  role?: 'buyer' | 'seller';
  phone?: string | null;
  collegeId?: string | null;
  department?: string | null;
  yearOfStudy?: string | null;
}): Promise<UserProfile> {
  const existingInFlight = inFlightProfileSync.get(params.uid);
  if (existingInFlight) {
    return existingInFlight;
  }

  const run = (async (): Promise<UserProfile> => {
    const userRef = doc(db, 'users', params.uid);
    try {
      const normalizedEmail = params.email.trim().toLowerCase();
      const snap = await getDoc(userRef);

      if (!snap.exists()) {
        throw new Error('PROFILE_INCOMPLETE');
      }

      const existing = snap.data();
      const updates: Record<string, unknown> = {
        emailVerified: Boolean(params.emailVerified),
        lastLoginAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (existing.status === 'pending_verification' && params.emailVerified) {
        updates.status = 'active';
      }
      await updateDoc(userRef, updates);
      if (normalizedEmail) clearPendingRegistrationDraft(normalizedEmail);
      await recordUserActivity(params.uid, 'user_login', { emailVerified: params.emailVerified });

      const updated = await getDoc(userRef);
      return mapUserDocToProfile(updated.id, updated.data()!);
    } catch (err) {
      if (err instanceof Error && err.message === 'PROFILE_INCOMPLETE') {
        throw err;
      }
      handleFirestoreError(err, OperationType.WRITE, `users/${params.uid}`);
    } finally {
      inFlightProfileSync.delete(params.uid);
    }
  })();

  inFlightProfileSync.set(params.uid, run);
  return run;
}

export async function seedOfficialCatalogueIdempotent(actorUid: string): Promise<{
  categoriesAdded: number;
  productsAdded: number;
  ratesUpdated: boolean;
}> {
  try {
    let categoriesAdded = 0;
    let productsAdded = 0;
    let ratesUpdated = false;

    const [existingCatsSnap, existingProdsSnap, ratesSnap, deliverySnap] = await Promise.all([
      getDocs(collection(db, 'categories')),
      getDocs(collection(db, 'products')),
      getDoc(doc(db, 'system_settings', 'printing_rates')),
      getDoc(doc(db, 'system_settings', 'delivery_policy')),
    ]);

    const existingCatIds = new Set(existingCatsSnap.docs.map((d) => d.id));
    const existingSkus = new Set(
      existingProdsSnap.docs.map((d) => String(d.data().sku || '').trim().toUpperCase()).filter(Boolean)
    );
    const catNameById = new Map(OFFICIAL_CATEGORIES.map((c) => [c.id, c.name]));

    let batch = writeBatch(db);
    let opCount = 0;
    const flushIfNeeded = async () => {
      if (opCount >= 400) {
        await batch.commit();
        batch = writeBatch(db);
        opCount = 0;
      }
    };

    for (const cat of OFFICIAL_CATEGORIES) {
      if (!existingCatIds.has(cat.id)) {
        batch.set(doc(db, 'categories', cat.id), {
          slug: cat.slug,
          name: cat.name,
          sectionNumber: cat.sectionNumber,
          description: cat.description,
          isStationery: cat.isStationery,
          displayOrder: cat.displayOrder,
          isActive: cat.isActive,
          createdAt: serverTimestamp(),
        });
        categoriesAdded += 1;
        opCount += 1;
        await flushIfNeeded();
      }
    }

    const existingRates = ratesSnap.exists() ? ratesSnap.data() : null;
    const isLegacyRate =
      existingRates && Number(existingRates.bw_a4_single) === 2 && Number(existingRates.bw_a4_double) === 3;
    if (!ratesSnap.exists() || isLegacyRate) {
      batch.set(doc(db, 'system_settings', 'printing_rates'), {
        ...DEFAULT_PRINTING_RATES,
        updatedBy: actorUid,
        updatedAt: serverTimestamp(),
      });
      ratesUpdated = true;
      opCount += 1;
      await flushIfNeeded();
    }

    if (!deliverySnap.exists()) {
      batch.set(doc(db, 'system_settings', 'delivery_policy'), {
        campusName: 'Mohamed Sathak A.J. College of Engineering (MSAJCE), Chennai',
        deliveryFee: 0,
        freeClassroomDelivery: true,
        freeTakeaway: true,
        updatedBy: actorUid,
        updatedAt: serverTimestamp(),
      });
      opCount += 1;
      await flushIfNeeded();
    }

    for (const item of OFFICIAL_PRODUCTS_SEED) {
      const skuUpper = item.sku.trim().toUpperCase();
      if (existingSkus.has(skuUpper)) continue;
      const docId = skuUpper.toLowerCase();
      const prodRef = doc(db, 'products', docId);
      const slug = item.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '');

      batch.set(prodRef, {
        sku: skuUpper,
        slug,
        name: item.name,
        description: item.description,
        categoryId: item.categoryId,
        categoryName: catNameById.get(item.categoryId) || item.categoryId,
        classification: item.classification,
        isActive: true,
        isArchived: false,
        isRentalEligible: item.isRentalEligible,
        isPurchaseEligible: item.isPurchaseEligible,
        isStationery: item.isStationery,
        dailyRentalPrice: item.dailyRentalPrice,
        purchasePrice: item.purchasePrice,
        securityDeposit: item.securityDeposit,
        comboKitPrice: item.comboKitPrice,
        trackingMode: 'quantity_based',
        totalQuantity: item.initialStock,
        availableQuantity: item.initialStock,
        rentedQuantity: 0,
        soldQuantity: 0,
        reservedQuantity: 0,
        damagedQuantity: 0,
        unavailableQuantity: 0,
        reorderLevel: item.reorderLevel,
        imageUrl: item.imageUrl,
        comboKitNumber: item.comboKitNumber ?? null,
        comboKitComponents: item.comboKitComponents ?? [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      productsAdded += 1;
      opCount += 1;
      await flushIfNeeded();
    }

    if (opCount > 0) {
      await batch.commit();
    }

    return { categoriesAdded, productsAdded, ratesUpdated };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'products');
  }
}

export async function seedOfficialCategoriesAndSettings(actorUid: string) {
  return seedOfficialCatalogueIdempotent(actorUid);
}

const LEGACY_PLACEHOLDER_PATTERNS = [
  'product_drafting_equipment_1795035500808.jpg',
  'product_calculator_lab_1795035500875.jpg',
  'product_combo_kit_1795035501127.jpg',
  'showcase_electronics_iot_1795032112379.jpg',
  'showcase_stationery_printing_1795032113517.jpg',
  'product_arduino_iot_',
  'product_electronics_components_',
  'product_engineering_drafting_',
  'product_files_office_',
  'product_lab_equipment_',
  'product_robotics_tools_',
  'product_scientific_calculator_',
  'product_stationery_notebooks_',
  'product_combo_kits_',
];

export function isLegacyGenericImage(url: string | null | undefined): boolean {
  if (!url || !url.trim()) return true;
  return LEGACY_PLACEHOLDER_PATTERNS.some((pat) => url.includes(pat));
}

export async function uploadProductImageToStorage(skuOrId: string, file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose a valid image file (JPG, PNG, or WEBP).');
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error('Product image must be 5 MB or smaller.');
  }
  const safeSlug = skuOrId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeFile = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const storageRef = ref(storage, `product-images/${safeSlug}_${Date.now()}_${safeFile}`);
  await uploadBytes(storageRef, file, { contentType: file.type || 'image/jpeg' });
  return getDownloadURL(storageRef);
}

export async function adminSyncOfficialProductImages(actorUid: string): Promise<{
  updatedCount: number;
  skippedCustomCount: number;
}> {
  try {
    const existingProdsSnap = await getDocs(collection(db, 'products'));
    const officialBySku = new Map(
      OFFICIAL_PRODUCTS_SEED.map((item) => [item.sku.trim().toUpperCase(), item])
    );

    let updatedCount = 0;
    let skippedCustomCount = 0;
    let batch = writeBatch(db);
    let opCount = 0;

    const flushIfNeeded = async () => {
      if (opCount >= 400) {
        await batch.commit();
        batch = writeBatch(db);
        opCount = 0;
      }
    };

    for (const prodDoc of existingProdsSnap.docs) {
      const data = prodDoc.data();
      const skuUpper = String(data.sku || '').trim().toUpperCase();
      const official = officialBySku.get(skuUpper);
      if (!official) continue;

      const currentUrl = typeof data.imageUrl === 'string' ? data.imageUrl.trim() : '';
      const isCustomUploaded =
        Boolean(currentUrl) &&
        !isLegacyGenericImage(currentUrl) &&
        !currentUrl.startsWith('/src/assets/');

      if (isCustomUploaded) {
        skippedCustomCount += 1;
        continue;
      }

      if (currentUrl !== official.imageUrl) {
        batch.update(prodDoc.ref, {
          imageUrl: official.imageUrl,
          updatedBy: actorUid,
          updatedAt: serverTimestamp(),
        });
        updatedCount += 1;
        opCount += 1;
        await flushIfNeeded();
      }
    }

    if (opCount > 0) {
      await batch.commit();
    }

    return { updatedCount, skippedCustomCount };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'products');
  }
}

export async function bootstrapSuperAdminInFirestore(params: {
  uid: string;
  email: string;
  fullName: string;
}) {
  const lockRef = doc(db, 'bootstrap_lock', 'singleton');
  const adminRef = doc(db, 'admins', params.uid);
  const userRef = doc(db, 'users', params.uid);
  const approvalRef = doc(collection(db, 'account_approvals'));
  const auditRef = doc(collection(db, 'audit_logs'));

  try {
    await runTransaction(db, async (tx) => {
      const lockSnap = await tx.get(lockRef);
      if (lockSnap.exists()) {
        throw new Error('Initial Super Admin bootstrap has already been completed and permanently locked.');
      }
      const userSnap = await tx.get(userRef);

      tx.set(lockRef, {
        superAdminCreated: true,
        superAdminUserId: params.uid,
        superAdminEmail: params.email,
        completedAt: serverTimestamp(),
      });

      tx.set(adminRef, {
        uid: params.uid,
        email: params.email,
        fullName: params.fullName,
        role: 'super_admin',
        createdAt: serverTimestamp(),
      });

      if (userSnap.exists()) {
        tx.update(userRef, {
          role: 'super_admin',
          status: 'active',
          emailVerified: true,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(userRef, {
          uid: params.uid,
          email: params.email,
          fullName: params.fullName,
          phone: null,
          collegeId: null,
          department: null,
          yearOfStudy: null,
          hostelOrBlock: null,
          role: 'super_admin',
          status: 'active',
          emailVerified: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          lastLoginAt: serverTimestamp(),
        });
      }

      tx.set(approvalRef, {
        userId: params.uid,
        approvalType: 'super_admin_bootstrap',
        status: 'approved',
        reviewedBy: params.uid,
        notes: 'Single-use Super Admin bootstrap claimed via ADMIN_BOOTSTRAP_SECRET',
        createdAt: serverTimestamp(),
      });

      tx.set(auditRef, {
        actorId: params.uid,
        actorEmail: params.email,
        actorRole: 'super_admin',
        action: 'super_admin_bootstrapped',
        entityType: 'admins',
        entityId: params.uid,
        details: { email: params.email },
        createdAt: serverTimestamp(),
      });
    });

    await seedOfficialCategoriesAndSettings(params.uid);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'bootstrap_lock/singleton');
  }
}

export async function getAvailableRentalQuantity(
  productId: string,
  startDate: string,
  endDate: string,
  currentAvailableFallback: number
): Promise<number> {
  if (!startDate || !endDate || endDate < startDate) return 0;
  try {
    const prodSnap = await getDoc(doc(db, 'products', productId));
    if (!prodSnap.exists()) return 0;
    const prodData = prodSnap.data();
    const totalPhysical = Number(prodData.totalQuantity ?? currentAvailableFallback);
    const damaged = Number(prodData.damagedQuantity ?? 0);
    const unavailable = Number(prodData.unavailableQuantity ?? 0);
    const rentPool = Math.max(0, totalPhysical - damaged - unavailable);

    const locksSnap = await getDocs(
      query(collection(db, 'rental_availability'), where('productId', '==', productId))
    );

    const activeStatuses = new Set(['reserved', 'active', 'return_requested', 'overdue']);
    let overlappingQty = 0;
    locksSnap.forEach((bDoc) => {
      const b = bDoc.data();
      if (activeStatuses.has(String(b.status || '')) && b.startDate <= endDate && b.endDate >= startDate) {
        overlappingQty += Number(b.quantity || 0);
      }
    });

    return Math.max(0, rentPool - overlappingQty);
  } catch {
    return currentAvailableFallback;
  }
}

export async function saveBuyerCart(userId: string, items: CartItem[]) {
  try {
    await setDoc(doc(db, 'carts', userId), {
      userId,
      items,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `carts/${userId}`);
  }
}

export async function processAtomicCheckout(params: {
  buyer: UserProfile;
  items: CartItem[];
  deliveryMethod: 'classroom_delivery' | 'takeaway';
  classroomBlock: string | null;
  classroomNumber: string | null;
  buyerNotes: string | null;
}): Promise<{ order: Order; invoice: Invoice; payment: PaymentRecord }> {
  if (params.items.length === 0) {
    throw new Error('Your cart is empty.');
  }
  if (params.deliveryMethod === 'classroom_delivery' && (!params.classroomBlock?.trim() || !params.classroomNumber?.trim())) {
    throw new Error('Classroom block and room number are required for classroom delivery.');
  }

  const sanitizedItems: CartItem[] = params.items.map((item) => ({
    ...item,
    quantity: sanitizeQuantity(item.quantity),
  }));

  // Group requested quantities per productId for clean transaction reads/writes
  const qtyByProduct = new Map<string, { rentalQty: number; purchaseQty: number }>();
  for (const item of sanitizedItems) {
    const entry = qtyByProduct.get(item.productId) || { rentalQty: 0, purchaseQty: 0 };
    if (item.itemMode === 'rental') entry.rentalQty += item.quantity;
    else entry.purchaseQty += item.quantity;
    qtyByProduct.set(item.productId, entry);
  }

  // Pre-check date overlaps for rentals outside transaction (since Firestore transactions don't run arbitrary queries)
  for (const item of sanitizedItems) {
    if (item.itemMode === 'rental') {
      const days = calculateRentalDays(item.rentalStartDate, item.rentalEndDate);
      if (!item.rentalStartDate || !item.rentalEndDate || days <= 0) {
        throw new Error(`Invalid rental date range for ${item.productName}.`);
      }
      const availForDates = await getAvailableRentalQuantity(
        item.productId,
        item.rentalStartDate,
        item.rentalEndDate,
        item.quantity
      );
      if (availForDates < item.quantity) {
        throw new Error(`Only ${availForDates} unit(s) of ${item.productName} available for ${item.rentalStartDate} to ${item.rentalEndDate}.`);
      }
    }
  }

  const orderRef = doc(collection(db, 'orders'));
  const paymentRef = doc(collection(db, 'payment_records'));
  const invoiceRef = doc(collection(db, 'invoices'));
  const orderNumber = generateDocCode('RMC-ORD');
  const invoiceNumber = generateDocCode('RMC-INV');
  const receiptNumber = generateDocCode('RMC-RCP');
  const referenceCode = generateDocCode('DEMO-UPI');
  const nowIso = new Date().toISOString();

  let builtOrder!: Order;
  let builtInvoice!: Invoice;
  let builtPayment!: PaymentRecord;

  try {
    await runTransaction(db, async (tx) => {
      const productDocs = new Map<string, Product>();

      for (const productId of qtyByProduct.keys()) {
        const pRef = doc(db, 'products', productId);
        const pSnap = await tx.get(pRef);
        if (!pSnap.exists()) {
          throw new Error(`Product ${productId} was not found.`);
        }
        const pd = pSnap.data();
        productDocs.set(productId, {
          ...(pd as Product),
          id: pSnap.id,
          createdAt: toIsoString(pd.createdAt),
          updatedAt: toIsoString(pd.updatedAt),
        });
      }

      let rentalSubtotal = 0;
      let purchaseSubtotal = 0;
      let depositTotal = 0;
      let hasRental = false;
      let hasPurchase = false;
      const orderItems: OrderItemSnapshot[] = [];
      const invoiceItems: Invoice['items'] = [];

      // Validate stock & calculate exact authoritative totals from Firestore product records
      for (const ci of sanitizedItems) {
        const p = productDocs.get(ci.productId)!;
        if (!p.isActive || p.isArchived) {
          throw new Error(`${p.name} is currently unavailable.`);
        }

        if (ci.itemMode === 'rental') {
          hasRental = true;
          if (!p.isRentalEligible || p.dailyRentalPrice == null) {
            throw new Error(`${p.name} is not eligible for rental.`);
          }
          const days = calculateRentalDays(ci.rentalStartDate, ci.rentalEndDate);
          if (days <= 0) {
            throw new Error(`Invalid rental date range for ${p.name}.`);
          }
          const unitPrice = roundCurrency(Number(p.dailyRentalPrice));
          const lineSub = roundCurrency(unitPrice * days * ci.quantity);
          const depUnit = roundCurrency(Number(p.securityDeposit || 0));
          const depSub = roundCurrency(depUnit * ci.quantity);

          rentalSubtotal = roundCurrency(rentalSubtotal + lineSub);
          depositTotal = roundCurrency(depositTotal + depSub);

          orderItems.push({
            productId: p.id,
            itemMode: 'rental',
            productName: p.name,
            quantity: ci.quantity,
            unitPrice,
            rentalDays: days,
            rentalStartDate: ci.rentalStartDate,
            rentalEndDate: ci.rentalEndDate,
            lineSubtotal: lineSub,
            depositPerUnit: depUnit,
            depositSubtotal: depSub,
          });
          invoiceItems.push({
            description: `${p.name} (${ci.rentalStartDate} to ${ci.rentalEndDate})`,
            itemType: 'rental',
            quantity: ci.quantity,
            rentalDays: days,
            unitPrice,
            depositAmount: depSub,
            lineTotal: roundCurrency(lineSub + depSub),
          });
        } else {
          hasPurchase = true;
          if (!p.isPurchaseEligible && p.classification !== 'combo_kit') {
            throw new Error(`${p.name} is not eligible for outright purchase.`);
          }
          const unitPrice = resolvePurchaseUnitPrice(p);
          const lineSub = roundCurrency(unitPrice * ci.quantity);
          purchaseSubtotal = roundCurrency(purchaseSubtotal + lineSub);

          orderItems.push({
            productId: p.id,
            itemMode: 'purchase',
            productName: p.name,
            quantity: ci.quantity,
            unitPrice,
            rentalDays: null,
            rentalStartDate: null,
            rentalEndDate: null,
            lineSubtotal: lineSub,
            depositPerUnit: 0,
            depositSubtotal: 0,
          });
          invoiceItems.push({
            description: p.name,
            itemType: 'purchase',
            quantity: ci.quantity,
            rentalDays: null,
            unitPrice,
            depositAmount: 0,
            lineTotal: lineSub,
          });
        }
      }

      // Check & apply stock updates once per unique product
      for (const [productId, reqQty] of qtyByProduct.entries()) {
        const p = productDocs.get(productId)!;
        const needed = reqQty.rentalQty + reqQty.purchaseQty;
        if (p.availableQuantity < needed) {
          throw new Error(`Insufficient stock for ${p.name}. Available: ${p.availableQuantity}, requested: ${needed}.`);
        }

        const newAvailable = Math.floor(p.availableQuantity - needed);
        const newReserved = Math.floor((p.reservedQuantity || 0) + reqQty.rentalQty);
        const newRented = Math.floor((p.rentedQuantity || 0) + reqQty.rentalQty);
        const newSold = Math.floor((p.soldQuantity || 0) + reqQty.purchaseQty);
        const newTotal = Math.floor(p.totalQuantity - reqQty.purchaseQty);

        tx.update(doc(db, 'products', productId), {
          availableQuantity: newAvailable,
          reservedQuantity: newReserved,
          rentedQuantity: newRented,
          soldQuantity: newSold,
          totalQuantity: newTotal,
          updatedAt: serverTimestamp(),
        });

        const movementRef = doc(collection(db, 'stock_movements'));
        tx.set(movementRef, {
          productId,
          productName: p.name,
          sku: p.sku,
          movementType: reqQty.rentalQty > 0 ? 'reservation' : 'checkout_sale',
          quantityDelta: -needed,
          previousAvailable: p.availableQuantity,
          newAvailable,
          reason: `Order ${orderNumber}`,
          referenceType: 'order',
          referenceId: orderRef.id,
          performedBy: params.buyer.uid,
          createdAt: serverTimestamp(),
        });
      }

      const orderType: Order['orderType'] =
        hasRental && hasPurchase ? 'mixed' : hasRental ? 'rental' : 'purchase';
      const totalPayable = roundCurrency(rentalSubtotal + purchaseSubtotal + depositTotal);

      const orderDocData = {
        orderNumber,
        buyerId: params.buyer.uid,
        buyerName: params.buyer.fullName,
        buyerEmail: params.buyer.email,
        buyerCollegeId: params.buyer.collegeId,
        orderType,
        status: 'confirmed',
        deliveryMethod: params.deliveryMethod,
        classroomBlock: params.deliveryMethod === 'classroom_delivery' ? params.classroomBlock : null,
        classroomNumber: params.deliveryMethod === 'classroom_delivery' ? params.classroomNumber : null,
        deliveryFee: 0,
        rentalSubtotal,
        purchaseSubtotal,
        printingSubtotal: 0,
        depositTotal,
        totalPayable,
        items: orderItems,
        buyerNotes: params.buyerNotes || null,
        cancellationReason: null,
        modificationRequestNotes: null,
        invoiceId: invoiceRef.id,
        invoiceNumber,
        paymentId: paymentRef.id,
        receiptNumber,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      tx.set(orderRef, orderDocData);

      tx.set(doc(collection(db, 'orders', orderRef.id, 'status_history')), {
        status: 'confirmed',
        changedBy: params.buyer.uid,
        notes: 'Order placed with Paid (Demo) simulated UPI checkout',
        createdAt: serverTimestamp(),
      });

      // Rental bookings & deposit ledger entries
      for (const item of orderItems) {
        if (item.itemMode === 'rental' && item.productId) {
          const p = productDocs.get(item.productId)!;
          const bookingRef = doc(collection(db, 'rental_bookings'));
          tx.set(bookingRef, {
            orderId: orderRef.id,
            orderNumber,
            buyerId: params.buyer.uid,
            buyerName: params.buyer.fullName,
            buyerEmail: params.buyer.email,
            productId: p.id,
            productName: p.name,
            sku: p.sku,
            quantity: item.quantity,
            startDate: item.rentalStartDate,
            endDate: item.rentalEndDate,
            rentalDays: item.rentalDays,
            dailyRate: item.unitPrice,
            rentalCharge: item.lineSubtotal,
            depositAmount: item.depositSubtotal,
            status: 'reserved',
            returnedAt: null,
            inspection: null,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });

          tx.set(doc(db, 'rental_availability', bookingRef.id), {
            productId: p.id,
            orderId: orderRef.id,
            bookingId: bookingRef.id,
            buyerId: params.buyer.uid,
            quantity: item.quantity,
            startDate: item.rentalStartDate,
            endDate: item.rentalEndDate,
            status: 'reserved',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });

          tx.set(doc(collection(db, 'rental_bookings', bookingRef.id, 'status_history')), {
            status: 'reserved',
            changedBy: params.buyer.uid,
            notes: `Reserved via ${orderNumber}`,
            createdAt: serverTimestamp(),
          });

          if (item.depositSubtotal > 0) {
            tx.set(doc(collection(db, 'deposit_transactions')), {
              rentalBookingId: bookingRef.id,
              orderId: orderRef.id,
              buyerId: params.buyer.uid,
              transactionType: 'collected_demo',
              amount: item.depositSubtotal,
              status: 'held',
              notes: `Refundable deposit held for ${p.name} (${orderNumber})`,
              createdAt: serverTimestamp(),
            });
          }
        }
      }

      const paymentDocData = {
        orderId: orderRef.id,
        orderNumber,
        buyerId: params.buyer.uid,
        buyerName: params.buyer.fullName,
        paymentMethod: 'demo_upi' as const,
        isDemo: true,
        demoLabel: 'Paid (Demo) — Simulated UPI Payment',
        referenceCode,
        receiptNumber,
        amount: totalPayable,
        securityDepositAmount: depositTotal,
        status: 'demo_paid' as const,
        receiptStoragePath: null,
        receiptUrl: null,
        paidAt: serverTimestamp(),
      };
      tx.set(paymentRef, paymentDocData);

      const invoiceDocData = {
        invoiceNumber,
        receiptNumber,
        orderId: orderRef.id,
        orderNumber,
        paymentId: paymentRef.id,
        buyerId: params.buyer.uid,
        buyerName: params.buyer.fullName,
        buyerEmail: params.buyer.email,
        buyerCollegeId: params.buyer.collegeId,
        rentalCharges: rentalSubtotal,
        purchaseCharges: purchaseSubtotal,
        printingCharges: 0,
        securityDeposit: depositTotal,
        deliveryFee: 0,
        totalAmount: totalPayable,
        paymentStatus: 'Paid (Demo)',
        demoDisclosure: 'Simulated UPI Demo Payment — No real money transfer occurred.',
        items: invoiceItems,
        pdfStoragePath: null,
        pdfUrl: null,
        issuedAt: serverTimestamp(),
      };
      tx.set(invoiceRef, invoiceDocData);

      // Clear cart inside same atomic transaction
      tx.set(doc(db, 'carts', params.buyer.uid), {
        userId: params.buyer.uid,
        items: [],
        updatedAt: serverTimestamp(),
      });

      // Publish classroom delivery orders to the live Rapido-Captain Volunteer dispatch pool
      if (params.deliveryMethod === 'classroom_delivery') {
        const destination =
          `${params.classroomBlock || ''} ${params.classroomNumber || ''}`.trim() || 'Campus Classroom';
        tx.set(doc(db, 'delivery_assignments', orderRef.id), {
          taskType: 'delivery',
          orderId: orderRef.id,
          orderNumber,
          printRequestId: null,
          requestNumber: null,
          rentalBookingId: null,
          buyerId: params.buyer.uid,
          volunteerId: null,
          volunteerName: null,
          volunteerPhone: null,
          volunteerDepartment: null,
          assignedBy: 'system_dispatch',
          pickupLocation: 'RentMyCampus Desk (MSAJCE)',
          classroomDestination: destination,
          buyerNameMasked: params.buyer.fullName,
          itemsSummary: buildOrderItemsSummary(orderItems),
          orderTotal: totalPayable,
          status: 'Open',
          issueNotes: null,
          handedOverTo: null,
          confirmationNote: null,
          assignedAt: serverTimestamp(),
          acceptedAt: null,
          pickedUpAt: null,
          outForDeliveryAt: null,
          deliveredAt: null,
          updatedAt: serverTimestamp(),
        });
      }

      // Notify buyer
      tx.set(doc(collection(db, 'notifications')), {
        userId: params.buyer.uid,
        title: `Order Confirmed: ${orderNumber}`,
        body: `Your Paid (Demo) order (${referenceCode}) is confirmed. Receipt ${receiptNumber} & Invoice ${invoiceNumber} saved.`,
        category: 'order',
        referenceType: 'order',
        referenceId: orderRef.id,
        isRead: false,
        readAt: null,
        createdAt: serverTimestamp(),
      });

      tx.set(doc(collection(db, 'audit_logs')), {
        actorId: params.buyer.uid,
        actorEmail: params.buyer.email,
        actorRole: params.buyer.role,
        action: 'buyer_checkout_completed',
        entityType: 'orders',
        entityId: orderRef.id,
        details: { orderNumber, totalPayable, referenceCode },
        createdAt: serverTimestamp(),
      });

      builtOrder = {
        ...orderDocData,
        id: orderRef.id,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      builtPayment = {
        ...paymentDocData,
        id: paymentRef.id,
        paidAt: nowIso,
      };
      builtInvoice = {
        ...invoiceDocData,
        id: invoiceRef.id,
        issuedAt: nowIso,
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'orders');
  }

  // Archive Invoice/Receipt PDF to Firebase Storage asynchronously so checkout redirects without stalling
  void generateAndUploadInvoicePdf(builtInvoice, builtPayment)
    .then(async ({ pdfStoragePath, pdfUrl }) => {
      await Promise.all([
        updateDoc(invoiceRef, { pdfStoragePath, pdfUrl }),
        updateDoc(paymentRef, { receiptStoragePath: pdfStoragePath, receiptUrl: pdfUrl }),
      ]);
    })
    .catch((pdfErr) => {
      console.warn('Invoice PDF upload skipped (Firestore order & invoice saved):', pdfErr);
    });

  return { order: builtOrder, invoice: builtInvoice, payment: builtPayment };
}

export function computePrintingPrice(
  rates: PrintingRates,
  params: {
    paperSize: 'A4' | 'A3';
    colorMode: 'bw' | 'color';
    duplexMode: 'single_sided' | 'double_sided';
    pageCount: number;
    copies: number;
    serviceType: 'standard_print' | 'lab_record_print' | 'binding_only' | 'print_and_bind';
    bindingType: 'none' | 'spiral' | 'soft_bind' | 'hard_bind';
  }
): number {
  const cleanPages = Math.max(1, Math.floor(Number(params.pageCount) || 1));
  const cleanCopies = Math.max(1, Math.floor(Number(params.copies) || 1));

  let perPage = rates.bw_a4_single;
  if (params.paperSize === 'A3') {
    perPage = params.colorMode === 'color' ? rates.color_a3_single : rates.bw_a3_single;
  } else if (params.colorMode === 'color') {
    perPage = params.duplexMode === 'double_sided' ? rates.color_a4_double : rates.color_a4_single;
  } else {
    perPage = params.duplexMode === 'double_sided' ? rates.bw_a4_double : rates.bw_a4_single;
  }

  const printCost = params.serviceType === 'binding_only' ? 0 : cleanPages * perPage * cleanCopies;
  const bindFee =
    params.bindingType === 'spiral'
      ? rates.binding_spiral
      : params.bindingType === 'soft_bind'
        ? rates.binding_soft
        : params.bindingType === 'hard_bind'
          ? rates.binding_hard
          : 0;
  const surcharge = params.serviceType === 'lab_record_print' ? rates.lab_record_surcharge * cleanCopies : 0;
  return roundCurrency(printCost + bindFee * cleanCopies + surcharge);
}

export async function createPrintRequestWithDemoPayment(params: {
  buyer: UserProfile;
  title: string;
  serviceType: 'standard_print' | 'lab_record_print' | 'binding_only' | 'print_and_bind';
  colorMode: 'bw' | 'color';
  duplexMode: 'single_sided' | 'double_sided';
  paperSize: 'A4' | 'A3';
  pageRange: string;
  pageCount: number;
  copies: number;
  bindingType: 'none' | 'spiral' | 'soft_bind' | 'hard_bind';
  deliveryMethod: 'classroom_delivery' | 'takeaway';
  classroomBlock: string | null;
  classroomNumber: string | null;
  instructions: string | null;
  pdfFile: File;
  rates: PrintingRates;
}): Promise<{ requestNumber: string; order: Order; invoice: Invoice; payment: PaymentRecord }> {
  const cleanPageCount = Math.max(1, Math.floor(Number(params.pageCount) || 1));
  const cleanCopies = Math.max(1, Math.floor(Number(params.copies) || 1));
  const safeName = params.pdfFile.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const storagePath = `print-files/${params.buyer.uid}/${Date.now()}_${safeName}`;
  const fileRef = ref(storage, storagePath);

  await uploadBytes(fileRef, params.pdfFile, { contentType: 'application/pdf' });
  const pdfUrl = await getDownloadURL(fileRef);

  const calculatedPrice = computePrintingPrice(params.rates, {
    paperSize: params.paperSize,
    colorMode: params.colorMode,
    duplexMode: params.duplexMode,
    pageCount: cleanPageCount,
    copies: cleanCopies,
    serviceType: params.serviceType,
    bindingType: params.bindingType,
  });

  const orderRef = doc(collection(db, 'orders'));
  const printRef = doc(collection(db, 'print_requests'));
  const paymentRef = doc(collection(db, 'payment_records'));
  const invoiceRef = doc(collection(db, 'invoices'));

  const orderNumber = generateDocCode('RMC-PRT-ORD');
  const requestNumber = generateDocCode('RMC-PRT');
  const invoiceNumber = generateDocCode('RMC-INV');
  const receiptNumber = generateDocCode('RMC-RCP');
  const referenceCode = generateDocCode('DEMO-UPI');
  const nowIso = new Date().toISOString();

  let builtOrder!: Order;
  let builtInvoice!: Invoice;
  let builtPayment!: PaymentRecord;

  try {
    const batch = writeBatch(db);

    const orderDocData = {
      orderNumber,
      buyerId: params.buyer.uid,
      buyerName: params.buyer.fullName,
      buyerEmail: params.buyer.email,
      buyerCollegeId: params.buyer.collegeId,
      orderType: 'printing' as const,
      status: 'confirmed',
      deliveryMethod: params.deliveryMethod,
      classroomBlock: params.deliveryMethod === 'classroom_delivery' ? params.classroomBlock : null,
      classroomNumber: params.deliveryMethod === 'classroom_delivery' ? params.classroomNumber : null,
      deliveryFee: 0,
      rentalSubtotal: 0,
      purchaseSubtotal: 0,
      printingSubtotal: calculatedPrice,
      depositTotal: 0,
      totalPayable: calculatedPrice,
      items: [
        {
          productId: null,
          itemMode: 'printing' as const,
          productName: `Printing: ${params.title}`,
          quantity: cleanCopies,
          unitPrice: roundCurrency(calculatedPrice / cleanCopies),
          rentalDays: null,
          rentalStartDate: null,
          rentalEndDate: null,
          lineSubtotal: calculatedPrice,
          depositPerUnit: 0,
          depositSubtotal: 0,
        },
      ],
      buyerNotes: params.instructions || null,
      cancellationReason: null,
      modificationRequestNotes: null,
      invoiceId: invoiceRef.id,
      invoiceNumber,
      paymentId: paymentRef.id,
      receiptNumber,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    batch.set(orderRef, orderDocData);

    batch.set(printRef, {
      requestNumber,
      orderId: orderRef.id,
      buyerId: params.buyer.uid,
      buyerName: params.buyer.fullName,
      buyerEmail: params.buyer.email,
      title: params.title.trim(),
      serviceType: params.serviceType,
      colorMode: params.colorMode,
      duplexMode: params.duplexMode,
      paperSize: params.paperSize,
      pageRange: params.pageRange.trim() || 'All',
      pageCount: cleanPageCount,
      copies: cleanCopies,
      bindingType: params.bindingType,
      deliveryMethod: params.deliveryMethod,
      classroomBlock: params.deliveryMethod === 'classroom_delivery' ? params.classroomBlock : null,
      classroomNumber: params.deliveryMethod === 'classroom_delivery' ? params.classroomNumber : null,
      instructions: params.instructions?.trim() || null,
      calculatedPrice,
      pdfStoragePath: storagePath,
      pdfFilename: params.pdfFile.name,
      pdfSizeBytes: params.pdfFile.size,
      pdfUrl,
      status: 'submitted',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const paymentData = {
      orderId: orderRef.id,
      orderNumber,
      buyerId: params.buyer.uid,
      buyerName: params.buyer.fullName,
      paymentMethod: 'demo_upi' as const,
      isDemo: true,
      demoLabel: 'Paid (Demo) — Simulated UPI Payment',
      referenceCode,
      receiptNumber,
      amount: calculatedPrice,
      securityDepositAmount: 0,
      status: 'demo_paid' as const,
      receiptStoragePath: null,
      receiptUrl: null,
      paidAt: serverTimestamp(),
    };
    batch.set(paymentRef, paymentData);

    const invoiceData = {
      invoiceNumber,
      receiptNumber,
      orderId: orderRef.id,
      orderNumber,
      paymentId: paymentRef.id,
      buyerId: params.buyer.uid,
      buyerName: params.buyer.fullName,
      buyerEmail: params.buyer.email,
      buyerCollegeId: params.buyer.collegeId,
      rentalCharges: 0,
      purchaseCharges: 0,
      printingCharges: calculatedPrice,
      securityDeposit: 0,
      deliveryFee: 0,
      totalAmount: calculatedPrice,
      paymentStatus: 'Paid (Demo)',
      demoDisclosure: 'Simulated UPI Demo Payment — No real money transfer occurred.',
      items: [
        {
          description: `Printing (${cleanPageCount}p × ${cleanCopies}, ${params.colorMode.toUpperCase()}, ${params.paperSize}, ${params.bindingType}): ${params.title}`,
          itemType: 'printing',
          quantity: cleanCopies,
          rentalDays: null,
          unitPrice: roundCurrency(calculatedPrice / cleanCopies),
          depositAmount: 0,
          lineTotal: calculatedPrice,
        },
      ],
      pdfStoragePath: null,
      pdfUrl: null,
      issuedAt: serverTimestamp(),
    };
    batch.set(invoiceRef, invoiceData);

    if (params.deliveryMethod === 'classroom_delivery') {
      const destination =
        `${params.classroomBlock || ''} ${params.classroomNumber || ''}`.trim() || 'Campus Classroom';
      batch.set(doc(db, 'delivery_assignments', orderRef.id), {
        taskType: 'delivery',
        orderId: orderRef.id,
        orderNumber,
        printRequestId: printRef.id,
        requestNumber,
        rentalBookingId: null,
        buyerId: params.buyer.uid,
        volunteerId: null,
        volunteerName: null,
        volunteerPhone: null,
        volunteerDepartment: null,
        assignedBy: 'system_dispatch',
        pickupLocation: 'RentMyCampus Desk (MSAJCE)',
        classroomDestination: destination,
        buyerNameMasked: params.buyer.fullName,
        itemsSummary: `Print: ${params.title.trim()} (${cleanCopies}×, ${cleanPageCount}p)`.slice(0, 380),
        orderTotal: calculatedPrice,
        status: 'Open',
        issueNotes: null,
        handedOverTo: null,
        confirmationNote: null,
        assignedAt: serverTimestamp(),
        acceptedAt: null,
        pickedUpAt: null,
        outForDeliveryAt: null,
        deliveredAt: null,
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(doc(collection(db, 'notifications')), {
      userId: params.buyer.uid,
      title: `Print Job Submitted: ${requestNumber}`,
      body: `Paid (Demo) ₹${calculatedPrice.toFixed(2)} (${referenceCode}). Receipt ${receiptNumber} ready.`,
      category: 'printing',
      referenceType: 'print_request',
      referenceId: printRef.id,
      isRead: false,
      readAt: null,
      createdAt: serverTimestamp(),
    });

    await batch.commit();

    builtOrder = { ...orderDocData, id: orderRef.id, createdAt: nowIso, updatedAt: nowIso };
    builtInvoice = { ...invoiceData, id: invoiceRef.id, issuedAt: nowIso };
    builtPayment = { ...paymentData, id: paymentRef.id, paidAt: nowIso };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'print_requests');
  }

  void generateAndUploadInvoicePdf(builtInvoice, builtPayment)
    .then(async ({ pdfStoragePath, pdfUrl: invPdfUrl }) => {
      await Promise.all([
        updateDoc(invoiceRef, { pdfStoragePath, pdfUrl: invPdfUrl }),
        updateDoc(paymentRef, { receiptStoragePath: pdfStoragePath, receiptUrl: invPdfUrl }),
      ]);
    })
    .catch((pdfErr) => {
      console.warn('Printing invoice PDF upload skipped:', pdfErr);
    });

  return { requestNumber, order: builtOrder, invoice: builtInvoice, payment: builtPayment };
}

export async function buyerRequestOrderAction(params: {
  orderId: string;
  buyerId: string;
  action: 'request_cancellation' | 'request_modification';
  reason: string;
}) {
  try {
    const status = params.action === 'request_cancellation' ? 'cancellation_requested' : 'modification_requested';
    const orderRef = doc(db, 'orders', params.orderId);
    await updateDoc(orderRef, {
      status,
      ...(params.action === 'request_cancellation'
        ? { cancellationReason: params.reason.trim() }
        : { modificationRequestNotes: params.reason.trim() }),
      updatedAt: serverTimestamp(),
    });
    await addDoc(collection(db, 'orders', params.orderId, 'status_history'), {
      status,
      changedBy: params.buyerId,
      notes: params.reason.trim(),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `orders/${params.orderId}`);
  }
}

export async function buyerRequestRentalReturn(bookingId: string, buyerId: string) {
  try {
    await updateDoc(doc(db, 'rental_bookings', bookingId), {
      status: 'return_requested',
      updatedAt: serverTimestamp(),
    });
    const availRef = doc(db, 'rental_availability', bookingId);
    const availSnap = await getDoc(availRef).catch(() => null);
    if (availSnap?.exists()) {
      await updateDoc(availRef, {
        status: 'return_requested',
        updatedAt: serverTimestamp(),
      }).catch(() => undefined);
    }
    await addDoc(collection(db, 'rental_bookings', bookingId, 'status_history'), {
      status: 'return_requested',
      changedBy: buyerId,
      notes: 'Buyer requested equipment return / collection',
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `rental_bookings/${bookingId}`);
  }
}

export async function adminUpsertProduct(params: {
  actor: UserProfile;
  id?: string | null;
  sku: string;
  name: string;
  description: string;
  categoryId: string;
  categoryName: string;
  classification: ProductClassification;
  isRentalEligible: boolean;
  isPurchaseEligible: boolean;
  isStationery: boolean;
  dailyRentalPrice: number | null;
  purchasePrice: number | null;
  securityDeposit: number;
  comboKitPrice: number | null;
  reorderLevel: number;
  initialStock: number;
  imageUrl: string | null;
}) {
  const slug = params.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');

  try {
    if (params.id) {
      const pRef = doc(db, 'products', params.id);
      const existingSnap = await getDoc(pRef);
      if (!existingSnap.exists()) throw new Error('Product not found.');
      const prev = existingSnap.data();

      await updateDoc(pRef, {
        sku: params.sku.trim(),
        slug,
        name: params.name.trim(),
        description: params.description.trim(),
        categoryId: params.categoryId,
        categoryName: params.categoryName,
        classification: params.classification,
        isRentalEligible: params.isRentalEligible,
        isPurchaseEligible: params.isPurchaseEligible,
        isStationery: params.isStationery,
        dailyRentalPrice: params.dailyRentalPrice,
        purchasePrice: params.purchasePrice,
        securityDeposit: params.securityDeposit,
        comboKitPrice: params.comboKitPrice,
        reorderLevel: Math.floor(params.reorderLevel),
        imageUrl: params.imageUrl,
        updatedAt: serverTimestamp(),
      });

      if (
        prev.dailyRentalPrice !== params.dailyRentalPrice ||
        prev.purchasePrice !== params.purchasePrice ||
        prev.securityDeposit !== params.securityDeposit ||
        prev.comboKitPrice !== params.comboKitPrice
      ) {
        await addDoc(collection(db, 'products', params.id, 'price_history'), {
          previousDailyRentalPrice: prev.dailyRentalPrice ?? null,
          newDailyRentalPrice: params.dailyRentalPrice,
          previousPurchasePrice: prev.purchasePrice ?? null,
          newPurchasePrice: params.purchasePrice,
          previousSecurityDeposit: prev.securityDeposit ?? 0,
          newSecurityDeposit: params.securityDeposit,
          previousComboKitPrice: prev.comboKitPrice ?? null,
          newComboKitPrice: params.comboKitPrice,
          changedBy: params.actor.uid,
          createdAt: serverTimestamp(),
        });
      }
    } else {
      const pRef = doc(collection(db, 'products'));
      const qty = Math.max(0, Math.floor(params.initialStock));
      await setDoc(pRef, {
        sku: params.sku.trim(),
        slug,
        name: params.name.trim(),
        description: params.description.trim(),
        categoryId: params.categoryId,
        categoryName: params.categoryName,
        classification: params.classification,
        isActive: true,
        isArchived: false,
        isRentalEligible: params.isRentalEligible,
        isPurchaseEligible: params.isPurchaseEligible,
        isStationery: params.isStationery,
        dailyRentalPrice: params.dailyRentalPrice,
        purchasePrice: params.purchasePrice,
        securityDeposit: params.securityDeposit,
        comboKitPrice: params.comboKitPrice,
        trackingMode: 'quantity_based',
        totalQuantity: qty,
        availableQuantity: qty,
        rentedQuantity: 0,
        soldQuantity: 0,
        reservedQuantity: 0,
        damagedQuantity: 0,
        unavailableQuantity: 0,
        reorderLevel: Math.floor(params.reorderLevel),
        imageUrl: params.imageUrl,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (qty > 0) {
        await addDoc(collection(db, 'stock_movements'), {
          productId: pRef.id,
          productName: params.name.trim(),
          sku: params.sku.trim(),
          movementType: 'initial_intake',
          quantityDelta: qty,
          previousAvailable: 0,
          newAvailable: qty,
          reason: 'Initial product intake',
          referenceType: 'product',
          referenceId: pRef.id,
          performedBy: params.actor.uid,
          createdAt: serverTimestamp(),
        });
      }
    }

    await addDoc(collection(db, 'audit_logs'), {
      actorId: params.actor.uid,
      actorEmail: params.actor.email,
      actorRole: params.actor.role,
      action: params.id ? 'admin_update_product' : 'admin_create_product',
      entityType: 'products',
      entityId: params.id || null,
      details: { sku: params.sku, name: params.name },
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'products');
  }
}

export async function adminAdjustStock(params: {
  actor: UserProfile;
  productId: string;
  delta: number;
  reason: string;
}) {
  const pRef = doc(db, 'products', params.productId);
  let becameAvailable = false;
  let productName = '';

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(pRef);
      if (!snap.exists()) throw new Error('Product not found.');
      const p = snap.data();
      productName = p.name;
      const prevAvail = Number(p.availableQuantity || 0);
      const prevTotal = Number(p.totalQuantity || 0);
      const newAvail = Math.max(0, Math.floor(prevAvail + params.delta));
      const newTotal = Math.max(0, Math.floor(prevTotal + params.delta));
      becameAvailable = prevAvail === 0 && newAvail > 0;

      tx.update(pRef, {
        availableQuantity: newAvail,
        totalQuantity: newTotal,
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(collection(db, 'stock_movements')), {
        productId: params.productId,
        productName: p.name,
        sku: p.sku,
        movementType: params.delta > 0 ? 'restock' : 'adjustment_reduce',
        quantityDelta: Math.floor(params.delta),
        previousAvailable: prevAvail,
        newAvailable: newAvail,
        reason: params.reason.trim() || 'Admin stock adjustment',
        referenceType: 'product',
        referenceId: params.productId,
        performedBy: params.actor.uid,
        createdAt: serverTimestamp(),
      });
    });

    if (becameAvailable) {
      const subsSnap = await getDocs(
        query(collection(db, 'stock_notifications'), where('productId', '==', params.productId))
      );
      const batch = writeBatch(db);
      let hasUpdates = false;
      subsSnap.forEach((sDoc) => {
        const sub = sDoc.data();
        if (sub.status !== 'active') return;
        hasUpdates = true;
        batch.update(sDoc.ref, { status: 'notified', notifiedAt: serverTimestamp() });
        batch.set(doc(collection(db, 'notifications')), {
          userId: sub.userId,
          title: `Back in Stock: ${productName}`,
          body: `${productName} is now available for booking or purchase on RentMyCampus.`,
          category: 'stock_alert',
          referenceType: 'product',
          referenceId: params.productId,
          isRead: false,
          readAt: null,
          createdAt: serverTimestamp(),
        });
      });
      if (hasUpdates) {
        await batch.commit();
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `products/${params.productId}`);
  }
}

export async function adminInspectRentalReturn(params: {
  actor: UserProfile;
  bookingId: string;
  deductionAmount: number;
  inspectionNotes: string;
}) {
  const bRef = doc(db, 'rental_bookings', params.bookingId);
  const availRef = doc(db, 'rental_availability', params.bookingId);
  try {
    await runTransaction(db, async (tx) => {
      const [bSnap, availSnap] = await Promise.all([tx.get(bRef), tx.get(availRef)]);
      if (!bSnap.exists()) throw new Error('Rental booking not found.');
      const b = bSnap.data();
      const deposit = Number(b.depositAmount || 0);
      const boundedDeduction = Math.min(deposit, Math.max(0, Number(params.deductionAmount || 0)));
      const refundAmount = Math.max(0, deposit - boundedDeduction);
      const damageFound = boundedDeduction > 0;

      const pRef = doc(db, 'products', b.productId);
      const pSnap = await tx.get(pRef);
      if (pSnap.exists()) {
        const p = pSnap.data();
        const qty = Math.floor(Number(b.quantity || 1));
        const newReserved = Math.max(0, Number(p.reservedQuantity || 0) - qty);
        const newRented = Math.max(0, Number(p.rentedQuantity || 0) - qty);
        const newAvail = damageFound ? Number(p.availableQuantity || 0) : Number(p.availableQuantity || 0) + qty;
        const newDamaged = damageFound ? Number(p.damagedQuantity || 0) + qty : Number(p.damagedQuantity || 0);

        tx.update(pRef, {
          reservedQuantity: newReserved,
          rentedQuantity: newRented,
          availableQuantity: newAvail,
          damagedQuantity: newDamaged,
          updatedAt: serverTimestamp(),
        });

        tx.set(doc(collection(db, 'stock_movements')), {
          productId: b.productId,
          productName: b.productName,
          sku: b.sku,
          movementType: damageFound ? 'return_damaged' : 'return_restock',
          quantityDelta: damageFound ? 0 : qty,
          previousAvailable: Number(p.availableQuantity || 0),
          newAvailable: newAvail,
          reason: `Return inspection for ${b.orderNumber}`,
          referenceType: 'rental_booking',
          referenceId: params.bookingId,
          performedBy: params.actor.uid,
          createdAt: serverTimestamp(),
        });
      }

      tx.update(bRef, {
        status: 'completed',
        returnedAt: new Date().toISOString(),
        inspection: {
          damageFound,
          returnCondition: damageFound ? 'Damaged' : 'Good',
          deductionAmount: boundedDeduction,
          refundAmount,
          inspectionNotes: params.inspectionNotes.trim(),
          inspectedBy: params.actor.uid,
          inspectedAt: new Date().toISOString(),
        },
        updatedAt: serverTimestamp(),
      });

      if (availSnap.exists()) {
        tx.update(availRef, {
          status: 'completed',
          updatedAt: serverTimestamp(),
        });
      }

      if (boundedDeduction > 0) {
        tx.set(doc(collection(db, 'deposit_transactions')), {
          rentalBookingId: params.bookingId,
          orderId: b.orderId,
          buyerId: b.buyerId,
          transactionType: 'deducted',
          amount: boundedDeduction,
          status: 'settled',
          notes: `Damage deduction: ${params.inspectionNotes.trim()}`,
          processedBy: params.actor.uid,
          createdAt: serverTimestamp(),
        });
      }
      if (refundAmount > 0) {
        tx.set(doc(collection(db, 'deposit_transactions')), {
          rentalBookingId: params.bookingId,
          orderId: b.orderId,
          buyerId: b.buyerId,
          transactionType: 'refunded',
          amount: refundAmount,
          status: 'refunded_demo',
          notes: `Demo deposit refund processed after return inspection`,
          processedBy: params.actor.uid,
          createdAt: serverTimestamp(),
        });
      }

      tx.set(doc(collection(db, 'notifications')), {
        userId: b.buyerId,
        title: `Rental Return Completed: ${b.productName}`,
        body: `Inspection complete. Deposit refunded (Demo): ₹${refundAmount.toFixed(2)}, Deducted: ₹${boundedDeduction.toFixed(2)}.`,
        category: 'deposit',
        referenceType: 'rental_booking',
        referenceId: params.bookingId,
        isRead: false,
        readAt: null,
        createdAt: serverTimestamp(),
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `rental_bookings/${params.bookingId}`);
  }
}

export async function adminCancelOrderAndRestoreStock(params: {
  actor: UserProfile;
  orderId: string;
  reason?: string;
}) {
  const orderRef = doc(db, 'orders', params.orderId);
  try {
    const orderBookingsSnap = await getDocs(
      query(collection(db, 'rental_bookings'), where('orderId', '==', params.orderId))
    );
    const bookingIds = orderBookingsSnap.docs.map((d) => d.id);

    await runTransaction(db, async (tx) => {
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists()) throw new Error('Order not found.');
      const o = orderSnap.data() as Order;
      if (o.status === 'cancelled') return;

      const restoreByProduct = new Map<string, { rentalQty: number; purchaseQty: number }>();
      for (const item of o.items || []) {
        if (!item.productId) continue;
        const entry = restoreByProduct.get(item.productId) || { rentalQty: 0, purchaseQty: 0 };
        if (item.itemMode === 'rental') entry.rentalQty += Number(item.quantity || 0);
        else if (item.itemMode === 'purchase') entry.purchaseQty += Number(item.quantity || 0);
        restoreByProduct.set(item.productId, entry);
      }

      const productSnaps = new Map<string, Product>();
      for (const productId of restoreByProduct.keys()) {
        const pSnap = await tx.get(doc(db, 'products', productId));
        if (pSnap.exists()) {
          productSnaps.set(productId, pSnap.data() as Product);
        }
      }

      const availSnaps = new Map<string, boolean>();
      for (const bId of bookingIds) {
        const aSnap = await tx.get(doc(db, 'rental_availability', bId));
        availSnaps.set(bId, aSnap.exists());
      }

      for (const [productId, rec] of restoreByProduct.entries()) {
        const p = productSnaps.get(productId);
        if (!p) continue;
        const addBack = rec.rentalQty + rec.purchaseQty;
        const prevAvail = Number(p.availableQuantity || 0);
        const newAvail = prevAvail + addBack;
        tx.update(doc(db, 'products', productId), {
          availableQuantity: newAvail,
          reservedQuantity: Math.max(0, Number(p.reservedQuantity || 0) - rec.rentalQty),
          rentedQuantity: Math.max(0, Number(p.rentedQuantity || 0) - rec.rentalQty),
          soldQuantity: Math.max(0, Number(p.soldQuantity || 0) - rec.purchaseQty),
          totalQuantity: Number(p.totalQuantity || 0) + rec.purchaseQty,
          updatedAt: serverTimestamp(),
        });

        tx.set(doc(collection(db, 'stock_movements')), {
          productId,
          productName: p.name,
          sku: p.sku,
          movementType: 'reservation_release',
          quantityDelta: addBack,
          previousAvailable: prevAvail,
          newAvailable: newAvail,
          reason: `Order ${o.orderNumber} cancelled by Admin`,
          referenceType: 'order',
          referenceId: params.orderId,
          performedBy: params.actor.uid,
          createdAt: serverTimestamp(),
        });
      }

      for (const bId of bookingIds) {
        tx.update(doc(db, 'rental_bookings', bId), {
          status: 'cancelled',
          updatedAt: serverTimestamp(),
        });
        if (availSnaps.get(bId)) {
          tx.update(doc(db, 'rental_availability', bId), {
            status: 'cancelled',
            updatedAt: serverTimestamp(),
          });
        }
      }

      tx.update(orderRef, {
        status: 'cancelled',
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(collection(db, 'orders', params.orderId, 'status_history')), {
        status: 'cancelled',
        changedBy: params.actor.uid,
        notes: params.reason || 'Order cancelled by Admin & inventory restored',
        createdAt: serverTimestamp(),
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `orders/${params.orderId}`);
  }
}

export async function adminDecideRoleRequest(params: {
  actor: UserProfile;
  requestId: string;
  decision: 'approved' | 'rejected';
}) {
  const reqRef = doc(db, 'role_requests', params.requestId);
  try {
    await runTransaction(db, async (tx) => {
      const reqSnap = await tx.get(reqRef);
      if (!reqSnap.exists()) throw new Error('Role request not found.');
      const r = reqSnap.data();

      tx.update(reqRef, {
        status: params.decision,
        reviewedBy: params.actor.uid,
        reviewedAt: serverTimestamp(),
        decisionNotes: `Reviewed by ${params.actor.email}`,
      });

      if (params.decision === 'approved') {
        tx.set(doc(db, 'admins', r.userId), {
          uid: r.userId,
          email: r.userEmail || '',
          fullName: r.userName || '',
          role: 'admin',
          approvedBy: params.actor.uid,
          createdAt: serverTimestamp(),
        });
        tx.update(doc(db, 'users', r.userId), {
          role: 'admin',
          status: 'active',
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(doc(collection(db, 'account_approvals')), {
        userId: r.userId,
        approvalType: 'admin_role_request',
        status: params.decision,
        reviewedBy: params.actor.uid,
        createdAt: serverTimestamp(),
      });

      tx.set(doc(collection(db, 'notifications')), {
        userId: r.userId,
        title: `Admin Role Request ${params.decision.toUpperCase()}`,
        body:
          params.decision === 'approved'
            ? 'Your Admin access has been approved by an existing authorised Admin.'
            : 'Your Admin access request was declined.',
        category: 'account',
        referenceType: 'role_request',
        referenceId: params.requestId,
        isRead: false,
        readAt: null,
        createdAt: serverTimestamp(),
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `role_requests/${params.requestId}`);
  }
}

export async function adminDecideVolunteer(params: {
  actor: UserProfile;
  applicationId: string;
  decision: 'approved' | 'rejected' | 'suspended';
}) {
  const appRef = doc(db, 'volunteer_applications', params.applicationId);
  try {
    await runTransaction(db, async (tx) => {
      const appSnap = await tx.get(appRef);
      if (!appSnap.exists()) throw new Error('Volunteer application not found.');
      const va = appSnap.data();

      tx.update(appRef, {
        status: params.decision,
        adminNotes: `${params.decision} by ${params.actor.fullName}`,
        updatedAt: serverTimestamp(),
      });

      const volRef = doc(db, 'volunteers', va.userId);
      if (params.decision === 'approved') {
        tx.set(
          volRef,
          {
            userId: va.userId,
            fullName: va.applicantName || 'MSAJCE Volunteer',
            department: va.department,
            yearOfStudy: va.yearOfStudy,
            phone: va.phone || null,
            isActive: true,
            totalDeliveries: 0,
            approvedBy: params.actor.uid,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
        tx.update(doc(db, 'users', va.userId), {
          role: 'volunteer',
          status: 'active',
          ...(va.phone ? { phone: va.phone } : {}),
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(
          volRef,
          {
            userId: va.userId,
            fullName: va.applicantName || 'MSAJCE Volunteer',
            department: va.department,
            yearOfStudy: va.yearOfStudy,
            isActive: false,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }

      tx.set(doc(collection(db, 'notifications')), {
        userId: va.userId,
        title: `Volunteer Status: ${params.decision.toUpperCase()}`,
        body:
          params.decision === 'approved'
            ? 'You are now an active RentMyCampus campus delivery volunteer.'
            : `Your volunteer application status was updated to ${params.decision}.`,
        category: 'volunteer',
        referenceType: 'volunteer_application',
        referenceId: params.applicationId,
        isRead: false,
        readAt: null,
        createdAt: serverTimestamp(),
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `volunteer_applications/${params.applicationId}`);
  }
}

export async function adminReviewSellerSubmission(params: {
  actor: UserProfile;
  submissionId: string;
  status: 'Approved for Inspection' | 'Rejected' | 'Purchase Completed';
  agreedPrice?: number;
  targetProductId?: string;
}) {
  const subRef = doc(db, 'seller_submissions', params.submissionId);
  try {
    await runTransaction(db, async (tx) => {
      const subSnap = await tx.get(subRef);
      if (!subSnap.exists()) throw new Error('Submission not found.');
      const sub = subSnap.data();

      tx.update(subRef, {
        status: params.status,
        agreedPurchasePrice: params.agreedPrice ?? null,
        targetProductId: params.targetProductId ?? null,
        purchasedAt: params.status === 'Purchase Completed' ? new Date().toISOString() : null,
        adminNotes: `Reviewed by ${params.actor.fullName}`,
        updatedAt: serverTimestamp(),
      });

      if (params.status === 'Purchase Completed' && params.targetProductId) {
        const pRef = doc(db, 'products', params.targetProductId);
        const pSnap = await tx.get(pRef);
        if (pSnap.exists()) {
          const p = pSnap.data();
          const qty = Math.floor(Number(sub.quantity || 1));
          const newAvail = Number(p.availableQuantity || 0) + qty;
          const newTotal = Number(p.totalQuantity || 0) + qty;
          tx.update(pRef, {
            availableQuantity: newAvail,
            totalQuantity: newTotal,
            updatedAt: serverTimestamp(),
          });
          tx.set(doc(collection(db, 'stock_movements')), {
            productId: params.targetProductId,
            productName: p.name,
            sku: p.sku,
            movementType: 'seller_purchase_intake',
            quantityDelta: qty,
            previousAvailable: Number(p.availableQuantity || 0),
            newAvailable: newAvail,
            reason: `Purchased from seller ${sub.sellerName}`,
            referenceType: 'seller_submission',
            referenceId: params.submissionId,
            performedBy: params.actor.uid,
            createdAt: serverTimestamp(),
          });
        }
      }

      tx.set(doc(collection(db, 'notifications')), {
        userId: sub.sellerId,
        title: `Seller Intake Update: ${sub.productName}`,
        body: `Your submission status is now: ${params.status}.`,
        category: 'seller',
        referenceType: 'seller_submission',
        referenceId: params.submissionId,
        isRead: false,
        readAt: null,
        createdAt: serverTimestamp(),
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `seller_submissions/${params.submissionId}`);
  }
}

export async function adminAssignDelivery(params: {
  actor: UserProfile;
  order: Order;
  volunteer: UserProfile;
  volunteerPhone?: string | null;
  volunteerDepartment?: string | null;
}) {
  const assignRef = doc(db, 'delivery_assignments', params.order.id);
  const destination =
    `${params.order.classroomBlock || ''} ${params.order.classroomNumber || ''}`.trim() || 'Campus Classroom';
  const resolvedPhone = params.volunteerPhone ?? params.volunteer.phone ?? null;
  const resolvedDepartment = params.volunteerDepartment ?? params.volunteer.department ?? null;
  try {
    const batch = writeBatch(db);
    batch.set(assignRef, {
      taskType: 'delivery',
      orderId: params.order.id,
      orderNumber: params.order.orderNumber,
      printRequestId: null,
      requestNumber: null,
      rentalBookingId: null,
      buyerId: params.order.buyerId,
      volunteerId: params.volunteer.uid,
      volunteerName: params.volunteer.fullName,
      volunteerPhone: resolvedPhone,
      volunteerDepartment: resolvedDepartment,
      assignedBy: params.actor.uid,
      pickupLocation: 'RentMyCampus Desk (MSAJCE)',
      classroomDestination: destination,
      buyerNameMasked: params.order.buyerName,
      itemsSummary: buildOrderItemsSummary(params.order.items || []),
      orderTotal: Number(params.order.totalPayable || 0),
      status: 'Assigned',
      issueNotes: null,
      handedOverTo: null,
      confirmationNote: null,
      assignedAt: serverTimestamp(),
      acceptedAt: null,
      pickedUpAt: null,
      outForDeliveryAt: null,
      deliveredAt: null,
      updatedAt: serverTimestamp(),
    });
    if (!['cancelled', 'completed', 'delivered'].includes(params.order.status)) {
      batch.update(doc(db, 'orders', params.order.id), {
        status: 'preparing',
        assignedVolunteerId: params.volunteer.uid,
        assignedVolunteerName: params.volunteer.fullName,
        updatedAt: serverTimestamp(),
      });
    }
    batch.set(doc(collection(db, 'notifications')), {
      userId: params.volunteer.uid,
      title: `New Delivery Task: ${params.order.orderNumber}`,
      body: `Deliver to ${destination} (Free Campus Delivery).`,
      category: 'delivery',
      referenceType: 'delivery_assignment',
      referenceId: assignRef.id,
      isRead: false,
      readAt: null,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'delivery_assignments');
  }
}

export async function adminSyncOpenDeliveriesForOrders(params: {
  orders: Order[];
  existingOrderIds: Set<string>;
}): Promise<number> {
  const missingOrders = params.orders.filter(
    (o) =>
      o.deliveryMethod === 'classroom_delivery' &&
      !['cancelled', 'completed', 'delivered'].includes(o.status) &&
      !params.existingOrderIds.has(o.id)
  );
  if (missingOrders.length === 0) return 0;

  try {
    let published = 0;
    let batch = writeBatch(db);
    let opCount = 0;

    for (const o of missingOrders) {
      const assignRef = doc(db, 'delivery_assignments', o.id);
      const destination = `${o.classroomBlock || ''} ${o.classroomNumber || ''}`.trim() || 'Campus Classroom';
      batch.set(assignRef, {
        taskType: 'delivery',
        orderId: o.id,
        orderNumber: o.orderNumber,
        printRequestId: null,
        requestNumber: null,
        rentalBookingId: null,
        buyerId: o.buyerId,
        volunteerId: null,
        volunteerName: null,
        volunteerPhone: null,
        volunteerDepartment: null,
        assignedBy: 'system_dispatch',
        pickupLocation: 'RentMyCampus Desk (MSAJCE)',
        classroomDestination: destination,
        buyerNameMasked: o.buyerName,
        itemsSummary: buildOrderItemsSummary(o.items || []),
        orderTotal: Number(o.totalPayable || 0),
        status: 'Open',
        issueNotes: null,
        handedOverTo: null,
        confirmationNote: null,
        assignedAt: serverTimestamp(),
        acceptedAt: null,
        pickedUpAt: null,
        outForDeliveryAt: null,
        deliveredAt: null,
        updatedAt: serverTimestamp(),
      });
      published += 1;
      opCount += 1;
      if (opCount >= 400) {
        await batch.commit();
        batch = writeBatch(db);
        opCount = 0;
      }
    }

    if (opCount > 0) {
      await batch.commit();
    }
    return published;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'delivery_assignments');
  }
}

export async function volunteerAcceptOrder(params: {
  assignmentId: string;
  volunteer: {
    uid: string;
    fullName: string;
    phone?: string | null;
    department?: string | null;
  };
}) {
  const assignRef = doc(db, 'delivery_assignments', params.assignmentId);
  const volRef = doc(db, 'volunteers', params.volunteer.uid);

  try {
    await runTransaction(db, async (tx) => {
      const [assignSnap, volSnap] = await Promise.all([tx.get(assignRef), tx.get(volRef)]);
      if (!volSnap.exists() || volSnap.data()?.isActive !== true) {
        throw new Error('Only Admin-approved active volunteers can accept delivery orders.');
      }
      if (!assignSnap.exists()) {
        throw new Error('This delivery request no longer exists.');
      }

      const da = assignSnap.data();
      if (da.status !== 'Open' || da.volunteerId != null) {
        throw new Error('This order was already accepted by another campus volunteer.');
      }

      const volData = volSnap.data();
      const resolvedName = String(volData.fullName || params.volunteer.fullName || 'Campus Volunteer');
      const resolvedPhone = (volData.phone ?? params.volunteer.phone ?? null) as string | null;
      const resolvedDept = (volData.department ?? params.volunteer.department ?? null) as string | null;

      const linkedOrderId = typeof da.orderId === 'string' && da.orderId === params.assignmentId ? da.orderId : null;
      const orderRef = linkedOrderId ? doc(db, 'orders', linkedOrderId) : null;
      const orderSnap = orderRef ? await tx.get(orderRef) : null;

      tx.update(assignRef, {
        status: 'Accepted',
        volunteerId: params.volunteer.uid,
        volunteerName: resolvedName,
        volunteerPhone: resolvedPhone,
        volunteerDepartment: resolvedDept,
        acceptedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(collection(db, 'delivery_assignments', params.assignmentId, 'status_history')), {
        status: 'Accepted',
        updatedBy: params.volunteer.uid,
        notes: `Accepted by ${resolvedName}`,
        createdAt: serverTimestamp(),
      });

      if (orderRef && orderSnap?.exists() && !['cancelled', 'completed', 'delivered'].includes(orderSnap.data().status)) {
        tx.update(orderRef, {
          status: 'preparing',
          assignedVolunteerId: params.volunteer.uid,
          assignedVolunteerName: resolvedName,
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(collection(db, 'orders', linkedOrderId!, 'status_history')), {
          status: 'preparing',
          changedBy: params.volunteer.uid,
          notes: `Delivery accepted by campus volunteer ${resolvedName}`,
          createdAt: serverTimestamp(),
        });
      }

      if (da.buyerId) {
        const orderLabel = da.orderNumber || da.requestNumber || 'your order';
        tx.set(doc(collection(db, 'notifications')), {
          userId: da.buyerId,
          title: `Volunteer Accepted: ${orderLabel}`,
          body: `${resolvedName}${resolvedPhone ? ` (${resolvedPhone})` : ''} accepted your delivery to ${da.classroomDestination}.`,
          category: 'delivery',
          referenceType: 'delivery_assignment',
          referenceId: params.assignmentId,
          isRead: false,
          readAt: null,
          createdAt: serverTimestamp(),
        });
      }
    });
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes('already accepted') ||
        err.message.includes('active volunteers') ||
        err.message.includes('no longer exists'))
    ) {
      throw err;
    }
    if (
      err instanceof Error &&
      (err.message.includes('aborted') || err.message.includes('ABORTED') || err.message.includes('failed-precondition'))
    ) {
      throw new Error('This order was already accepted by another campus volunteer.');
    }
    handleFirestoreError(err, OperationType.UPDATE, `delivery_assignments/${params.assignmentId}`);
  }
}

export async function volunteerUpdateDeliveryStatus(params: {
  assignmentId: string;
  volunteerId: string;
  status: 'Accepted' | 'Picked Up' | 'Out for Delivery' | 'Delivered' | 'Failed / Issue Reported';
  handedOverTo?: string;
  notes?: string;
}) {
  const assignRef = doc(db, 'delivery_assignments', params.assignmentId);
  const volRef = doc(db, 'volunteers', params.volunteerId);

  try {
    await runTransaction(db, async (tx) => {
      const assignSnap = await tx.get(assignRef);
      if (!assignSnap.exists()) {
        throw new Error('Delivery assignment not found.');
      }
      const da = assignSnap.data();
      if (da.volunteerId !== params.volunteerId) {
        throw new Error('This delivery is assigned to another volunteer.');
      }
      if (['Delivered', 'Reassigned'].includes(da.status)) {
        throw new Error(`This delivery is already marked ${da.status}.`);
      }

      const linkedOrderId = typeof da.orderId === 'string' && da.orderId === params.assignmentId ? da.orderId : null;
      const orderRef = linkedOrderId ? doc(db, 'orders', linkedOrderId) : null;
      const orderSnap = orderRef ? await tx.get(orderRef) : null;
      const volSnap = params.status === 'Delivered' ? await tx.get(volRef) : null;

      const stageTimestampPatch: Record<string, unknown> = {};
      if (params.status === 'Accepted') stageTimestampPatch.acceptedAt = serverTimestamp();
      if (params.status === 'Picked Up') stageTimestampPatch.pickedUpAt = serverTimestamp();
      if (params.status === 'Out for Delivery') stageTimestampPatch.outForDeliveryAt = serverTimestamp();
      if (params.status === 'Delivered') stageTimestampPatch.deliveredAt = serverTimestamp();

      tx.update(assignRef, {
        status: params.status,
        handedOverTo: params.handedOverTo?.trim() || da.handedOverTo || null,
        issueNotes:
          params.status === 'Failed / Issue Reported'
            ? params.notes?.trim() || 'Issue reported by volunteer'
            : null,
        confirmationNote:
          params.status !== 'Failed / Issue Reported'
            ? params.notes?.trim() || da.confirmationNote || null
            : da.confirmationNote || null,
        ...stageTimestampPatch,
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(collection(db, 'delivery_assignments', params.assignmentId, 'status_history')), {
        status: params.status,
        updatedBy: params.volunteerId,
        notes: params.notes?.trim() || null,
        createdAt: serverTimestamp(),
      });

      const orderStatusMap: Partial<Record<typeof params.status, string>> = {
        Accepted: 'preparing',
        'Picked Up': 'ready_for_collection',
        'Out for Delivery': 'out_for_delivery',
        Delivered: 'delivered',
      };
      const nextOrderStatus = orderStatusMap[params.status];

      if (
        orderRef &&
        orderSnap?.exists() &&
        nextOrderStatus &&
        !['cancelled', 'completed', 'delivered'].includes(orderSnap.data().status)
      ) {
        tx.update(orderRef, {
          status: nextOrderStatus,
          assignedVolunteerId: params.volunteerId,
          assignedVolunteerName: da.volunteerName || null,
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(collection(db, 'orders', linkedOrderId!, 'status_history')), {
          status: nextOrderStatus,
          changedBy: params.volunteerId,
          notes: `Volunteer updated delivery to ${params.status}${params.notes?.trim() ? `: ${params.notes.trim()}` : ''}`,
          createdAt: serverTimestamp(),
        });
      }

      if (params.status === 'Delivered' && volSnap?.exists()) {
        const currentCount = Math.max(0, Math.floor(Number(volSnap.data().totalDeliveries ?? 0) || 0));
        tx.update(volRef, {
          totalDeliveries: currentCount + 1,
          updatedAt: serverTimestamp(),
        });
      }

      if (da.buyerId) {
        const orderLabel = da.orderNumber || da.requestNumber || 'your order';
        const statusPhrase =
          params.status === 'Picked Up'
            ? 'has been picked up from the RentMyCampus desk.'
            : params.status === 'Out for Delivery'
              ? `is on the way to ${da.classroomDestination}!`
              : params.status === 'Delivered'
                ? `has been delivered to ${da.classroomDestination}.`
                : params.status === 'Accepted'
                  ? `was accepted by ${da.volunteerName || 'a volunteer'}.`
                  : `had a delivery issue reported: ${params.notes?.trim() || 'Check order details.'}`;
        tx.set(doc(collection(db, 'notifications')), {
          userId: da.buyerId,
          title: `Delivery Update (${params.status}): ${orderLabel}`,
          body: `Your order ${statusPhrase}`,
          category: 'delivery',
          referenceType: 'delivery_assignment',
          referenceId: params.assignmentId,
          isRead: false,
          readAt: null,
          createdAt: serverTimestamp(),
        });
      }
    });
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes('not found') ||
        err.message.includes('assigned to another') ||
        err.message.includes('already marked'))
    ) {
      throw err;
    }
    handleFirestoreError(err, OperationType.UPDATE, `delivery_assignments/${params.assignmentId}`);
  }
}

// =========================================================================
// EXCEL / CSV CATALOGUE & INVENTORY SPREADSHEET IMPORT WITH PREVIEW
// =========================================================================

const SpreadsheetRowSchema = z.object({
  sku: z.string().min(2).max(40),
  name: z.string().min(2).max(160),
  description: z.string().max(1500).optional().default(''),
  categorySlug: z.string().min(2).max(80),
  classification: z.enum([
    'rental_equipment',
    'purchase_stationery',
    'hybrid',
    'combo_kit',
    'pending_classification',
  ]),
  isRentalEligible: z.boolean().default(false),
  isPurchaseEligible: z.boolean().default(false),
  isStationery: z.boolean().default(false),
  dailyRentalPrice: z.number().nonnegative().nullable().default(null),
  purchasePrice: z.number().nonnegative().nullable().default(null),
  securityDeposit: z.number().nonnegative().default(0),
  comboKitPrice: z.number().nonnegative().nullable().default(null),
  stockQuantity: z.number().int().nonnegative().default(0),
  reorderLevel: z.number().int().nonnegative().default(5),
  imageUrl: z.string().nullable().optional().default(null),
});

export type ValidatedImportRow = z.infer<typeof SpreadsheetRowSchema>;

export interface ImportPreviewResult {
  filename: string;
  validRows: ValidatedImportRow[];
  duplicateSkusInSheet: string[];
  existingSkusToUpdate: string[];
  errors: string[];
}

function parseBoolCell(val: unknown): boolean {
  if (typeof val === 'boolean') return val;
  const s = String(val ?? '').trim().toLowerCase();
  return s === 'true' || s === 'yes' || s === '1' || s === 'y';
}

function parseNullableNumberCell(val: unknown): number | null {
  if (val === undefined || val === null || String(val).trim() === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

export async function parseAndPreviewCatalogueFile(
  file: File,
  existingProducts: Product[],
  categories: Category[]
): Promise<ImportPreviewResult> {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  if (!['xlsx', 'xls', 'csv'].includes(ext)) {
    return {
      filename: file.name,
      validRows: [],
      duplicateSkusInSheet: [],
      existingSkusToUpdate: [],
      errors: ['Unsupported file type. Upload a .xlsx, .xls, or .csv spreadsheet.'],
    };
  }
  if (file.size > 5 * 1024 * 1024) {
    return {
      filename: file.name,
      validRows: [],
      duplicateSkusInSheet: [],
      existingSkusToUpdate: [],
      errors: ['Spreadsheet exceeds the 5 MB security limit.'],
    };
  }

  const buf = await file.arrayBuffer();
  const workbook = XLSX.read(buf, { type: 'array' });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) {
    return {
      filename: file.name,
      validRows: [],
      duplicateSkusInSheet: [],
      existingSkusToUpdate: [],
      errors: ['Spreadsheet contains no worksheets.'],
    };
  }

  const allRawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[sheetName]);
  if (allRawRows.length > 500) {
    return {
      filename: file.name,
      validRows: [],
      duplicateSkusInSheet: [],
      existingSkusToUpdate: [],
      errors: [`Spreadsheet has ${allRawRows.length} rows. Maximum allowed per batch is 500 rows.`],
    };
  }
  const rawRows = allRawRows;
  const validRows: ValidatedImportRow[] = [];
  const errors: string[] = [];
  const seenSkus = new Set<string>();
  const duplicateSkusInSheet: string[] = [];
  const existingSkuMap = new Set(existingProducts.map((p) => p.sku.toUpperCase()));
  const existingSkusToUpdate: string[] = [];
  const categorySlugSet = new Set(categories.map((c) => c.slug));

  rawRows.forEach((raw, idx) => {
    const rowNum = idx + 2;
    const sku = String(raw.sku ?? raw.SKU ?? '').trim().toUpperCase();
    const catSlug = String(raw.categorySlug ?? raw.category_slug ?? raw.category ?? 'engineering-graphics-drawing')
      .trim()
      .toLowerCase();

    if (!categorySlugSet.has(catSlug)) {
      errors.push(`Row ${rowNum}: Unknown category slug "${catSlug}".`);
      return;
    }

    const parsed = SpreadsheetRowSchema.safeParse({
      sku,
      name: String(raw.name ?? raw.product_name ?? '').trim(),
      description: String(raw.description ?? '').trim(),
      categorySlug: catSlug,
      classification: String(raw.classification ?? 'rental_equipment').trim(),
      isRentalEligible: parseBoolCell(raw.isRentalEligible ?? raw.is_rental_eligible),
      isPurchaseEligible: parseBoolCell(raw.isPurchaseEligible ?? raw.is_purchase_eligible),
      isStationery: parseBoolCell(raw.isStationery ?? raw.is_stationery),
      dailyRentalPrice: parseNullableNumberCell(raw.dailyRentalPrice ?? raw.daily_rental_price),
      purchasePrice: parseNullableNumberCell(raw.purchasePrice ?? raw.purchase_price),
      securityDeposit: Number(raw.securityDeposit ?? raw.security_deposit ?? 0) || 0,
      comboKitPrice: parseNullableNumberCell(raw.comboKitPrice ?? raw.combo_kit_price),
      stockQuantity: Math.floor(Number(raw.stockQuantity ?? raw.stock_quantity ?? 0) || 0),
      reorderLevel: Math.floor(Number(raw.reorderLevel ?? raw.reorder_level ?? 5) || 5),
      imageUrl: raw.imageUrl ? String(raw.imageUrl).trim() : null,
    });

    if (!parsed.success) {
      errors.push(`Row ${rowNum} (${sku || 'NO-SKU'}): ${parsed.error.issues.map((i) => i.message).join('; ')}`);
      return;
    }

    if (seenSkus.has(sku)) {
      duplicateSkusInSheet.push(sku);
      errors.push(`Row ${rowNum}: Duplicate SKU "${sku}" inside spreadsheet.`);
      return;
    }
    seenSkus.add(sku);
    if (existingSkuMap.has(sku)) {
      existingSkusToUpdate.push(sku);
    }
    validRows.push(parsed.data);
  });

  return {
    filename: file.name,
    validRows,
    duplicateSkusInSheet,
    existingSkusToUpdate,
    errors,
  };
}

export async function commitCatalogueImport(params: {
  actor: UserProfile;
  preview: ImportPreviewResult;
  existingProducts: Product[];
  categories: Category[];
}) {
  const existingBySku = new Map(params.existingProducts.map((p) => [p.sku.toUpperCase(), p]));
  const catBySlug = new Map(params.categories.map((c) => [c.slug, c]));

  let inserted = 0;
  let updated = 0;

  try {
    for (const row of params.preview.validRows) {
      const cat = catBySlug.get(row.categorySlug);
      const existing = existingBySku.get(row.sku);

      await adminUpsertProduct({
        actor: params.actor,
        id: existing?.id ?? null,
        sku: row.sku,
        name: row.name,
        description: row.description,
        categoryId: cat?.id || row.categorySlug,
        categoryName: cat?.name || row.categorySlug,
        classification: row.classification,
        isRentalEligible: row.isRentalEligible,
        isPurchaseEligible: row.isPurchaseEligible,
        isStationery: row.isStationery,
        dailyRentalPrice: row.dailyRentalPrice,
        purchasePrice: row.purchasePrice,
        securityDeposit: row.securityDeposit,
        comboKitPrice: row.comboKitPrice,
        reorderLevel: row.reorderLevel,
        initialStock: row.stockQuantity,
        imageUrl: row.imageUrl ?? null,
      });

      if (existing) updated += 1;
      else inserted += 1;
    }

    await addDoc(collection(db, 'import_batches'), {
      filename: params.preview.filename,
      importedBy: params.actor.uid,
      insertedCount: inserted,
      updatedCount: updated,
      errorCount: params.preview.errors.length,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'import_batches');
  }

  return { inserted, updated };
}

export async function submitProductReview(params: {
  buyer: UserProfile;
  product: Product;
  rating: number;
  title: string;
  comment: string;
}): Promise<void> {
  const cleanRating = Math.min(5, Math.max(1, Math.round(Number(params.rating) || 5)));
  const cleanTitle = params.title.trim();
  const cleanComment = params.comment.trim();
  if (cleanTitle.length < 2 || cleanTitle.length > 120) {
    throw new Error('Review headline must be between 2 and 120 characters.');
  }
  if (cleanComment.length < 5 || cleanComment.length > 800) {
    throw new Error('Review comment must be between 5 and 800 characters.');
  }

  const reviewId = `${params.buyer.uid}_${params.product.id}`;
  const reviewRef = doc(db, 'product_reviews', reviewId);
  try {
    const existingSnap = await getDoc(reviewRef);
    if (existingSnap.exists()) {
      await updateDoc(reviewRef, {
        rating: cleanRating,
        title: cleanTitle,
        comment: cleanComment,
        buyerName: params.buyer.fullName,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(reviewRef, {
        productId: params.product.id,
        productName: params.product.name,
        sku: params.product.sku,
        buyerId: params.buyer.uid,
        buyerName: params.buyer.fullName,
        rating: cleanRating,
        title: cleanTitle,
        comment: cleanComment,
        isVisible: true,
        adminReply: null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `product_reviews/${reviewId}`);
  }
}

export async function adminModerateReview(params: {
  actor: UserProfile;
  reviewId: string;
  isVisible?: boolean;
  adminReply?: string | null;
}): Promise<void> {
  const reviewRef = doc(db, 'product_reviews', params.reviewId);
  try {
    const patch: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (typeof params.isVisible === 'boolean') {
      patch.isVisible = params.isVisible;
    }
    if (params.adminReply !== undefined) {
      patch.adminReply = params.adminReply ? params.adminReply.trim().slice(0, 500) : null;
    }
    await updateDoc(reviewRef, patch);
    await addDoc(collection(db, 'audit_logs'), {
      actorId: params.actor.uid,
      actorEmail: params.actor.email,
      actorRole: params.actor.role,
      action: 'admin_moderated_review',
      entityType: 'product_reviews',
      entityId: params.reviewId,
      details: {
        isVisible: params.isVisible,
        hasReply: Boolean(params.adminReply),
      },
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `product_reviews/${params.reviewId}`);
  }
}

