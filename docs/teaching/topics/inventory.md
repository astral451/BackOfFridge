# Inventory

**What it's for:** a running list of what you have, where it is and when it
runs out, so you know what's in the house before you buy more or let it spoil.

**Where to find it:** the main page after you log in.

<!-- Images and the walkthrough clip: see ../README.md "Media conventions".
     Capture from the demo household, save in ../media/inventory/. -->

## Read the list

- Items are grouped by location. **By location / All items** switches between
  the grouped view and one flat list.
- The chips along the top filter the list: **All**, **Active** (the default),
  **Expiring soon**, **Expired** and **Low stock**.
- **Search** finds an item by name. **Filters** narrows by location or tag
  and changes the sort (default, recently added, or name). **Reset** clears
  them.
- Each row shows the name, its location and when it expires: "in 5 days",
  "expires today", or "2 days ago" if it has passed. Items expiring within
  3 days are highlighted, and expired ones are shaded.

## Add an item

1. Tap **+** at the bottom. The **Log a purchase** card opens.
2. Type the **name**. Set the **Qty** with the − and + buttons.
3. Under **Where**, tap the location. **+ New** adds a location on the spot.
4. Under **Expires**, tap an approximate time (3 days up to 1 yr, or None) or
   switch to **Exact date**. Leave it at None for things that don't expire.
5. Tap **Save**. Tap **Save & scan next** to save and keep going.

**More details** adds a unit (oz, lb, box), category, tag and notes.

### Quick add

The box at the bottom takes a whole line, typed or dictated with your phone
keyboard's microphone, for example: `milk, 1 gallon, fridge, dairy`. The app
guesses the name, quantity, size, location, tag and expiration from it and
fills in the card for you to check before saving. Words like "expires in two
weeks" or a full date set the expiration.

### Scan

The camera button next to + reads a barcode and fills in what the app knows.
(Topic page to come.)

## Change an item

- The **−** and **+** buttons on a row change the count by one. − records one
  as used up. For items tracked by fill level, they change it by 10%.
- The **%** button between them switches the item to fill level, and **#**
  switches it back to a count.
- Everything else (**Consumed**, **Throw out**, **Buy**, **Edit**) is reached
  in the way you pick under **Settings → Item actions**:
  - **Swipe** (the default): swipe a row right for Consumed and Throw out, left
    for Buy and Edit, or tap the arrow at the end of the row for all of them.
  - **Tap**: tap a row and the buttons open under it.
  - **Sheet**: tap a row and the buttons rise from the bottom.
- **Buy** asks whether you need it (adds it to the shopping list) or got it
  (starts a new purchase, filled in).
- **Delete** is at the bottom of the Edit card, for entries added by mistake.

## Good to know

- Throw out and Consumed both remove an item from the Active list, but they're
  recorded differently, so the history shows what was wasted.
- With more than one on hand, Throw out and Consumed ask how many. Enter a
  smaller number to use just part.
- **Undo** is offered in the message after Consumed or Throw out, and afterwards
  among the item's actions. It reverses the most recent one on that item, one
  step back.
- The items you see are your household's. Everyone in the household sees and
  edits the same list.

## Related

- [Locations](locations.md)

---
Last verified against: branch `teaching` (merged with `main`, 2026-12-07)
