import { useEffect, useState } from 'react';
import { describeCloudVideoFailure } from '../../services/cloudVideoFeedback';
import { uploadManager, type ActiveUpload } from '../../services/uploadManager';
import { isB2UploadConfigured, uploadStorageProvider } from '../../services/videoStorage';
import type { AnalysisRefs } from './useAnalysisRefs';

/** The optional Backblaze B2 copy of the original video. */
export function useCloudBackup(refs: AnalysisRefs, { ownerId }: {
  ownerId: string | null;
}) {
  const { activeRunRef, currentFileRef, cloudUploadIdRef, cloudUnsubscribeRef, uploadGenerationRef } = refs;
  const [cloudUpload, setCloudUpload] = useState<ActiveUpload | null>(null);
  const [cloudStarting, setCloudStarting] = useState(false);
  const [cloudError, setCloudError] = useState('');
  const [cloudUnavailable, setCloudUnavailable] = useState(false);
  const [cloudAvailability, setCloudAvailability] = useState<'checking' | 'configured' | 'unconfigured' | 'error'>('checking');
  useEffect(() => {
    if (!ownerId) {
      setCloudAvailability('unconfigured');
      return;
    }
    let cancelled = false;
    setCloudAvailability('checking');
    void isB2UploadConfigured()
      .then(configured => {
        if (cancelled) return;
        setCloudAvailability(configured ? 'configured' : 'unconfigured');
        if (!configured) setCloudUnavailable(true);
      })
      .catch(error => {
        if (cancelled) return;
        console.warn('Cloud backup preflight failed:', error);
        setCloudAvailability('error');
      });
    return () => { cancelled = true; };
  }, [ownerId]);

  const reportCloudUploadFailure = (error: unknown) => {
    const failure = describeCloudVideoFailure(error);
    setCloudError(failure.message);
    if (failure.kind === 'not_configured') {
      setCloudUnavailable(true);
      setCloudAvailability('unconfigured');
    }
  };

  const saveCurrentVideoToB2 = async () => {
    const file = currentFileRef.current;
    if (!file || !ownerId || cloudStarting || cloudUnavailable ||
        cloudAvailability !== 'configured' || cloudUploadIdRef.current) return;
    setCloudStarting(true);
    setCloudError('');
    const request = uploadGenerationRef.current;
    const analysisRunId = activeRunRef.current;
    try {
      if (uploadStorageProvider().id !== 'b2') {
        throw new Error('Cloud video saving is restricted to Backblaze B2.');
      }
      // Recheck before creating a video_assets row: server configuration
      // might have changed since this page was opened.
      if (!await isB2UploadConfigured()) {
        setCloudAvailability('unconfigured');
        throw new Error('Video storage is not configured on the server.');
      }
      // The existing UploadManager writes a metadata row and uses the
      // authenticated B2 signing function. File bytes go directly to B2.
      // No upload occurs unless the user clicks this button.
      if (request !== uploadGenerationRef.current) return;
      const { videoId } = await uploadManager.startUpload(file, undefined, { keepPreview: false, analysisRunId });
      if (request !== uploadGenerationRef.current) return;
      cloudUploadIdRef.current = videoId;
      cloudUnsubscribeRef.current?.();
      cloudUnsubscribeRef.current = uploadManager.subscribe(videoId, upload => {
        setCloudUpload(upload);
        if (upload.status === 'failed') reportCloudUploadFailure(upload.error || 'B2 upload failed.');
      });
    } catch (error) {
      if (request === uploadGenerationRef.current) reportCloudUploadFailure(error);
    } finally {
      setCloudStarting(false);
    }
  };

  /** Forget the upload shown for a video that is being closed or replaced. */
  const resetCloud = () => {
    cloudUnsubscribeRef.current?.();
    cloudUnsubscribeRef.current = null;
    cloudUploadIdRef.current = null;
    setCloudUpload(null);
    setCloudError('');
  };

  return { cloudUpload, cloudStarting, cloudError, cloudUnavailable, cloudAvailability, setCloudStarting, saveCurrentVideoToB2, resetCloud };
}
