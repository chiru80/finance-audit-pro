import { PDFDocument } from 'pdf-lib';
import { formatPaiseToINR } from '../utils/currency.utils';

interface Receipt {
  original_payment_id: string;
  amount: number;
  payment_method: string;
  payment_date: string;
  reference: string | null;
}

// Browser text shaping keeps Telugu conjuncts intact when the PDF is opened offline.
export async function downloadReceipt(p: Receipt, customer: string, te: boolean, print=false) {
  const doc = await PDFDocument.create();
  const canvas = document.createElement('canvas');
  canvas.width = 1200;
  canvas.height = 1500;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas unavailable');
  const ctx = context;
  await Promise.all(
    ['Inter', 'Noto Sans Telugu'].map((font) =>
      document.fonts.load('32px "' + font + '"', 'Aరసీదు'),
    ),
  );
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, 1200, 1500);
  function line(value: string, y: number, size = 38, color = '#102b30', weight = 500) {
    ctx.font = weight + ' ' + size + 'px Inter, "Noto Sans Telugu", sans-serif';
    ctx.fillStyle = color;
    ctx.fillText(value, 90, y, 1020);
  }
  line('Finance Audit Pro', 128, 39, '#156352', 700);
  line(te ? 'చెల్లింపు రసీదు' : 'Payment receipt', 251, 63, '#102b30', 700);
  line(formatPaiseToINR(p.amount), 407, 87, '#156352', 700);
  const fields = [
    [te ? 'కస్టమర్' : 'Customer', customer],
    [te ? 'చెల్లింపు తేదీ' : 'Collection date', p.payment_date],
    [te ? 'విధానం' : 'Method', p.payment_method],
    [te ? 'రిఫరెన్స్' : 'Reference', p.reference || '—'],
    [te ? 'రసీదు సంఖ్య' : 'Receipt ID', p.original_payment_id],
  ];
  fields.forEach(([label, value], i) => {
    const y = 500 + 175 * i;
    ctx.fillStyle = '#d4e1dc';
    ctx.fillRect(90, y, 1020, 2);
    line(label, y + 58, 29, '#47665e');
    line(value, y + 120);
  });
  if(print){const {devices}=await import('../operations/devices');await devices.print({image:canvas.toDataURL('image/png').split(',')[1]});return;}
 const image = await doc.embedPng(canvas.toDataURL('image/png'));
  doc.addPage([480, 600]).drawImage(image, { x: 0, y: 0, width: 480, height: 600 });
  doc.setTitle('Payment receipt ' + p.original_payment_id);
  const url = URL.createObjectURL(
    new Blob([new Uint8Array(await doc.save())], { type: 'application/pdf' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = 'receipt-' + p.original_payment_id + '.pdf';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
