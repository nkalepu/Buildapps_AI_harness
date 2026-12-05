// The service worker only does one job: open the side panel when the toolbar icon is clicked.
// All Gmail work runs inside the side panel page, because Chrome can shut a service worker
// down in the middle of a long scan.
chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((err) => console.error('ShrinkBox: could not set side panel behavior', err));
