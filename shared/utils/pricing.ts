import type { CartItem, Product } from '../types/database';

export function roundCurrency(amount: number): number {
  const num = Number(amount);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

export function getLocalTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function calculateRentalDays(
  startDate: string | null | undefined,
  endDate: string | null | undefined
): number {
  if (!startDate || !endDate) return 0;
  const sParts = startDate.split('-').map(Number);
  const eParts = endDate.split('-').map(Number);
  if (sParts.length !== 3 || eParts.length !== 3) return 0;
  const [sy, sm, sd] = sParts;
  const [ey, em, ed] = eParts;
  if (!sy || !sm || !sd || !ey || !em || !ed) return 0;

  const startMs = Date.UTC(sy, sm - 1, sd);
  const endMs = Date.UTC(ey, em - 1, ed);
  if (endMs < startMs) return 0;

  return Math.round((endMs - startMs) / 86_400_000) + 1;
}

export function sanitizeQuantity(qty: unknown): number {
  const n = Math.floor(Number(qty));
  if (!Number.isFinite(n) || n < 1) return 1;
  return n;
}

export function resolvePurchaseUnitPrice(product: Pick<Product, 'purchasePrice' | 'comboKitPrice'>): number {
  if (product.purchasePrice != null && Number.isFinite(Number(product.purchasePrice)) && Number(product.purchasePrice) > 0) {
    return roundCurrency(Number(product.purchasePrice));
  }
  if (product.comboKitPrice != null && Number.isFinite(Number(product.comboKitPrice)) && Number(product.comboKitPrice) > 0) {
    return roundCurrency(Number(product.comboKitPrice));
  }
  if (product.purchasePrice != null && Number.isFinite(Number(product.purchasePrice))) {
    return roundCurrency(Number(product.purchasePrice));
  }
  if (product.comboKitPrice != null && Number.isFinite(Number(product.comboKitPrice))) {
    return roundCurrency(Number(product.comboKitPrice));
  }
  return 0;
}

export interface CartLineBreakdown {
  itemId: string;
  mode: 'rental' | 'purchase';
  quantity: number;
  rentalDays: number;
  unitPrice: number;
  lineSubtotal: number;
  depositPerUnit: number;
  depositSubtotal: number;
  lineTotal: number;
  productFound: boolean;
}

export function calculateCartLineBreakdown(
  item: CartItem,
  product: Product | undefined
): CartLineBreakdown {
  const quantity = sanitizeQuantity(item.quantity);
  if (!product) {
    return {
      itemId: item.id,
      mode: item.itemMode,
      quantity,
      rentalDays: 0,
      unitPrice: 0,
      lineSubtotal: 0,
      depositPerUnit: 0,
      depositSubtotal: 0,
      lineTotal: 0,
      productFound: false,
    };
  }

  if (item.itemMode === 'rental') {
    const rentalDays = calculateRentalDays(item.rentalStartDate, item.rentalEndDate);
    const unitPrice = roundCurrency(Number(product.dailyRentalPrice ?? 0));
    const depositPerUnit = roundCurrency(Number(product.securityDeposit ?? 0));
    const lineSubtotal = roundCurrency(unitPrice * rentalDays * quantity);
    const depositSubtotal = roundCurrency(depositPerUnit * quantity);
    return {
      itemId: item.id,
      mode: 'rental',
      quantity,
      rentalDays,
      unitPrice,
      lineSubtotal,
      depositPerUnit,
      depositSubtotal,
      lineTotal: roundCurrency(lineSubtotal + depositSubtotal),
      productFound: true,
    };
  }

  const unitPrice = resolvePurchaseUnitPrice(product);
  const lineSubtotal = roundCurrency(unitPrice * quantity);
  return {
    itemId: item.id,
    mode: 'purchase',
    quantity,
    rentalDays: 0,
    unitPrice,
    lineSubtotal,
    depositPerUnit: 0,
    depositSubtotal: 0,
    lineTotal: lineSubtotal,
    productFound: true,
  };
}

export function calculateCartSummary(items: CartItem[], productById: Map<string, Product>) {
  let rentalTotal = 0;
  let purchaseTotal = 0;
  let depositTotal = 0;
  let missingCount = 0;
  const lineByItemId = new Map<string, CartLineBreakdown>();

  for (const item of items) {
    const product = productById.get(item.productId);
    const line = calculateCartLineBreakdown(item, product);
    lineByItemId.set(item.id, line);
    if (!line.productFound) {
      missingCount += 1;
      continue;
    }
    if (line.mode === 'rental') {
      rentalTotal = roundCurrency(rentalTotal + line.lineSubtotal);
      depositTotal = roundCurrency(depositTotal + line.depositSubtotal);
    } else {
      purchaseTotal = roundCurrency(purchaseTotal + line.lineSubtotal);
    }
  }

  const total = roundCurrency(rentalTotal + purchaseTotal + depositTotal);

  return {
    rentalTotal,
    purchaseTotal,
    depositTotal,
    total,
    missingCount,
    lineByItemId,
  };
}
