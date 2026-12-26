import api from './client';

/**
 * 079 WP-18: the purchasing lifecycle the API already had, and the read paths this branch added.
 *
 * Money and quantities arrive as decimal strings (the server converts its BigInt columns at the response boundary, #857), so
 * every `*_minor` and `*_milli` here is a string: a screen formats them, and nothing does arithmetic on them in the browser.
 */
export type RequestStatus = 'draft' | 'submitted' | 'converted' | 'cancelled';
export type OrderStatus = 'draft' | 'approved' | 'committed';

export interface RequestRow {
  id: string;
  reference: string;
  status: RequestStatus;
  currency: string;
  needed_by: string | null;
  note: string | null;
  submitted_at: string | null;
  awarded_quote_id: string | null;
  created_at: string;
}

export interface RequestLine {
  id: string;
  line_number: number;
  catalog_item_id: string | null;
  description: string;
  quantity_milli: string;
  unit: string;
}

export interface QuoteLine {
  request_line_id: string;
  quantity_milli: string;
  unit: string;
  unit_price_minor: string;
}

export interface Quote {
  id: string;
  book_id: string;
  supplier_ref: string;
  supplier_name: string;
  currency: string;
  freight_minor: string;
  discount_minor: string;
  status: string;
  received_on: string;
  valid_until: string | null;
  note: string | null;
  lines: QuoteLine[];
}

export interface RequestDetail extends RequestRow {
  lines: RequestLine[];
  quotes: Quote[];
}

export interface RankedQuote {
  id: string;
  supplier_name: string;
  currency: string;
  subtotal_minor: string;
  total_minor: string;
  rank: number;
}

export interface OrderRow {
  id: string;
  request_id: string | null;
  book_id: string;
  supplier_ref: string;
  supplier_name: string;
  currency: string;
  status: OrderStatus;
  current_revision_no: number;
  approved_revision_no: number | null;
  committed_at: string | null;
  created_at: string;
  updated_at: string;
  revisions: Array<{ revision_no: number; total_minor: string }>;
}

export interface RevisionLine {
  id: string;
  line_number: number;
  catalog_item_id: string | null;
  description: string;
  quantity_milli: string;
  unit: string;
  unit_price_minor: string;
  line_total_minor: string;
}

export interface Revision {
  id: string;
  revision_no: number;
  currency: string;
  subtotal_minor: string;
  freight_minor: string;
  discount_minor: string;
  total_minor: string;
  change_note: string | null;
  created_at: string;
  lines: RevisionLine[];
}

export interface Approval {
  id: string;
  revision_id: string;
  revision_no: number;
  decision: 'approved' | 'rejected';
  decided_by: string;
  decided_at: string;
  note: string | null;
}

export interface OrderDetail extends Omit<OrderRow, 'revisions'> {
  revisions: Revision[];
  approvals: Approval[];
}

export const listRequests = async (status?: string) =>
  (await api.get<RequestRow[]>('/procurement/requests', { cache: false, params: status ? { status } : undefined })).data;

export const getRequest = async (id: string) => (await api.get<RequestDetail>(`/procurement/requests/${id}`, { cache: false })).data;

export const createRequest = async (input: {
  currency: string;
  needed_by?: string | null;
  note?: string | null;
  lines: Array<{ description: string; quantity_milli: string; unit: string }>;
}) => (await api.post<RequestRow>('/procurement/requests', input)).data;

export const submitRequest = async (id: string) => (await api.post<{ id: string; status: RequestStatus }>(`/procurement/requests/${id}/submit`)).data;

export const cancelRequest = async (id: string) => (await api.post<{ id: string; status: RequestStatus }>(`/procurement/requests/${id}/cancel`)).data;

export const recordQuote = async (id: string, input: {
  book_id: string;
  supplier_ref: string;
  supplier_name: string;
  currency: string;
  received_on: string;
  valid_until?: string | null;
  freight_minor: string;
  discount_minor: string;
  note?: string | null;
  lines: Array<{ request_line_id: string; quantity_milli: string; unit_price_minor: string; unit?: string }>;
}) => (await api.post<{ id: string }>(`/procurement/requests/${id}/quotes`, input)).data;

export const compareQuotes = async (id: string) =>
  (await api.get<RankedQuote[]>(`/procurement/requests/${id}/quotes/comparison`, { cache: false })).data;

export const createOrder = async (id: string, quote_id: string) =>
  (await api.post<{ id: string; revision_no: number; total_minor: string }>(`/procurement/requests/${id}/order`, { quote_id })).data;

export const listOrders = async (status?: string) =>
  (await api.get<OrderRow[]>('/procurement/orders', { cache: false, params: status ? { status } : undefined })).data;

export const getOrder = async (id: string) => (await api.get<OrderDetail>(`/procurement/orders/${id}`, { cache: false })).data;

export const approveRevision = async (id: string, revision_no: number, decision: 'approved' | 'rejected', note?: string | null) =>
  (await api.post<{ id: string; status: OrderStatus; approved_revision_no: number | null }>(`/procurement/orders/${id}/approval`, { revision_no, decision, note })).data;

export const commitOrder = async (id: string) => (await api.post<{ id: string; status: OrderStatus }>(`/procurement/orders/${id}/commit`)).data;
