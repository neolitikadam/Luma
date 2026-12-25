/** Live Engine over the Swift player (AVPlayer or libVLC, chosen natively). */
import { media } from '../../native.ts';
import type { Engine } from './PlaybackController.ts';

export function createNativeEngine(): Engine {
  let position = 0;
  let ahead: number | null = null;
  let ready = 0;
  let paused = false;
  return {
    open(url, emit) {
      position = 0;
      ahead = null;
      ready = 0;
      paused = false;
      media.open(url, 0, (e) => {
        switch (e.event) {
          case 'playing': ready = 4; paused = false; emit('playing'); break;
          case 'resumed': ready = 4; paused = false; emit('playing'); break;
          case 'waiting': ready = 2; emit('waiting'); break;
          case 'paused': paused = true; break;
          case 'time': position = e.position; ahead = e.ahead ?? null; break;
          case 'ended': emit('ended'); break;
          case 'error': emit('error', e.message); break;
        }
      });
    },
    close: () => media.close(),
    currentTime: () => position,
    health: () => ({ ready, ahead }),
    paused: () => paused,
    resume: () => media.pause(false),
  };
}
