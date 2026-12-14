import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import JsBarcode from 'jsbarcode';
import QRCode from 'qrcode';
import { lookupPincode, normalizePhone } from './address';

// Printed on every slip. gstin / fssai are left out of the slip while empty.
export const SELLER = {
  brand: 'LUVBEES',
  name: 'GOVIND HEALTH AND WELLNESS',
  addressLines: ['#71, 3rd Cross Street, Sai Nagar Annexe', 'Chinmaya Nagar, Virugambakkam'],
  cityLine: 'CHENNAI, TAMIL NADU, 600092',
  phone: '+91 81481 91809',
  email: 'care.luvbees@gmail.com',
  gstin: '',
  fssai: ''
};

// A4 sheet cut in quarters: label top-left, invoice top-right.
const HALF_W = 105;
const HALF_H = 148.5;

const loadLogo = () => new Promise(resolve => {
  const img = new Image();
  img.onload = () => {
    const c = document.createElement('canvas');
    c.width = c.height = 400;
    c.getContext('2d').drawImage(img, 0, 0, 400, 400);
    resolve(c.toDataURL('image/png'));
  };
  img.onerror = () => resolve(null);
  img.src = '/luvbees.png';
});

// Standard PDF fonts only cover Latin-1; swap what we can and mark the rest.
const latin = (v) => String(v ?? '')
  .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[‐-―]/g, '-')
  .replace(/…/g, '...').replace(/₹/g, 'Rs. ').replace(/\s+/g, ' ')
  .replace(/[^ -ÿ]/gu, '?').trim();

const money = (n) => `Rs. ${Number(n || 0).toFixed(2)}`;
const pad = (n) => String(n).padStart(2, '0');
const formatDate = (d) => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve',
  'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const words = (n) => {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10].toLowerCase()}` : '');
  const [size, unit] = n >= 1e7 ? [1e7, 'Crore'] : n >= 1e5 ? [1e5, 'Lakh'] : n >= 1000 ? [1000, 'Thousand'] : [100, 'Hundred'];
  return `${words(Math.floor(n / size))} ${unit} ${words(n % size)}`.trim();
};
const amountInWords = (amount) => {
  const totalPaise = Math.round(Number(amount || 0) * 100);
  const rupees = Math.floor(totalPaise / 100);
  const paise = totalPaise % 100;
  return `${rupees ? words(rupees) : 'Zero'} rupees${paise ? ` and ${words(paise)} paise` : ''} only`;
};

const readAddress = async (c) => {
  let { city, state } = c;
  // Orders placed before city/state were collected: recover them from the PIN code.
  if ((!city || !state) && /^[1-9]\d{5}$/.test(c.pincode || '')) {
    const found = await lookupPincode(c.pincode).catch(() => null);
    city = city || found?.city;
    state = state || found?.state;
  }
  const lines = c.doorNo || c.street1
    ? [[c.doorNo, c.street1].filter(Boolean).join(', '), c.street2]
    : [c.address];
  return {
    lines: lines.map(latin).filter(Boolean),
    city: latin(city).toUpperCase(),
    state: latin(state).toUpperCase(),
    pincode: latin(c.pincode),
    landmark: latin(c.landmark)
  };
};

export const buildShippingSlip = async (order) => {
  const cust = order.customer || {};
  const items = order.items || [];
  const [to, logo] = await Promise.all([readAddress(cust), loadLogo()]);
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  const orderNo = `LB-${String(order.id).padStart(6, '0')}`;
  const orderDate = formatDate(new Date(order.created_at || Date.now()));
  const today = formatDate(new Date());
  const name = latin(cust.name) || 'N/A';
  const phones = [cust.phone, cust.altPhone].map(latin).filter(Boolean).join(' / ') || 'N/A';

  const font = (size, bold = false) => { doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size); };
  const lineStep = (size) => size * 0.3528 * 1.18;
  // Writes wrapped text and returns the y of the next line.
  const write = (text, x, y, width, size, { bold = false, align = 'left', draw = true } = {}) => {
    font(size, bold);
    const lines = doc.splitTextToSize(text, width);
    if (draw) lines.forEach((l, i) => doc.text(l, x, y + i * lineStep(size), { align }));
    return y + lines.length * lineStep(size);
  };
  // Bordered cell; long text wraps and shrinks until it fits.
  const box = (x, y, w, h, text, { size = 12, caption, dark = false } = {}) => {
    doc.setLineWidth(0.6);
    doc.setDrawColor(0);
    doc.setFillColor(0);
    doc.rect(x, y, w, h, dark ? 'FD' : 'S');
    doc.setTextColor(dark ? 255 : 0);
    const top = caption ? 3.5 : 0;
    if (caption) { font(5.5, true); doc.text(caption, x + w / 2, y + 3, { align: 'center' }); }
    let s = size;
    let lines;
    for (; ; s -= 0.5) {
      font(s, true);
      lines = doc.splitTextToSize(text, w - 2);
      const wordsFit = text.split(' ').every(word => doc.getTextWidth(word) <= w - 2);
      if (s <= 5 || (wordsFit && lines.length * lineStep(s) <= h - top - 1)) break;
    }
    const firstY = y + top + (h - top) / 2 - ((lines.length - 1) * lineStep(s)) / 2 + s * 0.125;
    lines.forEach((l, i) => doc.text(l, x + w / 2, firstY + i * lineStep(s), { align: 'center' }));
    doc.setTextColor(0);
  };

  // ───────── Shipping label ─────────
  const L = 5;
  const R = 100;
  const W = R - L;

  const canvas = document.createElement('canvas');
  JsBarcode(canvas, orderNo, { format: 'CODE128', displayValue: false, margin: 0, width: 4, height: 160 });
  doc.addImage(canvas.toDataURL('image/png'), 'PNG', L + 2, 5, 50, 15);
  font(9, true);
  doc.text(orderNo, L + 27, 23.8, { align: 'center' });

  box(64, 5, 36, 9, 'PREPAID', { size: 16 });
  box(64, 15, 36, 7, today, { size: 12 });
  box(64, 23, 17.5, 7, 'BOX 1 of 1', { size: 8 });
  box(82.5, 23, 17.5, 7, '');
  font(6.5, true);
  doc.text('WT:', 83.5, 27.4);
  doc.text('kg', 99, 27.4, { align: 'right' });

  // Ship to: shrink until the whole address fits above the order number
  const shipTo = (size, draw) => {
    let y = 34.5;
    const put = (text, s = size) => { if (text) y = write(text, L, y, W, s, { bold: true, draw }); };
    put(name, size + 1.5);
    to.lines.forEach(l => put(l));
    put([to.city, to.pincode].filter(Boolean).join(' - '));
    put(to.state);
    if (to.landmark) put(`Landmark: ${to.landmark}`);
    put(`Phone: ${phones}`);
    return y;
  };
  font(9, true);
  doc.text('Ship To:', L, 29.5);
  let addrSize = 10.5;
  while (addrSize > 5 && shipTo(addrSize, false) > 66.5) addrSize -= 0.5;
  shipTo(addrSize, true);

  font(8.5, true);
  doc.text(`Order Id: ${orderNo}`, L, 68.5);
  doc.text(`Order Date: ${orderDate}`, R, 68.5, { align: 'right' });
  doc.setLineWidth(0.3);
  doc.line(L, 70.5, R, 70.5);

  // Codes the courier can scan with any phone
  const mapQuery = [...to.lines, to.city, to.state, to.pincode].filter(Boolean).join(', ');
  const codes = [
    ['ORDER ID', orderNo],
    ['CALL CUSTOMER', `tel:+91${normalizePhone(cust.phone)}`],
    ['OPEN IN MAPS', `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapQuery)}`]
  ];
  const images = await Promise.all(codes.map(([, data]) => QRCode.toDataURL(data, { margin: 0, width: 400, errorCorrectionLevel: 'L' })));
  codes.forEach(([caption], i) => {
    const x = L + 5 + i * 32.5;
    doc.addImage(images[i], 'PNG', x, 72.5, 20, 20);
    font(5.5, true);
    doc.text(caption, x + 10, 95, { align: 'center' });
  });
  doc.line(L, 96.5, R, 96.5);

  font(7.5, true);
  doc.text(`Ship From: ${SELLER.brand} - ${SELLER.name}`, L, 99.8);
  write(`Return Address: ${[...SELLER.addressLines, SELLER.cityLine].join(', ')}. Ph: ${SELLER.phone}`, L, 102.9, W, 6.5, { bold: true });
  doc.line(L, 107.3, R, 107.3);

  const MAX_ROWS = 3;
  const shown = items.length > MAX_ROWS ? items.slice(0, MAX_ROWS - 1) : items;
  const rows = shown.map((it, i) => {
    const n = latin(it.name);
    return [i + 1, n.length > 52 ? `${n.slice(0, 50)}...` : n, it.qty];
  });
  if (shown.length < items.length) {
    const rest = items.slice(shown.length);
    rows.push(['', `+ ${rest.length} more products (see invoice)`, rest.reduce((s, it) => s + Number(it.qty || 0), 0)]);
  }
  autoTable(doc, {
    startY: 109,
    margin: { left: L, right: 210 - R },
    tableWidth: W,
    theme: 'grid',
    head: [['#', 'ITEM', 'QTY']],
    body: rows,
    styles: { fontSize: 7, cellPadding: 0.9, lineColor: 0, lineWidth: 0.25, textColor: 0 },
    headStyles: { fillColor: 255, textColor: 0, fontStyle: 'bold', halign: 'center' },
    columnStyles: { 0: { cellWidth: 7, halign: 'center' }, 2: { cellWidth: 12, halign: 'center', fontStyle: 'bold' } }
  });

  // Destination strip
  box(L, 129.5, 30, 12, to.pincode || '-', { size: 18, caption: 'PIN CODE', dark: true });
  box(L + 30, 129.5, 32, 12, to.city || '-', { size: 13, caption: 'CITY' });
  box(L + 62, 129.5, 33, 12, to.state || '-', { size: 13, caption: 'STATE' });
  font(6.5, true);
  doc.text(`Sold by: ${SELLER.brand}`, L, 145.5);
  doc.text(SELLER.email, R, 145.5, { align: 'right' });

  // ───────── Invoice ─────────
  const IL = 110;
  const IR = 205;
  const IW = IR - IL;
  const colW = IW / 2 - 2;

  if (logo) doc.addImage(logo, 'PNG', IL - 3, 2, 20, 20);
  font(10, true);
  doc.text('Order Invoice', IR, 8, { align: 'right' });
  font(7);
  doc.text('(Original for Recipient)', IR, 11.5, { align: 'right' });

  let ly = write('Sold By :', IL, 27, colW, 7, { bold: true });
  [`${SELLER.brand} - ${SELLER.name}`, ...SELLER.addressLines, SELLER.cityLine, `Phone: ${SELLER.phone}`]
    .forEach(l => { ly = write(l, IL, ly, colW, 7); });
  if (SELLER.gstin) ly = write(`GST Registration No: ${SELLER.gstin}`, IL, ly + 1.5, colW, 7, { bold: true });
  if (SELLER.fssai) ly = write(`FSSAI License No: ${SELLER.fssai}`, IL, ly + 1.5, colW, 7, { bold: true });

  let ry = 27;
  const right = (text, bold = false) => { if (text) ry = write(text, IR, ry, colW, 7, { bold, align: 'right' }); };
  right('Shipping Address :', true);
  right(name);
  to.lines.forEach(l => right(l));
  if (to.landmark) right(`Landmark: ${to.landmark}`);
  right([to.city, to.state, to.pincode].filter(Boolean).join(', '));
  right(`Phone: ${phones}`);

  let y = Math.max(ly, ry) + 3;
  font(7, true);
  doc.text(`Order Number: ${orderNo}`, IL, y);
  doc.text(`Order Date: ${orderDate}`, IR, y, { align: 'right' });

  const itemsTotal = items.reduce((s, it) => s + Number(it.price || 0) * Number(it.qty || 0), 0);
  const shipping = Number(order.shipCost || 0);
  const total = Number(order.total || 0);
  const discount = itemsTotal + shipping - total;
  const foot = [['Items total', money(itemsTotal)], ['Delivery', shipping ? money(shipping) : 'FREE']];
  if (discount > 0.005) foot.push(['Discount', `- ${money(discount)}`]);
  foot.push(['TOTAL', money(total)]);

  autoTable(doc, {
    startY: y + 2.5,
    margin: { left: IL, right: 210 - IR, top: 10, bottom: 10 },
    tableWidth: IW,
    theme: 'grid',
    showFoot: 'lastPage',
    head: [['#', 'Description', 'Unit Price', 'Qty', 'Amount']],
    body: items.map((it, i) => [i + 1, latin(it.name), money(it.price), it.qty, money(it.price * it.qty)]),
    foot: foot.map(([label, value]) => [{ content: label, colSpan: 4 }, value]),
    styles: { fontSize: 7, cellPadding: 1, lineColor: 0, lineWidth: 0.2, textColor: 0 },
    headStyles: { fillColor: 205, textColor: 0, fontStyle: 'bold' },
    footStyles: { fillColor: 255, textColor: 0, fontStyle: 'bold', halign: 'right' },
    columnStyles: {
      0: { cellWidth: 7, halign: 'center' }, 2: { cellWidth: 19, halign: 'right' },
      3: { cellWidth: 8, halign: 'center' }, 4: { cellWidth: 21, halign: 'right' }
    }
  });
  y = doc.lastAutoTable.finalY + 4;
  if (y > 275) { doc.addPage(); y = 14; }
  y = write('Amount in Words:', IL, y, IW, 7, { bold: true });
  y = write(amountInWords(total), IL, y, IW, 7, { bold: true });
  y = write('Payment: Prepaid (online)', IL, y + 1, IW, 7);
  y = write(`For any help with this order, write to ${SELLER.email}`, IL, y + 1, IW, 6);

  // Cut lines; a long invoice keeps the whole right side, so only the label is cut off below
  const invoiceFits = doc.getNumberOfPages() === 1 && y < HALF_H;
  doc.setPage(1);
  doc.setDrawColor(0);
  doc.setLineWidth(0.3);
  doc.setLineDashPattern([1.5, 1.5], 0);
  doc.line(HALF_W, 0, HALF_W, 297);
  doc.line(0, HALF_H, invoiceFits ? 210 : HALF_W, HALF_H);
  doc.setLineDashPattern([], 0);

  return { doc, orderNo };
};

export const downloadShippingSlip = async (order) => {
  const { doc, orderNo } = await buildShippingSlip(order);
  doc.save(`luvbees_shipping_slip_${orderNo}.pdf`);
};

export const printShippingSlip = async (order) => {
  // Opened before any await, otherwise the browser blocks it as a popup.
  const win = window.open('', '_blank');
  try {
    const { doc } = await buildShippingSlip(order);
    doc.autoPrint();
    const url = URL.createObjectURL(doc.output('blob'));
    (win || window).location.href = url;
  } catch (err) {
    win?.close();
    throw err;
  }
};
