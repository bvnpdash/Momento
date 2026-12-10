/**
 * Stand-in: the original snapshot module (draws the folder front into a canvas for the WebGL cloth) was not supplied.
 * Rejecting makes the engine keep the plain CSS front, so the folder still opens and animates.
 */
export async function snapshot(_front: HTMLElement, _root: HTMLElement): Promise<HTMLCanvasElement & { cw: number; ch: number }> {
  throw new Error('snapshot is not available')
}
