// Cloud copies cost the project owner money, so they are capped.
export const MAX_VIDEO_BYTES = 500 * 1024 * 1024
export const MAX_ACCOUNT_BYTES = 2 * 1024 * 1024 * 1024

/** Why a new upload is refused, or null. `stored` is what the account already keeps.
 * Admins own the storage bill, so only the size of one file limits them. */
export function uploadRefusal(fileSize: number, stored: number, role: unknown): string | null {
  if (!Number.isSafeInteger(fileSize) || fileSize < 1) return 'Invalid fileSize'
  if (fileSize > MAX_VIDEO_BYTES) return 'Cloud backup takes videos up to 500 MB.'
  if (role !== 'Admin' && stored + fileSize > MAX_ACCOUNT_BYTES) {
    return 'Your 2 GB of cloud storage is full. Delete a saved video to upload another.'
  }
  return null
}
