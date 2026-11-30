import React, { useState } from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet } from 'react-native';
import ReceivePanel from './inventory/ReceivePanel';
import TransfersPanel from './inventory/TransfersPanel';
import CountsPanel from './inventory/CountsPanel';
import QuarantinePanel from './inventory/QuarantinePanel';
import RecallsPanel from './inventory/RecallsPanel';
import DestroyedPanel from './inventory/DestroyedPanel';
import { THEME } from '../constants/theme';

/**
 * Phase 13 -- pharmacy inventory on the tablet.
 *
 * Stock work that is genuinely better standing at the shelf than at a desk:
 * receiving a delivery box by box, moving stock between locations, counting a
 * shelf, clearing near-expiry lots and working a recall.
 *
 * What is NOT here, deliberately: destroying stock and approving a count. Both
 * stay with an administrator (or the accountant, for counts) on the desktop --
 * the pharmacist role is not granted either, and the person who counted a shelf
 * must never be the one who approves the adjustment.
 */

const TABS = [
  { key: 'receive', label: 'Receive' },
  { key: 'transfers', label: 'Transfers' },
  { key: 'counts', label: 'Counts' },
  { key: 'quarantine', label: 'Quarantine' },
  { key: 'recalls', label: 'Recalls' },
  { key: 'destroyed', label: 'Destroyed' },
];

const PANELS = {
  receive: ReceivePanel,
  transfers: TransfersPanel,
  counts: CountsPanel,
  quarantine: QuarantinePanel,
  recalls: RecallsPanel,
  destroyed: DestroyedPanel,
};

export default function InventoryScreen() {
  const [tab, setTab] = useState('receive');
  const Panel = PANELS[tab];

  return (
    <View style={styles.page}>
      <View style={styles.header}>
        <Text style={styles.title}>Pharmacy inventory</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabs}>
          {TABS.map((t) => {
            const active = t.key === tab;
            return (
              <Pressable
                key={t.key}
                onPress={() => setTab(t.key)}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                style={({ pressed }) => [styles.tab, active && styles.tabActive, pressed && !active && styles.tabPressed]}
              >
                <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>{t.label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
      {/* key: switching tabs remounts the panel, so a half-typed receipt or
          count never leaks into another tab's state. */}
      <View style={styles.flex}>
        <Panel key={tab} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: THEME.colors.pageBg },
  flex: { flex: 1 },
  header: {
    paddingHorizontal: THEME.spacing.lg,
    paddingTop: THEME.spacing.md,
    backgroundColor: THEME.colors.cardBg,
    borderBottomWidth: 1,
    borderBottomColor: THEME.colors.borderSubtle,
  },
  title: { ...THEME.type.heading, color: THEME.colors.textTitle },
  tabs: { paddingVertical: THEME.spacing.sm },
  tab: {
    minHeight: THEME.touch.min,
    justifyContent: 'center',
    paddingHorizontal: THEME.spacing.md,
    marginRight: THEME.spacing.sm,
    borderRadius: THEME.radius.pill,
    borderWidth: 1,
    borderColor: THEME.colors.borderStrong,
  },
  tabActive: { backgroundColor: THEME.colors.brandDark, borderColor: THEME.colors.brandDark },
  tabPressed: { backgroundColor: THEME.colors.rowSelected },
  tabLabel: { ...THEME.type.small, fontWeight: '600', color: THEME.colors.textValue },
  tabLabelActive: { color: THEME.colors.textOnDark },
});
