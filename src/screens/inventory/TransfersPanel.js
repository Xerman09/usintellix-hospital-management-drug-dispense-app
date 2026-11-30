import React, { useMemo, useState } from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet } from 'react-native';
import SplitView from '../../components/SplitView';
import DataTable from '../../components/DataTable';
import Badge from '../../components/Badge';
import ReasonPrompt from '../../components/ReasonPrompt';
import { Field, Notice, PrimaryButton, SecondaryButton } from '../../components/Form';
import { Choice, SearchPick, Loading, Failed, Fact, SectionTitle } from '../../components/InventoryBits';
import {
  useTransfers, useTransfer, useTransferOptions,
  useCreateTransfer, useSendTransfer, useReceiveTransfer, useCancelTransfer,
} from '../../query/inventoryQueries';
import { sentLots, transferReceive, transferLineErrors, toQuantity, firstServerError } from '../../api/inventoryViews';
import { THEME } from '../../constants/theme';

/**
 * 13.2 -- Stock transfers between locations.
 *
 * The send/receive workflow, not an instant move: the sending location sends,
 * the stock is in transit, and the receiving location confirms what actually
 * arrived. A shortfall needs a reason, so a box that went missing between the
 * store room and the counter is a recorded loss and not a number that quietly
 * stopped adding up.
 */

const VIEWS = [
  { value: 'open', label: 'To send' },
  { value: 'in_transit', label: 'In transit' },
  { value: 'received', label: 'Received' },
  { value: 'all', label: 'All' },
];

const STATUS = {
  draft: { token: THEME.status.closed, text: 'DRAFT' },
  requested: { token: THEME.status.pending, text: 'REQUESTED' },
  in_transit: { token: THEME.status.partial, text: 'IN TRANSIT' },
  received: { token: THEME.status.dispensed, text: 'RECEIVED' },
  cancelled: { token: THEME.flag.blocked, text: 'CANCELLED' },
};

export default function TransfersPanel() {
  const [view, setView] = useState('open');
  const [selected, setSelected] = useState(null); // id, or 'new'
  const [flash, setFlash] = useState(null);
  const list = useTransfers({});

  const rows = useMemo(() => {
    const all = Array.isArray(list.data) ? list.data : [];
    if (view === 'all') return all;
    if (view === 'open') return all.filter((t) => t.status === 'draft' || t.status === 'requested');
    return all.filter((t) => t.status === view);
  }, [list.data, view]);

  const master = (
    <View style={styles.flex}>
      <View style={styles.toolbar}>
        <View style={styles.flex}>
          <Choice options={VIEWS} value={view} onChange={setView} />
        </View>
        <View style={styles.newBtn}>
          <PrimaryButton title="New transfer" onPress={() => { setFlash(null); setSelected('new'); }} />
        </View>
      </View>
      {list.isLoading ? <Loading /> : list.isError ? <Failed error={list.error} /> : (
        <DataTable
          columns={[
            {
              key: 'st_number',
              title: 'Transfer',
              flex: 1.3,
              render: (t) => (
                <View>
                  <Text style={styles.mono}>{t.st_number}</Text>
                  <Text style={styles.sub}>{t.from_name} → {t.to_name}</Text>
                </View>
              ),
            },
            {
              key: 'item_names',
              title: 'Items',
              flex: 1.6,
              render: (t) => (
                <View>
                  <Text style={styles.cell} numberOfLines={1}>{t.item_names || `${t.item_count} item(s)`}</Text>
                  {t.is_overdue ? <Text style={styles.warn}>Overdue (needed by {t.needed_by})</Text> : null}
                </View>
              ),
            },
            {
              key: 'status',
              title: 'State',
              flex: 1,
              render: (t) => (
                <View style={styles.badges}>
                  <Badge token={(STATUS[t.status] || STATUS.draft).token} text={(STATUS[t.status] || STATUS.draft).text} size="sm" />
                  {t.priority === 'urgent' ? <Badge token={THEME.safety.highAlert} text="URGENT" size="sm" /> : null}
                </View>
              ),
            },
          ]}
          rows={rows}
          keyExtractor={(t) => t.id}
          onSelect={(t) => { setFlash(null); setSelected(t.id); }}
          selectedKey={selected}
          emptyText="No transfers in this view."
        />
      )}
    </View>
  );

  const detail =
    selected === 'new' ? (
      <NewTransfer
        onDone={(id, message) => { setFlash(message); setSelected(id); }}
        onCancel={() => setSelected(null)}
      />
    ) : selected ? (
      <TransferDetail id={selected} flash={flash} onFlash={setFlash} />
    ) : null;

  return (
    <SplitView
      master={master}
      detail={detail}
      hasSelection={Boolean(selected)}
      onBack={() => setSelected(null)}
      emptyDetailText="Select a transfer, or start a new one."
    />
  );
}

/* ----------------------------------------------------------------- detail */

function TransferDetail({ id, flash, onFlash }) {
  const { data: t, isLoading, isError, error } = useTransfer(id);
  const options = useTransferOptions();
  const send = useSendTransfer();
  const receive = useReceiveTransfer();
  const cancel = useCancelTransfer();
  const [mode, setMode] = useState(null); // 'send' | 'receive' | 'cancel'
  const [entries, setEntries] = useState({});
  const [problem, setProblem] = useState(null);

  if (isLoading) return <Loading />;
  if (isError) return <Failed error={error} />;
  if (!t) return null;

  const lots = sentLots(t);
  const check = transferReceive(lots, entries);
  const shortReasons = options.data?.short_reasons || [];
  const setEntry = (lotId, patch) => setEntries((e) => ({ ...e, [lotId]: { ...(e[lotId] || {}), ...patch } }));

  const run = async (fn, okMessage) => {
    setProblem(null);
    try {
      const result = await fn();
      onFlash(result.message || okMessage);
      setMode(null);
      setEntries({});
    } catch (e) {
      setProblem(firstServerError(e) || e.message);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.pad}>
      <View style={styles.head}>
        <View style={styles.flex}>
          <Text style={styles.title}>{t.st_number}</Text>
          <Text style={styles.sub}>{t.from_name} → {t.to_name}</Text>
        </View>
        <Badge token={(STATUS[t.status] || STATUS.draft).token} text={(STATUS[t.status] || STATUS.draft).text} />
      </View>

      {flash ? <Notice tone="success" message={flash} /> : null}
      {problem ? <Notice tone="error" title="Not saved" message={problem} /> : null}

      <View style={styles.facts}>
        <Fact label="Priority" value={t.priority} />
        <Fact label="Needed by" value={t.needed_by} />
        <Fact label="Made by" value={t.created_by_name} />
        <Fact label="Sent" value={t.sent_date} />
        <Fact label="Received" value={t.received_date} />
      </View>
      {t.notes ? <Text style={styles.note}>{t.notes}</Text> : null}

      <SectionTitle>ITEMS</SectionTitle>
      {(t.items || []).map((item) => (
        <View key={item.id} style={styles.card}>
          <Text style={styles.cellStrong}>{item.drug_name}</Text>
          <Text style={styles.sub}>
            {item.quantity} {item.unit_name || ''} asked
            {item.lot_number ? ` · lot ${item.lot_number}` : ' · oldest expiry first'}
            {item.quantity_sent !== null ? ` · ${item.quantity_sent} sent` : ` · ${item.available} available now`}
            {item.quantity_received !== null ? ` · ${item.quantity_received} received` : ''}
          </Text>
          {(item.lots || []).map((lot) => (
            <View key={lot.id} style={styles.lotLine}>
              <Text style={styles.monoSmall}>
                lot {lot.lot_number}{lot.expires_date ? ` · exp ${String(lot.expires_date).slice(0, 10)}` : ''} · {lot.quantity_sent} sent
              </Text>
              {lot.quantity_short ? (
                <Text style={styles.warn}>{lot.quantity_short} short: {lot.short_reason_label}{lot.short_notes ? ` (${lot.short_notes})` : ''}</Text>
              ) : null}

              {mode === 'receive' ? (
                <View style={styles.receiveRow}>
                  <View style={styles.qty}>
                    <Field
                      label="Arrived"
                      value={entries[lot.id]?.received ?? ''}
                      onChangeText={(v) => setEntry(lot.id, { received: v })}
                      keyboardType="decimal-pad"
                      hint={`Blank = all ${lot.quantity_sent}`}
                    />
                  </View>
                  {toQuantity(entries[lot.id]?.received) !== null && toQuantity(entries[lot.id]?.received) < Number(lot.quantity_sent) ? (
                    <View style={styles.flex}>
                      <Choice label="Why short" options={shortReasons} value={entries[lot.id]?.reason} onChange={(v) => setEntry(lot.id, { reason: v })} />
                      {entries[lot.id]?.reason === 'other' ? (
                        <Field label="What happened" value={entries[lot.id]?.notes ?? ''} onChangeText={(v) => setEntry(lot.id, { notes: v })} autoCapitalize="sentences" />
                      ) : null}
                    </View>
                  ) : null}
                </View>
              ) : null}
              {mode === 'receive' && check.errors[lot.id] ? <Text style={styles.error}>{check.errors[lot.id]}</Text> : null}
            </View>
          ))}
        </View>
      ))}

      {mode === 'send' ? (
        <View style={styles.confirm}>
          <Text style={styles.cellStrong}>Send now?</Text>
          <Text style={styles.sub}>
            The stock leaves {t.from_name} as soon as you confirm, lots chosen oldest-expiry-first where none was named.
            It stays in transit until {t.to_name} receives it.
          </Text>
          <View style={styles.actions}>
            <View style={styles.action}><SecondaryButton title="Back" onPress={() => setMode(null)} disabled={send.isPending} /></View>
            <View style={styles.action}>
              <PrimaryButton title="Send" busy={send.isPending} onPress={() => run(() => send.mutateAsync({ id: t.id, body: {} }), 'Sent.')} />
            </View>
          </View>
        </View>
      ) : null}

      {mode === 'receive' ? (
        <View style={styles.confirm}>
          <Text style={styles.cellStrong}>
            {check.shortLines ? `${check.shortLines} lot(s) arrived short` : 'Everything arrived in full'}
          </Text>
          <View style={styles.actions}>
            <View style={styles.action}><SecondaryButton title="Back" onPress={() => { setMode(null); setEntries({}); }} disabled={receive.isPending} /></View>
            <View style={styles.action}>
              <PrimaryButton
                title="Confirm received"
                busy={receive.isPending}
                disabled={!check.ok}
                onPress={() => run(() => receive.mutateAsync({ id: t.id, body: { lots: check.lots } }), 'Received.')}
              />
            </View>
          </View>
        </View>
      ) : null}

      {!mode ? (
        <View style={styles.actions}>
          {t.can_send ? <View style={styles.action}><PrimaryButton title="Send" onPress={() => setMode('send')} /></View> : null}
          {t.can_receive ? <View style={styles.action}><PrimaryButton title="Receive" onPress={() => setMode('receive')} /></View> : null}
          {t.can_cancel ? <View style={styles.action}><SecondaryButton title="Cancel transfer" onPress={() => setMode('cancel')} /></View> : null}
        </View>
      ) : null}

      <ReasonPrompt
        visible={mode === 'cancel'}
        title={`Cancel ${t.st_number}?`}
        description={t.status === 'in_transit' ? 'The stock in transit goes back to the lots it came from.' : 'Nothing has moved yet.'}
        confirmLabel="Cancel transfer"
        busy={cancel.isPending}
        error={mode === 'cancel' ? problem : null}
        onCancel={() => { setMode(null); setProblem(null); }}
        onConfirm={(reason) => run(() => cancel.mutateAsync({ id: t.id, reason }), 'Cancelled.')}
      />
    </ScrollView>
  );
}

/* -------------------------------------------------------------------- new */

function NewTransfer({ onDone, onCancel }) {
  const { data: options, isLoading, isError, error } = useTransferOptions();
  const create = useCreateTransfer();
  const [fromId, setFromId] = useState(null);
  const [toId, setToId] = useState(null);
  const [priority, setPriority] = useState('normal');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState([]);
  const [draft, setDraft] = useState({ drug_id: null, lot_id: null, quantity: '' });
  const [problem, setProblem] = useState(null);
  const [showErrors, setShowErrors] = useState(false);

  if (isLoading) return <Loading />;
  if (isError) return <Failed error={error} />;

  const warehouses = options?.warehouses || [];
  const lotsHere = (options?.lots || []).filter((l) => String(l.warehouse_id) === String(fromId) && !l.is_expired);
  const drugIdsHere = new Set(lotsHere.map((l) => l.drug_id));
  const drugsHere = (options?.drugs || []).filter((d) => drugIdsHere.has(d.id));
  const lotsFor = (drugId) => lotsHere.filter((l) => String(l.drug_id) === String(drugId));
  const availableFor = (drugId, lotId) =>
    lotId ? lotsFor(drugId).find((l) => String(l.id) === String(lotId))?.on_hand ?? 0
      : lotsFor(drugId).reduce((s, l) => s + Number(l.on_hand), 0);

  const errors = transferLineErrors(lines, { fromId, toId });
  const draftQty = toQuantity(draft.quantity);
  const draftAvail = draft.drug_id ? availableFor(draft.drug_id, draft.lot_id) : null;
  const draftOk = draft.drug_id && draftQty !== null && draftQty > 0 && draftQty <= Number(draftAvail);

  const addLine = () => {
    const drug = drugsHere.find((d) => String(d.id) === String(draft.drug_id));
    setLines((ls) => [...ls, { ...draft, quantity: draftQty, drug_name: drug?.name, unit_name: drug?.unit_name, available: draftAvail }]);
    setDraft({ drug_id: null, lot_id: null, quantity: '' });
  };

  const save = async (action) => {
    setShowErrors(true);
    if (Object.keys(errors).length) return;
    setProblem(null);
    try {
      const result = await create.mutateAsync({
        body: {
          from_warehouse_id: fromId,
          to_warehouse_id: toId,
          priority,
          notes,
          action,
          items: lines.map((l) => ({ drug_id: l.drug_id, lot_id: l.lot_id || null, quantity: l.quantity })),
        },
      });
      onDone(result.data?.id ?? null, result.message);
    } catch (e) {
      setProblem(firstServerError(e) || e.message);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.pad} keyboardShouldPersistTaps="handled">
      <Text style={styles.title}>New transfer</Text>
      {problem ? <Notice tone="error" title="Not saved" message={problem} /> : null}

      <Choice label="From" options={warehouses} value={fromId} onChange={(v) => { setFromId(v); setLines([]); }} error={showErrors ? errors.from : null} />
      <Choice label="To" options={warehouses.map((w) => ({ ...w, disabled: String(w.id) === String(fromId) }))} value={toId} onChange={setToId} error={showErrors ? errors.to : null} />
      <Choice label="Priority" options={[{ value: 'normal', label: 'Normal' }, { value: 'urgent', label: 'Urgent' }]} value={priority} onChange={setPriority} />

      <SectionTitle>ITEMS</SectionTitle>
      {lines.map((l, i) => (
        <View key={`${l.drug_id}-${i}`} style={styles.lineRow}>
          <View style={styles.flex}>
            <Text style={styles.cellStrong}>{l.drug_name}</Text>
            <Text style={styles.sub}>
              {l.quantity} {l.unit_name || ''} · {l.lot_id ? `lot ${lotsFor(l.drug_id).find((x) => String(x.id) === String(l.lot_id))?.lot_number}` : 'oldest expiry first'}
            </Text>
            {showErrors && errors[`items.${i}`] ? <Text style={styles.error}>{errors[`items.${i}`]}</Text> : null}
          </View>
          <Pressable onPress={() => setLines((ls) => ls.filter((_, j) => j !== i))} style={styles.remove} accessibilityRole="button">
            <Text style={styles.removeText}>Remove</Text>
          </Pressable>
        </View>
      ))}
      {showErrors && errors.items ? <Text style={styles.error}>{errors.items}</Text> : null}

      {fromId ? (
        <View style={styles.card}>
          <SearchPick
            label="Add an item"
            items={drugsHere}
            value={draft.drug_id}
            onChange={(v) => setDraft({ drug_id: v, lot_id: null, quantity: '' })}
            describe={(d) => `${availableFor(d.id, null)} ${d.unit_name || ''} here`}
          />
          {draft.drug_id ? (
            <>
              <Choice
                label="Lot"
                options={lotsFor(draft.drug_id).map((l) => ({ id: l.id, name: `${l.lot_number} · ${l.on_hand}${l.expires_date ? ` · ${String(l.expires_date).slice(0, 10)}` : ''}` }))}
                value={draft.lot_id}
                onChange={(v) => setDraft((d) => ({ ...d, lot_id: v }))}
                allowNone
                noneLabel="Oldest expiry first"
              />
              <Field
                label="Quantity"
                value={String(draft.quantity)}
                onChangeText={(v) => setDraft((d) => ({ ...d, quantity: v }))}
                keyboardType="decimal-pad"
                hint={`${draftAvail} available`}
                error={draftQty !== null && draftQty > Number(draftAvail) ? `Only ${draftAvail} available.` : null}
              />
              <SecondaryButton title="Add to transfer" onPress={addLine} disabled={!draftOk} />
            </>
          ) : null}
        </View>
      ) : (
        <Text style={styles.sub}>Choose where the stock comes from first.</Text>
      )}

      <View style={styles.gap}>
        <Field label="Notes (optional)" value={notes} onChangeText={setNotes} autoCapitalize="sentences" />
      </View>

      <View style={styles.actions}>
        <View style={styles.action}><SecondaryButton title="Discard" onPress={onCancel} disabled={create.isPending} /></View>
        <View style={styles.action}><SecondaryButton title="Request" onPress={() => save('request')} disabled={create.isPending} /></View>
        <View style={styles.action}><PrimaryButton title="Send now" onPress={() => save('send')} busy={create.isPending} /></View>
      </View>
      <Text style={styles.hintSmall}>
        Request asks the sending location to send it. Send now takes the stock out of {warehouses.find((w) => String(w.id) === String(fromId))?.name || 'the source'} immediately.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  pad: { padding: THEME.spacing.lg, paddingBottom: THEME.spacing.xxxl },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: THEME.spacing.lg,
    paddingVertical: THEME.spacing.sm,
    backgroundColor: THEME.colors.cardBg,
    borderBottomWidth: 1,
    borderBottomColor: THEME.colors.borderSubtle,
  },
  newBtn: { width: 180, marginLeft: THEME.spacing.md },
  head: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: THEME.spacing.md },
  title: { ...THEME.type.heading, color: THEME.colors.textTitle, marginBottom: THEME.spacing.sm },
  facts: { flexDirection: 'row', flexWrap: 'wrap' },
  note: { ...THEME.type.small, color: THEME.colors.textValue, marginBottom: THEME.spacing.sm },
  card: {
    marginBottom: THEME.spacing.md,
    padding: THEME.spacing.md,
    borderRadius: THEME.radius.md,
    backgroundColor: THEME.colors.cardBg,
    borderWidth: 1,
    borderColor: THEME.colors.borderSubtle,
  },
  lotLine: { marginTop: THEME.spacing.sm, paddingTop: THEME.spacing.sm, borderTopWidth: 1, borderTopColor: THEME.colors.borderSubtle },
  receiveRow: { flexDirection: 'row', gap: THEME.spacing.md, marginTop: THEME.spacing.sm },
  qty: { width: 180 },
  lineRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: THEME.spacing.sm, borderBottomWidth: 1, borderBottomColor: THEME.colors.borderSubtle },
  remove: { minHeight: THEME.touch.min, justifyContent: 'center', paddingHorizontal: THEME.spacing.md },
  removeText: { ...THEME.type.bodyStrong, color: THEME.colors.error },
  confirm: {
    marginTop: THEME.spacing.md,
    padding: THEME.spacing.lg,
    borderRadius: THEME.radius.lg,
    borderWidth: 2,
    borderColor: THEME.colors.brandBlue,
    backgroundColor: THEME.colors.cardBg,
  },
  actions: { flexDirection: 'row', marginTop: THEME.spacing.lg, marginHorizontal: -THEME.spacing.xs },
  action: { flex: 1, marginHorizontal: THEME.spacing.xs },
  gap: { marginTop: THEME.spacing.md },
  mono: { ...THEME.type.mono, color: THEME.colors.textTitle },
  monoSmall: { ...THEME.type.small, fontVariant: ['tabular-nums'], color: THEME.colors.textValue },
  cell: { ...THEME.type.body, color: THEME.colors.textValue },
  cellStrong: { ...THEME.type.bodyStrong, color: THEME.colors.textTitle },
  sub: { ...THEME.type.small, color: THEME.colors.textLabel, marginTop: 2 },
  hintSmall: { ...THEME.type.small, color: THEME.colors.textDim, marginTop: THEME.spacing.sm },
  warn: { ...THEME.type.small, color: THEME.colors.warning, fontWeight: '700', marginTop: 2 },
  error: { ...THEME.type.small, color: THEME.colors.error, marginTop: THEME.spacing.xs },
  badges: { gap: 4, alignItems: 'flex-start' },
});
