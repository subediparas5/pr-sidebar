# PR Sidebar: Chrome Web Store listing (draft)

## Name
PR Sidebar: GitHub Pull Requests

## Short description
Track GitHub pull requests, reviews and CI checks in Chrome’s side panel. Pin PRs and organize them into live folders.

## Detailed description

Your GitHub pull requests, in live folders beside your work.

PR Sidebar uses the GitHub session already signed into your Chrome profile. No OAuth app, personal access token, or organization-owner app approval is required. Your normal GitHub repository access and organization SSO still apply.

• Compact, collapsible folders with repository avatars and a timeline of unread PRs
• Review, Changes, Failing and Ready quick filters across your category folders
• Labels for Needs review, Opened by you, Team review, Assigned to you, and more
• Repository filters in View options and category controls in Settings
• Visible time range and text search, applied instantly to cached PRs
• Review decisions and CI status when GitHub provides them
• Unread dots and repository previews in collapsed folders
• Pinned PRs, custom search folders, repository grouping and draft hiding
• Light and dark themes and optional desktop notifications
• Up to 40 PRs open automatically in a dedicated tab group, reusing existing tabs. Turn off automatic opening in Settings.
• Cache refresh every two minutes by default, plus manual refresh

Your PR data and preferences remain in this browser. The extension reads GitHub's web dashboard and never reads or stores session cookies. No tracking, analytics, or external backend.

GitHub's web page format may change. The extension shows errors or warnings when data cannot be refreshed. Searches are limited to five pages per folder per refresh and show a warning when additional results exist. GitHub Enterprise Server is not supported.

Keyboard: Command+Shift+P on macOS or Ctrl+Shift+P on Windows/Linux opens the sidebar, / searches, R refreshes.

## Permission justifications
- **sidePanel**: displays pull requests in Chrome's side panel.
- **storage**: saves preferences, cached PRs, pins, and read state locally.
- **alarms**: refreshes pull requests periodically.
- **tabs**: opens PRs, reuses existing tabs, and identifies the current PR.
- **tabGroups**: groups opened PRs in a Pull Requests tab group.
- **notifications**: optional alerts when PRs need attention.
- **offscreen**: parses fetched GitHub HTML with DOMParser in an inert document; does not run remote scripts.
- **Host access to github.com**: reads the pull-request web dashboard using the existing browser session. No cookie API permission or OAuth application is used.

## Single purpose
Shows the user's GitHub pull requests in Chrome's side panel and opens them in a dedicated tab group.

## Assets
- Icons: `icons/`
- Promotional tile and store previews: `design/store/`
- Sidebar and settings screenshots with sample data: `docs/screenshots/`
- A public privacy policy URL is still needed before store submission.
