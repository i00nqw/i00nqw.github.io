/**
 * Universal UTM / organic referrer attribution pass-through & GA4 store click tracking
 * for Backpack Ascendancy web properties (/, /items/, /support/, and web demo).
 *
 * - Captures utm_source, utm_medium, utm_campaign, utm_content, utm_term from URL search
 * - Falls back to clean organic referrer attribution for major social platforms
 * - Persists attribution across in-site navigation in sessionStorage ('bpd_attrib')
 * - Appends Google Play Install Referrer (&referrer=...) to Play Store links
 * - Supports Apple App Store Campaign Links when APPLE_PROVIDER_TOKEN is configured
 * - Fires GA4 'store_button_click' with transport_type: 'beacon' for Android, iOS & Steam
 */
(function () {
  'use strict';

  try {
    if (
      (window.Capacitor &&
        typeof window.Capacitor.isNativePlatform === 'function' &&
        window.Capacitor.isNativePlatform()) ||
      window.location.protocol === 'capacitor:'
    ) {
      return;
    }
  } catch (_) {}

  const STORAGE_KEY = 'bpd_attrib';
  const APPLE_PROVIDER_TOKEN = '129461723';
  const APPLE_APP_ID = 'id6812382747';
  const PLAY_PACKAGE_ID = 'com.backpackascendancy.game';
  const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];

  var ORGANIC_REFERRERS = [
    { match: /(^|\.)tiktok\.com$/i, source: 'tiktok' },
    { match: /(^|\.)instagram\.com$/i, source: 'instagram' },
    { match: /(^|\.)(facebook|fb)\.com$/i, source: 'meta' },
    { match: /(^|\.)reddit\.com$/i, source: 'reddit' },
    { match: /(^|\.)(youtube\.com|youtu\.be)$/i, source: 'youtube' },
    { match: /(^|\.)(x\.com|twitter\.com|t\.co)$/i, source: 'x' },
  ];

  function safeStorageGet(key) {
    try {
      var raw = window.sessionStorage.getItem(key);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch (_) {
      return null;
    }
  }

  function safeStorageSet(key, value) {
    try {
      window.sessionStorage.setItem(key, JSON.stringify(value));
    } catch (_) {}
  }

  function cleanValue(val) {
    if (typeof val !== 'string') return '';
    return val.trim().slice(0, 128);
  }

  function readUtmsFromSearch(search) {
    var params = new URLSearchParams(search || '');
    var out = {};
    var hasAny = false;
    for (var i = 0; i < UTM_KEYS.length; i++) {
      var key = UTM_KEYS[i];
      var val = cleanValue(params.get(key) || '');
      if (val) {
        out[key] = val;
        hasAny = true;
      }
    }
    return hasAny ? out : null;
  }

  function inferOrganicReferrer(referrer) {
    if (!referrer) return null;
    try {
      var host = new URL(referrer).hostname.toLowerCase();
      for (var i = 0; i < ORGANIC_REFERRERS.length; i++) {
        if (ORGANIC_REFERRERS[i].match.test(host)) {
          return {
            utm_source: ORGANIC_REFERRERS[i].source,
            utm_medium: 'organic',
          };
        }
      }
    } catch (_) {}
    return null;
  }

  function resolveAttribution() {
    var fromUrl = readUtmsFromSearch(window.location.search);
    if (fromUrl && fromUrl.utm_source) {
      safeStorageSet(STORAGE_KEY, fromUrl);
      return fromUrl;
    }

    var fromRef = inferOrganicReferrer(document.referrer);
    if (fromRef) {
      var merged = fromUrl ? Object.assign({}, fromRef, fromUrl) : fromRef;
      safeStorageSet(STORAGE_KEY, merged);
      return merged;
    }

    var stored = safeStorageGet(STORAGE_KEY);
    if (fromUrl) {
      var combined = Object.assign({}, stored || {}, fromUrl);
      safeStorageSet(STORAGE_KEY, combined);
      return combined;
    }

    return stored || {};
  }

  function hasAttribution(attrib) {
    if (!attrib) return false;
    for (var i = 0; i < UTM_KEYS.length; i++) {
      if (attrib[UTM_KEYS[i]]) return true;
    }
    return false;
  }

  function buildPlayReferrerParam(attrib) {
    var params = new URLSearchParams();
    for (var i = 0; i < UTM_KEYS.length; i++) {
      var key = UTM_KEYS[i];
      if (attrib[key]) params.set(key, attrib[key]);
    }
    return params.toString();
  }

  function buildAppleCampaignToken(attrib) {
    var parts = [];
    if (attrib.utm_source) parts.push(attrib.utm_source);
    if (attrib.utm_campaign) parts.push(attrib.utm_campaign);
    else if (attrib.utm_medium) parts.push(attrib.utm_medium);
    return parts
      .join('_')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40);
  }

  function classifyStorePlatform(href) {
    if (!href) return null;
    try {
      var u = new URL(href, window.location.href);
      var host = u.hostname.toLowerCase();
      if (host === 'play.google.com' && u.searchParams.get('id') === PLAY_PACKAGE_ID) {
        return 'android';
      }
      if (host === 'apps.apple.com' && u.pathname.indexOf(APPLE_APP_ID) !== -1) {
        return 'ios';
      }
      if (host === 'store.steampowered.com' && u.pathname.indexOf('/app/5380750') !== -1) {
        return 'steam';
      }
    } catch (_) {}
    return null;
  }

  function decorateAnchor(anchor, attrib) {
    var baseHref = anchor.getAttribute('data-base-href') || anchor.getAttribute('href');
    if (!baseHref) return null;

    var platform = classifyStorePlatform(baseHref);
    if (!platform) return null;

    if (!anchor.getAttribute('data-base-href')) {
      anchor.setAttribute('data-base-href', baseHref);
    }

    if (!hasAttribution(attrib)) {
      return platform;
    }

    if (platform === 'android') {
      try {
        var playUrl = new URL(baseHref, window.location.href);
        var refStr = buildPlayReferrerParam(attrib);
        if (refStr) {
          playUrl.searchParams.set('referrer', refStr);
          anchor.setAttribute('href', playUrl.toString());
        }
      } catch (_) {}
    } else if (platform === 'ios' && APPLE_PROVIDER_TOKEN) {
      var ct = buildAppleCampaignToken(attrib);
      if (ct) {
        var iosUrl =
          'https://apps.apple.com/app/apple-store/' +
          APPLE_APP_ID +
          '?pt=' +
          encodeURIComponent(APPLE_PROVIDER_TOKEN) +
          '&ct=' +
          encodeURIComponent(ct) +
          '&mt=8';
        anchor.setAttribute('href', iosUrl);
      }
    }

    return platform;
  }

  function resolveLinkLocation(anchor) {
    var explicit = anchor.getAttribute('data-link-location');
    if (explicit) return explicit;

    if (anchor.closest('.web-defeat-banners')) return 'web_demo_defeat_banner';

    var path = (window.location.pathname || '/').toLowerCase();
    var page = 'landing';
    if (path.indexOf('/items') !== -1) page = 'items';
    else if (path.indexOf('/support') !== -1) page = 'support';
    else if (path.indexOf('/privacy') !== -1) page = 'privacy';

    if (anchor.closest('footer, .site-footer')) return page + '_footer';
    if (anchor.closest('header, .site-header, .top-nav')) return page + '_header';
    if (anchor.closest('.hero, .store-grid')) return page + '_hero';
    return page + '_page';
  }

  var currentAttrib = resolveAttribution();

  function decorateAllStoreLinks() {
    var anchors = document.querySelectorAll('a[href]');
    for (var i = 0; i < anchors.length; i++) {
      decorateAnchor(anchors[i], currentAttrib);
    }
  }

  function handleStoreClick(event) {
    if (!event || !event.target || typeof event.target.closest !== 'function') return;
    var anchor = event.target.closest('a[href]');
    if (!anchor) return;

    var platform = decorateAnchor(anchor, currentAttrib);
    if (!platform) return;

    var payload = {
      store_platform: platform,
      utm_source: currentAttrib.utm_source || '(direct)',
      utm_medium: currentAttrib.utm_medium || '(none)',
      utm_campaign: currentAttrib.utm_campaign || '(none)',
      link_location: resolveLinkLocation(anchor),
      transport_type: 'beacon',
    };
    if (currentAttrib.utm_content) payload.utm_content = currentAttrib.utm_content;
    if (currentAttrib.utm_term) payload.utm_term = currentAttrib.utm_term;

    if (typeof window.gtag === 'function') {
      window.gtag('event', 'store_button_click', payload);
    }
  }

  document.addEventListener('click', handleStoreClick, true);
  document.addEventListener(
    'auxclick',
    function (event) {
      if (event && event.button === 1) handleStoreClick(event);
    },
    true
  );

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', decorateAllStoreLinks, { once: true });
  } else {
    decorateAllStoreLinks();
  }

  window.__BPD_ATTRIB__ = {
    get: function () {
      return Object.assign({}, currentAttrib);
    },
    refresh: function () {
      currentAttrib = resolveAttribution();
      decorateAllStoreLinks();
      return Object.assign({}, currentAttrib);
    },
  };
})();
