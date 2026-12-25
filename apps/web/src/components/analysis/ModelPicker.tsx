import { useEffect } from 'react';
import { useModelStore, type ModelChoice } from '../../services/detectorModel';

/** Shown only when there is more than one model to choose from. */
export function ModelPicker() {
  const { choice, fastAvailable, setChoice, check } = useModelStore();
  useEffect(() => { void check(); }, [check]);
  if (!fastAvailable) return null;
  return <label className="vg-switch">Model
    <select className="vg-model-select" value={choice} onChange={event => setChoice(event.target.value as ModelChoice)}>
      <option value="auto">Auto</option>
      <option value="fast">Fast</option>
      <option value="balanced">Balanced</option>
    </select>
  </label>;
}
