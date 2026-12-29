import * as Device from 'expo-device';
import { Platform } from 'react-native';
import { supabase } from './supabase';

function deviceLabel() {
  if (Platform.OS !== 'web') return Device.modelName || Platform.OS;
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  const browser = /Edg/.test(ua) ? 'Edge' : /Firefox/.test(ua) ? 'Firefox'
    : /Chrome/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : 'Browser';
  const os = ua.match(/Android|iPhone|iPad|Windows|Macintosh|Linux/)?.[0];
  return os ? browser + ' on ' + os : browser;
}

// A timeout, offline connection or missing migration is not a revocation.
export async function loginRevoked(register = false) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const request = register
      ? supabase.rpc('register_login_device', { device_label: deviceLabel() })
      : supabase.rpc('login_is_live');
    const { data, error } = await request.abortSignal(controller.signal);
    return !error && data === false;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export function watchLogin(userId: string, onRevoked: () => void) {
  let stopped = false;
  const check = async (register: boolean) => {
    if (await loginRevoked(register) && !stopped) onRevoked();
  };
  // Register even if the network blocks WebSockets. Re-check after subscription
  // to close the gap between the initial check and receiving live events.
  void check(true);
  const channel = supabase.channel('login-device-' + userId)
    .on('postgres_changes', {
      event: 'UPDATE', schema: 'public', table: 'login_devices', filter: 'user_id=eq.' + userId,
    }, () => void check(false))
    .subscribe(status => {
      if (status === 'SUBSCRIBED') void check(true);
    });
  return () => {
    stopped = true;
    void supabase.removeChannel(channel);
  };
}
