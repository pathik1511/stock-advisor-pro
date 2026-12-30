/**
 * Mounts one of the app's plain-JavaScript views inside React, so views can be
 * tested with React Testing Library. Usage:
 *   render(<ViewHost view="portfolio" onReady={done} />)
 */
import React, { useEffect, useRef } from 'react';
import { cleanup } from '@testing-library/react';

export default function ViewHost({ view, onReady, onError }) {
  const ref = useRef(null);
  useEffect(() => {
    let live = true;
    Promise.resolve(window.VIEWS[view](ref.current)).then(() => live && onReady?.(), (e) => live && onError?.(e));
    return () => { live = false; };
  }, [view]);
  return <section id="view-root" className="view-root" ref={ref} />;
}

/** Render a view and wait for its own promise to finish. */
export async function mountView(render, view) {
  cleanup();                                           // the previous view, if any
  document.getElementById('view-root')?.remove();      // index.html's copy
  let ui;
  await new Promise((resolve, reject) => { ui = render(<ViewHost view={view} onReady={resolve} onError={reject} />); });
  return ui;
}
