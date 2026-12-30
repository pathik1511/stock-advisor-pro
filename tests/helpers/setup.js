import '@testing-library/jest-dom/vitest';
import { afterEach, vi } from 'vitest';
import { cleanup } from '@testing-library/react';

// Browser features jsdom doesn't have.
window.matchMedia ??= (query) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} });
Element.prototype.scrollIntoView ??= () => {};
HTMLCanvasElement.prototype.getContext = () => ({});
window.alert = vi.fn();
window.confirm = vi.fn(() => true);
window.scrollTo = () => {};

afterEach(() => {
  cleanup();
  document.querySelectorAll('.aq-overlay, .glossary-popover, #toast > *').forEach((el) => el.remove());
});
