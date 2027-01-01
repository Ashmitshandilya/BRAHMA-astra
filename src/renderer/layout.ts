import { useSyncExternalStore } from 'react';

/** Sizes the scene and the stylesheets have to agree on, in CSS pixels. */
export const SIDE = 264;
export const BAR = 44;

/** Width of the conversation when it stands next to the flower. */
export const columnFor = (width: number): number => Math.round(Math.min(680, Math.max(560, (width - SIDE) * 0.52)));

/** Whether the flower and the conversation fit next to each other. */
export const isRoomy = (width: number): boolean => width - SIDE - columnFor(width) >= 380;

const follow = (changed: () => void) => {
  window.addEventListener('resize', changed);
  return () => window.removeEventListener('resize', changed);
};

export const useWidth = (): number => useSyncExternalStore(follow, () => window.innerWidth);
export const useHeight = (): number => useSyncExternalStore(follow, () => window.innerHeight);
