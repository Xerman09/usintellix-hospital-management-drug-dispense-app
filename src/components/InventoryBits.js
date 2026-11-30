import React, { useMemo, useState } from 'react';
import { View, Text, TextInput, Pressable, ScrollView, ActivityIndicator, StyleSheet } from 'react-native';
import { Notice } from './Form';
import { THEME } from '../constants/theme';

/**
 * Shared furniture for the inventory screens (Phase 13).
 */

export function Loading() {
  return (
    <View style={styles.centre}>
      <ActivityIndicator size="large" color={THEME.colors.brandBlue} />
    </View>
  );
}

export function Failed({ error, title = 'Could not load this' }) {
  return (
    <View style={styles.centre}>
      <Notice tone="error" title={title} message={error?.message || 'Unknown error.'} />
    </View>
  );
}

/**
 * Pick one of a short list (locations, suppliers, reasons). Tappable chips
 * rather than a dropdown: a dropdown on Android is two taps and a scroll for
 * something that fits on one line of a landscape tablet.
 */
export function Choice({ label, options, value, onChange, error, allowNone = false, noneLabel = 'None' }) {
  const list = Array.isArray(options) ? options : [];
  return (
    <View style={styles.block}>
      {label ? <Text style={styles.label}>{label.toUpperCase()}</Text> : null}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {allowNone ? <Chip label={noneLabel} active={value === null || value === '' || value === undefined} onPress={() => onChange(null)} /> : null}
        {list.map((o) => {
          const id = o.id ?? o.value;
          return (
            <Chip
              key={String(id)}
              label={o.name ?? o.label}
              active={value !== null && value !== undefined && String(value) === String(id)}
              disabled={o.disabled}
              onPress={() => onChange(id)}
            />
          );
        })}
      </ScrollView>
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

function Chip({ label, active, onPress, disabled }) {
  return (
    <Pressable
      onPress={disabled ? undefined : onPress}
      disabled={disabled}
      accessibilityRole="radio"
      accessibilityState={{ selected: active, disabled }}
      style={({ pressed }) => [styles.chip, active && styles.chipActive, pressed && !active && styles.chipPressed, disabled && styles.chipDisabled]}
    >
      <Text style={[styles.chipLabel, active && styles.chipLabelActive, disabled && styles.chipLabelDisabled]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

/**
 * Search a long list (the drug catalog) and pick one. Shows the choice once
 * made, with a way to change it, so the pharmacist can always see what the
 * receipt or line is FOR -- the one field on these forms that must not be
 * wrong.
 */
export function SearchPick({ label, items, value, onChange, error, placeholder = 'Type to search', describe, max = 8 }) {
  const [q, setQ] = useState('');
  const list = useMemo(() => (Array.isArray(items) ? items : []), [items]);
  const chosen = list.find((i) => String(i.id) === String(value));

  const matches = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return [];
    return list.filter((i) => String(i.name || '').toLowerCase().includes(needle)).slice(0, max);
  }, [q, list, max]);

  if (chosen) {
    return (
      <View style={styles.block}>
        {label ? <Text style={styles.label}>{label.toUpperCase()}</Text> : null}
        <View style={styles.chosen}>
          <View style={styles.flex}>
            <Text style={styles.chosenName}>{chosen.name}</Text>
            {describe ? <Text style={styles.chosenMeta}>{describe(chosen)}</Text> : null}
          </View>
          <Pressable onPress={() => { onChange(null); setQ(''); }} accessibilityRole="button" style={styles.change}>
            <Text style={styles.changeText}>Change</Text>
          </Pressable>
        </View>
        {error ? <Text style={styles.error}>{error}</Text> : null}
      </View>
    );
  }

  return (
    <View style={styles.block}>
      {label ? <Text style={styles.label}>{label.toUpperCase()}</Text> : null}
      <TextInput
        value={q}
        onChangeText={setQ}
        placeholder={placeholder}
        placeholderTextColor={THEME.colors.textDim}
        autoCorrect={false}
        style={[styles.input, error && styles.inputError]}
      />
      {matches.map((m) => (
        <Pressable
          key={m.id}
          onPress={() => { onChange(m.id); setQ(''); }}
          style={({ pressed }) => [styles.match, pressed && styles.chipPressed]}
          accessibilityRole="button"
        >
          <Text style={styles.matchName}>{m.name}</Text>
          {describe ? <Text style={styles.chosenMeta}>{describe(m)}</Text> : null}
        </Pressable>
      ))}
      {q.trim() && !matches.length ? <Text style={styles.hint}>Nothing matches “{q.trim()}”.</Text> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

/** A labelled read-only value, for detail panes. */
export function Fact({ label, value, mono = false }) {
  return (
    <View style={styles.fact}>
      <Text style={styles.factLabel}>{String(label).toUpperCase()}</Text>
      <Text style={[styles.factValue, mono && styles.mono]}>{value === null || value === undefined || value === '' ? '—' : String(value)}</Text>
    </View>
  );
}

export function SectionTitle({ children }) {
  return <Text style={styles.section}>{children}</Text>;
}

const styles = StyleSheet.create({
  centre: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: THEME.spacing.xxl },
  flex: { flex: 1 },
  block: { marginBottom: THEME.spacing.md },
  label: { ...THEME.type.label, color: THEME.colors.textLabel, marginBottom: THEME.spacing.xs },
  error: { ...THEME.type.small, color: THEME.colors.error, marginTop: THEME.spacing.xs },
  hint: { ...THEME.type.small, color: THEME.colors.textDim, marginTop: THEME.spacing.xs },

  chips: { paddingVertical: THEME.spacing.xs, paddingRight: THEME.spacing.lg },
  chip: {
    minHeight: THEME.touch.min,
    justifyContent: 'center',
    paddingHorizontal: THEME.spacing.md,
    marginRight: THEME.spacing.sm,
    maxWidth: 260,
    borderRadius: THEME.radius.pill,
    borderWidth: 1,
    borderColor: THEME.colors.borderStrong,
    backgroundColor: THEME.colors.cardBg,
  },
  chipActive: { backgroundColor: THEME.colors.brandDark, borderColor: THEME.colors.brandDark },
  chipPressed: { backgroundColor: THEME.colors.rowSelected },
  chipDisabled: { backgroundColor: THEME.colors.btnDisabledBg, borderColor: THEME.colors.btnDisabledBg },
  chipLabel: { ...THEME.type.small, fontWeight: '600', color: THEME.colors.textValue },
  chipLabelActive: { color: THEME.colors.textOnDark },
  chipLabelDisabled: { color: THEME.colors.btnDisabledText },

  input: {
    minHeight: THEME.touch.comfortable,
    paddingHorizontal: THEME.spacing.md,
    borderWidth: 2,
    borderColor: THEME.colors.inputBorder,
    borderRadius: THEME.radius.md,
    backgroundColor: THEME.colors.inputBg,
    ...THEME.type.body,
    color: THEME.colors.textTitle,
  },
  inputError: { borderColor: THEME.colors.error },
  match: {
    minHeight: THEME.touch.min,
    justifyContent: 'center',
    paddingHorizontal: THEME.spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: THEME.colors.borderSubtle,
    backgroundColor: THEME.colors.cardBg,
  },
  matchName: { ...THEME.type.body, color: THEME.colors.textValue },
  chosen: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: THEME.touch.comfortable,
    padding: THEME.spacing.md,
    borderRadius: THEME.radius.md,
    borderWidth: 2,
    borderColor: THEME.colors.brandBlue,
    backgroundColor: THEME.colors.cardBg,
  },
  chosenName: { ...THEME.type.bodyStrong, color: THEME.colors.textTitle },
  chosenMeta: { ...THEME.type.small, color: THEME.colors.textLabel, marginTop: 2 },
  change: { minHeight: THEME.touch.min, justifyContent: 'center', paddingHorizontal: THEME.spacing.md },
  changeText: { ...THEME.type.bodyStrong, color: THEME.colors.brandBlue },

  fact: { minWidth: 140, marginRight: THEME.spacing.lg, marginBottom: THEME.spacing.md },
  factLabel: { ...THEME.type.label, fontSize: 11, color: THEME.colors.textLabel },
  factValue: { ...THEME.type.body, color: THEME.colors.textValue, marginTop: 2 },
  mono: { ...THEME.type.mono },

  section: { ...THEME.type.label, color: THEME.colors.textLabel, marginTop: THEME.spacing.lg, marginBottom: THEME.spacing.sm },
});
