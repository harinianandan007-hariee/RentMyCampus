export type UserRole = 'buyer' | 'seller' | 'volunteer' | 'admin' | 'super_admin';
export type AccountStatus = 'pending_verification' | 'pending_approval' | 'active' | 'suspended' | 'rejected';
export type ProductClassification =
  | 'rental_equipment'
  | 'purchase_stationery'
  | 'hybrid'
  | 'combo_kit'
  | 'pending_classification';

export interface UserProfile {
  id: string;
  uid: string;
  email: string;
  fullName: string;
  registerNumber?: string | null;
  phone: string | null;
  collegeId: string | null;
  department: string | null;
  yearOfStudy: string | null;
  hostelOrBlock: string | null;
  role: UserRole;
  status: AccountStatus;
  emailVerified: boolean;
  createdAt: string;
  updatedAt: string;
  lastLoginAt?: string;
}

export interface Category {
  id: string;
  slug: string;
  name: string;
  sectionNumber: number;
  description: string;
  isStationery: boolean;
  displayOrder: number;
  isActive: boolean;
  createdAt?: string;
}

export interface Product {
  id: string;
  sku: string;
  slug: string;
  name: string;
  description: string;
  categoryId: string;
  categoryName: string;
  classification: ProductClassification;
  isActive: boolean;
  isArchived: boolean;
  isRentalEligible: boolean;
  isPurchaseEligible: boolean;
  isStationery: boolean;
  dailyRentalPrice: number | null;
  purchasePrice: number | null;
  securityDeposit: number;
  comboKitPrice: number | null;
  trackingMode: 'asset_tracked' | 'quantity_based';
  totalQuantity: number;
  availableQuantity: number;
  rentedQuantity?: number;
  soldQuantity?: number;
  reservedQuantity: number;
  damagedQuantity: number;
  unavailableQuantity: number;
  reorderLevel: number;
  imageUrl: string | null;
  comboKitNumber?: number | null;
  comboKitComponents?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface CartItem {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  itemMode: 'rental' | 'purchase';
  quantity: number;
  rentalStartDate: string | null;
  rentalEndDate: string | null;
}

export interface OrderItemSnapshot {
  productId: string | null;
  itemMode: 'rental' | 'purchase' | 'printing';
  productName: string;
  quantity: number;
  unitPrice: number;
  rentalDays: number | null;
  rentalStartDate: string | null;
  rentalEndDate: string | null;
  lineSubtotal: number;
  depositPerUnit: number;
  depositSubtotal: number;
}

export interface Order {
  id: string;
  orderNumber: string;
  buyerId: string;
  buyerName: string;
  buyerEmail: string;
  buyerCollegeId: string | null;
  orderType: 'rental' | 'purchase' | 'mixed' | 'printing';
  status: string;
  deliveryMethod: 'classroom_delivery' | 'takeaway';
  classroomBlock: string | null;
  classroomNumber: string | null;
  deliveryFee: number;
  rentalSubtotal: number;
  purchaseSubtotal: number;
  printingSubtotal: number;
  depositTotal: number;
  totalPayable: number;
  items: OrderItemSnapshot[];
  buyerNotes: string | null;
  cancellationReason: string | null;
  modificationRequestNotes: string | null;
  invoiceId?: string;
  invoiceNumber?: string;
  paymentId?: string;
  receiptNumber?: string;
  assignedVolunteerId?: string | null;
  assignedVolunteerName?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RentalBooking {
  id: string;
  orderId: string;
  orderNumber: string;
  buyerId: string;
  buyerName: string;
  buyerEmail: string;
  productId: string;
  productName: string;
  sku: string;
  quantity: number;
  startDate: string;
  endDate: string;
  rentalDays: number;
  dailyRate: number;
  rentalCharge: number;
  depositAmount: number;
  status: string;
  returnedAt: string | null;
  inspection?: {
    damageFound: boolean;
    returnCondition: string;
    deductionAmount: number;
    refundAmount: number;
    inspectionNotes: string;
    inspectedBy: string;
    inspectedAt: string;
  } | null;
  createdAt: string;
  updatedAt: string;
}

export interface DepositTransaction {
  id: string;
  rentalBookingId: string;
  orderId: string;
  buyerId: string;
  transactionType: 'collected_demo' | 'held' | 'refunded' | 'deducted';
  amount: number;
  status: string;
  notes: string | null;
  processedBy?: string;
  createdAt: string;
}

export interface PaymentRecord {
  id: string;
  orderId: string;
  orderNumber: string;
  buyerId: string;
  buyerName: string;
  paymentMethod: 'demo_upi';
  isDemo: boolean;
  demoLabel: string;
  referenceCode: string;
  receiptNumber: string;
  amount: number;
  securityDepositAmount: number;
  status: 'demo_paid' | 'refunded' | 'cancelled';
  receiptStoragePath?: string | null;
  receiptUrl?: string | null;
  paidAt: string;
}

export interface Invoice {
  id: string;
  invoiceNumber: string;
  receiptNumber: string;
  orderId: string;
  orderNumber: string;
  paymentId: string;
  buyerId: string;
  buyerName: string;
  buyerEmail: string;
  buyerCollegeId: string | null;
  rentalCharges: number;
  purchaseCharges: number;
  printingCharges: number;
  securityDeposit: number;
  deliveryFee: number;
  totalAmount: number;
  paymentStatus: string;
  demoDisclosure: string;
  items: Array<{
    description: string;
    itemType: string;
    quantity: number;
    rentalDays: number | null;
    unitPrice: number;
    depositAmount: number;
    lineTotal: number;
  }>;
  pdfStoragePath?: string | null;
  pdfUrl?: string | null;
  issuedAt: string;
}

export interface SellerSubmission {
  id: string;
  sellerId: string;
  sellerName: string;
  sellerEmail: string;
  productName: string;
  categoryId: string | null;
  categoryName: string;
  description: string;
  itemCondition: 'Like New' | 'Good' | 'Fair' | 'Used - Working';
  quantity: number;
  expectedSellingPrice: number;
  supportingDetails: string | null;
  imageUrls: string[];
  status: 'Pending Review' | 'Approved for Inspection' | 'Rejected' | 'Purchase Accepted' | 'Purchase Completed';
  adminNotes: string | null;
  agreedPurchasePrice?: number | null;
  targetProductId?: string | null;
  purchasedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PrintRequest {
  id: string;
  requestNumber: string;
  orderId: string;
  buyerId: string;
  buyerName: string;
  buyerEmail: string;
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
  calculatedPrice: number;
  pdfStoragePath: string;
  pdfFilename: string;
  pdfSizeBytes: number;
  pdfUrl?: string | null;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface VolunteerApplication {
  id: string;
  userId: string;
  applicantName: string;
  applicantEmail: string;
  department: string;
  yearOfStudy: string;
  phone: string;
  motivation: string;
  status: 'pending' | 'approved' | 'rejected' | 'suspended';
  adminNotes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface VolunteerRecord {
  id: string;
  userId: string;
  fullName: string;
  department: string;
  yearOfStudy: string;
  phone?: string | null;
  isActive: boolean;
  totalDeliveries: number;
  updatedAt: string;
}

export interface DeliveryAssignment {
  id: string;
  taskType: 'delivery' | 'return_collection';
  orderId: string | null;
  orderNumber: string | null;
  printRequestId: string | null;
  requestNumber: string | null;
  rentalBookingId: string | null;
  buyerId: string;
  volunteerId: string | null;
  volunteerName: string | null;
  volunteerPhone?: string | null;
  volunteerDepartment?: string | null;
  assignedBy: string;
  pickupLocation: string;
  classroomDestination: string;
  buyerNameMasked: string;
  itemsSummary?: string | null;
  orderTotal?: number | null;
  status: string;
  issueNotes: string | null;
  handedOverTo: string | null;
  confirmationNote: string | null;
  assignedAt: string;
  acceptedAt?: string | null;
  pickedUpAt?: string | null;
  outForDeliveryAt?: string | null;
  deliveredAt?: string | null;
  updatedAt: string;
}

export interface NotificationItem {
  id: string;
  userId: string;
  title: string;
  body: string;
  category: string;
  referenceType: string | null;
  referenceId: string | null;
  isRead: boolean;
  readAt?: string | null;
  createdAt: string;
}

export interface AnnouncementItem {
  id: string;
  title: string;
  body: string;
  targetRoles: string[];
  isPublished: boolean;
  publishedBy?: string;
  createdAt: string;
}

export interface AuditLogItem {
  id: string;
  actorId: string;
  actorEmail?: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string | null;
  details: Record<string, unknown>;
  createdAt: string;
}

export interface StockMovementItem {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  movementType: string;
  quantityDelta: number;
  previousAvailable: number;
  newAvailable: number;
  reason: string;
  referenceType?: string | null;
  referenceId?: string | null;
  performedBy: string;
  createdAt: string;
}

export interface RoleRequestItem {
  id: string;
  userId: string;
  userEmail: string;
  userName: string;
  requestedRole: 'admin';
  justification: string;
  status: 'pending' | 'approved' | 'rejected';
  decisionNotes?: string | null;
  reviewedBy?: string | null;
  createdAt: string;
}

export interface PrintingRates {
  bw_a4_single: number;
  bw_a4_double: number;
  color_a4_single: number;
  color_a4_double: number;
  bw_a3_single: number;
  color_a3_single: number;
  binding_spiral: number;
  binding_soft: number;
  binding_hard: number;
  lab_record_surcharge: number;
}

export interface ProductReview {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  buyerId: string;
  buyerName: string;
  rating: number;
  title: string;
  comment: string;
  isVisible: boolean;
  adminReply?: string | null;
  createdAt: string;
  updatedAt: string;
}

