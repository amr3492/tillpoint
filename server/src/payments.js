/** Pure sandbox adapter. It never contacts a processor or accepts card numbers.
 * Replace this isolated boundary only after adding a real provider, credentials and approval flow.
 */
const PaymentAdapter = {
  authorize(payments) {
    return payments.map(payment => ({ ...payment, sandbox: payment.method !== 'cash' }));
  },
  mode: 'sandbox'
};
module.exports = { PaymentAdapter };
