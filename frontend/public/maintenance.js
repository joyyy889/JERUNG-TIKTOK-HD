// Temporary public UI closure. Set false and redeploy to reopen TikTok HD.
// This is not an API authorization mechanism. No URL or storage override.
const TIKTOK_MAINTENANCE_MODE = true;
function tiktokMaintenanceActive() {
  return TIKTOK_MAINTENANCE_MODE && page === 'tt';
}
function applyTikTokMaintenance() {
  if (!tiktokMaintenanceActive()) return;
  const notice = document.createElement('div');
  notice.id = 'tt-maintenance-notice';
  notice.className = 'tt-maintenance-notice';
  notice.setAttribute('role', 'status');
  notice.innerHTML = '<strong>' + tr('NOT AVAILABLE YET', 'BELUM BOLEH DIGUNAKAN') +
    '</strong><p>' + tr('TikTok HD is temporarily unavailable. Please check back later.',
    'TikTok HD tidak tersedia buat sementara waktu. Sila cuba lagi nanti.') + '</p>';
  const checker = app.querySelector('.checker-entry');
  for (const child of app.children) {
    if (child.matches('.premium-brand, .checker-entry, .smart-browser-notice')) continue;
    child.classList.add('tt-maintenance-locked');
    child.inert = true;
    for (const control of child.querySelectorAll('button, input, select, textarea')) {
      control.disabled = true;
    }
  }
  app.querySelector('.premium-brand').after(notice);
  // Keep the checker readily accessible without scrolling through the closed page.
  if (checker) notice.after(checker);
  const hero = app.querySelector('.refined-product-hero');
  if (hero) {
    const tape = document.createElement('div');
    tape.className = 'tt-maintenance-tape';
    tape.setAttribute('aria-hidden', 'true');
    hero.append(tape);
  }
}
