/** Target frame time for every visible animation: ~60 fps. The Mochi characters (settings, island notch, previews) and the
 *  other canvas animations draw through this one gate. A gate of 15 ms lets every frame through on a 60 Hz screen and
 *  every 2nd on 120 Hz, so those screens get 60 fps (a 144 Hz screen gets 72). Hidden/parked windows still stop their loops
 *  entirely. Set it to 30 to halve their GPU/CPU again (~30 fps). */
export const FRAME_MS = 15;

/** Frame time for a Mochi that is plainly at rest (idle emote, nothing moving, no cursor near): ~20 fps. Its only motion
 *  is slow ambient drift (float, small sways, blinks, which switch it back to FRAME_MS while they play), so this looks the
 *  same as 60 fps at a fraction of the GPU cost. Anything that moves or reacts is back at FRAME_MS on the next frame. */
export const IDLE_FRAME_MS = 50;

/** Frame time for a sleeping Mochi: ~30 fps. Its motion is slow breathing and floating Zs. */
export const SLEEP_FRAME_MS = 33;
