// ============================================================================
// VEBOSSO EMS — Member Tab Layout
// ============================================================================

import { Tabs } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { Platform } from 'react-native';
import { CustomTabBar, useDesktopSceneStyle } from '../../components/CustomTabBar';
import { PermissionGate } from '../../components/PermissionGate';
import { AppTheme, RoleAccent, SIDEBAR_WIDTH } from '../../constants/theme';
import { useResponsive } from '../../lib/responsive';

export default function MemberLayout() {
  const { isDesktop } = useResponsive();
  const desktopScene = useDesktopSceneStyle();

  return (
    <PermissionGate>
      <Tabs
        tabBar={(props) => <CustomTabBar {...props} />}
        screenOptions={{
          headerShown: false,
          tabBarActiveTintColor: RoleAccent.member.color,
          tabBarInactiveTintColor: AppTheme.mute,
          sceneStyle: [{ backgroundColor: AppTheme.bg }, desktopScene],
        }}
      >
        <Tabs.Screen
          name="home"
          options={{
            title: 'Home',
            tabBarIcon: ({ color, size }) => (
              <Feather name="home" color={color} size={size} />
            ),
          }}
        />
        <Tabs.Screen
          name="tasks"
          options={{
            title: 'Tasks',
            tabBarIcon: ({ color, size }) => (
              <Feather name="check-square" color={color} size={size} />
            ),
          }}
        />
        <Tabs.Screen
          name="history"
          options={{
            title: 'History',
            tabBarIcon: ({ color, size }) => (
              <Feather name="calendar" color={color} size={size} />
            ),
          }}
        />
        <Tabs.Screen
          name="announcements"
          options={{
            title: 'News',
            tabBarIcon: ({ color, size }) => (
              <Feather name="bell" color={color} size={size} />
            ),
          }}
        />
        <Tabs.Screen
          name="profile"
          options={{
            title: 'Profile',
            tabBarIcon: ({ color, size }) => (
              <Feather name="user" color={color} size={size} />
            ),
          }}
        />
        <Tabs.Screen
          name="leaves"
          options={{
            href: null,
          }}
        />
        <Tabs.Screen
          name="venues"
          options={{
            href: null,
          }}
        />
        {/* Bills and Accounts: only for people the owner gave them to, opened from home. */}
        <Tabs.Screen
          name="bills"
          options={{
            href: null,
          }}
        />
        <Tabs.Screen
          name="accounts"
          options={{
            href: null,
          }}
        />
        <Tabs.Screen
          name="leads"
          options={{
            href: null,
          }}
        />
        <Tabs.Screen
          name="notifications"
          options={{
            href: null,
          }}
        />
        {/* Production orders shared with them, opened from home. */}
        <Tabs.Screen
          name="orders"
          options={{
            href: null,
          }}
        />
      </Tabs>
    </PermissionGate>
  );
}
