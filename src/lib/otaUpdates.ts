import { isRunningInExpoGo } from 'expo';
import * as Updates from 'expo-updates';
import { useEffect, useRef, useState } from 'react';
import { Alert, Platform } from 'react-native';

const enabled = !__DEV__ && Platform.OS !== 'web' && !isRunningInExpoGo() && Updates.isEnabled;
const CHECK_MS = 6000;
const DOWNLOAD_MS = 30000;

function offerRestart() {
  Alert.alert('Update available', 'Restart to use the downloaded update. Save any unfinished work first.', [
    { text: 'Later', style: 'cancel' },
    {
      text: 'Restart now',
      onPress: () => {
        void Updates.reloadAsync().catch(() =>
          Alert.alert('Restart needed', 'Close and reopen the app to finish updating.')
        );
      },
    },
  ]);
}

// The APK checks automatically on launch. Follow its progress instead of racing it
// with a second request. Once the app opens, never interrupt work with a reload.
export function useStartupUpdate() {
  const {
    isStartupProcedureRunning, isChecking, isDownloading, isUpdatePending,
    isUpdateAvailable, checkError, downloadError, lastCheckForUpdateTimeSinceRestart,
    downloadedUpdate, currentlyRunning,
  } = Updates.useUpdates();
  const [blocking, setBlocking] = useState(enabled);
  const [fetching, setFetching] = useState(false);
  const started = useRef(false);
  const handled = useRef(false);
  const alreadyRunning = !!downloadedUpdate?.updateId && downloadedUpdate.updateId === currentlyRunning.updateId;
  const downloading = fetching || isDownloading || isUpdateAvailable || isUpdatePending;

  useEffect(() => {
    if (!blocking) return;
    const timer = setTimeout(() => setBlocking(false), downloading ? DOWNLOAD_MS : CHECK_MS);
    return () => clearTimeout(timer);
  }, [blocking, downloading]);

  useEffect(() => {
    if (!enabled || handled.current) return;
    if (isUpdatePending) {
      handled.current = true;
      if (alreadyRunning) return;
      if (blocking) {
        void Updates.reloadAsync().catch(() => setBlocking(false));
      } else {
        offerRestart();
      }
      return;
    }

    if (isStartupProcedureRunning || isChecking || isDownloading || started.current) return;
    started.current = true;
    // Fallback for launches without an automatic check or with an unfetched update.
    async function check() {
      if (checkError || downloadError || (lastCheckForUpdateTimeSinceRestart && !isUpdateAvailable)) {
        return false;
      }
      try {
        if (isUpdateAvailable || (await Updates.checkForUpdateAsync()).isAvailable) {
          setFetching(true);
          const result = await Updates.fetchUpdateAsync();
          // Expo emits isUpdatePending for both native and manual downloads.
          if (result.isNew || result.isRollBackToEmbedded) return true;
        }
      } catch {
        // Keep the installed version usable when Expo cannot be reached.
      }
      return false;
    }
    void check().then(ready => {
      if (!ready) setBlocking(false);
    });
  }, [blocking, isUpdatePending, alreadyRunning,
    isStartupProcedureRunning, isChecking, isDownloading, checkError, downloadError,
    lastCheckForUpdateTimeSinceRestart, isUpdateAvailable]);

  if (!blocking || (isUpdatePending && alreadyRunning)) return null;
  return downloading ? 'Updating\u2026' : 'Checking for updates\u2026';
}
