import { jsPDF } from 'jspdf';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { storage } from '../firebase';
import type { Invoice, PaymentRecord } from '../../../shared/types/database';

export function buildInvoicePdfDoc(invoice: Invoice, payment?: PaymentRecord | null): jsPDF {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const left = 44;
  const right = 550;
  let y = 48;

  // Deep Sage Header Bar (#536B57)
  doc.setFillColor(83, 107, 87);
  doc.rect(0, 0, 595, 86, 'F');
  doc.setTextColor(229, 235, 224);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(20);
  doc.text('RentMyCampus', left, 38);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text('Your Campus. One Platform. — Mohamed Sathak A.J. College of Engineering (MSAJCE), Chennai', left, 56);
  doc.text('Official Campus Invoice & Simulated UPI Payment Receipt', left, 70);

  y = 112;
  doc.setTextColor(41, 49, 41);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(`Invoice Number: ${invoice.invoiceNumber}`, left, y);
  doc.text(`Receipt Number: ${invoice.receiptNumber}`, 330, y);

  y += 18;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(`Order Number: ${invoice.orderNumber}`, left, y);
  doc.text(`Issued: ${new Date(invoice.issuedAt).toLocaleString('en-IN')}`, 330, y);

  y += 22;
  doc.setDrawColor(227, 227, 217);
  doc.line(left, y, right, y);

  y += 18;
  doc.setFont('helvetica', 'bold');
  doc.text('Billed To', left, y);
  doc.text('Payment & Transaction Details', 330, y);

  y += 14;
  doc.setFont('helvetica', 'normal');
  doc.text(invoice.buyerName || 'MSAJCE Student', left, y);
  doc.text(`Status: ${invoice.paymentStatus}`, 330, y);

  y += 14;
  doc.text(invoice.buyerEmail, left, y);
  doc.text(`Method: Simulated Demo UPI (${payment?.referenceCode || invoice.paymentId})`, 330, y);

  if (invoice.buyerCollegeId) {
    y += 14;
    doc.text(`College ID: ${invoice.buyerCollegeId}`, left, y);
  }

  y += 24;
  doc.setFillColor(240, 239, 230);
  doc.rect(left, y, right - left, 22, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('Description', left + 6, y + 14);
  doc.text('Type', 270, y + 14);
  doc.text('Qty', 330, y + 14);
  doc.text('Days', 368, y + 14);
  doc.text('Rate (INR)', 410, y + 14);
  doc.text('Total (INR)', 490, y + 14);

  y += 32;
  doc.setFont('helvetica', 'normal');
  for (const item of invoice.items || []) {
    if (y > 720) {
      doc.addPage();
      y = 48;
    }
    const label = item.description.length > 42 ? `${item.description.slice(0, 39)}...` : item.description;
    doc.text(label, left + 6, y);
    doc.text(item.itemType, 270, y);
    doc.text(String(item.quantity), 334, y);
    doc.text(item.rentalDays != null ? String(item.rentalDays) : '-', 372, y);
    doc.text(Number(item.unitPrice).toFixed(2), 414, y);
    doc.text(Number(item.lineTotal).toFixed(2), 494, y);
    y += 18;
  }

  y += 10;
  doc.line(left, y, right, y);
  y += 20;

  const summaryX = 340;
  const valX = 494;
  doc.setFontSize(9.5);
  doc.text('Rental Charges:', summaryX, y);
  doc.text(`INR ${Number(invoice.rentalCharges).toFixed(2)}`, valX, y);
  y += 15;
  doc.text('Stationery / Purchase Charges:', summaryX, y);
  doc.text(`INR ${Number(invoice.purchaseCharges).toFixed(2)}`, valX, y);
  y += 15;
  doc.text('Printing & Binding Charges:', summaryX, y);
  doc.text(`INR ${Number(invoice.printingCharges).toFixed(2)}`, valX, y);
  y += 15;
  doc.text('Refundable Security Deposit:', summaryX, y);
  doc.text(`INR ${Number(invoice.securityDeposit).toFixed(2)}`, valX, y);
  y += 15;
  doc.text('Campus Delivery Fee:', summaryX, y);
  doc.text('INR 0.00 (FREE)', valX, y);
  y += 18;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(83, 107, 87);
  doc.text('Total Paid (Demo):', summaryX, y);
  doc.text(`INR ${Number(invoice.totalAmount).toFixed(2)}`, valX, y);

  y += 34;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(115, 123, 112);
  doc.text(
    `Disclosure: ${invoice.demoDisclosure} Stored persistently in RentMyCampus Cloud Firestore & Firebase Storage.`,
    left,
    y,
    { maxWidth: right - left }
  );

  return doc;
}

export async function generateAndUploadInvoicePdf(
  invoice: Invoice,
  payment?: PaymentRecord | null
): Promise<{ pdfStoragePath: string; pdfUrl: string }> {
  const doc = buildInvoicePdfDoc(invoice, payment);
  const blob = doc.output('blob');
  const storagePath = `invoices/${invoice.buyerId}/${invoice.invoiceNumber}.pdf`;
  const storageRef = ref(storage, storagePath);
  await uploadBytes(storageRef, blob, { contentType: 'application/pdf' });
  const pdfUrl = await getDownloadURL(storageRef);
  return { pdfStoragePath: storagePath, pdfUrl };
}

export function downloadInvoicePdf(invoice: Invoice, payment?: PaymentRecord | null) {
  const doc = buildInvoicePdfDoc(invoice, payment);
  doc.save(`${invoice.invoiceNumber}.pdf`);
}
