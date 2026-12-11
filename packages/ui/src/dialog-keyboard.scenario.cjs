// Scenario of src/dialog-keyboard.spec.tsx, run as a child process with a TypeScript register hook:
// a page with a trigger button and the Dialog, in a browser-like document (jsdom, which the web
// application already carries). Prints one JSON line with what the page shows after each step.
const { createRequire } = require('node:module');
const { join } = require('node:path');

const fromWeb = createRequire(join(__dirname, '..', '..', '..', 'apps', 'web', 'package.json'));
const { JSDOM } = fromWeb('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true });
for (const key of [
  'window',
  'document',
  'navigator',
  'HTMLElement',
  'Node',
  'KeyboardEvent',
  'MouseEvent',
]) {
  Object.defineProperty(globalThis, key, {
    value: dom.window[key],
    configurable: true,
    writable: true,
  });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const React = require('react');
const { act } = React;
const { createRoot } = require('react-dom/client');
const { Button, Dialog } = require('./index.ts');

function Page() {
  const [open, setOpen] = React.useState(false);
  return React.createElement(
    React.Fragment,
    null,
    React.createElement(Button, { id: 'trigger', onClick: () => setOpen(true) }, 'Translate'),
    React.createElement(
      Dialog,
      { open, title: 'Translate this document?', onClose: () => setOpen(false) },
      'The translation takes about a minute.',
    ),
  );
}

async function main() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(React.createElement(Page)));
  const trigger = document.getElementById('trigger');
  trigger.focus();
  await act(async () => trigger.click());
  const openAfterClick = document.querySelectorAll('[role="dialog"]').length;
  // the key goes where the keyboard focus is, as in a browser
  const target = document.activeElement || document.body;
  await act(async () => {
    target.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  const openAfterEscape = document.querySelectorAll('[role="dialog"]').length;
  await act(async () => root.unmount());
  process.stdout.write(JSON.stringify({ openAfterClick, openAfterEscape }) + '\n');
}

main().catch((error) => {
  process.stderr.write(String(error && error.stack ? error.stack : error) + '\n');
  process.exit(1);
});
