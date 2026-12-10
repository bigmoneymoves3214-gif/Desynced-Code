import "@testing-library/jest-dom/vitest";

// jsdom does not implement the layout APIs used by keyboard-accessible menus.
HTMLElement.prototype.scrollIntoView ??= () => {};
HTMLElement.prototype.hasPointerCapture ??= () => false;
