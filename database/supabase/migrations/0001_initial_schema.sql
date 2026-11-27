-- RentMyCampus (MSAJCE) — 0001_initial_schema.sql
-- Complete relational PostgreSQL schema for Supabase
-- No mock data; strict constraints, foreign keys, and indexes.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================
-- 1. AUTHENTICATION, PROFILES & ROLE GOVERNANCE
-- ============================================================

CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL UNIQUE,
  full_name text NOT NULL DEFAULT '',
  phone text,
  college_id text,
  department text,
  year_of_study text,
  hostel_or_block text,
  role text NOT NULL DEFAULT 'buyer'
    CHECK (role IN ('buyer', 'seller', 'volunteer', 'admin', 'super_admin')),
  status text NOT NULL DEFAULT 'pending_verification'
    CHECK (status IN ('pending_verification', 'pending_approval', 'active', 'suspended', 'rejected')),
  email_verified boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.bootstrap_lock (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  super_admin_created boolean NOT NULL DEFAULT false,
  super_admin_user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  completed_at timestamptz
);

INSERT INTO public.bootstrap_lock (id, super_admin_created)
VALUES (1, false)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.role_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  requested_role text NOT NULL CHECK (requested_role IN ('admin', 'volunteer', 'seller')),
  justification text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  decision_notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.account_approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  approval_type text NOT NULL CHECK (approval_type IN ('super_admin_bootstrap', 'admin_request', 'volunteer_application', 'seller_activation', 'account_reactivation')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'suspended')),
  approved_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.user_status_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  previous_status text,
  new_status text NOT NULL,
  previous_role text,
  new_role text,
  changed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ============================================================
-- 2. CATALOGUE & OFFICIAL COMBO KITS
-- ============================================================

CREATE TABLE IF NOT EXISTS public.categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL UNIQUE,
  section_number integer NOT NULL,
  description text NOT NULL DEFAULT '',
  is_stationery boolean NOT NULL DEFAULT false,
  display_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sku text NOT NULL UNIQUE,
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  category_id uuid NOT NULL REFERENCES public.categories(id) ON DELETE RESTRICT,
  classification text NOT NULL DEFAULT 'pending_classification'
    CHECK (classification IN ('rental_equipment', 'purchase_stationery', 'hybrid', 'combo_kit', 'pending_classification')),
  is_active boolean NOT NULL DEFAULT true,
  is_archived boolean NOT NULL DEFAULT false,
  is_rental_eligible boolean NOT NULL DEFAULT false,
  is_purchase_eligible boolean NOT NULL DEFAULT false,
  is_stationery boolean NOT NULL DEFAULT false,
  specs jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.product_images (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  storage_path text,
  public_url text NOT NULL,
  alt_text text NOT NULL DEFAULT '',
  is_primary boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.product_prices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  daily_rental_price numeric(10,2) CHECK (daily_rental_price IS NULL OR daily_rental_price >= 0),
  purchase_price numeric(10,2) CHECK (purchase_price IS NULL OR purchase_price >= 0),
  security_deposit numeric(10,2) NOT NULL DEFAULT 0 CHECK (security_deposit >= 0),
  combo_kit_price numeric(10,2) CHECK (combo_kit_price IS NULL OR combo_kit_price >= 0),
  currency text NOT NULL DEFAULT 'INR',
  effective_from timestamptz NOT NULL DEFAULT now(),
  is_current boolean NOT NULL DEFAULT true,
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_product_prices_current_unique
  ON public.product_prices(product_id)
  WHERE is_current = true;

CREATE TABLE IF NOT EXISTS public.combo_kits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL UNIQUE REFERENCES public.products(id) ON DELETE CASCADE,
  kit_number integer NOT NULL UNIQUE CHECK (kit_number BETWEEN 1 AND 100),
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  is_official boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.combo_kit_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  combo_kit_id uuid NOT NULL REFERENCES public.combo_kits(id) ON DELETE CASCADE,
  component_product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity > 0),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (combo_kit_id, component_product_id)
);

-- ============================================================
-- 3. INVENTORY, PHYSICAL ASSETS & STOCK MOVEMENTS
-- ============================================================

CREATE TABLE IF NOT EXISTS public.inventory_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL UNIQUE REFERENCES public.products(id) ON DELETE CASCADE,
  tracking_mode text NOT NULL DEFAULT 'quantity_based'
    CHECK (tracking_mode IN ('asset_tracked', 'quantity_based')),
  total_quantity integer NOT NULL DEFAULT 0 CHECK (total_quantity >= 0),
  available_quantity integer NOT NULL DEFAULT 0 CHECK (available_quantity >= 0),
  reserved_quantity integer NOT NULL DEFAULT 0 CHECK (reserved_quantity >= 0),
  damaged_quantity integer NOT NULL DEFAULT 0 CHECK (damaged_quantity >= 0),
  unavailable_quantity integer NOT NULL DEFAULT 0 CHECK (unavailable_quantity >= 0),
  reorder_level integer NOT NULL DEFAULT 5 CHECK (reorder_level >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.physical_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  asset_code text NOT NULL UNIQUE,
  serial_number text,
  condition_grade text NOT NULL DEFAULT 'Good'
    CHECK (condition_grade IN ('New', 'Good', 'Fair', 'Needs Repair', 'Retired')),
  status text NOT NULL DEFAULT 'available'
    CHECK (status IN ('available', 'reserved', 'rented', 'damaged', 'maintenance', 'retired')),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.consumable_stock (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL UNIQUE REFERENCES public.products(id) ON DELETE CASCADE,
  batch_code text,
  quantity_on_hand integer NOT NULL DEFAULT 0 CHECK (quantity_on_hand >= 0),
  reorder_threshold integer NOT NULL DEFAULT 10 CHECK (reorder_threshold >= 0),
  unit_label text NOT NULL DEFAULT 'unit',
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.stock_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  movement_type text NOT NULL
    CHECK (movement_type IN ('restock', 'adjustment_add', 'adjustment_reduce', 'reservation', 'reservation_release', 'checkout_sale', 'rental_out', 'rental_return', 'damage', 'repair_restore', 'seller_purchase_intake')),
  quantity_delta integer NOT NULL,
  previous_available integer NOT NULL,
  new_available integer NOT NULL,
  reason text NOT NULL,
  reference_type text,
  reference_id uuid,
  performed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.stock_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  order_id uuid,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  quantity integer NOT NULL CHECK (quantity > 0),
  start_date date,
  end_date date,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'released', 'converted', 'cancelled')),
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ============================================================
-- 4. BUYER ENGAGEMENT (CARTS, WISHLISTS, NOTIFY ME, REVIEWS)
-- ============================================================

CREATE TABLE IF NOT EXISTS public.carts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.cart_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cart_id uuid NOT NULL REFERENCES public.carts(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  item_mode text NOT NULL CHECK (item_mode IN ('rental', 'purchase')),
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity > 0),
  rental_start_date date,
  rental_end_date date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (item_mode = 'purchase' AND rental_start_date IS NULL AND rental_end_date IS NULL) OR
    (item_mode = 'rental' AND rental_start_date IS NOT NULL AND rental_end_date IS NOT NULL AND rental_end_date >= rental_start_date)
  )
);

CREATE TABLE IF NOT EXISTS public.wishlists (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, product_id)
);

CREATE TABLE IF NOT EXISTS public.stock_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'notified', 'cancelled')),
  last_notified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, product_id)
);

CREATE TABLE IF NOT EXISTS public.reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  rating integer NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment text NOT NULL DEFAULT '',
  is_verified_order boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (product_id, user_id)
);

-- ============================================================
-- 5. ORDERS, RENTALS, DEPOSITS & DISPUTES
-- ============================================================

CREATE TABLE IF NOT EXISTS public.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number text NOT NULL UNIQUE,
  buyer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  order_type text NOT NULL CHECK (order_type IN ('rental', 'purchase', 'mixed', 'printing')),
  status text NOT NULL DEFAULT 'confirmed'
    CHECK (status IN ('pending_payment', 'confirmed', 'preparing', 'ready_for_collection', 'out_for_delivery', 'delivered', 'completed', 'cancellation_requested', 'modification_requested', 'cancelled')),
  delivery_method text NOT NULL CHECK (delivery_method IN ('classroom_delivery', 'takeaway')),
  classroom_block text,
  classroom_number text,
  delivery_fee numeric(10,2) NOT NULL DEFAULT 0 CHECK (delivery_fee = 0),
  rental_subtotal numeric(10,2) NOT NULL DEFAULT 0 CHECK (rental_subtotal >= 0),
  purchase_subtotal numeric(10,2) NOT NULL DEFAULT 0 CHECK (purchase_subtotal >= 0),
  printing_subtotal numeric(10,2) NOT NULL DEFAULT 0 CHECK (printing_subtotal >= 0),
  deposit_total numeric(10,2) NOT NULL DEFAULT 0 CHECK (deposit_total >= 0),
  total_payable numeric(10,2) NOT NULL CHECK (total_payable >= 0),
  buyer_notes text,
  cancellation_reason text,
  modification_request_notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  product_id uuid REFERENCES public.products(id) ON DELETE RESTRICT,
  item_mode text NOT NULL CHECK (item_mode IN ('rental', 'purchase', 'printing')),
  product_name_snapshot text NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_price numeric(10,2) NOT NULL CHECK (unit_price >= 0),
  rental_days integer CHECK (rental_days IS NULL OR rental_days > 0),
  rental_start_date date,
  rental_end_date date,
  line_subtotal numeric(10,2) NOT NULL CHECK (line_subtotal >= 0),
  deposit_per_unit numeric(10,2) NOT NULL DEFAULT 0 CHECK (deposit_per_unit >= 0),
  deposit_subtotal numeric(10,2) NOT NULL DEFAULT 0 CHECK (deposit_subtotal >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.order_status_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  previous_status text,
  new_status text NOT NULL,
  changed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.rental_bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  order_item_id uuid NOT NULL REFERENCES public.order_items(id) ON DELETE CASCADE,
  buyer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  quantity integer NOT NULL CHECK (quantity > 0),
  start_date date NOT NULL,
  end_date date NOT NULL,
  rental_days integer NOT NULL CHECK (rental_days > 0),
  daily_rate numeric(10,2) NOT NULL CHECK (daily_rate >= 0),
  rental_charge numeric(10,2) NOT NULL CHECK (rental_charge >= 0),
  deposit_amount numeric(10,2) NOT NULL DEFAULT 0 CHECK (deposit_amount >= 0),
  status text NOT NULL DEFAULT 'reserved'
    CHECK (status IN ('reserved', 'active', 'return_requested', 'returned', 'overdue', 'completed', 'cancelled')),
  returned_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date)
);

CREATE TABLE IF NOT EXISTS public.rental_asset_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rental_booking_id uuid NOT NULL REFERENCES public.rental_bookings(id) ON DELETE CASCADE,
  asset_id uuid NOT NULL REFERENCES public.physical_assets(id) ON DELETE RESTRICT,
  allocated_at timestamptz NOT NULL DEFAULT now(),
  released_at timestamptz,
  UNIQUE (rental_booking_id, asset_id)
);

CREATE TABLE IF NOT EXISTS public.asset_availability (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id uuid NOT NULL REFERENCES public.physical_assets(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  rental_booking_id uuid REFERENCES public.rental_bookings(id) ON DELETE CASCADE,
  unavailable_from date NOT NULL,
  unavailable_to date NOT NULL,
  reason text NOT NULL DEFAULT 'rental_booking',
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (unavailable_to >= unavailable_from)
);

CREATE TABLE IF NOT EXISTS public.rental_returns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rental_booking_id uuid NOT NULL UNIQUE REFERENCES public.rental_bookings(id) ON DELETE CASCADE,
  returned_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  received_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  return_condition text NOT NULL DEFAULT 'Good',
  condition_notes text,
  returned_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.rental_inspections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rental_booking_id uuid NOT NULL UNIQUE REFERENCES public.rental_bookings(id) ON DELETE CASCADE,
  inspected_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  damage_found boolean NOT NULL DEFAULT false,
  deduction_amount numeric(10,2) NOT NULL DEFAULT 0 CHECK (deduction_amount >= 0),
  refund_amount numeric(10,2) NOT NULL DEFAULT 0 CHECK (refund_amount >= 0),
  inspection_notes text NOT NULL DEFAULT '',
  inspected_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.deposit_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rental_booking_id uuid NOT NULL REFERENCES public.rental_bookings(id) ON DELETE CASCADE,
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  buyer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  transaction_type text NOT NULL CHECK (transaction_type IN ('collected_demo', 'held', 'refunded', 'deducted')),
  amount numeric(10,2) NOT NULL CHECK (amount >= 0),
  status text NOT NULL DEFAULT 'completed',
  notes text,
  processed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.disputes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  rental_booking_id uuid REFERENCES public.rental_bookings(id) ON DELETE SET NULL,
  raised_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  subject text NOT NULL,
  description text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'under_review', 'resolved', 'closed')),
  resolution_notes text,
  resolved_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ============================================================
-- 6. DEMO PAYMENT RECORDS & INVOICES
-- ============================================================

CREATE TABLE IF NOT EXISTS public.payment_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  buyer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  payment_method text NOT NULL DEFAULT 'demo_upi',
  is_demo boolean NOT NULL DEFAULT true CHECK (is_demo = true),
  demo_label text NOT NULL DEFAULT 'Paid (Demo) — Simulated UPI Payment',
  reference_code text NOT NULL UNIQUE,
  amount numeric(10,2) NOT NULL CHECK (amount >= 0),
  status text NOT NULL DEFAULT 'demo_paid' CHECK (status IN ('demo_paid', 'pending', 'cancelled', 'refunded')),
  paid_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_number text NOT NULL UNIQUE,
  order_id uuid NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE CASCADE,
  buyer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  buyer_name text NOT NULL,
  buyer_email text NOT NULL,
  buyer_college_id text,
  rental_charges numeric(10,2) NOT NULL DEFAULT 0,
  purchase_charges numeric(10,2) NOT NULL DEFAULT 0,
  printing_charges numeric(10,2) NOT NULL DEFAULT 0,
  security_deposit numeric(10,2) NOT NULL DEFAULT 0,
  delivery_fee numeric(10,2) NOT NULL DEFAULT 0 CHECK (delivery_fee = 0),
  total_amount numeric(10,2) NOT NULL CHECK (total_amount >= 0),
  payment_status text NOT NULL DEFAULT 'Paid (Demo)',
  demo_disclosure text NOT NULL DEFAULT 'Simulated UPI Demo Transaction — No real money transferred.',
  issued_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.invoice_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES public.invoices(id) ON DELETE CASCADE,
  description text NOT NULL,
  item_type text NOT NULL CHECK (item_type IN ('rental', 'purchase', 'printing', 'deposit')),
  quantity integer NOT NULL CHECK (quantity > 0),
  rental_days integer,
  unit_price numeric(10,2) NOT NULL CHECK (unit_price >= 0),
  deposit_amount numeric(10,2) NOT NULL DEFAULT 0,
  line_total numeric(10,2) NOT NULL CHECK (line_total >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ============================================================
-- 7. SELLER PORTAL & PROCUREMENT RECORDS
-- ============================================================

CREATE TABLE IF NOT EXISTS public.seller_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
  display_name text NOT NULL,
  department text,
  roll_or_vendor_id text,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.seller_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  product_name text NOT NULL,
  category_id uuid REFERENCES public.categories(id) ON DELETE SET NULL,
  description text NOT NULL,
  item_condition text NOT NULL CHECK (item_condition IN ('Like New', 'Good', 'Fair', 'Used - Working')),
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity > 0),
  expected_selling_price numeric(10,2) NOT NULL CHECK (expected_selling_price >= 0),
  supporting_details text,
  status text NOT NULL DEFAULT 'Pending Review'
    CHECK (status IN ('Pending Review', 'Approved for Inspection', 'Rejected', 'Purchase Accepted', 'Purchase Completed')),
  admin_notes text,
  reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.seller_submission_images (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid NOT NULL REFERENCES public.seller_submissions(id) ON DELETE CASCADE,
  storage_path text NOT NULL,
  public_url text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.seller_purchase_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid NOT NULL UNIQUE REFERENCES public.seller_submissions(id) ON DELETE RESTRICT,
  seller_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  agreed_purchase_price numeric(10,2) NOT NULL CHECK (agreed_purchase_price >= 0),
  quantity_purchased integer NOT NULL CHECK (quantity_purchased > 0),
  target_product_id uuid REFERENCES public.products(id) ON DELETE SET NULL,
  purchased_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  purchase_notes text,
  purchased_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.inventory_purchase_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  source_type text NOT NULL CHECK (source_type IN ('seller_purchase', 'wholesale_stationery', 'direct_procurement')),
  seller_purchase_id uuid REFERENCES public.seller_purchase_records(id) ON DELETE SET NULL,
  supplier_name text NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_cost numeric(10,2) NOT NULL CHECK (unit_cost >= 0),
  total_cost numeric(10,2) NOT NULL CHECK (total_cost >= 0),
  invoice_ref text,
  recorded_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  purchased_at timestamptz NOT NULL DEFAULT now(),
  notes text
);

-- ============================================================
-- 8. PRINTING & BINDING SERVICE
-- ============================================================

CREATE TABLE IF NOT EXISTS public.print_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_number text NOT NULL UNIQUE,
  order_id uuid REFERENCES public.orders(id) ON DELETE SET NULL,
  buyer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title text NOT NULL,
  service_type text NOT NULL CHECK (service_type IN ('standard_print', 'lab_record_print', 'binding_only', 'print_and_bind')),
  color_mode text NOT NULL DEFAULT 'bw' CHECK (color_mode IN ('bw', 'color')),
  duplex_mode text NOT NULL DEFAULT 'single_sided' CHECK (duplex_mode IN ('single_sided', 'double_sided')),
  paper_size text NOT NULL DEFAULT 'A4' CHECK (paper_size IN ('A4', 'A3')),
  page_range text NOT NULL DEFAULT 'All',
  page_count integer NOT NULL DEFAULT 1 CHECK (page_count > 0),
  copies integer NOT NULL DEFAULT 1 CHECK (copies > 0),
  binding_type text NOT NULL DEFAULT 'none' CHECK (binding_type IN ('none', 'spiral', 'soft_bind', 'hard_bind')),
  delivery_method text NOT NULL CHECK (delivery_method IN ('classroom_delivery', 'takeaway')),
  classroom_block text,
  classroom_number text,
  instructions text,
  calculated_price numeric(10,2) NOT NULL CHECK (calculated_price >= 0),
  status text NOT NULL DEFAULT 'submitted'
    CHECK (status IN ('submitted', 'reviewing', 'printing', 'binding', 'ready', 'out_for_delivery', 'completed', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.print_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  print_request_id uuid NOT NULL REFERENCES public.print_requests(id) ON DELETE CASCADE,
  uploader_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  storage_path text NOT NULL,
  original_filename text NOT NULL,
  file_size_bytes integer NOT NULL CHECK (file_size_bytes > 0 AND file_size_bytes <= 26214400),
  mime_type text NOT NULL CHECK (mime_type = 'application/pdf'),
  page_count integer,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.print_request_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  print_request_id uuid NOT NULL REFERENCES public.print_requests(id) ON DELETE CASCADE,
  description text NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_rate numeric(10,2) NOT NULL CHECK (unit_rate >= 0),
  line_total numeric(10,2) NOT NULL CHECK (line_total >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.binding_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  print_request_id uuid NOT NULL UNIQUE REFERENCES public.print_requests(id) ON DELETE CASCADE,
  binding_type text NOT NULL CHECK (binding_type IN ('spiral', 'soft_bind', 'hard_bind')),
  cover_color text,
  embossing_text text,
  binding_fee numeric(10,2) NOT NULL CHECK (binding_fee >= 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'completed', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ============================================================
-- 9. VOLUNTEERS & CLASSROOM DELIVERY
-- ============================================================

CREATE TABLE IF NOT EXISTS public.volunteer_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
  department text,
  year_of_study text,
  availability_notes text,
  is_active boolean NOT NULL DEFAULT false,
  total_deliveries integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.volunteer_applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  motivation text NOT NULL,
  department text NOT NULL,
  year_of_study text NOT NULL,
  phone text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'suspended')),
  reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  admin_notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.delivery_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid REFERENCES public.orders(id) ON DELETE CASCADE,
  print_request_id uuid REFERENCES public.print_requests(id) ON DELETE CASCADE,
  volunteer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  assigned_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  pickup_location text NOT NULL DEFAULT 'RentMyCampus Desk — MSAJCE Main Block',
  classroom_destination text NOT NULL,
  buyer_name_masked text NOT NULL,
  status text NOT NULL DEFAULT 'Assigned'
    CHECK (status IN ('Assigned', 'Accepted', 'Picked Up', 'Out for Delivery', 'Delivered', 'Failed / Issue Reported', 'Reassigned')),
  issue_notes text,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (order_id IS NOT NULL OR print_request_id IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS public.delivery_status_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id uuid NOT NULL REFERENCES public.delivery_assignments(id) ON DELETE CASCADE,
  previous_status text,
  new_status text NOT NULL,
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.delivery_confirmations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id uuid NOT NULL UNIQUE REFERENCES public.delivery_assignments(id) ON DELETE CASCADE,
  confirmed_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  confirmation_note text,
  handed_over_to text NOT NULL,
  confirmed_at timestamptz NOT NULL DEFAULT now()
);

-- ============================================================
-- 10. NOTIFICATIONS, ANNOUNCEMENTS, AUDIT LOGS & SETTINGS
-- ============================================================

CREATE TABLE IF NOT EXISTS public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title text NOT NULL,
  body text NOT NULL,
  category text NOT NULL DEFAULT 'general',
  reference_type text,
  reference_id uuid,
  is_read boolean NOT NULL DEFAULT false,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.announcements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  body text NOT NULL,
  target_roles text[] NOT NULL DEFAULT ARRAY['buyer', 'seller', 'volunteer', 'admin', 'super_admin']::text[],
  is_published boolean NOT NULL DEFAULT true,
  published_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.announcement_reads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  announcement_id uuid NOT NULL REFERENCES public.announcements(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  read_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (announcement_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_role text,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.system_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  description text NOT NULL DEFAULT '',
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ============================================================
-- 11. PERFORMANCE INDEXES
-- ============================================================

CREATE INDEX IF NOT EXISTS idx_products_category ON public.products(category_id);
CREATE INDEX IF NOT EXISTS idx_products_active ON public.products(is_active, is_archived);
CREATE INDEX IF NOT EXISTS idx_orders_buyer ON public.orders(buyer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status ON public.orders(status);
CREATE INDEX IF NOT EXISTS idx_rental_bookings_dates ON public.rental_bookings(product_id, start_date, end_date) WHERE status IN ('reserved', 'active', 'return_requested', 'overdue');
CREATE INDEX IF NOT EXISTS idx_rental_bookings_buyer ON public.rental_bookings(buyer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_user_unread ON public.notifications(user_id, is_read, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_seller_submissions_seller ON public.seller_submissions(seller_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_delivery_assignments_volunteer ON public.delivery_assignments(volunteer_id, status);
CREATE INDEX IF NOT EXISTS idx_print_requests_buyer ON public.print_requests(buyer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON public.audit_logs(created_at DESC);
