/**
 * Shelf-side inventory (Phase 13): the parts worth getting right.
 *
 * Pure, no imports, so they can be tested directly.
 *
 * Every rule here that decides whether something may be SAVED mirrors a rule
 * the backend enforces itself, and the backend stays the authority: these exist
 * so the pharmacist sees the problem next to the field before they press the
 * button, not instead of the server checking. Where the two could drift, the
 * backend method is named so the next person can compare them.
 */

const EPSILON = 0.0005;

/** Product types that must carry a lot number and an expiry (DrugInventoryService::MEDICINE_TYPES). */
export const MEDICINE_TYPES = ['Drug', 'Vaccine'];

export function isMedicine(productType) {
  return MEDICINE_TYPES.includes(productType);
}

const pad = (n) => String(n).padStart(2, '0');

export function isoDate(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** A real calendar date in YYYY-MM-DD, not just the right shape (no 2026-02-30). */
export function isValidDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

/** A quantity typed on the NumPad: a number, or null when empty or not numeric. */
export function toQuantity(raw) {
  if (raw === '' || raw === null || raw === undefined) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : null;
}

/**
 * The server answers a 422 with per-field errors (`errors: {field: message}`);
 * the first one is the line worth showing. Null when there are none.
 */
export function firstServerError(e) {
  const errs = e?.serverErrors;
  if (!errs || typeof errs !== 'object') return null;
  const first = Object.values(errs).find((v) => typeof v === 'string');
  return first || null;
}

/* ================================================================ GS1 */

/**
 * Read a GS1 barcode off a medicine pack.
 *
 * Most pharmaceutical packs carry a GS1 DataMatrix (or GS1-128) holding the
 * product number, the expiry and the lot in one code. Reading all three from a
 * single scan is the point of scan-driven receiving: the lot number and expiry
 * are exactly the two fields people mistype from a crumpled box.
 *
 * Handles both encodings a scanner hands over:
 *   raw         ]d2 01 09501101530003 17 270531 10 ABC123 <GS> 21 XYZ
 *   bracketed   (01)09501101530003(17)270531(10)ABC123
 *
 * Only the application identifiers that matter here are kept:
 *   01 GTIN (14, fixed)  17 expiry YYMMDD (6, fixed)  11 production date (6)
 *   10 lot (variable)    21 serial (variable)
 *
 * Returns null when the code is not GS1 at all -- then it is a plain lot
 * number or a plain product barcode, and the caller treats it as such.
 */
const GS = '\u001d';
const FIXED = { '01': 14, '02': 14, '11': 6, '13': 6, '15': 6, '16': 6, '17': 6, '20': 2 };
const VARIABLE = { '10': 20, '21': 20, '22': 20, '240': 30, '241': 30, '30': 8, '37': 8 };

export function parseGs1(input) {
  if (typeof input !== 'string') return null;
  let code = input.trim();
  if (!code) return null;

  // Bracketed human-readable form.
  if (code.startsWith('(')) {
    const out = {};
    const re = /\((\d{2,4})\)([^(]*)/g;
    let m;
    let any = false;
    while ((m = re.exec(code)) !== null) {
      any = true;
      out[m[1]] = m[2].trim();
    }
    return any ? shapeGs1(out) : null;
  }

  // Symbology identifiers a scanner may prefix: ]d2 DataMatrix, ]C1 GS1-128, ]Q3 QR.
  let symbology = false;
  const prefix = code.match(/^\](d2|C1|Q3|e0)/);
  if (prefix) {
    code = code.slice(prefix[0].length);
    symbology = true;
  }
  if (code.startsWith(GS)) code = code.slice(1);

  // Without a symbology prefix, only treat it as GS1 if it starts like one
  // (a GTIN) -- otherwise "10ABC" typed as a lot number would be misread.
  if (!symbology && !/^(01|02)\d{14}/.test(code)) return null;

  const out = {};
  let i = 0;
  while (i < code.length) {
    const ai2 = code.slice(i, i + 2);
    const ai3 = code.slice(i, i + 3);

    if (FIXED[ai2] !== undefined) {
      const len = FIXED[ai2];
      const value = code.slice(i + 2, i + 2 + len);
      if (value.length < len) return null;
      out[ai2] = value;
      i += 2 + len;
      if (code[i] === GS) i += 1;
      continue;
    }

    const ai = VARIABLE[ai3] !== undefined ? ai3 : VARIABLE[ai2] !== undefined ? ai2 : null;
    if (!ai) return Object.keys(out).length ? shapeGs1(out) : null;

    const start = i + ai.length;
    let end = code.indexOf(GS, start);
    if (end === -1) end = code.length;
    out[ai] = code.slice(start, Math.min(end, start + VARIABLE[ai]));
    i = end + (code[end] === GS ? 1 : 0);
  }

  return Object.keys(out).length ? shapeGs1(out) : null;
}

function gs1Date(yymmdd) {
  if (!/^\d{6}$/.test(yymmdd || '')) return null;
  const yy = Number(yymmdd.slice(0, 2));
  const mm = Number(yymmdd.slice(2, 4));
  let dd = Number(yymmdd.slice(4, 6));
  // GS1 general specifications: a year 51 or more years in the past is next
  // century. Medicines are not stocked for fifty years, so 2000 + yy is right
  // for anything a pharmacy will scan this century.
  const year = 2000 + yy;
  if (mm < 1 || mm > 12) return null;
  // Day 00 means "the last day of that month".
  if (dd === 0) dd = new Date(year, mm, 0).getDate();
  const value = `${year}-${pad(mm)}-${pad(dd)}`;
  return isValidDate(value) ? value : null;
}

function shapeGs1(ai) {
  return {
    gtin: ai['01'] || ai['02'] || null,
    expires_date: gs1Date(ai['17']),
    production_date: gs1Date(ai['11']),
    lot_number: ai['10'] ? ai['10'].trim() : null,
    serial: ai['21'] ? ai['21'].trim() : null,
  };
}

/**
 * The product-barcode forms to try against the catalog's `drugs.barcode`.
 * A GTIN-14 that starts with 0 is the EAN-13 printed on the box with a leading
 * zero, and the catalog usually stores the EAN-13.
 */
export function barcodeCandidates(gtin) {
  if (!gtin) return [];
  const list = [gtin];
  if (gtin.length === 14 && gtin.startsWith('0')) list.push(gtin.slice(1));
  if (gtin.length === 14 && gtin.startsWith('00')) list.push(gtin.slice(2));
  return [...new Set(list)];
}

/* ========================================================= 13.1 receiving */

/**
 * What would stop this receipt being saved. Mirrors
 * DrugInventoryService::receiveStock() -- the server still checks it all.
 *
 * @param {Object} form   { drug_id, warehouse_id, lot_number, expires_date, quantity, received_date, unit_cost }
 * @param {Object} [drug] the chosen drug: { product_type, is_active, allow_inventory }
 * @param {string} [today] YYYY-MM-DD, injectable for tests
 * @returns {Object<string,string>} field => message; empty when it can be sent
 */
export function receiveErrors(form, drug, today = isoDate(new Date())) {
  const errors = {};
  if (!form.drug_id || !drug) {
    errors.drug_id = 'Choose the medicine being received.';
    return errors;
  }
  if (drug.is_active === false || drug.is_active === 0) errors.drug_id = 'This drug is inactive.';
  if (drug.allow_inventory === false || drug.allow_inventory === 0) errors.drug_id = 'Inventory tracking is turned off for this drug.';

  const medicine = isMedicine(drug.product_type);
  const lot = String(form.lot_number || '').trim();
  if (!lot && medicine) errors.lot_number = 'Lot / batch number is required.';

  if (!form.warehouse_id) errors.warehouse_id = 'Choose where it is being put away.';

  const qty = toQuantity(form.quantity);
  if (qty === null || qty <= 0) errors.quantity = 'Enter a quantity greater than zero.';

  const exp = String(form.expires_date || '').trim();
  if (!exp && medicine) errors.expires_date = 'Expiry date is required.';
  else if (exp && !isValidDate(exp)) errors.expires_date = 'Enter the expiry as YYYY-MM-DD.';
  else if (exp && exp <= today) errors.expires_date = 'This stock is already expired. Do not put it on the shelf.';

  const received = String(form.received_date || '').trim() || today;
  if (!isValidDate(received)) errors.received_date = 'Enter a valid received date.';
  else if (received > today) errors.received_date = 'Received date cannot be in the future.';

  if (form.unit_cost !== '' && form.unit_cost !== null && form.unit_cost !== undefined) {
    const cost = Number(form.unit_cost);
    if (!Number.isFinite(cost)) errors.unit_cost = 'Enter the cost as a number.';
    else if (cost < 0) errors.unit_cost = 'Cost cannot be negative.';
  }

  return errors;
}

/** The body for POST /drug-inventory/receive: empty strings left out, numbers as numbers. */
export function receiveBody(form) {
  const body = {
    drug_id: Number(form.drug_id),
    warehouse_id: Number(form.warehouse_id),
    lot_number: String(form.lot_number || '').trim(),
    expires_date: String(form.expires_date || '').trim() || null,
    quantity: toQuantity(form.quantity),
    quantity_in: 'unit',
  };
  if (form.received_date) body.received_date = form.received_date;
  if (form.supplier_id) body.supplier_id = Number(form.supplier_id);
  if (String(form.invoice_number || '').trim()) body.invoice_number = String(form.invoice_number).trim();
  if (form.unit_cost !== '' && form.unit_cost !== null && form.unit_cost !== undefined) body.unit_cost = Number(form.unit_cost);
  if (String(form.notes || '').trim()) body.notes = String(form.notes).trim();
  return body;
}

/* ============================================================ 13.3 counts */

/**
 * The state of one count line as the counter types. Mirrors
 * StockCountService::normalizeLine().
 *
 * @param {number} system      the frozen system quantity
 * @param {Object} entry       { counted: string, reason: string, notes: string }
 * @param {Array}  reasons     options.reasons: [{value, label, gain, loss}]
 * @param {boolean} submitting a draft save does not need reasons yet; a submit does
 */
export function countLine(system, entry = {}, reasons = [], submitting = false) {
  const counted = toQuantity(entry.counted);
  const invalid = entry.counted !== '' && entry.counted !== undefined && entry.counted !== null
    && (counted === null || counted < 0);
  const difference = counted !== null && !invalid ? Math.round((counted - Number(system)) * 1000) / 1000 : null;
  const hasDifference = difference !== null && Math.abs(difference) > EPSILON;
  const direction = !hasDifference ? 'none' : difference > 0 ? 'gain' : 'loss';
  const allowed = reasons.filter((r) => (direction === 'gain' ? r.gain : direction === 'loss' ? r.loss : false));

  let error = null;
  if (invalid) error = 'Enter 0 or more.';
  else if (submitting && counted === null) error = 'Enter the quantity counted (0 if none).';
  else if (hasDifference) {
    const reason = reasons.find((r) => r.value === entry.reason);
    if (!entry.reason || !reason) {
      if (submitting) error = 'Give a reason for the difference.';
    } else if (direction === 'gain' && !reason.gain) {
      error = 'More was counted than on file. Choose a reason for a gain.';
    } else if (direction === 'loss' && !reason.loss) {
      error = 'Less was counted than on file. Choose a reason for a loss.';
    } else if (entry.reason === 'other' && !String(entry.notes || '').trim() && submitting) {
      error = 'Explain the difference.';
    }
  }

  return {
    counted: invalid ? null : counted,
    difference,
    direction,
    needsReason: hasDifference,
    allowedReasons: allowed,
    error,
  };
}

/** Progress over the whole sheet, for the header and the Submit button. */
export function countProgress(items = [], entries = {}, reasons = [], submitting = false) {
  let counted = 0;
  let differences = 0;
  let problems = 0;
  for (const item of items) {
    const entry = entries[item.id] ?? fromServer(item);
    const line = countLine(item.system_quantity, entry, reasons, submitting);
    if (line.counted !== null) counted += 1;
    if (line.needsReason) differences += 1;
    if (line.error) problems += 1;
  }
  return { total: items.length, counted, remaining: items.length - counted, differences, problems };
}

/** What the server already has for a line, in the shape the editor uses. */
export function fromServer(item) {
  return {
    counted: item.counted_quantity === null || item.counted_quantity === undefined ? '' : String(item.counted_quantity),
    reason: item.reason || '',
    notes: item.notes || '',
  };
}

/**
 * The body for PUT /stock-counts.
 *
 * Sheet lines: only the ones the counter touched are sent. Re-sending an
 * untouched line would restamp `counted_by` with whoever pressed Save, which is
 * not who counted it.
 *
 * Found-stock lines ("added"): ALL of them are sent, every time. The server
 * deletes a count's added lines and re-inserts whatever `added` holds
 * (StockCountService::saveCounts), so leaving them out would silently erase
 * found stock someone recorded on the desktop. Existing ones go back with any
 * edit applied; new ones the counter found on this tablet follow.
 *
 * @param {Array} items     the count's lines from the server (sheet and added)
 * @param {Object} entries  item id => { counted, reason, notes }
 * @param {Array} found     new found-stock lines: { drug_id, lot_number, expires_date, counted, reason, notes }
 */
export function countSaveBody(countId, items = [], entries = {}, submit = false, found = []) {
  const sheet = items.filter((item) => !item.is_added);
  const added = items.filter((item) => item.is_added);

  const touched = sheet
    .filter((item) => entries[item.id] !== undefined)
    .map((item) => {
      const e = entries[item.id];
      return {
        id: item.id,
        counted_quantity: e.counted === '' ? '' : toQuantity(e.counted),
        reason: e.reason || '',
        notes: String(e.notes || '').trim(),
      };
    });

  const keepAdded = added.map((item) => {
    const e = entries[item.id] ?? fromServer(item);
    return {
      drug_id: item.drug_id,
      lot_number: item.lot_number,
      expires_date: item.expires_date ? String(item.expires_date).slice(0, 10) : '',
      counted_quantity: e.counted === '' ? '' : toQuantity(e.counted),
      reason: e.reason || '',
      notes: String(e.notes || '').trim(),
    };
  });

  const newAdded = found.map((f) => ({
    drug_id: Number(f.drug_id),
    lot_number: String(f.lot_number || '').trim(),
    expires_date: String(f.expires_date || '').trim(),
    counted_quantity: f.counted === '' ? '' : toQuantity(f.counted),
    reason: f.reason || '',
    notes: String(f.notes || '').trim(),
  }));

  return { id: countId, items: touched, added: [...keepAdded, ...newAdded], submit: Boolean(submit) };
}

/**
 * What would stop a found-stock line being saved. Mirrors the `added` checks
 * in StockCountService::saveCounts(): a lot number and expiry for medicines,
 * a quantity above zero, and a reason that fits a gain ("found", usually).
 */
export function foundLineErrors(line, drug, reasons = [], items = []) {
  const errors = {};
  if (!line.drug_id || !drug) {
    errors.drug_id = 'Choose the item found.';
    return errors;
  }
  const medicine = isMedicine(drug.product_type);
  const lot = String(line.lot_number || '').trim();
  if (!lot && medicine) errors.lot_number = 'Enter the lot / batch number on the pack.';
  if (lot && items.some((i) => Number(i.drug_id) === Number(line.drug_id) && String(i.lot_number).toLowerCase() === lot.toLowerCase())) {
    errors.lot_number = 'This lot is already on the count sheet. Enter it there.';
  }
  const exp = String(line.expires_date || '').trim();
  if (!exp && medicine) errors.expires_date = 'Enter the expiry date on the pack.';
  else if (exp && !isValidDate(exp)) errors.expires_date = 'Enter the expiry as YYYY-MM-DD.';
  const qty = toQuantity(line.counted);
  if (qty === null || qty <= 0) errors.counted = 'Enter how much was found.';
  const reason = reasons.find((r) => r.value === line.reason);
  if (!reason || !reason.gain) errors.reason = 'Choose a reason for stock found.';
  else if (line.reason === 'other' && !String(line.notes || '').trim()) errors.notes = 'Explain where it came from.';
  return errors;
}

/* ========================================================= 13.2 transfers */

/**
 * The receiving side of a transfer. Every sent lot defaults to "arrived in
 * full"; a lower figure needs a short reason. Mirrors StockTransferService::receive().
 *
 * @param {Array} lots      the transfer's sent lots (flattened from items[].lots)
 * @param {Object} entries  lot id => { received: string, reason, notes }
 */
export function transferReceive(lots = [], entries = {}) {
  const errors = {};
  const body = [];
  let shortLines = 0;

  for (const lot of lots) {
    const e = entries[lot.id] || {};
    const sent = Number(lot.quantity_sent);
    const received = e.received === '' || e.received === undefined ? sent : toQuantity(e.received);

    if (received === null || received < 0) {
      errors[lot.id] = 'Enter 0 or more.';
      continue;
    }
    if (received > sent + EPSILON) {
      errors[lot.id] = `More than the ${sent} sent.`;
      continue;
    }

    const short = Math.round((sent - received) * 1000) / 1000;
    if (short > EPSILON) {
      shortLines += 1;
      if (!e.reason) errors[lot.id] = 'Say why it did not all arrive.';
      else if (e.reason === 'other' && !String(e.notes || '').trim()) errors[lot.id] = 'Explain what happened.';
      body.push({ id: lot.id, quantity_received: received, short_reason: e.reason || '', short_notes: String(e.notes || '').trim() });
    }
    // A lot left out of the body arrived in full, by the server's own rule.
  }

  return { ok: Object.keys(errors).length === 0, errors, lots: body, shortLines };
}

/** Every lot that actually left the source, across all lines of a transfer. */
export function sentLots(transfer) {
  return (transfer?.items || []).flatMap((item) =>
    (item.lots || []).map((lot) => ({ ...lot, drug_name: item.drug_name, unit_name: item.unit_name }))
  );
}

/**
 * The lines of a new transfer the pharmacist is building. A line names a drug
 * and a quantity, and optionally a lot; without a lot the sender picks FEFO.
 */
export function transferLineErrors(lines = [], { fromId, toId } = {}) {
  const errors = {};
  if (!fromId) errors.from = 'Choose where the stock comes from.';
  if (!toId) errors.to = 'Choose where the stock goes.';
  else if (fromId && String(fromId) === String(toId)) errors.to = 'Choose a different location from the one it comes from.';
  if (!lines.length) errors.items = 'Add at least one item.';
  lines.forEach((line, i) => {
    const qty = toQuantity(line.quantity);
    if (!line.drug_id) errors[`items.${i}`] = 'Choose an item.';
    else if (qty === null || qty <= 0) errors[`items.${i}`] = 'Enter a quantity greater than zero.';
    else if (line.available !== undefined && line.available !== null && qty > Number(line.available) + EPSILON) {
      errors[`items.${i}`] = `Only ${line.available} available at the source.`;
    }
  });
  return errors;
}

/* ===================================================== 13.4 / 13.5 */

/** Near-expiry urgency, using the server's own bucket when it sent one. */
export function expiryTone(lot) {
  if (lot?.urgency) return lot.urgency;
  const days = Number(lot?.days_until_expiry);
  if (!Number.isFinite(days)) return 'warning';
  if (days < 0) return 'expired';
  if (days <= 30) return 'critical';
  return 'warning';
}

export function expiryLabel(days) {
  const d = Number(days);
  if (!Number.isFinite(d) || d >= 999) return 'no expiry';
  if (d < 0) return `expired ${Math.abs(d)}d ago`;
  if (d === 0) return 'expires today';
  return `${d}d left`;
}

/**
 * Releasing a lot that is already EXPIRED is refused here outright. The
 * backend only asks for a reason; but an expired lot back on the shelf is the
 * exact failure the quarantine exists to prevent, so the tablet does not offer
 * the button. (A near-expiry lot may be released with a reason, e.g. a
 * manufacturer extension letter.)
 */
export function canRelease(lot) {
  if (!lot) return false;
  return expiryTone(lot) !== 'expired';
}

export const RECALL_STATUSES = {
  active: 'Active',
  quarantined: 'Stock quarantined',
  returned_to_supplier: 'Returned to supplier',
  closed: 'Closed',
};

/**
 * Where a recall may go next from the tablet. Forward only: re-opening a
 * closed recall, or putting a returned one back to active, is a correction that
 * belongs on the desktop with the recall's full history in front of you.
 */
export function nextRecallStatuses(status) {
  switch (status) {
    case 'active':
      return ['quarantined', 'returned_to_supplier', 'closed'];
    case 'quarantined':
      return ['returned_to_supplier', 'closed'];
    case 'returned_to_supplier':
      return ['closed'];
    default:
      return [];
  }
}

/** Closing a recall is the one recall move that needs a note on the tablet. */
export function recallNeedsNote(nextStatus) {
  return nextStatus === 'closed';
}
