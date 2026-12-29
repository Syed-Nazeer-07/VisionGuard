import { useLocation, useNavigate } from 'react-router-dom';
import { ExpiredLocalVideoPermissionError, localAnalysisStorage, keepsVideo, setVideoClosed } from '../../services/localAnalysisStorage';
import { activityLedger } from '../../services/activityLedger';
import type { AnalysisRefs } from './useAnalysisRefs';
import type { AnalysisState } from './useAnalysisState';

/** Opening a chosen file and keeping the original on this device. */
export function useLocalRetention(refs: AnalysisRefs, state: AnalysisState, {
  ownerId, qualityEnabled, attachVideo, stopWebcam, resetCloud, setCloudStarting
}: {
  ownerId: string | null;
  qualityEnabled: boolean;
  attachVideo: (file: Blob | string, name: string, savedPosition?: number, restoredRunId?: string) => void;
  stopWebcam: () => void;
  resetCloud: () => void;
  setCloudStarting: (starting: boolean) => void;
}) {
  const { activeRunRef, currentFileRef, videoRef, inputRef, uploadGenerationRef, activeRef, persistenceQueueRef } = refs;
  const { setSaveVideo, setStreamHealth, setStorage, setUnavailableOriginal, setError } = state;

  const location = useLocation();
  const navigate = useNavigate();

  const acceptFile = async (file: File) => {
    if (!/\.(mp4|m4v|webm|mov|mkv)$/i.test(file.name) && !file.type.startsWith('video/')) {
      setError('Choose a valid video file. H.264 MP4 provides the broadest Edge compatibility.');
      return;
    }
    uploadGenerationRef.current += 1;
    setUnavailableOriginal(null);
    // A file deliberately chosen in response to an archive-recovery link is
    // a NEW local analysis, not a remotely stored video or the old session.
    if (['video', 'local'].some(key => new URLSearchParams(location.search).has(key))) {
      navigate({
        pathname: location.pathname,
        search: qualityEnabled ? '?quality=1' : '',
      }, { replace: true });
    }
    stopWebcam();
    setStreamHealth('idle');
    currentFileRef.current = file;
    resetCloud();
    setCloudStarting(false);
    const generation = uploadGenerationRef.current;
    attachVideo(file, file.name);
    const runId = activeRunRef.current;
    if (ownerId) setVideoClosed(ownerId, false);
    const shouldSave = ownerId && keepsVideo(ownerId);
    setStorage(shouldSave ? 'saving' : 'not-saved');
    persistenceQueueRef.current = persistenceQueueRef.current.catch(() => {}).then(async () => {
      if (generation !== uploadGenerationRef.current) return;
      if (!shouldSave) {
        await localAnalysisStorage.clearVideo(ownerId ?? undefined);
      } else {
        // Real opt-in file snapshot, not a revocable Edge file-system handle.
        await localAnalysisStorage.saveVideo(file, file.name, ownerId ?? undefined, runId);
      }
      if (generation !== uploadGenerationRef.current) return;
      await localAnalysisStorage.clearAnalysis(ownerId ?? undefined);
      await localAnalysisStorage.savePosition(0, ownerId ?? undefined);
      setStorage(shouldSave ? 'saved' : 'not-saved');
    });
    void persistenceQueueRef.current.catch(e => {
      if (generation !== uploadGenerationRef.current) return;
      setStorage('error');
      setError('Local video retention failed (check available browser storage). The video can still play: ' + String(e));
    });
  };

  const chooseVideo = () => {
    // Do not depend on revocable FileSystemFileHandle permissions.
    // A user-picked File can be copied to IndexedDB only when opted in.
    inputRef.current?.click();
  };

  const reopenSavedVideo = async () => {
    if (!ownerId) return;
    const request = ++uploadGenerationRef.current;
    try {
      const [saved, savedPosition] = await Promise.all([
        localAnalysisStorage.loadVideo(ownerId),
        localAnalysisStorage.loadPosition(ownerId),
      ]);
      if (request !== uploadGenerationRef.current || !activeRef.current) return;
      if (!saved) {
        setError('The previous file cannot be reopened automatically. Choose the original again; with local retention enabled, VisionGuard now stores a real file copy instead of an expiring file permission.');
        return;
      }
      await activityLedger.load(ownerId);
      if (request !== uploadGenerationRef.current || !activeRef.current) return;
      videoRef.current?.pause();
      stopWebcam();
      setStreamHealth('idle');
      const file = saved.file instanceof File
        ? saved.file : new File([saved.file], saved.name, { type: saved.file.type || 'video/mp4' });
      currentFileRef.current = file;
      setVideoClosed(ownerId, false);
      attachVideo(file, saved.name, savedPosition,
        saved.runId || localStorage.getItem('visionguard:video-run:' + ownerId) || undefined);
      setStorage('saved');
    } catch (error) {
      if (request !== uploadGenerationRef.current || !activeRef.current) return;
      setError(error instanceof ExpiredLocalVideoPermissionError ? error.message :
        'Cannot reopen saved video. Choose the original file again: ' +
          (error instanceof Error ? error.message : String(error)));
    }
  };

  const changeSaveVideo = (checked: boolean) => {
    if (!ownerId) return;
    setSaveVideo(checked);
    localStorage.setItem('visionguard:save-video:' + ownerId, checked ? 'yes' : 'no');
    const file = currentFileRef.current;
    const runId = activeRunRef.current;
    setStorage(checked && file ? 'saving' : 'not-saved');
    persistenceQueueRef.current = persistenceQueueRef.current.catch(() => {}).then(async () => {
      if (!checked) {
        await localAnalysisStorage.clearVideo(ownerId);
        await localAnalysisStorage.clearPosition(ownerId);
        localStorage.removeItem('visionguard:video-run:' + ownerId);
      } else if (file) {
        await localAnalysisStorage.saveVideo(file, file.name, ownerId, runId);
      }
    });
    void persistenceQueueRef.current.then(() => setStorage(checked && file ? 'saved' : 'not-saved'))
      .catch(e => { setStorage('error'); setError('Could not save video locally: ' + String(e)); });
  };

  return { acceptFile, chooseVideo, reopenSavedVideo, changeSaveVideo };
}
