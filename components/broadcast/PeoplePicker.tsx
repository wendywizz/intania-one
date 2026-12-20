import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { RecipientChip } from '@/components/broadcast/RecipientChip';
import { ThemedText } from '@/components/themed-text';
import { IconSymbol } from '@/components/ui/icon-symbol';
import { TextField } from '@/components/ui/text-field';
import { AppFonts } from '@/constants/fonts';
import { TEXT } from '@/constants/text';
import { type AppColors, useColors, useThemedStyles } from '@/constants/theme';
import { type BroadcastPerson, searchPeople } from '@/services/broadcastService';
import { INDIVIDUALS_MAX } from '@/utils/broadcast-validate';
import { fill } from '@/utils/text-template';

/** Wait for a pause in typing before asking the server. */
const SEARCH_DEBOUNCE_MS = 400;
const MIN_QUERY = 2;

type Props = {
  people: BroadcastPerson[];
  onChange: (next: BroadcastPerson[]) => void;
};

type Result = { state: 'idle' | 'loading' | 'done' | 'error'; items: BroadcastPerson[] };

/** Search people by name and collect them as chips, up to INDIVIDUALS_MAX. */
export function PeoplePicker({ people, onChange }: Props) {
  const c = useColors();
  const styles = useThemedStyles(makeStyles);
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<Result>({ state: 'idle', items: [] });
  // A slower answer to an older query must not overwrite the newer one.
  const generation = useRef(0);

  useEffect(() => {
    const q = query.trim();
    const mine = ++generation.current;
    if (q.length < MIN_QUERY) {
      setResult({ state: 'idle', items: [] });
      return undefined;
    }
    setResult((r) => ({ state: 'loading', items: r.items }));
    const timer = setTimeout(() => {
      searchPeople(q)
        .then((items) => {
          if (mine === generation.current) setResult({ state: 'done', items });
        })
        .catch(() => {
          if (mine === generation.current) setResult({ state: 'error', items: [] });
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query]);

  const chosen = new Set(people.map((p) => p.owner));
  const full = people.length >= INDIVIDUALS_MAX;

  const toggle = (person: BroadcastPerson) => {
    if (chosen.has(person.owner)) onChange(people.filter((p) => p.owner !== person.owner));
    else if (!full) onChange([...people, person]);
  };

  return (
    <View style={styles.wrap}>
      <TextField
        value={query}
        onChangeText={setQuery}
        placeholder={TEXT.BROADCAST_PEOPLE_SEARCH}
        autoCorrect={false}
        autoCapitalize="none"
        returnKeyType="search"
      />

      {result.state === 'loading' ? <ActivityIndicator color={c.primary} style={styles.loading} /> : null}
      {result.state === 'error' ? <ThemedText style={styles.error}>{TEXT.BROADCAST_PEOPLE_FAILED}</ThemedText> : null}
      {result.state === 'done' && result.items.length === 0 ? (
        <ThemedText style={styles.muted}>{TEXT.BROADCAST_PEOPLE_NONE}</ThemedText>
      ) : null}

      {result.items.length > 0 && result.state !== 'error' ? (
        <View style={styles.results}>
          {result.items.map((person) => {
            const active = chosen.has(person.owner);
            const blocked = !active && full;
            return (
              <Pressable
                key={person.owner}
                accessibilityRole="button"
                accessibilityState={{ selected: active, disabled: blocked }}
                disabled={blocked}
                onPress={() => toggle(person)}
                style={[styles.row, blocked && styles.rowBlocked]}
              >
                <View style={styles.rowText}>
                  <ThemedText style={styles.name} numberOfLines={2}>
                    {person.name}
                  </ThemedText>
                  {person.dept_name ? (
                    <ThemedText style={styles.detail} numberOfLines={1}>
                      {person.dept_name}
                    </ThemedText>
                  ) : null}
                  {!person.hasDevice ? (
                    <View style={styles.badge}>
                      <IconSymbol name="exclamationmark.triangle.fill" size={12} color={c.warningOnSoft} />
                      <ThemedText style={styles.badgeText}>{TEXT.BROADCAST_NO_DEVICE_BADGE}</ThemedText>
                    </View>
                  ) : null}
                </View>
                {active ? <IconSymbol name="checkmark" size={18} color={c.primary} /> : null}
              </Pressable>
            );
          })}
        </View>
      ) : null}

      <ThemedText style={[styles.muted, full && styles.error]}>
        {full
          ? fill(TEXT.BROADCAST_PEOPLE_MAX, { n: INDIVIDUALS_MAX })
          : fill(TEXT.BROADCAST_PEOPLE_COUNT, { n: people.length, max: INDIVIDUALS_MAX })}
      </ThemedText>

      {people.length > 0 ? (
        <View style={styles.chips}>
          {people.map((person) => (
            <RecipientChip
              key={person.owner}
              label={person.name}
              detail={person.dept_name}
              noDevice={!person.hasDevice}
              removeA11yLabel={fill(TEXT.BROADCAST_DEPT_REMOVE_A11Y, { name: person.name })}
              onRemove={() => onChange(people.filter((p) => p.owner !== person.owner))}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

const makeStyles = (c: AppColors) =>
  StyleSheet.create({
    wrap: { gap: 8 },
    loading: { alignSelf: 'flex-start', paddingVertical: 4 },
    muted: { fontSize: 13, lineHeight: 18, color: c.textMuted },
    error: { fontSize: 13, lineHeight: 18, color: c.dangerOnSoft },
    results: {
      borderRadius: 12,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
      backgroundColor: c.surface,
      overflow: 'hidden',
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      minHeight: 48,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.border,
    },
    rowBlocked: { opacity: 0.45 },
    rowText: { flex: 1, gap: 2 },
    name: { fontSize: 14, lineHeight: 20, color: c.text, fontFamily: AppFonts.psuBold },
    detail: { fontSize: 12, lineHeight: 16, color: c.textMuted },
    badge: {
      flexDirection: 'row',
      alignItems: 'center',
      alignSelf: 'flex-start',
      gap: 4,
      paddingHorizontal: 8,
      borderRadius: 10,
      backgroundColor: c.warningSoft,
    },
    badgeText: { fontSize: 12, lineHeight: 18, color: c.warningOnSoft, fontFamily: AppFonts.psuBold },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  });
