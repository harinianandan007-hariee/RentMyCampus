import { useCallback } from 'react';

export function useWorkspaceScroll(containerId = 'workspace-scroll-container') {
  const scrollWorkspaceToTop = useCallback(() => {
    const scroller = document.getElementById(containerId);
    if (scroller) {
      scroller.scrollTo({ top: 0, behavior: 'smooth' });
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [containerId]);

  return { scrollWorkspaceToTop };
}
