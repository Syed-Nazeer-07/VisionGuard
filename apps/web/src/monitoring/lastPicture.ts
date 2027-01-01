/** The last picture of each camera, kept on this device so that a camera shows
 * its road at once the next time, while the live video is still connecting. */
const key = (id: string) => 'visionguard:camera-picture:' + id;

export function lastPicture(id: string): string | undefined {
  try { return localStorage.getItem(key(id)) ?? undefined; } catch { return undefined; }
}

export function keepPicture(id: string, source: HTMLCanvasElement) {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = Math.min(480, source.width);
    canvas.height = Math.round(source.height * canvas.width / source.width);
    canvas.getContext('2d')?.drawImage(source, 0, 0, canvas.width, canvas.height);
    localStorage.setItem(key(id), canvas.toDataURL('image/jpeg', .7));
  } catch { /* Optional: storage may be full or blocked. */ }
}
