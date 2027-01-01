import { useEffect } from 'react';
import { fastModelPath, useModelPath, useModelStore, type ModelChoice } from '../../services/detectorModel';

/** Shown only when there is more than one model to choose from. */
export function ModelPicker() {
  const { fastAvailable, setChoice, check } = useModelStore();
  const path = useModelPath();
  useEffect(() => { void check(); }, [check]);
  if (!fastAvailable) return null;
  // Until someone chooses, the one that suits this device is in use.
  return <label className="vg-switch">Model
    <select className="vg-model-select" value={fastModelPath(path) ? 'balanced' : 'fast'}
      onChange={event => setChoice(event.target.value as ModelChoice)}>
      <option value="fast">Fast</option>
      <option value="balanced">Balanced</option>
    </select>
  </label>;
}
