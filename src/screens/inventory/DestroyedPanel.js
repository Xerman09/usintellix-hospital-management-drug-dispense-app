import React, { useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import DataTable from '../../components/DataTable';
import { Notice } from '../../components/Form';
import { DateRangeFilter } from '../../components/ReportBits';
import { Loading, Failed } from '../../components/InventoryBits';
import { useDestroyed } from '../../query/inventoryQueries';
import { rangeFor } from '../../api/reportViews';
import { THEME } from '../../constants/theme';

/**
 * 13.6 -- Destruction records, READ ONLY.
 *
 * Destroying stock stays an admin job on the desktop (Phase 13 decision):
 * it takes stock out of existence, for controlled drugs it needs a witness,
 * and the pharmacist role is deliberately not granted the write. What the
 * pharmacist does need at the shelf is to see what was destroyed and when --
 * to answer "where did that lot go?" without walking to a desk.
 */
export default function DestroyedPanel() {
  const [preset, setPreset] = useState('quarter');
  const range = rangeFor(preset);
  const { data, isLoading, isError, error } = useDestroyed({ from: range.date_from, to: range.date_to });
  const rows = Array.isArray(data) ? data : [];

  return (
    <View style={styles.flex}>
      <View style={styles.filters}>
        <DateRangeFilter preset={preset} onChange={setPreset} />
        <Notice tone="info" message="Recording a destruction is done by an administrator on the desktop, with the witness present." />
      </View>
      {isLoading ? <Loading /> : isError ? <Failed error={error} /> : (
        <DataTable
          columns={[
            {
              key: 'drug_name',
              title: 'Medicine / lot',
              flex: 2,
              render: (r) => (
                <View>
                  <Text style={styles.cell} numberOfLines={1}>{r.drug_name}</Text>
                  <Text style={styles.sub}>lot {r.lot_number}{r.ndc ? ` · NDC ${r.ndc}` : ''}</Text>
                </View>
              ),
            },
            { key: 'quantity', title: 'Qty', flex: 0.7, align: 'right' },
            { key: 'destroyed_date', title: 'Date', flex: 1 },
            {
              key: 'method',
              title: 'Method / witness',
              flex: 1.6,
              render: (r) => (
                <View>
                  <Text style={styles.cell}>{r.method || '—'}</Text>
                  <Text style={styles.sub}>{r.witness ? `witness ${r.witness}` : 'no witness recorded'}</Text>
                </View>
              ),
            },
          ]}
          rows={rows}
          keyExtractor={(r) => r.id}
          emptyText="Nothing was destroyed in this period."
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  filters: {
    paddingHorizontal: THEME.spacing.lg,
    paddingVertical: THEME.spacing.sm,
    backgroundColor: THEME.colors.cardBg,
    borderBottomWidth: 1,
    borderBottomColor: THEME.colors.borderSubtle,
  },
  cell: { ...THEME.type.body, color: THEME.colors.textValue },
  sub: { ...THEME.type.small, color: THEME.colors.textLabel, marginTop: 2 },
});
