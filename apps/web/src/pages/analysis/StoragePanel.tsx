import { ChevronDown, Cloud, HardDrive, Info, Upload } from 'lucide-react';
import type { useCloudBackup } from './useCloudBackup';
import type { AnalysisRefs } from './useAnalysisRefs';
import type { AnalysisState } from './useAnalysisState';

/** Local retention and the optional cloud copy. */
export function StoragePanel({ refs, state, ownerId, cloud, changeSaveVideo }: {
  refs: AnalysisRefs;
  state: AnalysisState;
  ownerId: string | null;
  cloud: ReturnType<typeof useCloudBackup>;
  changeSaveVideo: (checked: boolean) => void;
}) {
  const { currentFileRef } = refs;
  const { saveVideo, webcamActive, tabCaptureActive, storage, cloudPlaybackActive, sampleActive } = state;
  const { cloudUpload, cloudStarting, cloudError, cloudUnavailable, cloudAvailability,
    saveCurrentVideoToB2 } = cloud;

  return (<>
        <summary className="vg-storage-summary">
          <span className="vg-storage-summary-lead">
            <span className="vg-storage-summary-icon"><HardDrive size={18} aria-hidden="true"/></span>
            <span className="vg-storage-summary-copy">
              <strong>Storage &amp; privacy</strong>
            </span>
          </span>
          <span className="vg-storage-summary-meta">
            {!webcamActive && !tabCaptureActive && !cloudPlaybackActive && !sampleActive &&
              <span className="vg-storage-mini-status">{saveVideo ? 'Local retention on' : 'Local retention off'}</span>}
            {cloudError && <span className="vg-storage-mini-status vg-storage-mini-error" role="alert">Cloud upload issue</span>}
            <span className="vg-storage-manage"><ChevronDown size={16} aria-hidden="true"/></span>
          </span>
        </summary>
        <div className="vg-storage-content">
          <div className="vg-storage-intro">{sampleActive ? 'Sample analysis history is saved to your account.' : 'Choose whether to keep the original video alongside your analysis history.'}</div>
          <div className="vg-storage-grid">
            {!webcamActive && !tabCaptureActive && !cloudPlaybackActive && !sampleActive &&
              <label className="vg-storage-tile vg-storage-device">
                <span className="vg-storage-tile-icon"><HardDrive size={19} aria-hidden="true"/></span>
                <span className="vg-storage-tile-text">
                  <strong>Save on this device</strong>
                  <span>Keep the latest original video for later replay.</span>
                  <span className="vg-storage-tile-status" role="status">
                    {storage === 'saving' ? 'Saving original…' :
                      storage === 'saved' ? 'Original saved locally' :
                      storage === 'error' ? 'Unable to save locally' :
                      saveVideo ? 'Local retention enabled' : 'Local retention disabled'}
                  </span>
                </span>
                <input type="checkbox" checked={saveVideo}
                  onChange={event => changeSaveVideo(event.target.checked)}
                  disabled={!ownerId} className="vg-storage-switch"
                  aria-label="Keep this video on this device" />
              </label>}
            {!webcamActive && !tabCaptureActive && currentFileRef.current && (
              <div className="vg-storage-tile vg-storage-cloud">
                <span className="vg-storage-tile-icon"><Cloud size={19} aria-hidden="true"/></span>
                <div className="vg-storage-tile-text">
                  <div className="vg-storage-cloud-title">
                    <strong>Cloud backup</strong>
                    <span className="vg-storage-cloud-badge" data-status={
                      cloudUnavailable || cloudAvailability === 'unconfigured' ? 'unavailable' :
                      cloudAvailability === 'configured' ? 'ready' : 'pending'
                    }>
                      {cloudUnavailable || cloudAvailability === 'unconfigured' ? 'Unavailable' :
                        cloudAvailability === 'configured' ? 'Available' :
                        cloudAvailability === 'checking' ? 'Checking' : 'Status unknown'}
                    </span>
                  </div>
                  <span>
                    {cloudAvailability === 'unconfigured' || cloudUnavailable ?
                      'Backblaze B2 is not configured. No file was uploaded.' :
                      cloudAvailability === 'error' ?
                      'Cloud availability could not be verified. Uploads are disabled.' :
                      cloudAvailability === 'checking' ?
                      'Checking secure cloud storage…' :
                      'Optional cloud copy. Upload only when you choose to.'}
                  </span>
                  {!cloudUpload && !cloudUnavailable && cloudAvailability === 'configured' &&
                    <button type="button" onClick={() => void saveCurrentVideoToB2()}
                      disabled={cloudStarting} className="vg-storage-upload">
                      <Upload size={15} aria-hidden="true"/>
                      {cloudStarting ? 'Preparing upload…' : 'Upload original to B2'}
                    </button>}
                  {cloudUpload && <div className="vg-storage-progress">
                    <div className="vg-storage-progress-head">
                      <span>{cloudUpload.status === 'uploaded' ? 'Saved to Backblaze B2' :
                        cloudUpload.status === 'failed' ? 'Cloud upload failed' : 'Uploading…'}</span>
                      {cloudUpload.status !== 'failed' && <span>{cloudUpload.progress}%</span>}
                    </div>
                    {cloudUpload.status !== 'failed' && <div className="vg-storage-progress-track">
                      <div style={{ width: Math.max(0, Math.min(100, cloudUpload.progress)) + '%' }} />
                    </div>}
                    {cloudUpload.status === 'uploaded' &&
                      <a href="/app/archive-videos" className="vg-storage-archive">View cloud archive</a>}
                  </div>}
                  {cloudError && <div className="vg-storage-error" role="alert">
                    <p>{cloudError}</p>
                    {(!saveVideo || storage === 'error') && <button type="button"
                      disabled={storage === 'saving'} onClick={() => changeSaveVideo(true)}
                      className="vg-storage-upload"><HardDrive size={15}/> Keep locally instead</button>}
                  </div>}
                </div>
              </div>
            )}
          </div>
          <div className="vg-storage-notice">
            <Info size={17} aria-hidden="true" />
            <p>Speed is shown only for the sample clip, estimated from its lane markings. Other video shows moving or stopped. Flags need your review.
            </p>
          </div>
        </div>
  </>);
}
