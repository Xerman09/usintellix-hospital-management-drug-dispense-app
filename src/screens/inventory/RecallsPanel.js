import React, { useState } from 'react';
import { View, Text, ScrollView, StyleSheet } from 'react-native';
import SplitView from '../../components/SplitView';
import DataTable from '../../components/DataTable';
import Badge from '../../components/Badge';
import ReasonPrompt from '../../components/ReasonPrompt';
import { Notice, SecondaryButton } from '../../components/Form';
import { Choice, Loading, Failed, Fact, SectionTitle } from '../../components/InventoryBits';
import { useRecalls, useRecallDetail, useRecallStatus } from '../../query/inventoryQueries';
import { RECALL_STATUSES, nextRecallStatuses, recallNeedsNote, firstServerError } from '../../api/inventoryViews';
import { THEME } from '../../constants/theme';

/**
 * 13.5 -- Recall sweeps.
 *
 * Recalls are raised on the desktop (that is where the FDA advisory and the
 * affected-patient outreach live). At the shelf the pharmacist works them:
 * sees which lots are pulled, and moves the recall along -- stock quarantined,
 * returned to the supplier, closed.
 *
 * Only forward moves are offered; re-opening is a desktop correction. And the
 * detail shows HOW MANY patients received the recalled lot, never who: a
 * counter tablet is seen by whoever is standing at the counter, and the
 * outreach list belongs on the desktop.
 */

const FILTERS = [
  { value: 'open', label: 'Open' },
  { value: 'closed', label: 'Closed' },
  { value: 'all', label: 'All' },
];

const STATUS_TOKEN = {
  active: THEME.safety.recalled,
  quarantined: THEME.safety.quarantined,
  returned_to_supplier: THEME.status.partial,
  closed: THEME.status.closed,
};

export default function RecallsPanel() {
  const [filter, setFilter] = useState('open');
  const [selected, setSelected] = useState(null);
  const [flash, setFlash] = useState(null);
  const list = useRecalls(filter === 'closed' ? { status: 'closed' } : {});

  const all = Array.isArray(list.data) ? list.data : [];
  const rows = filter === 'open' ? all.filter((r) => r.status !== 'closed') : all;

  const master = (
    <View style={styles.flex}>
      <View style={styles.toolbar}>
        <Choice options={FILTERS} value={filter} onChange={setFilter} />
      </View>
      {list.isLoading ? <Loading /> : list.isError ? <Failed error={list.error} /> : (
        <DataTable
          columns={[
            {
              key: 'recall_number',
              title: 'Recall',
              flex: 1.2,
              render: (r) => (
                <View>
                  <Text style={styles.mono}>{r.recall_number}</Text>
                  <Text style={styles.sub}>Class {r.recall_class}</Text>
                </View>
              ),
            },
            {
              key: 'drug_name',
              title: 'Medicine / lot',
              flex: 1.8,
              render: (r) => (
                <View>
                  <Text style={styles.cell} numberOfLines={1}>{r.drug_name}{r.strength ? ` ${r.strength}` : ''}</Text>
                  <Text style={styles.sub}>lot {r.lot_number}</Text>
                </View>
              ),
            },
            {
              key: 'status',
              title: 'State',
              flex: 1.1,
              render: (r) => <Badge token={STATUS_TOKEN[r.status] || THEME.status.closed} text={(RECALL_STATUSES[r.status] || r.status).toUpperCase()} size="sm" />,
            },
          ]}
          rows={rows}
          keyExtractor={(r) => r.id}
          onSelect={(r) => { setFlash(null); setSelected(r.id); }}
          selectedKey={selected}
          emptyText="No recalls in this view."
        />
      )}
    </View>
  );

  return (
    <SplitView
      master={master}
      detail={selected ? <RecallDetail id={selected} flash={flash} onFlash={setFlash} /> : null}
      hasSelection={Boolean(selected)}
      onBack={() => setSelected(null)}
      emptyDetailText="Select a recall."
    />
  );
}

function RecallDetail({ id, flash, onFlash }) {
  const { data, isLoading, isError, error } = useRecallDetail(id);
  const update = useRecallStatus();
  const [moving, setMoving] = useState(null);
  const [problem, setProblem] = useState(null);

  if (isLoading) return <Loading />;
  if (isError) return <Failed error={error} />;
  if (!data) return null;

  // getRecallDetails() returns the recall row with its lots and patients beside it.
  const recall = data.recall || data;
  const lots = data.quarantined_lots || [];
  // Counted, never listed: see the note at the top of this file.
  const patients = Array.isArray(data.affected_patients) ? data.affected_patients.length : 0;
  const next = nextRecallStatuses(recall.status);

  return (
    <ScrollView contentContainerStyle={styles.pad}>
      <View style={styles.head}>
        <View style={styles.flex}>
          <Text style={styles.title}>{recall.recall_number}</Text>
          <Text style={styles.sub}>{recall.drug_name} · lot {recall.lot_number}</Text>
        </View>
        <Badge token={STATUS_TOKEN[recall.status] || THEME.status.closed} text={(RECALL_STATUSES[recall.status] || recall.status || '').toUpperCase()} />
      </View>

      {flash ? <Notice tone="success" message={flash} /> : null}
      {problem && !moving ? <Notice tone="error" title="Not saved" message={problem} /> : null}

      <View style={styles.facts}>
        <Fact label="Class" value={recall.recall_class} />
        <Fact label="Advisory" value={recall.fda_advisory_ref} />
        <Fact label="Raised" value={recall.initiated_at} />
        <Fact label="By" value={recall.initiated_by_name} />
      </View>
      <Text style={styles.reason}>{recall.reason}</Text>
      {recall.notes ? <Text style={styles.sub}>{recall.notes}</Text> : null}

      <SectionTitle>LOTS PULLED</SectionTitle>
      {!lots.length ? <Text style={styles.sub}>No stock of this lot is on file.</Text> : null}
      {lots.map((l) => (
        <View key={l.id} style={styles.card}>
          <Text style={styles.cell}>lot {l.lot_number} · {l.quantity_on_hand} · {l.warehouse_name}{l.is_active ? '' : ' · locked'}</Text>
          {l.expires_date ? <Text style={styles.sub}>expires {String(l.expires_date).slice(0, 10)}</Text> : null}
        </View>
      ))}

      <SectionTitle>PATIENTS</SectionTitle>
      <Text style={styles.cell}>
        {patients
          ? `${patients} patient(s) were dispensed this lot. Outreach is handled on the desktop, where the list is.`
          : 'No dispensing of this lot is on record.'}
      </Text>

      {next.length ? (
        <>
          <SectionTitle>MOVE THIS RECALL ON</SectionTitle>
          <View style={styles.actions}>
            {next.map((s) => (
              <View key={s} style={styles.action}>
                <SecondaryButton title={RECALL_STATUSES[s]} onPress={() => { setProblem(null); setMoving(s); }} />
              </View>
            ))}
          </View>
        </>
      ) : null}

      <ReasonPrompt
        visible={Boolean(moving)}
        title={moving ? `Mark as "${RECALL_STATUSES[moving]}"?` : ''}
        description={moving === 'closed'
          ? 'Closing ends the recall. Say how it was resolved: stock returned, credit received, none left on the shelf.'
          : 'Add a note for the recall record if there is anything worth keeping.'}
        confirmLabel="Save"
        optional={moving ? !recallNeedsNote(moving) : true}
        busy={update.isPending}
        error={moving ? problem : null}
        onCancel={() => { setMoving(null); setProblem(null); }}
        onConfirm={async (notes) => {
          try {
            const result = await update.mutateAsync({ id: recall.id, status: moving, notes });
            onFlash(result.message || 'Updated.');
            setMoving(null);
          } catch (e) {
            setProblem(firstServerError(e) || e.message);
          }
        }}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  pad: { padding: THEME.spacing.lg, paddingBottom: THEME.spacing.xxxl },
  toolbar: {
    paddingHorizontal: THEME.spacing.lg,
    paddingVertical: THEME.spacing.sm,
    backgroundColor: THEME.colors.cardBg,
    borderBottomWidth: 1,
    borderBottomColor: THEME.colors.borderSubtle,
  },
  head: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: THEME.spacing.md },
  title: { ...THEME.type.heading, color: THEME.colors.textTitle },
  facts: { flexDirection: 'row', flexWrap: 'wrap' },
  reason: { ...THEME.type.body, color: THEME.colors.textValue, marginBottom: THEME.spacing.sm },
  card: {
    marginBottom: THEME.spacing.sm,
    padding: THEME.spacing.md,
    borderRadius: THEME.radius.md,
    backgroundColor: THEME.colors.cardBg,
    borderWidth: 1,
    borderColor: THEME.colors.borderSubtle,
  },
  actions: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -THEME.spacing.xs },
  action: { flexGrow: 1, flexBasis: 180, margin: THEME.spacing.xs },
  mono: { ...THEME.type.mono, color: THEME.colors.textTitle },
  cell: { ...THEME.type.body, color: THEME.colors.textValue },
  sub: { ...THEME.type.small, color: THEME.colors.textLabel, marginTop: 2 },
});
