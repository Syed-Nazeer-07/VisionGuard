import { ModelPicker } from '../../components/analysis/ModelPicker';
import type { AnalysisRefs } from './useAnalysisRefs';
import type { AnalysisState } from './useAnalysisState';

/** Page title, model choice and overlay switches. */
export function AnalysisHeader({ refs, state, demo, ownerId, qualityEnabled, onDownloadTrace }: {
  refs: AnalysisRefs;
  state: AnalysisState;
  demo: boolean;
  ownerId: string | null;
  qualityEnabled: boolean;
  onDownloadTrace: () => void;
}) {
  const { qualityEnabledRef, qualityFramesRef, qualityInferencesRef, currentFileRef } = refs;
  const { keepTabConnected, setKeepTabConnected, tabCaptureActive, showBoxes, setShowBoxes, showLabels,
    setShowLabels } = state;

  return (<>
      <header className="vg-page-header vg-analysis-header">
        <div className="vg-analysis-heading">
          <h1>Live analysis</h1>
          {demo && <p className="vg-demo-note">Sample footage, analysed on your device. Nothing is saved.</p>}
        </div>
        <div className="vg-analysis-tools">
          <ModelPicker/>
          <label className="vg-switch"><input type="checkbox" checked={showBoxes} onChange={event => {
            if (qualityEnabledRef.current) {
              // Hidden boxes must never look like a detector failure in a trace.
              qualityFramesRef.current = [];
              qualityInferencesRef.current = [];
            }
            setShowBoxes(event.target.checked);
          }}/> Boxes</label>
          <label className="vg-switch"><input type="checkbox" checked={showLabels} disabled={!showBoxes} onChange={event => setShowLabels(event.target.checked)}/> Labels</label>
          {tabCaptureActive && <label className="vg-switch">
            <input type="checkbox" checked={keepTabConnected} onChange={event => {
              const enabled = event.target.checked;
              setKeepTabConnected(enabled);
              if (ownerId) localStorage.setItem('visionguard:keep-tab-on-navigation:' + ownerId, enabled ? 'yes' : 'no');
            }}/> Keep sharing on other pages
          </label>}
          {qualityEnabled && !!currentFileRef.current && !!qualityFramesRef.current.length &&
            <button type="button" onClick={onDownloadTrace} className="vg-secondary">
              Download QA trace ({qualityFramesRef.current.length})
            </button>}
        </div>
      </header>
  </>);
}
