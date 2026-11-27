-- RentMyCampus (MSAJCE) — 0005_atomic_checkout_rpc.sql
-- ACID transaction RPCs for atomic checkout, cancellation, inspection, and seller purchase intake

CREATE OR REPLACE FUNCTION public.process_atomic_checkout(
  p_buyer_id uuid,
  p_delivery_method text,
  p_classroom_block text,
  p_classroom_number text,
  p_buyer_notes text,
  p_items jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_order_id uuid;
  v_order_number text;
  v_invoice_id uuid;
  v_invoice_number text;
  v_payment_ref text;
  v_item jsonb;
  v_product public.products%ROWTYPE;
  v_price public.product_prices%ROWTYPE;
  v_inv public.inventory_items%ROWTYPE;
  v_qty integer;
  v_mode text;
  v_start_date date;
  v_end_date date;
  v_days integer;
  v_available_for_dates integer;
  v_unit_price numeric(10,2);
  v_line_subtotal numeric(10,2);
  v_deposit_unit numeric(10,2);
  v_deposit_sub numeric(10,2);
  v_rental_subtotal numeric(10,2) := 0;
  v_purchase_subtotal numeric(10,2) := 0;
  v_deposit_total numeric(10,2) := 0;
  v_total_payable numeric(10,2) := 0;
  v_has_rental boolean := false;
  v_has_purchase boolean := false;
  v_order_type text;
  v_order_item_id uuid;
  v_booking_id uuid;
  v_asset record;
  v_allocated_count integer;
BEGIN
  IF p_delivery_method NOT IN ('classroom_delivery', 'takeaway') THEN
    RAISE EXCEPTION 'Invalid delivery method: %', p_delivery_method;
  END IF;

  IF p_delivery_method = 'classroom_delivery' AND (COALESCE(trim(p_classroom_block), '') = '' OR COALESCE(trim(p_classroom_number), '') = '') THEN
    RAISE EXCEPTION 'Classroom block and classroom number are required for classroom delivery.';
  END IF;

  IF jsonb_array_length(COALESCE(p_items, '[]'::jsonb)) = 0 THEN
    RAISE EXCEPTION 'Cart is empty.';
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = p_buyer_id;
  IF NOT FOUND OR v_profile.status <> 'active' THEN
    RAISE EXCEPTION 'Account is not active for checkout.';
  END IF;

  v_order_number := 'RMC-' || to_char(now(), 'YYYYMMDD') || '-' || upper(substring(replace(gen_random_uuid()::text, '-', ''), 1, 6));
  v_invoice_number := 'INV-' || to_char(now(), 'YYYYMMDD') || '-' || upper(substring(replace(gen_random_uuid()::text, '-', ''), 1, 6));
  v_payment_ref := 'DEMO-UPI-' || upper(substring(replace(gen_random_uuid()::text, '-', ''), 1, 10));

  INSERT INTO public.orders (
    order_number, buyer_id, order_type, status, delivery_method,
    classroom_block, classroom_number, delivery_fee, total_payable, buyer_notes
  ) VALUES (
    v_order_number, p_buyer_id, 'mixed', 'confirmed', p_delivery_method,
    NULLIF(trim(p_classroom_block), ''), NULLIF(trim(p_classroom_number), ''), 0, 0, p_buyer_notes
  ) RETURNING id INTO v_order_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_mode := v_item->>'item_mode';
    v_qty := COALESCE((v_item->>'quantity')::integer, 0);
    IF v_qty <= 0 THEN
      RAISE EXCEPTION 'Invalid quantity for item.';
    END IF;

    SELECT * INTO v_product FROM public.products WHERE id = (v_item->>'product_id')::uuid AND is_active = true AND is_archived = false;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Product not found or inactive.';
    END IF;

    SELECT * INTO v_price FROM public.product_prices WHERE product_id = v_product.id AND is_current = true;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Pricing not configured for %', v_product.name;
    END IF;

    SELECT * INTO v_inv FROM public.inventory_items WHERE product_id = v_product.id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Inventory record missing for %', v_product.name;
    END IF;

    IF v_mode = 'rental' THEN
      IF NOT v_product.is_rental_eligible OR v_price.daily_rental_price IS NULL THEN
        RAISE EXCEPTION '% is not eligible for rental.', v_product.name;
      END IF;

      v_start_date := (v_item->>'rental_start_date')::date;
      v_end_date := (v_item->>'rental_end_date')::date;
      IF v_start_date IS NULL OR v_end_date IS NULL OR v_end_date < v_start_date THEN
        RAISE EXCEPTION 'Invalid rental date range for %.', v_product.name;
      END IF;

      v_days := (v_end_date - v_start_date) + 1;
      v_available_for_dates := public.get_available_rental_quantity(v_product.id, v_start_date, v_end_date);
      IF v_available_for_dates < v_qty OR (v_start_date <= CURRENT_DATE AND v_inv.available_quantity < v_qty) THEN
        RAISE EXCEPTION 'Insufficient rental availability for % on selected dates (Available: %, Requested: %).', v_product.name, v_available_for_dates, v_qty;
      END IF;

      v_has_rental := true;
      v_unit_price := v_price.daily_rental_price;
      v_line_subtotal := round(v_unit_price * v_days * v_qty, 2);
      v_deposit_unit := COALESCE(v_price.security_deposit, 0);
      v_deposit_sub := round(v_deposit_unit * v_qty, 2);

      v_rental_subtotal := v_rental_subtotal + v_line_subtotal;
      v_deposit_total := v_deposit_total + v_deposit_sub;

      IF v_start_date <= CURRENT_DATE THEN
        UPDATE public.inventory_items
        SET available_quantity = GREATEST(0, available_quantity - v_qty),
            reserved_quantity = reserved_quantity + v_qty,
            updated_at = now()
        WHERE product_id = v_product.id;

        INSERT INTO public.stock_movements (
          product_id, movement_type, quantity_delta, previous_available, new_available,
          reason, reference_type, reference_id, performed_by
        ) VALUES (
          v_product.id, 'reservation', -v_qty, v_inv.available_quantity, GREATEST(0, v_inv.available_quantity - v_qty),
          'Rental booking reservation for order ' || v_order_number, 'orders', v_order_id, p_buyer_id
        );
      END IF;

      INSERT INTO public.order_items (
        order_id, product_id, item_mode, product_name_snapshot, quantity,
        unit_price, rental_days, rental_start_date, rental_end_date,
        line_subtotal, deposit_per_unit, deposit_subtotal
      ) VALUES (
        v_order_id, v_product.id, 'rental', v_product.name, v_qty,
        v_unit_price, v_days, v_start_date, v_end_date,
        v_line_subtotal, v_deposit_unit, v_deposit_sub
      ) RETURNING id INTO v_order_item_id;

      INSERT INTO public.rental_bookings (
        order_id, order_item_id, buyer_id, product_id, quantity,
        start_date, end_date, rental_days, daily_rate, rental_charge, deposit_amount, status
      ) VALUES (
        v_order_id, v_order_item_id, p_buyer_id, v_product.id, v_qty,
        v_start_date, v_end_date, v_days, v_unit_price, v_line_subtotal, v_deposit_sub, 'reserved'
      ) RETURNING id INTO v_booking_id;

      -- Allocate individual physical assets if tracked
      IF v_inv.tracking_mode = 'asset_tracked' THEN
        v_allocated_count := 0;
        FOR v_asset IN
          SELECT pa.id
          FROM public.physical_assets pa
          WHERE pa.product_id = v_product.id
            AND pa.status IN ('available', 'reserved')
            AND (v_start_date > CURRENT_DATE OR pa.status = 'available')
            AND NOT EXISTS (
              SELECT 1 FROM public.asset_availability aa
              WHERE aa.asset_id = pa.id
                AND aa.unavailable_from <= v_end_date
                AND aa.unavailable_to >= v_start_date
            )
          ORDER BY pa.asset_code ASC
          LIMIT v_qty
          FOR UPDATE OF pa
        LOOP
          UPDATE public.physical_assets SET status = 'reserved', updated_at = now() WHERE id = v_asset.id;
          INSERT INTO public.rental_asset_allocations (rental_booking_id, asset_id) VALUES (v_booking_id, v_asset.id);
          INSERT INTO public.asset_availability (asset_id, product_id, rental_booking_id, unavailable_from, unavailable_to)
          VALUES (v_asset.id, v_product.id, v_booking_id, v_start_date, v_end_date);
          v_allocated_count := v_allocated_count + 1;
        END LOOP;

        IF v_allocated_count < v_qty THEN
          RAISE EXCEPTION 'Insufficient unallocated physical assets for %.', v_product.name;
        END IF;
      END IF;

      IF v_deposit_sub > 0 THEN
        INSERT INTO public.deposit_transactions (
          rental_booking_id, order_id, buyer_id, transaction_type, amount, status, notes, processed_by
        ) VALUES (
          v_booking_id, v_order_id, p_buyer_id, 'collected_demo', v_deposit_sub, 'held',
          'Simulated UPI security deposit held for ' || v_product.name, p_buyer_id
        );
      END IF;

    ELSIF v_mode = 'purchase' THEN
      IF NOT v_product.is_purchase_eligible OR COALESCE(v_price.purchase_price, v_price.combo_kit_price) IS NULL THEN
        RAISE EXCEPTION '% is not eligible for purchase.', v_product.name;
      END IF;

      IF v_inv.available_quantity < v_qty THEN
        RAISE EXCEPTION 'Insufficient stock for % (Available: %, Requested: %).', v_product.name, v_inv.available_quantity, v_qty;
      END IF;

      v_has_purchase := true;
      v_unit_price := COALESCE(v_price.purchase_price, v_price.combo_kit_price);
      v_line_subtotal := round(v_unit_price * v_qty, 2);
      v_purchase_subtotal := v_purchase_subtotal + v_line_subtotal;

      UPDATE public.inventory_items
      SET available_quantity = available_quantity - v_qty,
          total_quantity = total_quantity - v_qty,
          updated_at = now()
      WHERE product_id = v_product.id;

      UPDATE public.consumable_stock
      SET quantity_on_hand = GREATEST(0, quantity_on_hand - v_qty),
          updated_at = now()
      WHERE product_id = v_product.id;

      INSERT INTO public.stock_movements (
        product_id, movement_type, quantity_delta, previous_available, new_available,
        reason, reference_type, reference_id, performed_by
      ) VALUES (
        v_product.id, 'checkout_sale', -v_qty, v_inv.available_quantity, v_inv.available_quantity - v_qty,
        'Purchase order ' || v_order_number, 'orders', v_order_id, p_buyer_id
      );

      INSERT INTO public.order_items (
        order_id, product_id, item_mode, product_name_snapshot, quantity,
        unit_price, line_subtotal, deposit_per_unit, deposit_subtotal
      ) VALUES (
        v_order_id, v_product.id, 'purchase', v_product.name, v_qty,
        v_unit_price, v_line_subtotal, 0, 0
      );
    ELSE
      RAISE EXCEPTION 'Unsupported item mode: %', v_mode;
    END IF;
  END LOOP;

  v_order_type := CASE
    WHEN v_has_rental AND v_has_purchase THEN 'mixed'
    WHEN v_has_rental THEN 'rental'
    ELSE 'purchase'
  END;

  v_total_payable := round(v_rental_subtotal + v_purchase_subtotal + v_deposit_total, 2);

  UPDATE public.orders
  SET order_type = v_order_type,
      rental_subtotal = v_rental_subtotal,
      purchase_subtotal = v_purchase_subtotal,
      deposit_total = v_deposit_total,
      total_payable = v_total_payable,
      updated_at = now()
  WHERE id = v_order_id;

  INSERT INTO public.order_status_history (order_id, previous_status, new_status, changed_by, notes)
  VALUES (v_order_id, NULL, 'confirmed', p_buyer_id, 'Order confirmed via Paid (Demo) Simulated UPI');

  INSERT INTO public.payment_records (
    order_id, buyer_id, payment_method, is_demo, demo_label, reference_code, amount, status
  ) VALUES (
    v_order_id, p_buyer_id, 'demo_upi', true, 'Paid (Demo) — Simulated UPI Payment',
    v_payment_ref, v_total_payable, 'demo_paid'
  );

  INSERT INTO public.invoices (
    invoice_number, order_id, buyer_id, buyer_name, buyer_email, buyer_college_id,
    rental_charges, purchase_charges, printing_charges, security_deposit, delivery_fee,
    total_amount, payment_status
  ) VALUES (
    v_invoice_number, v_order_id, p_buyer_id, v_profile.full_name, v_profile.email, v_profile.college_id,
    v_rental_subtotal, v_purchase_subtotal, 0, v_deposit_total, 0,
    v_total_payable, 'Paid (Demo)'
  ) RETURNING id INTO v_invoice_id;

  INSERT INTO public.invoice_items (invoice_id, description, item_type, quantity, rental_days, unit_price, deposit_amount, line_total)
  SELECT
    v_invoice_id,
    oi.product_name_snapshot,
    oi.item_mode,
    oi.quantity,
    oi.rental_days,
    oi.unit_price,
    oi.deposit_subtotal,
    oi.line_subtotal + oi.deposit_subtotal
  FROM public.order_items oi
  WHERE oi.order_id = v_order_id;

  -- Clear buyer cart
  DELETE FROM public.cart_items
  WHERE cart_id IN (SELECT id FROM public.carts WHERE user_id = p_buyer_id);

  INSERT INTO public.notifications (user_id, title, body, category, reference_type, reference_id)
  VALUES (
    p_buyer_id,
    'Order Confirmed: ' || v_order_number,
    'Your order (' || v_order_number || ') for ₹' || v_total_payable || ' is confirmed (Demo UPI Ref: ' || v_payment_ref || ').',
    'order',
    'orders',
    v_order_id
  );

  RETURN jsonb_build_object(
    'order_id', v_order_id,
    'order_number', v_order_number,
    'invoice_id', v_invoice_id,
    'invoice_number', v_invoice_number,
    'payment_reference', v_payment_ref,
    'total_payable', v_total_payable
  );
END;
$$;
