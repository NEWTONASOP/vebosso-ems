// ============================================================================
// VEBOSSO EMS — Version Check & In-App APK Update
// ============================================================================

import * as Application from 'expo-application';
import Constants from 'expo-constants';
import * as FileSystem from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';
import { Linking, Platform } from 'react-native';
import { supabase } from './supabase';

interface VersionCheckResult {
  needsUpdate: boolean;
  currentVersion: string;
  latestVersion: string;
  downloadUrl?: string;
}

export type DownloadProgressCallback = (progress: number) => void;

/**
 * Hosts the APK may be downloaded from.
 *
 * This list is compiled into the build on purpose. `download_url` lives in
 * app_settings, which any owner account can write — without this check, a
 * single compromised owner login could point every device at an arbitrary APK.
 * Changing where releases are hosted now requires shipping a new build.
 *
 * Caveat: only the URL we are given is validated. HTTP redirects (GitHub's
 * /releases/latest sends you to objects.githubusercontent.com) are followed by
 * the downloader and cannot be inspected here.
 */
const ALLOWED_DOWNLOAD_HOSTS = [
  'github.com',
  'githubusercontent.com',
];

function isHostAllowed(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return ALLOWED_DOWNLOAD_HOSTS.some(
    (allowed) => host === allowed || host.endsWith(`.${allowed}`)
  );
}

/**
 * Reject a download URL that is not HTTPS or not on a host we trust.
 * Throws with a user-facing message; callers surface it as a failed update.
 */
export function assertSafeDownloadUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('The configured update link is not a valid URL.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Updates can only be downloaded over HTTPS.');
  }

  // user:pass@host can be used to make a hostile host look like a trusted one.
  if (parsed.username || parsed.password) {
    throw new Error('The configured update link is not valid.');
  }

  if (!isHostAllowed(parsed.hostname)) {
    if (__DEV__) console.error(`Blocked APK download from untrusted host: ${parsed.hostname}`);
    throw new Error(
      'This update comes from an unrecognised source and was blocked. Contact your administrator.'
    );
  }

  return parsed.toString();
}

/**
 * Get the current app version.
 *
 * `Application.nativeApplicationVersion` reads the installed APK's own
 * versionName from Android's PackageManager — it can't lag behind what's
 * actually on the device. `Constants.expoConfig?.version` reads the active
 * JS manifest instead, which for a non-EAS (`expo prebuild` + Gradle) build
 * is not guaranteed to be freshly embedded, and after an OTA update it
 * reflects the *manifest*, not the native binary. Checked in that order so a
 * "current version" mismatch can never make the update prompt loop forever.
 */
export function getCurrentVersion(): string {
  return Application.nativeApplicationVersion || Constants.expoConfig?.version || '1.0.0';
}

/**
 * Compare two semantic versions (e.g., "1.0.0")
 * Returns:
 *   1 if v1 > v2
 *   0 if v1 === v2
 *  -1 if v1 < v2
 */
export function compareVersions(v1: string, v2: string): number {
  const parts1 = v1.split('.').map(Number);
  const parts2 = v2.split('.').map(Number);

  for (let i = 0; i < Math.max(parts1.length, parts2.length); i++) {
    const part1 = parts1[i] || 0;
    const part2 = parts2[i] || 0;

    if (part1 > part2) return 1;
    if (part1 < part2) return -1;
  }

  return 0;
}

async function fetchVersionSettings(): Promise<Record<string, string>> {
  const timeoutPromise = new Promise((_, reject) =>
    setTimeout(() => reject(new Error('Version check timeout')), 5000)
  );

  const queryPromise = supabase
    .from('app_settings')
    .select('key, value')
    .in('key', ['latest_version', 'download_url']);

  const { data, error } = (await Promise.race([queryPromise, timeoutPromise])) as any;

  if (error) {
    throw error;
  }

  const settings: Record<string, string> = {};
  data?.forEach((item: { key: string; value: string }) => {
    settings[item.key] = item.value;
  });

  return settings;
}

/**
 * Check if the current app version is below the latest version
 * Fetches latest_version and download_url from app_settings table
 */
export async function checkAppVersion(): Promise<VersionCheckResult> {
  try {
    const currentVersion = getCurrentVersion();
    const settings = await fetchVersionSettings();
    const latestVersion = settings.latest_version || '1.0.0';
    const isBelowLatest = compareVersions(currentVersion, latestVersion) < 0;

    return {
      needsUpdate: isBelowLatest,
      currentVersion,
      latestVersion,
      downloadUrl: settings.download_url,
    };
  } catch (error) {
    if (__DEV__) console.error('Version check failed:', error);
    const currentVersion = getCurrentVersion();
    return {
      needsUpdate: false,
      currentVersion,
      latestVersion: currentVersion,
    };
  }
}

/**
 * Fetch the APK download URL from Supabase app_settings
 */
export async function getDownloadUrl(): Promise<string> {
  const settings = await fetchVersionSettings();
  const downloadUrl = settings.download_url;

  if (!downloadUrl) {
    throw new Error('No APK download URL configured');
  }

  // Validated here so both the in-app installer and the browser fallback are covered.
  return assertSafeDownloadUrl(downloadUrl);
}

/**
 * Open Android settings so the user can allow installs from this app
 */
export async function openInstallPermissionSettings(): Promise<void> {
  if (Platform.OS !== 'android') return;

  const packageName = Application.applicationId;
  if (!packageName) {
    throw new Error('Unable to determine app package name');
  }

  await IntentLauncher.startActivityAsync('android.settings.MANAGE_UNKNOWN_APP_SOURCES', {
    data: `package:${packageName}`,
  });
}

/**
 * Local cache path for a downloaded APK
 */
export function getApkFileUri(version: string): string {
  return `${FileSystem.cacheDirectory}vebosso-ems-v${version}.apk`;
}

/**
 * Byte size the server reports for the current download URL, or null if it
 * can't be determined. Used to tell a genuinely complete cached APK apart
 * from a partial one left by an interrupted download — both satisfy
 * "exists and size > 0", but only one of them installs the real update.
 */
async function getRemoteApkSize(): Promise<number | null> {
  try {
    const downloadUrl = await getDownloadUrl();
    const response = await fetch(downloadUrl, { method: 'HEAD' });
    const length = response.headers.get('content-length');
    return length ? parseInt(length, 10) : null;
  } catch {
    return null;
  }
}

/**
 * Whether a *complete* APK for this version is already in cache.
 *
 * A file existing with size > 0 is not proof it finished downloading — an
 * interrupted transfer (backgrounded app, dropped connection) leaves exactly
 * that. Trusting it meant a bad first attempt would reinstall itself forever,
 * since every later check saw the same broken file as "already downloaded"
 * and never re-fetched a good one. When the remote size can't be confirmed,
 * the cache is treated as invalid rather than trusted — a redundant download
 * is a much smaller cost than an update that silently never lands.
 */
export async function hasCachedApk(version: string): Promise<boolean> {
  const fileUri = getApkFileUri(version);
  const info = await FileSystem.getInfoAsync(fileUri);
  if (!info.exists || !(info.size ?? 0)) return false;

  const remoteSize = await getRemoteApkSize();
  return remoteSize != null && info.size === remoteSize;
}

/**
 * Remove a cached APK for this version
 */
export async function clearCachedApk(version: string): Promise<void> {
  await FileSystem.deleteAsync(getApkFileUri(version), { idempotent: true });
}

async function launchApkInstaller(fileUri: string): Promise<void> {
  const contentUri = await FileSystem.getContentUriAsync(fileUri);

  try {
    await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
      data: contentUri,
      flags: 1,
      type: 'application/vnd.android.package-archive',
    });
  } catch (error) {
    if (__DEV__) console.error('APK install intent failed:', error);
    throw new Error(
      'Could not open the installer. Allow "Install unknown apps" for VEBOSSO EMS in Settings, then try again.'
    );
  }
}

/**
 * Re-open the system installer from a previously downloaded APK (no re-download)
 */
export async function relaunchCachedApkInstaller(version: string): Promise<void> {
  if (Platform.OS !== 'android') {
    throw new Error('In-app APK updates are only supported on Android');
  }

  const fileUri = getApkFileUri(version);
  const existingFile = await FileSystem.getInfoAsync(fileUri);

  if (!existingFile.exists) {
    throw new Error('Update file not found. Please download again.');
  }

  await launchApkInstaller(fileUri);
}

// Legacy Expo downloads have a separate client. Only after a connection failure,
// retry via Expo Fetch, which uses the Android app's OkHttp DNS fallback.
// Stream into a temporary file so a failed retry cannot be mistaken for an APK.
async function retryApkOnRouteFailure(
  url: string, fileUri: string, onProgress?: DownloadProgressCallback,
) {
  const { fetch: expoFetch } = await import('expo/fetch');
  const { File, FileMode } = await import('expo-file-system');
  const temp = new File(fileUri + '.part');
  try {
    const response = await expoFetch(url, { credentials: 'omit' });
    if (response.status !== 200 || !response.body) throw new Error('APK download failed.');
    assertSafeDownloadUrl(response.url);
    const length = Number(response.headers.get('content-length'));
    const reader = response.body.getReader();
    temp.create({ overwrite: true });
    const handle = temp.open(FileMode.WriteOnly);
    let written = 0;
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        handle.writeBytes(chunk.value);
        written += chunk.value.byteLength;
        if (length > 0) onProgress?.(written / length);
      }
    } finally {
      handle.close();
      reader.releaseLock();
    }
    if (!written || (length > 0 && written !== length)) throw new Error('Incomplete APK download.');
    temp.move(new File(fileUri));
  } catch (error) {
    if (temp.exists) temp.delete();
    throw error;
  }
  onProgress?.(1);
  return fileUri;
}

/**
 * Download the APK (reuses cache unless forceRedownload is set)
 */
export async function downloadApk(
  version: string,
  onProgress?: DownloadProgressCallback,
  options?: { forceRedownload?: boolean }
): Promise<string> {
  if (Platform.OS !== 'android') {
    throw new Error('In-app APK updates are only supported on Android');
  }

  const fileUri = getApkFileUri(version);

  if (!options?.forceRedownload && (await hasCachedApk(version))) {
    onProgress?.(1);
    return fileUri;
  }

  await clearCachedApk(version);
  onProgress?.(0);

  const downloadUrl = await getDownloadUrl();
  const downloadTask = FileSystem.createDownloadResumable(
    downloadUrl,
    fileUri,
    {},
    (progressData) => {
      if (progressData.totalBytesExpectedToWrite > 0) {
        onProgress?.(
          progressData.totalBytesWritten / progressData.totalBytesExpectedToWrite
        );
      }
    }
  );

  let result;
  try {
    result = await downloadTask.downloadAsync();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!/unable to resolve host|unknownhostexception|no address associated|no route to host|network is unreachable|failed to connect to|ENETUNREACH|EHOSTUNREACH/i.test(message)) {
      throw error;
    }
    await clearCachedApk(version);
    return retryApkOnRouteFailure(downloadUrl, fileUri, onProgress);
  }
  if (!result?.uri || result.status !== 200) {
    throw new Error('Download failed. Please check your connection and try again.');
  }

  onProgress?.(1);
  return result.uri;
}

/**
 * Download the latest APK and launch the system installer
 */
export async function downloadAndInstallApk(
  onProgress?: DownloadProgressCallback,
  version?: string,
  options?: { forceRedownload?: boolean }
): Promise<void> {
  if (Platform.OS !== 'android') {
    throw new Error('In-app APK updates are only supported on Android');
  }

  const latestVersion = version || (await checkAppVersion()).latestVersion;
  const fileUri = await downloadApk(latestVersion, onProgress, options);
  await launchApkInstaller(fileUri);
}

/**
 * Fallback: open the download URL in the browser (GitHub releases)
 */
export async function openAppStore(): Promise<void> {
  try {
    const downloadUrl = await getDownloadUrl();
    const canOpen = await Linking.canOpenURL(downloadUrl);

    if (canOpen) {
      await Linking.openURL(downloadUrl);
    } else {
      throw new Error('Cannot open download URL');
    }
  } catch (error) {
    if (__DEV__) console.error('Error opening download URL:', error);
    throw error;
  }
}
