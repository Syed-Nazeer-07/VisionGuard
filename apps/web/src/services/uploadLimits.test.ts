import { describe, expect, it } from 'vitest';
import { MAX_ACCOUNT_BYTES, MAX_VIDEO_BYTES, uploadRefusal } from '../../../../supabase/functions/video-storage/limits';

describe('cloud upload limits', () => {
  it('takes a video up to the file limit and refuses a larger one', () => {
    expect(uploadRefusal(MAX_VIDEO_BYTES, 0, 'Viewer')).toBeNull();
    expect(uploadRefusal(MAX_VIDEO_BYTES + 1, 0, 'Admin')).toContain('500 MB');
    expect(uploadRefusal(0, 0, 'Viewer')).toBe('Invalid fileSize');
  });

  it('stops an account at its total, except the owner who pays for it', () => {
    expect(uploadRefusal(1024, MAX_ACCOUNT_BYTES, 'Viewer')).toContain('2 GB');
    expect(uploadRefusal(1024, MAX_ACCOUNT_BYTES, undefined)).toContain('2 GB');
    expect(uploadRefusal(1024, MAX_ACCOUNT_BYTES, 'Admin')).toBeNull();
  });
});
