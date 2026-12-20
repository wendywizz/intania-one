import { StatusBar } from 'expo-status-bar';
import { type Href, router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, View } from 'react-native';

import { EmptyState } from '@/components/empty-state';
import { ErrorState } from '@/components/error-state';
import { NavTopBar } from '@/components/nav-top-bar';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { useToast } from '@/components/toast-provider';
import { Card } from '@/components/ui/card';
import { IconSymbol } from '@/components/ui/icon-symbol';
import { TopTabs } from '@/components/ui/top-tabs';
import { AppFonts } from '@/constants/fonts';
import { boxShadow } from '@/constants/shadows';
import { TEXT } from '@/constants/text';
import { type AppColors, useColors, useThemedStyles } from '@/constants/theme';
import { useTheme } from '@/context/ThemeContext';
import {
  type BroadcastErrorKind,
  type Campaign,
  type CampaignTab,
  BroadcastError,
  broadcastErrorKind,
  cancelCampaign,
  listCampaigns,
} from '@/services/broadcastService';
import { clearPendingUndo, getPendingUndo, undoSecondsLeft } from '@/utils/broadcast-undo';
import {
  type ChipTone,
  audienceLabel,
  cardTime,
  mergePages,
  resultLine,
  statusChip,
  timeLabel,
} from '@/utils/broadcast-format';
import { fill } from '@/utils/text-template';

type TabState = {
  items: Campaign[];
  nextCursor: string | null;
  /** First page not fetched yet. */
  loaded: boolean;
  error: { kind: BroadcastErrorKind | 'other'; message: string } | null;
};

const EMPTY: TabState = { items: [], nextCursor: null, loaded: false, error: null };

function errorOf(e: unknown): NonNullable<TabState['error']> {
  const kind = broadcastErrorKind(e);
  return { kind: kind ?? 'other', message: e instanceof Error ? e.message : TEXT.BROADCAST_ERROR_SERVER };
}

export default function BroadcastScreen() {
  const { isDarkMode } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const c = useColors();
  const { showToast } = useToast();

  const [tab, setTab] = useState<CampaignTab>('scheduled');
  const [state, setState] = useState<Record<CampaignTab, TabState>>({ scheduled: EMPTY, sent: EMPTY });
  const [refreshing, setRefreshing] = useState(false);
  const [paging, setPaging] = useState(false);
  const [pagingFailed, setPagingFailed] = useState(false);
  // Drops the answer of a request that a newer one (tab switch, refresh) has overtaken.
  const generation = useRef(0);
  const pagingNow = useRef(false);

  const hasItems = useRef<Record<CampaignTab, boolean>>({ scheduled: false, sent: false });

  /** Resolves the error of a failed first-page load (null on success or when overtaken). */
  const loadFirst = useCallback(async (which: CampaignTab): Promise<NonNullable<TabState['error']> | null> => {
    const mine = ++generation.current;
    try {
      const page = await listCampaigns(which);
      if (mine !== generation.current) return null;
      hasItems.current[which] = page.items.length > 0;
      setState((s) => ({ ...s, [which]: { items: page.items, nextCursor: page.nextCursor, loaded: true, error: null } }));
      return null;
    } catch (e) {
      if (mine !== generation.current) return null;
      const error = errorOf(e);
      setState((s) => ({ ...s, [which]: { ...s[which], loaded: true, error } }));
      return error;
    }
  }, []);

  // Reload the visible tab whenever the screen is (re)entered or the tab changes.
  useFocusEffect(
    useCallback(() => {
      void loadFirst(tab);
    }, [loadFirst, tab]),
  );

  useEffect(() => {
    setPagingFailed(false);
  }, [tab]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    setPagingFailed(false);
    const failure = await loadFirst(tab);
    setRefreshing(false);
    // With items on screen the error state is not shown, so say it once.
    if (failure && hasItems.current[tab]) showToast(failure.message, 'error');
  }, [loadFirst, tab, showToast]);

  // The next page. `force` is the retry button: it skips the "last page failed" guard
  // (a state update from the same press is not visible yet in this closure).
  const fetchMore = useCallback(async () => {
    const cur = state[tab];
    if (!cur.nextCursor || pagingNow.current || cur.error) return;
    pagingNow.current = true;
    setPagingFailed(false);
    setPaging(true);
    const mine = generation.current;
    try {
      const page = await listCampaigns(tab, cur.nextCursor);
      if (mine !== generation.current) return;
      setState((s) => ({
        ...s,
        [tab]: { ...s[tab], items: mergePages(s[tab].items, page.items), nextCursor: page.nextCursor },
      }));
    } catch (e) {
      if (mine === generation.current) {
        setPagingFailed(true);
        showToast(errorOf(e).message, 'error');
      }
    } finally {
      pagingNow.current = false;
      setPaging(false);
    }
  }, [state, tab, showToast]);

  const loadMore = useCallback(async () => {
    if (pagingFailed) return;
    await fetchMore();
  }, [fetchMore, pagingFailed]);

  // ---- "ส่งแล้ว · เลิกทำ": the 60 s after a send-now (ticket 011) ----
  const [undoLeft, setUndoLeft] = useState(0);
  const [undoing, setUndoing] = useState(false);
  useFocusEffect(
    useCallback(() => {
      const tick = () => setUndoLeft(undoSecondsLeft());
      tick();
      const timer = setInterval(tick, 1000);
      return () => clearInterval(timer);
    }, []),
  );

  const onUndo = useCallback(async () => {
    const pending = getPendingUndo();
    if (!pending || undoing) return;
    setUndoing(true);
    try {
      await cancelCampaign(pending.campaignId);
      clearPendingUndo();
      setUndoLeft(0);
      showToast(TEXT.BROADCAST_UNDO_DONE, 'success');
      void loadFirst(tab);
    } catch (e) {
      if (e instanceof BroadcastError && e.status === 409) {
        // Too late: the cron already took it. Nothing left to undo.
        clearPendingUndo();
        setUndoLeft(0);
        showToast(TEXT.BROADCAST_UNDO_UNAVAILABLE, 'error');
      } else {
        showToast(errorOf(e).message, 'error');
      }
    } finally {
      setUndoing(false);
    }
  }, [undoing, showToast, loadFirst, tab]);

  const current = state[tab];
  // Switching off or no permission makes the whole screen pointless, whichever tab hit it.
  const blocking = state.scheduled.error ?? state.sent.error;
  const fatal = blocking && ['forbidden', 'disabled', 'session'].includes(blocking.kind) ? blocking : null;

  const renderItem = useCallback(
    ({ item }: { item: Campaign }) => <CampaignCard campaign={item} tab={tab} onOpen={() => router.push(`/broadcast/${item.id}` as Href)} />,
    [tab],
  );

  return (
    <ThemedView style={styles.container}>
      <StatusBar style={isDarkMode ? 'light' : 'dark'} />
      <NavTopBar title={TEXT.BROADCAST_MENU_TITLE} backHref="/" />
      {fatal ? (
        <ErrorState
          variant={fatal.kind === 'disabled' ? 'empty' : 'error'}
          title={fatal.kind === 'forbidden' ? TEXT.BROADCAST_MENU_TITLE : undefined}
          message={fatal.message}
          onRetry={() => void onRefresh()}
          retrying={refreshing}
        />
      ) : (
        <>
          <TopTabs
            tabs={[
              { key: 'scheduled', label: TEXT.BROADCAST_TAB_SCHEDULED },
              { key: 'sent', label: TEXT.BROADCAST_TAB_SENT },
            ]}
            activeKey={tab}
            onChange={setTab}
          />
          {!current.loaded ? (
            <View style={styles.center}>
              <ActivityIndicator color={c.primary} />
            </View>
          ) : current.error && current.items.length === 0 ? (
            <ErrorState
              variant="error"
              message={current.error.message}
              onRetry={() => void onRefresh()}
              retrying={refreshing}
            />
          ) : (
            <FlatList
              data={current.items}
              keyExtractor={(item) => String(item.id)}
              renderItem={renderItem}
              contentContainerStyle={styles.list}
              refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void onRefresh()} tintColor={c.primary} />}
              onEndReached={() => void loadMore()}
              onEndReachedThreshold={0.4}
              ListEmptyComponent={
                <EmptyState
                  preset="list"
                  message={tab === 'scheduled' ? TEXT.BROADCAST_EMPTY_SCHEDULED : TEXT.BROADCAST_EMPTY_SENT}
                />
              }
              ListFooterComponent={
                paging ? (
                  <ActivityIndicator style={styles.footer} color={c.primary} />
                ) : pagingFailed ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => void fetchMore()}
                    style={styles.footer}
                  >
                    <ThemedText style={styles.retryText}>{TEXT.BROADCAST_LOAD_MORE_FAILED}</ThemedText>
                  </Pressable>
                ) : null
              }
            />
          )}
          {undoLeft > 0 ? (
            <View style={styles.undoBar} accessibilityLiveRegion="polite">
              <ThemedText style={styles.undoText}>{TEXT.BROADCAST_STATUS_SENT}</ThemedText>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={TEXT.BROADCAST_UNDO_SENT}
                disabled={undoing}
                onPress={() => void onUndo()}
                style={({ pressed }) => [styles.undoButton, (pressed || undoing) && styles.fabPressed]}
              >
                <ThemedText style={styles.undoButtonText}>{fill(TEXT.BROADCAST_UNDO_ACTION, { s: undoLeft })}</ThemedText>
              </Pressable>
            </View>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={TEXT.BROADCAST_NEW_A11Y}
            onPress={() => router.push('/broadcast/compose' as Href)}
            style={({ pressed }) => [styles.fab, pressed && styles.fabPressed]}
          >
            <IconSymbol name="plus" size={26} color={c.textOnPrimary} />
          </Pressable>
        </>
      )}
    </ThemedView>
  );
}

function CampaignCard({ campaign, tab, onOpen }: { campaign: Campaign; tab: CampaignTab; onOpen: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const chip = statusChip(campaign.status);
  const result = resultLine(campaign);
  const audience = audienceLabel(campaign.audience_type);
  const when = timeLabel(cardTime(campaign, tab));
  const toneStyle = styles[`chip_${chip.tone}` as const];
  const toneText = styles[`chipText_${chip.tone}` as const];

  return (
    <Card style={styles.card} accessibilityLabel={`${TEXT.BROADCAST_DETAIL_OPEN_A11Y}: ${campaign.title}`} onPress={onOpen}>
      <View style={styles.row}>
        <ThemedText type="defaultSemiBold" style={styles.title} numberOfLines={2}>
          {campaign.title}
        </ThemedText>
        <View style={[styles.chip, toneStyle]}>
          <ThemedText style={[styles.chipText, toneText]}>{chip.label}</ThemedText>
        </View>
      </View>
      <ThemedText style={styles.body} numberOfLines={2}>
        {campaign.body}
      </ThemedText>
      <ThemedText style={styles.meta}>
        {[audience, when ? (tab === 'scheduled' ? fill(TEXT.BROADCAST_SCHEDULED_AT, { time: when }) : when) : '']
          .filter(Boolean)
          .join(' · ')}
      </ThemedText>
      {result ? <ThemedText style={styles.meta}>{result}</ThemedText> : null}
      {campaign.status_reason ? <ThemedText style={styles.reason}>{campaign.status_reason}</ThemedText> : null}
    </Card>
  );
}

const makeStyles = (c: AppColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    list: { padding: 16, paddingBottom: 112, gap: 12, flexGrow: 1 },
    footer: { paddingVertical: 16, alignItems: 'center' },
    retryText: { color: c.primary, fontFamily: AppFonts.psuBold, fontSize: 14 },
    card: { gap: 6 },
    row: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
    title: { flex: 1, fontSize: 16, lineHeight: 22 },
    body: { fontSize: 14, lineHeight: 20, color: c.textMuted },
    meta: { fontSize: 13, lineHeight: 18, color: c.textMuted },
    reason: { fontSize: 13, lineHeight: 18, color: c.dangerOnSoft },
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
    fab: {
      position: 'absolute',
      right: 20,
      bottom: 28,
      width: 56,
      height: 56,
      borderRadius: 28,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.primary,
      boxShadow: boxShadow(c.shadow, { y: 4, blur: 12, opacity: 0.25 }),
    },
    fabPressed: { opacity: 0.85 },
    undoBar: {
      position: 'absolute',
      left: 16,
      right: 92,
      bottom: 28,
      minHeight: 56,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      paddingLeft: 16,
      paddingRight: 8,
      borderRadius: 14,
      backgroundColor: c.text,
      boxShadow: boxShadow(c.shadow, { y: 4, blur: 12, opacity: 0.25 }),
    },
    undoText: { color: c.background, fontSize: 15, lineHeight: 22, fontFamily: AppFonts.psuBold },
    undoButton: { minHeight: 44, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center' },
    undoButtonText: { color: c.background, fontSize: 15, lineHeight: 22, fontFamily: AppFonts.psuBold, textDecorationLine: 'underline' },
  });

export type { ChipTone };
