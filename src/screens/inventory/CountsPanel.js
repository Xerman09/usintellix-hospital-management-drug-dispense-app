import React, { useMemo, useState } from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet } from 'react-native';
import SplitView from '../../components/SplitView';
import DataTable from '../../components/DataTable';
import Badge from '../../components/Badge';
import NumPad from '../../components/NumPad';
import ScanButton from '../../components/ScanButton';
import ReasonPrompt from '../../components/ReasonPrompt';
import { Field, Notice, PrimaryButton, SecondaryButton } from '../../components/Form';
import { Choice, SearchPick, Loading, Failed, Fact, SectionTitle } from '../../components/InventoryBits';
import {
  useCounts, useCount, useCountOptions, useStartCount, useSaveCount, useCancelCount,
} from '../../query/inventoryQueries';
import { ScanService } from '../../api/scan';
import { SEVERITY } from '../../api/scanVerdict';
import {
  countLine, countProgress, countSaveBody, fromServer, foundLineErrors, firstServerError,
} from '../../api/inventoryViews';
import { THEME } from '../../constants/theme';

/**
 * 13.3 -- Stock / cycle counts at the shelf.
 *
 * Starting a count freezes the system quantity of every lot on the sheet. The
 * pharmacist counts, gives a reason for every difference, and submits; an admin
 * or the accountant approves on the desktop, and only then does stock change.
 * The tablet cannot approve -- the role does not allow it, and it must never be
 * the person who counted.
 *
 * BLIND COUNT. The quantity on file is hidden until a number has been entered
 * for that line. Showing it first invites counting to the expected figure
 * instead of counting the shelf, which is how a shrinking stock goes unnoticed.
 * Once a count is in, the difference is shown so a typo can be caught there and
 * then.
 */

const VIEWS = [
  { value: 'open', label: 'Open' },
  { value: 'approved', label: 'Approved' },
  { value: 'all', label: 'All' },
];

const STATUS = {
  counting: { token: THEME.status.pending, text: 'COUNTING' },
  submitted: { token: THEME.status.partial, text: 'AWAITING APPROVAL' },
  rejected: { token: THEME.safety.expired, text: 'SENT BACK' },
  approved: { token: THEME.status.dispensed, text: 'APPROVED' },
  cancelled: { token: THEME.flag.blocked, text: 'CANCELLED' },
};

const statusBadge = (s) => STATUS[s] || STATUS.counting;

export default function CountsPanel() {
  const [view, setView] = useState('open');
  const [selected, setSelected] = useState(null); // id, or 'new'
  const [flash, setFlash] = useState(null);
  const list = useCounts({});

  const rows = useMemo(() => {
    const all = Array.isArray(list.data) ? list.data : [];
    if (view === 'all') return all;
    if (view === 'open') return all.filter((c) => ['counting', 'rejected', 'submitted'].includes(c.status));
    return all.filter((c) => c.status === view);
  }, [list.data, view]);

  const master = (
    <View style={styles.flex}>
      <View style={styles.toolbar}>
        <View style={styles.flex}>
          <Choice options={VIEWS} value={view} onChange={setView} />
        </View>
        <View style={styles.newBtn}>
          <PrimaryButton title="Start a count" onPress={() => { setFlash(null); setSelected('new'); }} />
        </View>
      </View>
      {list.isLoading ? <Loading /> : list.isError ? <Failed error={list.error} /> : (
        <DataTable
          columns={[
            {
              key: 'sc_number',
              title: 'Count',
              flex: 1.2,
              render: (c) => (
                <View>
                  <Text style={styles.mono}>{c.sc_number}</Text>
                  <Text style={styles.sub}>{c.warehouse_name} · {c.count_type}</Text>
                </View>
              ),
            },
            {
              key: 'progress',
              title: 'Progress',
              flex: 1,
              render: (c) => (
                <View>
                  <Text style={styles.cell}>{c.counted_count ?? 0} / {c.line_count ?? 0} counted</Text>
                  {Number(c.diff_count) > 0 ? <Text style={styles.warn}>{c.diff_count} difference(s)</Text> : null}
                </View>
              ),
            },
            {
              key: 'status',
              title: 'State',
              flex: 1.1,
              render: (c) => <Badge token={statusBadge(c.status).token} text={statusBadge(c.status).text} size="sm" />,
            },
          ]}
          rows={rows}
          keyExtractor={(c) => c.id}
          onSelect={(c) => { setFlash(null); setSelected(c.id); }}
          selectedKey={selected}
          emptyText="No counts in this view."
        />
      )}
    </View>
  );

  const detail =
    selected === 'new' ? (
      <StartCount onStarted={(id, message) => { setFlash(message); setSelected(id); }} onCancel={() => setSelected(null)} />
    ) : selected ? (
      <CountSheet key={selected} id={selected} flash={flash} onFlash={setFlash} onClosed={() => setSelected(null)} />
    ) : null;

  return (
    <SplitView
      master={master}
      detail={detail}
      hasSelection={Boolean(selected)}
      onBack={() => setSelected(null)}
      emptyDetailText="Select a count, or start one."
    />
  );
}

/* ------------------------------------------------------------------ start */

function StartCount({ onStarted, onCancel }) {
  const { data: options, isLoading, isError, error } = useCountOptions();
  const start = useStartCount();
  const [warehouseId, setWarehouseId] = useState(null);
  const [type, setType] = useState('full');
  const [drugIds, setDrugIds] = useState([]);
  const [pick, setPick] = useState(null);
  const [notes, setNotes] = useState('');
  const [problem, setProblem] = useState(null);

  if (isLoading) return <Loading />;
  if (isError) return <Failed error={error} />;

  if (!options?.can_count) {
    return (
      <View style={styles.pad}>
        <Notice tone="warning" title="Counting is not open to your role" message="Ask an administrator to start the count, or sign in as pharmacy staff." />
      </View>
    );
  }

  const warehouses = (options.warehouses || []).map((w) => ({
    id: w.id,
    name: w.open_count_number ? `${w.name} · ${w.open_count_number} open` : `${w.name} · ${w.lot_count} lots`,
    disabled: Boolean(w.open_count_id),
  }));
  const drugs = options.drugs || [];
  const chosen = drugs.filter((d) => drugIds.includes(d.id));

  const submit = async () => {
    setProblem(null);
    try {
      const result = await start.mutateAsync({
        body: { warehouse_id: warehouseId, count_type: type, drug_ids: type === 'partial' ? drugIds : [], notes },
      });
      onStarted(result.data?.id ?? null, result.message);
    } catch (e) {
      setProblem(firstServerError(e) || e.message);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.pad} keyboardShouldPersistTaps="handled">
      <Text style={styles.title}>Start a stock count</Text>
      {problem ? <Notice tone="error" title="Not started" message={problem} /> : null}

      <Choice label="Location" options={warehouses} value={warehouseId} onChange={setWarehouseId} />
      <Choice
        label="What to count"
        options={[{ value: 'full', label: 'Everything in stock here' }, { value: 'partial', label: 'Chosen items only' }]}
        value={type}
        onChange={setType}
      />

      {type === 'partial' ? (
        <View style={styles.card}>
          {chosen.map((d) => (
            <View key={d.id} style={styles.lineRow}>
              <Text style={[styles.cell, styles.flex]}>{d.name}</Text>
              <Pressable onPress={() => setDrugIds((ids) => ids.filter((x) => x !== d.id))} style={styles.remove} accessibilityRole="button">
                <Text style={styles.removeText}>Remove</Text>
              </Pressable>
            </View>
          ))}
          <SearchPick
            label="Add an item"
            items={drugs.filter((d) => !drugIds.includes(d.id))}
            value={pick}
            onChange={(v) => {
              if (v) setDrugIds((ids) => [...ids, v]);
              setPick(null);
            }}
            describe={(d) => [d.product_type, d.unit_name].filter(Boolean).join(' · ')}
          />
        </View>
      ) : null}

      <Field label="Notes (optional)" value={notes} onChangeText={setNotes} autoCapitalize="sentences" />

      <Notice
        tone="info"
        message="Starting freezes the quantity on file for every lot on the sheet. Dispensing can carry on during the count: anything that moves meanwhile is kept, not wiped out, when the count is approved."
      />

      <View style={styles.actions}>
        <View style={styles.action}><SecondaryButton title="Discard" onPress={onCancel} disabled={start.isPending} /></View>
        <View style={styles.action}>
          <PrimaryButton
            title="Start count"
            onPress={submit}
            busy={start.isPending}
            disabled={!warehouseId || (type === 'partial' && !drugIds.length)}
          />
        </View>
      </View>
    </ScrollView>
  );
}

/* ------------------------------------------------------------------ sheet */

function CountSheet({ id, flash, onFlash, onClosed }) {
  const { data: count, isLoading, isError, error } = useCount(id);
  const { data: options } = useCountOptions();
  const save = useSaveCount();
  const cancel = useCancelCount();

  const [entries, setEntries] = useState({});
  const [found, setFound] = useState([]);
  const [current, setCurrent] = useState(null);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [problem, setProblem] = useState(null);
  const [adding, setAdding] = useState(false);

  if (isLoading) return <Loading />;
  if (isError) return <Failed error={error} />;
  if (!count) return null;

  const reasons = options?.reasons || [];
  const items = count.items || [];
  const editable = Boolean(count.can_count);
  const entryFor = (item) => entries[item.id] ?? fromServer(item);
  const progress = countProgress(items, entries, reasons, confirmSubmit);
  const currentItem = items.find((i) => i.id === current) || null;
  const dirty = Object.keys(entries).length > 0 || found.length > 0;
  const sentBack = (count.history || []).filter((h) => h.action === 'rejected').slice(-1)[0];

  const setEntry = (itemId, patch) =>
    setEntries((e) => ({ ...e, [itemId]: { ...(e[itemId] ?? fromServer(items.find((i) => i.id === itemId))), ...patch } }));

  const persist = async (submit) => {
    setProblem(null);
    try {
      const result = await save.mutateAsync({ body: countSaveBody(count.id, items, entries, submit, found) });
      setEntries({});
      setFound([]);
      setConfirmSubmit(false);
      onFlash(result.message || (submit ? 'Submitted for approval.' : 'Counts saved.'));
    } catch (e) {
      setProblem(firstServerError(e) || e.message);
    }
  };

  /** Find the scanned pack's line. Lot number first, then whatever the server says the code is. */
  const resolveScan = async (code) => {
    const needle = String(code).trim().toUpperCase();
    let hit = items.find((i) => String(i.lot_number).toUpperCase() === needle);

    if (!hit) {
      const res = await ScanService.lot(code, { warehouseId: count.warehouse_id });
      if (!res.ok) return { severity: SEVERITY.STOP, title: 'Could not check the code', message: res.message };
      const lotIds = (res.data?.lots || []).map((l) => l.id);
      const drugIds = (res.data?.drugs || []).map((d) => d.id);
      const candidates = items.filter((i) => lotIds.includes(i.lot_id) || drugIds.includes(i.drug_id));
      hit = candidates.find((i) => entryFor(i).counted === '') || candidates[0];
    }

    if (!hit) {
      return {
        severity: SEVERITY.WARN,
        title: 'Not on this count sheet',
        message: 'If this stock is on the shelf but not on the sheet, record it with "Add found stock".',
      };
    }
    setCurrent(hit.id);
    return { severity: SEVERITY.OK, title: hit.drug_name, message: `Lot ${hit.lot_number}` };
  };

  const header = (
    <View>
      <View style={styles.head}>
        <View style={styles.flex}>
          <Text style={styles.title}>{count.sc_number}</Text>
          <Text style={styles.sub}>{count.warehouse_name} · {count.count_type} count · started by {count.created_by_name}</Text>
        </View>
        <Badge token={statusBadge(count.status).token} text={statusBadge(count.status).text} />
      </View>
      {flash ? <Notice tone="success" message={flash} /> : null}
      {problem ? <Notice tone="error" title="Not saved" message={problem} /> : null}
      {count.status === 'rejected' && sentBack ? (
        <Notice tone="warning" title="Sent back by the approver" message={sentBack.notes || 'Recount the lines and submit again.'} />
      ) : null}
      {count.status === 'submitted' ? (
        <Notice tone="info" title="Waiting for approval" message="An administrator or the accountant approves this on the desktop. Stock changes only when they do." />
      ) : null}
      <View style={styles.facts}>
        <Fact label="Counted" value={`${progress.counted} / ${progress.total}`} />
        <Fact label="Differences" value={progress.differences} />
        {count.status === 'approved' ? <Fact label="Net value" value={count.summary?.net_value} /> : null}
      </View>
    </View>
  );

  return (
    <View style={styles.flex}>
      <View style={styles.sheetRow}>
        <ScrollView style={styles.flex} contentContainerStyle={styles.pad} keyboardShouldPersistTaps="handled">
          {header}
          {editable ? (
            <View style={styles.scanRow}>
              <ScanButton kind="count" compact onResolve={resolveScan} />
            </View>
          ) : null}

          {items.map((item) => {
            const entry = entryFor(item);
            const line = countLine(item.system_quantity, entry, reasons, confirmSubmit);
            const active = item.id === current;
            const revealed = !editable || line.counted !== null;
            return (
              <Pressable
                key={item.id}
                onPress={editable ? () => setCurrent(item.id) : undefined}
                style={[styles.line, active && styles.lineActive, line.error && styles.lineError]}
                accessibilityRole={editable ? 'button' : undefined}
              >
                <View style={styles.flex}>
                  <Text style={styles.cellStrong}>{item.drug_name}{item.is_added ? '  · found' : ''}</Text>
                  <Text style={styles.sub}>
                    lot {item.lot_number}
                    {item.expires_date ? ` · exp ${String(item.expires_date).slice(0, 10)}` : ''}
                    {item.is_expired ? ' · EXPIRED' : ''}
                  </Text>
                  {line.error ? <Text style={styles.error}>{line.error}</Text> : null}
                  {entry.reason ? <Text style={styles.sub}>{reasons.find((r) => r.value === entry.reason)?.label || entry.reason}</Text> : null}
                </View>
                <View style={styles.figures}>
                  <Text style={styles.counted}>{line.counted === null ? '—' : line.counted}</Text>
                  <Text style={styles.sub}>{revealed ? `on file ${item.system_quantity}` : 'on file hidden'}</Text>
                  {revealed && line.needsReason ? (
                    <Text style={[styles.diff, line.direction === 'loss' && styles.diffLoss]}>
                      {line.difference > 0 ? '+' : ''}{line.difference}
                    </Text>
                  ) : null}
                </View>
              </Pressable>
            );
          })}

          {found.map((f, i) => (
            <View key={`found-${i}`} style={[styles.line, styles.lineFound]}>
              <View style={styles.flex}>
                <Text style={styles.cellStrong}>{f.drug_name} · found (not saved yet)</Text>
                <Text style={styles.sub}>lot {f.lot_number || 'N/A'}{f.expires_date ? ` · exp ${f.expires_date}` : ''} · {f.counted}</Text>
              </View>
              <Pressable onPress={() => setFound((fs) => fs.filter((_, j) => j !== i))} style={styles.remove} accessibilityRole="button">
                <Text style={styles.removeText}>Remove</Text>
              </Pressable>
            </View>
          ))}

          {editable ? (
            adding ? (
              <FoundStock
                drugs={options?.drugs || []}
                reasons={reasons}
                items={[...items, ...found]}
                onAdd={(line) => { setFound((fs) => [...fs, line]); setAdding(false); }}
                onCancel={() => setAdding(false)}
              />
            ) : (
              <View style={styles.gap}><SecondaryButton title="Add found stock" onPress={() => setAdding(true)} /></View>
            )
          ) : null}

          {editable ? (
            confirmSubmit ? (
              <View style={styles.confirm}>
                <Text style={styles.cellStrong}>Submit {count.sc_number} for approval?</Text>
                <Text style={styles.sub}>
                  {progress.problems
                    ? `${progress.problems} line(s) still need a count or a reason. They are marked in red.`
                    : `${progress.total} line(s), ${progress.differences} with a difference. You cannot change it after this unless the approver sends it back.`}
                </Text>
                <View style={styles.actions}>
                  <View style={styles.action}><SecondaryButton title="Back" onPress={() => setConfirmSubmit(false)} disabled={save.isPending} /></View>
                  <View style={styles.action}>
                    <PrimaryButton title="Submit" onPress={() => persist(true)} busy={save.isPending} disabled={progress.problems > 0} />
                  </View>
                </View>
              </View>
            ) : (
              <View style={styles.actions}>
                <View style={styles.action}><SecondaryButton title="Save" onPress={() => persist(false)} disabled={!dirty || save.isPending} /></View>
                <View style={styles.action}><PrimaryButton title="Review and submit" onPress={() => setConfirmSubmit(true)} /></View>
                {count.can_cancel ? (
                  <View style={styles.action}><SecondaryButton title="Cancel count" onPress={() => setCancelling(true)} /></View>
                ) : null}
              </View>
            )
          ) : null}
        </ScrollView>

        {editable && currentItem ? (
          <View style={styles.entryCol}>
            <ScrollView contentContainerStyle={styles.entryPad} keyboardShouldPersistTaps="handled">
              <Text style={styles.cellStrong} numberOfLines={2}>{currentItem.drug_name}</Text>
              <Text style={styles.sub}>lot {currentItem.lot_number}</Text>
              <NumPad
                label="Counted on the shelf"
                value={entryFor(currentItem).counted}
                onChange={(v) => setEntry(currentItem.id, { counted: v })}
                unit={currentItem.unit_name || undefined}
              />
              <EntryReason
                line={countLine(currentItem.system_quantity, entryFor(currentItem), reasons, true)}
                entry={entryFor(currentItem)}
                onChange={(patch) => setEntry(currentItem.id, patch)}
              />
              <SecondaryButton
                title="Next line"
                onPress={() => {
                  const idx = items.findIndex((i) => i.id === currentItem.id);
                  const next = items.slice(idx + 1).find((i) => entryFor(i).counted === '') || items[idx + 1];
                  setCurrent(next ? next.id : null);
                }}
              />
            </ScrollView>
          </View>
        ) : null}
      </View>

      <ReasonPrompt
        visible={cancelling}
        title={`Cancel ${count.sc_number}?`}
        description="Nothing counted so far is applied. The location is free for a new count."
        confirmLabel="Cancel count"
        busy={cancel.isPending}
        error={cancelling ? problem : null}
        onCancel={() => { setCancelling(false); setProblem(null); }}
        onConfirm={async (reason) => {
          try {
            await cancel.mutateAsync({ id: count.id, reason });
            setCancelling(false);
            onClosed();
          } catch (e) {
            setProblem(firstServerError(e) || e.message);
          }
        }}
      />
    </View>
  );
}

/** The reason chips for one line: only the reasons that fit its direction. */
function EntryReason({ line, entry, onChange }) {
  if (!line.needsReason) return null;
  return (
    <View>
      <Text style={[styles.diff, line.direction === 'loss' && styles.diffLoss]}>
        {line.direction === 'gain' ? 'More' : 'Less'} than on file: {line.difference > 0 ? '+' : ''}{line.difference}
      </Text>
      <Choice label="Reason" options={line.allowedReasons} value={entry.reason} onChange={(v) => onChange({ reason: v })} />
      {entry.reason === 'other' || entry.notes ? (
        <Field label={entry.reason === 'other' ? 'Explain (required)' : 'Note'} value={entry.notes} onChangeText={(v) => onChange({ notes: v })} autoCapitalize="sentences" />
      ) : null}
      {line.error && line.error !== 'Give a reason for the difference.' ? <Text style={styles.error}>{line.error}</Text> : null}
    </View>
  );
}

function FoundStock({ drugs, reasons, items, onAdd, onCancel }) {
  const [line, setLine] = useState({ drug_id: null, lot_number: '', expires_date: '', counted: '', reason: 'found', notes: '' });
  const [showErrors, setShowErrors] = useState(false);
  const drug = drugs.find((d) => String(d.id) === String(line.drug_id)) || null;
  const errors = foundLineErrors(line, drug, reasons, items);
  const gainReasons = reasons.filter((r) => r.gain);
  const set = (patch) => setLine((l) => ({ ...l, ...patch }));

  return (
    <View style={styles.card}>
      <SectionTitle>FOUND STOCK (NOT ON THE SHEET)</SectionTitle>
      <SearchPick label="Item" items={drugs} value={line.drug_id} onChange={(v) => set({ drug_id: v })} error={showErrors ? errors.drug_id : null} />
      <View style={styles.pair}>
        <View style={styles.flex}><Field label="Lot number" value={line.lot_number} onChangeText={(v) => set({ lot_number: v })} autoCapitalize="characters" error={showErrors ? errors.lot_number : null} /></View>
        <View style={styles.flex}><Field label="Expiry (YYYY-MM-DD)" value={line.expires_date} onChangeText={(v) => set({ expires_date: v })} keyboardType="numbers-and-punctuation" error={showErrors ? errors.expires_date : null} /></View>
        <View style={styles.flex}><Field label="Quantity found" value={line.counted} onChangeText={(v) => set({ counted: v })} keyboardType="decimal-pad" error={showErrors ? errors.counted : null} /></View>
      </View>
      <Choice label="Reason" options={gainReasons} value={line.reason} onChange={(v) => set({ reason: v })} error={showErrors ? errors.reason : null} />
      {line.reason === 'other' ? <Field label="Explain" value={line.notes} onChangeText={(v) => set({ notes: v })} autoCapitalize="sentences" error={showErrors ? errors.notes : null} /> : null}
      <View style={styles.actions}>
        <View style={styles.action}><SecondaryButton title="Cancel" onPress={onCancel} /></View>
        <View style={styles.action}>
          <PrimaryButton
            title="Add line"
            onPress={() => {
              setShowErrors(true);
              if (!Object.keys(errors).length) onAdd({ ...line, drug_name: drug?.name });
            }}
          />
        </View>
      </View>
    </View>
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
  scanRow: { flexDirection: 'row', marginBottom: THEME.spacing.md },
  sheetRow: { flex: 1, flexDirection: 'row' },
  entryCol: { width: 320, borderLeftWidth: 1, borderLeftColor: THEME.colors.borderSubtle, backgroundColor: THEME.colors.cardBg },
  entryPad: { padding: THEME.spacing.md, paddingBottom: THEME.spacing.xxxl },
  card: {
    marginTop: THEME.spacing.md,
    padding: THEME.spacing.md,
    borderRadius: THEME.radius.md,
    backgroundColor: THEME.colors.cardBg,
    borderWidth: 1,
    borderColor: THEME.colors.borderSubtle,
  },
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: THEME.touch.large,
    padding: THEME.spacing.md,
    marginBottom: THEME.spacing.xs,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: THEME.colors.borderSubtle,
    backgroundColor: THEME.colors.cardBg,
  },
  lineActive: { borderColor: THEME.colors.brandBlue, borderWidth: 2 },
  lineError: { borderColor: THEME.colors.error },
  lineFound: { borderStyle: 'dashed' },
  lineRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: THEME.spacing.xs },
  figures: { alignItems: 'flex-end', minWidth: 110 },
  counted: { ...THEME.type.monoLarge, color: THEME.colors.textTitle },
  diff: { ...THEME.type.small, fontWeight: '700', color: THEME.colors.success, marginTop: 2 },
  diffLoss: { color: THEME.colors.error },
  pair: { flexDirection: 'row', gap: THEME.spacing.md },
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
  cell: { ...THEME.type.body, color: THEME.colors.textValue },
  cellStrong: { ...THEME.type.bodyStrong, color: THEME.colors.textTitle },
  sub: { ...THEME.type.small, color: THEME.colors.textLabel, marginTop: 2 },
  warn: { ...THEME.type.small, color: THEME.colors.warning, fontWeight: '700', marginTop: 2 },
  error: { ...THEME.type.small, color: THEME.colors.error, marginTop: THEME.spacing.xs },
});
