import React, { useState } from 'react';
import { View, Text, ScrollView, StyleSheet } from 'react-native';
import ScanButton from '../../components/ScanButton';
import NumPad from '../../components/NumPad';
import { Field, Notice, PrimaryButton, SecondaryButton } from '../../components/Form';
import { Choice, SearchPick, Loading, Failed, SectionTitle } from '../../components/InventoryBits';
import { useInventoryOptions, useTransferOptions, useReceiveStock } from '../../query/inventoryQueries';
import { ScanService } from '../../api/scan';
import { SEVERITY } from '../../api/scanVerdict';
import { parseGs1, barcodeCandidates, receiveErrors, receiveBody, isMedicine, isoDate, firstServerError } from '../../api/inventoryViews';
import { THEME } from '../../constants/theme';

/**
 * 13.1 -- Scan-driven goods receipt.
 *
 * One receipt is one lot of one medicine into one location. A delivery is
 * usually several, so after a save the location, supplier and invoice number
 * stay filled and only the pack details clear: the next box from the same
 * delivery is one scan and a quantity away.
 *
 * There is a confirm step before saving. Receiving adds stock that dispensing
 * will hand out, so the summary shows exactly what will land on which shelf
 * before it does -- and a duplicate tap cannot receive the box twice, because
 * the button is busy until the server answers and writes are never retried.
 */

const blank = (keep = {}) => ({
  drug_id: null,
  warehouse_id: keep.warehouse_id ?? null,
  lot_number: '',
  expires_date: '',
  quantity: '',
  received_date: '',
  supplier_id: keep.supplier_id ?? null,
  invoice_number: keep.invoice_number ?? '',
  unit_cost: '',
  notes: '',
});

export default function ReceivePanel() {
  const options = useInventoryOptions();
  const items = useTransferOptions(); // active, stock-tracked drugs with product_type and unit
  const receive = useReceiveStock();

  const [form, setForm] = useState(blank());
  const [confirming, setConfirming] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [done, setDone] = useState(null);
  const [scanNote, setScanNote] = useState(null);

  if (options.isLoading || items.isLoading) return <Loading />;
  if (options.isError) return <Failed error={options.error} />;
  if (items.isError) return <Failed error={items.error} />;

  const drugs = items.data?.drugs || [];
  const warehouses = options.data?.warehouses || [];
  const suppliers = options.data?.suppliers || [];
  const drug = drugs.find((d) => String(d.id) === String(form.drug_id)) || null;
  const today = isoDate(new Date());
  const errors = receiveErrors(form, drug, today);
  const valid = Object.keys(errors).length === 0;
  const set = (patch) => {
    setDone(null);
    setForm((f) => ({ ...f, ...patch }));
  };

  /**
   * Resolve a scanned code into form fields. Returns a verdict for ScanButton.
   * The server is asked which catalog item the product barcode belongs to; the
   * tablet never guesses a medicine from a number on its own.
   */
  const resolveScan = async (code) => {
    const gs1 = parseGs1(code);
    const patch = {};

    if (gs1) {
      if (gs1.lot_number) patch.lot_number = gs1.lot_number;
      if (gs1.expires_date) patch.expires_date = gs1.expires_date;

      let match = null;
      for (const candidate of barcodeCandidates(gs1.gtin)) {
        const res = await ScanService.lot(candidate);
        if (res.ok && res.data?.found && res.data.drugs?.length) {
          match = res.data.drugs[0];
          break;
        }
      }
      if (match) patch.drug_id = match.id;
      set(patch);

      const read = [gs1.lot_number && `lot ${gs1.lot_number}`, gs1.expires_date && `expiry ${gs1.expires_date}`].filter(Boolean).join(', ');
      if (match) {
        setScanNote(null);
        return { severity: SEVERITY.OK, title: match.name, message: read ? `Read ${read}.` : 'Medicine found.' };
      }
      setScanNote(`The pack's product code ${gs1.gtin || ''} is not in the drug catalog. ${read ? `Filled ${read}; ` : ''}choose the medicine yourself.`);
      return {
        severity: SEVERITY.WARN,
        title: 'Product not in the catalog',
        message: `${read ? `Read ${read}. ` : ''}Choose the medicine by name. Ask for the barcode to be added to the catalog so the next scan finds it.`,
      };
    }

    // Not GS1: a plain product barcode or a lot number.
    const res = await ScanService.lot(code);
    if (res.ok && res.data?.found) {
      const first = res.data.drugs?.[0];
      if (first) patch.drug_id = first.id;
      if (res.data.matched === 'lot') {
        patch.lot_number = res.data.code;
        const lot = res.data.lots?.[0];
        if (lot?.expires_date) patch.expires_date = String(lot.expires_date).slice(0, 10);
      }
      set(patch);
      setScanNote(null);
      return {
        severity: SEVERITY.OK,
        title: first?.name || 'Found',
        message: res.data.matched === 'lot' ? `Existing lot ${res.data.code}: this receipt adds to it.` : 'Medicine found. Enter the lot and expiry from the pack.',
      };
    }
    if (!res.ok) {
      return { severity: SEVERITY.STOP, title: 'Could not check the code', message: res.message };
    }
    set({ lot_number: String(code).trim() });
    setScanNote('The code was not recognised, so it was put in as the lot number. Check it against the pack.');
    return {
      severity: SEVERITY.WARN,
      title: 'Not recognised',
      message: 'Nothing in the catalog matches. It has been entered as the lot number; choose the medicine by name.',
    };
  };

  const submit = async () => {
    try {
      const result = await receive.mutateAsync({ body: receiveBody(form) });
      setDone({ tone: 'success', title: 'Received', message: result.message || 'Stock received.' });
      setConfirming(false);
      setShowErrors(false);
      setScanNote(null);
      setForm(blank(form));
    } catch (e) {
      setConfirming(false);
      setShowErrors(true);
      setDone({ tone: 'error', title: 'Not received', message: firstServerError(e) || e.message });
    }
  };

  const err = (k) => (showErrors ? errors[k] : null);
  const warehouse = warehouses.find((w) => String(w.id) === String(form.warehouse_id));
  const supplier = suppliers.find((s) => String(s.id) === String(form.supplier_id));

  return (
    <ScrollView contentContainerStyle={styles.pad} keyboardShouldPersistTaps="handled">
      {done ? <Notice tone={done.tone} title={done.title} message={done.message} /> : null}

      <View style={styles.row}>
        <View style={styles.formCol}>
          <ScanButton kind="receive" onResolve={resolveScan} />
          {scanNote ? <View style={styles.gap}><Notice tone="warning" message={scanNote} /></View> : null}

          <SectionTitle>DELIVERY</SectionTitle>
          <Choice label="Put away at" options={warehouses} value={form.warehouse_id} onChange={(v) => set({ warehouse_id: v })} error={err('warehouse_id')} />
          <Choice label="Supplier" options={suppliers} value={form.supplier_id} onChange={(v) => set({ supplier_id: v })} allowNone noneLabel="Not listed" />
          <View style={styles.pair}>
            <View style={styles.half}>
              <Field label="Invoice / DR number" value={form.invoice_number} onChangeText={(v) => set({ invoice_number: v })} autoCapitalize="characters" />
            </View>
            <View style={styles.half}>
              <Field label="Received date" value={form.received_date} onChangeText={(v) => set({ received_date: v })} hint={`Blank means today (${today}).`} error={err('received_date')} keyboardType="numbers-and-punctuation" />
            </View>
          </View>

          <SectionTitle>THE PACK</SectionTitle>
          <SearchPick
            label="Medicine"
            items={drugs}
            value={form.drug_id}
            onChange={(v) => set({ drug_id: v })}
            error={err('drug_id')}
            describe={(d) => [d.product_type, d.unit_name].filter(Boolean).join(' · ')}
          />
          <View style={styles.pair}>
            <View style={styles.half}>
              <Field
                label={drug && !isMedicine(drug.product_type) ? 'Lot number (optional)' : 'Lot / batch number'}
                value={form.lot_number}
                onChangeText={(v) => set({ lot_number: v })}
                autoCapitalize="characters"
                error={err('lot_number')}
              />
            </View>
            <View style={styles.half}>
              <Field
                label="Expiry (YYYY-MM-DD)"
                value={form.expires_date}
                onChangeText={(v) => set({ expires_date: v })}
                error={form.expires_date ? errors.expires_date : err('expires_date')}
                keyboardType="numbers-and-punctuation"
              />
            </View>
          </View>
          <View style={styles.pair}>
            <View style={styles.half}>
              <Field label="Unit cost (optional)" value={form.unit_cost} onChangeText={(v) => set({ unit_cost: v })} keyboardType="decimal-pad" error={err('unit_cost')} />
            </View>
            <View style={styles.half}>
              <Field label="Notes (optional)" value={form.notes} onChangeText={(v) => set({ notes: v })} autoCapitalize="sentences" />
            </View>
          </View>
        </View>

        <View style={styles.padCol}>
          <NumPad
            label="Quantity received"
            value={String(form.quantity)}
            onChange={(v) => set({ quantity: v })}
            unit={drug?.unit_name || undefined}
          />
          {err('quantity') ? <Text style={styles.error}>{errors.quantity}</Text> : null}

          {!confirming ? (
            <PrimaryButton
              title="Review receipt"
              onPress={() => {
                setShowErrors(true);
                if (valid) setConfirming(true);
              }}
            />
          ) : (
            <View style={styles.confirm}>
              <Text style={styles.confirmTitle}>Receive this?</Text>
              <Text style={styles.confirmLine}>
                {form.quantity} {drug?.unit_name || ''} of {drug?.name}
              </Text>
              <Text style={styles.confirmMeta}>
                {form.lot_number ? `Lot ${form.lot_number}` : 'No lot'}
                {form.expires_date ? ` · expires ${form.expires_date}` : ''}
              </Text>
              <Text style={styles.confirmMeta}>
                Into {warehouse?.name}
                {supplier ? ` · from ${supplier.name}` : ''}
                {form.invoice_number ? ` · ${form.invoice_number}` : ''}
              </Text>
              <View style={styles.actions}>
                <View style={styles.action}>
                  <SecondaryButton title="Back" onPress={() => setConfirming(false)} disabled={receive.isPending} />
                </View>
                <View style={styles.action}>
                  <PrimaryButton title="Receive" onPress={submit} busy={receive.isPending} />
                </View>
              </View>
            </View>
          )}
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  pad: { padding: THEME.spacing.lg, paddingBottom: THEME.spacing.xxxl },
  row: { flexDirection: 'row', gap: THEME.spacing.lg, flexWrap: 'wrap' },
  formCol: { flex: 2, minWidth: 380 },
  padCol: { flex: 1, minWidth: 300 },
  pair: { flexDirection: 'row', gap: THEME.spacing.md },
  half: { flex: 1 },
  gap: { marginTop: THEME.spacing.md },
  error: { ...THEME.type.small, color: THEME.colors.error, marginHorizontal: THEME.spacing.md, marginBottom: THEME.spacing.sm },
  confirm: {
    padding: THEME.spacing.lg,
    borderRadius: THEME.radius.lg,
    borderWidth: 2,
    borderColor: THEME.colors.brandBlue,
    backgroundColor: THEME.colors.cardBg,
  },
  confirmTitle: { ...THEME.type.subheading, color: THEME.colors.textTitle },
  confirmLine: { ...THEME.type.bodyStrong, color: THEME.colors.textValue, marginTop: THEME.spacing.sm },
  confirmMeta: { ...THEME.type.small, color: THEME.colors.textLabel, marginTop: 2 },
  actions: { flexDirection: 'row', marginTop: THEME.spacing.lg },
  action: { flex: 1, marginHorizontal: THEME.spacing.xs },
});
