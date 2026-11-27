import assert from 'node:assert/strict';
import {
  calculateCartSummary,
  calculateRentalDays,
  roundCurrency,
  sanitizeQuantity,
} from '../shared/utils/pricing.ts';
import type { CartItem, Product } from '../shared/types/database.ts';

const sampleProduct: Product = {
  id: 'prod-calc-1',
  sku: 'RMC-CAL-01',
  slug: 'casio-fx-991ex',
  name: 'Casio FX-991EX',
  description: 'Scientific calculator',
  categoryId: 'calculators',
  categoryName: 'Calculators',
  classification: 'rental_equipment',
  isRentalEligible: true,
  isPurchaseEligible: false,
  isStationery: false,
  dailyRentalPrice: 20,
  purchasePrice: null,
  securityDeposit: 150,
  comboKitPrice: null,
  totalQuantity: 10,
  availableQuantity: 10,
  reservedQuantity: 0,
  rentedQuantity: 0,
  soldQuantity: 0,
  damagedQuantity: 0,
  unavailableQuantity: 0,
  reorderLevel: 2,
  imageUrl: null,
  isActive: true,
  isArchived: false,
  trackingMode: 'quantity_based',
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

assert.equal(roundCurrency(10.005), 10.01);
assert.equal(sanitizeQuantity(0), 1);
assert.equal(sanitizeQuantity(3.9), 3);
assert.equal(calculateRentalDays('2026-03-01', '2026-03-01'), 1);
assert.equal(calculateRentalDays('2026-03-01', '2026-03-03'), 3);
assert.equal(calculateRentalDays('2026-03-05', '2026-03-01'), 0);

const cartItems: CartItem[] = [
  {
    id: 'line-1',
    productId: sampleProduct.id,
    productName: sampleProduct.name,
    sku: sampleProduct.sku,
    itemMode: 'rental',
    quantity: 2,
    rentalStartDate: '2026-03-01',
    rentalEndDate: '2026-03-03',
  },
];

const summary = calculateCartSummary(cartItems, new Map([[sampleProduct.id, sampleProduct]]));
assert.equal(summary.rentalTotal, 120); // 20 * 3 days * 2 qty
assert.equal(summary.depositTotal, 300); // 150 * 2 qty
assert.equal(summary.purchaseTotal, 0);
assert.equal(summary.total, 420);

console.log('Pricing & rental calculation checks passed.');
