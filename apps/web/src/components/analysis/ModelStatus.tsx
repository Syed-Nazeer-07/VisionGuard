const MB = 1024 * 1024;

/** What the detector is doing before the first boxes can appear. */
export function ModelStatus({ stage, progress, cached, cpu }: {
  stage: 'downloading' | 'initializing';
  progress: { receivedBytes: number; totalBytes: number | null } | null;
  cached: boolean;
  cpu: boolean;
}) {
  const total = stage === 'downloading' && !cached ? progress?.totalBytes : null;
  const fraction = total ? Math.min(1, progress!.receivedBytes / total) : undefined;
  const label = stage === 'initializing' ? (cpu ? 'Starting detector on CPU…' : 'Starting detector…')
    : cached ? 'Loading saved model…' : 'Downloading detection model…';
  const amount = stage === 'downloading' && !cached && progress
    ? fraction === undefined ? `${Math.round(progress.receivedBytes / MB)} MB`
      : `${Math.round(fraction * 100)}% of ${Math.round(total! / MB)} MB`
    : '';
  return <div className="vg-model-status" role="status">
    <span>{label} {amount}</span>
    <progress aria-label={label} value={fraction}/>
  </div>;
}
