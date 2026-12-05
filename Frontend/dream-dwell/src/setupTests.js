// jest-dom adds custom jest matchers for asserting on DOM nodes.
// allows you to do things like:
// expect(element).toHaveTextContent(/react/i)
// learn more: https://github.com/testing-library/jest-dom
import '@testing-library/jest-dom';

// CRA 5's jsdom predates TextEncoder/TextDecoder globals; react-router v7
// (and other modern deps) require them at import time.
import { TextEncoder, TextDecoder } from 'util';

if (typeof global.TextEncoder === 'undefined') global.TextEncoder = TextEncoder;
if (typeof global.TextDecoder === 'undefined') global.TextDecoder = TextDecoder;

// jsdom lacks browser-only APIs that maplibre-gl touches at import time.
if (typeof window !== 'undefined') {
  if (typeof window.URL.createObjectURL === 'undefined') {
    window.URL.createObjectURL = () => 'blob:jest-stub';
  }
  if (typeof window.URL.revokeObjectURL === 'undefined') {
    window.URL.revokeObjectURL = () => {};
  }
  if (typeof window.matchMedia === 'undefined') {
    window.matchMedia = (query) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    });
  }
}
