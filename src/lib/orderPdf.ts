// ============================================================================
// VEBOSSO EMS — A production order as a PDF, sent on WhatsApp
// The order's bill details (no prices, only the balance) and every item with
// its photo, quantity and note — what the godown needs on paper. On the phone
// it goes straight to the WhatsApp chat of the number typed in (like bills);
// on the web it opens the print dialog ("Save as PDF").
// ============================================================================

import { format, parseISO } from 'date-fns';
import * as FileSystem from 'expo-file-system/legacy';
import * as Print from 'expo-print';
import { Platform } from 'react-native';
import * as WhatsApp from '../../modules/whatsapp-share';
import { CloudImage, ProductionOrder, ProductionOrderLine } from '../types/database';
import { rupees } from './accounts';
import { assetDataUri, pickWhatsApp, toDataUri } from './billPdf';
import { CLOUD_NAME } from './cloudinary';
import { orderTitle } from './productionOrders';
import { printHtmlOnWeb } from './webPrint';

const esc = (s: string | null | undefined) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const nl = (s: string | null | undefined) => esc(s).replace(/\n/g, '<br/>');

/** The whole photo (not cropped), sharp enough to print big. */
const printPhoto = (img: CloudImage) =>
  `https://res.cloudinary.com/${CLOUD_NAME}/image/upload/w_900,c_limit,q_auto:good,f_jpg/${img.public_id}`;

export function orderFileName(o: ProductionOrder) {
  const who = orderTitle(o).replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 40);
  return `Order - ${who}${o.function_date ? ` - ${format(parseISO(o.function_date), 'd MMM')}` : ''}.pdf`;
}

async function buildOrderHtml(o: ProductionOrder, lines: ProductionOrderLine[]) {
  const [logo, photos] = await Promise.all([
    assetDataUri(require('../../assets/images/vebosso-logo-mark.png')),
    Promise.all(lines.map((l) => (l.photo ? toDataUri(printPhoto(l.photo)) : Promise.resolve(null)))),
  ]);
  const photoOf = new Map(lines.map((l, i) => [l.id, photos[i]]));

  const fact = (label: string, value: string | null | undefined) =>
    value?.trim() ? `<div class="fact"><span>${esc(label)}</span>${esc(value)}</div>` : '';

  const row = (l: ProductionOrderLine, i: number) => {
    const img = photoOf.get(l.id);
    return `<tr>
      <td class="n">${i + 1}</td>
      <td class="ph">${img ? `<img src="${img}" />` : ''}</td>
      <td><div class="name">${esc(l.name)}</div>${l.note ? `<div class="note">${nl(l.note)}</div>` : ''}${
        l.reply ? `<div class="note"><b>Note:</b> ${nl(l.reply)}</div>` : ''
      }${l.source === 'added' && l.added_by_name ? `<div class="by">Added by ${esc(l.added_by_name)}</div>` : ''}</td>
      <td class="qty">${l.qty != null ? l.qty : ''}</td>
    </tr>`;
  };

  const ours = lines.filter((l) => l.source !== 'added');
  const theirs = lines.filter((l) => l.source === 'added');
  const table = (list: ProductionOrderLine[]) => `<table>
    <thead><tr><th class="n">#</th><th class="ph"></th><th>Item</th><th class="qty">Qty</th></tr></thead>
    <tbody>${list.map(row).join('')}</tbody>
  </table>`;

  return `<!doctype html><html><head><meta charset="utf-8"/>
<style>
  @page { size: A4; margin: 0; }
  html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { margin: 0; padding: 14mm; font-family: -apple-system, 'Segoe UI', Roboto, Arial, sans-serif; color: #0F1116; font-size: 12px; }
  .top { display: flex; justify-content: space-between; align-items: flex-start; }
  .top img { height: 34px; }
  h1 { font-size: 20px; margin: 0; }
  .sub { color: #6B7280; margin: 2px 0 12px; font-size: 12px; }
  .balance { display: flex; justify-content: space-between; background: #F1F3F7; border-radius: 8px; padding: 9px 12px; margin-bottom: 10px; font-size: 13px; }
  .balance b { font-size: 16px; }
  .facts { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 18px; margin-bottom: 14px; }
  .fact span { display: block; color: #6B7280; font-size: 9.5px; font-weight: 700; text-transform: uppercase; letter-spacing: .4px; }
  .billitems { margin: 4px 0 6px; }
  .billitems span, .fact span { display: block; color: #6B7280; font-size: 9.5px; font-weight: 700; text-transform: uppercase; letter-spacing: .4px; }
  .billitems ul { margin: 3px 0 0; padding-left: 16px; }
  .billitems li { margin: 1px 0; line-height: 1.4; }
  .fact { margin-bottom: 2px; }
  h2 { font-size: 11px; color: #6B7280; text-transform: uppercase; letter-spacing: .5px; margin: 16px 0 6px; }
  table { width: 100%; border-collapse: collapse; }
  th { text-align: left; font-size: 9.5px; text-transform: uppercase; letter-spacing: .4px; color: #6B7280; border-bottom: 1px solid #DCE1EA; padding: 5px 6px; }
  td { padding: 6px; border-bottom: 1px solid #EEF0F4; vertical-align: top; }
  tr { page-break-inside: avoid; }
  .n { width: 18px; color: #6B7280; }
  .ph { width: 150px; }
  .ph img { width: 140px; max-height: 180px; object-fit: contain; border-radius: 6px; display: block; background: #F1F3F7; }
  .name { font-weight: 600; font-size: 14px; }
  .note { color: #3A4049; margin-top: 2px; }
  .by { color: #9AA0A8; font-size: 10.5px; margin-top: 2px; }
  .qty { width: 50px; text-align: right; font-weight: 700; font-size: 14px; }
  .foot { margin-top: 14px; color: #9AA0A8; font-size: 9.5px; text-align: right; }
</style></head><body>
  <div class="top">
    <div>
      <h1>${esc(orderTitle(o))}</h1>
      <div class="sub">Order${o.bill_number ? ` · Bill ${esc(o.bill_number)}` : ''}</div>
    </div>
    ${logo ? `<img src="${logo}" alt="VEBOSSO" />` : '<b>VEBOSSO</b>'}
  </div>
  ${o.balance != null ? `<div class="balance"><span>Balance to collect</span><b>${esc(rupees(o.balance))}</b></div>` : ''}
  <div class="facts">
    ${fact('Client', o.client_name)}
    ${fact('Bill', o.bill_number)}
    ${fact('Function', [o.function_date ? format(parseISO(o.function_date), 'EEE, d MMM yyyy') : null, o.timing].filter(Boolean).join(' · '))}
    ${fact('Venue', [o.venue, o.hall_floor].filter(Boolean).join(' · '))}
    ${fact('Event', o.event_type)}
    ${fact('Guests', o.guests)}
    ${fact('Phone', o.phone)}
    ${fact('Other phone', o.alt_phone)}
  </div>
  ${fact('Address', o.address)}
  ${
    o.bill_items.length
      ? `<div class="billitems"><span>On the bill</span><ul>${o.bill_items.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div>`
      : ''
  }
  <h2>Items · ${ours.length}</h2>
  ${ours.length ? table(ours) : '<div class="note">No items.</div>'}
  ${theirs.length ? `<h2>Added by team · ${theirs.length}</h2>${table(theirs)}` : ''}
  <div class="foot">VEBOSSO EMS · made ${format(new Date(), 'd MMM yyyy, h:mm a')}</div>
</body></html>`;
}

/**
 * Phone: the order's PDF straight into that number's WhatsApp chat, ready to
 * send (asks which app when both WhatsApp and WhatsApp Business are there).
 * Web: the print dialog, to save it as a PDF.
 */
export async function sendOrderOnWhatsApp(o: ProductionOrder, lines: ProductionOrderLine[], phone: string) {
  const name = orderFileName(o);
  if (Platform.OS === 'web') {
    await printHtmlOnWeb(await buildOrderHtml(o, lines), name);
    return;
  }
  const target = await pickWhatsApp(phone);
  if (!target) return;
  const { uri } = await Print.printToFileAsync({ html: await buildOrderHtml(o, lines), width: 595, height: 842 });
  const named = `${FileSystem.cacheDirectory}${name}`;
  await FileSystem.deleteAsync(named, { idempotent: true });
  await FileSystem.moveAsync({ from: uri, to: named });
  const contentUri = await FileSystem.getContentUriAsync(named);
  await WhatsApp.sendFile(target.app, target.to, contentUri, 'application/pdf');
}
