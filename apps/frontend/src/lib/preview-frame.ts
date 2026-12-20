// Sandboxed frames can have a different viewport from the host in Edge device emulation.
export const previewFrameScript =
  'new ResizeObserver(()=>parent.postMessage({previewWidth:innerWidth},"*")).observe(document.documentElement)'
