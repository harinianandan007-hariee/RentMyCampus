-- RentMyCampus (MSAJCE) — 0002_rls_and_functions.sql
-- Security helpers, atomic RPCs, anti-escalation triggers, and Row Level Security (RLS)

-- ============================================================
-- 1. ROLE & SECURITY HELPER FUNCTIONS
-- ============================================================

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid()
      AND role IN ('admin', 'super_admin')
      AND status = 'active'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid()
      AND role = 'super_admin'
      AND status = 'active'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_active_volunteer()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    JOIN public.volunteer_profiles vp ON vp.user_id = p.id
    WHERE p.id = auth.uid()
      AND p.role = 'volunteer'
      AND p.status = 'active'
      AND vp.is_active = true
  );
$$;

-- ============================================================
-- 2. AUTH TRIGGER & ANTI-PRIVILEGE-ESCALATION PROTECTION
-- ============================================================

CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_intended_portal text;
  v_assigned_role text;
  v_assigned_status text;
BEGIN
  -- Never trust frontend-submitted 'admin' or 'super_admin' role values!
  v_intended_portal := COALESCE(NEW.raw_user_meta_data->>'intended_portal', 'buyer');

  IF v_intended_portal = 'seller' THEN
    v_assigned_role := 'seller';
    v_assigned_status := CASE WHEN NEW.email_confirmed_at IS NOT NULL THEN 'active' ELSE 'pending_verification' END;
  ELSE
    -- Buyers and Volunteer applicants start safely as 'buyer' until verified & approved
    v_assigned_role := 'buyer';
    v_assigned_status := CASE WHEN NEW.email_confirmed_at IS NOT NULL THEN 'active' ELSE 'pending_verification' END;
  END IF;

  INSERT INTO public.profiles (
    id, email, full_name, phone, college_id, department, year_of_study, hostel_or_block,
    role, status, email_verified
  )
  VALUES (
    NEW.id,
    COALESCE(NEW.email, ''),
    COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
    NEW.raw_user_meta_data->>'phone',
    NEW.raw_user_meta_data->>'college_id',
    NEW.raw_user_meta_data->>'department',
    NEW.raw_user_meta_data->>'year_of_study',
    NEW.raw_user_meta_data->>'hostel_or_block',
    v_assigned_role,
    v_assigned_status,
    (NEW.email_confirmed_at IS NOT NULL)
  )
  ON CONFLICT (id) DO UPDATE SET
    email = EXCLUDED.email,
    email_verified = (NEW.email_confirmed_at IS NOT NULL),
    status = CASE
      WHEN public.profiles.status = 'pending_verification' AND NEW.email_confirmed_at IS NOT NULL THEN 'active'
      ELSE public.profiles.status
    END,
    updated_at = now();

  IF v_assigned_role = 'seller' THEN
    INSERT INTO public.seller_profiles (user_id, display_name, department, roll_or_vendor_id)
    VALUES (
      NEW.id,
      COALESCE(NEW.raw_user_meta_data->>'full_name', 'Campus Seller'),
      NEW.raw_user_meta_data->>'department',
      NEW.raw_user_meta_data->>'college_id'
    )
    ON CONFLICT (user_id) DO NOTHING;
  END IF;

  INSERT INTO public.carts (user_id) VALUES (NEW.id) ON CONFLICT (user_id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT OR UPDATE OF email_confirmed_at ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_auth_user();

CREATE OR REPLACE FUNCTION public.prevent_profile_self_escalation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Allow server/service_role (auth.uid() IS NULL) or active admin updates
  IF auth.uid() IS NULL OR public.is_admin() THEN
    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  -- Block non-admin users from altering their own role, status, or email_verified
  IF NEW.role IS DISTINCT FROM OLD.role THEN
    RAISE EXCEPTION 'Forbidden: users cannot modify their own role';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'Forbidden: users cannot modify their own account status';
  END IF;
  IF NEW.email_verified IS DISTINCT FROM OLD.email_verified THEN
    RAISE EXCEPTION 'Forbidden: users cannot modify verification state';
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_profile_self_escalation ON public.profiles;
CREATE TRIGGER trg_prevent_profile_self_escalation
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_profile_self_escalation();

-- ============================================================
-- 3. ATOMIC SUPER ADMIN BOOTSTRAP FUNCTION
-- ============================================================

CREATE OR REPLACE FUNCTION public.bootstrap_super_admin(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_lock public.bootstrap_lock%ROWTYPE;
  v_profile public.profiles%ROWTYPE;
BEGIN
  -- Acquire row-level lock on singleton row to prevent concurrent first-admin creation
  SELECT * INTO v_lock
  FROM public.bootstrap_lock
  WHERE id = 1
  FOR UPDATE;

  IF v_lock.super_admin_created THEN
    RAISE EXCEPTION 'Initial Super Admin setup has already been completed and is permanently locked.';
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Profile not found for user %', p_user_id;
  END IF;

  IF NOT v_profile.email_verified THEN
    RAISE EXCEPTION 'Super Admin email must be verified before completing setup.';
  END IF;

  UPDATE public.profiles
  SET role = 'super_admin',
      status = 'active',
      updated_at = now()
  WHERE id = p_user_id;

  UPDATE public.bootstrap_lock
  SET super_admin_created = true,
      super_admin_user_id = p_user_id,
      completed_at = now()
  WHERE id = 1;

  INSERT INTO public.account_approvals (user_id, approval_type, status, approved_by, notes)
  VALUES (p_user_id, 'super_admin_bootstrap', 'approved', p_user_id, 'Initial Super Admin one-time setup');

  INSERT INTO public.user_status_history (user_id, previous_status, new_status, previous_role, new_role, changed_by, reason)
  VALUES (p_user_id, v_profile.status, 'active', v_profile.role, 'super_admin', p_user_id, 'First Super Admin bootstrap');

  INSERT INTO public.audit_logs (actor_id, actor_role, action, entity_type, entity_id, details)
  VALUES (p_user_id, 'super_admin', 'BOOTSTRAP_SUPER_ADMIN', 'profiles', p_user_id::text, jsonb_build_object('email', v_profile.email));

  RETURN jsonb_build_object('success', true, 'user_id', p_user_id, 'role', 'super_admin');
END;
$$;

-- ============================================================
-- 4. ATOMIC INVENTORY ADJUSTMENT & NOTIFY-ME TRIGGER
-- ============================================================

CREATE OR REPLACE FUNCTION public.adjust_inventory_stock(
  p_product_id uuid,
  p_movement_type text,
  p_delta integer,
  p_reason text,
  p_actor_id uuid,
  p_reference_type text DEFAULT NULL,
  p_reference_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inv public.inventory_items%ROWTYPE;
  v_new_available integer;
  v_new_total integer;
  v_prod_name text;
  v_sub record;
BEGIN
  SELECT * INTO v_inv
  FROM public.inventory_items
  WHERE product_id = p_product_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Inventory record not found for product %', p_product_id;
  END IF;

  v_new_available := v_inv.available_quantity + p_delta;
  IF v_new_available < 0 THEN
    RAISE EXCEPTION 'Insufficient available stock. Current available: %, requested delta: %', v_inv.available_quantity, p_delta;
  END IF;

  v_new_total := v_new_available + v_inv.reserved_quantity + v_inv.damaged_quantity + v_inv.unavailable_quantity;

  UPDATE public.inventory_items
  SET available_quantity = v_new_available,
      total_quantity = v_new_total,
      updated_at = now()
  WHERE product_id = p_product_id;

  UPDATE public.consumable_stock
  SET quantity_on_hand = v_new_available,
      updated_at = now()
  WHERE product_id = p_product_id;

  INSERT INTO public.stock_movements (
    product_id, movement_type, quantity_delta, previous_available, new_available,
    reason, reference_type, reference_id, performed_by
  ) VALUES (
    p_product_id, p_movement_type, p_delta, v_inv.available_quantity, v_new_available,
    p_reason, p_reference_type, p_reference_id, p_actor_id
  );

  -- Trigger "Notify Me When Available" if stock became positive from 0
  IF v_inv.available_quantity <= 0 AND v_new_available > 0 THEN
    SELECT name INTO v_prod_name FROM public.products WHERE id = p_product_id;

    FOR v_sub IN
      SELECT id, user_id
      FROM public.stock_notifications
      WHERE product_id = p_product_id
        AND status = 'active'
    LOOP
      INSERT INTO public.notifications (user_id, title, body, category, reference_type, reference_id)
      VALUES (
        v_sub.user_id,
        'Back in Stock: ' || COALESCE(v_prod_name, 'Item'),
        COALESCE(v_prod_name, 'An item you subscribed to') || ' is now available on RentMyCampus (' || v_new_available || ' available).',
        'stock_availability',
        'products',
        p_product_id
      );

      UPDATE public.stock_notifications
      SET status = 'notified',
          last_notified_at = now()
      WHERE id = v_sub.id;
    END LOOP;
  END IF;

  RETURN jsonb_build_object(
    'product_id', p_product_id,
    'previous_available', v_inv.available_quantity,
    'new_available', v_new_available,
    'total_quantity', v_new_total
  );
END;
$$;

-- ============================================================
-- 5. RENTAL OVERLAP & DOUBLE-BOOKING CHECKER
-- ============================================================

CREATE OR REPLACE FUNCTION public.get_available_rental_quantity(
  p_product_id uuid,
  p_start_date date,
  p_end_date date
)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH inv AS (
    SELECT available_quantity, reserved_quantity
    FROM public.inventory_items
    WHERE product_id = p_product_id
  ),
  overlapping AS (
    SELECT COALESCE(SUM(quantity), 0)::integer AS qty
    FROM public.rental_bookings
    WHERE product_id = p_product_id
      AND status IN ('reserved', 'active', 'return_requested', 'overdue')
      AND start_date <= p_end_date
      AND end_date >= p_start_date
  )
  SELECT GREATEST(
    0,
    COALESCE((SELECT available_quantity + reserved_quantity FROM inv), 0) - COALESCE((SELECT qty FROM overlapping), 0)
  )::integer;
$$;

-- ============================================================
-- 6. ENABLE ROW LEVEL SECURITY (RLS) ON ALL TABLES
-- ============================================================

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bootstrap_lock ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.role_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.account_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_status_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.combo_kits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.combo_kit_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.physical_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consumable_stock ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.asset_availability ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_purchase_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.carts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cart_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wishlists ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_status_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rental_bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rental_asset_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rental_returns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rental_inspections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deposit_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.disputes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoice_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.seller_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.seller_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.seller_submission_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.seller_purchase_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.print_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.print_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.print_request_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.binding_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.volunteer_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.volunteer_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_status_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_confirmations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.announcement_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.system_settings ENABLE ROW LEVEL SECURITY;

-- ============================================================
-- 7. STRICT RLS POLICIES
-- ============================================================

-- Profiles
CREATE POLICY "Users can read own profile or admin reads all" ON public.profiles
  FOR SELECT USING (id = auth.uid() OR public.is_admin());
CREATE POLICY "Users can update own safe profile fields" ON public.profiles
  FOR UPDATE USING (id = auth.uid() OR public.is_admin());

-- Bootstrap lock (read-only status check via service role or authenticated)
CREATE POLICY "Public read bootstrap status" ON public.bootstrap_lock
  FOR SELECT USING (true);

-- Role requests & approvals
CREATE POLICY "Users read own role requests or admin reads all" ON public.role_requests
  FOR SELECT USING (user_id = auth.uid() OR public.is_admin());
CREATE POLICY "Users insert own role requests" ON public.role_requests
  FOR INSERT WITH CHECK (user_id = auth.uid() AND status = 'pending');
CREATE POLICY "Admins manage role requests" ON public.role_requests
  FOR UPDATE USING (public.is_admin());

CREATE POLICY "Users read own approvals or admin" ON public.account_approvals
  FOR SELECT USING (user_id = auth.uid() OR public.is_admin());
CREATE POLICY "Admins read status history" ON public.user_status_history
  FOR SELECT USING (user_id = auth.uid() OR public.is_admin());

-- Public catalogue read / Admin write
CREATE POLICY "Public read categories" ON public.categories FOR SELECT USING (true);
CREATE POLICY "Admins manage categories" ON public.categories FOR ALL USING (public.is_admin());

CREATE POLICY "Public read active products" ON public.products
  FOR SELECT USING ((is_active = true AND is_archived = false) OR public.is_admin());
CREATE POLICY "Admins manage products" ON public.products FOR ALL USING (public.is_admin());

CREATE POLICY "Public read product images" ON public.product_images FOR SELECT USING (true);
CREATE POLICY "Admins manage product images" ON public.product_images FOR ALL USING (public.is_admin());

CREATE POLICY "Public read current prices or admin all" ON public.product_prices
  FOR SELECT USING (is_current = true OR public.is_admin());
CREATE POLICY "Admins manage prices" ON public.product_prices FOR ALL USING (public.is_admin());

CREATE POLICY "Public read combo kits" ON public.combo_kits FOR SELECT USING (true);
CREATE POLICY "Admins manage combo kits" ON public.combo_kits FOR ALL USING (public.is_admin());

CREATE POLICY "Public read combo kit items" ON public.combo_kit_items FOR SELECT USING (true);
CREATE POLICY "Admins manage combo kit items" ON public.combo_kit_items FOR ALL USING (public.is_admin());

-- Inventory (Public read availability counts; Admin-only writes via RPC/server)
CREATE POLICY "Public read inventory availability" ON public.inventory_items FOR SELECT USING (true);
CREATE POLICY "Admins manage inventory" ON public.inventory_items FOR ALL USING (public.is_admin());

CREATE POLICY "Admins manage physical assets" ON public.physical_assets FOR ALL USING (public.is_admin());
CREATE POLICY "Admins read consumable stock" ON public.consumable_stock FOR SELECT USING (public.is_admin());
CREATE POLICY "Admins manage consumable stock" ON public.consumable_stock FOR ALL USING (public.is_admin());
CREATE POLICY "Admins read stock movements" ON public.stock_movements FOR SELECT USING (public.is_admin());
CREATE POLICY "Users read own reservations or admin" ON public.stock_reservations
  FOR SELECT USING (user_id = auth.uid() OR public.is_admin());
CREATE POLICY "Public read asset availability dates" ON public.asset_availability FOR SELECT USING (true);
CREATE POLICY "Admins manage inventory purchases" ON public.inventory_purchase_records FOR ALL USING (public.is_admin());

-- Buyer private records (Carts, Wishlists, Stock Notifications, Reviews)
CREATE POLICY "Buyers manage own cart" ON public.carts
  FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

CREATE POLICY "Buyers manage own cart items" ON public.cart_items
  FOR ALL USING (
    EXISTS (SELECT 1 FROM public.carts c WHERE c.id = cart_id AND c.user_id = auth.uid())
  )
  WITH CHECK (
    EXISTS (SELECT 1 FROM public.carts c WHERE c.id = cart_id AND c.user_id = auth.uid())
  );

CREATE POLICY "Buyers manage own wishlist" ON public.wishlists
  FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

CREATE POLICY "Buyers manage own stock notifications" ON public.stock_notifications
  FOR ALL USING (user_id = auth.uid() OR public.is_admin())
  WITH CHECK (user_id = auth.uid());

CREATE POLICY "Public read reviews" ON public.reviews FOR SELECT USING (true);
CREATE POLICY "Authenticated write own review" ON public.reviews
  FOR INSERT WITH CHECK (user_id = auth.uid());
CREATE POLICY "Own update delete review" ON public.reviews
  FOR UPDATE USING (user_id = auth.uid() OR public.is_admin());

-- Orders, Rentals, Deposits, Payments, Invoices (Strictly buyer-owned or admin)
CREATE POLICY "Buyers read own orders or admin" ON public.orders
  FOR SELECT USING (buyer_id = auth.uid() OR public.is_admin());
CREATE POLICY "Admins update orders" ON public.orders
  FOR UPDATE USING (public.is_admin());

CREATE POLICY "Buyers read own order items or admin" ON public.order_items
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_id AND o.buyer_id = auth.uid())
    OR public.is_admin()
  );

CREATE POLICY "Buyers read own order history or admin" ON public.order_status_history
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_id AND o.buyer_id = auth.uid())
    OR public.is_admin()
  );

CREATE POLICY "Buyers read own rental bookings or admin" ON public.rental_bookings
  FOR SELECT USING (buyer_id = auth.uid() OR public.is_admin());

CREATE POLICY "Buyers read own asset allocations or admin" ON public.rental_asset_allocations
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.rental_bookings rb WHERE rb.id = rental_booking_id AND rb.buyer_id = auth.uid())
    OR public.is_admin()
  );

CREATE POLICY "Buyers read own rental returns or admin" ON public.rental_returns
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.rental_bookings rb WHERE rb.id = rental_booking_id AND rb.buyer_id = auth.uid())
    OR public.is_admin()
  );

CREATE POLICY "Buyers read own rental inspections or admin" ON public.rental_inspections
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.rental_bookings rb WHERE rb.id = rental_booking_id AND rb.buyer_id = auth.uid())
    OR public.is_admin()
  );

CREATE POLICY "Buyers read own deposit transactions or admin" ON public.deposit_transactions
  FOR SELECT USING (buyer_id = auth.uid() OR public.is_admin());

CREATE POLICY "Users manage own disputes or admin" ON public.disputes
  FOR SELECT USING (raised_by = auth.uid() OR public.is_admin());
CREATE POLICY "Users create own disputes" ON public.disputes
  FOR INSERT WITH CHECK (raised_by = auth.uid());
CREATE POLICY "Admins update disputes" ON public.disputes
  FOR UPDATE USING (public.is_admin());

CREATE POLICY "Buyers read own payments or admin" ON public.payment_records
  FOR SELECT USING (buyer_id = auth.uid() OR public.is_admin());

CREATE POLICY "Buyers read own invoices or admin" ON public.invoices
  FOR SELECT USING (buyer_id = auth.uid() OR public.is_admin());

CREATE POLICY "Buyers read own invoice items or admin" ON public.invoice_items
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.invoices i WHERE i.id = invoice_id AND i.buyer_id = auth.uid())
    OR public.is_admin()
  );

-- Seller tables
CREATE POLICY "Sellers read update own seller profile or admin" ON public.seller_profiles
  FOR ALL USING (user_id = auth.uid() OR public.is_admin())
  WITH CHECK (user_id = auth.uid() OR public.is_admin());

CREATE POLICY "Sellers read own submissions or admin" ON public.seller_submissions
  FOR SELECT USING (seller_id = auth.uid() OR public.is_admin());
CREATE POLICY "Sellers create own submissions" ON public.seller_submissions
  FOR INSERT WITH CHECK (seller_id = auth.uid() AND status = 'Pending Review');
CREATE POLICY "Admins update seller submissions" ON public.seller_submissions
  FOR UPDATE USING (public.is_admin());

CREATE POLICY "Sellers read own submission images or admin" ON public.seller_submission_images
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.seller_submissions s WHERE s.id = submission_id AND s.seller_id = auth.uid())
    OR public.is_admin()
  );
CREATE POLICY "Sellers insert own submission images" ON public.seller_submission_images
  FOR INSERT WITH CHECK (
    EXISTS (SELECT 1 FROM public.seller_submissions s WHERE s.id = submission_id AND s.seller_id = auth.uid())
  );

CREATE POLICY "Sellers read own purchase records or admin" ON public.seller_purchase_records
  FOR SELECT USING (seller_id = auth.uid() OR public.is_admin());

-- Printing tables
CREATE POLICY "Buyers read own print requests or admin" ON public.print_requests
  FOR SELECT USING (buyer_id = auth.uid() OR public.is_admin());
CREATE POLICY "Buyers create own print requests" ON public.print_requests
  FOR INSERT WITH CHECK (buyer_id = auth.uid());
CREATE POLICY "Admins update print requests" ON public.print_requests
  FOR UPDATE USING (public.is_admin());

CREATE POLICY "Buyers read own print files or admin" ON public.print_files
  FOR SELECT USING (uploader_id = auth.uid() OR public.is_admin());
CREATE POLICY "Buyers insert own print files" ON public.print_files
  FOR INSERT WITH CHECK (uploader_id = auth.uid());

CREATE POLICY "Buyers read own print items or admin" ON public.print_request_items
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.print_requests pr WHERE pr.id = print_request_id AND pr.buyer_id = auth.uid())
    OR public.is_admin()
  );

CREATE POLICY "Buyers read own binding requests or admin" ON public.binding_requests
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.print_requests pr WHERE pr.id = print_request_id AND pr.buyer_id = auth.uid())
    OR public.is_admin()
  );

-- Volunteer & Delivery tables
CREATE POLICY "Volunteers read own profile or admin" ON public.volunteer_profiles
  FOR SELECT USING (user_id = auth.uid() OR public.is_admin());
CREATE POLICY "Admins manage volunteer profiles" ON public.volunteer_profiles
  FOR ALL USING (public.is_admin());

CREATE POLICY "Users read own volunteer application or admin" ON public.volunteer_applications
  FOR SELECT USING (user_id = auth.uid() OR public.is_admin());
CREATE POLICY "Users submit own volunteer application" ON public.volunteer_applications
  FOR INSERT WITH CHECK (user_id = auth.uid() AND status = 'pending');
CREATE POLICY "Admins manage volunteer applications" ON public.volunteer_applications
  FOR UPDATE USING (public.is_admin());

-- Volunteers ONLY see their own assigned deliveries!
CREATE POLICY "Assigned volunteer or admin or buyer reads delivery assignment" ON public.delivery_assignments
  FOR SELECT USING (
    (volunteer_id = auth.uid() AND public.is_active_volunteer())
    OR public.is_admin()
    OR EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_id AND o.buyer_id = auth.uid())
    OR EXISTS (SELECT 1 FROM public.print_requests pr WHERE pr.id = print_request_id AND pr.buyer_id = auth.uid())
  );

CREATE POLICY "Delivery status history scoped visibility" ON public.delivery_status_history
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.delivery_assignments da
      WHERE da.id = assignment_id
        AND ((da.volunteer_id = auth.uid() AND public.is_active_volunteer()) OR public.is_admin())
    )
  );

CREATE POLICY "Delivery confirmations scoped visibility" ON public.delivery_confirmations
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.delivery_assignments da
      WHERE da.id = assignment_id
        AND ((da.volunteer_id = auth.uid() AND public.is_active_volunteer()) OR public.is_admin())
    )
  );

-- Notifications & Announcements
CREATE POLICY "Users read update own notifications" ON public.notifications
  FOR SELECT USING (user_id = auth.uid() OR public.is_admin());
CREATE POLICY "Users mark own notifications read" ON public.notifications
  FOR UPDATE USING (user_id = auth.uid());

CREATE POLICY "Users read published announcements for their role" ON public.announcements
  FOR SELECT USING (
    public.is_admin() OR (
      is_published = true AND (
        EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.id = auth.uid() AND p.role = ANY(announcements.target_roles)
        )
        OR 'buyer' = ANY(announcements.target_roles)
      )
    )
  );
CREATE POLICY "Admins manage announcements" ON public.announcements FOR ALL USING (public.is_admin());

CREATE POLICY "Users manage own announcement reads" ON public.announcement_reads
  FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- Audit logs & system settings
CREATE POLICY "Admins read audit logs" ON public.audit_logs FOR SELECT USING (public.is_admin());
CREATE POLICY "Public read system settings" ON public.system_settings FOR SELECT USING (true);
CREATE POLICY "Admins manage system settings" ON public.system_settings FOR ALL USING (public.is_admin());
