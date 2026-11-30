import { apiRequest } from './client';

/**
 * Drug catalog, lots, warehouse stock, and -- from Phase 13 -- the stock work a
 * pharmacist does standing at the shelf.
 *
 * What the pharmacist role may WRITE here was decided in Phase 13 and lives in
 * the backend, not in this file (backend/config/role_access.php and the
 * StockCount/StockTransfer role constants):
 *
 *   allowed   receive a delivery, start and enter a stock count, make / send /
 *             receive a transfer, run and release the near-expiry quarantine,
 *             move a batch recall along
 *   refused   destroying stock (admin only -- the destroyed log is read-only
 *             here), approving a count (admin or accountant, never the counter),
 *             editing the drug catalog, the instant /drug-inventory/transfer
 *
 * The refused ones are not called from this app at all. If someone adds one,
 * the server answers 403, which is the intended answer.
 */
export const InventoryService = {
  drugs(filters = {}) {
    return apiRequest('/drug-inventory', { query: filters });
  },

  catalog(filters = {}) {
    return apiRequest('/drug-inventory/catalog', { query: filters });
  },

  drug(drugId) {
    return apiRequest('/drug-inventory/drug', { query: { id: drugId } });
  },

  /** Warehouses, drugs, suppliers and the destruction/storage vocabularies. */
  options() {
    return apiRequest('/drug-inventory/options');
  },

  warehouses() {
    return apiRequest('/warehouses');
  },

  warehouseOptions() {
    return apiRequest('/warehouses/options');
  },

  /** Lots with quantity on hand, per location. The lot picker's source. */
  stock(filters = {}) {
    return apiRequest('/warehouses/stock', { query: filters });
  },

  /* ------------------------------------------------------- 13.1 receiving */

  /**
   * POST /drug-inventory/receive -- one lot of one drug into one location.
   * Adds to the lot if it is already on file there (same drug, lot number and
   * location), and writes the receipt and a `received` ledger row either way.
   */
  receive(body) {
    return apiRequest('/drug-inventory/receive', { method: 'POST', body });
  },

  /* --------------------------------------------------- 13.4 quarantine */

  /** Lots locked for being within the near-expiry window, plus expired ones. Not dispensable. */
  quarantine(filters = {}) {
    return apiRequest('/drug-inventory/quarantine', { query: filters });
  },

  /** Run the near-expiry sweep now instead of waiting for the nightly one. */
  quarantineScan(thresholdDays) {
    return apiRequest('/drug-inventory/quarantine/scan', {
      method: 'POST',
      body: thresholdDays ? { threshold_days: thresholdDays } : {},
    });
  },

  /** Release one lot. The backend refuses without a documented reason. */
  quarantineRelease(lotId, reason) {
    return apiRequest('/drug-inventory/quarantine/release', {
      method: 'POST',
      body: { lot_id: lotId, reason },
    });
  },

  quarantineLogs() {
    return apiRequest('/drug-inventory/quarantine/logs');
  },

  /* ------------------------------------------------------ 13.5 recalls */

  /** Batch/lot recalls. A recalled lot is never dispensable. */
  recalls(filters = {}) {
    return apiRequest('/drug-inventory/recalls', { query: filters });
  },

  recallDetail(recallId) {
    return apiRequest('/drug-inventory/recalls/detail', { query: { id: recallId } });
  },

  /** active | quarantined | returned_to_supplier | closed */
  recallStatus(recallId, status, notes) {
    return apiRequest('/drug-inventory/recalls/status', {
      method: 'POST',
      body: { id: recallId, status, notes: notes || null },
    });
  },

  /* --------------------------------------------------- 13.6 destruction */

  /** Read only on the tablet. Recording a destruction stays with admin. */
  destroyed(filters = {}) {
    return apiRequest('/drug-inventory/destroyed', { query: filters });
  },
};

/**
 * 13.3 -- Stock counts (schema 231_stock_counts).
 *
 * Starting a count freezes the system quantity of every lot on the sheet; the
 * counter enters what is on the shelf, gives a reason for every difference and
 * submits. Someone else -- an admin or the accountant -- approves, and only
 * then does stock change. The tablet never approves.
 */
export const StockCountService = {
  list(filters = {}) {
    return apiRequest('/stock-counts', { query: filters });
  },

  detail(id) {
    return apiRequest('/stock-counts/detail', { query: { id } });
  },

  /** Locations (with any open count), items, reasons, and can_count / can_approve. */
  options() {
    return apiRequest('/stock-counts/options');
  },

  /** { warehouse_id, count_type: 'full'|'partial', drug_ids?, notes? } */
  start(body) {
    return apiRequest('/stock-counts', { method: 'POST', body });
  },

  /** { id, items: [{id, counted_quantity, reason, notes}], added: [...], notes, submit } */
  save(body) {
    return apiRequest('/stock-counts', { method: 'PUT', body });
  },

  cancel(id, reason) {
    return apiRequest('/stock-counts/cancel', { method: 'POST', body: { id, reason } });
  },
};

/**
 * 13.2 -- Stock transfers between locations.
 *
 * Deliberately the /stock-transfers workflow and not the instant
 * /drug-inventory/transfer: a transfer is sent by one location and received by
 * the other, so stock is "in transit" in between and a shortfall on arrival is
 * recorded with a reason instead of vanishing.
 */
export const TransferService = {
  list(filters = {}) {
    return apiRequest('/stock-transfers', { query: filters });
  },

  detail(id) {
    return apiRequest('/stock-transfers/detail', { query: { id } });
  },

  /** Locations, items, every lot with stock, short reasons, can_create. */
  options() {
    return apiRequest('/stock-transfers/options');
  },

  /** action: 'draft' | 'request' | 'send' */
  create(body) {
    return apiRequest('/stock-transfers', { method: 'POST', body });
  },

  send(id, body = {}) {
    return apiRequest('/stock-transfers/send', { method: 'POST', body: { id, ...body } });
  },

  /** lots: [{id, quantity_received, short_reason?, short_notes?}]; a lot left out arrived in full. */
  receive(id, body = {}) {
    return apiRequest('/stock-transfers/receive', { method: 'POST', body: { id, ...body } });
  },

  cancel(id, reason) {
    return apiRequest('/stock-transfers/cancel', { method: 'POST', body: { id, reason } });
  },
};
