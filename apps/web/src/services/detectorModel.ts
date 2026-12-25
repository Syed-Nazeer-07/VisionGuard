import { create } from 'zustand';
import { resolveDeployedModelUrl } from './modelUrl';

export type ModelChoice = 'auto' | 'fast' | 'balanced';

const BALANCED = resolveDeployedModelUrl(import.meta.env?.VITE_YOLO_MODEL_URL, Boolean(import.meta.env?.PROD));
const CHOICE_KEY = 'visionguard:model';
const FAST_KEY = 'visionguard:fast-model-available';

/** The small model sits beside the standard one. */
export function fastModelPath(balanced: string): string | null {
  return /yolo11s\.onnx$/.test(balanced) ? balanced.replace(/yolo11s\.onnx$/, 'yolo11n.onnx') : null;
}

/** Auto uses the small model only where there is no graphics acceleration:
 * on a graphics chip both run at about the same rate and the standard one sees more. */
export function modelFor(balanced: string, choice: ModelChoice, fastAvailable: boolean, hasGpu: boolean): string {
  const fast = fastModelPath(balanced);
  return fast && fastAvailable && (choice === 'fast' || (choice === 'auto' && !hasGpu)) ? fast : balanced;
}

/** A missing file must not count, even when a server answers it with a web page. */
export async function isModelHosted(path: string, fetcher: typeof fetch = fetch): Promise<boolean> {
  try {
    const response = await fetcher(path, { method: 'HEAD', credentials: 'omit' });
    return response.ok && !/html|json/i.test(response.headers.get('content-type') ?? '');
  } catch {
    return false;
  }
}

const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* Optional. */ } };
const savedChoice = (): ModelChoice => {
  const value = read(CHOICE_KEY);
  return value === 'fast' || value === 'balanced' ? value : 'auto';
};

type State = {
  choice: ModelChoice;
  fastAvailable: boolean;
  setChoice: (choice: ModelChoice) => void;
  check: () => Promise<void>;
};

let checked = false;

export const useModelStore = create<State>(set => ({
  choice: savedChoice(),
  // Remembered from the last visit, so detection never waits for the check.
  fastAvailable: read(FAST_KEY) === 'yes',
  setChoice: choice => { write(CHOICE_KEY, choice); set({ choice }); },
  check: async () => {
    const fast = fastModelPath(BALANCED);
    if (checked || !fast) return;
    checked = true;
    const available = await isModelHosted(fast);
    write(FAST_KEY, available ? 'yes' : 'no');
    set({ fastAvailable: available });
  },
}));

export function useModelPath(): string {
  const choice = useModelStore(state => state.choice);
  const fastAvailable = useModelStore(state => state.fastAvailable);
  return modelFor(BALANCED, choice, fastAvailable, typeof navigator !== 'undefined' && 'gpu' in navigator);
}
