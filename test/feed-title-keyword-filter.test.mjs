import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const userscriptSource = readFileSync(
  new URL('../xiaohongshu-enhance.user.js', import.meta.url),
  'utf8',
);
const twoColumnFixture = JSON.parse(
  readFileSync(
    new URL('./fixtures/native-layout-two-column.json', import.meta.url),
    'utf8',
  ),
);
const multiColumnFixture = JSON.parse(
  readFileSync(
    new URL(
      './fixtures/native-layout-three-to-five-columns.json',
      import.meta.url,
    ),
    'utf8',
  ),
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

        observe(target, options) {
          assert.equal(target, document);
          assert.equal(options.childList, true);
          assert.equal(Object.keys(options).length, 1);
        }
      },
    },
    { filename: 'xiaohongshu-enhance.user.js' },
  );

  assert.ok(testApi);
  return testApi;
}

const {
  compileBlockKeywords,
  commitRootLayoutTransaction,
  computeColumnCompaction,
  createRootLayoutTransaction,
  matchesAnyBlockKeyword,
  measureNativeLayout,
  normalizeBlockKeywordText,
  restoreCommittedLayout,
  titleFilterDom,
  validateNativeMasonryModel,
} = loadTestApi();

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function fixtureSampleToSnapshot(sample) {
  return {
    root: {
      border: [...sample.root.border],
      borderBoxHeight: sample.root.height,
      borderBoxWidth: sample.root.width,
      boxSizing: sample.root.boxSizing,
      connected: true,
      layoutFrozen: sample.root.layoutFrozen,
      padding: [...sample.root.padding],
      position: sample.root.position,
    },
    gaps: {
      horizontal: sample.layout.horizontalGap,
      vertical: sample.layout.verticalGap,
    },
    cards: sample.cards.map(
      ([column, x, y, borderBoxWidth, borderBoxHeight], index) => ({
        borderBoxHeight,
        borderBoxWidth,
        column,
        id: `${sample.name}-${index}`,
        position: 'absolute',
        transform: `translate(${x}px, ${y}px)`,
        x,
        y,
      }),
    ),
    otherDirectChildren: [],
  };
}

function fixtureSampleToItems(sample, filteredIndexes = new Set()) {
  return sample.cards.map(
    ([, nativeX, nativeY, , height], index) => ({
      element: { fixtureIndex: index },
      filtered: filteredIndexes.has(index),
      height,
      id: `${sample.name}-${index}`,
      nativeX,
      nativeY,
    }),
  );
}

test('normalizes and compiles block keywords once', () => {
  assert.equal(
    normalizeBlockKeywordText('  Hello\n\t 小红书  '),
    'Hello 小红书',
  );
  assert.deepEqual(
    Array.from(
      compileBlockKeywords(' 旅行 |TRAVEL| |😊|  小  红  书  |travel'),
    ),
    ['旅行', 'travel', '😊', '小 红 书'],
  );
});

test('matches title substrings case-insensitively with emoji support', () => {
  const keywords = compileBlockKeywords(['Travel', '😊']);

  assert.equal(matchesAnyBlockKeyword('My TRAVEL notes', keywords), true);
  assert.equal(matchesAnyBlockKeyword('今天很开心 😊', keywords), true);
  assert.equal(matchesAnyBlockKeyword('普通标题', keywords), false);
  assert.equal(matchesAnyBlockKeyword('   ', keywords), false);
});

test('validates all three real stable two-column fixtures', () => {
  for (const sample of twoColumnFixture.samples) {
    const result = validateNativeMasonryModel(
      fixtureSampleToSnapshot(sample),
    );

    assert.equal(result.ok, true, sample.name);
    assert.equal(result.columnXs.length, 2, sample.name);
    assert.equal(result.coversFeedStart, true, sample.name);
  }
});

test('validates real dynamic three, four and five-column fixtures', () => {
  for (const sample of multiColumnFixture.samples) {
    const result = validateNativeMasonryModel(
      fixtureSampleToSnapshot(sample),
    );

    assert.equal(result.ok, true, sample.name);
    assert.equal(result.columnXs.length, sample.layout.columnXs.length);
    assert.equal(result.coversFeedStart, true);
  }
});

test('accepts stale root height without weakening coordinate validation', () => {
  const snapshot = fixtureSampleToSnapshot(twoColumnFixture.samples[0]);
  snapshot.root.borderBoxHeight += 5000;

  const result = validateNativeMasonryModel(snapshot);

  assert.equal(result.ok, true);
  assert.equal(result.coversRootTail, false);
});

test('accepts only the verified fixed floating direct child', () => {
  const snapshot = fixtureSampleToSnapshot(twoColumnFixture.samples[0]);
  snapshot.otherDirectChildren.push({
    kind: 'floating-controls',
    participatesInLayout: false,
    position: 'fixed',
  });

  assert.equal(validateNativeMasonryModel(snapshot).ok, true);

  snapshot.otherDirectChildren.push({
    kind: 'unknown',
    participatesInLayout: true,
    position: 'relative',
  });
  assert.deepEqual(clone(validateNativeMasonryModel(snapshot)), {
    ok: false,
    reason: 'unknown-direct-child',
  });
});

test('rejects unsupported or unstable native layout models', () => {
  const cases = [
    {
      reason: 'unsupported-layout-mode',
      mutate(snapshot) {
        snapshot.root.layoutFrozen = true;
      },
    },
    {
      reason: 'unsupported-root-box-model',
      mutate(snapshot) {
        snapshot.root.padding[0] = 2;
      },
    },
    {
      reason: 'inconsistent-card-width',
      mutate(snapshot) {
        snapshot.cards[0].borderBoxWidth += 2;
      },
    },
    {
      reason: 'unsupported-transform',
      mutate(snapshot) {
        snapshot.cards[0].transform = 'scale(1)';
      },
    },
    {
      reason: 'root-origin-mismatch',
      mutate(snapshot) {
        for (const card of snapshot.cards) {
          card.x += 2;
          card.transform = `translate(${card.x}px, ${card.y}px)`;
        }
      },
    },
    {
      reason: 'discontinuous-column',
      mutate(snapshot) {
        snapshot.cards[2].y += 30;
        snapshot.cards[2].transform =
          `translate(${snapshot.cards[2].x}px, ${snapshot.cards[2].y}px)`;
      },
    },
  ];

  for (const { mutate, reason } of cases) {
    const snapshot = fixtureSampleToSnapshot(twoColumnFixture.samples[0]);
    mutate(snapshot);
    assert.equal(validateNativeMasonryModel(snapshot).reason, reason);
  }
});

test('accepts one-line title height drift and removes the native allocated slot', () => {
  const snapshot = fixtureSampleToSnapshot(twoColumnFixture.samples[0]);
  const driftingCard = snapshot.cards[0];
  const originalHeight = driftingCard.borderBoxHeight;
  driftingCard.borderBoxHeight += 19.604;

  const validation = validateNativeMasonryModel(snapshot);
  assert.equal(validation.ok, true);
  const removalAmount = validation.removalAmounts.find(
    ({ id }) => id === driftingCard.id,
  ).amount;
  assert.equal(removalAmount, originalHeight + snapshot.gaps.vertical);

  const result = computeColumnCompaction({
    coversFeedStart: validation.coversFeedStart,
    items: snapshot.cards.map((card) => ({
      filtered: card === driftingCard,
      height: card.borderBoxHeight,
      id: card.id,
      nativeX: card.x,
      nativeY: card.y,
      removalAmount: validation.removalAmounts.find(
        ({ id }) => id === card.id,
      ).amount,
    })),
    nativeRootHeight: snapshot.root.borderBoxHeight,
    previousLogicalRootHeight: snapshot.root.borderBoxHeight,
    verticalGap: snapshot.gaps.vertical,
  });
  const nextCard = result.cards.find(
    ({ id }) => id === snapshot.cards[2].id,
  );
  assert.ok(Math.abs(nextCard.y) < 0.001);
});

test('compacts only later cards in the filtered card native column', () => {
  const sample = twoColumnFixture.samples[0];
  const items = fixtureSampleToItems(sample, new Set([0]));
  const result = computeColumnCompaction({
    coversFeedStart: true,
    coversRootTail: false,
    items,
    nativeRootHeight: sample.root.height,
    previousLogicalRootHeight: sample.root.height,
    verticalGap: sample.layout.verticalGap,
  });

  const nextLeftCard = result.cards.find(
    (placement) => placement.id === `${sample.name}-2`,
  );
  const firstRightCard = result.cards.find(
    (placement) => placement.id === `${sample.name}-1`,
  );

  assert.equal(nextLeftCard.x, 0);
  assert.ok(Math.abs(nextLeftCard.y) < 0.001);
  assert.equal(firstRightCard.x, 341.5);
  assert.equal(firstRightCard.y, 0);
  assert.equal(result.contributions.length, 1);
});

test('keeps compacted cards continuous without overlaps', () => {
  const sample = twoColumnFixture.samples[0];
  const items = fixtureSampleToItems(sample, new Set([0, 2, 3, 5]));
  const itemById = new Map(items.map((item) => [item.id, item]));
  const result = computeColumnCompaction({
    coversFeedStart: true,
    items,
    nativeRootHeight: sample.root.height,
    previousLogicalRootHeight: sample.root.height,
    verticalGap: sample.layout.verticalGap,
  });

  for (const nativeX of new Set(items.map((item) => item.nativeX))) {
    const column = result.cards
      .filter((cardPlan) => !cardPlan.filtered && cardPlan.x === nativeX)
      .sort((left, right) => left.y - right.y);
    for (let index = 1; index < column.length; index += 1) {
      const previous = column[index - 1];
      const expectedY =
        previous.y +
        itemById.get(previous.id).height +
        sample.layout.verticalGap;
      assert.ok(Math.abs(column[index].y - expectedY) < 0.001);
    }
  }
});

test('preserves native scroll runway when every card is filtered', () => {
  const sample = twoColumnFixture.samples[0];
  const items = fixtureSampleToItems(
    sample,
    new Set(sample.cards.map((_, index) => index)),
  );
  const result = computeColumnCompaction({
    coversFeedStart: true,
    coversRootTail: true,
    items,
    nativeRootHeight: 6000,
    previousLogicalRootHeight: 7000,
    verticalGap: sample.layout.verticalGap,
  });

  assert.equal(result.cards.every(({ filtered }) => filtered), true);
  assert.equal(result.containerHeight, 7000);
});

function createVirtualizedWindow() {
  const verticalGap = 16;
  const columnXs = [0, 306.4, 612.8, 919.2, 1225.6];
  const columnEnds = columnXs.map((_, index) => 12703 + index * 31);
  const items = [];

  for (let index = 0; index < 58; index += 1) {
    const column = index % columnXs.length;
    const height = 210 + (index % 4) * 13;
    items.push({
      filtered: index === 0,
      height,
      id: `deep-${index}`,
      nativeX: columnXs[column],
      nativeY: columnEnds[column],
    });
    columnEnds[column] += height + verticalGap;
  }

  return { items, verticalGap };
}

test('keeps a deep virtualized window near its native y baseline', () => {
  const { items, verticalGap } = createVirtualizedWindow();
  const result = computeColumnCompaction({
    coversFeedStart: false,
    coversRootTail: false,
    items,
    nativeRootHeight: 18017,
    previousLogicalRootHeight: 18017,
    priorContributions: [
      {
        amount: 226,
        id: 'pruned-filtered-card',
        nativeColumnX: 0,
        nativeY: 1000,
      },
    ],
    verticalGap,
  });

  assert.ok(
    Math.min(
      ...result.cards
        .filter(({ filtered }) => !filtered)
        .map(({ y }) => y),
    ) > 12000,
  );
  assert.equal(result.containerHeight, 18017);
  assert.equal(result.contributions.length, 2);
});

test('retains pruned contributions and deduplicates reinserted cards', () => {
  const { items, verticalGap } = createVirtualizedWindow();
  const firstResult = computeColumnCompaction({
    items,
    nativeRootHeight: 18017,
    previousLogicalRootHeight: 18017,
    verticalGap,
  });
  const prunedItems = items.slice(5);
  const pruneResult = computeColumnCompaction({
    items: prunedItems,
    nativeRootHeight: 18017,
    previousLogicalRootHeight: firstResult.containerHeight,
    priorContributions: firstResult.contributions,
    verticalGap,
  });

  assert.equal(
    pruneResult.contributions.filter(({ id }) => id === 'deep-0').length,
    1,
  );
  assert.equal(pruneResult.containerHeight, 18017);

  const reinsertResult = computeColumnCompaction({
    items,
    nativeRootHeight: 18017,
    previousLogicalRootHeight: pruneResult.containerHeight,
    priorContributions: pruneResult.contributions,
    verticalGap,
  });
  assert.equal(
    reinsertResult.contributions.filter(({ id }) => id === 'deep-0').length,
    1,
  );
});

test('drops a prior contribution when its connected card is restored', () => {
  const { items, verticalGap } = createVirtualizedWindow();
  const filteredResult = computeColumnCompaction({
    items,
    nativeRootHeight: 18017,
    previousLogicalRootHeight: 18017,
    verticalGap,
  });
  const restoredItems = items.map((item) => ({
    ...item,
    filtered: false,
  }));
  const restoredResult = computeColumnCompaction({
    items: restoredItems,
    nativeRootHeight: 18017,
    previousLogicalRootHeight: 18017,
    priorContributions: filteredResult.contributions,
    verticalGap,
  });

  assert.equal(
    restoredResult.contributions.some(({ id }) => id === 'deep-0'),
    false,
  );
});

test('rejects duplicate item ids and invalid geometry', () => {
  const { items, verticalGap } = createVirtualizedWindow();
  const duplicateItems = items.map((item) => ({ ...item }));
  duplicateItems[1].id = duplicateItems[0].id;

  assert.throws(
    () =>
      computeColumnCompaction({
        items: duplicateItems,
        nativeRootHeight: 18017,
        verticalGap,
      }),
    /unique ids/u,
  );

  assert.throws(
    () =>
      computeColumnCompaction({
        items,
        nativeRootHeight: 18017,
        verticalGap: -1,
      }),
    /verticalGap/u,
  );
});

function createStyleDeclaration(initialProperties = {}) {
  const properties = new Map(
    Object.entries(initialProperties).map(([name, value]) => [
      name,
      { priority: '', value },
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
      const previousValue = properties.get(name)?.value ?? '';
      properties.delete(name);
      return previousValue;
    },
    setProperty(name, value, priority = '') {
      properties.set(name, { priority, value: String(value) });
    },
  };
}

function createFakeElement({
  box,
  classes = [],
  computedStyle,
  noteId = null,
  style = {},
}) {
  const attributes = new Map();
  const classValues = new Set(classes);
  if (noteId !== null) {
    attributes.set('data-note-id', noteId);
  }

  return {
    attributes,
    box: { ...box },
    children: [],
    classList: {
      contains(name) {
        return classValues.has(name);
      },
    },
    computedStyle,
    isConnected: true,
    parentElement: null,
    style: createStyleDeclaration(style),
    append(child) {
      child.parentElement = this;
      this.children.push(child);
    },
    getAttribute(name) {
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
        return attributes.has('data-note-id');
      }
      if (selector === titleFilterDom.floatingControlsSelector) {
        return classValues.has('floating-btn-sets');
      }
      return false;
    },
    removeAttribute(name) {
      attributes.delete(name);
    },
    setAttribute(name, value) {
      attributes.set(name, String(value));
    },
  };
}

function createComputedStyle({
  boxSizing = 'border-box',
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
    boxSizing,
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

function createDomLayoutFixture() {
  const root = createFakeElement({
    box: { height: 320, left: 50, top: 80, width: 220 },
    classes: ['feeds-container'],
    computedStyle: createComputedStyle({
      horizontalGap: '20px',
      position: 'relative',
      verticalGap: '10px',
    }),
    style: { height: '320px' },
  });
  const cardGeometry = [
    [0, 0],
    [120, 0],
    [0, 160],
    [120, 160],
  ];
  const cards = cardGeometry.map(([x, y], index) => {
    const transform = `translate(${x}px, ${y}px)`;
    return createFakeElement({
      box: {
        height: 150,
        left: 50 + x,
        top: 80 + y,
        width: 100,
      },
      computedStyle: createComputedStyle({
        position: 'absolute',
        transform,
      }),
      noteId: `fixture-${index}`,
      style: { transform },
    });
  });
  const floatingControls = createFakeElement({
    box: { height: 88, left: 500, top: 500, width: 40 },
    classes: ['floating-btn-sets'],
    computedStyle: createComputedStyle({ position: 'fixed' }),
  });

  for (const card of cards) {
    root.append(card);
  }
  root.append(floatingControls);

  return {
    cards,
    floatingControls,
    getComputedStyle(element) {
      return element.computedStyle;
    },
    root,
  };
}

function createDomLayoutPlan(fixture) {
  return {
    containerHeight: 310,
    cards: fixture.cards.map((element, index) => ({
      element,
      filtered: index === 0,
      x: index % 2 === 0 ? 0 : 120,
      y: index < 2 ? 0 : index === 2 ? 0 : 160,
    })),
  };
}

function createTransaction(fixture) {
  return createRootLayoutTransaction({
    deadlineAt: 100,
    epoch: 7,
    expectedCards: fixture.cards,
    generation: 3,
    root: fixture.root,
  });
}

function assertDomLayoutRestored(fixture) {
  assert.equal(fixture.root.style.height, '320px');
  assert.equal(
    fixture.root.style.getPropertyValue(titleFilterDom.feedHeightProperty),
    '',
  );
  for (const attribute of [
    titleFilterDom.bypassAttribute,
    titleFilterDom.compactedAttribute,
    titleFilterDom.ownedAttribute,
    titleFilterDom.readyAttribute,
  ]) {
    assert.equal(fixture.root.hasAttribute(attribute), false);
  }

  fixture.cards.forEach((card, index) => {
    const [x, y] = [index % 2 === 0 ? 0 : 120, index < 2 ? 0 : 160];
    assert.equal(card.style.transform, `translate(${x}px, ${y}px)`);
    assert.equal(card.style.getPropertyValue(titleFilterDom.xProperty), '');
    assert.equal(card.style.getPropertyValue(titleFilterDom.yProperty), '');
    assert.equal(card.hasAttribute(titleFilterDom.filteredAttribute), false);
    assert.equal(card.hasAttribute(titleFilterDom.ownedAttribute), false);
    assert.equal(card.hasAttribute(titleFilterDom.cardReadyAttribute), false);
  });
  assert.deepEqual(fixture.root.children, [
    ...fixture.cards,
    fixture.floatingControls,
  ]);
}

test('measures a native layout without mutating website DOM', () => {
  const fixture = createDomLayoutFixture();
  const snapshot = measureNativeLayout(fixture.root, {
    getComputedStyle: fixture.getComputedStyle,
    scrollY: 123,
  });

  assert.equal(snapshot.root.borderBoxWidth, 220);
  assert.equal(snapshot.root.borderBoxHeight, 320);
  assert.equal(snapshot.root.inlineHeight, '320px');
  assert.deepEqual(clone(snapshot.gaps), { horizontal: 20, vertical: 10 });
  assert.equal(snapshot.cards.length, 4);
  assert.equal(snapshot.cards[2].x, 0);
  assert.equal(snapshot.cards[2].y, 160);
  assert.equal(snapshot.otherDirectChildren[0].kind, 'floating-controls');
  assert.equal(snapshot.scrollY, 123);
  assert.equal(validateNativeMasonryModel(snapshot).ok, true);
  assertDomLayoutRestored(fixture);
});

test('commits the complete card plan returned by column compaction', () => {
  const fixture = createDomLayoutFixture();
  const snapshot = measureNativeLayout(fixture.root, {
    getComputedStyle: fixture.getComputedStyle,
  });
  const validation = validateNativeMasonryModel(snapshot);
  const layoutPlan = computeColumnCompaction({
    coversFeedStart: validation.coversFeedStart,
    coversRootTail: validation.coversRootTail,
    items: snapshot.cards.map((card, index) => ({
      element: card.element,
      filtered: index === 0,
      height: card.borderBoxHeight,
      id: card.id,
      nativeX: card.x,
      nativeY: card.y,
    })),
    nativeRootHeight: snapshot.root.borderBoxHeight,
    previousLogicalRootHeight: snapshot.root.borderBoxHeight,
    verticalGap: snapshot.gaps.vertical,
  });
  const committedState = commitRootLayoutTransaction(
    createTransaction(fixture),
    layoutPlan,
    { now: () => 0 },
  );

  assert.equal(
    fixture.cards[0].hasAttribute(titleFilterDom.filteredAttribute),
    true,
  );
  assert.equal(
    fixture.cards[2].style.getPropertyValue(titleFilterDom.yProperty),
    '0px',
  );
  restoreCommittedLayout(committedState);
  assertDomLayoutRestored(fixture);
});

test('commits owned custom properties atomically and restores exactly', () => {
  const fixture = createDomLayoutFixture();
  const transaction = createTransaction(fixture);
  const writes = [];
  const originalChildren = [...fixture.root.children];
  const committedState = commitRootLayoutTransaction(
    transaction,
    createDomLayoutPlan(fixture),
    {
      isCurrent: () => true,
      now: () => 0,
      onWrite(write) {
        writes.push(write);
      },
    },
  );

  assert.equal(transaction.status, 'committed');
  assert.equal(
    writes.at(-2).name,
    titleFilterDom.readyAttribute,
    'root ready must be set before the visible handoff',
  );
  assert.equal(writes.at(-2).element, fixture.root);
  assert.equal(writes.at(-1).name, titleFilterDom.bypassAttribute);
  assert.equal(writes.at(-1).operation, 'remove');
  assert.equal(writes.at(-1).element, fixture.root);
  assert.equal(fixture.root.style.height, '320px');
  assert.equal(
    fixture.root.style.getPropertyValue(titleFilterDom.feedHeightProperty),
    '310px',
  );
  assert.equal(
    fixture.cards[0].hasAttribute(titleFilterDom.filteredAttribute),
    true,
  );
  assert.equal(
    fixture.cards[2].style.getPropertyValue(titleFilterDom.yProperty),
    '0px',
  );
  assert.deepEqual(fixture.root.children, originalChildren);

  assert.equal(restoreCommittedLayout(committedState), true);
  assert.equal(restoreCommittedLayout(committedState), false);
  assertDomLayoutRestored(fixture);
});

test('restores an exact previous committed state including style priority', () => {
  const fixture = createDomLayoutFixture();
  fixture.root.setAttribute(titleFilterDom.ownedAttribute, 'previous-root');
  fixture.root.style.setProperty(
    titleFilterDom.feedHeightProperty,
    '777px',
    'important',
  );
  fixture.cards[1].setAttribute(
    titleFilterDom.filteredAttribute,
    'previous-filter',
  );
  fixture.cards[2].style.setProperty(
    titleFilterDom.xProperty,
    '17px',
    'important',
  );

  const committedState = commitRootLayoutTransaction(
    createTransaction(fixture),
    createDomLayoutPlan(fixture),
    { now: () => 0 },
  );
  restoreCommittedLayout(committedState);

  assert.equal(
    fixture.root.getAttribute(titleFilterDom.ownedAttribute),
    'previous-root',
  );
  assert.equal(
    fixture.root.style.getPropertyValue(titleFilterDom.feedHeightProperty),
    '777px',
  );
  assert.equal(
    fixture.root.style.getPropertyPriority(titleFilterDom.feedHeightProperty),
    'important',
  );
  assert.equal(
    fixture.cards[1].getAttribute(titleFilterDom.filteredAttribute),
    'previous-filter',
  );
  assert.equal(
    fixture.cards[2].style.getPropertyValue(titleFilterDom.xProperty),
    '17px',
  );
  assert.equal(
    fixture.cards[2].style.getPropertyPriority(titleFilterDom.xProperty),
    'important',
  );
  assert.equal(fixture.root.style.height, '320px');
  fixture.cards.forEach((card, index) => {
    const [x, y] = [index % 2 === 0 ? 0 : 120, index < 2 ? 0 : 160];
    assert.equal(card.style.transform, `translate(${x}px, ${y}px)`);
  });
});

test('rolls back every possible interrupted DOM write', () => {
  const successfulFixture = createDomLayoutFixture();
  let writeCount = 0;
  const committedState = commitRootLayoutTransaction(
    createTransaction(successfulFixture),
    createDomLayoutPlan(successfulFixture),
    {
      now: () => 0,
      onWrite() {
        writeCount += 1;
      },
    },
  );
  restoreCommittedLayout(committedState);

  for (let failureIndex = 0; failureIndex < writeCount; failureIndex += 1) {
    const fixture = createDomLayoutFixture();
    const transaction = createTransaction(fixture);

    assert.throws(
      () =>
        commitRootLayoutTransaction(
          transaction,
          createDomLayoutPlan(fixture),
          {
            beforeWrite({ index }) {
              if (index === failureIndex) {
                throw new Error(`injected write failure ${failureIndex}`);
              }
            },
            now: () => 0,
          },
        ),
      new RegExp(`injected write failure ${failureIndex}`, 'u'),
    );
    assert.equal(transaction.status, 'rolledback');
    assertDomLayoutRestored(fixture);
  }
});

test('rolls back when epoch becomes stale during a commit', () => {
  const fixture = createDomLayoutFixture();
  const transaction = createTransaction(fixture);
  let current = true;

  assert.throws(
    () =>
      commitRootLayoutTransaction(
        transaction,
        createDomLayoutPlan(fixture),
        {
          isCurrent: () => current,
          now: () => 0,
          onWrite({ index }) {
            if (index === 2) {
              current = false;
            }
          },
        },
      ),
    (error) => error.code === 'XHS_ENHANCER_STALE_TRANSACTION',
  );
  assert.equal(transaction.status, 'rolledback');
  assertDomLayoutRestored(fixture);
});

test('an old root transaction cannot write into a newer root generation', () => {
  const oldFixture = createDomLayoutFixture();
  const newFixture = createDomLayoutFixture();
  const oldTransaction = createRootLayoutTransaction({
    deadlineAt: 100,
    epoch: 1,
    expectedCards: oldFixture.cards,
    generation: 1,
    root: oldFixture.root,
  });
  const newTransaction = createRootLayoutTransaction({
    deadlineAt: 100,
    epoch: 2,
    expectedCards: newFixture.cards,
    generation: 2,
    root: newFixture.root,
  });
  let currentTransaction = newTransaction;

  assert.throws(
    () =>
      commitRootLayoutTransaction(
        oldTransaction,
        createDomLayoutPlan(oldFixture),
        {
          isCurrent: (transaction) => transaction === currentTransaction,
          now: () => 0,
        },
      ),
    (error) => error.code === 'XHS_ENHANCER_STALE_TRANSACTION',
  );
  assertDomLayoutRestored(oldFixture);
  assertDomLayoutRestored(newFixture);

  const committedState = commitRootLayoutTransaction(
    newTransaction,
    createDomLayoutPlan(newFixture),
    {
      isCurrent: (transaction) => transaction === currentTransaction,
      now: () => 0,
    },
  );
  currentTransaction = null;

  assert.equal(newFixture.root.hasAttribute(titleFilterDom.readyAttribute), true);
  assertDomLayoutRestored(oldFixture);
  restoreCommittedLayout(committedState);
  assertDomLayoutRestored(newFixture);
});

test('rejects expired and incomplete transactions before visible commit', () => {
  const expiredFixture = createDomLayoutFixture();
  const expiredTransaction = createTransaction(expiredFixture);
  assert.throws(
    () =>
      commitRootLayoutTransaction(
        expiredTransaction,
        createDomLayoutPlan(expiredFixture),
        { now: () => 101 },
      ),
    (error) => error.code === 'XHS_ENHANCER_STALE_TRANSACTION',
  );
  assertDomLayoutRestored(expiredFixture);

  const incompleteFixture = createDomLayoutFixture();
  const incompleteTransaction = createTransaction(incompleteFixture);
  const incompletePlan = createDomLayoutPlan(incompleteFixture);
  incompletePlan.cards.pop();
  assert.throws(
    () =>
      commitRootLayoutTransaction(incompleteTransaction, incompletePlan, {
        now: () => 0,
      }),
    /each connected card once/u,
  );
  assertDomLayoutRestored(incompleteFixture);
});
