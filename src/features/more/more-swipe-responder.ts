import { PanResponder } from 'react-native';

import { canStartMoreSwipe, isMoreSwipe } from './more-swipe';

export function createMoreSwipeResponder(pathname: string, onOpen: () => void) {
  let start: { x: number; y: number } | null = null;

  return PanResponder.create({
    onStartShouldSetPanResponderCapture: ({ nativeEvent }) => {
      const { pageX, pageY, touches } = nativeEvent;
      start = touches.length === 1 && canStartMoreSwipe(pathname, pageX) ? { x: pageX, y: pageY } : null;
      return false;
    },
    onMoveShouldSetPanResponderCapture: ({ nativeEvent }) => {
      if (!start) return false;
      const dx = nativeEvent.pageX - start.x;
      const dy = nativeEvent.pageY - start.y;
      if (dx < -10 || Math.abs(dy) >= 35 || nativeEvent.touches.length !== 1) {
        start = null;
        return false;
      }
      return isMoreSwipe(dx, dy, 16);
    },
    onPanResponderStart: ({ nativeEvent }) => {
      if (nativeEvent.touches.length !== 1) start = null;
    },
    onPanResponderRelease: ({ nativeEvent }) => {
      if (start && isMoreSwipe(nativeEvent.pageX - start.x, nativeEvent.pageY - start.y)) onOpen();
      start = null;
    },
    onPanResponderReject: () => { start = null; },
    onPanResponderTerminate: () => { start = null; },
  });
}
