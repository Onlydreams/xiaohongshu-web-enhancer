import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const benchmarkDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(benchmarkDirectory, '..');
const userscriptSource = fs.readFileSync(
  path.join(repositoryRoot, 'xiaohongshu-enhance.user.js'),
  'utf8',
);

function loadBenchmarkApi() {
  let benchmarkApi;
  const document = { documentElement: null };

  vm.runInNewContext(
    userscriptSource,
    {
      __XHS_ENHANCER_TEST_HOOK__(api) {
        benchmarkApi = api;
      },
      document,
      MutationObserver: class {
        disconnect() {}
        observe() {}
      },
    },
    { filename: 'xiaohongshu-enhance.user.js' },
  );

  if (!benchmarkApi) {
    throw new Error('userscript benchmark API was not exposed');
  }
  return benchmarkApi;
}

class BenchmarkStyle {
  constructor() {
    this.priorities = new Map();
    this.values = new Map();
  }

  get height() {
    return this.getPropertyValue('height');
  }

  set height(value) {
    this.setProperty('height', value);
  }

  get transform() {
    return this.getPropertyValue('transform');
  }

  set transform(value) {
    this.setProperty('transform', value);
  }

  getPropertyPriority(name) {
    return this.priorities.get(name) ?? '';
  }

  getPropertyValue(name) {
    return this.values.get(name) ?? '';
  }

  removeProperty(name) {
    const previousValue = this.getPropertyValue(name);
    this.priorities.delete(name);
    this.values.delete(name);
    return previousValue;
  }

  setProperty(name, value, priority = '') {
    this.values.set(name, String(value));
    this.priorities.set(name, priority);
  }
}

class BenchmarkElement {
  constructor({ box, kind }) {
    this.attributes = new Map();
    this.box = { ...box };
    this.children = [];
    this.classList = { contains: () => false };
    this.isConnected = true;
    this.kind = kind;
    this.parentElement = null;
    this.style = new BenchmarkStyle();
  }

  append(child) {
    child.parentElement = this;
    this.children.push(child);
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  getBoundingClientRect() {
    return {
      bottom: this.box.top + this.box.height,
      height: this.box.height,
      left: this.box.left,
      right: this.box.left + this.box.width,
      top: this.box.top,
      width: this.box.width,
    };
  }

  hasAttribute(name) {
    return this.attributes.has(name);
  }

  matches(selector) {
    if (selector === 'section.note-item[data-note-id]') {
      return this.kind === 'card';
    }
    if (selector === '.floating-btn-sets') {
      return this.kind === 'floating-controls';
    }
    return false;
  }

  removeAttribute(name) {
    this.attributes.delete(name);
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }
}

function createComputedStyle({ horizontalGap, kind, verticalGap }) {
  if (kind === 'root') {
    return {
      borderBottomWidth: '0px',
      borderLeftWidth: '0px',
      borderRightWidth: '0px',
      borderTopWidth: '0px',
      boxSizing: 'border-box',
      getPropertyValue(name) {
        if (name === '--horizontalGapPx') {
          return `${horizontalGap}px`;
        }
        if (name === '--verticalGapPx') {
          return `${verticalGap}px`;
        }
        return '';
      },
      paddingBottom: '0px',
      paddingLeft: '0px',
      paddingRight: '0px',
      paddingTop: '0px',
      position: 'relative',
    };
  }

  return {
    getPropertyValue() {
      return '';
    },
    position: kind === 'card' ? 'absolute' : 'fixed',
    transform: 'none',
  };
}

function createFixture(cardCount) {
  const cardWidth = 274.4;
  const columnCount = 5;
  const horizontalGap = 32;
  const verticalGap = 16;
  const columnEnds = Array(columnCount).fill(0);
  const cards = [];
  const root = new BenchmarkElement({
    box: {
      height: 0,
      left: 0,
      top: 0,
      width:
        columnCount * cardWidth + (columnCount - 1) * horizontalGap,
    },
    kind: 'root',
  });

  for (let index = 0; index < cardCount; index += 1) {
    const column = columnEnds.indexOf(Math.min(...columnEnds));
    const height = 220 + (index % 11) * 13.25;
    const x = column * (cardWidth + horizontalGap);
    const y = columnEnds[column];
    const card = new BenchmarkElement({
      box: { height, left: x, top: y, width: cardWidth },
      kind: 'card',
    });
    card.setAttribute('data-note-id', `benchmark-${cardCount}-${index}`);
    card.style.setProperty('transform', `translate(${x}px, ${y}px)`);
    root.append(card);
    cards.push(card);
    columnEnds[column] = y + height + verticalGap;
  }

  root.box.height = Math.max(...columnEnds);
  root.style.setProperty('height', `${root.box.height}px`);
  const computedStyles = new Map([
    [
      root,
      createComputedStyle({
        horizontalGap,
        kind: 'root',
        verticalGap,
      }),
    ],
    ...cards.map((card) => [
      card,
      createComputedStyle({ horizontalGap, kind: 'card', verticalGap }),
    ]),
  ]);

  return {
    cards,
    getComputedStyle(element) {
      return computedStyles.get(element);
    },
    root,
  };
}

function quantile(sortedValues, probability) {
  const index = Math.min(
    sortedValues.length - 1,
    Math.max(0, Math.ceil(sortedValues.length * probability) - 1),
  );
  return sortedValues[index];
}

function summarize(values) {
  const sortedValues = [...values].sort((left, right) => left - right);
  return {
    maxMs: sortedValues.at(-1),
    medianMs: quantile(sortedValues, 0.5),
    p95Ms: quantile(sortedValues, 0.95),
  };
}

const {
  commitRootLayoutTransaction,
  compileBlockKeywords,
  computeColumnCompaction,
  createRootLayoutTransaction,
  matchesAnyBlockKeyword,
  measureNativeLayout,
  restoreCommittedLayout,
  validateNativeMasonryModel,
} = loadBenchmarkApi();

const compiledKeywords = compileBlockKeywords('广告|旅行|😊');
const matchingTitles = Array.from({ length: 50 }, (_, index) =>
  index % 5 === 0 ? `旅行广告 ${index} 😊` : `普通标题 ${index}`,
);

function runIteration(cardCount) {
  const fixture = createFixture(cardCount);
  const startedAt = performance.now();

  const matchingStartedAt = performance.now();
  for (const title of matchingTitles) {
    matchesAnyBlockKeyword(title, compiledKeywords);
  }
  const matchingMs = performance.now() - matchingStartedAt;

  const measurementStartedAt = performance.now();
  const snapshot = measureNativeLayout(fixture.root, {
    getComputedStyle: fixture.getComputedStyle,
    scrollY: 0,
  });
  const measurementMs = performance.now() - measurementStartedAt;

  const algorithmStartedAt = performance.now();
  const validation = validateNativeMasonryModel(snapshot);
  if (!validation.ok) {
    throw new Error(`invalid ${cardCount}-card fixture: ${validation.reason}`);
  }
  const removalAmountById = new Map(
    validation.removalAmounts.map(({ amount, id }) => [id, amount]),
  );
  const plan = computeColumnCompaction({
    coversFeedStart: validation.coversFeedStart,
    coversRootTail: validation.coversRootTail,
    items: snapshot.cards.map((card, index) => ({
      element: card.element,
      filtered: index % 5 === 0,
      height: card.borderBoxHeight,
      id: card.id,
      nativeX: card.x,
      nativeY: card.y,
      removalAmount: removalAmountById.get(card.id),
    })),
    nativeRootHeight: snapshot.root.borderBoxHeight,
    previousLogicalRootHeight: snapshot.root.borderBoxHeight,
    verticalGap: snapshot.gaps.vertical,
  });
  const algorithmMs = performance.now() - algorithmStartedAt;

  const commitStartedAt = performance.now();
  const transaction = createRootLayoutTransaction({
    deadlineAt: Number.MAX_SAFE_INTEGER,
    epoch: 1,
    expectedCards: fixture.cards,
    generation: 1,
    root: fixture.root,
  });
  const committedState = commitRootLayoutTransaction(transaction, plan, {
    isCurrent: () => true,
    now: () => 0,
  });
  const commitMs = performance.now() - commitStartedAt;
  const totalMs = performance.now() - startedAt;
  restoreCommittedLayout(committedState);

  return { algorithmMs, commitMs, matchingMs, measurementMs, totalMs };
}

function runScenario(cardCount) {
  for (let index = 0; index < 5; index += 1) {
    runIteration(cardCount);
  }

  const samples = Array.from({ length: 30 }, () => runIteration(cardCount));
  return Object.fromEntries(
    ['matchingMs', 'measurementMs', 'algorithmMs', 'commitMs', 'totalMs'].map(
      (metric) => [metric, summarize(samples.map((sample) => sample[metric]))],
    ),
  );
}

const cpu = os.cpus()[0];
const results = Object.fromEntries(
  [32, 200, 500].map((cardCount) => [cardCount, runScenario(cardCount)]),
);
const thresholds = {
  matchingBatchP95Ms: {
    actualMs: Math.max(
      ...Object.values(results).map((result) => result.matchingMs.p95Ms),
    ),
    limitMs: 2,
    passed: Object.values(results).every(
      (result) => result.matchingMs.p95Ms < 2,
    ),
  },
  twoHundredCardTotalP95Ms: {
    actualMs: results[200].totalMs.p95Ms,
    limitMs: 16.7,
    passed: results[200].totalMs.p95Ms <= 16.7,
  },
  fiveHundredCardTotalMaxMs: {
    actualMs: results[500].totalMs.maxMs,
    limitMs: 50,
    passed: results[500].totalMs.maxMs <= 50,
  },
};
const report = {
  environment: {
    arch: os.arch(),
    cpu: cpu?.model ?? 'unknown',
    logicalCpuCount: os.cpus().length,
    memoryGiB: os.totalmem() / 1024 ** 3,
    node: process.version,
    platform: `${os.platform()} ${os.release()}`,
  },
  methodology: {
    cardCounts: [32, 200, 500],
    columnCount: 5,
    measuredIterations: 30,
    matchingBatchSize: 50,
    matchingRatio: 0.2,
    warmupIterations: 5,
  },
  results,
  thresholds: {
    ...thresholds,
    passed: Object.values(thresholds).every((threshold) => threshold.passed),
  },
};

console.log(JSON.stringify(report, null, 2));

if (!report.thresholds.passed) {
  process.exitCode = 1;
}
