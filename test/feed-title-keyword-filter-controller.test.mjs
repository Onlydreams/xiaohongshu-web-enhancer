import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const userscriptSource = readFileSync(
  new URL('../xiaohongshu-enhance.user.js', import.meta.url),
  'utf8',
);

function loadTestApi() {
  let testApi;
  const document = { documentElement: null };
  vm.runInNewContext(
    userscriptSource,
    {
      __XHS_ENHANCER_TEST_HOOK__(api) {
        testApi = api;
      },
      document,
      MutationObserver: class {
        disconnect() {}

        observe() {}
      },
    },
    { filename: 'xiaohongshu-enhance.user.js' },
  );
  assert.ok(testApi);
  return testApi;
}

const {
  bootstrapFeedTitleKeywordFilter,
  createFeedTitleKeywordFilterController,
  measureNativeLayout,
  titleFilterDom,
  titleFilterLifecycle,
  validateNativeMasonryModel,
} = loadTestApi();

function createStyleDeclaration(initialProperties = {}) {
  const properties = new Map(
    Object.entries(initialProperties).map(([name, value]) => [
      name,
      { priority: '', value: String(value) },
    ]),
  );
  return {
    get height() {
      return properties.get('height')?.value ?? '';
    },
    get transform() {
      return properties.get('transform')?.value ?? '';
    },
    getPropertyPriority(name) {
      return properties.get(name)?.priority ?? '';
    },
    getPropertyValue(name) {
      return properties.get(name)?.value ?? '';
    },
    removeProperty(name) {
      const value = properties.get(name)?.value ?? '';
      properties.delete(name);
      return value;
    },
    setProperty(name, value, priority = '') {
      properties.set(name, { priority, value: String(value) });
    },
  };
}

function createClassList(initialClasses = []) {
  const values = new Set(initialClasses);
  return {
    add(...names) {
      names.forEach((name) => values.add(name));
    },
    contains(name) {
      return values.has(name);
    },
    remove(...names) {
      names.forEach((name) => values.delete(name));
    },
    toggle(name, force) {
      const enabled = force === undefined ? !values.has(name) : Boolean(force);
      if (enabled) {
        values.add(name);
      } else {
        values.delete(name);
      }
      return enabled;
    },
  };
}

function createComputedStyle({
  horizontalGap = '',
  position,
  transform = 'none',
  verticalGap = '',
}) {
  return {
    borderBottomWidth: '0px',
    borderLeftWidth: '0px',
    borderRightWidth: '0px',
    borderTopWidth: '0px',
    boxSizing: 'border-box',
    paddingBottom: '0px',
    paddingLeft: '0px',
    paddingRight: '0px',
    paddingTop: '0px',
    position,
    transform,
    getPropertyValue(name) {
      if (name === '--horizontalGapPx') {
        return horizontalGap;
      }
      if (name === '--verticalGapPx') {
        return verticalGap;
      }
      return '';
    },
  };
}

function createElement({
  box = { height: 0, left: 0, top: 0, width: 0 },
  classes = [],
  computedStyle = createComputedStyle({ position: 'static' }),
  id = '',
  noteId = null,
  tagName = 'div',
  textContent = '',
  transform = '',
} = {}) {
  const attributes = new Map();
  if (id) {
    attributes.set('id', id);
  }
  if (noteId !== null) {
    attributes.set('data-note-id', noteId);
  }
  const element = {
    box: { ...box },
    children: [],
    classList: createClassList(classes),
    computedStyle,
    isConnected: true,
    nodeType: 1,
    parentElement: null,
    style: createStyleDeclaration(transform ? { transform } : {}),
    tagName: tagName.toUpperCase(),
    textContent,
    append(child) {
      child.parentElement = this;
      child.isConnected = this.isConnected;
      this.children.push(child);
    },
    getAttribute(name) {
      if (name === 'class') {
        return null;
      }
      return attributes.get(name) ?? null;
    },
    getBoundingClientRect() {
      return { ...this.box };
    },
    hasAttribute(name) {
      return attributes.has(name);
    },
    matches(selector) {
      if (selector === titleFilterDom.cardSelector) {
        return (
          this.tagName === 'SECTION' &&
          this.classList.contains('note-item') &&
          attributes.has('data-note-id')
        );
      }
      if (selector === titleFilterDom.floatingControlsSelector) {
        return this.classList.contains('floating-btn-sets');
      }
      if (selector === titleFilterDom.rootSelector) {
        return (
          attributes.get('id') === 'exploreFeeds' &&
          this.classList.contains('feeds-container')
        );
      }
      if (selector === titleFilterDom.titleSelector) {
        return (
          this.tagName === 'A' &&
          this.classList.contains('title') &&
          (attributes.get('href') ?? '').startsWith('/explore/')
        );
      }
      return false;
    },
    querySelector(selector) {
      for (const child of this.children) {
        if (child.matches(selector)) {
          return child;
        }
        const descendant = child.querySelector(selector);
        if (descendant) {
          return descendant;
        }
      }
      return null;
    },
    removeAttribute(name) {
      attributes.delete(name);
      this.onAttributeChange?.(name);
    },
    setAttribute(name, value) {
      attributes.set(name, String(value));
      this.onAttributeChange?.(name);
    },
  };
  if (classes.length > 0) {
    attributes.set('class', classes.join(' '));
  }
  return element;
}

function setConnected(element, connected) {
  element.isConnected = connected;
  for (const child of element.children) {
    setConnected(child, connected);
  }
}

function createCard({ id, title, x, y }) {
  const transform = `translate(${x}px, ${y}px)`;
  const card = createElement({
    box: { height: 150, left: 50 + x, top: 80 + y, width: 100 },
    classes: ['note-item'],
    computedStyle: createComputedStyle({
      position: 'absolute',
      transform,
    }),
    noteId: id,
    tagName: 'section',
    transform,
  });
  const titleLink = createElement({
    classes: ['title'],
    tagName: 'a',
    textContent: title,
  });
  titleLink.setAttribute('href', `/explore/${id}`);
  const author = createElement({ tagName: 'span', textContent: '普通作者' });
  card.append(titleLink);
  card.append(author);
  card.titleLink = titleLink;
  card.author = author;
  return card;
}

function createFeedRoot({ invalid = false, titles } = {}) {
  const root = createElement({
    box: { height: 320, left: 50, top: 80, width: 220 },
    classes: ['feeds-container'],
    computedStyle: createComputedStyle({
      horizontalGap: '20px',
      position: 'relative',
      verticalGap: '10px',
    }),
    id: 'exploreFeeds',
  });
  const cardTitles = titles ?? ['广告合集', '旅行记录', '正常内容', '美食日记'];
  const positions = invalid
    ? [[0, 0]]
    : [
        [0, 0],
        [120, 0],
        [0, 160],
        [120, 160],
      ];
  const cards = positions.map(([x, y], index) =>
    createCard({
      id: `note-${index}`,
      title: cardTitles[index] ?? `标题 ${index}`,
      x,
      y,
    }),
  );
  cards.forEach((card) => root.append(card));
  const floating = createElement({
    classes: ['floating-btn-sets'],
    computedStyle: createComputedStyle({ position: 'fixed' }),
  });
  root.append(floating);
  return { cards, floating, root };
}

function createScheduler() {
  let currentTime = 0;
  let nextId = 1;
  let requestedFrameCount = 0;
  const cancelledFrames = [];
  const cancelledTimers = [];
  const frames = new Map();
  const timers = new Map();
  return {
    api: {
      cancelFrame(id) {
        if (frames.has(id)) {
          cancelledFrames.push(frames.get(id));
        }
        frames.delete(id);
      },
      clearTimer(id) {
        if (timers.has(id)) {
          cancelledTimers.push(timers.get(id).callback);
        }
        timers.delete(id);
      },
      now() {
        return currentTime;
      },
      requestFrame(callback) {
        const id = nextId++;
        requestedFrameCount += 1;
        frames.set(id, callback);
        return id;
      },
      setTimer(callback, delay) {
        const id = nextId++;
        timers.set(id, { at: currentTime + delay, callback });
        return id;
      },
    },
    advance(milliseconds) {
      const target = currentTime + milliseconds;
      while (true) {
        const nextTimer = [...timers.entries()]
          .filter(([, timer]) => timer.at <= target)
          .sort((left, right) => left[1].at - right[1].at)[0];
        if (!nextTimer) {
          break;
        }
        const [id, timer] = nextTimer;
        timers.delete(id);
        currentTime = timer.at;
        timer.callback();
      }
      currentTime = target;
    },
    flushFrames() {
      const pending = [...frames.values()];
      frames.clear();
      pending.forEach((callback) => callback(currentTime));
    },
    flushCancelledFrames() {
      const pending = cancelledFrames.splice(0);
      pending.forEach((callback) => callback(currentTime));
    },
    flushCancelledTimers() {
      const pending = cancelledTimers.splice(0);
      pending.forEach((callback) => callback());
    },
    get frameCount() {
      return frames.size;
    },
    get requestedFrameCount() {
      return requestedFrameCount;
    },
    get timerCount() {
      return timers.size;
    },
  };
}

function createObserverFactory() {
  const mutationObservers = [];
  const resizeObservers = [];
  function createObserver(callback, collection) {
    const observer = {
      callback,
      disconnected: false,
      targets: new Map(),
      disconnect() {
        this.disconnected = true;
        this.targets.clear();
      },
      observe(target, options = {}) {
        this.disconnected = false;
        this.targets.set(target, options);
      },
    };
    collection.push(observer);
    return observer;
  }
  return {
    api: {
      createMutationObserver(callback) {
        return createObserver(callback, mutationObservers);
      },
      createResizeObserver(callback) {
        return createObserver(callback, resizeObservers);
      },
    },
    emitMutation(target, records) {
      for (const observer of mutationObservers) {
        if (!observer.disconnected && observer.targets.has(target)) {
          observer.callback(records);
        }
      }
    },
    emitResize(target) {
      for (const observer of resizeObservers) {
        if (!observer.disconnected && observer.targets.has(target)) {
          observer.callback([{ target }]);
        }
      }
    },
    mutationObservers,
    resizeObservers,
  };
}

function createControllerHarness({
  onComputedStyle,
  observerConstructionFails = false,
  pathname = '/explore',
  root,
  search = '',
} = {}) {
  const html = createElement({ tagName: 'html' });
  const document = {
    documentElement: html,
    querySelector(selector) {
      return html.matches(selector) ? html : html.querySelector(selector);
    },
  };
  if (root) {
    html.append(root);
  }
  const location = { pathname, search };
  const scheduler = createScheduler();
  const observers = createObserverFactory();
  const routeCallbacks = new Set();
  const errors = [];
  const runtime = {
    document,
    documentStartedAt: 0,
    getComputedStyle(element) {
      onComputedStyle?.(element, { html });
      return element.computedStyle;
    },
    getScrollY() {
      return 0;
    },
    location,
    findRootReplacementObserverTarget() {
      return html;
    },
    observers: observerConstructionFails
      ? {
          createMutationObserver() {
            throw new Error('injected observer construction failure');
          },
          createResizeObserver() {
            throw new Error('injected observer construction failure');
          },
        }
      : observers.api,
    routeSignals: {
      subscribe(callback) {
        routeCallbacks.add(callback);
        return () => routeCallbacks.delete(callback);
      },
    },
    scheduler: scheduler.api,
  };
  const controller = createFeedTitleKeywordFilterController({
    logger: {
      error(...args) {
        errors.push(args);
      },
    },
    runtime,
  });
  return {
    controller,
    document,
    emitRoute() {
      [...routeCallbacks].forEach((callback) => callback());
    },
    errors,
    html,
    location,
    observers,
    replaceRoot(nextRoot) {
      const previousRoot = document.querySelector(titleFilterDom.rootSelector);
      if (previousRoot) {
        html.children = html.children.filter((child) => child !== previousRoot);
        previousRoot.parentElement = null;
        setConnected(previousRoot, false);
      }
      if (nextRoot) {
        setConnected(nextRoot, true);
        html.append(nextRoot);
      }
    },
    routeCallbacks,
    scheduler,
  };
}

function startAndCommit(harness, settings = { enabled: true, keywords: '广告' }) {
  harness.controller.start(settings);
  harness.scheduler.flushFrames();
}

test('does nothing outside /explore or when the normalized keyword list is empty', () => {
  const fixture = createFeedRoot();
  const harness = createControllerHarness({
    pathname: '/explore/note-1',
    root: fixture.root,
  });
  harness.controller.start({ enabled: true, keywords: '广告' });
  assert.equal(harness.scheduler.frameCount, 0);
  assert.equal(harness.html.classList.contains(titleFilterDom.activeClass), false);

  harness.controller.updateSettings({ enabled: true, keywords: ' |  ' });
  assert.equal(harness.html.classList.contains(titleFilterDom.activeClass), false);
  assert.equal(harness.routeCallbacks.size, 0);
  assert.equal(harness.scheduler.timerCount, 0);
});

test('discovers a feed root rendered after controller startup', () => {
  const harness = createControllerHarness();
  harness.controller.start({ enabled: true, keywords: '广告' });
  assert.equal(harness.scheduler.frameCount, 0);
  const discoveryObserver = harness.observers.mutationObservers.find(
    ({ targets }) => targets.has(harness.html),
  );
  assert.ok(discoveryObserver);

  const fixture = createFeedRoot();
  harness.html.append(fixture.root);
  harness.observers.emitMutation(harness.html, [
    {
      addedNodes: [fixture.root],
      removedNodes: [],
      target: harness.html,
      type: 'childList',
    },
  ]);
  harness.scheduler.flushFrames();

  assert.equal(discoveryObserver.disconnected, true);
  assert.equal(fixture.root.hasAttribute(titleFilterDom.readyAttribute), true);
  assert.equal(
    fixture.cards[0].hasAttribute(titleFilterDom.filteredAttribute),
    true,
  );
});

test('stops initial discovery at six seconds and leaves a late root native', () => {
  const harness = createControllerHarness();
  harness.controller.start({ enabled: true, keywords: '广告' });
  const discoveryObserver = harness.observers.mutationObservers.find(
    ({ targets }) => targets.has(harness.html),
  );
  assert.ok(discoveryObserver);

  harness.scheduler.advance(titleFilterLifecycle.initialRevealTimeoutMs);
  assert.equal(discoveryObserver.disconnected, true);
  assert.equal(harness.html.classList.contains(titleFilterDom.activeClass), false);

  const fixture = createFeedRoot();
  harness.html.append(fixture.root);
  harness.observers.emitMutation(harness.html, [
    {
      addedNodes: [fixture.root],
      removedNodes: [],
      target: harness.html,
      type: 'childList',
    },
  ]);
  harness.emitRoute();
  harness.scheduler.advance(titleFilterLifecycle.routeFallbackIntervalMs);
  harness.scheduler.flushFrames();

  assert.equal(fixture.root.hasAttribute(titleFilterDom.readyAttribute), false);
  assert.equal(
    fixture.cards.some((card) =>
      card.hasAttribute(titleFilterDom.filteredAttribute),
    ),
    false,
  );
  assert.equal(harness.html.classList.contains(titleFilterDom.activeClass), false);
});

test('does not re-arm discovery after the deadline when a late route still has no root', () => {
  const harness = createControllerHarness();
  harness.controller.start({ enabled: true, keywords: '广告' });
  harness.scheduler.advance(titleFilterLifecycle.initialRevealTimeoutMs);

  harness.location.search = '?channel_id=homefeed.fashion_v3';
  harness.emitRoute();
  harness.scheduler.advance(titleFilterLifecycle.routeFallbackIntervalMs);

  assert.equal(
    harness.observers.mutationObservers.filter(
      ({ targets, disconnected }) => targets.has(harness.html) && !disconnected,
    ).length,
    0,
    'a late route with no root must not re-arm the documentElement discovery observer',
  );
  assert.equal(harness.html.classList.contains(titleFilterDom.activeClass), false);
});

test('a keyword revision can retry discovery after the initial deadline', () => {
  const harness = createControllerHarness();
  harness.controller.start({ enabled: true, keywords: '广告' });
  harness.scheduler.advance(titleFilterLifecycle.initialRevealTimeoutMs);

  const fixture = createFeedRoot({
    titles: ['普通一', '旅行二', '普通三', '普通四'],
  });
  harness.html.append(fixture.root);
  harness.controller.updateSettings({ enabled: true, keywords: '旅行' });
  harness.scheduler.advance(titleFilterLifecycle.routeFallbackIntervalMs);
  harness.scheduler.flushFrames();

  assert.equal(fixture.root.hasAttribute(titleFilterDom.readyAttribute), true);
  assert.equal(
    fixture.cards[1].hasAttribute(titleFilterDom.filteredAttribute),
    true,
  );
});

test('a real route change can retry discovery after the initial deadline', () => {
  const harness = createControllerHarness();
  harness.controller.start({ enabled: true, keywords: '广告' });
  harness.scheduler.advance(titleFilterLifecycle.initialRevealTimeoutMs);

  harness.location.pathname = '/user/profile';
  harness.emitRoute();
  const fixture = createFeedRoot();
  harness.html.append(fixture.root);
  harness.location.pathname = '/explore';
  harness.emitRoute();
  harness.scheduler.flushFrames();

  assert.equal(fixture.root.hasAttribute(titleFilterDom.readyAttribute), true);
  assert.equal(
    fixture.cards[0].hasAttribute(titleFilterDom.filteredAttribute),
    true,
  );
});

test('a channel route change can retry discovery after the initial deadline', () => {
  const harness = createControllerHarness();
  harness.controller.start({ enabled: true, keywords: '广告' });
  harness.scheduler.advance(titleFilterLifecycle.initialRevealTimeoutMs);

  const fixture = createFeedRoot();
  harness.html.append(fixture.root);
  harness.location.search = '?channel_id=homefeed.fashion_v3';
  harness.emitRoute();
  harness.scheduler.flushFrames();

  assert.equal(fixture.root.hasAttribute(titleFilterDom.readyAttribute), true);
  assert.equal(
    fixture.cards[0].hasAttribute(titleFilterDom.filteredAttribute),
    true,
  );
});

test('filters only title text and commits a compact two-column layout', () => {
  const fixture = createFeedRoot();
  fixture.cards[2].author.textContent = '广告作者';
  const harness = createControllerHarness({ root: fixture.root });

  harness.controller.start({ enabled: true, keywords: '广告' });
  assert.equal(fixture.root.hasAttribute(titleFilterDom.readyAttribute), false);
  assert.equal(harness.html.classList.contains(titleFilterDom.activeClass), true);
  harness.scheduler.flushFrames();

  assert.equal(fixture.root.hasAttribute(titleFilterDom.readyAttribute), true);
  assert.equal(
    fixture.cards[0].hasAttribute(titleFilterDom.filteredAttribute),
    true,
  );
  assert.equal(
    fixture.cards[1].hasAttribute(titleFilterDom.filteredAttribute),
    false,
  );
  assert.equal(
    fixture.cards[2].style.getPropertyValue(titleFilterDom.yProperty),
    '0px',
  );
  assert.equal(harness.errors.length, 0);
  assert.equal(harness.scheduler.timerCount, 1, 'only route fallback remains');
});

test('coalesces relevant mutations into one frame and ignores author changes', () => {
  const fixture = createFeedRoot();
  const harness = createControllerHarness({ root: fixture.root });
  startAndCommit(harness);

  harness.observers.emitMutation(fixture.root, [
    {
      addedNodes: [],
      removedNodes: [],
      target: fixture.cards[1].author,
      type: 'childList',
    },
  ]);
  assert.equal(harness.scheduler.frameCount, 0);

  const appendedCard = createCard({
    id: 'note-4',
    title: '广告新品',
    x: 0,
    y: 320,
  });
  fixture.root.append(appendedCard);
  fixture.root.box.height = 480;
  harness.observers.emitMutation(fixture.root, [
    {
      addedNodes: [appendedCard],
      removedNodes: [],
      target: fixture.root,
      type: 'childList',
    },
  ]);
  harness.observers.emitMutation(fixture.root, [
    {
      addedNodes: [],
      removedNodes: [],
      target: appendedCard.titleLink,
      type: 'attributes',
    },
  ]);
  assert.equal(harness.scheduler.frameCount, 1);
  assert.equal(
    fixture.root.hasAttribute(titleFilterDom.readyAttribute),
    true,
    'pure append keeps the previous committed root visible until the frame',
  );
  assert.equal(
    appendedCard.hasAttribute(titleFilterDom.cardReadyAttribute),
    false,
  );

  harness.scheduler.flushFrames();
  assert.equal(
    appendedCard.hasAttribute(titleFilterDom.filteredAttribute),
    true,
  );
  assert.equal(
    appendedCard.hasAttribute(titleFilterDom.cardReadyAttribute),
    true,
  );
});

for (const appendOnly of [false, true]) {
  test(`defers and coalesces title reads for ${appendOnly ? 'appended' : 'existing'} cards`, () => {
    const fixture = createFeedRoot();
    const harness = createControllerHarness({ root: fixture.root });
    startAndCommit(harness);
    const changedCard = appendOnly
      ? createCard({ id: 'note-4', title: '普通新品', x: 0, y: 320 })
      : fixture.cards[1];
    let titleReads = 0;
    const cards = appendOnly ? [...fixture.cards, changedCard] : fixture.cards;
    for (const card of cards) {
      const querySelector = card.querySelector.bind(card);
      card.querySelector = (selector) => {
        if (selector === titleFilterDom.titleSelector) {
          titleReads += 1;
        }
        return querySelector(selector);
      };
    }
    if (appendOnly) {
      fixture.root.append(changedCard);
      fixture.root.box.height = 480;
      harness.observers.emitMutation(fixture.root, [
        {
          addedNodes: [changedCard],
          removedNodes: [],
          target: fixture.root,
          type: 'childList',
        },
      ]);
    }
    for (let index = 0; index < 10; index += 1) {
      changedCard.titleLink.textContent = index === 9 ? '广告最终标题' : '普通标题';
      harness.observers.emitMutation(fixture.root, [
        {
          target: changedCard.titleLink,
          type: 'characterData',
        },
      ]);
    }
    assert.equal(titleReads, 0, 'mutation callbacks must not read titles');
    assert.equal(harness.scheduler.frameCount, 1);
    harness.scheduler.flushFrames();
    assert.equal(titleReads, appendOnly ? 1 : fixture.cards.length);
    assert.equal(changedCard.hasAttribute(titleFilterDom.filteredAttribute), true);
    assert.equal(fixture.root.hasAttribute(titleFilterDom.readyAttribute), true);
    assert.equal(harness.errors.length, 0);
  });
}

test('virtualization prune releases detached DOM ownership but keeps its column contribution', () => {
  const fixture = createFeedRoot();
  const harness = createControllerHarness({ root: fixture.root });
  startAndCommit(harness);
  const removedFilteredCard = fixture.cards[0];
  fixture.root.children = fixture.root.children.filter(
    (child) => child !== removedFilteredCard,
  );
  removedFilteredCard.parentElement = null;
  setConnected(removedFilteredCard, false);
  harness.observers.emitMutation(fixture.root, [
    {
      addedNodes: [],
      removedNodes: [removedFilteredCard],
      target: fixture.root,
      type: 'childList',
    },
  ]);

  assert.equal(
    removedFilteredCard.hasAttribute(titleFilterDom.filteredAttribute),
    false,
    'detached cards are restored before their journal references are dropped',
  );
  assert.equal(harness.scheduler.frameCount, 0);

  const appendedCard = createCard({
    id: 'note-4',
    title: '普通追加',
    x: 0,
    y: 320,
  });
  fixture.root.append(appendedCard);
  fixture.root.box.height = 480;
  fixture.root.style.setProperty('height', '480px');
  harness.observers.emitMutation(fixture.root, [
    {
      addedNodes: [appendedCard],
      removedNodes: [],
      target: fixture.root,
      type: 'childList',
    },
  ]);
  harness.scheduler.flushFrames();

  assert.equal(
    appendedCard.style.getPropertyValue(titleFilterDom.yProperty),
    '160px',
    'the pruned filtered card still contributes its 160px removal offset',
  );
});

test('cancels append work when the new card is virtualized away before its frame', () => {
  const fixture = createFeedRoot();
  const harness = createControllerHarness({ root: fixture.root });
  startAndCommit(harness);
  const transientCard = createCard({
    id: 'transient-note',
    title: '广告瞬时卡片',
    x: 0,
    y: 320,
  });
  fixture.root.append(transientCard);
  harness.observers.emitMutation(fixture.root, [
    {
      addedNodes: [transientCard],
      removedNodes: [],
      target: fixture.root,
      type: 'childList',
    },
  ]);
  assert.equal(harness.scheduler.frameCount, 1);

  fixture.root.children = fixture.root.children.filter(
    (child) => child !== transientCard,
  );
  transientCard.parentElement = null;
  setConnected(transientCard, false);
  harness.observers.emitMutation(fixture.root, [
    {
      addedNodes: [],
      removedNodes: [transientCard],
      target: fixture.root,
      type: 'childList',
    },
  ]);
  assert.equal(harness.scheduler.frameCount, 0);
  harness.scheduler.advance(titleFilterLifecycle.transactionWatchdogMs);

  assert.equal(fixture.root.hasAttribute(titleFilterDom.readyAttribute), true);
  assert.equal(fixture.root.hasAttribute(titleFilterDom.bypassAttribute), false);
});

test('upgrades pending append work when an existing card match changes', () => {
  const fixture = createFeedRoot();
  const harness = createControllerHarness({ root: fixture.root });
  startAndCommit(harness);
  const appendedCard = createCard({
    id: 'note-4',
    title: '普通追加',
    x: 0,
    y: 320,
  });
  fixture.root.append(appendedCard);
  fixture.root.box.height = 480;
  fixture.root.style.setProperty('height', '480px');
  harness.observers.emitMutation(fixture.root, [
    {
      addedNodes: [appendedCard],
      removedNodes: [],
      target: fixture.root,
      type: 'childList',
    },
  ]);
  assert.equal(fixture.root.hasAttribute(titleFilterDom.readyAttribute), true);

  fixture.cards[1].titleLink.textContent = '广告变化';
  harness.observers.emitMutation(fixture.root, [
    {
      nodeType: 3,
      parentElement: fixture.cards[1].titleLink,
      target: fixture.cards[1].titleLink,
      type: 'characterData',
    },
  ]);
  assert.equal(harness.scheduler.frameCount, 1);
  assert.equal(fixture.root.hasAttribute(titleFilterDom.readyAttribute), true);
  harness.scheduler.flushFrames();

  assert.equal(
    fixture.cards[1].hasAttribute(titleFilterDom.filteredAttribute),
    true,
  );
  assert.equal(
    appendedCard.hasAttribute(titleFilterDom.cardReadyAttribute),
    true,
  );
});

test('rechecks an existing card when title text changes', () => {
  const fixture = createFeedRoot({
    titles: ['普通一', '普通二', '普通三', '普通四'],
  });
  const harness = createControllerHarness({ root: fixture.root });
  startAndCommit(harness);
  assert.equal(
    fixture.cards[1].hasAttribute(titleFilterDom.filteredAttribute),
    false,
  );

  fixture.cards[1].titleLink.textContent = '新增广告标题';
  const titleTextNode = {
    nodeType: 3,
    parentElement: fixture.cards[1].titleLink,
  };
  harness.observers.emitMutation(fixture.root, [
    { target: titleTextNode, type: 'characterData' },
  ]);
  assert.equal(
    fixture.root.hasAttribute(titleFilterDom.readyAttribute),
    true,
    'an existing-card match flip keeps the previous complete commit visible',
  );
  harness.scheduler.flushFrames();

  assert.equal(
    fixture.cards[1].hasAttribute(titleFilterDom.filteredAttribute),
    true,
  );
});

test('a keyword configuration change atomically rescans the current root', () => {
  const fixture = createFeedRoot();
  const harness = createControllerHarness({ root: fixture.root });
  startAndCommit(harness);
  assert.equal(
    fixture.cards[0].hasAttribute(titleFilterDom.filteredAttribute),
    true,
  );

  harness.controller.updateSettings({ enabled: true, keywords: '旅行' });
  assert.equal(
    fixture.root.hasAttribute(titleFilterDom.readyAttribute),
    true,
    'configuration changes keep the previous complete commit visible',
  );
  assert.equal(harness.scheduler.frameCount, 1);
  harness.scheduler.flushFrames();

  assert.equal(
    fixture.cards[0].hasAttribute(titleFilterDom.filteredAttribute),
    false,
  );
  assert.equal(
    fixture.cards[1].hasAttribute(titleFilterDom.filteredAttribute),
    true,
  );
});

test('keeps the native feed visible while re-enabling after a completed commit', () => {
  const fixture = createFeedRoot();
  const harness = createControllerHarness({ root: fixture.root });
  startAndCommit(harness);

  harness.controller.updateSettings({ enabled: false, keywords: '广告' });
  assert.equal(harness.html.classList.contains(titleFilterDom.activeClass), false);

  harness.controller.updateSettings({ enabled: true, keywords: '广告' });
  assert.equal(harness.html.classList.contains(titleFilterDom.activeClass), true);
  assert.equal(
    fixture.root.hasAttribute(titleFilterDom.bypassAttribute),
    true,
    're-enable must show the native layout until the next atomic commit',
  );
  assert.equal(harness.scheduler.frameCount, 1);

  harness.scheduler.flushFrames();
  assert.equal(fixture.root.hasAttribute(titleFilterDom.readyAttribute), true);
  assert.equal(fixture.root.hasAttribute(titleFilterDom.bypassAttribute), false);
});

test('keeps the previous commit visible while awaiting responsive stable snapshots', () => {
  const fixture = createFeedRoot();
  const harness = createControllerHarness({ root: fixture.root });
  startAndCommit(harness);

  fixture.root.box.width = 240;
  fixture.cards.forEach((card, index) => {
    const x = (index % 2) * 130;
    const y = index < 2 ? 0 : 160;
    card.box.left = 50 + x;
    card.box.width = 110;
    card.computedStyle.transform = `translate(${x}px, ${y}px)`;
    card.style.setProperty('transform', `translate(${x}px, ${y}px)`);
  });
  const responsiveSnapshot = measureNativeLayout(fixture.root, {
    getComputedStyle: (element) => element.computedStyle,
    scrollY: 0,
  });
  const validation = validateNativeMasonryModel(responsiveSnapshot);
  assert.equal(
    validation.ok,
    true,
    JSON.stringify({
      cards: responsiveSnapshot.cards.map(({ transform, x, y }) => ({
        transform,
        x,
        y,
      })),
      reason: validation.reason,
    }),
  );
  harness.scheduler.advance(titleFilterLifecycle.routeFallbackIntervalMs);

  assert.equal(harness.scheduler.frameCount, 1);
  assert.equal(
    fixture.root.hasAttribute(titleFilterDom.readyAttribute),
    true,
    'responsive work must not gate an already committed root before its frame',
  );

  harness.scheduler.flushFrames();
  assert.equal(
    harness.scheduler.frameCount,
    1,
    JSON.stringify({
      bypass: fixture.root.hasAttribute(titleFilterDom.bypassAttribute),
      errors: harness.errors.map(([message, error]) => [message, error?.message]),
      ready: fixture.root.hasAttribute(titleFilterDom.readyAttribute),
    }),
  );
  assert.equal(
    fixture.root.hasAttribute(titleFilterDom.readyAttribute),
    true,
    'the first stable snapshot must restore the previous commit before waiting',
  );

  harness.scheduler.flushFrames();
  assert.equal(fixture.root.hasAttribute(titleFilterDom.readyAttribute), true);
  assert.equal(fixture.root.hasAttribute(titleFilterDom.bypassAttribute), false);
});

test('keeps a committed root visible during forced responsive style reads', () => {
  const fixture = createFeedRoot();
  let assertVisibility = false;
  let hiddenRootObserved = false;
  const harness = createControllerHarness({
    onComputedStyle(element, { html }) {
      if (
        !assertVisibility ||
        element !== fixture.root ||
        !html.classList.contains(titleFilterDom.activeClass)
      ) {
        return;
      }
      hiddenRootObserved ||=
        !fixture.root.hasAttribute(titleFilterDom.readyAttribute) &&
        !fixture.root.hasAttribute(titleFilterDom.bypassAttribute);
    },
    root: fixture.root,
  });
  startAndCommit(harness);

  fixture.root.onAttributeChange = () => {
    if (
      assertVisibility &&
      harness.html.classList.contains(titleFilterDom.activeClass)
    ) {
      hiddenRootObserved ||=
        !fixture.root.hasAttribute(titleFilterDom.readyAttribute) &&
        !fixture.root.hasAttribute(titleFilterDom.bypassAttribute);
    }
  };
  assertVisibility = true;
  harness.controller.updateSettings({ enabled: true, keywords: '旅行' });
  harness.scheduler.flushFrames();
  assert.equal(
    hiddenRootObserved,
    false,
    'a forced style read must never observe the active root behind both gates',
  );
  assert.equal(fixture.root.hasAttribute(titleFilterDom.readyAttribute), true);
});

test('clearing keywords restores every owned DOM change and releases resources', () => {
  const fixture = createFeedRoot();
  const harness = createControllerHarness({ root: fixture.root });
  startAndCommit(harness);

  harness.controller.updateSettings({ enabled: true, keywords: '' });

  assert.equal(harness.html.classList.contains(titleFilterDom.activeClass), false);
  assert.equal(fixture.root.hasAttribute(titleFilterDom.readyAttribute), false);
  assert.equal(fixture.root.hasAttribute(titleFilterDom.ownedAttribute), false);
  assert.equal(
    fixture.cards[0].hasAttribute(titleFilterDom.filteredAttribute),
    false,
  );
  assert.equal(
    fixture.cards[2].style.getPropertyValue(titleFilterDom.yProperty),
    '',
  );
  assert.equal(harness.routeCallbacks.size, 0);
  assert.equal(harness.scheduler.timerCount, 0);
  assert.equal(
    harness.observers.mutationObservers.every(({ disconnected }) => disconnected),
    true,
  );
});

test('keeps the committed feed unchanged across a same-root detail round trip', () => {
  const fixture = createFeedRoot();
  const harness = createControllerHarness({ root: fixture.root });
  startAndCommit(harness);

  harness.location.pathname = '/explore/note-1';
  harness.emitRoute();
  assert.equal(
    harness.html.classList.contains(titleFilterDom.activeClass),
    true,
    'the detail overlay must keep the committed feed visible behind it',
  );
  assert.equal(fixture.root.hasAttribute(titleFilterDom.readyAttribute), true);
  assert.equal(
    fixture.cards[0].hasAttribute(titleFilterDom.filteredAttribute),
    true,
  );
  assert.equal(harness.scheduler.frameCount, 0);

  const committedWidth = fixture.root.box.width;
  fixture.root.box.width += 16;
  harness.observers.emitResize(fixture.root);
  fixture.root.box.width = committedWidth;
  harness.observers.emitMutation(fixture.root, [
    {
      addedNodes: [],
      removedNodes: [],
      target: fixture.cards[1].author,
      type: 'childList',
    },
  ]);

  harness.location.pathname = '/explore';
  harness.emitRoute();
  assert.equal(harness.html.classList.contains(titleFilterDom.activeClass), true);
  assert.equal(fixture.root.hasAttribute(titleFilterDom.readyAttribute), true);
  assert.equal(
    fixture.cards[0].hasAttribute(titleFilterDom.filteredAttribute),
    true,
  );
  assert.equal(
    harness.scheduler.frameCount,
    0,
    'returning to the same unchanged root must not schedule another layout',
  );
});

test('defers real feed changes behind detail until returning to explore', () => {
  const fixture = createFeedRoot();
  const harness = createControllerHarness({ root: fixture.root });
  startAndCommit(harness);

  harness.location.pathname = '/explore/note-1';
  harness.emitRoute();
  fixture.cards[1].titleLink.textContent = '新增广告标题';
  const titleTextNode = {
    nodeType: 3,
    parentElement: fixture.cards[1].titleLink,
  };
  harness.observers.emitMutation(fixture.root, [
    { target: titleTextNode, type: 'characterData' },
  ]);

  assert.equal(harness.scheduler.frameCount, 0);
  assert.equal(fixture.root.hasAttribute(titleFilterDom.readyAttribute), true);
  assert.equal(
    fixture.cards[1].hasAttribute(titleFilterDom.filteredAttribute),
    false,
    'the committed background must remain unchanged while detail is open',
  );

  harness.location.pathname = '/explore';
  harness.emitRoute();
  assert.equal(harness.scheduler.frameCount, 1);
  assert.equal(fixture.root.hasAttribute(titleFilterDom.readyAttribute), true);
  harness.scheduler.flushFrames();

  assert.equal(
    fixture.cards[1].hasAttribute(titleFilterDom.filteredAttribute),
    true,
  );
});

test('defers keyword changes behind detail until returning to explore', () => {
  const fixture = createFeedRoot();
  const harness = createControllerHarness({ root: fixture.root });
  startAndCommit(harness);

  harness.location.pathname = '/explore/note-1';
  harness.emitRoute();
  harness.controller.updateSettings({ enabled: true, keywords: '旅行' });

  assert.equal(harness.scheduler.frameCount, 0);
  assert.equal(
    fixture.cards[0].hasAttribute(titleFilterDom.filteredAttribute),
    true,
    'the detail background keeps the previous complete keyword commit',
  );
  assert.equal(
    fixture.cards[2].hasAttribute(titleFilterDom.filteredAttribute),
    false,
  );

  harness.location.pathname = '/explore';
  harness.emitRoute();
  assert.equal(harness.scheduler.frameCount, 1);
  harness.scheduler.flushFrames();

  assert.equal(
    fixture.cards[0].hasAttribute(titleFilterDom.filteredAttribute),
    false,
  );
  assert.equal(
    fixture.cards[1].hasAttribute(titleFilterDom.filteredAttribute),
    true,
  );
});

test('restores the committed feed when leaving explore for a non-detail route', () => {
  const fixture = createFeedRoot();
  const harness = createControllerHarness({ root: fixture.root });
  startAndCommit(harness);

  harness.location.pathname = '/user/profile';
  harness.emitRoute();

  assert.equal(harness.html.classList.contains(titleFilterDom.activeClass), false);
  assert.equal(fixture.root.hasAttribute(titleFilterDom.readyAttribute), false);
  assert.equal(
    fixture.cards[0].hasAttribute(titleFilterDom.filteredAttribute),
    false,
  );

  harness.location.pathname = '/explore';
  harness.emitRoute();
  harness.scheduler.flushFrames();

  assert.equal(fixture.root.hasAttribute(titleFilterDom.readyAttribute), true);
  assert.equal(
    fixture.cards[0].hasAttribute(titleFilterDom.filteredAttribute),
    true,
  );
});

test('fails open when the feed root is replaced behind detail', () => {
  const oldFixture = createFeedRoot();
  const harness = createControllerHarness({ root: oldFixture.root });
  startAndCommit(harness);
  harness.location.pathname = '/explore/note-1';
  harness.emitRoute();

  const nextFixture = createFeedRoot({
    titles: ['普通一', '广告二', '普通三', '普通四'],
  });
  harness.replaceRoot(nextFixture.root);
  harness.observers.emitMutation(harness.html, [
    {
      addedNodes: [nextFixture.root],
      removedNodes: [oldFixture.root],
      target: harness.html,
      type: 'childList',
    },
  ]);

  assert.equal(harness.html.classList.contains(titleFilterDom.activeClass), false);
  assert.equal(oldFixture.root.hasAttribute(titleFilterDom.readyAttribute), false);
  assert.equal(nextFixture.root.hasAttribute(titleFilterDom.readyAttribute), false);
  assert.equal(nextFixture.root.hasAttribute(titleFilterDom.bypassAttribute), false);

  harness.location.pathname = '/explore';
  harness.emitRoute();
  assert.equal(nextFixture.root.hasAttribute(titleFilterDom.bypassAttribute), true);
  harness.scheduler.flushFrames();

  assert.equal(nextFixture.root.hasAttribute(titleFilterDom.readyAttribute), true);
  assert.equal(
    nextFixture.cards[1].hasAttribute(titleFilterDom.filteredAttribute),
    true,
  );
});

test('cancels stale work when the feed root is replaced', () => {
  const oldFixture = createFeedRoot();
  const harness = createControllerHarness({ root: oldFixture.root });
  startAndCommit(harness);

  oldFixture.cards[1].titleLink.textContent = '广告变化';
  harness.observers.emitMutation(oldFixture.root, [
    {
      addedNodes: [],
      removedNodes: [],
      target: oldFixture.cards[1].titleLink,
      type: 'characterData',
    },
  ]);
  assert.equal(harness.scheduler.frameCount, 1);

  const nextFixture = createFeedRoot({
    titles: ['正常一', '正常二', '广告三', '正常四'],
  });
  harness.replaceRoot(nextFixture.root);
  harness.emitRoute();
  assert.equal(harness.scheduler.frameCount, 1, 'old frame was replaced by new work');
  assert.equal(
    nextFixture.root.hasAttribute(titleFilterDom.bypassAttribute),
    true,
    'a replacement root must keep its native layout visible before commit',
  );
  harness.scheduler.flushFrames();

  assert.equal(oldFixture.root.hasAttribute(titleFilterDom.ownedAttribute), false);
  assert.equal(
    oldFixture.cards[0].hasAttribute(titleFilterDom.filteredAttribute),
    false,
  );
  assert.equal(
    nextFixture.cards[2].hasAttribute(titleFilterDom.filteredAttribute),
    true,
  );
  assert.equal(nextFixture.root.hasAttribute(titleFilterDom.readyAttribute), true);
});

test('a stable ancestor mutation exposes a replacement root through bypass immediately', () => {
  const oldFixture = createFeedRoot();
  const harness = createControllerHarness({ root: oldFixture.root });
  startAndCommit(harness);

  const nextFixture = createFeedRoot({
    titles: ['普通一', '正常二', '广告三', '普通四'],
  });
  harness.replaceRoot(nextFixture.root);
  harness.observers.emitMutation(harness.html, [
    {
      addedNodes: [nextFixture.root],
      removedNodes: [oldFixture.root],
      target: harness.html,
      type: 'childList',
    },
  ]);

  assert.equal(
    nextFixture.root.hasAttribute(titleFilterDom.bypassAttribute),
    true,
    'a previously displayed document must not hide a replacement root until fallback polling',
  );
  assert.equal(nextFixture.root.hasAttribute(titleFilterDom.readyAttribute), false);
  assert.equal(harness.scheduler.frameCount, 1);
  harness.scheduler.flushFrames();
  assert.equal(nextFixture.root.hasAttribute(titleFilterDom.readyAttribute), true);
  assert.equal(nextFixture.root.hasAttribute(titleFilterDom.bypassAttribute), false);
});

test('late cancelled frame and watchdog callbacks from an old root cannot touch the replacement root', () => {
  const oldFixture = createFeedRoot();
  const harness = createControllerHarness({ root: oldFixture.root });
  startAndCommit(harness);

  oldFixture.cards[1].titleLink.textContent = '广告变化';
  harness.observers.emitMutation(oldFixture.root, [
    {
      addedNodes: [],
      removedNodes: [],
      target: oldFixture.cards[1].titleLink,
      type: 'characterData',
    },
  ]);

  const nextFixture = createFeedRoot({
    titles: ['正常一', '正常二', '广告三', '正常四'],
  });
  harness.replaceRoot(nextFixture.root);
  harness.emitRoute();
  assert.equal(nextFixture.root.hasAttribute(titleFilterDom.bypassAttribute), true);

  // 模拟浏览器已派发、因而无法真正撤销的旧根 rAF/timer 回调。
  harness.scheduler.flushCancelledFrames();
  harness.scheduler.flushCancelledTimers();

  assert.equal(
    nextFixture.root.hasAttribute(titleFilterDom.bypassAttribute),
    true,
    'stale callbacks must not remove the replacement root visibility gate',
  );
  assert.equal(nextFixture.root.hasAttribute(titleFilterDom.readyAttribute), false);
  assert.equal(
    nextFixture.cards.some((card) =>
      card.hasAttribute(titleFilterDom.filteredAttribute),
    ),
    false,
    'stale callbacks must not partially commit into the replacement root',
  );

  harness.scheduler.flushFrames();
  assert.equal(nextFixture.root.hasAttribute(titleFilterDom.readyAttribute), true);
  assert.equal(nextFixture.root.hasAttribute(titleFilterDom.bypassAttribute), false);
  assert.equal(
    nextFixture.cards[2].hasAttribute(titleFilterDom.filteredAttribute),
    true,
  );
});

test('the persistent fallback detects a root replacement without a route event', () => {
  const oldFixture = createFeedRoot();
  const harness = createControllerHarness({ root: oldFixture.root });
  startAndCommit(harness);
  const nextFixture = createFeedRoot({
    titles: ['普通一', '广告二', '普通三', '普通四'],
  });
  harness.replaceRoot(nextFixture.root);

  harness.scheduler.advance(titleFilterLifecycle.routeFallbackIntervalMs);
  assert.equal(harness.scheduler.frameCount, 1);
  harness.scheduler.flushFrames();

  assert.equal(oldFixture.root.hasAttribute(titleFilterDom.ownedAttribute), false);
  assert.equal(
    nextFixture.cards[1].hasAttribute(titleFilterDom.filteredAttribute),
    true,
  );
});

test('the persistent fallback preserves a committed detail background and handles a replacement root', () => {
  const oldFixture = createFeedRoot();
  const harness = createControllerHarness({ root: oldFixture.root });
  startAndCommit(harness);

  harness.location.pathname = '/explore/note-1';
  harness.scheduler.advance(titleFilterLifecycle.routeFallbackIntervalMs);
  assert.equal(
    harness.html.classList.contains(titleFilterDom.activeClass),
    true,
    'fallback route detection must preserve the committed feed behind detail',
  );
  assert.equal(oldFixture.root.hasAttribute(titleFilterDom.readyAttribute), true);
  assert.equal(
    oldFixture.cards[0].hasAttribute(titleFilterDom.filteredAttribute),
    true,
  );

  const nextFixture = createFeedRoot({
    titles: ['普通一', '广告二', '普通三', '普通四'],
  });
  harness.replaceRoot(nextFixture.root);
  harness.location.pathname = '/explore';

  assert.equal(
    nextFixture.root.hasAttribute(titleFilterDom.readyAttribute),
    false,
    'the new root remains behind the document pre-gate before fallback discovery',
  );
  assert.equal(nextFixture.root.hasAttribute(titleFilterDom.bypassAttribute), false);

  harness.scheduler.advance(titleFilterLifecycle.routeFallbackIntervalMs);
  assert.equal(
    nextFixture.root.hasAttribute(titleFilterDom.bypassAttribute),
    true,
    'fallback discovery keeps the native replacement root visible until commit',
  );
  harness.scheduler.flushFrames();

  assert.equal(nextFixture.root.hasAttribute(titleFilterDom.readyAttribute), true);
  assert.equal(nextFixture.root.hasAttribute(titleFilterDom.bypassAttribute), false);
  assert.equal(
    nextFixture.cards[1].hasAttribute(titleFilterDom.filteredAttribute),
    true,
  );
});

test('the fixed initial deadline fails open and is not extended by route signals', () => {
  const fixture = createFeedRoot({ invalid: true });
  const harness = createControllerHarness({ root: fixture.root });
  harness.controller.start({ enabled: true, keywords: '广告' });
  harness.scheduler.flushFrames();
  assert.equal(fixture.root.hasAttribute(titleFilterDom.bypassAttribute), false);

  harness.scheduler.advance(3000);
  harness.emitRoute();
  harness.scheduler.advance(3000);

  assert.equal(fixture.root.hasAttribute(titleFilterDom.bypassAttribute), false);
  assert.equal(fixture.root.hasAttribute(titleFilterDom.readyAttribute), false);
  assert.equal(harness.html.classList.contains(titleFilterDom.activeClass), false);
  assert.equal(harness.scheduler.frameCount, 0);
});

test('a connected but uncommitted root is locked at the deadline and ignores later mutations', () => {
  const fixture = createFeedRoot({ invalid: true });
  const harness = createControllerHarness({ root: fixture.root });
  harness.controller.start({ enabled: true, keywords: '广告' });
  harness.scheduler.flushFrames();
  const feedObserver = harness.observers.mutationObservers.find(
    ({ targets }) => targets.has(fixture.root),
  );
  assert.ok(feedObserver);
  assert.equal(feedObserver.disconnected, false);

  harness.scheduler.advance(titleFilterLifecycle.initialRevealTimeoutMs);
  assert.equal(feedObserver.disconnected, true);
  assert.equal(fixture.root.hasAttribute(titleFilterDom.readyAttribute), false);

  harness.observers.emitMutation(fixture.root, [
    {
      addedNodes: [],
      removedNodes: [],
      target: fixture.root,
      type: 'childList',
    },
  ]);
  harness.scheduler.flushFrames();
  assert.equal(fixture.root.hasAttribute(titleFilterDom.readyAttribute), false);
  assert.equal(harness.scheduler.frameCount, 0);
});

test('observer construction failures fail open without stopping route fallback', () => {
  const fixture = createFeedRoot();
  const harness = createControllerHarness({
    observerConstructionFails: true,
    root: fixture.root,
  });
  harness.controller.start({ enabled: true, keywords: '广告' });

  assert.equal(fixture.root.hasAttribute(titleFilterDom.bypassAttribute), true);
  assert.equal(harness.scheduler.frameCount, 0);
  assert.equal(harness.errors.length > 0, true);
  assert.equal(harness.scheduler.timerCount >= 1, true);
});

test('a replacement root after the first commit has a 250 ms local watchdog', () => {
  const fixture = createFeedRoot();
  const harness = createControllerHarness({ root: fixture.root });
  startAndCommit(harness);

  const invalidFixture = createFeedRoot({ invalid: true });
  harness.replaceRoot(invalidFixture.root);
  harness.emitRoute();
  harness.scheduler.flushFrames();
  harness.scheduler.advance(titleFilterLifecycle.transactionWatchdogMs);

  assert.equal(
    invalidFixture.root.hasAttribute(titleFilterDom.bypassAttribute),
    true,
  );
  assert.equal(harness.html.classList.contains(titleFilterDom.activeClass), true);
});

test('an already committed root fails open immediately when layout-frozen starts', () => {
  const fixture = createFeedRoot();
  const harness = createControllerHarness({ root: fixture.root });
  startAndCommit(harness);

  const gateStates = [];
  const removeAttribute = fixture.root.removeAttribute.bind(fixture.root);
  fixture.root.removeAttribute = (name) => {
    removeAttribute(name);
    gateStates.push({
      active: harness.html.classList.contains(titleFilterDom.activeClass),
      ready: fixture.root.hasAttribute(titleFilterDom.readyAttribute),
      bypass: fixture.root.hasAttribute(titleFilterDom.bypassAttribute),
    });
  };

  fixture.root.classList.add('layout-frozen');
  harness.observers.emitMutation(fixture.root, [
    {
      attributeName: 'class',
      target: fixture.root,
      type: 'attributes',
    },
  ]);

  assert.equal(fixture.root.hasAttribute(titleFilterDom.readyAttribute), false);
  assert.equal(fixture.root.hasAttribute(titleFilterDom.bypassAttribute), true);
  assert.ok(gateStates.length > 0);
  assert.deepEqual(
    gateStates.filter(({ active, ready, bypass }) => active && !ready && !bypass),
    [],
    'restoring a commit must retain a visible gate at every attribute removal',
  );
  assert.equal(
    fixture.cards.some((card) =>
      card.hasAttribute(titleFilterDom.filteredAttribute),
    ),
    false,
  );
  assert.equal(harness.scheduler.frameCount, 0);
});

test('an unknown direct child fails open and its removal triggers bounded recovery', () => {
  const fixture = createFeedRoot();
  const harness = createControllerHarness({ root: fixture.root });
  startAndCommit(harness);
  const unknownChild = createElement({ classes: ['unknown-feed-child'] });
  fixture.root.append(unknownChild);

  harness.observers.emitMutation(fixture.root, [
    {
      addedNodes: [unknownChild],
      removedNodes: [],
      target: fixture.root,
      type: 'childList',
    },
  ]);

  assert.equal(fixture.root.hasAttribute(titleFilterDom.readyAttribute), false);
  assert.equal(fixture.root.hasAttribute(titleFilterDom.bypassAttribute), true);

  const frameRequestsBeforeFallback = harness.scheduler.requestedFrameCount;
  for (let index = 0; index < 80; index += 1) {
    harness.scheduler.advance(titleFilterLifecycle.routeFallbackIntervalMs);
    harness.scheduler.flushFrames();
  }
  assert.equal(
    harness.scheduler.requestedFrameCount - frameRequestsBeforeFallback <= 5,
    true,
    'a permanently unsupported bypass root must not run full validation forever',
  );

  fixture.root.children = fixture.root.children.filter(
    (child) => child !== unknownChild,
  );
  unknownChild.parentElement = null;
  setConnected(unknownChild, false);
  harness.observers.emitMutation(fixture.root, [
    {
      addedNodes: [],
      removedNodes: [unknownChild],
      target: fixture.root,
      type: 'childList',
    },
  ]);
  assert.equal(harness.scheduler.frameCount, 1);
  harness.scheduler.flushFrames();
  harness.scheduler.flushFrames();
  assert.equal(fixture.root.hasAttribute(titleFilterDom.readyAttribute), true);
  assert.equal(fixture.root.hasAttribute(titleFilterDom.bypassAttribute), false);
});

test('locks a layout-frozen uncommitted root at the initial deadline', () => {
  const fixture = createFeedRoot();
  fixture.root.classList.add('layout-frozen');
  const harness = createControllerHarness({ root: fixture.root });
  harness.controller.start({ enabled: true, keywords: '广告' });
  harness.scheduler.flushFrames();
  harness.scheduler.advance(titleFilterLifecycle.initialRevealTimeoutMs);
  assert.equal(fixture.root.hasAttribute(titleFilterDom.bypassAttribute), false);
  assert.equal(fixture.root.hasAttribute(titleFilterDom.readyAttribute), false);
  assert.equal(harness.html.classList.contains(titleFilterDom.activeClass), false);

  fixture.root.classList.remove('layout-frozen');
  harness.observers.emitMutation(fixture.root, [
    {
      attributeName: 'class',
      target: fixture.root,
      type: 'attributes',
    },
  ]);
  harness.scheduler.flushFrames();
  harness.scheduler.flushFrames();
  assert.equal(fixture.root.hasAttribute(titleFilterDom.readyAttribute), false);
  assert.equal(harness.scheduler.frameCount, 0);
});

test('route fallback recovers a bypassed root without another width or mutation signal', () => {
  const fixture = createFeedRoot();
  const harness = createControllerHarness({ root: fixture.root });
  startAndCommit(harness);

  fixture.root.classList.add('layout-frozen');
  harness.controller.updateSettings({ enabled: true, keywords: '广告' });
  harness.scheduler.flushFrames();
  harness.scheduler.advance(titleFilterLifecycle.transactionWatchdogMs);
  assert.equal(fixture.root.hasAttribute(titleFilterDom.bypassAttribute), true);

  fixture.root.classList.remove('layout-frozen');
  harness.scheduler.advance(titleFilterLifecycle.routeFallbackIntervalMs);
  harness.scheduler.flushFrames();
  assert.equal(
    fixture.root.hasAttribute(titleFilterDom.bypassAttribute),
    true,
    'the first valid snapshot keeps the native layout visible behind bypass',
  );
  assert.equal(harness.scheduler.frameCount, 1);

  harness.scheduler.flushFrames();
  assert.equal(fixture.root.hasAttribute(titleFilterDom.readyAttribute), true);
  assert.equal(fixture.root.hasAttribute(titleFilterDom.bypassAttribute), false);

  harness.controller.stop();
  assert.equal(
    fixture.root.hasAttribute(titleFilterDom.bypassAttribute),
    false,
    'the recovered bypass marker is script-owned and is not restored on stop',
  );
});

test('stop restores layout and disconnects route, observer, frame and timer work', () => {
  const fixture = createFeedRoot();
  const harness = createControllerHarness({ root: fixture.root });
  startAndCommit(harness);
  assert.equal(harness.controller.stop(), true);
  assert.equal(harness.controller.stop(), false);

  assert.equal(fixture.root.hasAttribute(titleFilterDom.readyAttribute), false);
  assert.equal(harness.routeCallbacks.size, 0);
  assert.equal(harness.scheduler.frameCount, 0);
  assert.equal(harness.scheduler.timerCount, 0);
  assert.equal(
    harness.observers.mutationObservers.every(({ disconnected }) => disconnected),
    true,
  );
  assert.equal(
    harness.observers.resizeObservers.every(({ disconnected }) => disconnected),
    true,
  );
});

test('metadata grants persistence and URL changes without network privileges', () => {
  assert.match(userscriptSource, /@grant\s+GM_getValue/u);
  assert.match(userscriptSource, /@grant\s+GM_setValue/u);
  assert.match(userscriptSource, /@grant\s+GM_registerMenuCommand/u);
  assert.match(userscriptSource, /@grant\s+window\.onurlchange/u);
  assert.doesNotMatch(userscriptSource, /@grant\s+none/u);
  assert.doesNotMatch(userscriptSource, /GM_xmlhttpRequest|@connect|unsafeWindow/u);
  assert.doesNotMatch(userscriptSource, /\bfetch\s*\(|\bXMLHttpRequest\b/u);
});

test('GM bootstrap keeps dynamic menu status in sync without duplicate commands', () => {
  const menus = new Map();
  const menuRegistrations = [];
  const writes = [];
  const starts = [];
  const updates = [];
  let nextMenuId = 1;
  const controller = {
    start(settings) {
      starts.push({ ...settings });
    },
    updateSettings(settings) {
      updates.push({ ...settings });
    },
  };
  const bootstrapped = bootstrapFeedTitleKeywordFilter({
    createController: () => controller,
    getValue(_key, defaultValue) {
      return defaultValue;
    },
    logger: { error() {} },
    promptUser() {
      return '广告| 广告 | |美食';
    },
    registerMenu(label, callback, options) {
      const id = options?.id ?? nextMenuId++;
      menus.set(id, { callback, label });
      menuRegistrations.push({
        id,
        label,
        options: options ? { ...options } : options,
      });
      return id;
    },
    setValue(key, value) {
      writes.push([key, value]);
    },
  });

  assert.equal(bootstrapped, controller);
  assert.deepEqual(starts, [{ enabled: true, keywords: '' }]);
  assert.deepEqual(
    [...menus.values()].map(({ label }) => label),
    ['标题关键词屏蔽：未配置', '编辑标题屏蔽词'],
  );

  [...menus.values()].find(
    ({ label }) => label === '标题关键词屏蔽：未配置',
  ).callback();
  assert.deepEqual(
    [...menus.values()].map(({ label }) => label),
    ['标题关键词屏蔽：已开启（2 个词）', '编辑标题屏蔽词（2 个）'],
  );

  [...menus.values()].find(
    ({ label }) => label === '标题关键词屏蔽：已开启（2 个词）',
  ).callback();
  assert.deepEqual(
    [...menus.values()].map(({ label }) => label),
    [
      '标题关键词屏蔽：已关闭（已保存 2 个词）',
      '编辑标题屏蔽词（2 个）',
    ],
  );

  assert.deepEqual(writes, [
    ['xhsEnhancer.feedTitleKeywordFilter.keywords', '广告| 广告 | |美食'],
    ['xhsEnhancer.feedTitleKeywordFilter.enabled', false],
  ]);
  assert.deepEqual(updates, [
    { enabled: true, keywords: '广告| 广告 | |美食' },
    { enabled: false, keywords: '广告| 广告 | |美食' },
  ]);
  assert.equal(menus.size, 2);
  assert.equal(new Set(menuRegistrations.map(({ id }) => id)).size, 2);
  assert.deepEqual(
    menuRegistrations.slice(2).map(({ id, options }) => [id, options]),
    [
      [1, { id: 1 }],
      [2, { id: 2 }],
      [1, { id: 1 }],
      [2, { id: 2 }],
    ],
  );
});
