// Applies Super Admin branding (Site Name, Favicon, App Icon, Theme Color, Same-Origin PWA Manifest)

import { API_BASE_URL } from '../services/apiService';

let currentManifestBlobUrl = null;

function upsertLink(selector, createAttrs) {
  let el = document.querySelector(selector);
  if (!el) {
    el = document.createElement('link');
    Object.entries(createAttrs).forEach(([k, v]) => el.setAttribute(k, v));
    document.head.appendChild(el);
  }
  return el;
}

function upsertMeta(name, content) {
  let el = document.querySelector(`meta[name="${name}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute('name', name);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function isSameOriginApi() {
  if (!API_BASE_URL) return false;
  try {
    const apiOrigin = new URL(API_BASE_URL, window.location.origin).origin;
    return apiOrigin === window.location.origin;
  } catch {
    return false;
  }
}

export function applyBranding(settings = {}) {
  const {
    siteName,
    appName = 'UniformVault',
    appSubtitle = 'Store Management System',
    primaryColor = '#7c3aed',
    darkMode = false,
    faviconUrl = null,
    appIconUrl = null,
    logoUrl = null,
  } = settings;

  // 1. Browser tab title / Site Name
  document.title = siteName?.trim() || `${appName} — ${appSubtitle}`;

  // 2. Chrome theme color & Apple PWA title
  upsertMeta('theme-color', darkMode ? '#0e0c18' : primaryColor);
  upsertMeta('apple-mobile-web-app-title', appName);

  // 3. Favicon (custom uploaded > fallback default favicon.svg)
  const effectiveFavicon = faviconUrl || appIconUrl || '/favicon.svg';
  const iconLink = upsertLink('link[rel="icon"]', { rel: 'icon' });
  iconLink.setAttribute('href', effectiveFavicon);
  if (effectiveFavicon.startsWith('data:image/png')) {
    iconLink.setAttribute('type', 'image/png');
  } else if (effectiveFavicon.startsWith('data:image/svg') || effectiveFavicon.endsWith('.svg')) {
    iconLink.setAttribute('type', 'image/svg+xml');
  } else if (effectiveFavicon.startsWith('data:image/x-icon') || effectiveFavicon.endsWith('.ico')) {
    iconLink.setAttribute('type', 'image/x-icon');
  } else {
    iconLink.removeAttribute('type');
  }

  // 4. Apple / Mobile Home Screen Icon
  const effectiveAppIcon = appIconUrl || logoUrl || '/icon-192.png';
  const appleLink = upsertLink('link[rel="apple-touch-icon"]', { rel: 'apple-touch-icon' });
  appleLink.setAttribute('href', effectiveAppIcon);

  // 5. Same-Origin Web App Manifest (prevents Chrome start_url & scope cross-origin warnings)
  const manifestLink = document.getElementById('app-manifest-link');
  if (!manifestLink) return;

  // Use server-side dynamic manifest ONLY when API is same-origin (e.g., single-service Render deploy)
  if (isSameOriginApi() && !appIconUrl?.startsWith('data:')) {
    manifestLink.setAttribute('href', `${API_BASE_URL}/manifest.webmanifest`);
    return;
  }

  // When frontend is hosted separately (e.g. Vercel + Render API), keep manifest same-origin
  // so start_url and scope strictly match window.location.origin with zero warnings.
  const hasCustomBranding = Boolean(
    siteName || appIconUrl || (primaryColor && primaryColor.toLowerCase() !== '#7c3aed')
  );
  if (!hasCustomBranding) {
    manifestLink.setAttribute('href', '/manifest.webmanifest');
    return;
  }

  try {
    const origin = window.location.origin;
    const manifestIcons = appIconUrl
      ? [
          { src: appIconUrl, sizes: '192x192', purpose: 'any' },
          { src: appIconUrl, sizes: '512x512', purpose: 'any' },
        ]
      : [
          { src: `${origin}/icon-192.png`, sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
          { src: `${origin}/icon-512.png`, sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
        ];

    const manifest = {
      id: `${origin}/`,
      name: siteName?.trim() || `${appName} — ${appSubtitle}`,
      short_name: appName.slice(0, 20),
      description: appSubtitle,
      start_url: `${origin}/`,
      scope: `${origin}/`,
      display: 'standalone',
      orientation: 'any',
      background_color: darkMode ? '#0e0c18' : '#f7f6fb',
      theme_color: primaryColor,
      icons: manifestIcons,
    };

    if (currentManifestBlobUrl) URL.revokeObjectURL(currentManifestBlobUrl);
    const blob = new Blob([JSON.stringify(manifest)], { type: 'application/manifest+json' });
    currentManifestBlobUrl = URL.createObjectURL(blob);
    manifestLink.setAttribute('href', currentManifestBlobUrl);
  } catch (err) {
    console.warn('Could not update dynamic manifest:', err);
    manifestLink.setAttribute('href', '/manifest.webmanifest');
  }
}
