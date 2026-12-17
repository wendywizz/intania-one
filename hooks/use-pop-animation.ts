/**
 * usePopAnimation — the app's entrance animation for short action menus.
 *
 * The scrim fades in and the panel scales up in place, instead of the whole
 * panel travelling in from off-screen. A full slide reads as heavier than the
 * choice being made when the menu is only two or three rows tall.
 *
 * Drive the host <Modal> with the returned `isMounted`, not the caller's
 * `visible` — the modal has to outlive the closing animation or it gets ripped
 * off screen the instant `visible` flips to false.
 *
 * Used by components/ui/sheet.tsx (animation="pop") and the photo menu in
 * app/my-profile/index.tsx.
 */
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Platform } from 'react-native';

// react-native-web doesn't support the native animation driver.
const USE_NATIVE_DRIVER = Platform.OS !== 'web';
const IN_MS = 190;
const OUT_MS = 140;
/** How long a closing pop sheet keeps its Modal mounted - for a caller that must
 * not present another Modal until this one is really gone (see
 * components/comp-ot/comp-ot-swap-offer-sheet.tsx). */
export const POP_OUT_MS = OUT_MS;

/** Slack on top of the sheet's own exit, for a slow frame. */
export const AFTER_SHEET_CLOSED_MS = POP_OUT_MS + 80;

/** Resolves once a 'pop' sheet that was just closed has really left the screen.
 * Await it between `setVisible(false)` and presenting anything native (camera,
 * permission alert, photo library, document picker) or another Modal: on iOS
 * UIKit refuses to present over a Modal that is still mounted or dismissing,
 * the picker promise never settles and a transparent Modal is left covering the
 * app, which looks like a frozen app. */
export function afterSheetClosed(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, AFTER_SHEET_CLOSED_MS));
}
const FROM_SCALE = 0.94;

export type PopAnimation = {
  /** Feed this to <Modal visible>, so the exit animation can play out. */
  isMounted: boolean;
  /** Animated style for the full-screen scrim layer. */
  backdropStyle: { opacity: Animated.Value };
  /** Animated style for the panel itself. */
  panelStyle: { transform: { scale: Animated.AnimatedInterpolation<number> }[] };
};

export function usePopAnimation(visible: boolean): PopAnimation {
  const [isMounted, setIsMounted] = useState(visible);
  const progress = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const scale = useRef(
    progress.interpolate({ inputRange: [0, 1], outputRange: [FROM_SCALE, 1] }),
  ).current;

  useEffect(() => {
    if (visible) {
      setIsMounted(true);
      Animated.timing(progress, {
        toValue: 1,
        duration: IN_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: USE_NATIVE_DRIVER,
      }).start();
      return;
    }
    Animated.timing(progress, {
      toValue: 0,
      duration: OUT_MS,
      easing: Easing.in(Easing.cubic),
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start(({ finished }) => {
      // A cancelled run means `visible` flipped back on mid-close; leaving the
      // modal mounted is what lets it animate straight back open.
      if (finished) setIsMounted(false);
    });
  }, [visible, progress]);

  return {
    isMounted,
    backdropStyle: { opacity: progress },
    panelStyle: { transform: [{ scale }] },
  };
}
