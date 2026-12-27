export function canStartMoreSwipe(pathname: string, x: number) {
  // Leave the system's left-edge Back gesture clear.
  return (pathname === '/' || pathname === '/planner' || pathname === '/nutrition') && x > 22 && x < 95;
}

export function isMoreSwipe(dx: number, dy: number, minimumDistance = 75) {
  const verticalDistance = Math.abs(dy);
  return dx > minimumDistance && verticalDistance < 35 && dx > verticalDistance * 2;
}
