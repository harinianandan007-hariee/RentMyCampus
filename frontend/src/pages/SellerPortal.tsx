import React, { useEffect, useState } from 'react';
import { CheckCircle2, ClipboardList, ExternalLink, PackagePlus, Upload } from 'lucide-react';
import { collection, doc, onSnapshot, query, serverTimestamp, setDoc, where } from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { db, handleFirestoreError, OperationType, storage, toIsoString } from '../../../database/firebase/firebase';
import { OFFICIAL_CATEGORIES } from '../../../shared/constants/categories';
import { useAuth } from '../context/AuthContext';
import type { Category, SellerSubmission } from '../../../shared/types/database';
import { Button, EmptyState, Input, Select, Skeleton, StatusBadge, SurfaceCard } from '../components/ui/Primitives';

export function SellerPortal({
  onRequireAuth,
  activeView = 'submit',
}: {
  onRequireAuth: () => void;
  activeView?: 'submit' | 'history';
}) {
  const { user, profile } = useAuth();

  const [categories, setCategories] = useState<Category[]>([]);
  const [submissions, setSubmissions] = useState<SellerSubmission[]>([]);
  const [loading, setLoading] = useState(true);

  const [productName, setProductName] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [description, setDescription] = useState('');
  const [condition, setCondition] = useState<'Like New' | 'Good' | 'Fair' | 'Used - Working'>('Good');
  const [quantity, setQuantity] = useState(1);
  const [expectedPrice, setExpectedPrice] = useState('');
  const [supportingDetails, setSupportingDetails] = useState('');
  const [imageFiles, setImageFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    const unsub = onSnapshot(
      query(collection(db, 'categories'), where('isActive', '==', true)),
      (snap) => {
        const list: Category[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            slug: data.slug,
            name: data.name,
            sectionNumber: data.sectionNumber,
            description: data.description || '',
            isStationery: Boolean(data.isStationery),
            displayOrder: data.displayOrder ?? 99,
            isActive: Boolean(data.isActive),
          };
        });
        const finalCats =
          list.length > 0
            ? list.sort((a, b) => a.displayOrder - b.displayOrder)
            : OFFICIAL_CATEGORIES;
        setCategories(finalCats);
        setCategoryId((prev) => prev || finalCats[0]?.id || '');
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'categories')
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!user) {
      setSubmissions([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    const unsub = onSnapshot(
      query(collection(db, 'seller_submissions'), where('sellerId', '==', user.uid)),
      (snap) => {
        const list: SellerSubmission[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            sellerId: data.sellerId,
            sellerName: data.sellerName || '',
            sellerEmail: data.sellerEmail || '',
            productName: data.productName,
            categoryId: data.categoryId ?? null,
            categoryName: data.categoryName || 'General',
            description: data.description || '',
            itemCondition: data.itemCondition,
            quantity: Number(data.quantity || 1),
            expectedSellingPrice: Number(data.expectedSellingPrice || 0),
            supportingDetails: data.supportingDetails ?? null,
            imageUrls: Array.isArray(data.imageUrls) ? data.imageUrls : [],
            status: data.status,
            adminNotes: data.adminNotes ?? null,
            agreedPurchasePrice: data.agreedPurchasePrice ?? null,
            targetProductId: data.targetProductId ?? null,
            purchasedAt: data.purchasedAt ?? null,
            createdAt: toIsoString(data.createdAt),
            updatedAt: toIsoString(data.updatedAt),
          };
        });
        list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        setSubmissions(list);
        setLoading(false);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'seller_submissions')
    );
    return () => unsub();
  }, [user]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !profile) {
      onRequireAuth();
      return;
    }

    const cleanName = productName.trim();
    const cleanDesc = description.trim();
    const cleanQty = Math.floor(Number(quantity));
    const cleanPrice = Number(expectedPrice);

    if (cleanName.length < 2 || cleanName.length > 160) {
      setFeedback({ type: 'err', text: 'Product name must be between 2 and 160 characters.' });
      return;
    }
    if (cleanDesc.length < 5) {
      setFeedback({ type: 'err', text: 'Please provide at least 5 characters describing the item and condition.' });
      return;
    }
    if (!Number.isFinite(cleanQty) || cleanQty < 1 || cleanQty > 500) {
      setFeedback({ type: 'err', text: 'Quantity must be between 1 and 500 units.' });
      return;
    }
    if (!Number.isFinite(cleanPrice) || cleanPrice < 0) {
      setFeedback({ type: 'err', text: 'Expected selling price must be a valid non-negative amount.' });
      return;
    }
    if (imageFiles.length > 5) {
      setFeedback({ type: 'err', text: 'You can upload up to 5 equipment photos per submission.' });
      return;
    }
    const allowedImageTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
    for (const file of imageFiles) {
      if (!allowedImageTypes.has(file.type)) {
        setFeedback({ type: 'err', text: `"${file.name}" must be a JPG, PNG, or WEBP image.` });
        return;
      }
      if (file.size > 5 * 1024 * 1024) {
        setFeedback({ type: 'err', text: `"${file.name}" exceeds the 5 MB per-image limit.` });
        return;
      }
    }

    setBusy(true);
    setFeedback(null);

    try {
      const submissionRef = doc(collection(db, 'seller_submissions'));
      const imageUrls: string[] = [];

      for (const file of imageFiles) {
        const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
        const path = `seller-submissions/${user.uid}/${submissionRef.id}/${Date.now()}_${safe}`;
        const fileRef = ref(storage, path);
        await uploadBytes(fileRef, file, { contentType: file.type || 'image/jpeg' });
        const url = await getDownloadURL(fileRef);
        imageUrls.push(url);
      }

      const selectedCat = categories.find((c) => c.id === categoryId);
      await setDoc(submissionRef, {
        sellerId: user.uid,
        sellerName: profile.fullName,
        sellerEmail: profile.email,
        productName: productName.trim(),
        categoryId: categoryId || null,
        categoryName: selectedCat?.name || 'General',
        description: description.trim(),
        itemCondition: condition,
        quantity: Math.max(1, Math.floor(quantity)),
        expectedSellingPrice: Number(expectedPrice),
        supportingDetails: supportingDetails.trim() || null,
        imageUrls,
        status: 'Pending Review',
        adminNotes: null,
        agreedPurchasePrice: null,
        targetProductId: null,
        purchasedAt: null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      setProductName('');
      setDescription('');
      setQuantity(1);
      setExpectedPrice('');
      setSupportingDetails('');
      setImageFiles([]);
      setFeedback({
        type: 'ok',
        text: 'Equipment submitted to Cloud Firestore for RentMyCampus inspection. Inventory updates only after physical verification and confirmed purchase.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Submission failed.',
      });
    } finally {
      setBusy(false);
    }
  };

  if (!user) {
    return (
      <EmptyState
        icon={<PackagePlus className="w-6 h-6" />}
        title="RentMyCampus Seller Intake Portal"
        description="Sign in or register as a Seller to submit engineering equipment, calculators, or kits for RentMyCampus physical inspection and direct acquisition."
        action={
          <Button onClick={onRequireAuth}>Sign In / Register as Seller</Button>
        }
      />
    );
  }

  const completedCount = submissions.filter((s) => s.status === 'Purchase Completed').length;
  const pendingCount = submissions.filter((s) => s.status === 'Pending Review').length;

  return (
    <div className="space-y-6">
      {/* Supplier Console Summary Header */}
      <SurfaceCard className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1 max-w-2xl">
          <h2 className="text-lg sm:text-xl font-semibold text-[#536B57]">
            Campus Equipment Acquisition Intake
          </h2>
          <p className="text-xs sm:text-sm text-[#737B70] leading-relaxed">
            RentMyCampus inspects and acquires approved engineering items directly from campus sellers before
            stocking them in the student storefront.
          </p>
        </div>
        <div className="grid grid-cols-3 gap-3 shrink-0 tabular-nums">
          <div className="px-3.5 py-2.5 rounded-xl bg-[#F0EFE6] border border-[#E3E3D9] text-center">
            <p className="text-[11px] text-[#737B70]">Submitted</p>
            <p className="text-lg font-bold font-mono text-[#293129]">{submissions.length}</p>
          </div>
          <div className="px-3.5 py-2.5 rounded-xl bg-[#F0EFE6] border border-[#E3E3D9] text-center">
            <p className="text-[11px] text-[#737B70]">Pending</p>
            <p className="text-lg font-bold font-mono text-[#536B57]">{pendingCount}</p>
          </div>
          <div className="px-3.5 py-2.5 rounded-xl bg-[#E5EBE0] border border-[#A7B9A2] text-center">
            <p className="text-[11px] text-[#536B57]">Purchased</p>
            <p className="text-lg font-bold font-mono text-[#435947]">{completedCount}</p>
          </div>
        </div>
      </SurfaceCard>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Submission Form */}
        <SurfaceCard className={`lg:col-span-5 ${activeView === 'history' ? 'hidden lg:block' : ''}`}>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <h3 className="text-base font-semibold text-[#536B57]">Submit Equipment Offer</h3>
              <p className="text-xs text-[#737B70] mt-0.5">
                Include clear photos and accurate working condition notes.
              </p>
            </div>

            {feedback && (
              <div
                className={`p-3.5 rounded-xl text-xs border ${
                  feedback.type === 'ok'
                    ? 'bg-[#E5EBE0] border-[#A7B9A2] text-[#536B57]'
                    : 'bg-red-50 border-red-200 text-red-800'
                }`}
              >
                {feedback.text}
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-[#293129] mb-1">Product Name</label>
              <Input
                type="text"
                required
                value={productName}
                onChange={(e) => setProductName(e.target.value)}
                placeholder="e.g., Casio FX-991EX Scientific Calculator"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#293129] mb-1">Category</label>
                <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#293129] mb-1">Condition</label>
                <Select value={condition} onChange={(e) => setCondition(e.target.value as any)}>
                  <option value="Like New">Like New</option>
                  <option value="Good">Good</option>
                  <option value="Fair">Fair</option>
                  <option value="Used - Working">Used - Working</option>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#293129] mb-1">Quantity</label>
                <Input
                  type="number"
                  min={1}
                  max={500}
                  required
                  value={quantity}
                  onChange={(e) => setQuantity(Math.min(500, Math.max(1, Number(e.target.value) || 1)))}
                  className="tabular-nums font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#293129] mb-1">Expected Price (₹)</label>
                <Input
                  type="number"
                  min={0}
                  step="0.01"
                  required
                  value={expectedPrice}
                  onChange={(e) => setExpectedPrice(e.target.value)}
                  placeholder="450"
                  className="tabular-nums font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#293129] mb-1">Description &amp; Condition Notes</label>
              <textarea
                required
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Include model number, age, included accessories, and working condition..."
                className="w-full px-3.5 py-2.5 text-sm border border-[#E3E3D9] rounded-xl focus:outline-none focus:border-[#536B57]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#293129] mb-1">Supporting Details (Optional)</label>
              <Input
                type="text"
                value={supportingDetails}
                onChange={(e) => setSupportingDetails(e.target.value)}
                placeholder="Original box, invoice year, department availability..."
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#293129] mb-1">Equipment Photos (JPG/PNG/WEBP)</label>
              <label className="flex items-center gap-2.5 min-h-[46px] px-3.5 py-2.5 border border-dashed border-[#536B57]/60 rounded-xl cursor-pointer bg-[#F0EFE6] hover:bg-[#E5EBE0] text-xs text-[#293129] transition-colors">
                <Upload className="w-4 h-4 text-[#536B57] shrink-0" />
                <span className="truncate">
                  {imageFiles.length > 0 ? `${imageFiles.length} image(s) selected` : 'Choose photos to upload...'}
                </span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  multiple
                  className="hidden"
                  onChange={(e) => setImageFiles(Array.from(e.target.files || []))}
                />
              </label>
            </div>

            <Button type="submit" disabled={busy} fullWidth>
              {busy ? 'Uploading & Submitting...' : 'Submit Equipment for Review'}
            </Button>
          </form>
        </SurfaceCard>

        {/* Submission & Acquisition History */}
        <SurfaceCard className={`lg:col-span-7 space-y-4 ${activeView === 'submit' ? 'hidden lg:block' : ''}`}>
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-semibold text-[#536B57] flex items-center gap-2">
              <ClipboardList className="w-4 h-4" />
              Submission &amp; Purchase History
            </h3>
            <span className="text-xs font-mono text-[#737B70] tabular-nums">{submissions.length} total</span>
          </div>

          {loading ? (
            <div className="space-y-3">
              <Skeleton className="h-24" />
              <Skeleton className="h-24" />
            </div>
          ) : submissions.length === 0 ? (
            <div className="py-10 text-center border border-dashed border-[#E3E3D9] rounded-xl">
              <p className="text-sm text-[#737B70]">No equipment submissions recorded yet.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {submissions.map((s) => {
                const statusTone =
                  s.status === 'Purchase Completed'
                    ? 'success'
                    : s.status === 'Rejected'
                      ? 'danger'
                      : s.status === 'Approved for Inspection'
                        ? 'forest'
                        : 'neutral';
                return (
                  <div key={s.id} className="p-4 border border-[#E3E3D9] rounded-xl space-y-2.5 text-xs bg-[#F0EFE6]/40">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-[#293129]">{s.productName}</span>
                      <StatusBadge tone={statusTone}>{s.status}</StatusBadge>
                    </div>
                    <p className="text-[#737B70] tabular-nums">
                      {s.categoryName || 'General'} · {s.itemCondition} · Qty {s.quantity} · Expected{' '}
                      <span className="font-mono font-semibold text-[#293129]">
                        ₹{Number(s.expectedSellingPrice).toFixed(2)}
                      </span>
                    </p>
                    <p className="text-[#293129] leading-relaxed">{s.description}</p>
                    {s.imageUrls.length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {s.imageUrls.map((url, idx) => (
                          <a
                            key={url}
                            href={url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FFFEFA] border border-[#E3E3D9] text-xs text-[#536B57] font-medium hover:bg-[#E5EBE0]"
                          >
                            Photo {idx + 1}
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        ))}
                      </div>
                    )}
                    {s.adminNotes && (
                      <p className="p-2.5 rounded-lg bg-[#FFFEFA] border border-[#E3E3D9] text-[#293129]">
                        Admin Note: {s.adminNotes}
                      </p>
                    )}
                    {s.status === 'Purchase Completed' && (
                      <div className="p-3 rounded-xl bg-[#E5EBE0] border border-[#A7B9A2] text-[#536B57] flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        <span>
                          Purchase Completed: ₹{Number(s.agreedPurchasePrice ?? s.expectedSellingPrice).toFixed(2)} for{' '}
                          {s.quantity} unit(s)
                          {s.purchasedAt ? ` on ${new Date(s.purchasedAt).toLocaleDateString('en-IN')}` : ''}
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </SurfaceCard>
      </div>
    </div>
  );
}
