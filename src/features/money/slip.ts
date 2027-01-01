import { moneyNameLimit, parseBaht, validateTransaction, type Transaction } from './transaction.ts';

const noteLabel = /^(?:บันทึกช่วยจำ|บันทึก|หมายเหตุ|ข้อความ|note|memo|remark)s?(?=$|[\s:：])/iu;
const recipientLabel = /^(?:ชื่อผู้รับ(?:เงิน)?|ผู้รับ(?:เงิน)?|โอนไปยัง|recipient|paid to|payee)(?=$|[\s:：])/iu;
const amountLabel = /^(?:จำนวนเงินที่โอน|จำนวนเงิน|จำนวน|ยอดโอน|ยอดชำระ|amount paid|paid amount|transfer amount|amount)(?=$|[\s:：])/iu;
const feeLabel = /ค่าธรรมเนียม|\b(?:transfer fee|fee)\b/iu;
const currencySpacer = /^[\p{P}|\s]*(?:(?:THB|Baht|฿|บาท)[\p{P}|\s]*)?$/iu;
const otherLabel = /^(?:ผู้โอน|ผู้ส่ง|เลขที่อ้างอิง|อ้างอิง|วันที่|เวลา|sender|paid from|reference|transaction|date|time|total)(?=$|[\s:：])/iu;
const emptyValue = /^(?:[-–—]+|ไม่มี|none|no (?:note|memo)|n\/a)$/iu;
const slipIdPattern = /^slip:[0-9a-f]{64}$/;

export type SlipReview = { id: string; name: string; amount: string; category: string; note?: string; recipient?: string; warning?: string };

export function isSlipId(id: string) {
  return slipIdPattern.test(id);
}

function readLabel(line: string, label: RegExp) {
  return line.replace(label, '').replace(/^\s*[:：]?\s*/, '').trim();
}

function readName(value: string) {
  return value && !emptyValue.test(value) && !/^[\d\s.,-]+$/.test(value) ? value : '';
}

function paidAmount(value: string, requireCurrency: boolean) {
  const money = /^(?:(THB|Baht|฿|บาท)\s*)?(\d{1,3}(?:,\d{3})+|\d+)(?:\s*\.\s*(\d{2}))?\s*(THB|Baht|฿|บาท)?$/iu.exec(value.trim());
  if (!money || (requireCurrency && !money[1] && !money[4])) return '';
  const amount = `${money[2].replaceAll(',', '')}.${money[3] ?? '00'}`;
  try {
    return (parseBaht(amount) / 100).toFixed(2);
  } catch {
    return '';
  }
}

function cleanLine(raw: string) {
  // Some readers separate almost every Thai glyph, including combining marks.
  const spaced = raw.match(/(?:^|\s)[ก-๎](?=\s|$)/gu)?.length ?? 0;
  const line = spaced >= 3 ? raw.replace(/([ก-๎])\s+(?=[ก-๎])/gu, '$1') : raw;
  return line.replace(/\u0e4d\u0e32/g, 'ำ').trim();
}

const maskedAccount = /[xX*•%]{2,}[-\s]*[xX*•%]+[-\s]*[xX*•%]*\d{3,4}/;
const transactionId = /^Transaction\s*ID\s*[:：]?\s*[\da-z]{6,}$/i;

function bankDetails(lines: string[]) {
  const accounts = lines.flatMap((line, i) => maskedAccount.test(line) ? [i] : []);
  const idIndex = lines.findIndex(line => transactionId.test(line));
  const make = idIndex >= 0 && lines.some(line => /^amount\b/i.test(line))
    && lines.some(line => /KBank|^make$|^transfer(?: completed)?$/i.test(line)) && accounts.length >= 2;
  const names = accounts.length >= 2 ? lines.slice(accounts[0] + 1, accounts[1])
    .filter(line => !/^(?:ธ\.|Prompt\s*Pay|Pay|Prompt|ธนาคาร)/iu.test(line))
    .filter(line => /^[\p{L}\p{M}][\p{L}\p{M} .'-]+$/u.test(line) && line.length >= 2) : [];
  if (make) {
    const footer = lines[idIndex + 1] ?? '';
    const note = /^(?:scan to verify|verify|make|kbank|qr code|transaction|fee|amount)\b/i.test(footer)
      ? '' : readName(footer);
    return { recipient: names.join(' '), note };
  }
  return { recipient: lines.some(line => /^โอนเงินสำเร็จ|^จำนวน\s*[:：]/u.test(line)) ? names[0] : '', note: '' };
}

export function parseSlipText(text: string) {
  const lines = text.normalize('NFC').replace(/\u0e4d\u0e32/g, 'ำ')
    .replace(/[๐-๙]/g, (digit) => String(digit.charCodeAt(0) - 0x0e50)).split(/\r?\n/).map(cleanLine).filter(Boolean);
  const bank = bankDetails(lines);
  const labels = [noteLabel, recipientLabel, amountLabel, feeLabel, otherLabel];
  const isKnownLabel = (line: string) => labels.some((label) => label.test(line));
  const labeledValue = (line: string, label: RegExp, next: string) =>
    readLabel(line, label) || (isKnownLabel(next) ? '' : next);
  let note = '';
  let recipient = '';
  let foundAmountLabel = false;
  let previousDetailLine = '';
  const amounts = new Set<string>();
  const currencyAmounts = new Set<string>();

  for (const [index, line] of lines.entries()) {
    const next = lines[index + 1] ?? '';
    if (noteLabel.test(line)) note ||= readName(labeledValue(line, noteLabel, next));
    else if (recipientLabel.test(line)) recipient ||= readName(labeledValue(line, recipientLabel, next));
    else if (amountLabel.test(line)) {
      foundAmountLabel = true;
      let value = readLabel(line.split(feeLabel)[0], amountLabel);
      if (!value && !feeLabel.test(line)) {
        let valueIndex = index + 1;
        while (valueIndex < lines.length && currencySpacer.test(lines[valueIndex])) valueIndex += 1;
        // A QR graphic can leave a short fragment next to the principal.
        if (bank.recipient && /^[A-Za-z]{1,3}[\]|]$/.test(lines[valueIndex] ?? '')) valueIndex++;
        const nextDetailLine = lines[valueIndex] ?? '';
        if (!isKnownLabel(nextDetailLine)) value = nextDetailLine;
      }
      const amount = paidAmount(value, false) || (/^จำนวน\s*[:：]/u.test(line) && /\[/.test(value)
        ? paidAmount(value.match(/^([\d,]+\.\d{2})\s+[^\d]+$/u)?.[1] ?? '', false) : '');
      if (amount) amounts.add(amount);
    } else if (!feeLabel.test(line) && !isKnownLabel(previousDetailLine)) {
      const amount = paidAmount(line, true);
      if (amount) currencyAmounts.add(amount);
    }
    if (!currencySpacer.test(line)) previousDetailLine = line;
  }
  if (!recipient) {
    const merchant = lines.find((line) => /\(\s*QR\s+by\b/i.test(line));
    if (merchant) recipient = readName(merchant.split(/\(\s*QR\s+by\b/i)[0].replace(/^[0○]+\s+(?=[A-Z])/i, '').trim());
  }
  note ||= bank.note;
  recipient ||= bank.recipient || '';
  const candidates = foundAmountLabel ? amounts : currencyAmounts;
  return { note, recipient, amount: candidates.size === 1 ? [...candidates][0] : '' };
}

// Small K+ footer text can be lost when the full photo is recognized.
export async function readWithSlipFooter(read: () => Promise<string>, readFooter: () => Promise<string>) {
  const text = await read();
  if (parseSlipText(text).note || !/กสิกรไทย|K\+|จำนวน\s*[:：]|โอนเงินสำเร็จ|จ่ายบิลสำเร็จ/iu.test(text.replace(/\s/g, ''))) return text;
  const footer = await readFooter().catch(() => '');
  const { note } = parseSlipText(footer);
  return note ? text + '\nNote: ' + note : text;
}

export function reviewSlip(id: string, text: string | null): SlipReview {
  const { note, recipient, amount } = parseSlipText(text ?? '');
  const name = (note || recipient).slice(0, moneyNameLimit);
  const warning = !text ? 'Text recognition was unavailable for this photo. Enter the details manually.'
    : !name || !amount ? 'Some slip details could not be read. Enter the missing details.' : undefined;
  return { id, name, amount, category: '', note, recipient, warning };
}

export function slipExpense(review: SlipReview, dateKey: string): Transaction {
  const { id, name, amount, category } = review;
  if (!isSlipId(id)) throw new RangeError('Choose the slip photo again.');
  return validateTransaction({ id, name, dateKey, category, satang: parseBaht(amount), kind: 'expense' });
}
