-- Up Migration
-- 018_payment-tracking (srs-alignment #47)
-- REQ-25 / REQ-26 / EUC-19: the venue owner records an advance or balance payment made outside the platform (amount,
-- type, method, reference, date); both sides see the history and the remaining balance. The ERD table already has
-- booking, amount, type, method, status, reference and paid_at; this adds, without renaming or removing any of them:
--   recorded_by, created_at          who entered it and when (paid_at stays the day the money was paid)
--   voided_at, voided_by, void_reason a wrong entry is voided with a reason, never deleted, so the history stays honest
-- and limits on method (a fixed list) and reference (the transaction / receipt / cheque number).
-- The balance is never stored: total_amount - SUM(amount) of the non-void payments (docs/database.md).

ALTER TABLE payments
  ADD COLUMN recorded_by uuid REFERENCES users(user_id),
  ADD COLUMN created_at  timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN voided_at   timestamptz,
  ADD COLUMN voided_by   uuid REFERENCES users(user_id),
  ADD COLUMN void_reason text CHECK (char_length(void_reason) BETWEEN 5 AND 300),
  ADD CONSTRAINT payments_method CHECK (
    method IN ('cash', 'bank_transfer', 'jazzcash', 'easypaisa', 'sadapay', 'cheque', 'other')
  ),
  ADD CONSTRAINT payments_reference_len CHECK (char_length(reference) BETWEEN 1 AND 60),
  ADD CONSTRAINT payments_void CHECK ((status = 'void') = (voided_at IS NOT NULL AND void_reason IS NOT NULL));

-- Down Migration
ALTER TABLE payments
  DROP CONSTRAINT payments_void,
  DROP CONSTRAINT payments_reference_len,
  DROP CONSTRAINT payments_method,
  DROP COLUMN void_reason,
  DROP COLUMN voided_by,
  DROP COLUMN voided_at,
  DROP COLUMN created_at,
  DROP COLUMN recorded_by;
