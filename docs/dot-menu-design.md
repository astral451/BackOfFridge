# Replacing the row ⋯ menu

Branch: `feature/dot-menu`. Mockup: `docs/mockups/row-actions.html`.
Status: built on this branch.

## The setting

- Each user picks **Tap**, **Swipe** or **Sheet**, saved to their account
  (migration 012 on `users`). Default: Swipe.
- Settings shows a small looping animation per choice and links to a help page
  that shows how each one works.

| Choice | How the actions open |
|---|---|
| Tap | Tap a row; Consumed, Throw out, Buy, Edit open under it |
| Swipe | Right: Consumed, Throw out. Left: Buy, Edit. The ⌄ arrow opens all four. Tapping a row does nothing |
| Sheet | Tap a row; the four buttons rise from the bottom |

A swipe only reveals buttons; nothing happens until one is tapped.

## Where the old menu items go

- **Consumed, Throw out:** one amount popup, labeled for the action, when more
  than one is on hand.
- **Buy again, Add to shopping list:** one Buy button, then "Got it" or "Need it".
- **Track by fill level / count:** a % / # button between − and +.
- **Edit:** opens the entry card, as now.
- **Delete:** bottom of Edit, worded "added by mistake".
- **Undo:** a popup after the action. Using up the last one also offers
  "Add to list".

The amount under − / + is still tapped to type a value, and the area around the
stepper does not open the row.

## Built with it

- All help animations (`public/tutorial.js`) drawn with Swipe; a section on the
  three ways in `public/help.html`.
- Undo for the % / # switch needs no server work: it patches the old mode back.
- Delete has a confirmation and no Undo.

Code: `public/row-actions.js` (the three ways, swipe gesture, illustrations),
`public/app.js` (the actions), `PATCH /api/auth/preferences`.
