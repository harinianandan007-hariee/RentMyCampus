import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  FileSpreadsheet,
  Image as ImageIcon,
  Lock,
  Megaphone,
  Plus,
  RefreshCw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import {
  addDoc,
  collection,
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { getDownloadURL, ref } from 'firebase/storage';
import { db, handleFirestoreError, OperationType, storage, toIsoString } from '../../../database/firebase/firebase';
import { exportRowsToCsv, exportRowsToExcel } from '../services/exportUtils';
import {
  adminAdjustStock,
  adminAssignDelivery,
  adminCancelOrderAndRestoreStock,
  adminDecideRoleRequest,
  adminDecideVolunteer,
  adminInspectRentalReturn,
  adminModerateReview,
  adminReviewSellerSubmission,
  adminSyncOpenDeliveriesForOrders,
  adminSyncOfficialProductImages,
  adminUpsertProduct,
  commitCatalogueImport,
  parseAndPreviewCatalogueFile,
  seedOfficialCatalogueIdempotent,
  uploadProductImageToStorage,
  type ImportPreviewResult,
} from '../../../database/firebase/services/firebaseOperations';
import { DEFAULT_PRINTING_RATES } from '../../../shared/constants/categories';
import { OFFICIAL_PRODUCTS_SEED } from '../../../shared/constants/catalogueSeed';
import { resolveProductImage } from '../utils/productImages';
import { downloadInvoicePdf } from '../services/pdfGenerator';
import { useAuth } from '../context/AuthContext';
import type {
  AnnouncementItem,
  AuditLogItem,
  Category,
  DeliveryAssignment,
  DepositTransaction,
  Invoice,
  Order,
  PaymentRecord,
  PrintingRates,
  PrintRequest,
  Product,
  ProductClassification,
  ProductReview,
  RentalBooking,
  RoleRequestItem,
  SellerSubmission,
  StockMovementItem,
  UserProfile,
  VolunteerApplication,
} from '../../../shared/types/database';
import { InvoiceModal } from '../components/InvoiceModal';
import {
  Button,
  DataTable,
  Input,
  ProductImage,
  SearchInput,
  Select,
  StatusBadge,
  SurfaceCard,
} from '../components/ui/Primitives';

export type AdminTab =
  | 'overview'
  | 'users'
  | 'catalogue'
  | 'inventory'
  | 'orders_rentals'
  | 'sellers'
  | 'printing_deliveries'
  | 'announcements_audit';

function statusTone(status: string): 'neutral' | 'success' | 'warning' | 'danger' | 'forest' {
  if (['active', 'approved', 'completed', 'delivered', 'confirmed', 'Purchase Completed'].includes(status)) {
    return 'success';
  }
  if (['rejected', 'suspended', 'cancelled', 'Rejected'].includes(status)) return 'danger';
  if (['pending', 'overdue', 'cancellation_requested', 'modification_requested'].includes(status)) return 'warning';
  return 'forest';
}

export function AdminPortal({
  onRequireAuth,
  tab: controlledTab,
  onTabChange,
}: {
  onRequireAuth: () => void;
  tab?: AdminTab;
  onTabChange?: (tab: AdminTab) => void;
}) {
  const { user, profile } = useAuth();

  const [internalTab, setInternalTab] = useState<AdminTab>('overview');
  const tab = controlledTab ?? internalTab;
  const setTab = (next: AdminTab) => {
    if (onTabChange) {
      onTabChange(next);
    } else {
      setInternalTab(next);
    }
  };

  const [loading, setLoading] = useState(true);
  const [syncingCatalogue, setSyncingCatalogue] = useState(false);
  const [syncingImages, setSyncingImages] = useState(false);
  const [actionMessage, setActionMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [catalogueSearch, setCatalogueSearch] = useState('');
  const autoSeededRef = useRef(false);
  const [ordersLoaded, setOrdersLoaded] = useState(false);
  const [deliveriesLoaded, setDeliveriesLoaded] = useState(false);
  const autoSyncedOrderIdsRef = useRef<Set<string>>(new Set());

  // Core Firestore collections
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [roleRequests, setRoleRequests] = useState<RoleRequestItem[]>([]);
  const [volunteerApps, setVolunteerApps] = useState<VolunteerApplication[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [stockMovements, setStockMovements] = useState<StockMovementItem[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [rentals, setRentals] = useState<RentalBooking[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [deposits, setDeposits] = useState<DepositTransaction[]>([]);
  const [sellerSubmissions, setSellerSubmissions] = useState<SellerSubmission[]>([]);
  const [printRequests, setPrintRequests] = useState<PrintRequest[]>([]);
  const [deliveries, setDeliveries] = useState<DeliveryAssignment[]>([]);
  const [announcements, setAnnouncements] = useState<AnnouncementItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [productReviews, setProductReviews] = useState<ProductReview[]>([]);
  const [reviewReplyById, setReviewReplyById] = useState<Record<string, string>>({});
  const [printingRates, setPrintingRates] = useState<PrintingRates>(DEFAULT_PRINTING_RATES);

  // Invoice Modal
  const [selectedInvoice, setSelectedInvoice] = useState<{
    invoice: Invoice;
    payment?: PaymentRecord | null;
    orderNumber: string;
  } | null>(null);

  // Product Form State
  const [editingProductId, setEditingProductId] = useState<string | null>(null);
  const [prodSku, setProdSku] = useState('');
  const [prodName, setProdName] = useState('');
  const [prodDesc, setProdDesc] = useState('');
  const [prodCategoryId, setProdCategoryId] = useState('');
  const [prodClass, setProdClass] = useState<ProductClassification>('rental_equipment');
  const [prodRentalOk, setProdRentalOk] = useState(true);
  const [prodBuyOk, setProdBuyOk] = useState(false);
  const [prodStationery, setProdStationery] = useState(false);
  const [prodDailyRate, setProdDailyRate] = useState('');
  const [prodBuyPrice, setProdBuyPrice] = useState('');
  const [prodDeposit, setProdDeposit] = useState('0');
  const [prodComboPrice, setProdComboPrice] = useState('');
  const [prodReorder, setProdReorder] = useState('5');
  const [prodInitialStock, setProdInitialStock] = useState('0');
  const [prodImgUrl, setProdImgUrl] = useState('');
  const [prodImgFile, setProdImgFile] = useState<File | null>(null);
  const [uploadingImg, setUploadingImg] = useState(false);

  // Excel/CSV Import State
  const [importPreview, setImportPreview] = useState<ImportPreviewResult | null>(null);
  const [importBusy, setImportBusy] = useState(false);

  // Stock adjustment inputs keyed by productId
  const [stockDeltaById, setStockDeltaById] = useState<Record<string, string>>({});
  const [stockReasonById, setStockReasonById] = useState<Record<string, string>>({});

  // Rental Inspection inputs keyed by bookingId
  const [inspectDeductionById, setInspectDeductionById] = useState<Record<string, string>>({});
  const [inspectNotesById, setInspectNotesById] = useState<Record<string, string>>({});

  // Seller Purchase inputs keyed by submissionId
  const [sellerAgreedById, setSellerAgreedById] = useState<Record<string, string>>({});
  const [sellerTargetProdById, setSellerTargetProdById] = useState<Record<string, string>>({});

  // Delivery Assignment inputs
  const [assignVolByOrder, setAssignVolByOrder] = useState<Record<string, string>>({});

  // Announcement Form
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');

  const isAdmin = Boolean(
    profile && ['admin', 'super_admin'].includes(profile.role) && profile.status === 'active'
  );

  // Realtime Firestore listeners for Admin Console
  useEffect(() => {
    if (!user || !isAdmin) {
      setLoading(false);
      return;
    }
    setLoading(true);

    const unsubs: Array<() => void> = [];

    unsubs.push(
      onSnapshot(
        collection(db, 'users'),
        (snap) => {
          const list: UserProfile[] = snap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              uid: data.uid || d.id,
              email: data.email || '',
              fullName: data.fullName || '',
              registerNumber: data.registerNumber ?? null,
              phone: data.phone ?? null,
              collegeId: data.collegeId ?? null,
              department: data.department ?? null,
              yearOfStudy: data.yearOfStudy ?? null,
              hostelOrBlock: data.hostelOrBlock ?? null,
              role: data.role,
              status: data.status,
              emailVerified: Boolean(data.emailVerified),
              createdAt: toIsoString(data.createdAt),
              updatedAt: toIsoString(data.updatedAt),
              lastLoginAt: data.lastLoginAt ? toIsoString(data.lastLoginAt) : undefined,
            };
          });
          list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          setUsers(list);
          setLoading(false);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'users')
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'role_requests'),
        (snap) => {
          const list: RoleRequestItem[] = snap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              userId: data.userId,
              userEmail: data.userEmail || '',
              userName: data.userName || '',
              requestedRole: data.requestedRole,
              justification: data.justification,
              status: data.status,
              decisionNotes: data.decisionNotes ?? null,
              reviewedBy: data.reviewedBy ?? null,
              createdAt: toIsoString(data.createdAt),
            };
          });
          list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          setRoleRequests(list);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'role_requests')
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'volunteer_applications'),
        (snap) => {
          const list: VolunteerApplication[] = snap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              userId: data.userId,
              applicantName: data.applicantName || '',
              applicantEmail: data.applicantEmail || '',
              department: data.department,
              yearOfStudy: data.yearOfStudy,
              phone: data.phone,
              motivation: data.motivation,
              status: data.status,
              adminNotes: data.adminNotes ?? null,
              createdAt: toIsoString(data.createdAt),
              updatedAt: toIsoString(data.updatedAt),
            };
          });
          list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          setVolunteerApps(list);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'volunteer_applications')
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'categories'),
        (snap) => {
          const list: Category[] = snap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              slug: data.slug,
              name: data.name,
              sectionNumber: Number(data.sectionNumber || 0),
              description: data.description || '',
              isStationery: Boolean(data.isStationery),
              displayOrder: Number(data.displayOrder || 0),
              isActive: Boolean(data.isActive),
            };
          });
          list.sort((a, b) => a.displayOrder - b.displayOrder);
          setCategories(list);
          if (list.length > 0) setProdCategoryId((prev) => prev || list[0].id);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'categories')
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'products'),
        (snap) => {
          const list: Product[] = snap.docs.map((d) => {
            const data = d.data();
            return {
              ...(data as Product),
              id: d.id,
              rentedQuantity: Number(data.rentedQuantity || 0),
              soldQuantity: Number(data.soldQuantity || 0),
              createdAt: toIsoString(data.createdAt),
              updatedAt: toIsoString(data.updatedAt),
            };
          });
          list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          setProducts(list);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'products')
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'stock_movements'),
        (snap) => {
          const list: StockMovementItem[] = snap.docs.map((d) => {
            const data = d.data();
            return {
              ...(data as StockMovementItem),
              id: d.id,
              createdAt: toIsoString(data.createdAt),
            };
          });
          list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          setStockMovements(list.slice(0, 200));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'stock_movements')
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'orders'),
        (snap) => {
          const list: Order[] = snap.docs.map((d) => {
            const data = d.data();
            return {
              ...(data as Order),
              id: d.id,
              createdAt: toIsoString(data.createdAt),
              updatedAt: toIsoString(data.updatedAt),
            };
          });
          list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          setOrders(list);
          setOrdersLoaded(true);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'orders')
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'rental_bookings'),
        (snap) => {
          const list: RentalBooking[] = snap.docs.map((d) => {
            const data = d.data();
            return {
              ...(data as RentalBooking),
              id: d.id,
              createdAt: toIsoString(data.createdAt),
              updatedAt: toIsoString(data.updatedAt),
            };
          });
          list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          setRentals(list);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'rental_bookings')
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'payment_records'),
        (snap) => {
          const list: PaymentRecord[] = snap.docs.map((d) => {
            const data = d.data();
            return {
              ...(data as PaymentRecord),
              id: d.id,
              paidAt: toIsoString(data.paidAt),
            };
          });
          list.sort((a, b) => b.paidAt.localeCompare(a.paidAt));
          setPayments(list);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'payment_records')
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'invoices'),
        (snap) => {
          const list: Invoice[] = snap.docs.map((d) => {
            const data = d.data();
            return {
              ...(data as Invoice),
              id: d.id,
              issuedAt: toIsoString(data.issuedAt),
            };
          });
          list.sort((a, b) => b.issuedAt.localeCompare(a.issuedAt));
          setInvoices(list);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'invoices')
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'deposit_transactions'),
        (snap) => {
          const list: DepositTransaction[] = snap.docs.map((d) => {
            const data = d.data();
            return {
              ...(data as DepositTransaction),
              id: d.id,
              createdAt: toIsoString(data.createdAt),
            };
          });
          list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          setDeposits(list);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'deposit_transactions')
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'seller_submissions'),
        (snap) => {
          const list: SellerSubmission[] = snap.docs.map((d) => {
            const data = d.data();
            return {
              ...(data as SellerSubmission),
              id: d.id,
              createdAt: toIsoString(data.createdAt),
              updatedAt: toIsoString(data.updatedAt),
            };
          });
          list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          setSellerSubmissions(list);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'seller_submissions')
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'print_requests'),
        (snap) => {
          const list: PrintRequest[] = snap.docs.map((d) => {
            const data = d.data();
            return {
              ...(data as PrintRequest),
              id: d.id,
              createdAt: toIsoString(data.createdAt),
              updatedAt: toIsoString(data.updatedAt),
            };
          });
          list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          setPrintRequests(list);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'print_requests')
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'delivery_assignments'),
        (snap) => {
          const list: DeliveryAssignment[] = snap.docs.map((d) => {
            const data = d.data();
            return {
              ...(data as DeliveryAssignment),
              id: d.id,
              assignedAt: toIsoString(data.assignedAt),
              updatedAt: toIsoString(data.updatedAt),
            };
          });
          list.sort((a, b) => b.assignedAt.localeCompare(a.assignedAt));
          setDeliveries(list);
          setDeliveriesLoaded(true);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'delivery_assignments')
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'announcements'),
        (snap) => {
          const list: AnnouncementItem[] = snap.docs.map((d) => {
            const data = d.data();
            return {
              ...(data as AnnouncementItem),
              id: d.id,
              createdAt: toIsoString(data.createdAt),
            };
          });
          list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          setAnnouncements(list);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'announcements')
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'audit_logs'),
        (snap) => {
          const list: AuditLogItem[] = snap.docs.map((d) => {
            const data = d.data();
            return {
              ...(data as AuditLogItem),
              id: d.id,
              createdAt: toIsoString(data.createdAt),
            };
          });
          list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          setAuditLogs(list.slice(0, 150));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'audit_logs')
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'product_reviews'),
        (snap) => {
          const list: ProductReview[] = snap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              productId: data.productId || '',
              productName: data.productName || '',
              sku: data.sku || '',
              buyerId: data.buyerId || '',
              buyerName: data.buyerName || '',
              rating: Number(data.rating || 5),
              title: data.title || '',
              comment: data.comment || '',
              isVisible: data.isVisible !== false,
              adminReply: data.adminReply ?? null,
              createdAt: toIsoString(data.createdAt),
              updatedAt: toIsoString(data.updatedAt),
            };
          });
          list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          setProductReviews(list);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'product_reviews')
      )
    );

    unsubs.push(
      onSnapshot(
        doc(db, 'system_settings', 'printing_rates'),
        (snap) => {
          if (snap.exists()) {
            setPrintingRates((prev) => ({ ...prev, ...(snap.data() as Partial<PrintingRates>) }));
          }
        },
        (err) => handleFirestoreError(err, OperationType.GET, 'system_settings/printing_rates')
      )
    );

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [user, isAdmin]);

  // Automatic idempotent 19-section & official catalogue seed on Admin login
  useEffect(() => {
    if (!user || !isAdmin || loading || autoSeededRef.current) return;
    if (categories.length >= 19 && products.length >= OFFICIAL_PRODUCTS_SEED.length) {
      autoSeededRef.current = true;
      return;
    }

    autoSeededRef.current = true;
    seedOfficialCatalogueIdempotent(user.uid)
      .then((res) => {
        if (res.categoriesAdded > 0 || res.productsAdded > 0 || res.ratesUpdated) {
          setActionMessage({
            type: 'ok',
            text: `Synced official RentMyCampus catalogue: +${res.categoriesAdded} section(s), +${res.productsAdded} product(s)/kit(s).`,
          });
        }
      })
      .catch((err) => {
        console.error('Auto-sync catalogue skipped:', err);
      });
  }, [user, isAdmin, loading, categories.length, products.length]);

  // Auto-publish any legacy/unassigned non-delivered classroom orders into the Open Volunteer pool
  useEffect(() => {
    if (!user || !isAdmin || !ordersLoaded || !deliveriesLoaded) return;
    const existingIds = new Set<string>();
    for (const d of deliveries) {
      if (d.id) existingIds.add(d.id);
      if (d.orderId) existingIds.add(d.orderId);
    }
    const pendingToSync = orders.filter(
      (o) =>
        o.deliveryMethod === 'classroom_delivery' &&
        !['cancelled', 'completed', 'delivered'].includes(o.status) &&
        !existingIds.has(o.id) &&
        !autoSyncedOrderIdsRef.current.has(o.id)
    );
    if (pendingToSync.length === 0) return;

    pendingToSync.forEach((o) => autoSyncedOrderIdsRef.current.add(o.id));
    void adminSyncOpenDeliveriesForOrders({
      orders: pendingToSync,
      existingOrderIds: existingIds,
    }).catch((err) => {
      console.warn('Auto-sync open deliveries skipped:', err);
    });
  }, [user, isAdmin, ordersLoaded, deliveriesLoaded, orders, deliveries]);

  const runAction = async (fn: () => Promise<void>, okText: string) => {
    setActionMessage(null);
    try {
      await fn();
      setActionMessage({ type: 'ok', text: okText });
      return true;
    } catch (err) {
      setActionMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Admin action failed.',
      });
      return false;
    }
  };

  const handleManualSyncCatalogue = async () => {
    if (!profile) return;
    setSyncingCatalogue(true);
    setActionMessage(null);
    try {
      const res = await seedOfficialCatalogueIdempotent(profile.uid);
      setActionMessage({
        type: 'ok',
        text: `19-Section Official Catalogue synced idempotently (+${res.categoriesAdded} sections, +${res.productsAdded} products/combo kits${res.ratesUpdated ? ', printing rates updated to ₹0.50/₹1.00/₹20' : ''}). Existing stock preserved.`,
      });
    } catch (err) {
      setActionMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Catalogue sync failed.',
      });
    } finally {
      setSyncingCatalogue(false);
    }
  };

  const handleSyncOfficialImages = async () => {
    if (!profile) return;
    setSyncingImages(true);
    setActionMessage(null);
    try {
      const res = await adminSyncOfficialProductImages(profile.uid);
      setActionMessage({
        type: 'ok',
        text: `Official individual product images synced in Firestore: ${res.updatedCount} SKU document(s) updated.`,
      });
    } catch (err) {
      setActionMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Product image sync failed.',
      });
    } finally {
      setSyncingImages(false);
    }
  };

  const kpis = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    let totalAvailStock = 0;
    let lowStockCount = 0;
    let outOfStockCount = 0;

    for (const p of products) {
      const avail = Number(p.availableQuantity || 0);
      const reorder = Number(p.reorderLevel || 5);
      totalAvailStock += avail;
      if (avail === 0) outOfStockCount += 1;
      else if (avail <= reorder) lowStockCount += 1;
    }

    return {
      registeredUsers: users.length,
      buyers: users.filter((u) => u.role === 'buyer').length,
      pendingAdmins: roleRequests.filter((r) => r.status === 'pending' && r.requestedRole === 'admin').length,
      pendingVolunteers: volunteerApps.filter((v) => v.status === 'pending').length,
      sellerSubmissions: sellerSubmissions.length,
      totalProducts: products.length,
      totalAvailStock,
      lowStockCount,
      outOfStockCount,
      activeRentals: rentals.filter((r) => ['reserved', 'active', 'return_requested'].includes(r.status)).length,
      overdueRentals: rentals.filter(
        (r) => r.status === 'overdue' || (['reserved', 'active'].includes(r.status) && r.endDate < today)
      ).length,
      totalOrders: orders.length,
      pendingOrders: orders.filter((o) => !['completed', 'delivered', 'cancelled'].includes(o.status)).length,
      completedOrders: orders.filter((o) => ['completed', 'delivered'].includes(o.status)).length,
      printRequests: printRequests.length,
      deliveries: deliveries.length,
      payments: payments.length,
      deposits: deposits.length,
    };
  }, [
    users,
    roleRequests,
    volunteerApps,
    sellerSubmissions,
    products,
    rentals,
    orders,
    printRequests,
    deliveries,
    payments,
    deposits,
  ]);

  const activeVolunteers = useMemo(
    () => users.filter((u) => u.role === 'volunteer' && u.status === 'active'),
    [users]
  );

  const invoiceByOrderId = useMemo(() => new Map(invoices.map((i) => [i.orderId, i])), [invoices]);
  const paymentByOrderId = useMemo(() => new Map(payments.map((p) => [p.orderId, p])), [payments]);

  const handleInstantStorageImageUpload = async (file: File) => {
    setUploadingImg(true);
    setActionMessage(null);
    try {
      const url = await uploadProductImageToStorage(prodSku.trim() || 'item', file);
      setProdImgUrl(url);
      setProdImgFile(null);
      setActionMessage({ type: 'ok', text: 'Product image uploaded to Firebase Storage and linked.' });
    } catch (err) {
      setActionMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Image upload failed.',
      });
    } finally {
      setUploadingImg(false);
    }
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;

    const ok = await runAction(async () => {
      let imageUrl = prodImgUrl.trim() || null;
      if (prodImgFile) {
        imageUrl = await uploadProductImageToStorage(prodSku.trim() || 'item', prodImgFile);
      }

      const selectedCat = categories.find((c) => c.id === prodCategoryId);
      await adminUpsertProduct({
        actor: profile,
        id: editingProductId,
        sku: prodSku,
        name: prodName,
        description: prodDesc,
        categoryId: prodCategoryId,
        categoryName: selectedCat?.name || prodCategoryId,
        classification: prodClass,
        isRentalEligible: prodRentalOk,
        isPurchaseEligible: prodBuyOk,
        isStationery: prodStationery,
        dailyRentalPrice: prodDailyRate !== '' ? Number(prodDailyRate) : null,
        purchasePrice: prodBuyPrice !== '' ? Number(prodBuyPrice) : null,
        securityDeposit: Number(prodDeposit || 0),
        comboKitPrice: prodComboPrice !== '' ? Number(prodComboPrice) : null,
        reorderLevel: Number(prodReorder || 5),
        initialStock: Number(prodInitialStock || 0),
        imageUrl,
      });
    }, editingProductId ? 'Product and pricing updated in Firestore.' : 'Product created in Firestore.');

    if (ok) {
      setEditingProductId(null);
      setProdSku('');
      setProdName('');
      setProdDesc('');
      setProdDailyRate('');
      setProdBuyPrice('');
      setProdDeposit('0');
      setProdComboPrice('');
      setProdInitialStock('0');
      setProdImgUrl('');
      setProdImgFile(null);
    }
  };

  const loadProductIntoEditor = (p: Product) => {
    setEditingProductId(p.id);
    setProdSku(p.sku);
    setProdName(p.name);
    setProdDesc(p.description);
    setProdCategoryId(p.categoryId);
    setProdClass(p.classification);
    setProdRentalOk(p.isRentalEligible);
    setProdBuyOk(p.isPurchaseEligible);
    setProdStationery(p.isStationery);
    setProdDailyRate(p.dailyRentalPrice != null ? String(p.dailyRentalPrice) : '');
    setProdBuyPrice(p.purchasePrice != null ? String(p.purchasePrice) : '');
    setProdDeposit(String(p.securityDeposit ?? 0));
    setProdComboPrice(p.comboKitPrice != null ? String(p.comboKitPrice) : '');
    setProdReorder(String(p.reorderLevel ?? 5));
    setProdImgUrl(p.imageUrl ?? '');
    setProdImgFile(null);
  };

  const handleSpreadsheetSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setActionMessage(null);
    const preview = await parseAndPreviewCatalogueFile(file, products, categories);
    setImportPreview(preview);
    e.target.value = '';
  };

  const handleConfirmImport = async () => {
    if (!profile || !importPreview || importPreview.validRows.length === 0) return;
    setImportBusy(true);
    await runAction(async () => {
      const { inserted, updated } = await commitCatalogueImport({
        actor: profile,
        preview: importPreview,
        existingProducts: products,
        categories,
      });
      setImportPreview(null);
      setActionMessage({
        type: 'ok',
        text: `Catalogue import completed: ${inserted} created, ${updated} updated.`,
      });
    }, 'Catalogue spreadsheet imported to Firestore.');
    setImportBusy(false);
  };

  const downloadImportTemplate = () => {
    exportRowsToExcel(
      [
        {
          sku: 'RMC-CAT-01',
          name: 'Example Engineering Item',
          description: 'Official description',
          categorySlug: categories[0]?.slug || 'engineering-graphics-drawing',
          classification: 'rental_equipment',
          isRentalEligible: true,
          isPurchaseEligible: false,
          isStationery: false,
          dailyRentalPrice: 20,
          purchasePrice: '',
          securityDeposit: 150,
          comboKitPrice: '',
          stockQuantity: 10,
          reorderLevel: 3,
          imageUrl: '',
        },
      ],
      'rentmycampus_catalogue_template',
      'CatalogueTemplate'
    );
  };

  const openPrintPdf = async (pr: PrintRequest) => {
    try {
      const url = pr.pdfUrl || (await getDownloadURL(ref(storage, pr.pdfStoragePath)));
      const link = document.createElement('a');
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.click();
    } catch (err) {
      setActionMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to open stored PDF.',
      });
    }
  };

  if (!user || !isAdmin) {
    return (
      <SurfaceCard padding="lg" className="max-w-lg mx-auto text-center space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-[#E5EBE0] border border-[#A7B9A2] text-[#536B57] flex items-center justify-center mx-auto">
          <Lock className="w-6 h-6" />
        </div>
        <h2 className="text-xl font-semibold text-[#536B57]">Authorised Admin Portal Only</h2>
        <p className="text-sm text-[#737B70]">
          Access to the RentMyCampus Operations Centre is verified by Firebase Security Rules. Only the
          bootstrapped Super Admin or approved active Admins can enter.
        </p>
        {!user && (
          <Button type="button" onClick={onRequireAuth}>
            Sign In / First Super Admin Setup
          </Button>
        )}
      </SurfaceCard>
    );
  }

  const filteredUsers = users.filter(
    (u) =>
      !searchTerm ||
      u.fullName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      u.email.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (u.registerNumber || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
      u.role.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const filteredCatalogueProducts = products.filter(
    (p) =>
      !catalogueSearch ||
      p.name.toLowerCase().includes(catalogueSearch.toLowerCase()) ||
      p.sku.toLowerCase().includes(catalogueSearch.toLowerCase()) ||
      p.categoryName.toLowerCase().includes(catalogueSearch.toLowerCase())
  );

  const editorPreviewImage = resolveProductImage(prodImgUrl.trim() || null, prodCategoryId, prodStationery, prodSku);

  return (
    <div className="space-y-6">
      {/* Compact Operations Bar */}
      <SurfaceCard padding="md" className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-lg sm:text-xl font-semibold text-[#536B57] flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-[#536B57] shrink-0" />
            RentMyCampus Operations Centre
          </h1>
          <p className="text-xs text-[#737B70] mt-0.5 tabular-nums">
            {profile?.fullName} ({profile?.role}) · {categories.length}/19 Sections · {products.length} SKUs
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={syncingCatalogue}
            onClick={handleManualSyncCatalogue}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncingCatalogue ? 'animate-spin' : ''}`} />
            Sync Official 19-Section Catalogue &amp; Rates
          </Button>
          <StatusBadge tone="forest">
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
            Live Sync
          </StatusBadge>
        </div>
      </SurfaceCard>

      {/* Secondary Operations Strip (allows jumping across all 8 admin modules on any viewport) */}
      <SurfaceCard padding="none" className="p-1.5 overflow-x-auto">
        <div className="flex items-center gap-1 min-w-max">
          {[
            { id: 'overview', label: 'Overview & Exports' },
            { id: 'users', label: 'Users & Approvals' },
            { id: 'catalogue', label: 'Catalogue & Images' },
            { id: 'inventory', label: 'Stock Matrix' },
            { id: 'orders_rentals', label: 'Orders & Deposits' },
            { id: 'sellers', label: 'Seller Intake' },
            { id: 'printing_deliveries', label: 'Printing & Dispatch' },
            { id: 'announcements_audit', label: 'Notices & Audit' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as AdminTab)}
              className={`min-h-[38px] px-3 py-1.5 text-xs font-medium rounded-xl whitespace-nowrap transition-colors ${
                tab === t.id
                  ? 'bg-[#536B57] text-[#FFFEFA]'
                  : 'text-[#737B70] hover:text-[#536B57] hover:bg-[#F0EFE6]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </SurfaceCard>

      {actionMessage && (
        <div
          className={`p-3.5 rounded-xl text-xs border ${
            actionMessage.type === 'ok'
              ? 'bg-[#E5EBE0] border-[#A7B9A2] text-[#536B57]'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {actionMessage.text}
        </div>
      )}

      {/* 1. OVERVIEW & SPREADSHEET EXPORTS */}
      {tab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 sm:gap-4">
            {[
              { label: 'Registered Users', val: kpis.registeredUsers },
              { label: 'Buyers', val: kpis.buyers },
              { label: 'Pending Admins', val: kpis.pendingAdmins },
              { label: 'Pending Volunteers', val: kpis.pendingVolunteers },
              { label: 'Seller Submissions', val: kpis.sellerSubmissions },
              { label: 'Total Products', val: kpis.totalProducts },
              { label: 'Available Stock', val: kpis.totalAvailStock },
              { label: 'Low-Stock Items', val: kpis.lowStockCount },
              { label: 'Out-of-Stock Items', val: kpis.outOfStockCount },
              { label: 'Active Rentals', val: kpis.activeRentals },
              { label: 'Overdue Rentals', val: kpis.overdueRentals },
              { label: 'Total Orders', val: kpis.totalOrders },
              { label: 'Pending Orders', val: kpis.pendingOrders },
              { label: 'Completed Orders', val: kpis.completedOrders },
              { label: 'Print Requests', val: kpis.printRequests },
              { label: 'Deliveries', val: kpis.deliveries },
              { label: 'Demo Payments', val: kpis.payments },
              { label: 'Deposit Txns', val: kpis.deposits },
            ].map((m) => (
              <SurfaceCard key={m.label} padding="sm">
                <p className="text-[11px] text-[#737B70] truncate">{m.label}</p>
                <p className="text-2xl font-bold font-mono text-[#536B57] tabular-nums mt-1">{m.val}</p>
              </SurfaceCard>
            ))}
          </div>

          <SurfaceCard padding="lg" className="space-y-4">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5 text-[#536B57]" />
              <h2 className="text-base font-semibold text-[#536B57]">
                Real-Time Firestore Exports (Excel .xlsx &amp; CSV)
              </h2>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {[
                { key: 'registered_users', label: 'Registered Users', rows: users },
                { key: 'products', label: 'Products & Prices', rows: products },
                {
                  key: 'inventory',
                  label: 'Inventory Snapshot',
                  rows: products.map((p) => ({
                    sku: p.sku,
                    name: p.name,
                    availableQuantity: p.availableQuantity,
                    reservedQuantity: p.reservedQuantity,
                    rentedQuantity: p.rentedQuantity ?? 0,
                    soldQuantity: p.soldQuantity ?? 0,
                    damagedQuantity: p.damagedQuantity,
                    totalQuantity: p.totalQuantity,
                    reorderLevel: p.reorderLevel,
                  })),
                },
                { key: 'stock_movements', label: 'Stock Movements', rows: stockMovements },
                { key: 'orders', label: 'Orders', rows: orders },
                { key: 'rentals', label: 'Rental Bookings', rows: rentals },
                { key: 'payments', label: 'Demo Payments & Receipts', rows: payments },
                { key: 'invoices', label: 'Invoices Ledger', rows: invoices },
                { key: 'deposits', label: 'Security Deposits', rows: deposits },
                { key: 'seller_submissions', label: 'Seller Submissions', rows: sellerSubmissions },
                { key: 'volunteer_applications', label: 'Volunteer Applications', rows: volunteerApps },
                { key: 'printing_requests', label: 'Printing Requests', rows: printRequests },
                { key: 'deliveries', label: 'Deliveries', rows: deliveries },
                { key: 'product_reviews', label: 'Student Reviews & Ratings', rows: productReviews },
              ].map((exp) => (
                <div
                  key={exp.key}
                  className="p-3.5 border border-[#E3E3D9] rounded-xl bg-[#F0EFE6]/60 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-[#536B57] truncate">{exp.label}</p>
                    <p className="text-[#737B70] font-mono tabular-nums">{exp.rows.length} rows</p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => exportRowsToExcel(exp.rows as any[], exp.key, exp.label)}
                    >
                      <Download className="w-3 h-3" />
                      XLSX
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => exportRowsToCsv(exp.rows as any[], exp.key)}
                    >
                      CSV
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </SurfaceCard>

          <SurfaceCard padding="lg" className="space-y-4">
            <h3 className="text-base font-semibold text-[#536B57]">Editable Printing &amp; Binding Rates (INR)</h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 text-xs">
              {Object.entries(printingRates).map(([k, v]) => (
                <div key={k}>
                  <label className="block text-[#737B70] mb-1 capitalize">{k.replace(/_/g, ' ')}</label>
                  <Input
                    type="number"
                    step="0.01"
                    value={v}
                    onChange={(e) =>
                      setPrintingRates((prev) => ({ ...prev, [k]: Number(e.target.value) }))
                    }
                    className="font-mono tabular-nums"
                  />
                </div>
              ))}
            </div>
            <Button
              type="button"
              onClick={() =>
                runAction(async () => {
                  await setDoc(doc(db, 'system_settings', 'printing_rates'), {
                    ...printingRates,
                    updatedBy: profile!.uid,
                    updatedAt: serverTimestamp(),
                  });
                }, 'Printing rates saved to Firestore.')
              }
            >
              Save Printing Rates
            </Button>
          </SurfaceCard>
        </div>
      )}

      {/* 2. USERS, ADMIN REQUESTS & VOLUNTEER APPROVALS */}
      {tab === 'users' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <SurfaceCard padding="md" className="space-y-3">
              <h3 className="text-base font-semibold text-[#536B57]">Pending Admin Role Requests</h3>
              {roleRequests.length === 0 ? (
                <p className="text-xs text-[#737B70]">No role requests found.</p>
              ) : (
                roleRequests.map((rr) => (
                  <div key={rr.id} className="p-3.5 border border-[#E3E3D9] rounded-xl text-xs space-y-2">
                    <div className="flex justify-between items-center gap-2">
                      <span className="font-semibold text-[#536B57]">
                        {rr.userName || rr.userEmail || rr.userId} ({rr.requestedRole})
                      </span>
                      <StatusBadge tone={statusTone(rr.status)}>{rr.status}</StatusBadge>
                    </div>
                    <p className="text-[#737B70]">{rr.justification}</p>
                    {rr.status === 'pending' && (
                      <div className="flex gap-2">
                        <Button
                          type="button"
                          size="sm"
                          onClick={() =>
                            runAction(
                              () =>
                                adminDecideRoleRequest({
                                  actor: profile!,
                                  requestId: rr.id,
                                  decision: 'approved',
                                }),
                              'Admin role request approved.'
                            )
                          }
                        >
                          Approve
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="danger"
                          onClick={() =>
                            runAction(
                              () =>
                                adminDecideRoleRequest({
                                  actor: profile!,
                                  requestId: rr.id,
                                  decision: 'rejected',
                                }),
                              'Admin role request rejected.'
                            )
                          }
                        >
                          Reject
                        </Button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </SurfaceCard>

            <SurfaceCard padding="md" className="space-y-3">
              <h3 className="text-base font-semibold text-[#536B57]">Volunteer Applications</h3>
              {volunteerApps.length === 0 ? (
                <p className="text-xs text-[#737B70]">No volunteer applications found.</p>
              ) : (
                volunteerApps.map((va) => (
                  <div key={va.id} className="p-3.5 border border-[#E3E3D9] rounded-xl text-xs space-y-2">
                    <div className="flex justify-between items-center gap-2">
                      <span className="font-semibold text-[#536B57]">
                        {va.applicantName || va.userId} · {va.department} ({va.yearOfStudy})
                      </span>
                      <StatusBadge tone={statusTone(va.status)}>{va.status}</StatusBadge>
                    </div>
                    <p className="text-[#737B70]">{va.motivation}</p>
                    <div className="flex flex-wrap gap-2">
                      {va.status !== 'approved' && (
                        <Button
                          type="button"
                          size="sm"
                          onClick={() =>
                            runAction(
                              () =>
                                adminDecideVolunteer({
                                  actor: profile!,
                                  applicationId: va.id,
                                  decision: 'approved',
                                }),
                              'Volunteer approved and activated.'
                            )
                          }
                        >
                          Approve / Reactivate
                        </Button>
                      )}
                      {va.status === 'pending' && (
                        <Button
                          type="button"
                          size="sm"
                          variant="danger"
                          onClick={() =>
                            runAction(
                              () =>
                                adminDecideVolunteer({
                                  actor: profile!,
                                  applicationId: va.id,
                                  decision: 'rejected',
                                }),
                              'Volunteer rejected.'
                            )
                          }
                        >
                          Reject
                        </Button>
                      )}
                      {va.status === 'approved' && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            runAction(
                              () =>
                                adminDecideVolunteer({
                                  actor: profile!,
                                  applicationId: va.id,
                                  decision: 'suspended',
                                }),
                              'Volunteer suspended.'
                            )
                          }
                        >
                          Suspend
                        </Button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </SurfaceCard>
          </div>

          <SurfaceCard padding="md" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-base font-semibold text-[#536B57]">
                All Registered Users ({filteredUsers.length})
              </h3>
              <SearchInput
                value={searchTerm}
                onChange={setSearchTerm}
                placeholder="Search name, register no, email, role..."
                className="w-full sm:w-72"
              />
            </div>

            <DataTable
              rows={filteredUsers}
              rowKey={(u) => u.id}
              pageSize={25}
              emptyText="No registered users match your search."
              mobileRender={(u) => (
                <div className="p-3.5 border border-[#E3E3D9] rounded-xl text-xs space-y-2 bg-[#FFFEFA]">
                  <div className="flex justify-between items-start gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-[#536B57] truncate">{u.fullName || '—'}</p>
                      <p className="text-[#737B70] break-all">{u.email}</p>
                    </div>
                    <StatusBadge tone="forest">{u.role}</StatusBadge>
                  </div>
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[#737B70] font-mono">
                      {u.registerNumber || u.collegeId || '—'} · {u.status}
                    </span>
                    {u.uid !== user.uid && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          runAction(async () => {
                            const nextStatus = u.status === 'suspended' ? 'active' : 'suspended';
                            await updateDoc(doc(db, 'users', u.uid), {
                              status: nextStatus,
                              updatedAt: serverTimestamp(),
                            });
                          }, 'User status updated.')
                        }
                      >
                        {u.status === 'suspended' ? 'Reactivate' : 'Suspend'}
                      </Button>
                    )}
                  </div>
                </div>
              )}
              columns={[
                {
                  key: 'name',
                  header: 'Name',
                  render: (u) => <span className="font-medium text-[#536B57]">{u.fullName || '—'}</span>,
                },
                {
                  key: 'reg',
                  header: 'Reg No / ID',
                  render: (u) => <span className="font-mono">{u.registerNumber || u.collegeId || '—'}</span>,
                },
                {
                  key: 'email',
                  header: 'Email',
                  render: (u) => <span className="text-[#737B70]">{u.email}</span>,
                },
                {
                  key: 'role',
                  header: 'Role',
                  render: (u) => <StatusBadge tone="forest">{u.role}</StatusBadge>,
                },
                {
                  key: 'status',
                  header: 'Status',
                  render: (u) => <StatusBadge tone={statusTone(u.status)}>{u.status}</StatusBadge>,
                },
                {
                  key: 'action',
                  header: 'Action',
                  align: 'right',
                  render: (u) =>
                    u.uid !== user.uid ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          runAction(async () => {
                            const nextStatus = u.status === 'suspended' ? 'active' : 'suspended';
                            await updateDoc(doc(db, 'users', u.uid), {
                              status: nextStatus,
                              updatedAt: serverTimestamp(),
                            });
                          }, 'User status updated.')
                        }
                      >
                        {u.status === 'suspended' ? 'Reactivate' : 'Suspend'}
                      </Button>
                    ) : (
                      <span className="text-[#737B70]">You</span>
                    ),
                },
              ]}
            />
          </SurfaceCard>
        </div>
      )}

      {/* 3. CATALOGUE, PRICING, INDIVIDUAL PRODUCT IMAGES & EXCEL/CSV IMPORT */}
      {tab === 'catalogue' && (
        <div className="space-y-6">
          {/* Official Images & Spreadsheet Importer Bar */}
          <SurfaceCard padding="md" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-[#536B57] flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4" />
                  Catalogue Sync, Official Product Images &amp; Excel/CSV Importer
                </h3>
                <p className="text-xs text-[#737B70] mt-0.5">
                  Sync all 59 individual studio images across Firestore documents, upload custom product
                  photos, or batch import SKUs via .xlsx / .csv.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={syncingImages}
                  onClick={handleSyncOfficialImages}
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  {syncingImages ? 'Syncing Images...' : 'Sync Official Product Images (59 SKUs)'}
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={downloadImportTemplate}>
                  Download Template
                </Button>
                <label className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#536B57] text-[#FFFEFA] text-xs font-medium hover:bg-[#435947] cursor-pointer inline-flex items-center gap-1.5">
                  <Upload className="w-3.5 h-3.5" />
                  Upload .xlsx / .csv
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    className="hidden"
                    onChange={handleSpreadsheetSelect}
                  />
                </label>
              </div>
            </div>

            {importPreview && (
              <div className="p-4 rounded-xl bg-[#F0EFE6] border border-[#E3E3D9] space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold text-[#536B57]">
                    Preview: {importPreview.filename} — {importPreview.validRows.length} valid row(s),{' '}
                    {importPreview.existingSkusToUpdate.length} existing SKU updates,{' '}
                    {importPreview.errors.length} error(s)
                  </p>
                  <div className="flex gap-2">
                    <Button type="button" size="sm" variant="outline" onClick={() => setImportPreview(null)}>
                      Cancel
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={importBusy || importPreview.validRows.length === 0}
                      onClick={handleConfirmImport}
                    >
                      {importBusy ? 'Importing...' : `Confirm & Import ${importPreview.validRows.length} Row(s)`}
                    </Button>
                  </div>
                </div>

                {importPreview.errors.length > 0 && (
                  <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-red-800 space-y-1 max-h-32 overflow-y-auto">
                    {importPreview.errors.map((err, i) => (
                      <p key={i}>{err}</p>
                    ))}
                  </div>
                )}

                {importPreview.validRows.length > 0 && (
                  <div className="overflow-x-auto max-h-56 overflow-y-auto border border-[#E3E3D9] rounded-xl bg-[#FFFEFA]">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-[#E3E3D9] text-[#737B70]">
                          <th className="p-2">SKU</th>
                          <th className="p-2">Name</th>
                          <th className="p-2">Category</th>
                          <th className="p-2">Rent/d</th>
                          <th className="p-2">Buy</th>
                          <th className="p-2">Deposit</th>
                          <th className="p-2">Stock</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E3E3D9] tabular-nums">
                        {importPreview.validRows.slice(0, 50).map((r) => (
                          <tr key={r.sku}>
                            <td className="p-2 font-mono">{r.sku}</td>
                            <td className="p-2 font-medium text-[#536B57]">{r.name}</td>
                            <td className="p-2">{r.categorySlug}</td>
                            <td className="p-2 font-mono">{r.dailyRentalPrice ?? '—'}</td>
                            <td className="p-2 font-mono">{r.purchasePrice ?? r.comboKitPrice ?? '—'}</td>
                            <td className="p-2 font-mono">{r.securityDeposit}</td>
                            <td className="p-2 font-mono">{r.stockQuantity}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </SurfaceCard>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <SurfaceCard padding="md" className="lg:col-span-5">
              <form onSubmit={handleSaveProduct} className="space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-semibold text-[#536B57] flex items-center gap-1.5">
                    <Plus className="w-4 h-4" />
                    {editingProductId ? 'Edit Product & Pricing' : 'Add Official Product / Kit'}
                  </h3>
                  {editingProductId && (
                    <button
                      type="button"
                      onClick={() => setEditingProductId(null)}
                      className="text-[#536B57] underline"
                    >
                      Cancel Edit
                    </button>
                  )}
                </div>

                {/* Live 4:3 Studio Photo Preview */}
                <div className="rounded-xl overflow-hidden border border-[#E3E3D9] bg-[#F0EFE6]">
                  <ProductImage src={editorPreviewImage} alt={prodName || prodSku || 'Product Preview'} aspect="4/3" />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block font-medium mb-1">SKU</label>
                    <Input
                      type="text"
                      required
                      value={prodSku}
                      onChange={(e) => setProdSku(e.target.value)}
                      placeholder="RMC-EG-01"
                      className="font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Classification</label>
                    <Select
                      value={prodClass}
                      onChange={(e) => setProdClass(e.target.value as ProductClassification)}
                    >
                      <option value="rental_equipment">Rental Equipment</option>
                      <option value="purchase_stationery">Purchase / Stationery</option>
                      <option value="hybrid">Hybrid (Rent or Buy)</option>
                      <option value="combo_kit">Official Combo Kit</option>
                      <option value="pending_classification">Pending Classification</option>
                    </Select>
                  </div>
                </div>

                <div>
                  <label className="block font-medium mb-1">Product Name</label>
                  <Input
                    type="text"
                    required
                    value={prodName}
                    onChange={(e) => setProdName(e.target.value)}
                  />
                </div>

                <div>
                  <label className="block font-medium mb-1">Official Category (19 Sections)</label>
                  <Select value={prodCategoryId} onChange={(e) => setProdCategoryId(e.target.value)}>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.sectionNumber}. {c.name}
                      </option>
                    ))}
                  </Select>
                </div>

                <div>
                  <label className="block font-medium mb-1">Description</label>
                  <textarea
                    rows={2}
                    value={prodDesc}
                    onChange={(e) => setProdDesc(e.target.value)}
                    className="w-full px-3 py-2 border border-[#E3E3D9] rounded-xl focus:outline-none focus:border-[#536B57]"
                  />
                </div>

                <div className="flex flex-wrap gap-4 py-1">
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={prodRentalOk}
                      onChange={(e) => setProdRentalOk(e.target.checked)}
                      className="accent-[#536B57]"
                    />
                    Rental Eligible
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={prodBuyOk}
                      onChange={(e) => setProdBuyOk(e.target.checked)}
                      className="accent-[#536B57]"
                    />
                    Purchase Eligible
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={prodStationery}
                      onChange={(e) => setProdStationery(e.target.checked)}
                      className="accent-[#536B57]"
                    />
                    Stationery Shop Item
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block font-medium mb-1">Daily Rental Price (₹)</label>
                    <Input
                      type="number"
                      step="0.01"
                      value={prodDailyRate}
                      onChange={(e) => setProdDailyRate(e.target.value)}
                      className="font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Security Deposit (₹)</label>
                    <Input
                      type="number"
                      step="0.01"
                      value={prodDeposit}
                      onChange={(e) => setProdDeposit(e.target.value)}
                      className="font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Purchase Price (₹)</label>
                    <Input
                      type="number"
                      step="0.01"
                      value={prodBuyPrice}
                      onChange={(e) => setProdBuyPrice(e.target.value)}
                      className="font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Combo Kit Price (₹)</label>
                    <Input
                      type="number"
                      step="0.01"
                      value={prodComboPrice}
                      onChange={(e) => setProdComboPrice(e.target.value)}
                      className="font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {!editingProductId && (
                    <div>
                      <label className="block font-medium mb-1">Initial Stock Qty</label>
                      <Input
                        type="number"
                        min={0}
                        value={prodInitialStock}
                        onChange={(e) => setProdInitialStock(e.target.value)}
                        className="font-mono"
                      />
                    </div>
                  )}
                  <div>
                    <label className="block font-medium mb-1">Reorder Level</label>
                    <Input
                      type="number"
                      min={0}
                      value={prodReorder}
                      onChange={(e) => setProdReorder(e.target.value)}
                      className="font-mono"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="block font-medium">Product Image URL or Upload to Firebase Storage</label>
                  <Input
                    type="text"
                    value={prodImgUrl}
                    onChange={(e) => setProdImgUrl(e.target.value)}
                    placeholder="https://... or /src/assets/images/..."
                  />
                  <label className="flex items-center justify-between gap-2 min-h-[42px] px-3 py-2 border border-dashed border-[#536B57] rounded-xl bg-[#F0EFE6] hover:bg-[#E5EBE0] cursor-pointer">
                    <span className="font-medium text-[#536B57] truncate">
                      {uploadingImg
                        ? 'Uploading to Firebase Storage...'
                        : 'Upload Custom Photo to Storage'}
                    </span>
                    <Upload className="w-4 h-4 text-[#536B57] shrink-0" />
                    <input
                      type="file"
                      accept="image/*"
                      disabled={uploadingImg}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) handleInstantStorageImageUpload(file);
                        e.target.value = '';
                      }}
                      className="sr-only"
                    />
                  </label>
                </div>

                <Button type="submit" fullWidth size="lg">
                  {editingProductId ? 'Update Product & Save Price History' : 'Create Product'}
                </Button>
              </form>
            </SurfaceCard>

            <SurfaceCard padding="md" className="lg:col-span-7 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-base font-semibold text-[#536B57]">
                  Catalogue Products ({filteredCatalogueProducts.length})
                </h3>
                <SearchInput
                  value={catalogueSearch}
                  onChange={setCatalogueSearch}
                  placeholder="Filter by SKU or name..."
                  className="w-full sm:w-56"
                />
              </div>

              {filteredCatalogueProducts.length === 0 ? (
                <p className="text-xs text-[#737B70]">
                  No products match your filter. Click &quot;Sync Official 19-Section Catalogue &amp; Rates&quot;
                  above or import via Excel/CSV.
                </p>
              ) : (
                <div className="space-y-2.5 max-h-[780px] overflow-y-auto pr-1">
                  {filteredCatalogueProducts.map((p) => (
                    <div
                      key={p.id}
                      className="p-3 border border-[#E3E3D9] rounded-xl flex items-center justify-between gap-3 text-xs bg-[#FFFEFA] hover:border-[#A7B9A2] transition-colors"
                    >
                      <div className="w-16 shrink-0 rounded-lg overflow-hidden border border-[#E3E3D9]">
                        <ProductImage
                          src={resolveProductImage(p.imageUrl, p.categoryId, p.isStationery, p.sku)}
                          alt={p.name}
                          aspect="4/3"
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold text-[#536B57] truncate">
                          {p.name} <span className="font-mono text-[#737B70]">({p.sku})</span>
                        </p>
                        <p className="text-[#737B70] tabular-nums truncate">
                          {p.categoryName} · Daily ₹{p.dailyRentalPrice ?? '—'} · Buy ₹
                          {p.purchasePrice ?? p.comboKitPrice ?? '—'} · Dep ₹{p.securityDeposit ?? 0} · Avail{' '}
                          {p.availableQuantity ?? 0}
                        </p>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => loadProductIntoEditor(p)}
                      >
                        Edit / Price
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </SurfaceCard>
          </div>
        </div>
      )}

      {/* 4. INVENTORY & STOCK MOVEMENTS */}
      {tab === 'inventory' && (
        <div className="space-y-6">
          <SurfaceCard padding="md" className="space-y-4">
            <h3 className="text-base font-semibold text-[#536B57]">Editable Inventory Stock Matrix</h3>
            <DataTable
              rows={products}
              rowKey={(p) => p.id}
              pageSize={25}
              emptyText="Add products first to manage stock."
              mobileRender={(p) => (
                <div className="p-3.5 border border-[#E3E3D9] rounded-xl space-y-2.5 text-xs bg-[#FFFEFA]">
                  <div>
                    <p className="font-semibold text-[#536B57]">{p.name}</p>
                    <p className="font-mono text-[11px] text-[#737B70]">{p.sku}</p>
                  </div>
                  <div className="grid grid-cols-3 gap-2 p-2.5 rounded-xl bg-[#F0EFE6] font-mono text-[11px] tabular-nums">
                    <span>Avail: <strong>{p.availableQuantity}</strong></span>
                    <span>Rented: <strong>{p.rentedQuantity ?? 0}</strong></span>
                    <span>Sold: <strong>{p.soldQuantity ?? 0}</strong></span>
                    <span>Rsrv: <strong>{p.reservedQuantity}</strong></span>
                    <span>Dmg: <strong>{p.damagedQuantity}</strong></span>
                    <span>Total: <strong>{p.totalQuantity}</strong></span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <Input
                      type="number"
                      value={stockDeltaById[p.id] || ''}
                      onChange={(e) => setStockDeltaById({ ...stockDeltaById, [p.id]: e.target.value })}
                      placeholder="Delta (+5/-2)"
                      className="font-mono"
                    />
                    <Input
                      type="text"
                      value={stockReasonById[p.id] || ''}
                      onChange={(e) => setStockReasonById({ ...stockReasonById, [p.id]: e.target.value })}
                      placeholder="Reason"
                    />
                  </div>
                  <Button
                    type="button"
                    fullWidth
                    size="sm"
                    onClick={() => {
                      const delta = Number(stockDeltaById[p.id] || 0);
                      if (!delta) return;
                      runAction(
                        () =>
                          adminAdjustStock({
                            actor: profile!,
                            productId: p.id,
                            delta,
                            reason: stockReasonById[p.id] || 'Admin stock adjustment',
                          }),
                        `Stock adjusted by ${delta}.`
                      );
                    }}
                  >
                    Update Stock
                  </Button>
                </div>
              )}
              columns={[
                {
                  key: 'product',
                  header: 'Product',
                  render: (p) => (
                    <div>
                      <p className="font-medium text-[#536B57]">{p.name}</p>
                      <p className="font-mono text-[11px] text-[#737B70]">{p.sku}</p>
                    </div>
                  ),
                },
                {
                  key: 'avail',
                  header: 'Avail',
                  align: 'right',
                  render: (p) => <span className="font-mono font-semibold">{p.availableQuantity}</span>,
                },
                {
                  key: 'rented',
                  header: 'Rented',
                  align: 'right',
                  render: (p) => <span className="font-mono">{p.rentedQuantity ?? 0}</span>,
                },
                {
                  key: 'sold',
                  header: 'Sold',
                  align: 'right',
                  render: (p) => <span className="font-mono">{p.soldQuantity ?? 0}</span>,
                },
                {
                  key: 'reserved',
                  header: 'Rsrv',
                  align: 'right',
                  render: (p) => <span className="font-mono">{p.reservedQuantity}</span>,
                },
                {
                  key: 'damaged',
                  header: 'Dmg',
                  align: 'right',
                  render: (p) => <span className="font-mono">{p.damagedQuantity}</span>,
                },
                {
                  key: 'total',
                  header: 'Total',
                  align: 'right',
                  render: (p) => <span className="font-mono">{p.totalQuantity}</span>,
                },
                {
                  key: 'delta',
                  header: 'Delta (+/-)',
                  render: (p) => (
                    <input
                      type="number"
                      value={stockDeltaById[p.id] || ''}
                      onChange={(e) => setStockDeltaById({ ...stockDeltaById, [p.id]: e.target.value })}
                      placeholder="+5 / -2"
                      className="w-20 min-h-[36px] px-2 py-1 border border-[#E3E3D9] rounded-lg font-mono"
                    />
                  ),
                },
                {
                  key: 'reason',
                  header: 'Reason',
                  render: (p) => (
                    <input
                      type="text"
                      value={stockReasonById[p.id] || ''}
                      onChange={(e) => setStockReasonById({ ...stockReasonById, [p.id]: e.target.value })}
                      placeholder="Restock / Audit"
                      className="w-32 min-h-[36px] px-2 py-1 border border-[#E3E3D9] rounded-lg"
                    />
                  ),
                },
                {
                  key: 'apply',
                  header: 'Apply',
                  align: 'right',
                  render: (p) => (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => {
                        const delta = Number(stockDeltaById[p.id] || 0);
                        if (!delta) return;
                        runAction(
                          () =>
                            adminAdjustStock({
                              actor: profile!,
                              productId: p.id,
                              delta,
                              reason: stockReasonById[p.id] || 'Admin stock adjustment',
                            }),
                          `Stock adjusted by ${delta}.`
                        );
                      }}
                    >
                      Update
                    </Button>
                  ),
                },
              ]}
            />
          </SurfaceCard>

          <SurfaceCard padding="md" className="space-y-3">
            <h3 className="text-base font-semibold text-[#536B57]">Recent Stock Movements</h3>
            <div className="space-y-2 text-xs">
              {stockMovements.slice(0, 25).map((sm) => (
                <div key={sm.id} className="flex flex-wrap justify-between gap-2 p-3 border border-[#E3E3D9] rounded-xl">
                  <div>
                    <span className="font-semibold text-[#536B57]">{sm.productName || sm.productId}</span>
                    <span className="text-[#737B70]">
                      {' '}
                      · {sm.movementType} · {sm.reason}
                    </span>
                  </div>
                  <span className="font-mono tabular-nums font-semibold">
                    {sm.quantityDelta > 0 ? `+${sm.quantityDelta}` : sm.quantityDelta} ({sm.previousAvailable} →{' '}
                    {sm.newAvailable})
                  </span>
                </div>
              ))}
            </div>
          </SurfaceCard>
        </div>
      )}

      {/* 5. ORDERS, RENTALS, INVOICES & DEPOSIT INSPECTIONS */}
      {tab === 'orders_rentals' && (
        <div className="space-y-6">
          <SurfaceCard padding="md" className="space-y-3">
            <h3 className="text-base font-semibold text-[#536B57]">Orders, Payments &amp; Invoices ({orders.length})</h3>
            {orders.length === 0 ? (
              <p className="text-xs text-[#737B70]">No orders placed yet.</p>
            ) : (
              orders.map((o) => {
                const inv = invoiceByOrderId.get(o.id);
                const pay = paymentByOrderId.get(o.id);
                return (
                  <div
                    key={o.id}
                    className="p-3.5 border border-[#E3E3D9] rounded-xl flex flex-wrap items-center justify-between gap-3 text-xs"
                  >
                    <div>
                      <p className="font-mono font-semibold text-[#536B57]">
                        {o.orderNumber} · ₹{Number(o.totalPayable).toFixed(2)}
                      </p>
                      <p className="text-[#737B70]">
                        {o.buyerName} ({o.buyerEmail}) · {o.deliveryMethod}
                        {o.classroomBlock ? ` (${o.classroomBlock} ${o.classroomNumber})` : ''}
                      </p>
                      {pay && (
                        <p className="text-[#536B57] font-mono">
                          {pay.demoLabel} · Ref {pay.referenceCode} · Receipt {pay.receiptNumber}
                        </p>
                      )}
                      {o.cancellationReason && (
                        <p className="text-red-700 mt-1">Cancellation Request: {o.cancellationReason}</p>
                      )}
                      {o.modificationRequestNotes && (
                        <p className="text-amber-800 mt-1">Modification Request: {o.modificationRequestNotes}</p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {inv && (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                              setSelectedInvoice({
                                invoice: inv,
                                payment: pay || null,
                                orderNumber: o.orderNumber,
                              })
                            }
                          >
                            View Invoice
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => downloadInvoicePdf(inv, pay || null)}
                          >
                            <Download className="w-3 h-3" />
                            PDF
                          </Button>
                        </>
                      )}
                      <select
                        value={o.status}
                        onChange={(e) => {
                          const nextStatus = e.target.value;
                          if (nextStatus === 'cancelled') {
                            runAction(
                              () =>
                                adminCancelOrderAndRestoreStock({
                                  actor: profile!,
                                  orderId: o.id,
                                  reason: 'Cancelled by Admin control centre',
                                }),
                              `Order ${o.orderNumber} cancelled and stock restored.`
                            );
                          } else {
                            runAction(async () => {
                              await updateDoc(doc(db, 'orders', o.id), {
                                status: nextStatus,
                                updatedAt: serverTimestamp(),
                              });
                              await addDoc(collection(db, 'orders', o.id, 'status_history'), {
                                status: nextStatus,
                                changedBy: profile!.uid,
                                notes: 'Updated by Admin',
                                createdAt: serverTimestamp(),
                              });
                            }, `Order ${o.orderNumber} updated to ${nextStatus}.`);
                          }
                        }}
                        className="min-h-[38px] px-2.5 py-1.5 border border-[#E3E3D9] rounded-xl bg-[#FFFEFA] text-xs"
                      >
                        {[
                          'confirmed',
                          'preparing',
                          'ready_for_collection',
                          'out_for_delivery',
                          'delivered',
                          'completed',
                          'cancellation_requested',
                          'modification_requested',
                          'cancelled',
                        ].map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                );
              })
            )}
          </SurfaceCard>

          <SurfaceCard padding="md" className="space-y-3">
            <h3 className="text-base font-semibold text-[#536B57]">
              Rental Returns &amp; Security Deposit Inspections ({rentals.length})
            </h3>
            {rentals.length === 0 ? (
              <p className="text-xs text-[#737B70]">No rental bookings recorded yet.</p>
            ) : (
              rentals.map((r) => (
                <div key={r.id} className="p-3.5 border border-[#E3E3D9] rounded-xl space-y-2 text-xs">
                  <div className="flex flex-wrap justify-between items-center gap-2">
                    <span className="font-semibold text-[#536B57]">
                      {r.productName} — {r.buyerName} ({r.orderNumber})
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="font-mono tabular-nums text-[#737B70]">
                        {r.startDate} → {r.endDate} · Deposit ₹{Number(r.depositAmount).toFixed(2)}
                      </span>
                      <StatusBadge tone={statusTone(r.status)}>{r.status}</StatusBadge>
                    </div>
                  </div>
                  {r.status !== 'completed' && r.status !== 'cancelled' && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <Input
                        type="number"
                        min={0}
                        max={r.depositAmount}
                        value={inspectDeductionById[r.id] || '0'}
                        onChange={(e) =>
                          setInspectDeductionById({ ...inspectDeductionById, [r.id]: e.target.value })
                        }
                        placeholder="Deduction ₹"
                        className="w-28 font-mono"
                      />
                      <Input
                        type="text"
                        value={inspectNotesById[r.id] || ''}
                        onChange={(e) => setInspectNotesById({ ...inspectNotesById, [r.id]: e.target.value })}
                        placeholder="Return inspection notes..."
                        className="flex-1 min-w-[180px]"
                      />
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => {
                          const ded = Number(inspectDeductionById[r.id] || 0);
                          runAction(
                            () =>
                              adminInspectRentalReturn({
                                actor: profile!,
                                bookingId: r.id,
                                deductionAmount: ded,
                                inspectionNotes: inspectNotesById[r.id] || 'Returned and inspected by Admin',
                              }),
                            'Return inspected and deposit refund/deduction recorded.'
                          );
                        }}
                      >
                        Complete Return &amp; Process Deposit
                      </Button>
                    </div>
                  )}
                </div>
              ))
            )}
          </SurfaceCard>
        </div>
      )}

      {/* 6. SELLER SUBMISSIONS & PURCHASES */}
      {tab === 'sellers' && (
        <SurfaceCard padding="md" className="space-y-4">
          <h3 className="text-base font-semibold text-[#536B57]">
            Seller Equipment Intake &amp; RentMyCampus Purchases ({sellerSubmissions.length})
          </h3>
          {sellerSubmissions.length === 0 ? (
            <p className="text-xs text-[#737B70]">No seller submissions yet.</p>
          ) : (
            sellerSubmissions.map((s) => (
              <div key={s.id} className="p-4 border border-[#E3E3D9] rounded-xl space-y-2.5 text-xs">
                <div className="flex flex-wrap justify-between items-center gap-2">
                  <span className="text-sm font-semibold text-[#536B57]">
                    {s.productName} ({s.itemCondition} × {s.quantity})
                  </span>
                  <StatusBadge tone={statusTone(s.status)}>{s.status}</StatusBadge>
                </div>
                <p className="text-[#737B70]">
                  Seller: {s.sellerName} ({s.sellerEmail}) · Expected: ₹{Number(s.expectedSellingPrice).toFixed(2)}
                </p>
                <p className="text-[#293129]">{s.description}</p>
                {s.status !== 'Purchase Completed' && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Input
                      type="number"
                      value={sellerAgreedById[s.id] ?? String(s.expectedSellingPrice)}
                      onChange={(e) => setSellerAgreedById({ ...sellerAgreedById, [s.id]: e.target.value })}
                      placeholder="Agreed Price ₹"
                      className="w-28 font-mono"
                    />
                    <Select
                      value={sellerTargetProdById[s.id] || ''}
                      onChange={(e) => setSellerTargetProdById({ ...sellerTargetProdById, [s.id]: e.target.value })}
                      className="sm:w-64"
                    >
                      <option value="">Target Catalogue Product (for stock intake)</option>
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.sku})
                        </option>
                      ))}
                    </Select>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        runAction(
                          () =>
                            adminReviewSellerSubmission({
                              actor: profile!,
                              submissionId: s.id,
                              status: 'Approved for Inspection',
                            }),
                          'Marked Approved for Inspection.'
                        )
                      }
                    >
                      Approve Inspection
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      onClick={() =>
                        runAction(
                          () =>
                            adminReviewSellerSubmission({
                              actor: profile!,
                              submissionId: s.id,
                              status: 'Purchase Completed',
                              agreedPrice: Number(sellerAgreedById[s.id] ?? s.expectedSellingPrice),
                              targetProductId: sellerTargetProdById[s.id] || undefined,
                            }),
                          'Purchase confirmed and added to RentMyCampus inventory.'
                        )
                      }
                    >
                      Confirm Purchase &amp; Add Stock
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="danger"
                      onClick={() =>
                        runAction(
                          () =>
                            adminReviewSellerSubmission({
                              actor: profile!,
                              submissionId: s.id,
                              status: 'Rejected',
                            }),
                          'Submission rejected.'
                        )
                      }
                    >
                      Reject
                    </Button>
                  </div>
                )}
              </div>
            ))
          )}
        </SurfaceCard>
      )}

      {/* 7. PRINTING & DELIVERIES */}
      {tab === 'printing_deliveries' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          <SurfaceCard padding="md" className="space-y-3">
            <h3 className="text-base font-semibold text-[#536B57]">Printing &amp; Binding Queue</h3>
            {printRequests.length === 0 ? (
              <p className="text-xs text-[#737B70]">No print requests submitted yet.</p>
            ) : (
              printRequests.map((pr) => (
                <div key={pr.id} className="p-3.5 border border-[#E3E3D9] rounded-xl space-y-2 text-xs">
                  <div className="flex justify-between">
                    <span className="font-mono font-semibold text-[#536B57]">{pr.requestNumber}</span>
                    <span className="font-mono">₹{Number(pr.calculatedPrice).toFixed(2)}</span>
                  </div>
                  <p className="font-medium text-[#293129]">{pr.title}</p>
                  <p className="text-[#737B70]">
                    {pr.buyerName} · {pr.pageCount}p × {pr.copies} ({pr.colorMode.toUpperCase()}, {pr.paperSize},{' '}
                    {pr.bindingType})
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button type="button" size="sm" variant="secondary" onClick={() => openPrintPdf(pr)}>
                      View Stored PDF
                    </Button>
                    <select
                      value={pr.status}
                      onChange={(e) =>
                        runAction(async () => {
                          await updateDoc(doc(db, 'print_requests', pr.id), {
                            status: e.target.value,
                            updatedAt: serverTimestamp(),
                          });
                        }, 'Print job status updated.')
                      }
                      className="min-h-[38px] px-2.5 py-1 border border-[#E3E3D9] rounded-xl bg-[#FFFEFA]"
                    >
                      {[
                        'submitted',
                        'reviewing',
                        'printing',
                        'binding',
                        'ready',
                        'out_for_delivery',
                        'completed',
                        'cancelled',
                      ].map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              ))
            )}
          </SurfaceCard>

          <SurfaceCard padding="md" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-semibold text-[#536B57]">Classroom Deliveries &amp; Open Pool</h3>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  const existingOrderIds = new Set(
                    deliveries.flatMap((d) => [d.id, d.orderId]).filter((id): id is string => Boolean(id))
                  );
                  runAction(async () => {
                    const count = await adminSyncOpenDeliveriesForOrders({
                      orders,
                      existingOrderIds,
                    });
                    if (count === 0) {
                      setActionMessage({
                        type: 'ok',
                        text: 'All pending classroom delivery orders are already published in the Volunteer dispatch pool.',
                      });
                    }
                  }, 'Published unassigned classroom orders to the Open Volunteer dispatch pool.');
                }}
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Publish Unassigned Orders to Pool
              </Button>
            </div>
            <div className="space-y-2.5">
              {orders
                .filter((o) => o.deliveryMethod === 'classroom_delivery' && o.status !== 'cancelled')
                .map((o) => (
                  <div key={o.id} className="p-3.5 border border-[#E3E3D9] rounded-xl text-xs space-y-2">
                    <div className="flex justify-between font-medium">
                      <span className="font-mono text-[#536B57]">{o.orderNumber}</span>
                      <span>
                        {o.classroomBlock} · {o.classroomNumber}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Select
                        value={assignVolByOrder[o.id] || ''}
                        onChange={(e) => setAssignVolByOrder({ ...assignVolByOrder, [o.id]: e.target.value })}
                        className="flex-1 min-w-[180px]"
                      >
                        <option value="">Select Approved Active Volunteer...</option>
                        {activeVolunteers.map((v) => {
                          const appMatch = volunteerApps.find(
                            (va) => va.userId === v.uid && va.status === 'approved'
                          );
                          const dept = v.department || appMatch?.department || 'MSAJCE';
                          const phone = v.phone || appMatch?.phone;
                          return (
                            <option key={v.uid} value={v.uid}>
                              {v.fullName} ({dept}{phone ? ` · ${phone}` : ''})
                            </option>
                          );
                        })}
                      </Select>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => {
                          const vol = activeVolunteers.find((v) => v.uid === assignVolByOrder[o.id]);
                          if (!vol) return;
                          const appMatch = volunteerApps.find(
                            (va) => va.userId === vol.uid && va.status === 'approved'
                          );
                          runAction(
                            () =>
                              adminAssignDelivery({
                                actor: profile!,
                                order: o,
                                volunteer: vol,
                                volunteerPhone: vol.phone || appMatch?.phone || null,
                                volunteerDepartment: vol.department || appMatch?.department || null,
                              }),
                            'Volunteer assigned to classroom delivery.'
                          );
                        }}
                      >
                        Assign
                      </Button>
                    </div>
                  </div>
                ))}
            </div>

            <h4 className="text-sm font-semibold text-[#536B57] pt-3 border-t border-[#E3E3D9]">
              Live Delivery Dispatch &amp; Assignments ({deliveries.length})
            </h4>
            <div className="space-y-2 text-xs">
              {deliveries.map((da) => (
                <div key={da.id} className="p-3 border border-[#E3E3D9] rounded-xl flex justify-between items-center gap-2">
                  <span>
                    {da.orderNumber || da.requestNumber || da.id} → {da.classroomDestination} (
                    {da.volunteerName
                      ? `${da.volunteerName}${da.volunteerPhone ? ` · ${da.volunteerPhone}` : ''}`
                      : 'Open Pool — Awaiting Volunteer Accept'}
                    )
                  </span>
                  <StatusBadge tone={statusTone(da.status)}>{da.status}</StatusBadge>
                </div>
              ))}
            </div>
          </SurfaceCard>
        </div>
      )}

      {/* 8. ANNOUNCEMENTS & AUDIT LOGS */}
      {tab === 'announcements_audit' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          <SurfaceCard padding="md">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const ok = await runAction(async () => {
                  await addDoc(collection(db, 'announcements'), {
                    title: annTitle.trim(),
                    body: annBody.trim(),
                    targetRoles: ['buyer', 'seller', 'volunteer', 'admin', 'super_admin'],
                    isPublished: true,
                    publishedBy: profile!.uid,
                    createdAt: serverTimestamp(),
                  });
                }, 'Campus announcement published to Firestore.');
                if (ok) {
                  setAnnTitle('');
                  setAnnBody('');
                }
              }}
              className="space-y-3 text-xs"
            >
              <h3 className="text-base font-semibold text-[#536B57] flex items-center gap-2">
                <Megaphone className="w-4 h-4" />
                Publish Campus Announcement
              </h3>
              <Input
                type="text"
                required
                value={annTitle}
                onChange={(e) => setAnnTitle(e.target.value)}
                placeholder="Announcement Headline"
              />
              <textarea
                required
                rows={3}
                value={annBody}
                onChange={(e) => setAnnBody(e.target.value)}
                placeholder="Write official notice for MSAJCE students & staff..."
                className="w-full px-3.5 py-2.5 border border-[#E3E3D9] rounded-xl focus:outline-none focus:border-[#536B57]"
              />
              <Button type="submit">Publish Announcement</Button>

              <div className="pt-4 border-t border-[#E3E3D9] space-y-2">
                {announcements.map((a) => (
                  <div key={a.id} className="p-3 rounded-xl bg-[#F0EFE6] border border-[#E3E3D9]">
                    <p className="font-semibold text-[#536B57]">{a.title}</p>
                    <p className="text-[#737B70] mt-0.5">{a.body}</p>
                  </div>
                ))}
              </div>
            </form>
          </SurfaceCard>

          <SurfaceCard padding="md" className="space-y-3">
            <h3 className="text-base font-semibold text-[#536B57]">Immutable Admin Audit Logs</h3>
            <div className="space-y-2 text-xs max-h-[520px] overflow-y-auto pr-1">
              {auditLogs.map((log) => (
                <div key={log.id} className="p-3 border border-[#E3E3D9] rounded-xl">
                  <div className="flex justify-between font-mono gap-2">
                    <span className="font-semibold text-[#536B57]">{log.action}</span>
                    <span className="text-[#737B70]">{new Date(log.createdAt).toLocaleString('en-IN')}</span>
                  </div>
                  <p className="text-[#737B70] mt-0.5">
                    {log.entityType} · {log.entityId || '—'} · Role: {log.actorRole}
                  </p>
                </div>
              ))}
            </div>
          </SurfaceCard>

          <SurfaceCard padding="md" className="lg:col-span-2 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-semibold text-[#536B57]">
                Student Reviews &amp; Ratings Moderation ({productReviews.length})
              </h3>
            </div>
            {productReviews.length === 0 ? (
              <p className="text-xs text-[#737B70]">No student product reviews submitted yet.</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                {productReviews.map((rev) => (
                  <div key={rev.id} className="p-3.5 border border-[#E3E3D9] rounded-xl space-y-2 bg-[#FFFEFA]">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-[#536B57] truncate">
                          {rev.productName || rev.sku} · {rev.rating}/5 ★
                        </p>
                        <p className="text-[11px] text-[#737B70]">
                          By {rev.buyerName} · {new Date(rev.createdAt).toLocaleDateString('en-IN')}
                        </p>
                      </div>
                      <StatusBadge tone={rev.isVisible ? 'success' : 'warning'}>
                        {rev.isVisible ? 'Visible' : 'Hidden'}
                      </StatusBadge>
                    </div>
                    <p className="font-medium text-[#293129]">{rev.title}</p>
                    <p className="text-[#737B70]">{rev.comment}</p>
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <Input
                        type="text"
                        value={reviewReplyById[rev.id] ?? rev.adminReply ?? ''}
                        onChange={(e) =>
                          setReviewReplyById((prev) => ({ ...prev, [rev.id]: e.target.value }))
                        }
                        placeholder="Official Admin reply (optional)..."
                        className="flex-1 min-w-[160px]"
                      />
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          runAction(
                            () =>
                              adminModerateReview({
                                actor: profile!,
                                reviewId: rev.id,
                                isVisible: !rev.isVisible,
                              }),
                            rev.isVisible ? 'Review hidden from public catalogue.' : 'Review restored to public view.'
                          )
                        }
                      >
                        {rev.isVisible ? 'Hide' : 'Show'}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() =>
                          runAction(
                            () =>
                              adminModerateReview({
                                actor: profile!,
                                reviewId: rev.id,
                                adminReply: reviewReplyById[rev.id] ?? rev.adminReply ?? '',
                              }),
                            'Official Admin reply saved to review.'
                          )
                        }
                      >
                        Save Reply
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </SurfaceCard>
        </div>
      )}

      {selectedInvoice && (
        <InvoiceModal
          invoice={selectedInvoice.invoice}
          payment={selectedInvoice.payment}
          orderNumber={selectedInvoice.orderNumber}
          onClose={() => setSelectedInvoice(null)}
        />
      )}
    </div>
  );
}
