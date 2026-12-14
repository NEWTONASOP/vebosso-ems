// ============================================================================
// VEBOSSO EMS — Owner Settings Screen
// ============================================================================

import { Feather } from '@expo/vector-icons';
import Constants from 'expo-constants';
import { useFocusEffect, useRouter } from 'expo-router';
import React from 'react';
import { AppState, ScrollView, Pressable, StyleSheet, View } from 'react-native';
import { Snackbar, Switch, Text } from 'react-native-paper';
import { APP_NAME } from '../../../constants/roles';
import {
  AppRadius,
  AppSpace,
  AppTheme,
  appShadow,
  appSoftShadow,
  screenChrome,
} from '../../../constants/theme';
import { Alert } from '../../../lib/alert';
import { useAuthStore } from '../../../store/authStore';
import { useShallow } from 'zustand/react/shallow';
import { useTabBarStore } from '../../../store/tabBarStore';
import { BugReportSheet } from '../../../components/BugReportSheet';
import { ProfilePhotoEditor } from '../../../components/ProfilePhotoEditor';
import { useWorkStore } from '../../../store/workStore';
import { useSundayReminder } from '../../../lib/useSundayReminder';
import * as BillAlarm from '../../../../modules/bill-alarm';
import { ALARM_HOUR, ALARM_MINUTE, alarmProblems, nextAlarmLabel, syncBillAlarms } from '../../../lib/billAlarms';

export default function OwnerSettingsScreen() {
  const router = useRouter();
  const { signOut, profile } = useAuthStore(useShallow((s) => ({ signOut: s.signOut, profile: s.profile })));
  const { settings, updateSetting } = useWorkStore(useShallow((s) => ({ settings: s.settings, updateSetting: s.updateSetting })));

  const [snackMessage, setSnackMessage] = React.useState('');
  const [reporting, setReporting] = React.useState(false);

  const requireCheckoutApproval = settings['require_checkout_approval'] === 'true';
  const handleToggleCheckout = async () => {
    const result = await updateSetting('require_checkout_approval', requireCheckoutApproval ? 'false' : 'true');
    if (!result.success) {
      setSnackMessage(result.error || 'Failed to update setting. Please try again.');
    }
  };

  const handleSignOut = () => {
    Alert.alert(
      'Sign Out',
      'Are you sure you want to sign out?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Sign Out',
          style: 'destructive',
          onPress: async () => {
            await signOut();
          },
        },
      ]
    );
  };

  return (
    <View style={styles.root}>
      <ScrollView
        style={screenChrome.root}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Opened from the gear on Home (it is no longer in the bottom bar). */}
        <View style={[screenChrome.header, styles.titleRow]}>
          <Pressable
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/(owner)/dashboard'))}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Back"
          >
            <Feather name="chevron-left" size={24} color={AppTheme.ink} />
          </Pressable>
          <Text style={screenChrome.title}>Settings</Text>
        </View>

        {/* Profile card — visual anchor */}
        <View style={styles.profileCard}>
          <ProfilePhotoEditor size={60} color={AppTheme.violet} bg={AppTheme.violetSoft} />
          <View style={styles.profileInfo}>
            <Text style={styles.profileName}>{profile?.full_name}</Text>
            <View style={styles.roleBadge}>
              <View style={styles.roleDot} />
              <Text style={styles.profileRole}>Owner • {profile?.employee_id}</Text>
            </View>
          </View>
        </View>

        {/* Team Management */}
        <Text style={styles.sectionLabel}>Team management</Text>
        <View style={styles.groupedCard}>
          <SettingsRow
            icon="bell"
            iconColor={AppTheme.amber}
            iconBg={AppTheme.amberSoft}
            title="Announcements"
            subtitle="Send announcements to team"
            onPress={() => router.push('/(owner)/settings/announcements')}
          />
          <View style={styles.separator} />
          <SettingsRow
            icon="cpu"
            iconColor={AppTheme.violet}
            iconBg={AppTheme.violetSoft}
            title="Session Management"
            subtitle="View and manage active sessions"
            onPress={() => router.push('/(owner)/settings/session-management')}
          />
          <View style={styles.separator} />
          <SettingsRow
            icon="trash-2"
            iconColor={AppTheme.blue}
            iconBg={AppTheme.blueSoft}
            title="Recycle bin"
            subtitle="Everything deleted in the app — restore it"
            onPress={() => router.push('/(owner)/settings/recycle-bin')}
          />
          <View style={styles.separator} />
          <SettingsRow
            icon="list"
            iconColor={AppTheme.blue}
            iconBg={AppTheme.blueSoft}
            title="Updates"
            subtitle="New features, improvements and fixes"
            onPress={() => router.push('/(owner)/settings/updates')}
          />
          <View style={styles.separator} />
          <SettingsRow
            icon="alert-triangle"
            iconColor={AppTheme.coral}
            iconBg={AppTheme.coralSoft}
            title="Problem reports"
            subtitle="Problems the team reported from the app"
            onPress={() => router.push('/(owner)/settings/bug-reports')}
          />
        </View>

        {/* App Settings */}
        <Text style={styles.sectionLabel}>App settings</Text>
        <View style={styles.groupedCard}>
          <View style={styles.toggleRow}>
            <View style={[styles.iconContainer, { backgroundColor: AppTheme.blueSoft }]}>
              <Feather name="check-square" size={18} color={AppTheme.blue} />
            </View>
            <View style={styles.settingInfo}>
              <Text style={styles.settingTitle}>Require Checkout Approval</Text>
              <Text style={styles.settingSubtitle}>
                Members need approval when ending their day
              </Text>
            </View>
            <Switch
              value={requireCheckoutApproval}
              onValueChange={handleToggleCheckout}
              color={AppTheme.charcoal}
            />
          </View>
          <View style={styles.separator} />
          <SettingsRow
            icon="move"
            iconColor={AppTheme.violet}
            iconBg={AppTheme.violetSoft}
            title="Arrange bottom bar"
            subtitle="Your order on this device · or long-press the bar"
            onPress={() => useTabBarStore.getState().setArranging(true)}
          />
          <View style={styles.separator} />
          <SundaySummaryRow />
          {BillAlarm.isAvailable() ? (
            <>
              <View style={styles.separator} />
              <EventAlarmsRow />
            </>
          ) : null}
        </View>

        {/* Account */}
        <Text style={styles.sectionLabel}>Account</Text>
        <View style={styles.groupedCard}>
          <SettingsRow
            icon="lock"
            iconColor={AppTheme.amber}
            iconBg={AppTheme.amberSoft}
            title="Change Password"
            subtitle="Update your password"
            onPress={() => router.push('/(auth)/change-password')}
          />
          <View style={styles.separator} />
          <SettingsRow
            icon="alert-triangle"
            iconColor={AppTheme.coral}
            iconBg={AppTheme.coralSoft}
            title="Report a problem"
            subtitle="Something not working? Tell us"
            onPress={() => setReporting(true)}
          />
        </View>

        {/* Sign out — visually separated destructive action */}
        <View style={styles.signOutCard}>
          <Pressable
            style={({ pressed }) => [
              styles.settingRow,
              styles.signOutRow,
              pressed && styles.rowPressed,
            ]}
            onPress={handleSignOut}
            accessibilityRole="button"
            accessibilityLabel="Sign Out"
          >
            <View style={[styles.iconContainer, { backgroundColor: AppTheme.coralSoft }]}>
              <Feather name="log-out" size={18} color={AppTheme.coral} />
            </View>
            <View style={styles.settingInfo}>
              <Text style={styles.signOutTitle}>Sign Out</Text>
              <Text style={styles.settingSubtitle}>Log out of your account</Text>
            </View>
            <Feather name="chevron-right" size={16} color={AppTheme.coral} />
          </Pressable>
        </View>

        {/* App Info Footer */}
        <View style={styles.appInfo}>
          <Text style={styles.appName}>{APP_NAME} EMS</Text>
          <Text style={styles.appVersion}>Version {Constants.expoConfig?.version || '1.0.0'}</Text>
        </View>
      </ScrollView>

      {reporting ? <BugReportSheet onDismiss={() => setReporting(false)} onSent={setSnackMessage} /> : null}

      <Snackbar
        visible={!!snackMessage}
        onDismiss={() => setSnackMessage('')}
        duration={4000}
        theme={{ colors: { inverseSurface: AppTheme.charcoal, inverseOnSurface: AppTheme.white } }}
        wrapperStyle={{ marginBottom: 90 }}
      >
        {snackMessage}
      </Snackbar>
    </View>
  );
}

// ============================================================================
// Row Component
// ============================================================================

interface SettingsRowProps {
  icon: string;
  iconColor: string;
  iconBg: string;
  title: string;
  subtitle: string;
  onPress: () => void;
}

/** On/off for the 11:30 AM attendance summary on Sundays. */
function SundaySummaryRow() {
  const { enabled, saving, setEnabled } = useSundayReminder();
  const toggle = async (value: boolean) => {
    const error = await setEnabled(value);
    if (error) Alert.alert(error);
  };
  return (
    <View style={styles.toggleRow}>
      <View style={[styles.iconContainer, { backgroundColor: AppTheme.greenSoft }]}>
        <Feather name="sun" size={18} color={AppTheme.green} />
      </View>
      <View style={styles.settingInfo}>
        <Text style={styles.settingTitle}>Sunday attendance summary</Text>
        <Text style={styles.settingSubtitle}>The 11:30 AM check-in summary, on Sundays too</Text>
      </View>
      <Switch value={enabled} onValueChange={(v) => void toggle(v)} disabled={saving} color={AppTheme.charcoal} />
    </View>
  );
}

/**
 * Event alarms on this phone (Android app): what is set, what the phone still
 * has to allow, and a test alarm.
 */
function EventAlarmsRow() {
  const role = useAuthStore((s) => s.profile?.role);
  const [state, setState] = React.useState(() => ({ problems: alarmProblems(), next: nextAlarmLabel() }));
  const refresh = React.useCallback(() => setState({ problems: alarmProblems(), next: nextAlarmLabel() }), []);
  // Opening Settings, and coming back from the phone's own settings page
  // (the app returns to the foreground — the screen itself never lost focus): look again.
  useFocusEffect(
    React.useCallback(() => {
      void syncBillAlarms(role).then(refresh);
      const sub = AppState.addEventListener('change', (s) => {
        if (s === 'active') void syncBillAlarms(role).then(refresh);
      });
      return () => sub.remove();
    }, [role, refresh]),
  );

  const time = `${ALARM_HOUR}:${String(ALARM_MINUTE).padStart(2, '0')} AM`;
  const subtitle = state.problems.length
    ? `Needs: ${state.problems.map((p) => p.text).join(' · ')}`
    : state.next
      ? `Next: ${state.next}`
      : `Rings on each event day at ${time} · each bill notifies 2 days and 1 day before`;

  const open = () => {
    const fix = state.problems[0];
    Alert.alert(
      'Event alarms',
      `On each day with pending events (client bills and packages) this phone rings like an alarm at ${time}, saying how many there are today. Each bill also gets a notification 2 days and 1 day before, at the same time.` +
        (fix ? `\n\nTo ring properly: ${state.problems.map((p) => p.text).join('; ')}.` : ''),
      [
        ...(fix ? [{ text: 'Allow', onPress: () => BillAlarm.openSettings(fix.which) }] : []),
        {
          text: 'Test (rings in 1 min)',
          onPress: () => {
            BillAlarm.test(60);
            Alert.alert('Test alarm set', 'It rings in about a minute. You can lock the phone to see the alarm screen.');
          },
        },
        { text: 'Close', style: 'cancel' as const },
      ],
    );
  };

  return (
    <SettingsRow
      icon="clock"
      iconColor={state.problems.length ? AppTheme.coral : AppTheme.violet}
      iconBg={state.problems.length ? AppTheme.coralSoft : AppTheme.violetSoft}
      title="Event alarms"
      subtitle={subtitle}
      onPress={open}
    />
  );
}

function SettingsRow({ icon, iconColor, iconBg, title, subtitle, onPress }: SettingsRowProps) {
  return (
    <Pressable
      style={({ pressed }) => [
        styles.settingRow,
        pressed && styles.rowPressed,
      ]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={title}
    >
      <View style={[styles.iconContainer, { backgroundColor: iconBg }]}>
        <Feather name={icon as any} size={18} color={iconColor} />
      </View>
      <View style={styles.settingInfo}>
        <Text style={styles.settingTitle}>{title}</Text>
        <Text style={styles.settingSubtitle}>{subtitle}</Text>
      </View>
      <Feather name="chevron-right" size={16} color={AppTheme.mute} />
    </Pressable>
  );
}

// ============================================================================
// Styles
// ============================================================================

const styles = StyleSheet.create({
  root: { flex: 1 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  scrollContent: {
    paddingBottom: 110,
    width: '100%',
    maxWidth: 600,
    alignSelf: 'center',
  },
  profileCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: AppTheme.card,
    marginHorizontal: AppSpace.screen,
    marginTop: 8,
    borderRadius: AppRadius.hero,
    padding: 20,
    ...appShadow,
    gap: 16,
  },
  profileInfo: {
    flex: 1,
  },
  profileName: {
    fontFamily: 'Inter_700Bold',
    fontSize: 18,
    color: AppTheme.ink,
    letterSpacing: -0.3,
  },
  roleBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
  },
  roleDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: AppTheme.violet,
    marginRight: 6,
  },
  profileRole: {
    fontFamily: 'Inter_500Medium',
    fontSize: 13,
    color: AppTheme.mute,
  },
  sectionLabel: {
    fontFamily: 'Inter_500Medium',
    fontSize: 14,
    color: AppTheme.mute,
    letterSpacing: -0.1,
    paddingHorizontal: AppSpace.screen,
    marginTop: 24,
    marginBottom: 10,
  },
  groupedCard: {
    backgroundColor: AppTheme.card,
    marginHorizontal: AppSpace.screen,
    borderRadius: AppRadius.card,
    overflow: 'hidden',
    ...appSoftShadow,
  },
  signOutCard: {
    backgroundColor: AppTheme.card,
    marginHorizontal: AppSpace.screen,
    marginTop: 16,
    borderRadius: AppRadius.card,
    overflow: 'hidden',
    ...appSoftShadow,
  },
  settingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    minHeight: 56,
    backgroundColor: AppTheme.card,
  },
  signOutRow: {
    backgroundColor: AppTheme.card,
  },
  rowPressed: {
    backgroundColor: AppTheme.soft,
  },
  iconContainer: {
    width: 36,
    height: 36,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 14,
  },
  settingInfo: {
    flex: 1,
    paddingRight: 8,
  },
  settingTitle: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 15,
    color: AppTheme.ink,
    letterSpacing: -0.2,
  },
  settingSubtitle: {
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    color: AppTheme.mute,
    marginTop: 2,
  },
  signOutTitle: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 15,
    color: AppTheme.coral,
    letterSpacing: -0.2,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    minHeight: 56,
    backgroundColor: AppTheme.card,
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: AppTheme.hairline,
    marginLeft: 64,
  },
  appInfo: {
    alignItems: 'center',
    paddingVertical: 36,
  },
  appName: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 12,
    color: AppTheme.mute,
  },
  appVersion: {
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
    color: AppTheme.mute,
    marginTop: 2,
  },
});
