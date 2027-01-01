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
  const { setStreamHealth, setUnavailableOriginal, setError } = state;

  const location = useLocation();
  const navigate = useNavigate();

  const acceptFile = async (file: File) => {
    if (!/\.(mp4|m4v|webm|mov|mkv)$/i.test(file.name) && !file.type.startsWith('video/')) {
      setError('That is not a video file. MP4 (H.264) works in every browser.');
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
    // Ask the browser not to clear the kept copy when it runs short of space.
    if (shouldSave) void navigator.storage?.persist?.().catch(() => {});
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
    });
    void persistenceQueueRef.current.catch(e => {
      if (generation !== uploadGenerationRef.current) return;
      setError('This video plays, but it could not be kept on this device, so it will have to be chosen again next time: ' + String(e));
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
        setError('This video is no longer kept on this device. Choose the file again.');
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
    } catch (error) {
      if (request !== uploadGenerationRef.current || !activeRef.current) return;
      setError(error instanceof ExpiredLocalVideoPermissionError ? error.message :
        'Cannot reopen saved video. Choose the original file again: ' +
          (error instanceof Error ? error.message : String(error)));
    }
  };

  return { acceptFile, chooseVideo, reopenSavedVideo };
}
