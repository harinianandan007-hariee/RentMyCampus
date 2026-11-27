import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Bell,
  CalendarDays,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  Heart,
  MapPin,
  Minus,
  Package,
  Phone,
  Plus,
  Printer,
  Receipt,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Star,
  Trash2,
  Truck,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { getDownloadURL, ref } from 'firebase/storage';
import { db, handleFirestoreError, OperationType, storage, toIsoString } from '../../../database/firebase/firebase';
import {
  buyerRequestOrderAction,
  buyerRequestRentalReturn,
  computePrintingPrice,
  createPrintRequestWithDemoPayment,
  getAvailableRentalQuantity,
  processAtomicCheckout,
  saveBuyerCart,
  submitProductReview,
} from '../../../database/firebase/services/firebaseOperations';
import { DEFAULT_PRINTING_RATES, OFFICIAL_CATEGORIES } from '../../../shared/constants/categories';
import { PRODUCT_ASSETS, resolveProductImage } from '../utils/productImages';
import { downloadInvoicePdf } from '../services/pdfGenerator';
import {
  calculateCartSummary,
  calculateRentalDays,
  getLocalTodayIso,
  resolvePurchaseUnitPrice,
  roundCurrency,
  sanitizeQuantity,
} from '../../../shared/utils/pricing';
import { useAuth } from '../context/AuthContext';
import type {
  CartItem,
  Category,
  DeliveryAssignment,
  DepositTransaction,
  Invoice,
  Order,
  PaymentRecord,
  PrintingRates,
  PrintRequest,
  Product,
  ProductReview,
  RentalBooking,
} from '../../../shared/types/database';
import { InvoiceModal } from '../components/InvoiceModal';
import {
  Button,
  EmptyState,
  Input,
  ModalDialog,
  ProductImage,
  SearchInput,
  Select,
  Skeleton,
  StatusBadge,
  SurfaceCard,
} from '../components/ui/Primitives';

export type BuyerSection =
  | 'catalogue'
  | 'stationery'
  | 'printing'
  | 'orders'
  | 'account'
  | 'order_confirmation';

function orderStatusTone(status: string): 'neutral' | 'success' | 'warning' | 'danger' | 'forest' {
  if (['completed', 'delivered', 'confirmed', 'ready_for_pickup', 'paid_demo', 'Delivered'].includes(status)) {
    return 'success';
  }
  if (['cancelled', 'rejected', 'Failed / Issue Reported'].includes(status)) return 'danger';
  if (['modification_requested', 'cancellation_requested', 'pending', 'Assigned'].includes(status)) return 'warning';
  return 'forest';
}

interface RecentPaymentSummary {
  order: Order;
  invoice: Invoice;
  payment: PaymentRecord;
  purchasedProductIds: string[];
  categoryIds: string[];
}

function resolveDeliveryProgress(order: Order, assignment?: DeliveryAssignment) {
  const isCancelled = order.status === 'cancelled' || order.status === 'rejected';
  const hasIssue = assignment?.status === 'Failed / Issue Reported';

  if (order.deliveryMethod === 'takeaway') {
    const steps = ['Order Confirmed', 'Preparing at Desk', 'Ready for Pickup', 'Collected'];
    let activeIndex = 0;
    if (['preparing', 'processing'].includes(order.status)) activeIndex = 1;
    else if (order.status === 'ready_for_pickup') activeIndex = 2;
    else if (['completed', 'delivered'].includes(order.status)) activeIndex = 3;
    return { steps, activeIndex, isCancelled, hasIssue, modeLabel: 'Campus Takeaway Desk' };
  }

  const steps = ['Order Confirmed', 'Volunteer Accepted', 'Order Picked', 'On the Way', 'Delivered'];
  let activeIndex = 0;

  if (assignment) {
    switch (assignment.status) {
      case 'Open':
        activeIndex = 0;
        break;
      case 'Assigned':
      case 'Accepted':
        activeIndex = 1;
        break;
      case 'Picked Up':
        activeIndex = 2;
        break;
      case 'Out for Delivery':
        activeIndex = 3;
        break;
      case 'Delivered':
        activeIndex = 4;
        break;
      case 'Failed / Issue Reported':
        activeIndex = 3;
        break;
      default:
        activeIndex = 0;
    }
  } else if (order.status === 'out_for_delivery') {
    activeIndex = 3;
  } else if (['completed', 'delivered'].includes(order.status)) {
    activeIndex = 4;
  }

  return { steps, activeIndex, isCancelled, hasIssue, modeLabel: 'Free ₹0 Classroom Delivery' };
}

function DeliveryTrackAndContactCard({
  order,
  assignment,
  compact = false,
}: {
  order: Order;
  assignment?: DeliveryAssignment;
  compact?: boolean;
}) {
  const { steps, activeIndex, isCancelled, hasIssue, modeLabel } = resolveDeliveryProgress(order, assignment);
  const destinationLabel =
    order.deliveryMethod === 'classroom_delivery'
      ? `Classroom ${[order.classroomBlock, order.classroomNumber].filter(Boolean).join(' ') || 'MSAJCE Campus'}`
      : 'RentMyCampus Pickup Desk (MSAJCE)';

  return (
    <div className="space-y-3">
      {/* Live Delivery Track */}
      <div className={`rounded-xl border border-[#E3E3D9] bg-[#F7F5EC] ${compact ? 'p-3' : 'p-3.5'} space-y-2.5`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Truck className="w-4 h-4 text-[#536B57]" />
            <span className="text-xs font-semibold text-[#293129]">Live Delivery Track</span>
          </div>
          <StatusBadge
            tone={
              isCancelled || hasIssue
                ? 'danger'
                : activeIndex === steps.length - 1
                  ? 'success'
                  : assignment && assignment.volunteerId
                    ? 'forest'
                    : 'neutral'
            }
          >
            {isCancelled
              ? 'Cancelled'
              : hasIssue
                ? 'Delivery Issue Reported'
                : assignment && assignment.status === 'Open'
                  ? 'Looking for Volunteer'
                  : assignment
                    ? assignment.status === 'Accepted'
                      ? 'Order Accepted'
                      : assignment.status === 'Picked Up'
                        ? 'Order Picked'
                        : assignment.status === 'Out for Delivery'
                          ? 'On the Way'
                          : assignment.status
                    : order.deliveryMethod === 'takeaway'
                      ? order.status.replace(/_/g, ' ')
                      : 'Looking for Volunteer'}
          </StatusBadge>
        </div>

        <p className="text-[11px] text-[#737B70] flex items-center gap-1.5">
          <MapPin className="w-3.5 h-3.5 text-[#536B57] shrink-0" />
          <span>
            {modeLabel} → <strong className="text-[#293129] font-medium">{destinationLabel}</strong>
          </span>
        </p>

        {/* Step progress indicator */}
        <div className="space-y-1.5 pt-0.5">
          {steps.map((label, idx) => {
            const reached = !isCancelled && idx <= activeIndex;
            const current = !isCancelled && idx === activeIndex;
            return (
              <div key={label} className="flex items-center gap-2.5 text-xs">
                <span
                  className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-mono shrink-0 border ${
                    reached
                      ? 'bg-[#536B57] border-[#536B57] text-[#FFFEFA]'
                      : 'bg-[#FFFEFA] border-[#E3E3D9] text-[#96998E]'
                  }`}
                >
                  {reached ? '✓' : idx + 1}
                </span>
                <span
                  className={`flex-1 ${
                    current
                      ? 'font-semibold text-[#293129]'
                      : reached
                        ? 'font-medium text-[#536B57]'
                        : 'text-[#96998E]'
                  }`}
                >
                  {label}
                </span>
                {current && (
                  <span className="text-[10px] font-mono text-[#536B57] bg-[#E5EBE0] px-2 py-0.5 rounded-full">
                    Current
                  </span>
                )}
              </div>
            );
          })}
        </div>

        {assignment?.handedOverTo && (
          <p className="text-[11px] text-[#536B57] bg-[#E5EBE0]/70 border border-[#A7B9A2]/60 rounded-lg px-2.5 py-1.5">
            Handed over to <strong>{assignment.handedOverTo}</strong>
            {assignment.confirmationNote ? ` · ${assignment.confirmationNote}` : ''}
          </p>
        )}

        {assignment?.issueNotes && (
          <p className="text-[11px] text-red-800 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1.5 flex items-start gap-1.5">
            <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>{assignment.issueNotes}</span>
          </p>
        )}
      </div>

      {/* Contact of the Delivery Person */}
      <div className={`rounded-xl border border-[#A7B9A2]/70 bg-[#E5EBE0]/45 ${compact ? 'p-3' : 'p-3.5'} space-y-2`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <UserCheck className="w-4 h-4 text-[#536B57]" />
            <span className="text-xs font-semibold text-[#293129]">Delivery Person Contact</span>
          </div>
          {assignment && assignment.volunteerId && (
            <span className="text-[10px] font-mono text-[#536B57] bg-[#FFFEFA] border border-[#E3E3D9] px-2 py-0.5 rounded-full">
              Accepted {new Date(assignment.acceptedAt || assignment.assignedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
            </span>
          )}
        </div>

        {order.deliveryMethod === 'takeaway' ? (
          <div className="text-xs text-[#293129] space-y-1">
            <p className="font-semibold text-[#536B57]">RentMyCampus Campus Desk (MSAJCE)</p>
            <p className="text-[11px] text-[#737B70]">
              Collect directly from the Student Equipment &amp; Print Desk using order{' '}
              <span className="font-mono font-medium text-[#293129]">{order.orderNumber}</span>.
            </p>
          </div>
        ) : assignment && assignment.volunteerId ? (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="text-xs space-y-0.5 min-w-0">
              <p className="font-semibold text-[#293129] truncate">
                {assignment.volunteerName || 'Campus Volunteer'}
              </p>
              <p className="text-[11px] text-[#737B70]">
                {assignment.volunteerDepartment
                  ? `${assignment.volunteerDepartment} · MSAJCE Campus Volunteer`
                  : 'MSAJCE Campus Delivery Volunteer'}
              </p>
              <p className="text-[11px] text-[#737B70]">
                Pickup: {assignment.pickupLocation || 'RentMyCampus Desk (MSAJCE)'}
              </p>
              {!assignment.volunteerPhone && (
                <p className="text-[11px] text-[#737B70]">
                  Phone number unavailable · Reachable via RentMyCampus Desk
                </p>
              )}
            </div>

            {assignment.volunteerPhone && (
              <a
                href={`tel:${assignment.volunteerPhone.replace(/[^+\d]/g, '')}`}
                className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-xl bg-[#536B57] hover:bg-[#435947] text-[#FFFEFA] text-xs font-medium shrink-0 transition-colors"
              >
                <Phone className="w-3.5 h-3.5" />
                <span className="font-mono tabular-nums">{assignment.volunteerPhone}</span>
              </a>
            )}
          </div>
        ) : (
          <div className="text-xs space-y-1">
            <p className="font-medium text-[#293129] flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-[#536B57]" />
              Broadcasted to Campus Volunteers
            </p>
            <p className="text-[11px] text-[#737B70] leading-relaxed">
              Your delivery to <strong className="text-[#293129]">{destinationLabel}</strong> is live in the
              volunteer dispatch queue. As soon as a volunteer accepts it, their name and phone number will appear here automatically.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

function formatPriceLabel(amount: number): string {
  const rounded = roundCurrency(amount);
  return Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(2);
}

function scrollPageToTop() {
  const scroller = document.getElementById('workspace-scroll-container');
  if (scroller) {
    scroller.scrollTo({ top: 0, behavior: 'smooth' });
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

export function BuyerPortal({
  onRequireAuth,
  cartOpen,
  setCartOpen,
  section: controlledSection,
  onSectionChange,
  onCartCountChange,
}: {
  onRequireAuth: () => void;
  cartOpen: boolean;
  setCartOpen: (open: boolean) => void;
  section?: BuyerSection;
  onSectionChange?: (section: BuyerSection) => void;
  onCartCountChange?: (count: number) => void;
}) {
  const { user, profile, notifications, announcements, markNotificationRead, markAllNotificationsRead } =
    useAuth();

  const [internalSection, setInternalSection] = useState<BuyerSection>('catalogue');
  const section = controlledSection ?? internalSection;

  const setSection = (next: BuyerSection) => {
    if (onSectionChange) {
      onSectionChange(next);
    } else {
      setInternalSection(next);
    }
    if (next === 'stationery') {
      setTypeFilter('purchase');
    } else if (next === 'catalogue' && typeFilter === 'purchase') {
      setTypeFilter('all');
    }
  };

  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loadingCatalogue, setLoadingCatalogue] = useState(true);
  const [catalogueError, setCatalogueError] = useState<string | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | 'rental' | 'purchase' | 'combo'>('all');

  // Selected Product Modal
  const [activeProduct, setActiveProduct] = useState<Product | null>(null);
  const [modalMode, setModalMode] = useState<'rental' | 'purchase'>('rental');
  const [modalQty, setModalQty] = useState(1);
  const [modalQtyInput, setModalQtyInput] = useState('1');
  const [startDate, setStartDate] = useState(() => getLocalTodayIso());
  const [endDate, setEndDate] = useState(() => getLocalTodayIso());
  const [dateAvailableQty, setDateAvailableQty] = useState<number | null>(null);
  const [checkingDates, setCheckingDates] = useState(false);
  const [modalFeedback, setModalFeedback] = useState<string | null>(null);

  // Cart & Checkout
  const [cartItems, setCartItems] = useState<CartItem[]>([]);
  const [cartToast, setCartToast] = useState<{
    productName: string;
    quantity: number;
    mode: 'rental' | 'purchase';
  } | null>(null);
  const [deliveryMethod, setDeliveryMethod] = useState<'classroom_delivery' | 'takeaway'>('classroom_delivery');
  const [classroomBlock, setClassroomBlock] = useState('');
  const [classroomNumber, setClassroomNumber] = useState('');
  const [buyerNotes, setBuyerNotes] = useState('');
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [checkoutMessage, setCheckoutMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Wishlist & Notify Me
  const [wishlistIds, setWishlistIds] = useState<Set<string>>(new Set());
  const [notifyIds, setNotifyIds] = useState<Set<string>>(new Set());

  // Orders, Rentals, Deposits, Payments, Invoices, Deliveries, Printing
  const [orders, setOrders] = useState<Order[]>([]);
  const [rentals, setRentals] = useState<RentalBooking[]>([]);
  const [deposits, setDeposits] = useState<DepositTransaction[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [deliveryAssignments, setDeliveryAssignments] = useState<DeliveryAssignment[]>([]);
  const [printRequests, setPrintRequests] = useState<PrintRequest[]>([]);
  const [printingRates, setPrintingRates] = useState<PrintingRates>(DEFAULT_PRINTING_RATES);
  const [recentPaymentSuccess, setRecentPaymentSuccess] = useState<RecentPaymentSummary | null>(null);
  const [selectedInvoice, setSelectedInvoice] = useState<{
    invoice: Invoice;
    payment?: PaymentRecord | null;
    orderNumber: string;
  } | null>(null);

  // Reviews & Ratings
  const [reviews, setReviews] = useState<ProductReview[]>([]);
  const [reviewRating, setReviewRating] = useState<number>(5);
  const [reviewTitle, setReviewTitle] = useState('');
  const [reviewComment, setReviewComment] = useState('');
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewFeedback, setReviewFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Order Action Modal & Feedback
  const [actionOrder, setActionOrder] = useState<{
    id: string;
    orderNumber: string;
    mode: 'request_cancellation' | 'request_modification';
  } | null>(null);
  const [actionReason, setActionReason] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [returningBookingId, setReturningBookingId] = useState<string | null>(null);
  const [orderActionMessage, setOrderActionMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Printing Form
  const [printTitle, setPrintTitle] = useState('');
  const [serviceType, setServiceType] = useState<
    'standard_print' | 'lab_record_print' | 'binding_only' | 'print_and_bind'
  >('standard_print');
  const [colorMode, setColorMode] = useState<'bw' | 'color'>('bw');
  const [duplexMode, setDuplexMode] = useState<'single_sided' | 'double_sided'>('single_sided');
  const [paperSize, setPaperSize] = useState<'A4' | 'A3'>('A4');
  const [pageRange, setPageRange] = useState('All');
  const [pageCount, setPageCount] = useState(10);
  const [copies, setCopies] = useState(1);
  const [bindingType, setBindingType] = useState<'none' | 'spiral' | 'soft_bind' | 'hard_bind'>('none');
  const [printDelivery, setPrintDelivery] = useState<'classroom_delivery' | 'takeaway'>('classroom_delivery');
  const [printBlock, setPrintBlock] = useState('');
  const [printRoom, setPrintRoom] = useState('');
  const [printInstructions, setPrintInstructions] = useState('');
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [printBusy, setPrintBusy] = useState(false);
  const [printFeedback, setPrintFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Role request form
  const [roleJustification, setRoleJustification] = useState('');
  const [roleFeedback, setRoleFeedback] = useState<string | null>(null);

  // Sync section switches with default stationery filter cleanly
  useEffect(() => {
    if (section === 'stationery') {
      setTypeFilter('purchase');
      setSelectedCategoryId((prev) => {
        const cat = categories.find((c) => c.id === prev);
        return cat && !cat.isStationery ? 'all' : prev;
      });
    } else if (section === 'catalogue') {
      setTypeFilter((prev) => (prev === 'purchase' ? 'all' : prev));
    }
  }, [section, categories]);

  // Auto-dismiss non-blocking cart confirmation toast
  useEffect(() => {
    if (!cartToast) return;
    const timer = window.setTimeout(() => setCartToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [cartToast]);

  // Realtime listeners for Categories, Products, Printing Rates
  useEffect(() => {
    setLoadingCatalogue(true);
    const unsubCats = onSnapshot(
      query(collection(db, 'categories'), where('isActive', '==', true)),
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
        setCategories(list.length > 0 ? list : OFFICIAL_CATEGORIES);
      },
      (err) => {
        setCatalogueError(err.message);
        handleFirestoreError(err, OperationType.LIST, 'categories');
      }
    );

    const unsubProds = onSnapshot(
      query(collection(db, 'products'), where('isActive', '==', true)),
      (snap) => {
        const list: Product[] = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              id: d.id,
              sku: data.sku,
              slug: data.slug || '',
              name: data.name,
              description: data.description || '',
              categoryId: data.categoryId,
              categoryName: data.categoryName || 'Uncategorized',
              classification: data.classification,
              isActive: Boolean(data.isActive),
              isArchived: Boolean(data.isArchived),
              isRentalEligible: Boolean(data.isRentalEligible),
              isPurchaseEligible: Boolean(data.isPurchaseEligible),
              isStationery: Boolean(data.isStationery),
              dailyRentalPrice: data.dailyRentalPrice != null ? Number(data.dailyRentalPrice) : null,
              purchasePrice: data.purchasePrice != null ? Number(data.purchasePrice) : null,
              securityDeposit: Number(data.securityDeposit || 0),
              comboKitPrice: data.comboKitPrice != null ? Number(data.comboKitPrice) : null,
              trackingMode: data.trackingMode || 'quantity_based',
              totalQuantity: Number(data.totalQuantity || 0),
              availableQuantity: Number(data.availableQuantity || 0),
              rentedQuantity: Number(data.rentedQuantity || 0),
              soldQuantity: Number(data.soldQuantity || 0),
              reservedQuantity: Number(data.reservedQuantity || 0),
              damagedQuantity: Number(data.damagedQuantity || 0),
              unavailableQuantity: Number(data.unavailableQuantity || 0),
              reorderLevel: Number(data.reorderLevel || 5),
              imageUrl: data.imageUrl ?? null,
              comboKitNumber: data.comboKitNumber ?? null,
              comboKitComponents: Array.isArray(data.comboKitComponents) ? data.comboKitComponents : [],
              createdAt: toIsoString(data.createdAt),
              updatedAt: toIsoString(data.updatedAt),
            };
          })
          .filter((p) => !p.isArchived);
        list.sort((a, b) => a.name.localeCompare(b.name));
        setProducts(list);
        setLoadingCatalogue(false);
      },
      (err) => {
        setCatalogueError(err.message);
        setLoadingCatalogue(false);
        handleFirestoreError(err, OperationType.LIST, 'products');
      }
    );

    const unsubRates = onSnapshot(
      doc(db, 'system_settings', 'printing_rates'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as Partial<PrintingRates>;
          setPrintingRates({ ...DEFAULT_PRINTING_RATES, ...data });
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, 'system_settings/printing_rates')
    );

    const unsubReviews = onSnapshot(
      query(collection(db, 'product_reviews'), where('isVisible', '==', true)),
      (snap) => {
        const list: ProductReview[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            productId: data.productId,
            productName: data.productName || '',
            sku: data.sku || '',
            buyerId: data.buyerId,
            buyerName: data.buyerName || 'MSAJCE Student',
            rating: Number(data.rating || 5),
            title: data.title || '',
            comment: data.comment || '',
            isVisible: Boolean(data.isVisible),
            adminReply: data.adminReply ?? null,
            createdAt: toIsoString(data.createdAt),
            updatedAt: toIsoString(data.updatedAt),
          };
        });
        list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        setReviews(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'product_reviews')
    );

    return () => {
      unsubCats();
      unsubProds();
      unsubRates();
      unsubReviews();
    };
  }, []);

  // Authenticated Buyer Private Realtime Listeners
  useEffect(() => {
    if (!user) {
      setCartItems([]);
      setWishlistIds(new Set());
      setNotifyIds(new Set());
      setOrders([]);
      setRentals([]);
      setDeposits([]);
      setPayments([]);
      setInvoices([]);
      setDeliveryAssignments([]);
      setPrintRequests([]);
      setRecentPaymentSuccess(null);
      return;
    }

    const unsubCart = onSnapshot(
      doc(db, 'carts', user.uid),
      (snap) => {
        if (snap.exists()) {
          const items = snap.data().items;
          setCartItems(Array.isArray(items) ? (items as CartItem[]) : []);
        } else {
          setCartItems([]);
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, `carts/${user.uid}`)
    );

    const unsubWish = onSnapshot(
      query(collection(db, 'wishlists'), where('userId', '==', user.uid)),
      (snap) => {
        setWishlistIds(new Set(snap.docs.map((d) => d.data().productId as string)));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'wishlists')
    );

    const unsubNotify = onSnapshot(
      query(collection(db, 'stock_notifications'), where('userId', '==', user.uid)),
      (snap) => {
        setNotifyIds(
          new Set(
            snap.docs
              .filter((d) => d.data().status === 'active')
              .map((d) => d.data().productId as string)
          )
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'stock_notifications')
    );

    const unsubOrders = onSnapshot(
      query(collection(db, 'orders'), where('buyerId', '==', user.uid)),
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
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'orders')
    );

    const unsubRentals = onSnapshot(
      query(collection(db, 'rental_bookings'), where('buyerId', '==', user.uid)),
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
    );

    const unsubDeposits = onSnapshot(
      query(collection(db, 'deposit_transactions'), where('buyerId', '==', user.uid)),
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
    );

    const unsubPayments = onSnapshot(
      query(collection(db, 'payment_records'), where('buyerId', '==', user.uid)),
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
    );

    const unsubInvoices = onSnapshot(
      query(collection(db, 'invoices'), where('buyerId', '==', user.uid)),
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
    );

    const unsubPrints = onSnapshot(
      query(collection(db, 'print_requests'), where('buyerId', '==', user.uid)),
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
    );

    const unsubDeliveries = onSnapshot(
      query(collection(db, 'delivery_assignments'), where('buyerId', '==', user.uid)),
      (snap) => {
        const list: DeliveryAssignment[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            taskType: data.taskType || 'delivery',
            orderId: data.orderId ?? null,
            orderNumber: data.orderNumber ?? null,
            printRequestId: data.printRequestId ?? null,
            requestNumber: data.requestNumber ?? null,
            rentalBookingId: data.rentalBookingId ?? null,
            buyerId: data.buyerId || '',
            volunteerId: data.volunteerId ?? null,
            volunteerName: data.volunteerName ?? null,
            volunteerPhone: data.volunteerPhone ?? null,
            volunteerDepartment: data.volunteerDepartment ?? null,
            assignedBy: data.assignedBy || '',
            pickupLocation: data.pickupLocation || 'RentMyCampus Desk (MSAJCE)',
            classroomDestination: data.classroomDestination || '',
            buyerNameMasked: data.buyerNameMasked || '',
            itemsSummary: data.itemsSummary ?? null,
            orderTotal: data.orderTotal != null ? Number(data.orderTotal) : null,
            status: data.status || 'Open',
            issueNotes: data.issueNotes ?? null,
            handedOverTo: data.handedOverTo ?? null,
            confirmationNote: data.confirmationNote ?? null,
            assignedAt: toIsoString(data.assignedAt),
            acceptedAt: data.acceptedAt ? toIsoString(data.acceptedAt) : null,
            pickedUpAt: data.pickedUpAt ? toIsoString(data.pickedUpAt) : null,
            outForDeliveryAt: data.outForDeliveryAt ? toIsoString(data.outForDeliveryAt) : null,
            deliveredAt: data.deliveredAt ? toIsoString(data.deliveredAt) : null,
            updatedAt: toIsoString(data.updatedAt),
          };
        });
        list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        setDeliveryAssignments(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'delivery_assignments')
    );

    return () => {
      unsubCart();
      unsubWish();
      unsubNotify();
      unsubOrders();
      unsubRentals();
      unsubDeposits();
      unsubPayments();
      unsubInvoices();
      unsubPrints();
      unsubDeliveries();
    };
  }, [user]);

  // Date-specific rental availability check
  useEffect(() => {
    if (!activeProduct || modalMode !== 'rental') {
      setDateAvailableQty(null);
      return;
    }
    if (!startDate || !endDate || endDate < startDate) {
      setDateAvailableQty(0);
      return;
    }

    let active = true;
    setCheckingDates(true);
    getAvailableRentalQuantity(activeProduct.id, startDate, endDate, activeProduct.availableQuantity).then(
      (avail) => {
        if (!active) return;
        setDateAvailableQty(avail);
        setCheckingDates(false);
      }
    );

    return () => {
      active = false;
    };
  }, [activeProduct, modalMode, startDate, endDate]);

  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const invoiceByOrderId = useMemo(() => new Map(invoices.map((i) => [i.orderId, i])), [invoices]);
  const paymentByOrderId = useMemo(() => new Map(payments.map((p) => [p.orderId, p])), [payments]);
  const deliveryByOrderId = useMemo(() => {
    const map = new Map<string, DeliveryAssignment>();
    for (const da of deliveryAssignments) {
      if (da.taskType === 'delivery' && da.orderId && !map.has(da.orderId)) {
        map.set(da.orderId, da);
      }
    }
    return map;
  }, [deliveryAssignments]);

  const ratingSummaryByProduct = useMemo(() => {
    const map = new Map<string, { sum: number; count: number; avg: number }>();
    for (const r of reviews) {
      const cur = map.get(r.productId) || { sum: 0, count: 0, avg: 0 };
      const sum = cur.sum + Number(r.rating || 0);
      const count = cur.count + 1;
      map.set(r.productId, { sum, count, avg: Math.round((sum / count) * 10) / 10 });
    }
    return map;
  }, [reviews]);

  const activeProductReviews = useMemo(
    () => (activeProduct ? reviews.filter((r) => r.productId === activeProduct.id) : []),
    [reviews, activeProduct]
  );

  const suggestedOtherProducts = useMemo(() => {
    if (!recentPaymentSuccess) return [];
    const excluded = new Set(recentPaymentSuccess.purchasedProductIds);
    const preferredCats = new Set(recentPaymentSuccess.categoryIds);

    return products
      .filter((p) => p.isActive && !p.isArchived && p.availableQuantity > 0 && !excluded.has(p.id))
      .sort((a, b) => {
        const aCat = preferredCats.has(a.categoryId) ? 1 : 0;
        const bCat = preferredCats.has(b.categoryId) ? 1 : 0;
        if (aCat !== bCat) return bCat - aCat;
        const aComboOrStat = a.classification === 'combo_kit' || a.isStationery ? 1 : 0;
        const bComboOrStat = b.classification === 'combo_kit' || b.isStationery ? 1 : 0;
        if (aComboOrStat !== bComboOrStat) return bComboOrStat - aComboOrStat;
        return b.availableQuantity - a.availableQuantity;
      })
      .slice(0, 4);
  }, [products, recentPaymentSuccess]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((p) => {
      if (section === 'stationery' && !p.isStationery) return false;
      if (selectedCategoryId !== 'all' && p.categoryId !== selectedCategoryId) return false;
      if (typeFilter === 'rental' && !p.isRentalEligible) return false;
      if (typeFilter === 'purchase' && !p.isPurchaseEligible) return false;
      if (typeFilter === 'combo' && p.classification !== 'combo_kit') return false;
      if (
        q &&
        !p.name.toLowerCase().includes(q) &&
        !p.sku.toLowerCase().includes(q) &&
        !p.description.toLowerCase().includes(q) &&
        !p.categoryName.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [products, section, selectedCategoryId, typeFilter, searchQuery]);

  const openProductModal = (prod: Product) => {
    setActiveProduct(prod);
    setModalMode(prod.isRentalEligible ? 'rental' : 'purchase');
    setModalQty(1);
    setModalQtyInput('1');
    setModalFeedback(null);
    setReviewFeedback(null);
    const existingOwn = user ? reviews.find((r) => r.productId === prod.id && r.buyerId === user.uid) : undefined;
    setReviewRating(existingOwn ? existingOwn.rating : 5);
    setReviewTitle(existingOwn ? existingOwn.title : '');
    setReviewComment(existingOwn ? existingOwn.comment : '');
    const today = getLocalTodayIso();
    setStartDate(today);
    setEndDate(today);
  };

  const rentalDaysCount = useMemo(
    () => calculateRentalDays(startDate, endDate),
    [startDate, endDate]
  );

  const alreadyInCartForActiveProduct = useMemo(() => {
    if (!activeProduct) return 0;
    return cartItems
      .filter((ci) => ci.productId === activeProduct.id)
      .reduce((sum, ci) => sum + sanitizeQuantity(ci.quantity), 0);
  }, [activeProduct, cartItems]);

  const maxAllowedToAdd = useMemo(() => {
    if (!activeProduct) return 0;
    const rentalPool = checkingDates ? activeProduct.availableQuantity : (dateAvailableQty ?? 0);
    const stockPool =
      modalMode === 'rental'
        ? Math.min(activeProduct.availableQuantity, rentalPool)
        : activeProduct.availableQuantity;
    return Math.max(0, stockPool - alreadyInCartForActiveProduct);
  }, [activeProduct, modalMode, checkingDates, dateAvailableQty, alreadyInCartForActiveProduct]);

  const applyModalQty = (next: number) => {
    const clean = Math.max(1, Math.floor(next));
    setModalQty(clean);
    setModalQtyInput(String(clean));
  };

  const handleAddToCart = async () => {
    if (!activeProduct) return;
    if (!user) {
      setActiveProduct(null);
      onRequireAuth();
      return;
    }

    const cleanQty = sanitizeQuantity(modalQty);
    if (modalMode === 'rental' && rentalDaysCount <= 0) {
      setModalFeedback('Please choose a valid rental start and return date.');
      return;
    }
    if (maxAllowedToAdd <= 0) {
      setModalFeedback(
        alreadyInCartForActiveProduct > 0
          ? `You already have all ${alreadyInCartForActiveProduct} available unit(s) in your cart.`
          : 'This item is currently unavailable for the selected dates.'
      );
      return;
    }
    if (cleanQty > maxAllowedToAdd) {
      setModalFeedback(
        alreadyInCartForActiveProduct > 0
          ? `Only ${maxAllowedToAdd} additional unit(s) available (${alreadyInCartForActiveProduct} already in cart).`
          : `Only ${maxAllowedToAdd} unit(s) available.`
      );
      return;
    }

    const targetStart = modalMode === 'rental' ? startDate : null;
    const targetEnd = modalMode === 'rental' ? endDate : null;
    const existingIdx = cartItems.findIndex(
      (ci) =>
        ci.productId === activeProduct.id &&
        ci.itemMode === modalMode &&
        (ci.rentalStartDate ?? null) === targetStart &&
        (ci.rentalEndDate ?? null) === targetEnd
    );

    const updatedCart: CartItem[] =
      existingIdx >= 0
        ? cartItems.map((ci, idx) =>
            idx === existingIdx
              ? { ...ci, quantity: sanitizeQuantity(ci.quantity) + cleanQty }
              : ci
          )
        : [
            ...cartItems,
            {
              id: `${activeProduct.id}_${modalMode}_${Date.now()}`,
              productId: activeProduct.id,
              productName: activeProduct.name,
              sku: activeProduct.sku,
              itemMode: modalMode,
              quantity: cleanQty,
              rentalStartDate: targetStart,
              rentalEndDate: targetEnd,
            },
          ];

    try {
      await saveBuyerCart(user.uid, updatedCart);
      setRecentPaymentSuccess(null);
      setModalFeedback(null);
      setCartToast({
        productName: activeProduct.name,
        quantity: cleanQty,
        mode: modalMode,
      });
      setActiveProduct(null);
    } catch (err) {
      setModalFeedback(err instanceof Error ? err.message : 'Unable to add item to cart.');
    }
  };

  const handleUpdateCartItemQuantity = async (itemId: string, nextQty: number) => {
    if (!user) return;
    if (nextQty <= 0) {
      await saveBuyerCart(
        user.uid,
        cartItems.filter((ci) => ci.id !== itemId)
      );
      return;
    }
    const target = cartItems.find((ci) => ci.id === itemId);
    if (!target) return;
    const product = productById.get(target.productId);
    const otherQtySameProduct = cartItems
      .filter((ci) => ci.id !== itemId && ci.productId === target.productId)
      .reduce((sum, ci) => sum + sanitizeQuantity(ci.quantity), 0);
    const maxForLine = product
      ? Math.max(1, product.availableQuantity - otherQtySameProduct)
      : nextQty;
    const clampedQty = Math.min(sanitizeQuantity(nextQty), maxForLine);
    await saveBuyerCart(
      user.uid,
      cartItems.map((ci) => (ci.id === itemId ? { ...ci, quantity: clampedQty } : ci))
    );
  };

  const handleRemoveCartItem = async (itemId: string) => {
    if (!user) return;
    await saveBuyerCart(
      user.uid,
      cartItems.filter((ci) => ci.id !== itemId)
    );
  };

  const toggleWishlist = async (productId: string) => {
    if (!user) {
      onRequireAuth();
      return;
    }
    const docId = `${user.uid}_${productId}`;
    try {
      if (wishlistIds.has(productId)) {
        await deleteDoc(doc(db, 'wishlists', docId));
      } else {
        await setDoc(doc(db, 'wishlists', docId), {
          userId: user.uid,
          productId,
          createdAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `wishlists/${docId}`);
    }
  };

  const subscribeStockAlert = async (productId: string) => {
    if (!user) {
      onRequireAuth();
      return;
    }
    const docId = `${user.uid}_${productId}`;
    try {
      await setDoc(doc(db, 'stock_notifications', docId), {
        userId: user.uid,
        productId,
        status: 'active',
        createdAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `stock_notifications/${docId}`);
    }
  };

  const cartSummary = useMemo(
    () => calculateCartSummary(cartItems, productById),
    [cartItems, productById]
  );

  const handleDemoCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !profile) {
      onRequireAuth();
      return;
    }
    setCheckoutBusy(true);
    setCheckoutMessage(null);

    const purchasedProductIds = cartItems.map((ci) => ci.productId);
    const categoryIds = cartItems
      .map((ci) => productById.get(ci.productId)?.categoryId)
      .filter((c): c is string => Boolean(c));

    try {
      const { order, invoice, payment } = await processAtomicCheckout({
        buyer: profile,
        items: cartItems,
        deliveryMethod,
        classroomBlock: deliveryMethod === 'classroom_delivery' ? classroomBlock : null,
        classroomNumber: deliveryMethod === 'classroom_delivery' ? classroomNumber : null,
        buyerNotes: buyerNotes || null,
      });

      setCartToast(null);
      setCartOpen(false);
      setRecentPaymentSuccess({
        order,
        invoice,
        payment,
        purchasedProductIds,
        categoryIds,
      });
      setClassroomBlock('');
      setClassroomNumber('');
      setBuyerNotes('');
      setSection('orders');
      scrollPageToTop();
    } catch (err) {
      setCheckoutMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Checkout failed.',
      });
    } finally {
      setCheckoutBusy(false);
    }
  };

  const estimatedPrintPrice = useMemo(
    () =>
      computePrintingPrice(printingRates, {
        paperSize,
        colorMode,
        duplexMode,
        pageCount,
        copies,
        serviceType,
        bindingType,
      }),
    [printingRates, paperSize, colorMode, duplexMode, pageCount, copies, serviceType, bindingType]
  );

  const handlePrintSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !profile) {
      onRequireAuth();
      return;
    }
    if (printTitle.trim().length < 2) {
      setPrintFeedback({ type: 'err', text: 'Please enter a valid document or lab record title (min 2 characters).' });
      return;
    }
    if (!pdfFile || pdfFile.type !== 'application/pdf') {
      setPrintFeedback({ type: 'err', text: 'Please select a valid PDF file (max 25MB).' });
      return;
    }
    if (pdfFile.size > 26_214_400) {
      setPrintFeedback({ type: 'err', text: 'PDF exceeds the 25MB limit.' });
      return;
    }

    setPrintBusy(true);
    setPrintFeedback(null);

    try {
      const { requestNumber, order, invoice, payment } = await createPrintRequestWithDemoPayment({
        buyer: profile,
        title: printTitle,
        serviceType,
        colorMode,
        duplexMode,
        paperSize,
        pageRange,
        pageCount,
        copies,
        bindingType,
        deliveryMethod: printDelivery,
        classroomBlock: printDelivery === 'classroom_delivery' ? printBlock : null,
        classroomNumber: printDelivery === 'classroom_delivery' ? printRoom : null,
        instructions: printInstructions || null,
        pdfFile,
        rates: printingRates,
      });

      setPrintFeedback({
        type: 'ok',
        text: `Print request ${requestNumber} submitted & Paid (Demo). Invoice: ${invoice.invoiceNumber}, Receipt: ${payment.receiptNumber}.`,
      });
      setCartToast(null);
      setCartOpen(false);
      setRecentPaymentSuccess({
        order,
        invoice,
        payment,
        purchasedProductIds: [],
        categoryIds: [],
      });
      setPrintTitle('');
      setPdfFile(null);
      setPrintInstructions('');
      setSection('orders');
      scrollPageToTop();
    } catch (err) {
      setPrintFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to submit print request.',
      });
    } finally {
      setPrintBusy(false);
    }
  };

  const openPrivatePdf = async (pr: PrintRequest) => {
    try {
      const url = pr.pdfUrl || (await getDownloadURL(ref(storage, pr.pdfStoragePath)));
      const link = document.createElement('a');
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.click();
    } catch (err) {
      setPrintFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to open PDF.',
      });
    }
  };

  const submitOrderAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actionOrder || !user) return;
    if (actionReason.trim().length < 3) {
      setOrderActionMessage({ type: 'err', text: 'Please provide at least 3 characters explaining your request.' });
      return;
    }
    setActionBusy(true);
    setOrderActionMessage(null);
    try {
      await buyerRequestOrderAction({
        orderId: actionOrder.id,
        buyerId: user.uid,
        action: actionOrder.mode,
        reason: actionReason,
      });
      setOrderActionMessage({
        type: 'ok',
        text: `${actionOrder.mode === 'request_cancellation' ? 'Cancellation' : 'Modification'} request submitted for ${actionOrder.orderNumber}.`,
      });
      setActionOrder(null);
      setActionReason('');
    } catch (err) {
      setOrderActionMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to submit order request.',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const requestRentalReturn = async (bookingId: string) => {
    if (!user) return;
    setReturningBookingId(bookingId);
    setOrderActionMessage(null);
    try {
      await buyerRequestRentalReturn(bookingId, user.uid);
      setOrderActionMessage({
        type: 'ok',
        text: 'Return & deposit inspection request sent to the RentMyCampus desk.',
      });
    } catch (err) {
      setOrderActionMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to request equipment return.',
      });
    } finally {
      setReturningBookingId(null);
    }
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProduct) return;
    if (!user || !profile) {
      setActiveProduct(null);
      onRequireAuth();
      return;
    }
    setReviewBusy(true);
    setReviewFeedback(null);
    try {
      await submitProductReview({
        buyer: profile,
        product: activeProduct,
        rating: reviewRating,
        title: reviewTitle,
        comment: reviewComment,
      });
      setReviewFeedback({
        type: 'ok',
        text: 'Your student review has been published to the catalogue.',
      });
    } catch (err) {
      setReviewFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to save product review.',
      });
    } finally {
      setReviewBusy(false);
    }
  };

  const submitAdminRoleRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !profile) return;
    try {
      await addDoc(collection(db, 'role_requests'), {
        userId: user.uid,
        userEmail: profile.email,
        userName: profile.fullName,
        requestedRole: 'admin',
        justification: roleJustification.trim(),
        status: 'pending',
        createdAt: serverTimestamp(),
      });
      setRoleFeedback('Admin access request submitted to Firestore. An existing authorised Admin must approve it.');
      setRoleJustification('');
    } catch (err) {
      setRoleFeedback(err instanceof Error ? err.message : 'Unable to submit request.');
    }
  };

  const totalCartCount = cartItems.reduce((s, i) => s + sanitizeQuantity(i.quantity), 0);
  const activeRentalsCount = rentals.filter((r) => ['reserved', 'active', 'overdue', 'return_requested'].includes(r.status)).length;
  const unreadNotifsCount = notifications.filter((n) => !n.isRead).length;

  useEffect(() => {
    onCartCountChange?.(totalCartCount);
  }, [totalCartCount, onCartCountChange]);

  return (
    <div className="space-y-6">
      {/* MAIN CATALOGUE OVERVIEW — ASYMMETRIC EDITORIAL LAYOUT */}
      {section === 'catalogue' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Primary Left Workspace */}
          <div className="xl:col-span-8 space-y-6">
            {/* Editorial Welcome Card */}
            <SurfaceCard padding="none" className="overflow-hidden">
              <div className="grid grid-cols-1 md:grid-cols-12 items-stretch">
                <div className="md:col-span-7 p-5 sm:p-7 flex flex-col justify-between">
                  <div>
                    <p className="text-xs font-medium text-[#536B57]">
                      MSAJCE Campus Platform · Free ₹0 Classroom Delivery
                    </p>
                    <h2 className="font-heading mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-[#293129] leading-tight text-balance">
                      Gear up for labs, studio drafting &amp; semester projects
                    </h2>
                    <p className="mt-2.5 text-sm text-[#737B70] leading-relaxed">
                      Rent scientific calculators, mini drafters, and robotics hardware by the day, stock
                      up on ₹10 pens, or upload lab records for ₹0.50/page campus printing.
                    </p>
                  </div>
                  <div className="mt-6 flex flex-wrap items-center gap-2.5">
                    <Button
                      type="button"
                      onClick={() => setTypeFilter('rental')}
                    >
                      Browse Daily Rentals
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => setTypeFilter('combo')}
                    >
                      Semester Combo Kits
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setSection('printing')}
                    >
                      <Printer className="w-4 h-4 text-[#536B57]" />
                      Print Lab Records
                    </Button>
                  </div>
                </div>
                <div className="md:col-span-5 min-h-[200px] bg-[#E5EBE0]">
                  <img
                    src={PRODUCT_ASSETS.heroCampus}
                    alt="MSAJCE engineering desk with drafting tools, scientific calculator, and IoT board"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
              </div>
            </SurfaceCard>

            {/* Search & Section Filter Bar */}
            <SurfaceCard padding="sm" className="flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
              <SearchInput
                value={searchQuery}
                onChange={setSearchQuery}
                placeholder="Search equipment, SKU, Arduino, Casio, pens..."
                className="flex-1"
              />
              <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2">
                <Select
                  value={selectedCategoryId}
                  onChange={(e) => setSelectedCategoryId(e.target.value)}
                  className="sm:w-56 text-xs font-medium"
                >
                  <option value="all">All 19 Official Sections</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.sectionNumber}. {c.name}
                    </option>
                  ))}
                </Select>

                <div className="grid grid-cols-4 sm:flex items-center gap-1 p-1 bg-[#F0EFE6] border border-[#E3E3D9] rounded-xl">
                  {(['all', 'rental', 'purchase', 'combo'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setTypeFilter(t)}
                      className={`min-h-[38px] px-2.5 py-1 text-xs font-medium rounded-lg capitalize transition-colors ${
                        typeFilter === t
                          ? 'bg-[#536B57] text-[#FFFEFA]'
                          : 'text-[#737B70] hover:text-[#536B57]'
                      }`}
                    >
                      {t === 'combo' ? 'Kits' : t}
                    </button>
                  ))}
                </div>
              </div>
            </SurfaceCard>

            {catalogueError && (
              <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800">
                Firestore query error: {catalogueError}
              </div>
            )}

            {/* Catalogue Results Header */}
            <div className="flex items-center justify-between px-0.5">
              <p className="text-xs font-medium text-[#737B70] tabular-nums">
                Showing <span className="font-semibold text-[#293129]">{filteredProducts.length}</span> active campus items
              </p>
              {(searchQuery || selectedCategoryId !== 'all' || typeFilter !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSelectedCategoryId('all');
                    setTypeFilter('all');
                  }}
                  className="text-xs font-medium text-[#536B57] hover:underline"
                >
                  Reset filters
                </button>
              )}
            </div>

            {loadingCatalogue ? (
              <div className="grid grid-cols-1 min-[350px]:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <SurfaceCard key={n} padding="none" className="overflow-hidden">
                    <Skeleton className="aspect-[4/3] w-full rounded-none" />
                    <div className="p-4 space-y-2.5">
                      <Skeleton className="h-3 w-20" />
                      <Skeleton className="h-5 w-4/5" />
                      <Skeleton className="h-9 w-full mt-2" />
                    </div>
                  </SurfaceCard>
                ))}
              </div>
            ) : filteredProducts.length === 0 ? (
              <EmptyState
                icon={<Package className="w-6 h-6" />}
                title="No Matching Products Found"
                description="No active products matched your current filter in Cloud Firestore. Reset filters or check another category section."
                action={
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      setSearchQuery('');
                      setSelectedCategoryId('all');
                      setTypeFilter('all');
                    }}
                  >
                    Show Full Catalogue
                  </Button>
                }
              />
            ) : (
              <div className="grid grid-cols-1 min-[350px]:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
                {filteredProducts.map((p) => {
                  const avail = p.availableQuantity;
                  const primaryImg = resolveProductImage(p.imageUrl, p.categoryId, p.isStationery, p.sku);

                  return (
                    <article
                      key={p.id}
                      className="group bg-[#FFFEFA] border border-[#E3E3D9] hover:border-[#A7B9A2] rounded-2xl rmc-shadow-sm hover:rmc-shadow-md overflow-hidden flex flex-col transition-all"
                    >
                      <button
                        type="button"
                        onClick={() => openProductModal(p)}
                        className="text-left focus:outline-none"
                        aria-label={`Inspect ${p.name}`}
                      >
                        <ProductImage
                          src={primaryImg}
                          alt={p.name}
                          aspect="4/3"
                          className="border-b border-[#E3E3D9]/60"
                        />
                      </button>

                      <div className="p-3.5 sm:p-4 flex-1 flex flex-col justify-between">
                        <div>
                          <div className="flex items-center justify-between gap-1.5 text-[11px] text-[#737B70]">
                            <span className="truncate">{p.categoryName || 'Uncategorized'}</span>
                            <span className="font-mono shrink-0">{p.sku}</span>
                          </div>
                          <h3 className="mt-1 text-sm sm:text-[15px] font-semibold text-[#293129] group-hover:text-[#536B57] transition-colors line-clamp-2 leading-snug">
                            {p.name}
                          </h3>
                          {ratingSummaryByProduct.has(p.id) && (() => {
                            const rs = ratingSummaryByProduct.get(p.id)!;
                            return (
                              <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-[#536B57] tabular-nums">
                                <Star className="w-3 h-3 fill-[#536B57] text-[#536B57]" />
                                <span className="font-mono">{rs.avg.toFixed(1)}</span>
                                <span className="text-[#737B70]">({rs.count})</span>
                              </p>
                            );
                          })()}
                          <p className="mt-1 text-xs text-[#737B70] line-clamp-2 leading-relaxed">{p.description}</p>
                          {p.comboKitComponents && p.comboKitComponents.length > 0 && (
                            <p className="mt-1.5 text-[11px] text-[#536B57] line-clamp-1 font-medium">
                              Includes: {p.comboKitComponents.slice(0, 3).join(', ')}
                              {p.comboKitComponents.length > 3 ? ` +${p.comboKitComponents.length - 3}` : ''}
                            </p>
                          )}
                        </div>

                        <div className="mt-3 pt-3 border-t border-[#E3E3D9] space-y-2.5">
                          <div className="flex flex-wrap items-baseline justify-between gap-1 tabular-nums">
                            <div className="text-xs sm:text-sm font-semibold text-[#536B57]">
                              {p.isRentalEligible && p.dailyRentalPrice != null && (
                                <span className="font-mono">₹{formatPriceLabel(Number(p.dailyRentalPrice))}/day</span>
                              )}
                              {p.isRentalEligible && p.isPurchaseEligible && ' · '}
                              {p.isPurchaseEligible && (p.purchasePrice != null || p.comboKitPrice != null) && (
                                <span className="font-mono">
                                  ₹{formatPriceLabel(resolvePurchaseUnitPrice(p))}
                                  {p.isRentalEligible ? ' buy' : ''}
                                </span>
                              )}
                              {p.isRentalEligible && Number(p.securityDeposit || 0) > 0 && (
                                <span className="block text-[10px] font-normal text-[#737B70] font-mono">
                                  + ₹{formatPriceLabel(Number(p.securityDeposit))} refundable deposit
                                </span>
                              )}
                            </div>
                            <span className={`text-[11px] font-medium ${avail > 0 ? 'text-[#536B57]' : 'text-red-700'}`}>
                              {avail > 0 ? `${avail} in stock` : 'Out of stock'}
                            </span>
                          </div>

                          <div className="flex items-center gap-2">
                            {avail > 0 ? (
                              <Button
                                type="button"
                                size="sm"
                                className="flex-1 min-h-[42px]"
                                onClick={() => openProductModal(p)}
                              >
                                {p.isRentalEligible ? 'Rent / Details' : 'Add to Cart'}
                              </Button>
                            ) : (
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                className="flex-1 min-h-[42px]"
                                onClick={() => subscribeStockAlert(p.id)}
                                disabled={notifyIds.has(p.id)}
                              >
                                {notifyIds.has(p.id) ? 'Alert Active' : 'Notify Me'}
                              </Button>
                            )}
                            <button
                              type="button"
                              onClick={() => toggleWishlist(p.id)}
                              aria-label="Toggle wishlist"
                              className={`min-w-[42px] min-h-[42px] flex items-center justify-center rounded-xl border transition-colors ${
                                wishlistIds.has(p.id)
                                  ? 'bg-[#E5EBE0] border-[#536B57] text-[#536B57]'
                                  : 'border-[#E3E3D9] text-[#737B70] hover:text-[#536B57] hover:bg-[#F0EFE6]'
                              }`}
                            >
                              <Heart className={`w-4 h-4 ${wishlistIds.has(p.id) ? 'fill-current' : ''}`} />
                            </button>
                          </div>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right Contextual Campus Panel */}
          <aside className="xl:col-span-4 space-y-5 xl:sticky xl:top-24">
            {/* Student Snapshot */}
            <SurfaceCard padding="md" className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-[11px] font-mono uppercase tracking-wider text-[#737B70]">Campus Snapshot</p>
                  <h3 className="font-heading text-base font-semibold text-[#293129]">
                    {profile ? profile.fullName.split(' ')[0] : 'Guest'} Overview
                  </h3>
                </div>
                <StatusBadge tone="forest">MSAJCE</StatusBadge>
              </div>

              <div className="grid grid-cols-3 gap-2.5 tabular-nums">
                <button
                  type="button"
                  onClick={() => setSection('orders')}
                  className="p-3 rounded-xl bg-[#F0EFE6] hover:bg-[#E5EBE0] border border-[#E3E3D9] text-left transition-colors"
                >
                  <p className="text-[11px] text-[#737B70]">Orders</p>
                  <p className="text-lg font-bold font-mono text-[#536B57] mt-0.5">{orders.length}</p>
                </button>
                <button
                  type="button"
                  onClick={() => setSection('orders')}
                  className="p-3 rounded-xl bg-[#F0EFE6] hover:bg-[#E5EBE0] border border-[#E3E3D9] text-left transition-colors"
                >
                  <p className="text-[11px] text-[#737B70]">Active Rents</p>
                  <p className="text-lg font-bold font-mono text-[#536B57] mt-0.5">{activeRentalsCount}</p>
                </button>
                <button
                  type="button"
                  onClick={() => setSection('account')}
                  className="p-3 rounded-xl bg-[#F0EFE6] hover:bg-[#E5EBE0] border border-[#E3E3D9] text-left transition-colors"
                >
                  <p className="text-[11px] text-[#737B70]">Alerts</p>
                  <p className="text-lg font-bold font-mono text-[#536B57] mt-0.5">{unreadNotifsCount}</p>
                </button>
              </div>

              {cartItems.length > 0 && (
                <div className="p-3.5 rounded-xl bg-[#E5EBE0] border border-[#A7B9A2] flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#536B57]">{totalCartCount} item(s) in cart</p>
                    <p className="text-[11px] font-mono text-[#435947] tabular-nums">
                      Est. ₹{cartSummary.total.toFixed(2)} · Free ₹0 Delivery
                    </p>
                  </div>
                  <Button type="button" size="sm" onClick={() => setCartOpen(true)}>
                    Checkout
                  </Button>
                </div>
              )}
            </SurfaceCard>

            {/* Quick Campus Shortcuts */}
            <SurfaceCard padding="md" className="space-y-3">
              <p className="text-xs font-semibold text-[#293129]">Quick Campus Services</p>
              <button
                type="button"
                onClick={() => setSection('stationery')}
                className="w-full p-3 rounded-xl bg-[#F0EFE6] hover:bg-[#E5EBE0] border border-[#E3E3D9] flex items-center justify-between gap-3 text-left transition-colors"
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#536B57]">Stationery Shop (₹10 Pens)</p>
                  <p className="text-[11px] text-[#737B70] truncate">Records, graphs, files, exam clipboards</p>
                </div>
                <ArrowRight className="w-4 h-4 text-[#536B57] shrink-0" />
              </button>
              <button
                type="button"
                onClick={() => setSection('printing')}
                className="w-full p-3 rounded-xl bg-[#F0EFE6] hover:bg-[#E5EBE0] border border-[#E3E3D9] flex items-center justify-between gap-3 text-left transition-colors"
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#536B57]">Printing &amp; Binding Desk</p>
                  <p className="text-[11px] text-[#737B70] tabular-nums truncate">
                    ₹{Number(printingRates.bw_a4_single).toFixed(2)} single · ₹{Number(printingRates.bw_a4_double).toFixed(2)} double · ₹{Number(printingRates.binding_spiral).toFixed(0)} spiral
                  </p>
                </div>
                <ArrowRight className="w-4 h-4 text-[#536B57] shrink-0" />
              </button>
            </SurfaceCard>

            {/* Campus Announcements */}
            <SurfaceCard padding="md" className="space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-[#536B57] flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" />
                  Campus Announcements
                </p>
                <span className="text-[11px] font-mono text-[#737B70] tabular-nums">
                  {announcements.length} active
                </span>
              </div>
              {announcements.length === 0 ? (
                <p className="text-xs text-[#737B70] leading-relaxed">
                  All MSAJCE student equipment rentals and printing orders include ₹0 free classroom delivery.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {announcements.slice(0, 3).map((a) => (
                    <div key={a.id} className="p-3 rounded-xl bg-[#F0EFE6] border border-[#E3E3D9]">
                      <p className="text-xs font-semibold text-[#536B57]">{a.title}</p>
                      <p className="text-xs text-[#737B70] mt-1 leading-relaxed">{a.body}</p>
                    </div>
                  ))}
                </div>
              )}
            </SurfaceCard>
          </aside>
        </div>
      )}

      {/* STATIONERY SHOP VIEW */}
      {section === 'stationery' && (
        <div className="space-y-5">
          <SurfaceCard padding="none" className="overflow-hidden">
            <div className="grid grid-cols-1 md:grid-cols-12 items-stretch">
              <div className="md:col-span-8 p-5 sm:p-7 flex flex-col justify-center">
                <p className="text-xs font-medium text-[#536B57]">Official MSAJCE Stationery Counter</p>
                <h2 className="font-heading mt-1 text-xl sm:text-2xl font-bold text-[#293129]">
                  Stationery, Records, Graph Sheets &amp; Exam Supplies
                </h2>
                <p className="text-xs sm:text-sm text-[#737B70] mt-1.5 max-w-2xl leading-relaxed">
                  All pens ₹10, A4 bond packs, lab records, observation notebooks, stick files, and exam
                  essentials stocked in bulk with live Cloud Firestore inventory and ₹0 classroom delivery.
                </p>
              </div>
              <div className="md:col-span-4 h-44 md:h-auto bg-[#E5EBE0]">
                <img
                  src={PRODUCT_ASSETS.stationeryPrinting}
                  alt="Engineering stationery and notebooks"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
            </div>
          </SurfaceCard>

          <SurfaceCard padding="sm" className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
            <SearchInput
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder="Search pens, lab records, graph pads, bond packs..."
              className="flex-1"
            />
            <Select
              value={selectedCategoryId}
              onChange={(e) => setSelectedCategoryId(e.target.value)}
              className="sm:w-64 text-xs font-medium"
            >
              <option value="all">All Stationery Sections</option>
              {categories
                .filter((c) => c.isStationery)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.sectionNumber}. {c.name}
                  </option>
                ))}
            </Select>
          </SurfaceCard>

          {loadingCatalogue ? (
            <div className="grid grid-cols-1 min-[350px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 sm:gap-5">
              {[1, 2, 3, 4].map((n) => (
                <SurfaceCard key={n} padding="none" className="overflow-hidden">
                  <Skeleton className="aspect-[4/3] w-full rounded-none" />
                  <div className="p-4 space-y-2">
                    <Skeleton className="h-4 w-3/4" />
                    <Skeleton className="h-9 w-full" />
                  </div>
                </SurfaceCard>
              ))}
            </div>
          ) : filteredProducts.length === 0 ? (
            <EmptyState
              icon={<Package className="w-6 h-6" />}
              title="No Matching Stationery Items"
              description="Try clearing your search or selecting another stationery section."
              action={
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setSearchQuery('');
                    setSelectedCategoryId('all');
                  }}
                >
                  Reset Stationery Filters
                </Button>
              }
            />
          ) : (
            <div className="grid grid-cols-1 min-[350px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 sm:gap-5">
              {filteredProducts.map((p) => {
                const avail = p.availableQuantity;
                const primaryImg = resolveProductImage(p.imageUrl, p.categoryId, p.isStationery, p.sku);

                return (
                  <article
                    key={p.id}
                    className="group bg-[#FFFEFA] border border-[#E3E3D9] hover:border-[#A7B9A2] rounded-2xl rmc-shadow-sm hover:rmc-shadow-md overflow-hidden flex flex-col transition-all"
                  >
                    <button
                      type="button"
                      onClick={() => openProductModal(p)}
                      className="text-left focus:outline-none"
                    >
                      <ProductImage src={primaryImg} alt={p.name} aspect="4/3" />
                    </button>
                    <div className="p-3.5 sm:p-4 flex-1 flex flex-col justify-between">
                      <div>
                        <div className="flex items-center justify-between gap-1.5 text-[11px] text-[#737B70]">
                          <span className="truncate">{p.categoryName}</span>
                          <span className="font-mono shrink-0">{p.sku}</span>
                        </div>
                        <h3 className="mt-1 text-sm font-semibold text-[#293129] group-hover:text-[#536B57] line-clamp-2">
                          {p.name}
                        </h3>
                        {ratingSummaryByProduct.has(p.id) && (() => {
                          const rs = ratingSummaryByProduct.get(p.id)!;
                          return (
                            <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-[#536B57] tabular-nums">
                              <Star className="w-3 h-3 fill-[#536B57] text-[#536B57]" />
                              <span className="font-mono">{rs.avg.toFixed(1)}</span>
                              <span className="text-[#737B70]">({rs.count})</span>
                            </p>
                          );
                        })()}
                        <p className="mt-1 text-xs text-[#737B70] line-clamp-2">{p.description}</p>
                      </div>

                      <div className="mt-3 pt-3 border-t border-[#E3E3D9] space-y-2.5">
                        <div className="flex items-baseline justify-between gap-1 tabular-nums">
                          <span className="text-sm font-semibold font-mono text-[#536B57]">
                            ₹{formatPriceLabel(resolvePurchaseUnitPrice(p))}
                          </span>
                          <span className={`text-[11px] font-medium ${avail > 0 ? 'text-[#536B57]' : 'text-red-700'}`}>
                            {avail > 0 ? `${avail} left` : 'Out of stock'}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          {avail > 0 ? (
                            <Button
                              type="button"
                              size="sm"
                              className="flex-1 min-h-[42px]"
                              onClick={() => openProductModal(p)}
                            >
                              Add to Cart
                            </Button>
                          ) : (
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              className="flex-1 min-h-[42px]"
                              onClick={() => subscribeStockAlert(p.id)}
                              disabled={notifyIds.has(p.id)}
                            >
                              {notifyIds.has(p.id) ? 'Alert Active' : 'Notify Me'}
                            </Button>
                          )}
                          <button
                            type="button"
                            onClick={() => toggleWishlist(p.id)}
                            aria-label="Toggle wishlist"
                            className={`min-w-[42px] min-h-[42px] flex items-center justify-center rounded-xl border transition-colors ${
                              wishlistIds.has(p.id)
                                ? 'bg-[#E5EBE0] border-[#536B57] text-[#536B57]'
                                : 'border-[#E3E3D9] text-[#737B70] hover:text-[#536B57]'
                            }`}
                          >
                            <Heart className={`w-4 h-4 ${wishlistIds.has(p.id) ? 'fill-current' : ''}`} />
                          </button>
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* PRINTING & BINDING VIEW */}
      {section === 'printing' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <SurfaceCard padding="lg" className="lg:col-span-7">
            <form onSubmit={handlePrintSubmit} className="space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <Printer className="w-5 h-5 text-[#536B57]" />
                    <h2 className="text-lg font-semibold text-[#536B57]">
                      Upload PDF &amp; Request Printing / Binding
                    </h2>
                  </div>
                  <p className="text-xs text-[#737B70] mt-1">
                    Exact campus rates: Single-sided ₹{Number(printingRates.bw_a4_single).toFixed(2)}/page ·
                    Double-sided ₹{Number(printingRates.bw_a4_double).toFixed(2)}/page · Spiral/Soft binding ₹
                    {Number(printingRates.binding_spiral).toFixed(0)}/book · Free ₹0 campus delivery.
                  </p>
                </div>
              </div>

              {!user && (
                <div className="p-3.5 rounded-xl bg-[#E5EBE0] border border-[#A7B9A2] text-xs text-[#293129] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <span>Sign in with your MSAJCE Register Number to upload a PDF and submit a print request.</span>
                  <Button type="button" size="sm" onClick={onRequireAuth}>
                    Sign In to Print
                  </Button>
                </div>
              )}

              {printFeedback && (
                <div
                  className={`p-3.5 rounded-xl text-xs border ${
                    printFeedback.type === 'ok'
                      ? 'bg-[#E5EBE0] border-[#A7B9A2] text-[#536B57]'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  {printFeedback.text}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-[#293129] mb-1">Document / Lab Record Title</label>
                <Input
                  type="text"
                  required
                  value={printTitle}
                  onChange={(e) => setPrintTitle(e.target.value)}
                  placeholder="e.g., CS3491 AI & ML Lab Record"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#293129] mb-1">Service Type</label>
                  <Select value={serviceType} onChange={(e) => setServiceType(e.target.value as any)}>
                    <option value="standard_print">Standard Print</option>
                    <option value="lab_record_print">Lab Record Printing</option>
                    <option value="print_and_bind">Print &amp; Bind</option>
                    <option value="binding_only">Binding Only</option>
                  </Select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#293129] mb-1">Binding Option</label>
                  <Select value={bindingType} onChange={(e) => setBindingType(e.target.value as any)}>
                    <option value="none">No Binding (₹0)</option>
                    <option value="spiral">Spiral Binding (₹{printingRates.binding_spiral})</option>
                    <option value="soft_bind">Soft Binding (₹{printingRates.binding_soft})</option>
                    <option value="hard_bind">Hard Binding (₹{printingRates.binding_hard})</option>
                  </Select>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#293129] mb-1">Color</label>
                  <Select value={colorMode} onChange={(e) => setColorMode(e.target.value as 'bw' | 'color')}>
                    <option value="bw">B&amp;W</option>
                    <option value="color">Color</option>
                  </Select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#293129] mb-1">Sides</label>
                  <Select
                    value={duplexMode}
                    onChange={(e) => setDuplexMode(e.target.value as 'single_sided' | 'double_sided')}
                  >
                    <option value="single_sided">Single-Sided</option>
                    <option value="double_sided">Double-Sided</option>
                  </Select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#293129] mb-1">Paper</label>
                  <Select value={paperSize} onChange={(e) => setPaperSize(e.target.value as 'A4' | 'A3')}>
                    <option value="A4">A4</option>
                    <option value="A3">A3</option>
                  </Select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#293129] mb-1">Copies</label>
                  <Input
                    type="number"
                    min={1}
                    max={100}
                    value={copies}
                    onChange={(e) => setCopies(Math.min(100, Math.max(1, Math.floor(Number(e.target.value) || 1))))}
                    className="tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#293129] mb-1">Page Range</label>
                  <Input
                    type="text"
                    value={pageRange}
                    onChange={(e) => setPageRange(e.target.value)}
                    placeholder="All or 1-24"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#293129] mb-1">Total Page Count</label>
                  <Input
                    type="number"
                    min={1}
                    max={2000}
                    value={pageCount}
                    onChange={(e) => setPageCount(Math.min(2000, Math.max(1, Math.floor(Number(e.target.value) || 1))))}
                    className="tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#293129] mb-1">PDF Upload (max 25MB)</label>
                <label className="flex items-center justify-between gap-3 w-full min-h-[48px] px-4 py-2.5 text-xs border border-dashed border-[#536B57] rounded-xl bg-[#F0EFE6] hover:bg-[#E5EBE0]/70 cursor-pointer transition-colors">
                  <span className="flex items-center gap-2 text-[#536B57] font-medium truncate">
                    <Upload className="w-4 h-4 shrink-0" />
                    {pdfFile ? `${pdfFile.name} (${(pdfFile.size / 1024 / 1024).toFixed(2)} MB)` : 'Choose PDF file to upload'}
                  </span>
                  <span className="text-[11px] font-mono text-[#737B70] shrink-0">PDF</span>
                  <input
                    type="file"
                    accept="application/pdf"
                    required
                    onChange={(e) => setPdfFile(e.target.files?.[0] || null)}
                    className="sr-only"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#293129] mb-1">Delivery Method (₹0 Free)</label>
                  <Select value={printDelivery} onChange={(e) => setPrintDelivery(e.target.value as any)}>
                    <option value="takeaway">Takeaway Desk (₹0 Free)</option>
                    <option value="classroom_delivery">Classroom Delivery (₹0 Free)</option>
                  </Select>
                </div>
                {printDelivery === 'classroom_delivery' && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-xs font-medium text-[#293129] mb-1">Block</label>
                      <Input
                        type="text"
                        required
                        value={printBlock}
                        onChange={(e) => setPrintBlock(e.target.value)}
                        placeholder="Main Block"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#293129] mb-1">Room #</label>
                      <Input
                        type="text"
                        required
                        value={printRoom}
                        onChange={(e) => setPrintRoom(e.target.value)}
                        placeholder="204"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-[#293129] mb-1">Special Instructions</label>
                <textarea
                  rows={2}
                  value={printInstructions}
                  onChange={(e) => setPrintInstructions(e.target.value)}
                  placeholder="Cover sheet instructions, margin notes..."
                  className="w-full px-3.5 py-2.5 text-sm border border-[#E3E3D9] rounded-xl focus:outline-none focus:border-[#536B57]"
                />
              </div>

              <div className="p-4 rounded-xl bg-[#F0EFE6] border border-[#E3E3D9] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <p className="text-xs text-[#737B70]">Calculated Printing Total (Free ₹0 Delivery)</p>
                  <p className="text-xl font-bold font-mono text-[#536B57] tabular-nums">
                    ₹{estimatedPrintPrice.toFixed(2)}
                  </p>
                </div>
                <Button type="submit" disabled={printBusy}>
                  {!user
                    ? 'Sign In to Submit Print Job'
                    : printBusy
                      ? 'Uploading & Submitting...'
                      : 'Pay (Demo UPI) & Submit Print'}
                </Button>
              </div>
            </form>
          </SurfaceCard>

          <SurfaceCard padding="md" className="lg:col-span-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-[#536B57]">My Printing Requests</h3>
              <span className="text-xs font-mono text-[#737B70] tabular-nums">{printRequests.length} jobs</span>
            </div>
            {printRequests.length === 0 ? (
              <p className="text-sm text-[#737B70] py-4">No print requests submitted yet.</p>
            ) : (
              <div className="space-y-3">
                {printRequests.map((pr) => (
                  <div key={pr.id} className="p-3.5 rounded-xl border border-[#E3E3D9] bg-[#F0EFE6] space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono font-semibold text-[#536B57]">{pr.requestNumber}</span>
                      <StatusBadge tone={orderStatusTone(pr.status)}>
                        <span className="capitalize">{pr.status.replace(/_/g, ' ')}</span>
                      </StatusBadge>
                    </div>
                    <p className="text-sm font-medium text-[#293129]">{pr.title}</p>
                    <p className="text-xs text-[#737B70] tabular-nums">
                      {pr.pageCount}p · {pr.copies}x · {pr.colorMode.toUpperCase()} · {pr.paperSize} · ₹
                      {Number(pr.calculatedPrice).toFixed(2)}
                    </p>
                    <button
                      type="button"
                      onClick={() => openPrivatePdf(pr)}
                      className="min-h-[36px] text-xs font-medium text-[#536B57] hover:underline inline-flex items-center gap-1.5"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      Open Stored PDF
                    </button>
                  </div>
                ))}
              </div>
            )}
          </SurfaceCard>
        </div>
      )}

      {/* ORDERS, RENTALS, BILLING & DEPOSITS VIEW */}
      {(section === 'orders' || section === 'order_confirmation') && (
        <div className="space-y-6">
          {/* Post-Payment Spotlight Banner */}
          {recentPaymentSuccess && (
            <SurfaceCard padding="lg" className="bg-[#FFFEFA] border border-[#A7B9A2]">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="flex items-start gap-3.5">
                  <div className="w-11 h-11 rounded-2xl bg-[#536B57] text-[#FFFEFA] flex items-center justify-center shrink-0">
                    <CheckCircle2 className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-[#536B57] uppercase tracking-wide">
                        Payment Confirmed &amp; Order Placed
                      </span>
                      <StatusBadge tone="success">Paid (Demo)</StatusBadge>
                    </div>
                    <h2 className="font-heading text-lg sm:text-xl font-bold text-[#293129] mt-0.5">
                      Order {recentPaymentSuccess.order.orderNumber}
                    </h2>
                    <p className="text-xs sm:text-sm text-[#737B70] mt-0.5 tabular-nums">
                      {recentPaymentSuccess.payment.demoLabel} · Ref{' '}
                      <span className="font-mono text-[#293129]">{recentPaymentSuccess.payment.referenceCode}</span> ·
                      Paid ₹{formatPriceLabel(recentPaymentSuccess.order.totalPayable)}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      setSelectedInvoice({
                        invoice: recentPaymentSuccess.invoice,
                        payment: recentPaymentSuccess.payment,
                        orderNumber: recentPaymentSuccess.order.orderNumber,
                      })
                    }
                  >
                    <Receipt className="w-3.5 h-3.5" />
                    View Invoice
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => downloadInvoicePdf(recentPaymentSuccess.invoice, recentPaymentSuccess.payment)}
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download PDF
                  </Button>
                  <Button type="button" size="sm" onClick={() => setSection('catalogue')}>
                    Continue Shopping
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Button>
                  <button
                    type="button"
                    aria-label="Dismiss payment banner"
                    onClick={() => setRecentPaymentSuccess(null)}
                    className="w-9 h-9 rounded-xl border border-[#E3E3D9] text-[#737B70] hover:text-[#293129] hover:bg-[#F0EFE6] flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </SurfaceCard>
          )}

          <SurfaceCard padding="lg" className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E3E3D9] pb-4">
              <div>
                <h2 className="font-heading text-lg sm:text-xl font-semibold text-[#536B57]">
                  My Orders, Invoices &amp; Live Tracking
                </h2>
                <p className="text-xs text-[#737B70] mt-0.5">
                  Itemized receipts, Demo UPI payment details, live volunteer dispatch progress &amp; contact info
                </p>
              </div>
              <span className="text-xs font-mono text-[#536B57] bg-[#E5EBE0] border border-[#A7B9A2]/60 px-3 py-1 rounded-lg tabular-nums">
                {orders.length} {orders.length === 1 ? 'order' : 'orders'}
              </span>
            </div>

            {orderActionMessage && (
              <div
                className={`p-3.5 rounded-xl text-xs border ${
                  orderActionMessage.type === 'ok'
                    ? 'bg-[#E5EBE0] border-[#A7B9A2] text-[#536B57]'
                    : 'bg-red-50 border-red-200 text-red-800'
                }`}
              >
                {orderActionMessage.text}
              </div>
            )}

            {!user ? (
              <EmptyState
                icon={<Package className="w-6 h-6" />}
                title="Sign In to View Your Orders"
                description="Sign in with your MSAJCE Register Number to view order tracking, active rentals, security deposits, and official PDF invoices."
                action={
                  <Button type="button" onClick={onRequireAuth}>
                    Sign In / Register
                  </Button>
                }
              />
            ) : orders.length === 0 ? (
              <EmptyState
                icon={<ShoppingBag className="w-6 h-6" />}
                title="No Orders Placed Yet"
                description="Browse our equipment rentals, combo kits, or ₹10 stationery shop to place your first campus order."
                action={
                  <Button type="button" onClick={() => setSection('catalogue')}>
                    Explore Campus Catalogue
                  </Button>
                }
              />
            ) : (
              <div className="space-y-5">
                {orders.map((order) => {
                  const inv = invoiceByOrderId.get(order.id) ??
                    (recentPaymentSuccess?.order.id === order.id ? recentPaymentSuccess.invoice : undefined);
                  const pay = paymentByOrderId.get(order.id) ??
                    (recentPaymentSuccess?.order.id === order.id ? recentPaymentSuccess.payment : undefined);
                  const delivery = deliveryByOrderId.get(order.id);
                  const isJustPaid = recentPaymentSuccess?.order.id === order.id;

                  return (
                    <article
                      key={order.id}
                      className={`rounded-2xl border p-4 sm:p-6 space-y-5 bg-[#FFFEFA] ${
                        isJustPaid ? 'border-[#536B57] rmc-shadow-sm' : 'border-[#E3E3D9]'
                      }`}
                    >
                      {/* Clean Order Header */}
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#E3E3D9] pb-4">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-base font-bold text-[#536B57]">
                              {order.orderNumber}
                            </span>
                            <StatusBadge tone={orderStatusTone(order.status)}>
                              <span className="capitalize">{order.status.replace(/_/g, ' ')}</span>
                            </StatusBadge>
                            {isJustPaid && <StatusBadge tone="success">Just Paid</StatusBadge>}
                          </div>
                          <p className="text-xs text-[#737B70]">
                            Placed on {new Date(order.createdAt).toLocaleString('en-IN')} ·{' '}
                            <span className="capitalize">{order.orderType}</span> order ·{' '}
                            {order.deliveryMethod === 'classroom_delivery'
                              ? `Classroom ${[order.classroomBlock, order.classroomNumber].filter(Boolean).join(' ') || 'MSAJCE'}`
                              : 'Campus Takeaway Desk'}
                          </p>
                        </div>

                        <div className="sm:text-right shrink-0 tabular-nums">
                          <span className="text-[11px] text-[#737B70] block">Total Payable</span>
                          <span className="font-mono text-xl font-bold text-[#536B57]">
                            ₹{Number(order.totalPayable).toFixed(2)}
                          </span>
                        </div>
                      </div>

                      {/* Balanced 2-Column Body */}
                      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                        {/* Left: Payment Reference, Ordered Items & Exact Pricing Breakdown */}
                        <div className="lg:col-span-7 space-y-4">
                          {(pay || inv) && (
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 p-3.5 rounded-xl bg-[#F0EFE6] border border-[#E3E3D9] text-xs">
                              <div>
                                <span className="text-[11px] text-[#737B70] block">Demo UPI Reference</span>
                                <span className="font-mono font-semibold text-[#293129] break-all">
                                  {pay?.referenceCode || '—'}
                                </span>
                              </div>
                              <div>
                                <span className="text-[11px] text-[#737B70] block">Receipt #</span>
                                <span className="font-mono text-[#293129] break-all">
                                  {pay?.receiptNumber || order.receiptNumber || '—'}
                                </span>
                              </div>
                              <div>
                                <span className="text-[11px] text-[#737B70] block">Invoice #</span>
                                <span className="font-mono text-[#293129] break-all">
                                  {inv?.invoiceNumber || order.invoiceNumber || '—'}
                                </span>
                              </div>
                            </div>
                          )}

                          {/* Ordered Items */}
                          <div className="space-y-2">
                            <p className="text-xs font-semibold text-[#293129]">
                              Items Ordered ({order.items?.length || 0})
                            </p>
                            <div className="divide-y divide-[#E3E3D9] border border-[#E3E3D9] rounded-xl bg-[#F7F5EC]/60 overflow-hidden">
                              {(order.items || []).map((item, idx) => {
                                const itemLineTotal = roundCurrency(
                                  Number(item.lineSubtotal || 0) + Number(item.depositSubtotal || 0)
                                );
                                return (
                                  <div
                                    key={`${order.id}-item-${idx}`}
                                    className="p-3 flex items-start justify-between gap-3 text-xs"
                                  >
                                    <div className="min-w-0 space-y-0.5">
                                      <p className="font-semibold text-[#293129]">{item.productName}</p>
                                      <p className="text-[11px] text-[#737B70] capitalize">
                                        {item.itemMode} · Qty {item.quantity} · ₹{Number(item.unitPrice).toFixed(2)}
                                        {item.itemMode === 'rental' ? '/day' : item.itemMode === 'printing' ? '/copy' : ' each'}
                                        {item.rentalDays ? ` · ${item.rentalDays} day(s)` : ''}
                                      </p>
                                      {item.rentalStartDate && item.rentalEndDate && (
                                        <p className="text-[11px] font-mono text-[#536B57]">
                                          {item.rentalStartDate} → {item.rentalEndDate}
                                        </p>
                                      )}
                                      {Number(item.depositSubtotal || 0) > 0 && (
                                        <p className="text-[11px] text-[#737B70] tabular-nums">
                                          Includes refundable deposit: ₹{Number(item.depositSubtotal).toFixed(2)}
                                        </p>
                                      )}
                                    </div>
                                    <span className="font-mono font-semibold text-[#536B57] tabular-nums shrink-0">
                                      ₹{itemLineTotal.toFixed(2)}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          </div>

                          {/* Exact Price Breakdown */}
                          <div className="p-3.5 rounded-xl bg-[#F0EFE6] border border-[#E3E3D9] space-y-1.5 text-xs tabular-nums">
                            {Number(order.rentalSubtotal || 0) > 0 && (
                              <div className="flex justify-between">
                                <span className="text-[#737B70]">Rental Subtotal</span>
                                <span className="font-mono">₹{Number(order.rentalSubtotal).toFixed(2)}</span>
                              </div>
                            )}
                            {Number(order.purchaseSubtotal || 0) > 0 && (
                              <div className="flex justify-between">
                                <span className="text-[#737B70]">Purchase Subtotal</span>
                                <span className="font-mono">₹{Number(order.purchaseSubtotal).toFixed(2)}</span>
                              </div>
                            )}
                            {Number(order.printingSubtotal || 0) > 0 && (
                              <div className="flex justify-between">
                                <span className="text-[#737B70]">Printing &amp; Binding Charges</span>
                                <span className="font-mono">₹{Number(order.printingSubtotal).toFixed(2)}</span>
                              </div>
                            )}
                            {Number(order.depositTotal || 0) > 0 && (
                              <div className="flex justify-between">
                                <span className="text-[#737B70]">Refundable Security Deposit</span>
                                <span className="font-mono">₹{Number(order.depositTotal).toFixed(2)}</span>
                              </div>
                            )}
                            <div className="flex justify-between">
                              <span className="text-[#737B70]">Campus Delivery</span>
                              <span className="font-mono text-[#536B57] font-semibold">₹0.00 FREE</span>
                            </div>
                            <div className="flex justify-between pt-2 border-t border-[#E3E3D9] font-bold text-sm text-[#536B57]">
                              <span>Total Paid (Demo)</span>
                              <span className="font-mono">₹{Number(order.totalPayable).toFixed(2)}</span>
                            </div>
                          </div>

                          {/* Order Actions */}
                          <div className="flex flex-wrap items-center gap-2 pt-1">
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
                                      orderNumber: order.orderNumber,
                                    })
                                  }
                                >
                                  <Receipt className="w-3.5 h-3.5" />
                                  View Invoice &amp; Receipt
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() => downloadInvoicePdf(inv, pay || null)}
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  PDF
                                </Button>
                              </>
                            )}
                            {!['cancelled', 'completed', 'delivered'].includes(order.status) && (
                              <>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() =>
                                    setActionOrder({
                                      id: order.id,
                                      orderNumber: order.orderNumber,
                                      mode: 'request_modification',
                                    })
                                  }
                                >
                                  Request Modification
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="danger"
                                  onClick={() =>
                                    setActionOrder({
                                      id: order.id,
                                      orderNumber: order.orderNumber,
                                      mode: 'request_cancellation',
                                    })
                                  }
                                >
                                  Request Cancellation
                                </Button>
                              </>
                            )}
                          </div>
                        </div>

                        {/* Right: Live Delivery Tracker + Delivery Person Contact */}
                        <div className="lg:col-span-5">
                          <DeliveryTrackAndContactCard order={order} assignment={delivery} />
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </SurfaceCard>

          {/* Post-Payment Product Suggestions */}
          {recentPaymentSuccess && suggestedOtherProducts.length > 0 && (
            <SurfaceCard padding="lg" className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold text-[#536B57] flex items-center gap-2">
                    <Sparkles className="w-4 h-4" />
                    Suggested Campus Products for You
                  </h3>
                  <p className="text-xs text-[#737B70]">
                    Live in-stock equipment, stationery &amp; combo kits you might also need
                  </p>
                </div>
                <Button type="button" size="sm" variant="secondary" onClick={() => setSection('catalogue')}>
                  Explore Full Catalogue
                </Button>
              </div>

              <div className="grid grid-cols-1 min-[350px]:grid-cols-2 lg:grid-cols-4 gap-4">
                {suggestedOtherProducts.map((sp) => {
                  const avail = sp.availableQuantity;
                  const primaryImg = resolveProductImage(
                    sp.imageUrl,
                    sp.categoryId,
                    sp.isStationery,
                    sp.sku
                  );

                  return (
                    <article
                      key={sp.id}
                      className="group bg-[#FFFEFA] border border-[#E3E3D9] hover:border-[#A7B9A2] rounded-2xl rmc-shadow-sm hover:rmc-shadow-md overflow-hidden flex flex-col transition-all"
                    >
                      <button
                        type="button"
                        onClick={() => openProductModal(sp)}
                        className="text-left focus:outline-none"
                        aria-label={`Inspect ${sp.name}`}
                      >
                        <ProductImage
                          src={primaryImg}
                          alt={sp.name}
                          aspect="4/3"
                          className="border-b border-[#E3E3D9]/60"
                        />
                      </button>

                      <div className="p-3.5 flex-1 flex flex-col justify-between">
                        <div>
                          <div className="flex items-center justify-between gap-1.5 text-[11px] text-[#737B70]">
                            <span className="truncate">{sp.categoryName || 'Uncategorized'}</span>
                            <span className="font-mono shrink-0">{sp.sku}</span>
                          </div>
                          <h4 className="mt-1 text-sm font-semibold text-[#293129] group-hover:text-[#536B57] line-clamp-2 leading-snug">
                            {sp.name}
                          </h4>
                          <p className="mt-1 text-xs text-[#737B70] line-clamp-2">{sp.description}</p>
                        </div>

                        <div className="mt-3 pt-2.5 border-t border-[#E3E3D9] space-y-2.5">
                          <div className="flex items-baseline justify-between gap-1 tabular-nums">
                            <div className="text-xs font-semibold text-[#536B57]">
                              {sp.isRentalEligible && sp.dailyRentalPrice != null && (
                                <span className="font-mono">₹{Number(sp.dailyRentalPrice).toFixed(0)}/day</span>
                              )}
                              {sp.isRentalEligible && sp.isPurchaseEligible && ' · '}
                              {sp.isPurchaseEligible &&
                                (sp.purchasePrice != null || sp.comboKitPrice != null) && (
                                  <span className="font-mono">
                                    ₹{Number(sp.purchasePrice ?? sp.comboKitPrice).toFixed(0)}
                                    {sp.isRentalEligible ? ' buy' : ''}
                                  </span>
                                )}
                            </div>
                            <span className="text-[11px] font-medium text-[#536B57]">{avail} in stock</span>
                          </div>

                          <div className="flex items-center gap-2">
                            <Button
                              type="button"
                              size="sm"
                              className="flex-1 min-h-[40px]"
                              onClick={() => openProductModal(sp)}
                            >
                              {sp.isRentalEligible ? 'Rent / Details' : 'Add to Cart'}
                            </Button>
                            <button
                              type="button"
                              onClick={() => toggleWishlist(sp.id)}
                              aria-label="Toggle wishlist"
                              className={`min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl border transition-colors ${
                                wishlistIds.has(sp.id)
                                  ? 'bg-[#E5EBE0] border-[#536B57] text-[#536B57]'
                                  : 'border-[#E3E3D9] text-[#737B70] hover:text-[#536B57] hover:bg-[#F0EFE6]'
                              }`}
                            >
                              <Heart className={`w-4 h-4 ${wishlistIds.has(sp.id) ? 'fill-current' : ''}`} />
                            </button>
                          </div>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </SurfaceCard>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <SurfaceCard padding="md" className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-[#536B57]">Rental History &amp; Returns</h3>
                <span className="text-xs font-mono text-[#737B70] tabular-nums">{rentals.length}</span>
              </div>
              {rentals.length === 0 ? (
                <p className="text-sm text-[#737B70]">No equipment rentals recorded.</p>
              ) : (
                <div className="space-y-3">
                  {rentals.map((r) => (
                    <div key={r.id} className="p-3.5 border border-[#E3E3D9] rounded-xl bg-[#F0EFE6]/60 space-y-2 text-xs">
                      <div className="flex justify-between items-center gap-2 font-medium">
                        <span className="text-[#536B57] font-semibold">{r.productName}</span>
                        <StatusBadge tone={orderStatusTone(r.status)}>
                          <span className="capitalize">{r.status.replace(/_/g, ' ')}</span>
                        </StatusBadge>
                      </div>
                      <p className="text-[#737B70] font-mono tabular-nums">
                        {r.startDate} → {r.endDate} ({r.rentalDays}d × Qty {r.quantity}) · Rent ₹
                        {Number(r.rentalCharge).toFixed(2)} · Deposit ₹{Number(r.depositAmount).toFixed(2)}
                      </p>
                      {r.inspection && (
                        <p className="text-[#536B57] font-medium">
                          Inspected ({r.inspection.returnCondition}): Refunded ₹
                          {Number(r.inspection.refundAmount).toFixed(2)} · Deducted ₹
                          {Number(r.inspection.deductionAmount).toFixed(2)}
                        </p>
                      )}
                      {['reserved', 'active', 'overdue'].includes(r.status) && (
                        <Button
                          type="button"
                          size="sm"
                          disabled={returningBookingId === r.id}
                          onClick={() => requestRentalReturn(r.id)}
                        >
                          {returningBookingId === r.id ? 'Submitting Request...' : 'Request Return / Collection'}
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </SurfaceCard>

            <SurfaceCard padding="md" className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-[#536B57]">Security Deposit Ledger</h3>
                <span className="text-xs font-mono text-[#737B70] tabular-nums">{deposits.length}</span>
              </div>
              {deposits.length === 0 ? (
                <p className="text-sm text-[#737B70]">No security deposit transactions yet.</p>
              ) : (
                <div className="space-y-2.5">
                  {deposits.map((d) => (
                    <div key={d.id} className="flex items-center justify-between p-3 border border-[#E3E3D9] rounded-xl text-xs">
                      <div>
                        <p className="font-medium capitalize text-[#293129]">
                          {d.transactionType.replace('_', ' ')}
                        </p>
                        <p className="text-[#737B70]">{d.notes}</p>
                      </div>
                      <span className="font-mono font-semibold text-[#536B57] tabular-nums">
                        ₹{Number(d.amount).toFixed(2)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </SurfaceCard>
          </div>
        </div>
      )}

      {/* NOTIFICATIONS & ACCOUNT / ROLE REQUESTS */}
      {section === 'account' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <SurfaceCard padding="lg" className="lg:col-span-7 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-[#536B57] flex items-center gap-2">
                <Bell className="w-5 h-5" />
                Notification Centre
              </h2>
              {notifications.some((n) => !n.isRead) && (
                <button
                  type="button"
                  onClick={markAllNotificationsRead}
                  className="min-h-[36px] text-xs font-medium text-[#536B57] hover:underline"
                >
                  Mark all as read
                </button>
              )}
            </div>
            {notifications.length === 0 ? (
              <p className="text-sm text-[#737B70]">No notifications yet.</p>
            ) : (
              <div className="space-y-2.5">
                {notifications.map((n) => (
                  <div
                    key={n.id}
                    onClick={() => !n.isRead && markNotificationRead(n.id)}
                    className={`p-3.5 rounded-xl border cursor-pointer transition-colors ${
                      n.isRead ? 'border-[#E3E3D9] bg-[#FFFEFA]' : 'border-[#A7B9A2] bg-[#E5EBE0]'
                    }`}
                  >
                    <div className="flex justify-between text-xs">
                      <span className="font-semibold text-[#536B57]">{n.title}</span>
                      <span className="text-[#737B70] font-mono">
                        {new Date(n.createdAt).toLocaleDateString('en-IN')}
                      </span>
                    </div>
                    <p className="text-xs text-[#737B70] mt-1">{n.body}</p>
                  </div>
                ))}
              </div>
            )}
          </SurfaceCard>

          <SurfaceCard padding="lg" className="lg:col-span-5 space-y-4">
            <h3 className="text-base font-semibold text-[#536B57]">Account &amp; Role Requests</h3>
            {profile ? (
              <div className="space-y-4 text-xs">
                <div className="p-4 rounded-xl bg-[#F0EFE6] border border-[#E3E3D9] space-y-1.5">
                  <p className="font-semibold text-sm text-[#536B57]">{profile.fullName}</p>
                  {profile.registerNumber && (
                    <p className="font-mono text-[#293129]">Reg No: {profile.registerNumber}</p>
                  )}
                  <p className="text-[#737B70]">{profile.email}</p>
                  <div className="pt-1 flex items-center gap-2">
                    <StatusBadge tone="forest">{profile.role.toUpperCase()}</StatusBadge>
                    <StatusBadge tone="success">{profile.status}</StatusBadge>
                  </div>
                </div>

                {['buyer', 'seller'].includes(profile.role) && (
                  <form onSubmit={submitAdminRoleRequest} className="space-y-3 border-t border-[#E3E3D9] pt-4">
                    <p className="font-semibold text-[#536B57]">Request Additional Admin Access</p>
                    <p className="text-[#737B70] leading-relaxed">
                      Users remain non-admin until an existing authorised Admin approves the request.
                    </p>
                    {roleFeedback && (
                      <p className="p-3 rounded-xl bg-[#E5EBE0] border border-[#A7B9A2] text-[#536B57]">
                        {roleFeedback}
                      </p>
                    )}
                    <textarea
                      required
                      minLength={3}
                      rows={2}
                      value={roleJustification}
                      onChange={(e) => setRoleJustification(e.target.value)}
                      placeholder="State your faculty/coordinator role at MSAJCE..."
                      className="w-full px-3.5 py-2.5 border border-[#E3E3D9] rounded-xl focus:outline-none focus:border-[#536B57]"
                    />
                    <Button type="submit">Submit Admin Request</Button>
                  </form>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                <p className="text-sm text-[#737B70]">
                  Sign in with your MSAJCE Register Number to view your profile details, alerts, and account settings.
                </p>
                <Button type="button" onClick={onRequireAuth}>
                  Sign In / Register
                </Button>
              </div>
            )}
          </SurfaceCard>
        </div>
      )}

      {/* PRODUCT DETAIL & RENTAL BOOKING MODAL */}
      <ModalDialog
        open={Boolean(activeProduct)}
        onClose={() => setActiveProduct(null)}
        title={activeProduct?.name || ''}
        subtitle={activeProduct ? `${activeProduct.sku} · ${activeProduct.categoryName}` : undefined}
        maxWidth="max-w-xl"
      >
        {activeProduct && (
          <div className="space-y-4">
            <ProductImage
              src={resolveProductImage(
                activeProduct.imageUrl,
                activeProduct.categoryId,
                activeProduct.isStationery,
                activeProduct.sku
              )}
              alt={activeProduct.name}
              aspect="4/3"
              className="rounded-xl border border-[#E3E3D9]"
            />

            <p className="text-xs sm:text-sm text-[#737B70] leading-relaxed">{activeProduct.description}</p>

            {activeProduct.comboKitComponents && activeProduct.comboKitComponents.length > 0 && (
              <div className="p-3.5 rounded-xl bg-[#F0EFE6] border border-[#E3E3D9]">
                <p className="text-xs font-semibold text-[#536B57] mb-1.5">Official Kit Contents:</p>
                <ul className="list-disc list-inside text-xs text-[#293129] space-y-1">
                  {activeProduct.comboKitComponents.map((comp) => (
                    <li key={comp}>{comp}</li>
                  ))}
                </ul>
              </div>
            )}

            {activeProduct.isRentalEligible && activeProduct.isPurchaseEligible && (
              <div className="flex gap-1 p-1 bg-[#F0EFE6] border border-[#E3E3D9] rounded-xl">
                <button
                  type="button"
                  onClick={() => setModalMode('rental')}
                  className={`flex-1 min-h-[40px] py-1.5 text-xs font-medium rounded-lg transition-colors ${
                    modalMode === 'rental' ? 'bg-[#536B57] text-[#FFFEFA]' : 'text-[#737B70]'
                  }`}
                >
                  Rent by Day
                </button>
                <button
                  type="button"
                  onClick={() => setModalMode('purchase')}
                  className={`flex-1 min-h-[40px] py-1.5 text-xs font-medium rounded-lg transition-colors ${
                    modalMode === 'purchase' ? 'bg-[#536B57] text-[#FFFEFA]' : 'text-[#737B70]'
                  }`}
                >
                  Buy Outright
                </button>
              </div>
            )}

            {modalMode === 'rental' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#293129] mb-1 flex items-center gap-1">
                    <CalendarDays className="w-3.5 h-3.5 text-[#536B57]" />
                    Start Date
                  </label>
                  <Input
                    type="date"
                    min={getLocalTodayIso()}
                    value={startDate}
                    onChange={(e) => {
                      const nextStart = e.target.value;
                      setStartDate(nextStart);
                      if (endDate && nextStart && endDate < nextStart) {
                        setEndDate(nextStart);
                      }
                    }}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#293129] mb-1 flex items-center gap-1">
                    <CalendarDays className="w-3.5 h-3.5 text-[#536B57]" />
                    Return Date
                  </label>
                  <Input
                    type="date"
                    min={startDate || getLocalTodayIso()}
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                  />
                </div>
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-3.5 rounded-xl bg-[#F0EFE6] border border-[#E3E3D9]">
              <div>
                <label className="block text-xs font-medium text-[#293129] mb-1.5">Quantity</label>
                <div className="inline-flex items-center rounded-xl border border-[#E3E3D9] bg-[#FFFEFA] overflow-hidden">
                  <button
                    type="button"
                    aria-label="Decrease quantity"
                    onClick={() => applyModalQty(Math.max(1, modalQty - 1))}
                    disabled={modalQty <= 1}
                    className="w-9 h-9 flex items-center justify-center text-[#536B57] hover:bg-[#E5EBE0] disabled:opacity-40 cursor-pointer"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <input
                    type="text"
                    inputMode="numeric"
                    aria-label="Quantity"
                    value={modalQtyInput}
                    onChange={(e) => {
                      const digits = e.target.value.replace(/[^0-9]/g, '');
                      setModalQtyInput(digits);
                      if (digits !== '') {
                        const parsed = Math.max(1, Number(digits));
                        const cap = Math.max(1, maxAllowedToAdd || activeProduct.availableQuantity);
                        setModalQty(Math.min(parsed, cap));
                      }
                    }}
                    onBlur={() => {
                      const cap = Math.max(1, maxAllowedToAdd || activeProduct.availableQuantity);
                      const clamped = Math.min(Math.max(1, Number(modalQtyInput || '1')), cap);
                      applyModalQty(clamped);
                    }}
                    className="w-12 h-9 text-center text-sm font-mono font-semibold text-[#293129] bg-transparent border-x border-[#E3E3D9] focus:outline-none tabular-nums"
                  />
                  <button
                    type="button"
                    aria-label="Increase quantity"
                    onClick={() => applyModalQty(modalQty + 1)}
                    disabled={maxAllowedToAdd > 0 ? modalQty >= maxAllowedToAdd : true}
                    className="w-9 h-9 flex items-center justify-center text-[#536B57] hover:bg-[#E5EBE0] disabled:opacity-40 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
                {alreadyInCartForActiveProduct > 0 && (
                  <p className="text-[11px] text-[#737B70] mt-1">
                    {alreadyInCartForActiveProduct} already in cart
                  </p>
                )}
              </div>

              <div className="sm:text-right text-xs tabular-nums space-y-0.5">
                {modalMode === 'rental' ? (
                  (() => {
                    const rate = roundCurrency(Number(activeProduct.dailyRentalPrice ?? 0));
                    const depUnit = roundCurrency(Number(activeProduct.securityDeposit ?? 0));
                    const rentCharge = roundCurrency(rate * rentalDaysCount * modalQty);
                    const depCharge = roundCurrency(depUnit * modalQty);
                    const combined = roundCurrency(rentCharge + depCharge);
                    return (
                      <>
                        <p className="text-[#737B70]">
                          {checkingDates
                            ? 'Checking date availability...'
                            : `Available for dates: ${dateAvailableQty ?? 0}`}
                        </p>
                        <p className="text-[#293129] font-mono">
                          Rent: ₹{rate.toFixed(2)} × {rentalDaysCount}d × {modalQty} ={' '}
                          <strong>₹{rentCharge.toFixed(2)}</strong>
                        </p>
                        <p className="text-[#737B70] font-mono">
                          Deposit: ₹{depUnit.toFixed(2)} × {modalQty} = ₹{depCharge.toFixed(2)}
                        </p>
                        <p className="font-bold text-[#536B57] text-sm font-mono pt-0.5">
                          Item Payable: ₹{combined.toFixed(2)}
                        </p>
                      </>
                    );
                  })()
                ) : (
                  (() => {
                    const unit = resolvePurchaseUnitPrice(activeProduct);
                    const lineTotal = roundCurrency(unit * modalQty);
                    return (
                      <>
                        <p className="text-[#737B70] font-mono">
                          ₹{unit.toFixed(2)} × {modalQty}
                        </p>
                        <p className="font-bold text-[#536B57] text-sm font-mono">
                          Item Payable: ₹{lineTotal.toFixed(2)}
                        </p>
                      </>
                    );
                  })()
                )}
              </div>
            </div>

            {modalFeedback && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">
                {modalFeedback}
              </div>
            )}

            <Button
              type="button"
              fullWidth
              size="lg"
              onClick={handleAddToCart}
              disabled={
                Boolean(user) &&
                ((modalMode === 'rental' && checkingDates) ||
                  maxAllowedToAdd <= 0 ||
                  modalQty > maxAllowedToAdd ||
                  (modalMode === 'rental' && rentalDaysCount <= 0))
              }
            >
              {!user
                ? 'Sign In to Add to Cart'
                : modalMode === 'rental' && checkingDates
                  ? 'Checking Date Availability...'
                  : 'Add to Campus Cart'}
            </Button>

            {/* Student Reviews & Ratings */}
            <div className="pt-4 border-t border-[#E3E3D9] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-semibold text-[#536B57] flex items-center gap-1.5">
                  <Star className="w-3.5 h-3.5 fill-[#536B57] text-[#536B57]" />
                  Student Reviews &amp; Ratings ({activeProductReviews.length})
                </h4>
                {ratingSummaryByProduct.has(activeProduct.id) && (
                  <span className="text-xs font-mono font-semibold text-[#536B57] tabular-nums">
                    {ratingSummaryByProduct.get(activeProduct.id)!.avg.toFixed(1)} / 5.0
                  </span>
                )}
              </div>

              {activeProductReviews.length === 0 ? (
                <p className="text-xs text-[#737B70] bg-[#F7F5EC] border border-[#E3E3D9] rounded-xl p-3">
                  No student reviews yet. Be the first verified MSAJCE student to rate this item.
                </p>
              ) : (
                <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                  {activeProductReviews.map((rev) => (
                    <div key={rev.id} className="p-3 rounded-xl bg-[#F7F5EC] border border-[#E3E3D9] text-xs space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#293129]">{rev.title}</span>
                        <span className="font-mono text-[#536B57] shrink-0 tabular-nums">
                          {'★'.repeat(rev.rating)}
                          {'☆'.repeat(5 - rev.rating)}
                        </span>
                      </div>
                      <p className="text-[#737B70] leading-relaxed">{rev.comment}</p>
                      <p className="text-[11px] text-[#96998E]">
                        {rev.buyerName} · {new Date(rev.updatedAt).toLocaleDateString('en-IN')}
                      </p>
                      {rev.adminReply && (
                        <p className="mt-1.5 p-2 rounded-lg bg-[#E5EBE0] border border-[#A7B9A2]/60 text-[11px] text-[#435947]">
                          <strong>RentMyCampus Desk:</strong> {rev.adminReply}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {user ? (
                <form onSubmit={handleSubmitReview} className="p-3.5 rounded-xl bg-[#F0EFE6] border border-[#E3E3D9] space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#293129]">Write or Update Your Review</span>
                    <div className="flex items-center gap-1" role="radiogroup" aria-label="Star rating">
                      {[1, 2, 3, 4, 5].map((star) => (
                        <button
                          key={star}
                          type="button"
                          onClick={() => setReviewRating(star)}
                          aria-label={`${star} star${star > 1 ? 's' : ''}`}
                          className="p-1 cursor-pointer"
                        >
                          <Star
                            className={`w-4 h-4 ${
                              star <= reviewRating ? 'fill-[#536B57] text-[#536B57]' : 'text-[#96998E]'
                            }`}
                          />
                        </button>
                      ))}
                    </div>
                  </div>
                  {reviewFeedback && (
                    <p
                      className={`p-2 rounded-lg text-[11px] border ${
                        reviewFeedback.type === 'ok'
                          ? 'bg-[#E5EBE0] border-[#A7B9A2] text-[#536B57]'
                          : 'bg-red-50 border-red-200 text-red-800'
                      }`}
                    >
                      {reviewFeedback.text}
                    </p>
                  )}
                  <Input
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    value={reviewTitle}
                    onChange={(e) => setReviewTitle(e.target.value)}
                    placeholder="Headline (e.g., Reliable accuracy for lab exams)"
                    className="text-xs"
                  />
                  <textarea
                    required
                    minLength={5}
                    maxLength={800}
                    rows={2}
                    value={reviewComment}
                    onChange={(e) => setReviewComment(e.target.value)}
                    placeholder="Share condition, accuracy, or delivery experience..."
                    className="w-full px-3.5 py-2 text-xs bg-[#FFFEFA] border border-[#E3E3D9] rounded-xl focus:outline-none focus:border-[#536B57]"
                  />
                  <Button type="submit" size="sm" variant="secondary" disabled={reviewBusy}>
                    {reviewBusy ? 'Publishing Review...' : 'Save Review'}
                  </Button>
                </form>
              ) : (
                <p className="text-[11px] text-[#737B70]">
                  Sign in with your MSAJCE Register Number to post a product rating or review.
                </p>
              )}
            </div>
          </div>
        )}
      </ModalDialog>

      {/* NON-BLOCKING ADDED TO CART TOAST */}
      {cartToast && !cartOpen && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-24 lg:bottom-6 right-4 sm:right-6 z-40 max-w-sm w-[calc(100%-2rem)] sm:w-auto rounded-2xl bg-[#FFFEFA] border border-[#A7B9A2] rmc-shadow-md p-3.5 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-[#E5EBE0] text-[#536B57] flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#293129] truncate">
                Added {cartToast.productName}
              </p>
              <p className="text-[11px] text-[#737B70] capitalize">
                {cartToast.mode} · Qty {cartToast.quantity} · {totalCartCount} in cart
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => {
                setCartToast(null);
                setCartOpen(true);
              }}
            >
              View Cart
            </Button>
            <button
              type="button"
              onClick={() => setCartToast(null)}
              aria-label="Dismiss notification"
              className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg text-[#737B70] hover:bg-[#F0EFE6]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* CAMPUS CART & CHECKOUT DRAWER */}
      {cartOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-[#293129]/55 backdrop-blur-[2px]">
          <div className="w-full max-w-md bg-[#FFFEFA] h-full overflow-y-auto p-5 sm:p-6 flex flex-col justify-between border-l border-[#E3E3D9] rmc-shadow-md">
            <div className="space-y-4">
              <div className="flex items-center justify-between border-b border-[#E3E3D9] pb-3.5">
                <div>
                  <h2 className="text-lg font-semibold text-[#536B57]">Your Campus Cart</h2>
                  <p className="text-[11px] text-[#737B70]">
                    Free ₹0 MSAJCE classroom delivery included
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCartOpen(false)}
                  aria-label="Close cart"
                  className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-[#737B70] hover:bg-[#F0EFE6]"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {checkoutMessage && (
                <div
                  className={`p-3.5 rounded-xl text-xs border ${
                    checkoutMessage.type === 'ok'
                      ? 'bg-[#E5EBE0] border-[#A7B9A2] text-[#536B57]'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  {checkoutMessage.text}
                </div>
              )}

              {checkoutBusy ? (
                <div className="py-14 text-center space-y-3">
                  <div className="w-10 h-10 rounded-full border-2 border-[#536B57] border-t-transparent animate-spin mx-auto" />
                  <p className="text-sm font-semibold text-[#536B57]">
                    Confirming Payment &amp; Opening Order Details...
                  </p>
                  <p className="text-xs text-[#737B70]">
                    Saving your order, invoice, and live delivery tracker in Firebase.
                  </p>
                </div>
              ) : cartItems.length === 0 ? (
                <div className="py-12 text-center space-y-3">
                  <ShoppingBag className="w-8 h-8 text-[#A7B9A2] mx-auto" />
                  <p className="text-sm font-medium text-[#293129]">Your cart is empty</p>
                  <p className="text-xs text-[#737B70]">
                    Add equipment rentals, kits, or stationery to continue.
                  </p>
                  <div className="pt-2 flex justify-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setCartOpen(false);
                        setSection('catalogue');
                      }}
                    >
                      Browse Catalogue
                    </Button>
                    {recentPaymentSuccess && (
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => {
                          setCartOpen(false);
                          setSection('orders');
                        }}
                      >
                        View Latest Order
                      </Button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {cartItems.map((ci) => {
                    const line = cartSummary.lineByItemId.get(ci.id);
                    const product = productById.get(ci.productId);
                    const otherQtySameProduct = cartItems
                      .filter((other) => other.id !== ci.id && other.productId === ci.productId)
                      .reduce((sum, other) => sum + sanitizeQuantity(other.quantity), 0);
                    const maxForLine = product
                      ? Math.max(1, product.availableQuantity - otherQtySameProduct)
                      : ci.quantity;

                    return (
                      <div
                        key={ci.id}
                        className="p-3.5 border border-[#E3E3D9] rounded-xl bg-[#F0EFE6]/60 space-y-2.5"
                      >
                        <div className="flex justify-between items-start gap-3">
                          <div className="text-xs min-w-0 space-y-0.5">
                            <p className="font-semibold text-[#536B57] truncate">{ci.productName}</p>
                            <p className="text-[11px] text-[#737B70] capitalize">
                              {ci.itemMode}
                              {ci.rentalStartDate && ci.rentalEndDate
                                ? ` · ${ci.rentalStartDate} → ${ci.rentalEndDate}`
                                : ''}
                            </p>
                            {line?.productFound ? (
                              <div className="text-[11px] font-mono text-[#293129] tabular-nums space-y-0.5 pt-0.5">
                                {line.mode === 'rental' ? (
                                  <>
                                    <p>
                                      Rent: ₹{line.unitPrice.toFixed(2)}/d × {line.rentalDays}d × {line.quantity} ={' '}
                                      <strong>₹{line.lineSubtotal.toFixed(2)}</strong>
                                    </p>
                                    {line.depositSubtotal > 0 && (
                                      <p className="text-[#737B70]">
                                        Deposit: ₹{line.depositPerUnit.toFixed(2)} × {line.quantity} = ₹
                                        {line.depositSubtotal.toFixed(2)}
                                      </p>
                                    )}
                                  </>
                                ) : (
                                  <p>
                                    ₹{line.unitPrice.toFixed(2)} × {line.quantity} ={' '}
                                    <strong>₹{line.lineSubtotal.toFixed(2)}</strong>
                                  </p>
                                )}
                              </div>
                            ) : (
                              <p className={`text-[11px] ${loadingCatalogue ? 'text-amber-700' : 'text-red-700 font-medium'}`}>
                                {loadingCatalogue
                                  ? 'Loading latest product pricing...'
                                  : 'Product is no longer available — remove to proceed'}
                              </p>
                            )}
                          </div>
                          <div className="text-right shrink-0">
                            <span className="font-mono text-sm font-bold text-[#536B57] tabular-nums">
                              ₹{(line?.lineTotal ?? 0).toFixed(2)}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center justify-between pt-2 border-t border-[#E3E3D9]/70">
                          <div className="inline-flex items-center rounded-lg border border-[#E3E3D9] bg-[#FFFEFA] overflow-hidden">
                            <button
                              type="button"
                              aria-label={`Decrease quantity for ${ci.productName}`}
                              onClick={() => handleUpdateCartItemQuantity(ci.id, ci.quantity - 1)}
                              className="w-7 h-7 flex items-center justify-center text-[#536B57] hover:bg-[#E5EBE0] cursor-pointer"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <span className="px-2.5 text-xs font-mono font-semibold text-[#293129] tabular-nums">
                              {sanitizeQuantity(ci.quantity)}
                            </span>
                            <button
                              type="button"
                              aria-label={`Increase quantity for ${ci.productName}`}
                              disabled={ci.quantity >= maxForLine}
                              onClick={() => handleUpdateCartItemQuantity(ci.id, ci.quantity + 1)}
                              className="w-7 h-7 flex items-center justify-center text-[#536B57] hover:bg-[#E5EBE0] disabled:opacity-40 cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleRemoveCartItem(ci.id)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-red-600 hover:bg-red-50 cursor-pointer"
                            aria-label="Remove item"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Remove
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {cartItems.length > 0 && !checkoutBusy && (
              <form onSubmit={handleDemoCheckout} className="border-t border-[#E3E3D9] pt-4 mt-6 space-y-3">
                <div>
                  <label className="block text-xs font-medium text-[#293129] mb-1">
                    Delivery Option (₹0 Free Delivery)
                  </label>
                  <Select value={deliveryMethod} onChange={(e) => setDeliveryMethod(e.target.value as any)}>
                    <option value="classroom_delivery">Classroom Delivery (₹0 Free)</option>
                    <option value="takeaway">Takeaway / Self-Collection (₹0 Free)</option>
                  </Select>
                </div>

                {deliveryMethod === 'classroom_delivery' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <Input
                      type="text"
                      required
                      value={classroomBlock}
                      onChange={(e) => setClassroomBlock(e.target.value)}
                      placeholder="Block (e.g., Main)"
                      className="text-xs"
                    />
                    <Input
                      type="text"
                      required
                      value={classroomNumber}
                      onChange={(e) => setClassroomNumber(e.target.value)}
                      placeholder="Room # (e.g., 302)"
                      className="text-xs"
                    />
                  </div>
                )}

                <Input
                  type="text"
                  value={buyerNotes}
                  onChange={(e) => setBuyerNotes(e.target.value)}
                  placeholder="Optional delivery note"
                  className="text-xs"
                />

                <div className="p-3.5 rounded-xl bg-[#F0EFE6] border border-[#E3E3D9] space-y-1.5 text-xs tabular-nums">
                  <div className="flex justify-between">
                    <span className="text-[#737B70]">Rental Subtotal</span>
                    <span className="font-mono">₹{cartSummary.rentalTotal.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#737B70]">Purchase Subtotal</span>
                    <span className="font-mono">₹{cartSummary.purchaseTotal.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#737B70]">Refundable Security Deposit</span>
                    <span className="font-mono">₹{cartSummary.depositTotal.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#737B70]">Campus Delivery</span>
                    <span className="font-mono text-[#536B57] font-semibold">₹0.00 FREE</span>
                  </div>
                  <div className="flex justify-between pt-2 border-t border-[#E3E3D9] font-bold text-sm text-[#536B57]">
                    <span>Total Payable</span>
                    <span className="font-mono">₹{cartSummary.total.toFixed(2)}</span>
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-[#E5EBE0] border border-[#A7B9A2] text-[11px] text-[#536B57] flex items-start gap-2">
                  <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    <strong>Paid (Demo) — Simulated UPI Payment:</strong> No real money is transferred and no
                    UPI PIN/OTP is collected. Your order, deposit, receipt, and PDF invoice are saved in Firebase.
                  </span>
                </div>

                <Button
                  type="submit"
                  fullWidth
                  size="lg"
                  disabled={
                    checkoutBusy ||
                    cartSummary.missingCount > 0 ||
                    cartItems.some(
                      (ci) => ci.itemMode === 'rental' && calculateRentalDays(ci.rentalStartDate, ci.rentalEndDate) <= 0
                    )
                  }
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {checkoutBusy ? 'Processing Atomic Checkout...' : 'Simulate Paid (Demo) UPI Checkout'}
                </Button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* ORDER CANCELLATION / MODIFICATION MODAL */}
      <ModalDialog
        open={Boolean(actionOrder)}
        onClose={() => setActionOrder(null)}
        title={
          actionOrder
            ? `${actionOrder.mode === 'request_cancellation' ? 'Request Cancellation' : 'Request Modification'} — ${actionOrder.orderNumber}`
            : ''
        }
        maxWidth="max-w-md"
      >
        <form onSubmit={submitOrderAction} className="space-y-4">
          <textarea
            required
            minLength={3}
            rows={3}
            value={actionReason}
            onChange={(e) => setActionReason(e.target.value)}
            placeholder="Explain your cancellation or modification details..."
            className="w-full px-3.5 py-2.5 text-sm border border-[#E3E3D9] rounded-xl focus:outline-none focus:border-[#536B57]"
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setActionOrder(null)} disabled={actionBusy}>
              Cancel
            </Button>
            <Button type="submit" disabled={actionBusy}>
              {actionBusy ? 'Submitting...' : 'Submit Request'}
            </Button>
          </div>
        </form>
      </ModalDialog>

      {/* INVOICE MODAL */}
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
