// ============================================================================
// VEBOSSO EMS — Owner Production Layout
// Categories, and a category's items pushed on top, so back returns to the list.
// ============================================================================

import { Stack } from 'expo-router';
import { AppTheme } from '../../../constants/theme';

export const unstable_settings = {
  initialRouteName: 'index',
};

export default function ProductionLayout() {
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: AppTheme.bg },
        animation: 'slide_from_right',
      }}
    />
  );
}
