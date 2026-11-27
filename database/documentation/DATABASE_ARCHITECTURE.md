# RentMyCampus Database Architecture

- **Active Production Database**: Google Cloud Firestore (`ai-studio-rentmycampusmsaj-69ce6f59-1459-44cd-911f-edd38f7949ec`) inside Firebase project `watchful-calling-qklwk`, paired with Firebase Authentication and Firebase Storage (`watchful-calling-qklwk.firebasestorage.app`).
- **Firebase Rules & Config**:
  - `database/firebase/firestore.rules` (symlinked at `/firestore.rules` for Firebase CLI & RPC deploy compatibility)
  - `database/firebase/storage.rules` (symlinked at `/storage.rules`)
  - `database/firebase/firebase.ts` (SDK initialization, `testConnection`, structured error handler)
  - `database/firebase/services/firebaseOperations.ts` & `invoicePdf.ts` (atomic checkout, stock matrices, rentals, seller intake, volunteer dispatch, reviews, printing, Excel batch import)
- **Schemas & Indexes**:
  - `database/schemas/firebase-blueprint.json` (symlinked at `/firebase-blueprint.json`)
  - `database/indexes/firestore.indexes.json`
- **Legacy Reference (`database/supabase/`)**:
  - Preserved original PostgreSQL SQL migrations for historical schema reference; the live application is 100% connected to Firebase.
