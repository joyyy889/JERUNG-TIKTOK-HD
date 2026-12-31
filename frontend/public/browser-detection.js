// Advisory only: a WebView may deliberately use the same UA as Safari.
// Return an app name only when an app-specific marker is present.
function detectInAppBrowser(userAgent, {standalone=false, maxTouchPoints=0}={}) {
  const ua=String(userAgent || '');
  const byteDance=/\bbytedance[\s_-]*webview\b/i.test(ua);
  if (/\b(?:tiktok|musical[_-]?ly|trill|aweme)(?=$|[\s/_.;)\]\d-])/i.test(ua) ||
      (byteDance && /\bAppName\/ultralite\b/i.test(ua))) return 'tiktok';
  if (standalone) return null;
  // ByteDance also operates other apps; do not mislabel a marker-only UA.
  if (byteDance) return 'embedded';

  const ios=/\b(?:iPhone|iPad|iPod)\b/i.test(ua) ||
    (/\bMacintosh\b/i.test(ua) && maxTouchPoints>1);
  if (ios && /\bAppleWebKit\//i.test(ua)) {
    if (/\b(?:CriOS|FxiOS|EdgiOS|OPiOS|OPT|DuckDuckGo|Ddg|Brave|Vivaldi|YaBrowser|Yowser|Aloha|Coast|Orion|UCBrowser|Mercury)\b/i.test(ua)) return null;
    if (/\bWKWebView(?:\/1)?\b/i.test(ua)) return 'embedded';
    // A normal iOS WKWebView omits Safari and Version. Treat Safari-like
    // custom UAs as ambiguous rather than warning ordinary Safari users.
    if (/\bMobile\//i.test(ua) && !/\b(?:Safari|Version)\//i.test(ua)) return 'embedded';
  }
  if (/\bAndroid\b/i.test(ua) && /[;(]\s*wv\s*[;)]/i.test(ua)) return 'embedded';
  return null;
}
