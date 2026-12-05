import { toPaisa } from '../../lib/money.js'

// EUC-19: which booking cards show payments, and when the owner can record one (the server checks again).
const PAYABLE = ['held', 'confirmed', 'completed']

export const showsPayments = (b) =>
  (PAYABLE.includes(b.status) && toPaisa(b.totalAmount) > 0) || toPaisa(b.amountPaid ?? '0') > 0
export const canRecordPayment = (b) =>
  PAYABLE.includes(b.status) && toPaisa(b.totalAmount) > 0 && toPaisa(b.balanceDue ?? b.totalAmount) > 0
