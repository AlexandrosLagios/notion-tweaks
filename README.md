# notion-tweaks

The source of Enhanced Notion, a Chrome extension that gives the Notion inbox groups, an "Action needed" section, and undo, and that sends Notion comments at a time that you choose. The extension also adds settings with a switch for each feature, page tweaks, and copy buttons. The extension is not affiliated with Notion Labs, Inc. See the [privacy policy](https://gist.github.com/AlexandrosLagios/f7af4c566213874c72fd5a5e0089923c). When you change `PRIVACY.md`, update the gist as well.

The extension adds a Chrome side panel for the Notion web app at `https://app.notion.com`. The panel shows the inbox notifications in groups. By default, each group collects the notifications of one database, and you can create your own groups in the panel. A content script adds a clock button and a snippet button to each Notion comment box, and adds the page tweaks and the copy buttons to each Notion page. The extension uses internal Notion endpoints and props, so a Notion release can break the extension.

## Install

1. Run `npm run build`. The script writes `src/*.js` next to `src/*.ts`.
2. Open `chrome://extensions` in Chrome.
3. Turn on "Developer mode".
4. Select "Load unpacked", and select this directory.

After a change, run `npm run build` again. After a change to `manifest.json`, `src/background.ts`, or `src/notion-api.ts`, select the reload icon of the extension on `chrome://extensions`. After a change to `src/content.ts`, `src/content-main.ts`, `src/page-switches.ts`, `src/page-tools.ts`, or `src/picker.ts`, reload the extension, and then reload each Notion tab. A Notion tab keeps the earlier content script until the tab reloads. After a change to another file, close the side panel and open the side panel again.

## Groups

The panel needs no setup. A notification goes to a group with the name of its database. Databases with the same name share a group. The "Other" group holds the notifications of pages outside a database.

### Create a custom group

1. Point to a row, and select "Move".
2. Select "New group…".
3. Type the group name, and select "Create".

The row moves to the new group at once. A move applies to the whole page, and a new comment on the page joins the moved row.

To add another row, point to the row, select "Move", and select the group. To return a row, select "Move", and select the group with "(usual group)". The menu shows the current group with a check. A custom group disappears when the last row leaves the group. The dialog refuses a name that the menu already offers, and "Action needed", which the flag button sets.

A custom group works like the "Action needed" section. The group shows under both filters, and also when the row is older than the loaded list. "Archive" removes the row from the group, and "Undo" returns the row. A custom group exists only in this Chrome profile. The custom groups show after "Action needed" and before the other groups, in name order.

### Move a whole database

A database rule sends all the notifications of a database to a group. A rule can also separate two databases with the same name.

1. Point to a row of the database, and select "Move".
2. Under "All of <database>", select a group, or select "New group…".

All the rows of the database move at once. To remove the rule, select "Move", and select the database name with "(usual group)" under "All of <database>". Several databases can share one group. The rule groups show in the order that you create the rules. The rules are in `chrome.storage.sync`, so Chrome sync copies the rules to your other Chrome browsers. A row outside a database has no "All of" section.

## Use the panel

1. Select the extension icon in the Chrome toolbar, or press Alt+Shift+N. The side panel opens, and Chrome makes room for the panel.
2. To open a notification, select the row. The Notion tab opens the page without a reload and goes to the comment. After an update of the extension, a tab that was already open reloads once. The extension marks the row as read.
3. To open a notification in a new tab, hold Cmd and select the row.
4. To archive one row, point to the row, and select "Archive".
5. To archive a group, select "Archive" in the group header, and then select "Archive <count>?" within 3 seconds.
6. To show only the unread notifications, select "Unread" in the header. The panel keeps the selection.
7. To close a group or a section, select its name. The panel keeps the groups and the sections that you close.
8. To show another workspace, select the workspace in the header. The menu shows only when your account has two or more workspaces. The panel keeps the selection for each Notion account. After you join a workspace, select "Reload" to show the workspace in the menu.
9. To change the order of the rows, open Settings, and select an order under "Sort rows": newest first, oldest first, unread first, or by person from A to Z. The database groups follow the same order by their first row, except by person, where they stay newest first. With unread first, a row that you open turns read and stays in its place until the list loads again, so the list does not change while you work down it.

To collect the notifications that need your action, point to a row, and select the flag ("Action needed"). The row moves to the "Action needed" section at the top. A new comment on that page joins the row. To take the row out of the section, select the flag again ("No action needed"), or archive the row.

The section shows under both filters, and also when the row is older than the loaded list, because the extension saves a copy of each row in the section in `chrome.storage.local`. The section exists only in this Chrome profile. A notification that you archive in the native Notion inbox stays in the section until you select "No action needed".

To see every row in one list, in the order of Sort rows, choose One list, no groups in Settings, under Layout. Action needed stays on top as its own group, the other rows follow under "Inbox", and each of them names its group after who acted. Choose Groups to bring the groups back. Under Rows, "Comment first" puts the comment and who wrote it on top, and the page title below. A mention of you stands out in the comment.

To come back to a notification later, point to its row, and select the ring at the start of the row, or press "u". The newest notification of the row turns unread in Notion too, and the unread count goes up by one. On an unread row, the dot or "u" marks the row read.

On the first visit, a tip above the groups names the row actions. Select the close button to hide the tip for good.

With the keyboard, Tab goes to the actions of a row, and the left and right arrows move between them. Press "?", or open Settings and select "Keyboard shortcuts", for the other keyboard shortcuts. Point to a row action to see what it does and its key. A shortcut acts on the row under the pointer, or else on the row that "j" and "k" selected. "n" and "p" also open the next or the previous row, as in Superhuman.

A row holds all the notifications of one page. The row shows who acted and the text of the newest comment. When the row holds two or more unread comments and updates, their number shows next to the age. The number next to the title counts notifications, and one notification can hold several comments, so it can be lower. "Archive" applies to all the notifications of the row.

An archived row dims at once and shows "Undo". After 2 seconds the row folds away, but not while the pointer is on "Undo", so "Undo" stays in reach. An archive selects the next row, or after the last row, the row before, and opens it with Open the next row in Settings. The last archived row also shows "Archived" and "Undo" at the bottom of the panel for 10 seconds, longer while the pointer is on its Undo. The rest of the bar lets the pointer through to the row below. "z" restores the last archived row even after it folds. "Undo" restores the row and its read state. To keep the archived rows in the list, dimmed and with "Undo", choose On Reload in Settings, under Hide archived rows. When Notion rejects a request, the row returns to the earlier state and an error line shows below the group header.

The toolbar icon and the badge next to the title show the number of unread notifications. The extension checks the count every minute, also when the panel is closed. The count is for the workspace that the panel showed last.

The panel shows the last list at once when it opens, with "Updating…" in the header, and then loads the current list. When the unread count goes up, the panel loads the list again. The panel waits until the pointer leaves the panel, so the list does not change under the pointer. This load and "Load more" keep the archived rows, so "Undo" stays. Only "Reload" removes the archived rows.

## Settings

To open the settings, select the gear button ("Settings") in the panel header. A change applies at once in the panel and in each open Notion tab.

The choices at the top set how the panel looks and works. The extension saves them in `chrome.storage.local`, so they stay in this Chrome profile.

| Choice | Options, the default first |
| --- | --- |
| Theme | Same as the system, Light, Dark |
| Layout | Groups, One list without groups |
| Rows | Page title first, Comment first |
| After an archive | Stay in the list, Open the next row |
| Hide archived rows | After 2 seconds, On Reload |
| Sort rows | Newest first, Oldest first, Unread first, By person |

Below them, the dialog shows one switch for each feature, in three families.

| Family | Switch | Default |
| --- | --- | --- |
| Inbox and comments | Send later button in the comment box | On |
| Inbox and comments | Unread count on the toolbar icon | On |
| Inbox and comments | Snippets in the comment box | On |
| Inbox and comments | Waiting for a reply | On |
| Copy and open | Copy buttons in the page header | On |
| Copy and open | Open database pages as a full page | Off |
| Page tweaks | Full width | Off |
| Page tweaks | Small text | Off |
| Page tweaks | Guide lines for list indents | On |
| Page tweaks | Hide the page comment bar | Off |
| Page tweaks | Full table cell text on hover | On |

The switches that override a choice of Notion for a page or a view start off. The groups, "Reply", and "Edit" have no switch.

The extension saves only the switches that you change, in `chrome.storage.sync`, so Chrome sync copies the switches to your other Chrome browsers. A switch whose Notion element changed does nothing. The other switches keep working. The dialog also holds the list of your snippets.

## Schedule a comment

A scheduled comment posts as you, with your Notion session, at the time that you choose. A comment from the clock button keeps its mentions, links, and formatting.

To send a comment later from a Notion page:

1. Type the comment in a Notion comment box. The box can be a reply in a thread, a page comment, or a comment on selected text.
2. Select the clock button next to the send button.
3. Select a preset time, or select a date and a time, and then select "Schedule".

The extension clears the comment box. The "Scheduled" section at the top of the panel lists each comment that is not sent yet. To remove a comment, select "Cancel". The send time must be at least 1 minute ahead.

To change the send time of a scheduled comment, select "Edit", and pick a time. To change the text, select "Cancel", and write the comment again.

A comment posts only while Chrome is open. When Chrome is closed or the computer sleeps at the send time, and the time is more than 5 minutes ago, the comment does not post. The row shows "Not sent", with "Send now" and "Cancel". When Notion refuses a comment, the row shows the reason from Notion, and "Send now" tries again.

A comment on selected text posts without the highlight in the page text.

### Reply from the panel

Point to a row with a comment, and select "Reply". The Notion tab opens the thread, and puts the caret in the comment box. Select the send arrow to send now, or the clock to send later. When Notion shows no comment box within 5 seconds, the tab shows the thread, and you select the box.

A row that you open also shows its comment: the tab opens "3 more", "View replies", or a cut thread in the margin when the comment is behind it, and scrolls to the comment. Scroll, click, or press a key in the page to stop that. After "Reply", this also keeps the caret where you put it.

## Page tweaks

The switches of the "Page tweaks" family change how each Notion page looks. "Full width" and "Small text" apply to every page. "Guide lines for list indents" draws a line beside the nested items of a bulleted list, a numbered list, and a to-do list. "Hide the page comment bar" hides the comment section at the top of a page while the page has no comment. A page with a comment shows its comments and the comment bar. "Full table cell text on hover" shows the whole text of a cut table cell in a tooltip when you point to the cell. A tweak relies on a Notion element, so a Notion release can stop the tweak.

## Copy and open

With "Copy buttons in the page header" on, each Notion page shows a "Copy" button in the top bar. Select "Markdown link" to copy `[Title](https://app.notion.com/p/<id>)`. Select "Page ID" to copy the id of the page with dashes. The button shows "Copied" or "Copy failed" for 2 seconds.

With "Open database pages as a full page" on, a page that Notion opens as a peek opens as a full page instead. The switch overrides the "Open pages in" choice of each database view.

## Snippets

A snippet is text that you reuse in comments. To add a snippet, open the settings, select "Add a snippet", and type the text. To delete a snippet, select "Remove". A snippet holds plain text only. Chrome sync saves at most 8,192 bytes of snippets, and the dialog shows an error when the list is larger.

To insert a snippet, select the snippet button ("Insert a snippet") next to the clock in a Notion comment box. Select a snippet in the menu. The menu shows the first line of each snippet. The text goes in at the caret. When Notion refuses the text, the extension copies the snippet, and the menu shows "Copied, paste with Cmd+V."

## Waiting for a reply

With "Waiting for a reply" on, the extension tracks each comment that mentions another person or a group. The extension tracks the comments that you send with the send arrow of Notion and with the clock button. The extension asks Notion every hour whether someone else replied in the thread.

The "Waiting for a reply" section shows after "Scheduled". A thread shows in the section after 3 days without a reply. The row shows the page title, the age of your comment, and the comment text. To open the thread, select the row. To stop tracking a thread, select "Stop waiting".

A thread leaves the list when someone else replies, when the thread is resolved, when Notion has no record of the thread, and 30 days after your comment. The wait of 3 days has no setting. With the switch off, the extension tracks no new comment, and the panel hides the section. The stored entries stay.

## Publish

1. Update `version` in `manifest.json`.
2. Run `scripts/package.sh`. The script builds the extension and writes the ZIP to `dist/`.
3. Run `node scripts/submit-checklist.ts <last tag>`. The script writes `dist/upload-<version>/` with the ZIP, the store images, and `submit-checklist.html`.
4. Open `submit-checklist.html`, and follow the steps in the Chrome Developer Dashboard. The page holds only the fields of `store/listing.md` that changed since the tag.

## Test

The source is TypeScript. Node.js runs the tests on the `.ts` files directly, and `tsc` checks the types. Run the checks with Node.js 26 or later:

```sh
npm install
npm test
npm run check
```

The unit tests cover `src/grouping.ts`, `src/schedule.ts`, `src/enhancements.ts`, `src/waiting.ts`, `src/page-tools.ts`, the comment requests of `src/notion-api.ts`, and `manifest.json`. Do the manual check below after a change to `src/notion-api.ts`, `src/panel.ts`, or `src/sidepanel.ts`:

1. Run `npm run build`, load this directory as an unpacked extension, and open the panel.
2. Select a row. Make sure that the Notion tab opens the page without a reload.
3. Archive a row. Find the notification in the "Archived" filter of the native Notion inbox.
4. Select "Undo". Make sure that the notification returns to the native Notion inbox.
5. Select "Move" on a row, and create a group. Close the panel, and open the panel again. Make sure that the row stays in the group.

Do these checks too after a change to `src/background.ts` or `src/sidepanel.ts`:

1. Close the panel, and wait one minute. Make sure that the toolbar icon shows the unread count.
2. Open the panel. Make sure that the last list shows at once, with "Updating…" in the header.
3. Select "Move" on a row in a database, and select a group under "All of <database>". Make sure that all the rows of the database move.

Do these checks too after a change to `src/content.ts`, `src/content-main.ts`, `src/page-switches.ts`, `src/page-tools.ts`, `src/picker.ts`, `src/schedule.ts`, `src/enhancements.ts`, or the comment requests in `src/notion-api.ts`:

1. Reload the Notion tab. Make sure that each comment box shows the snippet button and the clock button next to the send button.
2. Type a reply in a thread, select the clock button, and schedule the reply 2 minutes ahead. Make sure that the reply posts at that time.
3. Select "Edit" on a scheduled row, and pick a later time. Make sure that the comment posts at the new time.
4. Point to a row with a comment, and select "Reply". Make sure that the Notion tab opens the thread and puts the caret in the comment box.
5. Open the settings, and turn each switch on and off. Make sure that the change applies in the open Notion tab without a reload, and that a switch that is off removes its button or tweak.
6. Add a snippet in the settings. Select the snippet button in a comment box, and select the snippet. Make sure that the text goes in at the caret.

Do these checks too after a change to the copy buttons, the full page switch, or `src/waiting.ts`:

1. Select "Copy" in the page header. Select "Markdown link", and paste. Select "Page ID", and paste. Make sure that the page id has dashes.
2. Turn on "Open database pages as a full page", and select a page in a database. Make sure that the page opens as a full page.
3. Send a comment with a mention. Make sure that the comment is in `waitingForReply` in `chrome.storage.local`. Reply from another account. Make sure that the entry leaves the list at the next hourly check.
