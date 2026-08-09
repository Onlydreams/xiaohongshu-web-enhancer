import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const userscriptSource = readFileSync(
  new URL('../xiaohongshu-enhance.user.js', import.meta.url),
  'utf8',
);

function createClassList() {
  const values = new Set();

  return {
    add(value) {
      values.add(value);
    },
    contains(value) {
      return values.has(value);
    },
    remove(value) {
      values.delete(value);
    },
  };
}

function createControl({ hasButton = true, icon = '', label = '' } = {}) {
  let buttonClickCount = 0;
  let rootClickCount = 0;
  const button = {
    click() {
      buttonClickCount += 1;
    },
  };

  return {
    click() {
      rootClickCount += 1;
    },
    get buttonClickCount() {
      return buttonClickCount;
    },
    get rootClickCount() {
      return rootClickCount;
    },
    querySelector(selector) {
      if (selector === '.btn-wrapper') {
        return hasButton ? button : null;
      }

      if (selector === '.tip-text') {
        return label ? { textContent: label } : null;
      }

      if (selector === 'use') {
        return icon
          ? {
              getAttribute(name) {
                return name === 'xlink:href' || name === 'href' ? icon : null;
              },
            }
          : null;
      }

      return null;
    },
    setState({ nextIcon = '', nextLabel = '' }) {
      icon = nextIcon;
      label = nextLabel;
    },
  };
}

function runUserscript(initialControl) {
  let currentControl = initialControl;
  let mutationCallback;
  let mutationOptions;
  let nextTimerId = 1;
  let now = 10_000;
  const eventHandlers = new Map();
  const styles = [];
  const timeouts = new Map();
  const documentElement = {
    append(element) {
      styles.push(element);
    },
    classList: createClassList(),
  };

  const context = {
    clearInterval() {},
    clearTimeout(timerId) {
      timeouts.delete(timerId);
    },
    Date: {
      now: () => now,
    },
    MutationObserver: class {
      constructor(callback) {
        mutationCallback = callback;
      }

      disconnect() {
        mutationCallback = null;
      }

      observe(_target, options) {
        mutationOptions = options;
      }
    },
    document: {
      createElement(tagName) {
        assert.equal(tagName, 'style');
        return { textContent: '' };
      },
      documentElement,
      querySelector(selector) {
        assert.equal(selector, '#image-note-filter-el');
        return currentControl;
      },
    },
    setInterval() {
      return 1;
    },
    setTimeout(callback, delay = 0) {
      const timerId = nextTimerId;
      nextTimerId += 1;

      if (delay === 0) {
        callback();
      } else {
        timeouts.set(timerId, {
          callback,
          dueAt: now + delay,
        });
      }

      return timerId;
    },
    window: {
      addEventListener(name, callback) {
        eventHandlers.set(name, callback);
      },
      removeEventListener(name, callback) {
        if (eventHandlers.get(name) === callback) {
          eventHandlers.delete(name);
        }
      },
    },
  };

  vm.runInNewContext(userscriptSource, context, {
    filename: 'xiaohongshu-enhance.user.js',
  });

  return {
    advanceTime(milliseconds) {
      now += milliseconds;

      let dueTimers;
      do {
        dueTimers = [...timeouts.entries()].filter(
          ([, timer]) => timer.dueAt <= now,
        );
        for (const [timerId, timer] of dueTimers) {
          timeouts.delete(timerId);
          timer.callback();
        }
      } while (dueTimers.length > 0);
    },
    get feedGuardCss() {
      return styles.map((style) => style.textContent).join('\n');
    },
    get isFeedHidden() {
      return documentElement.classList.contains(
        'xhs-enhancer-image-filter-pending',
      );
    },
    get observerOptions() {
      return mutationOptions;
    },
    hasEventHandler(name) {
      return eventHandlers.has(name);
    },
    hasDocumentClass(name) {
      return documentElement.classList.contains(name);
    },
    runMutationCheck() {
      mutationCallback?.();
    },
    setControl(control) {
      currentControl = control;
    },
    triggerEvent(name) {
      eventHandlers.get(name)?.();
    },
  };
}

test('runs before the page renders its feed', () => {
  assert.match(userscriptSource, /\/\/ @run-at\s+document-start/);
});

test('clicks the inactive image-note filter', () => {
  const control = createControl({
    icon: '#imgNote',
    label: '只看图文',
  });

  runUserscript(control);

  assert.equal(control.buttonClickCount, 1);
  assert.equal(control.rootClickCount, 0);
});

test('does not click an active image-note filter', () => {
  const control = createControl({
    icon: '#imgNoteSelect',
    label: '取消只看图文',
  });

  const harness = runUserscript(control);

  assert.equal(control.buttonClickCount, 0);
  assert.equal(harness.isFeedHidden, false);
});

test('does not click while the filter is loading', () => {
  const control = createControl({
    icon: '#loading',
  });

  const harness = runUserscript(control);

  assert.equal(control.buttonClickCount, 0);
  assert.equal(harness.isFeedHidden, true);
});

test('observes icon and label state changes', () => {
  const harness = runUserscript(null);

  assert.equal(harness.observerOptions.attributes, true);
  assert.equal(harness.observerOptions.characterData, true);
  assert.equal(harness.observerOptions.childList, true);
  assert.equal(harness.observerOptions.subtree, true);
});

test('waits for a dynamically rendered filter', () => {
  const control = createControl({
    icon: '#imgNote',
  });
  const harness = runUserscript(null);

  harness.setControl(control);
  harness.runMutationCheck();

  assert.equal(control.buttonClickCount, 1);
});

test('attempts the automatic click only once per document', () => {
  const control = createControl({
    icon: '#imgNote',
  });
  const harness = runUserscript(control);

  harness.runMutationCheck();
  harness.triggerEvent('pageshow');

  assert.equal(control.buttonClickCount, 1);

  harness.advanceTime(3000);
  harness.runMutationCheck();

  assert.equal(control.buttonClickCount, 1);
});

test('reveals the feed after the filter becomes active', () => {
  const control = createControl({
    icon: '#imgNote',
    label: '只看图文',
  });
  const harness = runUserscript(control);

  assert.equal(harness.isFeedHidden, true);

  control.setState({
    nextIcon: '#imgNoteSelect',
    nextLabel: '取消只看图文',
  });
  harness.runMutationCheck();

  assert.equal(harness.isFeedHidden, false);
  assert.match(harness.feedGuardCss, /prefers-reduced-motion/);
});

test('keeps an inactive back-to-top button from shifting the image filter', () => {
  const control = createControl({
    icon: '#imgNoteSelect',
    label: '取消只看图文',
  });
  const harness = runUserscript(control);

  assert.match(
    harness.feedGuardCss,
    /\.floating-btn-sets \.back-top:not\(\.active\)/,
  );
  assert.match(harness.feedGuardCss, /display: none !important/);
  assert.match(
    harness.feedGuardCss,
    /\.floating-btn-sets:has\(\.back-top\.active\) #image-note-filter-el/,
  );
});

test('installs title-filter pre-gates and scopes layout overrides to ready elements', () => {
  const control = createControl({
    icon: '#imgNoteSelect',
    label: '取消只看图文',
  });
  const harness = runUserscript(control);

  assert.match(
    harness.feedGuardCss,
    /html\.xhs-enhancer-title-filter-active/u,
  );
  assert.match(
    harness.feedGuardCss,
    /#exploreFeeds\.feeds-container\[data-xhs-enhancer-owned\]\[data-xhs-enhancer-compacted\]\[data-xhs-enhancer-title-filter-ready\]/u,
  );
  assert.match(
    harness.feedGuardCss,
    /height: var\(--xhs-enhancer-feed-height\) !important/u,
  );
  assert.match(
    harness.feedGuardCss,
    /#exploreFeeds\.feeds-container:not\(\[data-xhs-enhancer-title-filter-ready\]\):not\(\[data-xhs-enhancer-title-filter-bypass\]\)/u,
  );
  assert.match(
    harness.feedGuardCss,
    /> section\.note-item\[data-note-id\]:not\(\[data-xhs-enhancer-card-ready\]\)/u,
  );
  assert.match(
    harness.feedGuardCss,
    /\[data-xhs-enhancer-title-filtered\][^{]*\{\s*display: none !important/su,
  );
  assert.equal(
    harness.hasDocumentClass('xhs-enhancer-title-filter-active'),
    false,
  );
});

test('respects manual cancellation until the document is reloaded', () => {
  const control = createControl({
    icon: '#imgNote',
    label: '只看图文',
  });
  const harness = runUserscript(control);

  assert.equal(control.buttonClickCount, 1);

  control.setState({
    nextIcon: '#imgNoteSelect',
    nextLabel: '取消只看图文',
  });
  harness.runMutationCheck();

  control.setState({
    nextIcon: '#imgNote',
    nextLabel: '只看图文',
  });
  harness.runMutationCheck();
  harness.triggerEvent('pageshow');

  assert.equal(control.buttonClickCount, 1);
  assert.equal(harness.isFeedHidden, false);

  const refreshedControl = createControl({
    icon: '#imgNote',
    label: '只看图文',
  });
  harness.setControl(refreshedControl);
  harness.runMutationCheck();

  assert.equal(refreshedControl.buttonClickCount, 0);

  const reloadedDocumentControl = createControl({
    icon: '#imgNote',
    label: '只看图文',
  });
  runUserscript(reloadedDocumentControl);

  assert.equal(reloadedDocumentControl.buttonClickCount, 1);
});

test('respects cancellation before success has been confirmed', () => {
  const control = createControl({
    icon: '#imgNote',
    label: '只看图文',
  });
  const harness = runUserscript(control);

  control.setState({
    nextIcon: '#loading',
  });
  harness.runMutationCheck();

  control.setState({
    nextIcon: '#imgNote',
    nextLabel: '只看图文',
  });
  harness.runMutationCheck();
  harness.advanceTime(3000);
  harness.runMutationCheck();

  assert.equal(control.buttonClickCount, 1);
  assert.equal(harness.isFeedHidden, false);
});

test('reveals the feed when the filter does not appear before the timeout', () => {
  const harness = runUserscript(null);

  assert.equal(harness.isFeedHidden, true);

  harness.advanceTime(6000);

  assert.equal(harness.isFeedHidden, false);
});

test('continues waiting for a late filter after revealing the feed', () => {
  const control = createControl({
    icon: '#imgNote',
    label: '只看图文',
  });
  const harness = runUserscript(null);

  harness.advanceTime(6000);
  harness.setControl(control);
  harness.runMutationCheck();

  assert.equal(harness.isFeedHidden, false);
  assert.equal(control.buttonClickCount, 1);
});

test('does not extend the initial reveal deadline on page events', () => {
  const harness = runUserscript(null);

  harness.advanceTime(3000);
  harness.triggerEvent('pageshow');
  harness.triggerEvent('popstate');
  harness.advanceTime(3000);

  assert.equal(harness.isFeedHidden, false);
});

test('cleans up page event handlers after automatic filtering completes', () => {
  const control = createControl({
    icon: '#imgNoteSelect',
    label: '取消只看图文',
  });
  const harness = runUserscript(control);

  assert.equal(harness.hasEventHandler('pageshow'), false);
  assert.equal(harness.hasEventHandler('popstate'), false);
});

test('stops waiting when the automatic attempt deadline expires', () => {
  const control = createControl({
    icon: '#imgNote',
    label: '只看图文',
  });
  const harness = runUserscript(null);

  harness.advanceTime(15000);
  harness.setControl(control);
  harness.runMutationCheck();

  assert.equal(control.buttonClickCount, 0);
  assert.equal(harness.hasEventHandler('pageshow'), false);
  assert.equal(harness.hasEventHandler('popstate'), false);
});
