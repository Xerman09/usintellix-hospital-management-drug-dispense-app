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
  // Tabs opened so far. Each panel is mounted the first time its tab is
  // opened and then kept, hidden, while another tab is showing.
  const [opened, setOpened] = useState(['receive']);

  const open = (key) => {
    setTab(key);
    setOpened((prev) => (prev.includes(key) ? prev : [...prev, key]));
  };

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
                onPress={() => open(t.key)}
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
      {/* Every panel is its own component instance, so state never leaks
          between tabs. They are no longer remounted on each switch: that
          silently threw away a half-filled receipt or count edits when the
          pharmacist glanced at another tab. A hidden panel keeps its state
          (display: none) and comes back exactly as it was left. */}
      {TABS.filter((t) => opened.includes(t.key)).map((t) => {
        const Panel = PANELS[t.key];
        const active = t.key === tab;
        return (
          <View
            key={t.key}
            style={[styles.flex, !active && styles.hidden]}
            accessibilityElementsHidden={!active}
            importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
          >
            <Panel />
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: THEME.colors.pageBg },
  flex: { flex: 1 },
  hidden: { display: 'none' },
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
