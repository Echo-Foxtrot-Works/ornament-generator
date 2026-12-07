# Atomm listing

Not submitted. See [review-readiness.md](review-readiness.md) for what blocks submission.

The fields below are the ones Atomm's publish form asks for ([docs/publish](https://dev.atomm.com/docs/publish), read 2026-12-06): a title when the app is created, then a card title, a short description, a detailed description, a cover, a photograph of a real cut item, and at least one craft. The form has no tags and no licence picker; the docs state no length limit for any text field.

## Name

**Title at "Create App":** Golf Course Ornaments

The platform derives the permanent name in the URL from this title (expected: `golf-course-ornaments`). It cannot be changed afterwards, so check the derived name before confirming.

**Card title:** Golf Course Ornaments

Alternatives, if the name is taken: *Golf Hole Ornaments*, *Fairway Ornaments*, *Golf Course Keepsake Set*.

## Crafts

Laser › Cutting, Laser › Engraving

## Short description

Turn any golf course into a set of layered wooden ornaments, one per hole, with a box to keep them in. Search a real course or invent one.

## Detailed description

A keepsake for the golfer on your list: every hole of their course as a layered ornament, with the fairway, green, bunkers and water where they really are.

**What it makes**

- One ornament per hole: a back plate with trees engraved on it, a frame carrying the course name, par and yardage, the hole itself in bare wood, and a plaque with the hole's number across the front
- Green, tee, bunkers and water scored onto the hole, ready to colour in
- The whole course as a set: 9, 18 or however many holes it has, up to 36
- A finger-jointed box sized to hold the set, with a map of the whole course engraved on its lid
- Real courses: search by club name and load the layout from OpenStreetMap
- Invented courses from a seed number, so each one is different and repeatable

**Key features**

- Five shapes: disc, bauble, hexagon, shield and arch
- Real sizes in mm or inches, with material thickness and kerf
- 2D, 3D and Export views that follow every change
- Open one ornament in Studio, or download the whole set sorted onto sheets by material, with each sheet sized to your stock
- Lettering is exported as outlines, so no font is needed
- Available in 18 languages

**How to use it**

1. Search for a course, or keep the invented one
2. Pick a hole, then choose the shape and size
3. Set the material thickness and your machine's kerf
4. Check the 3D view, then export
5. Cut the red lines, score the blue lines, engrave the blue-filled areas
6. Dye or paint the back plate and the frame, and colour the scored areas of the hole with markers
7. Glue the frame to the back plate, the hole inside its scored outline, and the plaque across the foot

**Materials**

3 mm plywood, basswood or MDF. The preview's "Dyed wood" colours show a red frame, green rough and bare wood for the fairway; three other palettes are included.

**Notes**

Real course layouts come from OpenStreetMap volunteers, so detail varies and some courses have no hole-by-hole layout yet; the tool says so when that happens. Map data © OpenStreetMap contributors, available under the Open Database License. The credit is included in every export. Course names belong to their owners; this tool is not affiliated with or endorsed by any club.

## Media

In [media/](media/), all 3200 × 2400 (4:3), English, made on 2026-12-06 from a real course, Flying Horse North (Colorado), as the live studio draws it from OpenStreetMap. Hole 14 leads: it has water, bunkers, trees and a bend.

| File | Use | Shows |
| --- | --- | --- |
| `cover-4x3.png` | Card cover | Five ornaments hanging by ribbon loops tied with bows, against a dark, warm background: hole 14 in front, 6 and 13 behind it, 3 and 15 at the edges. Hole 14 is whole inside the 1:1 crop Studio takes from the middle |
| `gallery-1-set-and-box.png` | Gallery | Six ornaments and the box's lid lying on a table, all at one scale |
| `screenshot-1-design.png` | Gallery | The studio in the 2D view, hole 14, the full set of 18 in the lead rail |
| `screenshot-2-3d-preview.png` | Gallery | The 3D view |
| `screenshot-3-export.png` | Gallery | The Export view: every file as a tile, the set nested onto 13 sheets |
| `screenshot-4-box-lid.png` | Gallery | The box's lid with the whole course and its scorecard on it |
| `screenshot-5-box-3d.png` | Gallery | The box in 3D with the lid lifted |

The cover and the table picture are staged drawings, not photographs and not screenshots: the ornaments are the plans the cut files are written from, in the "Dyed wood" preview colours, with a wood grain, a burnt edge and shadows added. [media/source/](media/source/) has what made them: a test file that writes the ornaments out (copy it into `packages/module-golf/src/` as a `.test.ts` to run it, with the course data fetched from the API) and `compose.py`, which lays them out; headless Chrome takes the picture. The screenshots are of the deployed site at 1600 × 1200, twice over.

Two things to know before using them:

- **They carry a real club's name.** "Flying Horse North" is engraved on every ornament and on the lid. The earlier pictures used an invented course so that none appeared; this was changed on purpose, on 2026-12-06. Use a course you have a connection to, or the club's leave. See the last section.
- The studio's own notice shows in the screenshots: "This club has 19 holes mapped; the first 18 are shown." It is true of this course's map data.

**Still missing, and required:** a photograph of a real ornament cut from an export. Atomm will not accept a submission without one, and it must be a different image from the cover. Nothing has been cut yet. A render must not stand in for it.

Worth adding once something is cut: the photograph of a full set in its box as the second gallery image.

## Before ticking the Commercial Authorization Statement

It grants every user personal and commercial use of what the tool generates, and warrants that the tool's code, assets and data infringe nobody's rights. Two things to be comfortable with first:

- Map data is ODbL. An ornament is a "produced work", which may be sold with the credit attached; the exports carry it. This is our reading, not legal advice.
- Real course names are engraved on request. The listing copy and media use none.
