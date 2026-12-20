import { Stack } from 'expo-router';
import React from 'react';

import { STACK_SCREEN_OPTIONS } from '@/constants/navigation';

export default function BroadcastLayout() {
  return (
    <Stack screenOptions={STACK_SCREEN_OPTIONS}>
      <Stack.Screen name="index" />
      <Stack.Screen name="compose" />
      <Stack.Screen name="review" />
      <Stack.Screen name="[id]" />
    </Stack>
  );
}
