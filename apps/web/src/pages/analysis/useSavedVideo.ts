import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ExpiredLocalVideoPermissionError, localAnalysisStorage, keepsVideo, videoClosed } from '../../services/localAnalysisStorage';
import { savedLocalMatchesArchive } from '../../services/localVideoRecovery';
import { canReanalyzeStoredVideo } from '../../lib/videoAssets';
import { storageProviderFor } from '../../services/videoStorage';
import { supabase } from '../../lib/supabase';
import { activityLedger } from '../../services/activityLedger';
import type { AnalysisRefs } from './useAnalysisRefs';
import type { AnalysisState } from './useAnalysisState';

/** Restores the account's preferences, retained original and cloud video links. */
export function useSavedVideo(refs: AnalysisRefs, state: AnalysisState, {
  active, ownerId, qualityEnabled, attachVideo, resetTracks, stopWebcam
}: {
  active: boolean;
  ownerId: string | null;
  qualityEnabled: boolean;
  attachVideo: (file: Blob | string, name: string, savedPosition?: number, restoredRunId?: string) => void;
  resetTracks: () => void;
  stopWebcam: () => void;
}) {
  const { activeRunRef, currentFileRef, videoRef, urlRef, uploadGenerationRef, activeRef, trackerRef } = refs;
  const { setSaveVideo, setStreamHealth, setKeepTabConnected, setUrl, setFilename, setReadyVideo, setDuration,
    setPosition, setPlaying, setAnalyzedFrames, setDetectionCount, setStorage, setCloudPlaybackActive,
    setCloudPlaybackLoading, setUnavailableOriginal, setError } = state;
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    setSaveVideo(ownerId ? keepsVideo(ownerId) : false);
    setKeepTabConnected(ownerId
      ? localStorage.getItem('visionguard:keep-tab-on-navigation:' + ownerId) === 'yes' : false);
  }, [ownerId, setKeepTabConnected, setSaveVideo]);

  useEffect(() => {
    let alive = true;
    // A request for a specific cloud archive ID takes precedence over the
    // generic most-recent local video. Otherwise unrelated footage can appear
    // behind the archive failure and look like a successful recovery.
    const parameters = new URLSearchParams(location.search);
    const requestedRun = parameters.get('local');
    if (!ownerId || parameters.has('video') || !keepsVideo(ownerId) || (!requestedRun && videoClosed(ownerId))) return;
    if (requestedRun ? activeRunRef.current === requestedRun && currentFileRef.current :
        currentFileRef.current || urlRef.current || activeRunRef.current.startsWith('sample:')) return;
    const generation = requestedRun ? ++uploadGenerationRef.current : uploadGenerationRef.current;
    void Promise.all([
      localAnalysisStorage.loadVideo(ownerId ?? undefined),
      localAnalysisStorage.loadPosition(ownerId ?? undefined)
    ]).then(async ([saved, savedPosition]) => {
      if (!alive || generation !== uploadGenerationRef.current) return;
      if (!saved || (requestedRun && saved.runId !== requestedRun)) {
        if (requestedRun) setError('The original for this session is no longer retained on this device.');
        return;
      }
      await activityLedger.load(ownerId);
      if (!alive || generation !== uploadGenerationRef.current) return;
      const file = saved.file instanceof File
        ? saved.file
        : new File([saved.file], saved.name, { type: saved.file.type || 'video/mp4' });
      if (requestedRun) {
        videoRef.current?.pause();
        stopWebcam();
        setStreamHealth('idle');
      }
      currentFileRef.current = file;
      const savedRunId = saved.runId || localStorage.getItem('visionguard:video-run:' + ownerId) || undefined;
      attachVideo(file, saved.name, savedPosition, savedRunId);
      setStorage('saved');
    }).catch(e => {
      if (alive && generation === uploadGenerationRef.current) {
        setError(e instanceof ExpiredLocalVideoPermissionError ? e.message :
          'Could not restore your retained video. Choose the original again: ' + String(e));
      }
    });
    return () => { alive = false; };
  }, [
    attachVideo, ownerId, location.search, stopWebcam, setStorage, activeRunRef, urlRef, setError,
    uploadGenerationRef, currentFileRef, setStreamHealth, videoRef
  ]);

  // Deep links from the B2 archive must really open the stored video,
  // not silently discard ?video=<id> and show the previous local clip.
  useEffect(() => {
    const videoId = new URLSearchParams(location.search).get('video');
    if (!active || !ownerId || !videoId) return;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(videoId)) {
      setError('The saved-video link is invalid.');
      return;
    }
    let alive = true;
    const request = ++uploadGenerationRef.current;
    setCloudPlaybackLoading(true);
    setUnavailableOriginal(null);
    setError('');
    void (async () => {
      const { data, error: queryError } = await supabase.from('video_assets')
        .select('id,filename,file_size,metadata,storage_path,storage_provider,uploaded_by')
        .eq('id',videoId).eq('uploaded_by',ownerId).maybeSingle();
      if (queryError) throw queryError;
      if (!data) throw Error('Saved video not found in your account.');

      if (!canReanalyzeStoredVideo(data)) {
        // Analysis metadata does not contain video pixels. The only automatic
        // recovery permitted is an opted-in local original matching both its
        // filename and exact byte length. Never play a different local file.
        let retained: Awaited<ReturnType<typeof localAnalysisStorage.loadVideo>>;
        try {
          if (keepsVideo(ownerId)) {
            retained = await localAnalysisStorage.loadVideo(ownerId);
          }
        } catch (error) {
          console.warn('Retained video is inaccessible; choose the original file:', error);
        }
        if (!alive || request !== uploadGenerationRef.current || !activeRef.current) return;
        if (retained && savedLocalMatchesArchive(data, retained)) {
          const file = retained.file instanceof File ? retained.file :
            new File([retained.file], retained.name, {
              type: retained.file.type || 'video/mp4',
            });
          videoRef.current?.pause();
          stopWebcam();
          currentFileRef.current = file;
          attachVideo(file, retained.name);
          setStorage('saved');
          setUnavailableOriginal(null);
          setError('The cloud original was not uploaded. Opened the matching video retained on this device instead.');
          setCloudPlaybackLoading(false);
          // The cloud query no longer represents the source being played.
          // Remove it so a re-render cannot retry the missing B2 object.
          navigate({
            pathname: location.pathname,
            search: qualityEnabled ? '?quality=1' : '',
          }, { replace: true });
          return;
        }
        // Do not leave an unrelated previously opened video visible behind
        // a "cloud original missing" notice. Preserve retained files in
        // IndexedDB; clear only the currently displayed media source.
        videoRef.current?.pause();
        stopWebcam();
        resetTracks();
        if (urlRef.current) URL.revokeObjectURL(urlRef.current);
        urlRef.current = null;
        currentFileRef.current = null;
        setUrl('');
        setReadyVideo(false);
        setPlaying(false);
        setCloudPlaybackActive(false);
        setFilename(data.filename);
        setUnavailableOriginal(data.filename);
        // Show a usable file-picker action, not a dead-end backend exception.
        setError('');
        return;
      }
      const videoUrl = await storageProviderFor(data).getVideoUrl({
        id:data.id, storage_path:data.storage_path
      });
      if (!alive || request !== uploadGenerationRef.current || !activeRef.current) return;
      videoRef.current?.pause();
      stopWebcam();
      resetTracks();
      trackerRef.current.startIdsAt(1);
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
      currentFileRef.current = null;
      setCloudPlaybackActive(true);
      setUnavailableOriginal(null);
      setStorage('not-saved');
      setFilename(data.filename);
        setReadyVideo(false);
      setPlaying(false);
      setDuration(0);
      setPosition(0);
      setAnalyzedFrames(0);
      setDetectionCount(null);
        setUrl(videoUrl);
      activeRunRef.current = 'b2:' + crypto.randomUUID();
      activityLedger.begin(ownerId, activeRunRef.current, data.filename, 'uploaded-video');
    })().catch(error => {
      if (alive && request === uploadGenerationRef.current) {
        setUnavailableOriginal(null);
        setError('Could not open the cloud video. The signed link or storage connection may be unavailable: ' +
          (error instanceof Error ? error.message : String(error)) +
          '. You can choose the original file above and analyze it locally.');
      }
    }).finally(() => {
      if (alive) setCloudPlaybackLoading(false);
    });
    return () => { alive = false; };
  }, [
    location.search, location.pathname, active, ownerId, resetTracks, attachVideo, navigate, qualityEnabled,
    setCloudPlaybackActive, activeRef, trackerRef, activeRunRef, setDuration, setError, uploadGenerationRef,
    setPlaying, videoRef, setReadyVideo, setUrl, stopWebcam, setStorage, setFilename, setCloudPlaybackLoading,
    setPosition, urlRef, setAnalyzedFrames, currentFileRef, setUnavailableOriginal, setDetectionCount
  ]);
}
