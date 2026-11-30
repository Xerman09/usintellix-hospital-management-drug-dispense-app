import React, { useState } from 'react';
import { View, Text, ScrollView, StyleSheet } from 'react-native';
import Badge from '../../components/Badge';
import ReasonPrompt from '../../components/ReasonPrompt';
import { Notice, PrimaryButton, SecondaryButton } from '../../components/Form';
import { Stat, StatRow } from '../../components/ReportBits';
import { Choice, Loading, Failed, SectionTitle } from '../../components/InventoryBits';
import {
  useInventoryOptions, useQuarantine, useQuarantineLogs, useQuarantineScan, useQuarantineRelease,
} from '../../query/inventoryQueries';
import { expiryTone, expiryLabel, canRelease, firstServerError } from '../../api/inventoryViews';
import { THEME } from '../../constants/theme';

/**
 * 13.4 -- Near-expiry quarantine.
 *
 * The lots dispensing refuses because they are inside the near-expiry window
 * (or past it). From here the pharmacist can sweep for newly near-expiry lots
 * without waiting for the nightly run, and release a lot with a documented
 * reason -- a manufacturer's shelf-life extension, say.
 *
 * An EXPIRED lot has no Release button. The backend would accept a reason for
 * it; the tablet does not offer one, because an expired lot back in the
 * dispensable pool is precisely what this lock exists to prevent. It leaves
 * the shelf through destruction or a return, which are desktop jobs.
 */

const TONE = {
  expired: { token: THEME.safety.expired },
  critical: { token: THEME.safety.quarantined },
  warning: { token: THEME.safety.nearExpiry },
};

export default function QuarantinePanel() {
  const [warehouseId, setWarehouseId] = useState(null);
  const [releasing, setReleasing] = useState(null);
  const [confirmScan, setConfirmScan] = useState(false);
  const [flash, setFlash] = useState(null);
  const [problem, setProblem] = useState(null);
  const [showLogs, setShowLogs] = useState(false);

  const options = useInventoryOptions();
  const q = useQuarantine({ warehouse_id: warehouseId });
  const logs = useQuarantineLogs(showLogs);
  const scan = useQuarantineScan();
  const release = useQuarantineRelease();

  const runScan = async () => {
    setProblem(null);
    try {
      const result = await scan.mutateAsync({});
      setFlash(result.message || 'Scan complete.');
    } catch (e) {
      setProblem(firstServerError(e) || e.message);
    }
    setConfirmScan(false);
  };

  const lots = q.data?.lots || [];
  const stats = q.data?.stats || {};
  const threshold = q.data?.settings?.near_expiry_days;

  return (
    <ScrollView contentContainerStyle={styles.pad}>
      {flash ? <Notice tone="success" message={flash} /> : null}
      {problem && !releasing ? <Notice tone="error" title="Not done" message={problem} /> : null}

      <Choice
        label="Location"
        options={options.data?.warehouses || []}
        value={warehouseId}
        onChange={setWarehouseId}
        allowNone
        noneLabel="All locations"
      />

      {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : (
        <>
          <StatRow>
            <Stat label="Locked lots" value={stats.total_quarantined_lots} />
            <Stat label="Expired" value={stats.expired_count} severity={Number(stats.expired_count) > 0 ? 'stop' : 'ok'} />
            <Stat label="Under 30 days" value={stats.under_30_days_count} severity={Number(stats.under_30_days_count) > 0 ? 'warn' : 'none'} />
            <Stat label={`Under ${threshold || 60} days`} value={stats.under_60_days_count} />
          </StatRow>

          <View style={styles.scanBar}>
            {confirmScan ? (
              <View style={styles.confirm}>
                <Text style={styles.cellStrong}>Run the near-expiry sweep now?</Text>
                <Text style={styles.sub}>
                  Every lot at every location expiring within {threshold || 60} days is locked, so dispensing stops offering it.
                  The nightly sweep does the same thing.
                </Text>
                <View style={styles.actions}>
                  <View style={styles.action}><SecondaryButton title="Back" onPress={() => setConfirmScan(false)} disabled={scan.isPending} /></View>
                  <View style={styles.action}><PrimaryButton title="Run sweep" onPress={runScan} busy={scan.isPending} /></View>
                </View>
              </View>
            ) : (
              <View style={styles.actions}>
                <View style={styles.action}><PrimaryButton title="Run near-expiry sweep" onPress={() => setConfirmScan(true)} /></View>
                <View style={styles.action}><SecondaryButton title={showLogs ? 'Hide sweep log' : 'Sweep log'} onPress={() => setShowLogs((s) => !s)} /></View>
              </View>
            )}
          </View>

          {showLogs ? <SweepLog logs={logs} /> : null}

          <SectionTitle>LOCKED LOTS</SectionTitle>
          {!lots.length ? <Text style={styles.empty}>Nothing is in quarantine{warehouseId ? ' here' : ''}.</Text> : null}
          {lots.map((lot) => {
            const tone = expiryTone(lot);
            return (
              <View key={lot.id} style={styles.card}>
                <View style={styles.row}>
                  <View style={styles.flex}>
                    <Text style={styles.cellStrong}>{lot.drug_name}{lot.strength ? ` ${lot.strength}` : ''}</Text>
                    <Text style={styles.sub}>
                      lot {lot.lot_number} · {lot.quantity_on_hand} {lot.unit_name} · {lot.warehouse_name}
                    </Text>
                    <Text style={styles.sub}>{lot.quarantine_reason}{lot.quarantined_by_name ? ` · by ${lot.quarantined_by_name}` : ''}</Text>
                  </View>
                  <View style={styles.right}>
                    <Badge token={(TONE[tone] || TONE.warning).token} text={expiryLabel(lot.days_until_expiry).toUpperCase()} size="sm" />
                    {canRelease(lot) ? (
                      <View style={styles.releaseBtn}>
                        <SecondaryButton title="Release" onPress={() => { setProblem(null); setReleasing(lot); }} />
                      </View>
                    ) : (
                      <Text style={styles.stop}>Expired: cannot be released here</Text>
                    )}
                  </View>
                </View>
              </View>
            );
          })}
        </>
      )}

      <ReasonPrompt
        visible={Boolean(releasing)}
        title={releasing ? `Release lot ${releasing.lot_number}?` : ''}
        description={
          releasing
            ? `${releasing.drug_name} becomes dispensable again (${expiryLabel(releasing.days_until_expiry)}). The reason is kept on the lot and in the quarantine log: say what makes it safe, e.g. the manufacturer's extension letter.`
            : ''
        }
        confirmLabel="Release lot"
        busy={release.isPending}
        error={releasing ? problem : null}
        onCancel={() => { setReleasing(null); setProblem(null); }}
        onConfirm={async (reason) => {
          try {
            const result = await release.mutateAsync({ lotId: releasing.id, reason });
            setFlash(result.message || 'Released.');
            setReleasing(null);
          } catch (e) {
            setProblem(firstServerError(e) || e.message);
          }
        }}
      />
    </ScrollView>
  );
}

const SWEEP_TYPES = {
  cron_nightly: 'Nightly sweep',
  manual_scan: 'Manual sweep',
  lot_update: 'Lot changed',
  quarantine_release: 'Released',
};

function SweepLog({ logs }) {
  if (logs.isLoading) return <Loading />;
  if (logs.isError) return <Failed error={logs.error} />;
  const rows = Array.isArray(logs.data) ? logs.data : [];
  if (!rows.length) return <Text style={styles.empty}>No sweeps recorded yet.</Text>;
  return (
    <View style={styles.card}>
      {rows.slice(0, 10).map((r) => (
        <Text key={r.id} style={styles.sub}>
          {r.executed_at} · {SWEEP_TYPES[r.execution_type] || r.execution_type}
          {r.executed_by_name ? ` by ${r.executed_by_name}` : ''}
          {` · ${Number(r.lots_quarantined_count || 0)} locked`}
          {r.summary_notes ? ` · ${r.summary_notes}` : ''}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  pad: { padding: THEME.spacing.lg, paddingBottom: THEME.spacing.xxxl },
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'flex-start' },
  right: { alignItems: 'flex-end', minWidth: 170 },
  releaseBtn: { width: 160, marginTop: THEME.spacing.sm },
  scanBar: { marginTop: THEME.spacing.md },
  card: {
    marginBottom: THEME.spacing.sm,
    padding: THEME.spacing.md,
    borderRadius: THEME.radius.md,
    backgroundColor: THEME.colors.cardBg,
    borderWidth: 1,
    borderColor: THEME.colors.borderSubtle,
  },
  confirm: {
    padding: THEME.spacing.lg,
    borderRadius: THEME.radius.lg,
    borderWidth: 2,
    borderColor: THEME.colors.brandBlue,
    backgroundColor: THEME.colors.cardBg,
  },
  actions: { flexDirection: 'row', marginTop: THEME.spacing.md, marginHorizontal: -THEME.spacing.xs },
  action: { flex: 1, marginHorizontal: THEME.spacing.xs },
  cellStrong: { ...THEME.type.bodyStrong, color: THEME.colors.textTitle },
  sub: { ...THEME.type.small, color: THEME.colors.textLabel, marginTop: 2 },
  stop: { ...THEME.type.small, color: THEME.safety.expired.fg, fontWeight: '700', marginTop: THEME.spacing.sm, textAlign: 'right' },
  empty: { ...THEME.type.body, color: THEME.colors.textDim, marginVertical: THEME.spacing.md },
});
