/** Invoice discount rules shared by checkout. All money is integer minor units. */
function invoiceDiscount(subtotal, input, coupon) {
  if (!input || Number(input.value) === 0) return { cents: 0, type: null, value: 0, reason: '' };
  if (coupon) throw new Error('Use either a coupon or an invoice discount, not both');
  const { type, reason } = input;
  const value = Number(input.value);
  if (!['fixed','percent'].includes(type) || !Number.isFinite(value) || value < 0) throw new Error('Invalid invoice discount');
  if (typeof reason !== 'string' || !reason.trim() || reason.length > 300) throw new Error('Add a discount reason (up to 300 characters)');
  // Percentages stop at 100; fixed discounts stop at the subtotal. Tax is computed afterward.
  const bounded = type === 'percent' ? Math.min(value,100) : Math.min(value,subtotal/100);
  return { cents: Math.min(subtotal,Math.round(type === 'percent' ? subtotal*bounded/100 : bounded*100)), type, value: bounded, reason: reason.trim() };
}
module.exports = { invoiceDiscount };
