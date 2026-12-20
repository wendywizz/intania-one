import { type Href, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { ErrorState } from '@/components/error-state';
import { NavTopBar } from '@/components/nav-top-bar';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { useToast } from '@/components/toast-provider';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { AppFonts } from '@/constants/fonts';
import { TEXT } from '@/constants/text';
import { type AppColors, useColors, useThemedStyles } from '@/constants/theme';
import { useTheme } from '@/context/ThemeContext';
import {
  type BroadcastErrorKind,
  type Campaign,
  BroadcastError,
  broadcastErrorKind,
  cancelCampaign,
  getCampaign,
} from '@/services/broadcastService';
import {
  DETAIL_POLL_MS,
  audienceSummary,
  cancelOutcome,
  deliveryLine,
  duplicateParams,
  shouldPoll,
} from '@/utils/broadcast-detail';
import { statusChip, timeLabel } from '@/utils/broadcast-format';
import { clearPendingUndo, getPendingUndo } from '@/utils/broadcast-undo';
import { linkLabel } from '@/utils/broadcast-validate';
import { fill } from '@/utils/text-template';

type LoadError = { kind: BroadcastErrorKind | 'not_found' | 'other'; message: string };

function errorOf(e: unknown): LoadError {
  if (e instanceof BroadcastError && e.status === 404) return { kind: 'not_found', message: TEXT.BROADCAST_DETAIL_NOT_FOUND };
  return {
    kind: broadcastErrorKind(e) ?? 'other',
    message: e instanceof Error && e.message ? e.message : TEXT.BROADCAST_ERROR_SERVER,
  };
}

export default function BroadcastDetailScreen() {
  const { isDarkMode } = useTheme();
  const c = useColors();
  const styles = useThemedStyles(makeStyles);
  const { showToast } = useToast();
  const { id: rawId } = useLocalSearchParams<{ id?: string | string[] }>();
  const idText = Array.isArray(rawId) ? rawId[0] : rawId;
  const id = /^\d+$/.test(idText ?? '') ? Number(idText) : null;

  const [campaign, setCampaign] = useState<Campaign | null>(null);
  const [error, setError] = useState<LoadError | null>(id === null ? { kind: 'not_found', message: TEXT.BROADCAST_DETAIL_NOT_FOUND } : null);
  const [refreshing, setRefreshing] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const cancellingNow = useRef(false);
  // Drops the answer of a request that a newer one (poll, refresh, cancel) has overtaken.
  const generation = useRef(0);

  /** `quiet`: a poll or a background reload, which keeps what is on screen if it fails. */
  const load = useCallback(
    async (quiet: boolean): Promise<LoadError | null> => {
      if (id === null) return null;
      const mine = ++generation.current;
      try {
        const next = await getCampaign(id);
        if (mine !== generation.current) return null;
        setCampaign(next);
        setError(null);
        return null;
      } catch (e) {
        if (mine !== generation.current) return null;
        const failure = errorOf(e);
        if (!quiet || failure.kind === 'not_found') setError(failure);
        return failure;
      }
    },
    [id],
  );

  // Reload whenever the screen is (re)entered.
  useFocusEffect(
    useCallback(() => {
      void load(campaign !== null);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [load]),
  );

  // Counts move while it is going out: ask again every 10 s, only while this screen is in front.
  const status = campaign?.status;
  useFocusEffect(
    useCallback(() => {
      if (!status || !shouldPoll(status)) return undefined;
      const timer = setInterval(() => void load(true), DETAIL_POLL_MS);
      return () => clearInterval(timer);
    }, [status, load]),
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    const failure = await load(campaign !== null);
    setRefreshing(false);
    if (failure && campaign) showToast(failure.message, 'error');
  }, [load, campaign, showToast]);

  const onCancel = useCallback(async () => {
    if (id === null || cancellingNow.current) return;
    cancellingNow.current = true;
    setCancelling(true);
    try {
      const answer = await cancelCampaign(id);
      generation.current += 1; // a poll still in flight would bring back the old state
      setCampaign(answer);
      if (getPendingUndo()?.campaignId === id) clearPendingUndo();
      showToast(cancelOutcome(answer) === 'all' ? TEXT.BROADCAST_UNDO_DONE : TEXT.BROADCAST_DETAIL_CANCEL_PARTIAL, 'success');
    } catch (e) {
      if (e instanceof BroadcastError && e.status === 409) {
        // Too late: it is about to go out or already has. Show the real state instead of the stale button.
        showToast(TEXT.BROADCAST_UNDO_UNAVAILABLE, 'error');
        void load(true);
      } else {
        showToast(errorOf(e).message, 'error');
      }
    } finally {
      cancellingNow.current = false;
      setCancelling(false);
      setDialogOpen(false);
    }
  }, [id, load, showToast]);

  const onDuplicate = useCallback(() => {
    if (!campaign) return;
    router.push({ pathname: '/broadcast/compose', params: duplicateParams(campaign) } as unknown as Href);
  }, [campaign]);

  const bar = <NavTopBar title={TEXT.BROADCAST_DETAIL_TITLE} onBackPress={() => (router.canGoBack() ? router.back() : router.replace('/broadcast' as Href))} />;

  if (!campaign) {
    return (
      <ThemedView style={styles.container}>
        <StatusBar style={isDarkMode ? 'light' : 'dark'} />
        {bar}
        {error ? (
          <ErrorState
            variant={error.kind === 'not_found' || error.kind === 'disabled' ? 'empty' : 'error'}
            message={error.message}
            onRetry={error.kind === 'not_found' ? undefined : () => void onRefresh()}
            retrying={refreshing}
          />
        ) : (
          <View style={styles.center}>
            <ActivityIndicator color={c.primary} />
          </View>
        )}
      </ThemedView>
    );
  }

  const chip = statusChip(campaign.status);
  const result = deliveryLine(campaign);
  const when = timeLabel(campaign.occurrences.find((o) => o.status === 'scheduled')?.scheduled_at || campaign.scheduled_at);
  const rounds = campaign.occurrences;

  return (
    <ThemedView style={styles.container}>
      <StatusBar style={isDarkMode ? 'light' : 'dark'} />
      {bar}
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void onRefresh()} tintColor={c.primary} />}
      >
        <Card style={styles.card}>
          <View style={styles.row}>
            <ThemedText type="defaultSemiBold" style={styles.title}>
              {campaign.title}
            </ThemedText>
            <View style={[styles.chip, styles[`chip_${chip.tone}` as const]]}>
              <ThemedText style={[styles.chipText, styles[`chipText_${chip.tone}` as const]]}>{chip.label}</ThemedText>
            </View>
          </View>
          <ThemedText style={styles.body}>{campaign.body}</ThemedText>
          {campaign.status_reason ? <ThemedText style={styles.reason}>{campaign.status_reason}</ThemedText> : null}
        </Card>

        <Card style={styles.card}>
          <Field label={TEXT.BROADCAST_REVIEW_AUDIENCE} value={audienceSummary(campaign)} styles={styles} />
          {when ? (
            <Field
              label={TEXT.BROADCAST_REVIEW_WHEN}
              value={campaign.status === 'scheduled' ? fill(TEXT.BROADCAST_SCHEDULED_AT, { time: when }) : when}
              styles={styles}
            />
          ) : null}
          {campaign.link ? <Field label={TEXT.BROADCAST_REVIEW_LINK} value={linkLabel(campaign.link)} styles={styles} /> : null}
          {result ? <ThemedText style={styles.fieldValue}>{result}</ThemedText> : null}
        </Card>

        {rounds.length > 1 ? (
          <Card style={styles.card}>
            <ThemedText style={styles.heading}>{TEXT.BROADCAST_DETAIL_ROUNDS}</ThemedText>
            {rounds.map((o) => {
              const oc = statusChip(o.status);
              return (
                <View key={o.seq} style={styles.roundRow}>
                  <ThemedText style={styles.roundText}>
                    {fill(TEXT.BROADCAST_REVIEW_ROUND, { n: o.seq + 1, time: timeLabel(o.scheduled_at) })}
                    {o.status === 'sent' || o.status === 'sending' ? ` · ${fill(TEXT.BROADCAST_RESULT, { sent: o.sent_count, total: o.total_devices ?? o.sent_count })}` : ''}
                  </ThemedText>
                  <View style={[styles.chip, styles[`chip_${oc.tone}` as const]]}>
                    <ThemedText style={[styles.chipText, styles[`chipText_${oc.tone}` as const]]}>{oc.label}</ThemedText>
                  </View>
                </View>
              );
            })}
          </Card>
        ) : null}

        <Button title={TEXT.BROADCAST_DETAIL_DUPLICATE} variant="secondary" onPress={onDuplicate} fullWidth />
        {campaign.can_cancel ? (
          <Button title={TEXT.BROADCAST_DETAIL_CANCEL} variant="dangerOutline" onPress={() => setDialogOpen(true)} fullWidth />
        ) : null}
      </ScrollView>

      <ConfirmDialog
        visible={dialogOpen}
        title={TEXT.BROADCAST_DETAIL_CANCEL_TITLE}
        message={TEXT.BROADCAST_DETAIL_CANCEL_MESSAGE}
        confirmLabel={TEXT.BROADCAST_DETAIL_CANCEL}
        cancelLabel={TEXT.BROADCAST_DETAIL_CANCEL_KEEP}
        destructive
        loading={cancelling}
        onConfirm={() => void onCancel()}
        onCancel={() => setDialogOpen(false)}
      />
    </ThemedView>
  );
}

function Field({ label, value, styles }: { label: string; value: string; styles: ReturnType<typeof makeStyles> }) {
  return (
    <View style={styles.field}>
      <ThemedText style={styles.fieldLabel}>{label}</ThemedText>
      <ThemedText style={styles.fieldValue}>{value}</ThemedText>
    </View>
  );
}

const makeStyles = (c: AppColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    content: { padding: 16, paddingBottom: 40, gap: 12 },
    card: { gap: 8 },
    row: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
    title: { flex: 1, fontSize: 18, lineHeight: 26 },
    body: { fontSize: 15, lineHeight: 22, color: c.text },
    reason: { fontSize: 13, lineHeight: 18, color: c.dangerOnSoft },
    heading: { fontSize: 16, lineHeight: 24, color: c.text, fontFamily: AppFonts.psuBold },
    field: { gap: 2 },
    fieldLabel: { fontSize: 13, lineHeight: 18, color: c.textMuted },
    fieldValue: { fontSize: 15, lineHeight: 22, color: c.text },
    roundRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    roundText: { flex: 1, fontSize: 14, lineHeight: 20, color: c.text },
    chip: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 2 },
    chipText: { fontFamily: AppFonts.psuBold, fontSize: 12, lineHeight: 18 },
    chip_success: { backgroundColor: c.successSoft },
    chip_warning: { backgroundColor: c.warningSoft },
    chip_danger: { backgroundColor: c.dangerSoft },
    chip_neutral: { backgroundColor: c.surfaceAlt },
    chipText_success: { color: c.successOnSoft },
    chipText_warning: { color: c.warningOnSoft },
    chipText_danger: { color: c.dangerOnSoft },
    chipText_neutral: { color: c.textMuted },
  });
