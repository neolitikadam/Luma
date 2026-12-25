/** VodEngine over the Swift player (AVPlayer or libVLC, chosen natively). */
import { media } from '../../native.ts';
import type { VodEngine } from './VodController.ts';

export function createVideoEngine(): VodEngine {
  let position = 0;
  let duration = 0;
  return {
    open(url, emit) {
      position = 0;
      duration = 0;
      media.open(url, 0, (e) => {
        switch (e.event) {
          case 'playing': emit('playing'); break;
          case 'resumed': emit('playing'); break;
          case 'paused': emit('pause'); break;
          case 'waiting': emit('waiting'); break;
          case 'seeked': emit('seeked'); break;
          case 'ended': emit('ended'); break;
          case 'error': emit('error'); break;
          case 'time': {
            position = e.position;
            if (e.duration > 0 && Math.abs(e.duration - duration) > 0.5) {
              const first = duration === 0;
              duration = e.duration;
              if (first) emit('loaded');
              emit('duration');
            }
          }
        }
      });
    },
    close: () => media.close(),
    position: () => position,
    duration: () => duration,
    seek: (s) => {
      position = s;
      media.seek(s);
    },
    play: () => media.pause(false),
    pause: () => media.pause(true),
  };
}
