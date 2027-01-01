import { useState, type DragEvent } from 'react';
import { Upload } from 'lucide-react';

type Props = {
  onFile: (file: File) => void;
  onBrowse: () => void;
  onCamera: () => void;
  onTab: () => void;
  onSample: () => void;
  /** Present when a video closed earlier is still kept on this device. */
  onReopen?: () => void;
  reopenName?: string;
  cameraStarting: boolean;
  tabStarting: boolean;
};

/** The empty player: drop a video or choose one, with the live sources below. */
export function UploadArea({ onFile, onBrowse, onCamera, onTab, onSample, onReopen, reopenName, cameraStarting, tabStarting }: Props) {
  const [over, setOver] = useState(false);
  function drop(event: DragEvent) {
    event.preventDefault();
    setOver(false);
    const file = event.dataTransfer.files[0];
    if (file) onFile(file);
  }
  return <div className="vg-upload" data-over={over} onDrop={drop}
    onDragOver={event => { event.preventDefault(); setOver(true); }}
    onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false); }}>
    <button type="button" className="vg-upload-main" onClick={onBrowse}>
      <Upload size={26} strokeWidth={1.6} aria-hidden="true"/>
      <strong>Upload a traffic video</strong>
      <span>Drop a file here or click to choose one. MP4, WebM, MOV or MKV.</span>
    </button>
    {onReopen && <button type="button" className="vg-upload-reopen" onClick={onReopen}>Reopen {reopenName || 'your last video'}</button>}
    <div className="vg-upload-other">
      <button type="button" onClick={onSample}>Sample clip</button>
      <button type="button" onClick={onCamera} disabled={cameraStarting}>Camera</button>
      <button type="button" onClick={onTab} disabled={tabStarting}>Browser tab</button>
    </div>
  </div>;
}
