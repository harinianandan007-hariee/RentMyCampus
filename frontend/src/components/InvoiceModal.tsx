import React from 'react';
import { Download, ExternalLink, Printer, X } from 'lucide-react';
import { downloadInvoicePdf } from '../services/pdfGenerator';
import type { Invoice, PaymentRecord } from '../../../shared/types/database';
import { BrandLogo } from './BrandLogo';

export function InvoiceModal({
  invoice,
  payment,
  orderNumber,
  onClose,
}: {
  invoice: Invoice | null;
  payment?: PaymentRecord | null;
  orderNumber?: string;
  onClose: () => void;
}) {
  if (!invoice) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#293129]/50 backdrop-blur-[2px] p-3 sm:p-4 overflow-y-auto">
      <div className="w-full max-w-2xl bg-[#FFFEFA] rounded-2xl border border-[#E3E3D9] rmc-shadow-md overflow-hidden my-auto">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-6 py-4 border-b border-[#E3E3D9] bg-[#F0EFE6]">
          <span className="font-heading text-sm font-semibold text-[#536B57]">
            Official RentMyCampus Invoice &amp; Receipt
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => downloadInvoicePdf(invoice, payment)}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[#536B57] text-[#FFFEFA] text-xs font-medium hover:bg-[#435947] transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Download PDF
            </button>
            {invoice.pdfUrl && (
              <a
                href={invoice.pdfUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-1.5 rounded-xl border border-[#E3E3D9] bg-[#FFFEFA] text-[#536B57] text-xs font-medium hover:bg-[#E5EBE0] transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Stored PDF
              </a>
            )}
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-1.5 rounded-xl border border-[#E3E3D9] bg-[#FFFEFA] text-[#536B57] text-xs font-medium hover:bg-[#F0EFE6] transition-colors cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Print
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close invoice"
              className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-[#737B70] hover:bg-[#FFFEFA] hover:text-[#536B57] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div id="printable-invoice" className="p-4 sm:p-6 md:p-8 space-y-6 text-sm text-[#293129]">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E3E3D9] pb-5">
            <div className="flex items-center gap-3">
              <BrandLogo className="w-10 h-10" />
              <div>
                <h3 className="font-heading text-lg font-bold text-[#536B57]">RentMyCampus</h3>
                <p className="text-xs text-[#737B70]">
                  Mohamed Sathak A.J. College of Engineering (MSAJCE), Chennai
                </p>
              </div>
            </div>
            <div className="sm:text-right font-mono tabular-nums text-xs">
              <p className="font-semibold text-[#536B57]">Invoice: {invoice.invoiceNumber}</p>
              <p className="font-semibold text-[#536B57]">Receipt: {invoice.receiptNumber}</p>
              {(orderNumber || invoice.orderNumber) && (
                <p className="text-[#737B70]">Order: {orderNumber || invoice.orderNumber}</p>
              )}
              <p className="text-[#737B70]">
                Issued: {new Date(invoice.issuedAt).toLocaleString('en-IN')}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div>
              <p className="text-[#737B70] font-medium mb-1">Billed To</p>
              <p className="font-semibold text-[#293129]">{invoice.buyerName}</p>
              <p className="text-[#737B70]">{invoice.buyerEmail}</p>
              {invoice.buyerCollegeId && (
                <p className="font-mono text-[#737B70]">ID: {invoice.buyerCollegeId}</p>
              )}
            </div>
            <div className="sm:text-right">
              <p className="text-[#737B70] font-medium mb-1">Payment &amp; Receipt Status</p>
              <p className="font-semibold text-[#536B57]">{invoice.paymentStatus}</p>
              {payment?.referenceCode && (
                <p className="font-mono text-[#536B57] mt-0.5">Ref: {payment.referenceCode}</p>
              )}
              <p className="text-[11px] text-[#737B70] mt-0.5">{invoice.demoDisclosure}</p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#E3E3D9] text-[#737B70]">
                  <th className="py-2 pr-3 font-medium">Item / Service</th>
                  <th className="py-2 px-2 font-medium">Type</th>
                  <th className="py-2 px-2 font-medium text-right">Qty</th>
                  <th className="py-2 px-2 font-medium text-right">Days</th>
                  <th className="py-2 px-2 font-medium text-right">Unit Rate</th>
                  <th className="py-2 px-2 font-medium text-right">Deposit</th>
                  <th className="py-2 pl-2 font-medium text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E3E3D9] tabular-nums">
                {(invoice.items || []).map((item, idx) => (
                  <tr key={`${item.description}-${idx}`}>
                    <td className="py-2.5 pr-3 font-medium text-[#293129]">{item.description}</td>
                    <td className="py-2.5 px-2 capitalize text-[#737B70]">{item.itemType}</td>
                    <td className="py-2.5 px-2 text-right font-mono">{item.quantity}</td>
                    <td className="py-2.5 px-2 text-right font-mono">{item.rentalDays ?? '—'}</td>
                    <td className="py-2.5 px-2 text-right font-mono">₹{Number(item.unitPrice).toFixed(2)}</td>
                    <td className="py-2.5 px-2 text-right font-mono">₹{Number(item.depositAmount).toFixed(2)}</td>
                    <td className="py-2.5 pl-2 text-right font-mono font-semibold">
                      ₹{Number(item.lineTotal).toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="border-t border-[#E3E3D9] pt-4 flex flex-col items-end space-y-1.5 text-xs tabular-nums">
            <div className="flex justify-between w-full max-w-xs">
              <span className="text-[#737B70]">Rental Charges</span>
              <span className="font-mono">₹{Number(invoice.rentalCharges).toFixed(2)}</span>
            </div>
            <div className="flex justify-between w-full max-w-xs">
              <span className="text-[#737B70]">Stationery / Purchase Charges</span>
              <span className="font-mono">₹{Number(invoice.purchaseCharges).toFixed(2)}</span>
            </div>
            <div className="flex justify-between w-full max-w-xs">
              <span className="text-[#737B70]">Printing &amp; Binding Charges</span>
              <span className="font-mono">₹{Number(invoice.printingCharges).toFixed(2)}</span>
            </div>
            <div className="flex justify-between w-full max-w-xs">
              <span className="text-[#737B70]">Refundable Security Deposit (Held)</span>
              <span className="font-mono">₹{Number(invoice.securityDeposit).toFixed(2)}</span>
            </div>
            <div className="flex justify-between w-full max-w-xs">
              <span className="text-[#737B70]">Campus Delivery Charge</span>
              <span className="font-mono text-[#536B57] font-medium">₹0.00 (FREE)</span>
            </div>
            <div className="flex justify-between w-full max-w-xs pt-2 border-t border-[#E3E3D9] text-sm font-bold text-[#536B57]">
              <span>Total Paid (Demo)</span>
              <span className="font-mono">₹{Number(invoice.totalAmount).toFixed(2)}</span>
            </div>
          </div>

          <p className="text-[11px] text-[#737B70] bg-[#F0EFE6] p-3.5 rounded-xl border border-[#E3E3D9]">
            Disclosure: This invoice &amp; payment receipt reflects a simulated UPI demonstration payment stored
            persistently in RentMyCampus Cloud Firestore &amp; Firebase Storage. No real money transfer occurred.
          </p>
        </div>
      </div>
    </div>
  );
}
