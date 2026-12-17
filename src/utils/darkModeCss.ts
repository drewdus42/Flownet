/**
 * Vector-sharp CSS dark mode stylesheet for light-themed websites.
 * Avoids CSS `filter: invert(...)` on <html> so Chromium never rasterizes text.
 */
export const FORCE_DARK_SITE_CSS = `
:root,
html {
  color-scheme: dark !important;
  background-color: #111418 !important;
  color: #e4eaf0 !important;
}
body {
  background-color: #111418 !important;
  color: #e4eaf0 !important;
}
main, article, section, aside, nav, header, footer, dialog,
.mw-page-container, .mw-body, .vector-header-container, .vector-sticky-header,
.infobox, .wikitable, .toc, .navbox, .thumbinner, .catlinks, .hatnote,
[style*="background:#fff"], [style*="background: #fff"],
[style*="background-color:#fff"], [style*="background-color: #fff"],
[style*="background:white"], [style*="background: white"],
[style*="background-color:white"], [style*="background-color: white"] {
  background-color: #15191e !important;
  color: #e4eaf0 !important;
  border-color: #2a323b !important;
}
table, tr, td, th, blockquote, pre, code {
  background-color: #181d23 !important;
  color: #e4eaf0 !important;
  border-color: #2a323b !important;
}
a, a:link { color: #7cc4fa !important; }
a:visited { color: #b794f4 !important; }
input, textarea, select, button {
  background-color: #1b2128 !important;
  color: #edf2f7 !important;
  border-color: #323c46 !important;
}
`;
