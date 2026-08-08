// ==UserScript==
// @name         小红书 Web 增强
// @name:zh-CN   小红书 Web 增强
// @name:en      Xiaohongshu Web Enhancer
// @namespace    xiaohongshu-web-enhancer
// @version      0.1.1
// @author       Onlydreams
// @description  为小红书 Web 端提供轻量、可控的体验增强，自动打开“只看图文”。
// @description:zh-CN  为小红书 Web 端提供轻量、可控的体验增强，自动打开“只看图文”。
// @description:en  Automatically enables the “image-only” filter on Xiaohongshu Web.
// @homepageURL  https://github.com/Onlydreams/xiaohongshu-web-enhancer
// @supportURL   https://github.com/Onlydreams/xiaohongshu-web-enhancer/issues
// @match        https://www.xiaohongshu.com/*
// @run-at       document-start
// @grant        none
// @noframes
// @license      MIT
// ==/UserScript==

(() => {
  'use strict';

  const AUTO_IMAGE_NOTE_FILTER = Object.freeze({
    controlSelector: '#image-note-filter-el',
    clickTargetSelector: '.btn-wrapper',
    labelSelector: '.tip-text',
    pendingClass: 'xhs-enhancer-image-filter-pending',
    checkIntervalMs: 1500,
    revealTimeoutMs: 6000,
    automaticAttemptTimeoutMs: 15000,
  });

  let checkScheduled = false;
  let automaticClickAttempted = false;
  let automaticFilterCompleted = false;
  let automaticLoadingObserved = false;
  let automaticAttemptTimeoutId = null;
  let filterCheckIntervalId = null;
  let filterObserver = null;
  let feedRevealTimeoutId = null;
  let feedVisibilityRevealed = false;
  let feedGuardStyleInstalled = false;

  function installFeedGuardStyle() {
    if (feedGuardStyleInstalled) {
      return;
    }

    const style = document.createElement('style');
    style.textContent = `
      #exploreFeeds {
        transition: opacity 120ms ease-out;
      }

      html.${AUTO_IMAGE_NOTE_FILTER.pendingClass} #exploreFeeds {
        opacity: 0 !important;
        pointer-events: none !important;
        visibility: hidden !important;
      }

      .floating-btn-sets .back-top:not(.active) {
        display: none !important;
      }

      .floating-btn-sets:has(.back-top.active) #image-note-filter-el {
        display: none !important;
      }

      @media (prefers-reduced-motion: reduce) {
        #exploreFeeds {
          transition: none;
        }
      }
    `;
    document.documentElement.append(style);
    feedGuardStyleInstalled = true;
  }

  function revealFeed() {
    feedVisibilityRevealed = true;
    document.documentElement?.classList.remove(
      AUTO_IMAGE_NOTE_FILTER.pendingClass,
    );

    if (feedRevealTimeoutId !== null) {
      clearTimeout(feedRevealTimeoutId);
      feedRevealTimeoutId = null;
    }
  }

  function completeAutomaticFilter() {
    if (automaticFilterCompleted) {
      return;
    }

    automaticFilterCompleted = true;
    revealFeed();
    filterObserver?.disconnect();
    filterObserver = null;

    if (filterCheckIntervalId !== null) {
      clearInterval(filterCheckIntervalId);
      filterCheckIntervalId = null;
    }

    if (automaticAttemptTimeoutId !== null) {
      clearTimeout(automaticAttemptTimeoutId);
      automaticAttemptTimeoutId = null;
    }

    window.removeEventListener('pageshow', prepareImageNoteFilter);
    window.removeEventListener('popstate', prepareImageNoteFilter);
  }

  function hideFeedUntilFilterReady() {
    if (automaticFilterCompleted || feedVisibilityRevealed) {
      return;
    }

    installFeedGuardStyle();
    document.documentElement.classList.add(
      AUTO_IMAGE_NOTE_FILTER.pendingClass,
    );

    if (feedRevealTimeoutId === null) {
      feedRevealTimeoutId = setTimeout(
        revealFeed,
        AUTO_IMAGE_NOTE_FILTER.revealTimeoutMs,
      );
    }
  }

  function getIconName(control) {
    const iconUse = control.querySelector('use');
    const href =
      iconUse?.getAttribute('xlink:href') ?? iconUse?.getAttribute('href');

    return href?.split('#').pop() ?? '';
  }

  function isImageNoteFilterInactive(control) {
    const label =
      control
        .querySelector(AUTO_IMAGE_NOTE_FILTER.labelSelector)
        ?.textContent?.trim() ?? '';
    const iconName = getIconName(control);

    if (
      iconName === 'loading' ||
      iconName === 'imgNoteSelect' ||
      label === '取消只看图文'
    ) {
      return false;
    }

    return iconName === 'imgNote' || label === '只看图文';
  }

  function isImageNoteFilterActive(control) {
    const label =
      control
        .querySelector(AUTO_IMAGE_NOTE_FILTER.labelSelector)
        ?.textContent?.trim() ?? '';
    const iconName = getIconName(control);

    return iconName === 'imgNoteSelect' || label === '取消只看图文';
  }

  function enableImageNoteFilter() {
    if (automaticFilterCompleted) {
      return false;
    }

    const control = document.querySelector(
      AUTO_IMAGE_NOTE_FILTER.controlSelector,
    );

    if (!control) {
      return false;
    }

    if (isImageNoteFilterActive(control)) {
      completeAutomaticFilter();
      return false;
    }

    const iconName = getIconName(control);
    if (automaticClickAttempted) {
      if (iconName === 'loading') {
        automaticLoadingObserved = true;
      } else if (
        automaticLoadingObserved &&
        isImageNoteFilterInactive(control)
      ) {
        completeAutomaticFilter();
      }

      return false;
    }

    if (!isImageNoteFilterInactive(control)) {
      return false;
    }

    const clickTarget = control.querySelector(
      AUTO_IMAGE_NOTE_FILTER.clickTargetSelector,
    );
    if (!clickTarget) {
      return false;
    }

    automaticClickAttempted = true;
    clickTarget.click();
    return true;
  }

  function scheduleImageNoteFilterCheck() {
    if (automaticFilterCompleted || checkScheduled) {
      return;
    }

    checkScheduled = true;
    setTimeout(() => {
      checkScheduled = false;
      if (automaticFilterCompleted) {
        return;
      }
      enableImageNoteFilter();
    }, 0);
  }

  function prepareImageNoteFilter() {
    if (automaticFilterCompleted) {
      revealFeed();
      return;
    }

    hideFeedUntilFilterReady();
    scheduleImageNoteFilterCheck();
  }

  function start() {
    hideFeedUntilFilterReady();

    filterObserver = new MutationObserver(scheduleImageNoteFilterCheck);
    filterObserver.observe(document.documentElement, {
      attributes: true,
      characterData: true,
      childList: true,
      subtree: true,
    });

    window.addEventListener('pageshow', prepareImageNoteFilter);
    window.addEventListener('popstate', prepareImageNoteFilter);
    filterCheckIntervalId = setInterval(
      scheduleImageNoteFilterCheck,
      AUTO_IMAGE_NOTE_FILTER.checkIntervalMs,
    );
    automaticAttemptTimeoutId = setTimeout(
      completeAutomaticFilter,
      AUTO_IMAGE_NOTE_FILTER.automaticAttemptTimeoutMs,
    );

    scheduleImageNoteFilterCheck();
  }

  if (document.documentElement) {
    start();
  } else {
    const rootObserver = new MutationObserver(() => {
      if (!document.documentElement) {
        return;
      }

      rootObserver.disconnect();
      start();
    });
    rootObserver.observe(document, { childList: true });
  }
})();
