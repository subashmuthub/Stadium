/**
 * YouTube video IDs for the 14 live stadium screens (6 overhead Shorts + 8 ring Shorts).
 * Change these IDs to update what plays on the screens.
 * Broken/unavailable videos are automatically skipped by the player manager.
 */
export const SCREEN_PLAYLISTS = {
  footballShorts: [
    'LXb3EKWsInQ',
    'aqz-KE-bpKQ',
    'ScMzIvxBSi4',
    'YE7VzlLtp-4',
    'jNQXAC9IVRw',
  ],
  // Per-screen offset into the playlist so screens show different clips simultaneously
  screenOffsets: [0, 1, 2, 3, 4, 0, 1, 2, 3, 4, 0, 1, 2, 3],
};
