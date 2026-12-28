# Publishing, step by step

1. Replace the placeholder add-on id `they-aint-allat@example.com` in `manifest.firefox.json`, and make sure the GitHub links in `store/chrome.md` and `store/firefox.md` point at your repository.
2. Run `node build.js`. It writes `dist/they-aint-allat-chrome-0.2.0.zip` and `dist/they-aint-allat-firefox-0.2.0.zip`, plus the unpacked `dist/chrome` and `dist/firefox` folders. The zips include `icons/` (brand icon and lockups) and `fonts/` (Fredoka under the SIL Open Font License, with its licence text).
3. Test each zip once as an unpacked extension (`dist/chrome` in Chrome, `dist/firefox` in Firefox).
4. Take the screenshots in `screenshots.md`.
5. Chrome: register at the Chrome Web Store developer dashboard (one-time fee), choose New item, upload the chrome zip, then fill the fields from `chrome.md`.
6. Firefox: sign in at addons.mozilla.org, choose Submit a New Add-on, pick "On this site", upload the firefox zip, then fill the fields from `firefox.md`.
7. Expect a review. The broad optional site access in Chrome can mean a longer review. The permission texts in `chrome.md` are written for that.
8. For every later release, raise `version` in both manifests, run `node build.js`, and upload the new zips.
