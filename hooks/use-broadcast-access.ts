import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import { useAuth } from '@/context/AuthContext';
import { peekBroadcastMe, refreshBroadcastMe } from '@/services/broadcastService';

/**
 * Whether the signed-in person may see the ส่งประกาศ card on the home screen:
 * `/api/broadcast/me` says canBroadcast and the module is switched on.
 *
 * Seeded from the last answer in this session (so the card does not flicker on
 * return) and re-asked every time the screen gains focus. A failed call hides
 * the card quietly - it is an extra, not something to raise an error about.
 */
export function useBroadcastAccess(): boolean {
  const { user } = useAuth();
  const staffId = user?.staffId ?? '';
  const [allowed, setAllowed] = useState(() => {
    const me = staffId ? peekBroadcastMe(staffId) : null;
    return !!me && me.canBroadcast && me.moduleActive;
  });

  useFocusEffect(
    useCallback(() => {
      let current = true;
      if (!staffId) {
        setAllowed(false);
        return undefined;
      }
      void refreshBroadcastMe(staffId).then((me) => {
        if (current) setAllowed(!!me && me.canBroadcast && me.moduleActive);
      });
      return () => {
        current = false;
      };
    }, [staffId]),
  );

  return allowed;
}
