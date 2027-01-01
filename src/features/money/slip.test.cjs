const assert = require('node:assert/strict');
const { test } = require('node:test');

const { parseSlipText, reviewSlip, slipExpense, readWithSlipFooter } = require('./slip.ts');

test('rechecks the small K+ footer without replacing the principal or inventing a memo', async () => {
  const text = 'K+\nShop (QR by Bank)\nจำนวน:\n12.00 บาท';
  const read = async () => text;
  const combined = await readWithSlipFooter(read, async () => 'บันทึกช่วยจำ: ค่าอาหาร\nAmount: 50');
  assert.deepEqual(parseSlipText(combined), { recipient: 'Shop', amount: '12.00', note: 'ค่าอาหาร' });
  assert.equal(await readWithSlipFooter(read, async () => 'Scan to verify'), text);
  assert.equal(await readWithSlipFooter(read, async () => { throw Error('No footer'); }), text);
});

test('K+ bill and transfer read the principal and prefer a Thai memo', () => {
  const bill = 'SHOP (QR by ttb)\nจำนวน:\n389.30 บาท\nค่าธรรมเนียม:\n0.00 บาท';
  assert.equal(reviewSlip('sample', bill).name, 'SHOP');
  assert.equal(parseSlipText(bill).amount, '389.30');
  const transfer = 'โอนเงินสำเร็จ\nผู้ส่ง\nxxx-x-x1111-x\nนาย ตัวอย่าง\nธ.กสิกรไทย\nxxx-x-x2222-x\nจำนวน:\n1.00 บาท\nค่าธรรมเนียม:\n0.00 บาท';
  assert.equal(reviewSlip('sample', transfer).name, 'นาย ตัวอย่าง');
  assert.equal(reviewSlip('sample', transfer + '\nบันทึกช่วยจำ: ค่าอาหาร').name, 'ค่าอาหาร');
});

test('MAKE joins the two recipient lines and reads only the memo below the transaction ID', () => {
  const transfer = 'TRANSFER\nCOMPLETED\nSender Name\nxxx-x-x1111-x\nDEMO\nSHOP\nxxx-xxx-2222\nAmount\n1.00 Baht\nFee\n0.00 Baht\nScan to verify\nTransaction ID: DEMO1234';
  assert.deepEqual(parseSlipText(transfer), { recipient: 'DEMO SHOP', note: '', amount: '1.00' });
  assert.equal(reviewSlip('sample', transfer + '\nโอนเก่ง').name, 'โอนเก่ง');
  assert.equal(reviewSlip('sample', transfer + '\nScan to verify').name, 'DEMO SHOP');
  assert.equal(parseSlipText(transfer.replace('1.00 Baht', '')).amount, '');
});

test('uses LINE MAN and 87 THB from a slip with zero fee and no note', () => {
  const text = 'Transfer successful\n0 LINE MAN (QR by Demo Bank)\nAmount: 87.00 THB\nFee: 0.00 THB\nNote: —';
  assert.deepEqual(parseSlipText(text), { note: '', recipient: 'LINE MAN', amount: '87.00' });
  assert.equal(reviewSlip(`slip:${'a'.repeat(64)}`, text).name, 'LINE MAN');
});

test('uses Thai and English notes ahead of the named recipient and keeps fees separate', () => {
  const id = `slip:${'b'.repeat(64)}`;
  const thai = 'ผู้รับเงิน: ร้านตัวอย่าง\nจำนวนเงิน: ๑,๒๓๔.๕๐ บาท ค่าธรรมเนียม: ๑๐.๐๐ บาท\nบันทึกช่วยจํา: อาหารกลางวัน';
  const review = reviewSlip(id, thai);
  assert.deepEqual(review, { id, name: 'อาหารกลางวัน', note: 'อาหารกลางวัน', recipient: 'ร้านตัวอย่าง', amount: '1234.50', category: '', warning: undefined });
  const english = 'Paid to\nDemo Café\nAmount paid\n120.00 THB\nTransfer fee: 5.00 THB\nMemo: Lunch with a friend';
  assert.deepEqual(parseSlipText(english), { recipient: 'Demo Café', note: 'Lunch with a friend', amount: '120.00' });
});

test('leaves ambiguous amounts, fee-only text and unreadable details for manual review', () => {
  for (const text of ['Amount: 10.00\nAmount: 20.00', 'Fee: 5.00 THB', 'Fee:\n5.00 THB', 'Total: 125.00 THB',
    'Amount: unreadable\n100.00 THB', 'Amount: 1,23.45', 'Seller and 45.00 in unrelated text']) {
    assert.equal(parseSlipText(text).amount, '', text);
  }
  const id = `slip:${'c'.repeat(64)}`;
  const unreadable = reviewSlip(id, null);
  assert.equal(unreadable.name, '');
  assert.equal(unreadable.amount, '');
  assert.match(unreadable.warning, /manually/);
  assert.throws(() => slipExpense(unreadable, '2027-01-01'), /positive THB/);
  assert.throws(() => slipExpense({ ...unreadable, name: 'Demo', amount: '87' }, '2027-01-01'), /category/i);
  assert.throws(() => slipExpense({ ...unreadable, category: 'Food', amount: '87' }, '2027-01-01'), /expense name/i);
  assert.deepEqual(slipExpense({ ...unreadable, name: ' Demo ', category: ' Food ', amount: '87' }, '2027-01-01'), {
    id, name: 'Demo', category: 'Food', dateKey: '2027-01-01', satang: 8700, kind: 'expense',
  });
});

test('does not read a fee as the paid amount when OCR puts the currency on a separate line', () => {
  for (const marker of ['THB', '(THB)', 'THB:', '( thb ):', '฿\nบาท', '[฿]\n（บาท）：']) {
    const feeOnly = `Paid to: Demo Shop\nTransfer successful\nFee\n${marker}\n5.00 THB`;
    assert.equal(parseSlipText(feeOnly).amount, '', marker);
    assert.equal(parseSlipText(`${feeOnly}\nAmount paid: 87.00 THB`).amount, '87.00', marker);
    assert.equal(parseSlipText(`${feeOnly}\nPayment successful\n${marker}\n87.00 THB`).amount, '87.00', marker);
  }
  assert.equal(parseSlipText('ค่าธรรมเนียม\n[฿]\n（บาท）：\n๕.๐๐ บาท').amount, '');
});

test('keeps the preceding label through separate currency and punctuation lines', () => {
  assert.equal(parseSlipText('Total\nTHB\n125.00 THB').amount, '');
  assert.equal(parseSlipText('Total\n(THB)\n—\n125.00 THB').amount, '');
  assert.equal(parseSlipText('Reference\n(THB)\n125.00 THB').amount, '');
});

test('reads a labeled principal through currency markers but stops at the next label', () => {
  assert.equal(parseSlipText('Amount paid\nTHB\n87.00 THB\nFee: 5.00 THB').amount, '87.00');
  assert.equal(parseSlipText('Amount paid\n(THB)\nFee\nTHB\n5.00 THB').amount, '');
  assert.equal(parseSlipText('Amount paid Fee:\n(THB)\n5.00 THB').amount, '');
  assert.equal(parseSlipText('Amount paid\n(THB)\nTotal\nTHB\n125.00 THB').amount, '');
});
