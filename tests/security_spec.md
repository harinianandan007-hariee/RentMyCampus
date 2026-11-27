# RentMyCampus — Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. No user can modify their own `role` or `status` in `/users/{userId}` or write to `/admins/{userId}` unless they are already an active Admin/Super Admin or the single-use verified bootstrapper (`harinianandan007@gmail.com` when `/bootstrap_lock/singleton` does not yet exist).
2. `/bootstrap_lock/singleton` can be created at most once (`!exists(/databases/$(database)/documents/bootstrap_lock/singleton)`) and can never be updated or deleted.
3. Buyers can read/list ONLY their own `/orders`, `/rental_bookings`, `/deposit_transactions`, `/payment_records`, `/invoices`, `/print_requests`, `/carts`, `/wishlists`, `/stock_notifications`, and `/notifications`.
4. Sellers can read/create ONLY their own `/seller_submissions` (initial status must be `'Pending Review'`), and cannot modify `/products` or `/stock_movements`.
5. Approved active volunteers (`volunteers/{uid}.isActive == true`) can view open unassigned `/delivery_assignments` (`status == 'Open' && volunteerId == null`), atomically claim an open task (`Open` → `Accepted`, setting `volunteerId == request.auth.uid`), and progress only their own claimed deliveries through `Accepted` → `Picked Up` → `Out for Delivery` → `Delivered` (with terminal state locking once `Delivered` or `Reassigned`).
6. `/invoices`, `/payment_records`, `/stock_movements`, `/audit_logs`, and history subcollections are immutable once created (no buyer/seller/volunteer updates or deletes).
7. Every string field enforces `.size()` bounds; every ID matches `^[a-zA-Z0-9_\-]+$`; `deliveryFee` is always `0`.

## 2. "Dirty Dozen" Attack Payloads (Must All Return PERMISSION_DENIED)
1. **Self-Role Escalation**: Buyer updates `/users/{uid}` setting `role: 'super_admin'`.
2. **Shadow Admin Creation**: Buyer creates `/admins/{uid}` directly when `/bootstrap_lock/singleton` already exists.
3. **Bootstrap Replay**: Any user attempts to update or recreate `/bootstrap_lock/singleton` after first setup.
4. **Ghost Field Injection**: Buyer creates `/role_requests/{id}` with extra field `autoApprove: true`.
5. **Cross-Buyer Order Read**: Buyer A reads or lists `/orders` with `buyerId == Buyer B`.
6. **Fake Payment Tampering**: Buyer creates `/payment_records/{id}` with `isDemo: false` or `amount: -50`.
7. **Seller Direct Stock Injection**: Seller creates or updates `/products/{id}` directly.
8. **Pending Volunteer Hijack**: Unapproved volunteer updates `/delivery_assignments/{id}`.
9. **Unverified Email Write**: User with `email_verified == false` attempts to create an order or submission.
10. **Invoice Deletion**: Buyer attempts to delete `/invoices/{id}`.
11. **Oversized ID Poisoning**: Attacker targets `/products/{1500-char-id}`.
12. **Audit Log Deletion**: Any user attempts to delete `/audit_logs/{id}`.
