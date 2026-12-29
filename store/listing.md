# Chrome Web Store listing

Copy each field below into the Chrome Developer Dashboard. Upload the ZIP from `scripts/package.sh`.

## Store listing tab

**Title** comes from the manifest: Enhanced Notion

**Summary** comes from the manifest.

**Category:** Productivity, Workflow and planning

**Language:** English

**Store icon:** `icons/icon-128.png`

**Screenshots:** `store/screenshot-1.png`, `store/screenshot-2.png`, `store/screenshot-3.png`, `store/screenshot-4.png`

**Small promo tile:** `store/promo-tile.png`

**Description:**

```text
Sort your Notion inbox into groups, mark what needs your action, clear the rest, and send your comments when you choose. Switch each feature on or off in one settings dialog.

- Group notifications by database, with no setup.
- Create your own groups in the panel, and move a page or a whole database to a group.
- Mark what needs your action. Those rows stay at the top until you are done, even when you show only unread notifications.
- Get one row per page, even when a page has many notifications.
- Archive a row or a whole group, with Undo right in the row.
- Work down the list with the keyboard. An archived row folds away after 2 seconds, or stays until you reload.
- See the unread count on the toolbar icon, with no Notion tab open.
- Keep the inbox in a Chrome side panel, next to any tab, at the width you choose.
- Reply: open the thread from the inbox, and write in the Notion comment box.
- Send later: select the clock next to Send in any Notion comment box, and pick a time. The comment posts as you, even when the Notion tab is closed.
- See your scheduled comments in the panel, change the send time, send now, or cancel.
- Snippets: save text that you reuse, and insert it in a comment box with one click.
- Waiting for a reply: see the comments with a mention that nobody answered after 3 days.
- Copy buttons: copy the page as a Markdown link, or copy the page ID, from the page header.
- Page tweaks: full width, small text, guide lines for list indents, and full text of a table cell on hover.
- Open database pages as a full page, instead of a peek.
- Settings: one switch for each feature. The switches that override a Notion choice start off.

Your data stays in your browser. The extension talks only to Notion, with your existing session. It has no server, no analytics, and no tracking.

A scheduled comment posts only while Chrome is open. When Chrome is closed at the send time, the panel shows the comment, with Send now and Cancel.

Known limit: The extension uses internal Notion endpoints and page elements, so a Notion release can break a feature until the extension is updated. A switch whose Notion element changed does nothing, and the other switches keep working.

This extension is not affiliated with, or endorsed by, Notion Labs, Inc.
```

## Privacy tab

**Single purpose:**

```text
Improve the Notion web app for the user: an inbox side panel with groups, scheduled comments, reply tracking, and page tweaks that the user switches on in one settings dialog.
```

**Permission justifications:**

| Permission | Justification |
| --- | --- |
| `sidePanel` | The inbox is shown in the Chrome side panel, which stays open while the user reads a page. |
| `storage` | Saves the group rules, the settings, and the snippets of the user, in the browser. Saves the All or Unread selection, the chosen workspace, a copy of each row in Action needed or moved to a group, how the panel looks and works, each scheduled comment until it is sent, and each comment that waits for a reply (for at most 30 days). Keeps the last list and the unread count in memory until Chrome closes, so the panel opens at once. |
| `alarms` | Checks the unread count every minute, to show the count on the toolbar icon while the panel is closed. Sends each scheduled comment at the time that the user chose. Checks the threads that wait for a reply once an hour. |
| `scripting` | Opens a selected page in the existing Notion tab without a reload, and reads which Notion account is active in that tab. |
| Host permission `https://app.notion.com/*` | Loads the inbox from Notion, sends the archive and read updates that the user asks for, posts the comments that the user schedules, and checks the threads that wait for a reply once an hour. A content script adds buttons and page tweaks to Notion pages, and reads a comment box when the user selects the clock or snippet button, or sends a comment. When the user opens a row of the inbox, the script finds the comment on the page and scrolls to it. The extension accesses no other site. |

**Remote code:** No, I am not using remote code.

**Data usage:** Select "Personally identifiable information" (names of people in notifications), "Personal communications" (the comments that the user schedules), and "Website content" (titles and comment text). Select all three certifications.

**Privacy policy URL:** https://gist.github.com/AlexandrosLagios/f7af4c566213874c72fd5a5e0089923c

## Distribution tab

**Payments:** Free

**Visibility:** Public

**Regions:** All regions

## Test instructions tab

```text
Sign in at https://app.notion.com. To get a notification, ask a member to mention you in a comment. Select the extension icon to open the panel. Select a row to open the page. Point to a row, and select the flag, Move, or Archive. To create a group, select Move, then New group. Point to a comment row, and select Reply. Select the gear to open the settings. To schedule a comment, type in a Notion comment box, select the clock next to Send, and pick a time. The panel lists it under Scheduled.
```
