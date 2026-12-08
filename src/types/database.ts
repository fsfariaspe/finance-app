export type ReimbursementStatus = "own" | "pending" | "paid";

export type TransactionSource =
  | "web_text"
  | "telegram"
  | "invoice_import"
  | "open_finance"
  | "manual";

export interface Profile {
  id: string;
  pix_key: string;
  default_alert_days: number;
  created_at: string;
  updated_at: string;
}

export interface Card {
  id: string;
  user_id: string;
  name: string;
  bank_name: string | null;
  closing_days_before: number;
  due_day: number;
  is_credit: boolean;
  active: boolean;
  pluggy_account_id: string | null;
  pluggy_item_id?: string | null;
  created_at: string;
}

export interface PluggyConnection {
  id: string;
  user_id: string;
  pluggy_item_id: string;
  institution_name: string;
  status: string;
  last_synced_at: string | null;
  last_error: string;
  created_at: string;
}

export interface Person {
  id: string;
  user_id: string;
  name: string;
  whatsapp_phone: string;
  alert_days_before: number;
  is_self: boolean;
  active: boolean;
  created_at: string;
}

export interface Transaction {
  id: string;
  user_id: string;
  card_id: string;
  person_id: string;
  purchase_date: string; // YYYY-MM-DD
  due_month: string; // YYYY-MM-01
  description: string;
  amount: number;
  installment_number: number;
  installment_total: number;
  installment_label: string;
  reimbursement_status: ReimbursementStatus;
  paid_at: string | null;
  source: TransactionSource;
  external_id: string | null;
  needs_review: boolean;
  import_batch_id: string | null;
  notes: string;
  created_at: string;
}

export interface TransactionWithRelations extends Transaction {
  card: Pick<Card, "id" | "name" | "due_day" | "closing_days_before" | "is_credit"> | null;
  person: Pick<Person, "id" | "name" | "whatsapp_phone" | "alert_days_before" | "is_self"> | null;
}

export interface ExtractedExpense {
  purchase_date: string; // YYYY-MM-DD
  description: string;
  total_amount: number;
  card_name: string;
  person_name: string;
  installments: number;
  is_new_card_suggestion?: boolean;
}

export interface ExtractedInvoiceItem {
  purchase_date: string; // YYYY-MM-DD
  description: string;
  amount: number;
  installment_number: number;
  installment_total: number;
  is_credit_or_payment?: boolean;
}
