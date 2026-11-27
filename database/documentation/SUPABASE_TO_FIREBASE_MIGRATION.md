# RentMyCampus — Supabase to Firebase Migration Mapping & Audit

## Inspection of Existing Supabase Project
- **Migration Files Inspected**:
  - `supabase/migrations/0001_initial_schema.sql`
  - `supabase/migrations/0002_rls_and_functions.sql`
  - `supabase/migrations/0003_storage_and_realtime.sql`
  - `supabase/migrations/0004_official_categories_and_settings.sql`
  - `supabase/migrations/0005_atomic_checkout_rpc.sql`
- **Existing Live Supabase Records / Storage Files**: None (no Supabase URL/credentials were ever connected in `.env`; `GET /api/health` confirmed `configured: false, dbConnected: false`). Therefore **0** existing records or files required data transfer, and no mock records were created.
- **Preservation**: Existing `supabase/migrations/*.sql` files are left untouched in the workspace and were never deleted or reset.

## Complete Table-to-Collection Mapping

| Supabase PostgreSQL Table | Cloud Firestore Path | Migration Notes |
|---|---|---|
| `profiles` | `/users/{userId}` | Preserves UID, email, college details, role, status, emailVerified, timestamps |
| `user_status_history` | `/users/{userId}/activity_history/{id}` | Tracks registration, login, role, and status changes |
| `bootstrap_lock` | `/bootstrap_lock/singleton` | Atomic single-use Super Admin bootstrap lock |
| `role_requests` | `/role_requests/{requestId}` | Pending Admin elevation requests |
| `account_approvals` | `/account_approvals/{approvalId}` | Permanent approval/rejection ledger |
| `categories` | `/categories/{categoryId}` | 17 official RentMyCampus sections |
| `products`, `product_images`, `product_prices`, `inventory_items`, `combo_kits` | `/products/{productId}` + `/products/{productId}/price_history/{id}` | Atomic stock/price updates with full immutable price-change history |
| `physical_assets`, `asset_availability` | `/physical_assets/{assetId}` | Serialized rental equipment tracking |
| `stock_movements` | `/stock_movements/{movementId}` | Immutable stock adjustment & checkout movement log |
| `carts`, `cart_items` | `/carts/{userId}` | Persistent buyer cart |
| `wishlists` | `/wishlists/{userId_productId}` | Persistent buyer wishlist |
| `stock_notifications` | `/stock_notifications/{userId_productId}` | Notify Me When Available subscriptions |
| `orders`, `order_items` | `/orders/{orderId}` | Atomic checkout orders with ₹0 free delivery |
| `order_status_history` | `/orders/{orderId}/status_history/{id}` | Immutable order status & cancellation/modification log |
| `rental_bookings`, `rental_returns`, `rental_inspections` | `/rental_bookings/{bookingId}` + `/rental_bookings/{bookingId}/status_history/{id}` | Date-range overlap checks, return/collection, damage inspection |
| `deposit_transactions` | `/deposit_transactions/{txnId}` | Security deposit held/refunded/deducted history |
| `payment_records` | `/payment_records/{paymentId}` | Demo UPI payments (`isDemo: true`) + receipt numbers |
| `invoices`, `invoice_items` | `/invoices/{invoiceId}` | Downloadable PDF invoices & receipts stored in Firebase Storage (`invoices/{buyerId}/...`) |
| `seller_submissions`, `seller_submission_images`, `seller_purchase_records` | `/seller_submissions/{submissionId}` | Images in Firebase Storage (`seller-submissions/{sellerId}/...`) |
| `print_requests`, `print_files`, `binding_requests` | `/print_requests/{printRequestId}` | PDFs in Firebase Storage (`print-files/{buyerId}/...`) |
| `volunteer_applications`, `volunteer_profiles` | `/volunteer_applications/{id}`, `/volunteers/{userId}` | Admin-approved active volunteer directory |
| `delivery_assignments`, `delivery_status_history`, `delivery_confirmations` | `/delivery_assignments/{id}` + `/delivery_assignments/{id}/status_history/{id}` | Classroom delivery & return collection tasks |
| `notifications` | `/notifications/{notificationId}` | Real-time user notifications |
| `announcements` | `/announcements/{announcementId}` | Role-targeted campus announcements |
| `audit_logs` | `/audit_logs/{logId}` | Immutable Admin & security audit logs |
| `system_settings` | `/system_settings/{key}` | `printing_rates`, `delivery_policy` |
