/*
 * What's new: short notes for recent releases, shown once after an update (and any time from Help).
 * Newest first. Each item is one line a user can act on: where it is and what it does.
 */

export interface ReleaseNotes {
  version: string;
  title: string;
  items: string[];
}

export const RELEASES: ReleaseNotes[] = [
  {
    version: '1.29.0',
    title: 'Quotes: a price and install time per device, the rack each device goes in, and cable type, colour and length',
    items: [
      'Shape Data → Quote: a device\'s own unit price and install hours. Empty uses the price book and the usual hours per device; a device with its own price gets its own line in the Bill of Materials.',
      'Shape Data → Rack: pick the rack a device goes in (it takes the first free units, small gear goes on a shelf) and its bottom unit, or take it out. One undo step.',
      'Cables have a jacket colour: automatic from what the cable does (blue data, yellow PoE, red uplinks, green WAN, purple HA, gray management, white servers, orange storage), or chosen in Shape Data.',
      'Shape Data shows what a cable should be, with Apply: Cat6a for 10G or 90 W PoE, fiber past 100 m, a DAC between SFP ports in one rack, and the patch-cord length between two devices in the same rack.',
      'Data → Bill of Materials → Cable advice: every cable with its recommendation, Apply all in one step, and this client\'s own cable colours.',
      'The Bill of Materials and quote list cords and bulk cable by colour ("Cat6 patch cord, blue · 2 ft"); one price in the price book covers every colour.',
    ],
  },
  {
    version: '1.28.0',
    title: "Visio's office floor-plan shapes: more doors, conference tables, storage, restrooms and the break room",
    items: [
      'Sliding, pocket, bi-fold, overhead and revolving doors and a plain opening snap onto a wall and cut it where they go (Shapes window → Doors, Openings and Columns).',
      'Square and round columns, spiral stairs, a stair landing, a ramp and an escalator (Shapes window → Building Core).',
      'Straight and U-shaped workstations, a cubicle panel you can stretch to any length and a pedestal (Shapes window → Cubicles).',
      'Racetrack, boat, round and training tables with seats, file cabinets, a bookshelf, a credenza, storage, sofas, a lounge chair, a guest chair and a stool (Shapes window → Office Furniture).',
      'A copier, a projector and screen, a whiteboard, plants, a coat rack, a waste bin, and power outlet and data jack symbols (Shapes window → Office Equipment).',
      'A toilet, urinal, toilet stall, sink counter, kitchen sink, refrigerator, microwave, water cooler, coffee maker and vending machine (Shapes window → Restrooms and Break Room).',
      'All of them are in Insert → Floor Plan → Furniture too, and the Shapes window search finds them by name.',
    ],
  },
  {
    version: '1.27.0',
    title: 'Stairs, cubicles, furniture and double doors on floor plans; turn anything all the way round',
    items: [
      'Shapes window → Floor Plan: straight, L and U stairs (with the up arrow), an elevator, a cubicle and pods of 2, 4 and 6, desks, an L desk, a chair, a meeting table with seats and a reception desk.',
      'They go on the page true to its drawing scale (a cubicle is 6 × 6 ft), the right panel shows their real size, and you can resize them to fit the room.',
      'Type a seat or desk label like C-12 on a cubicle or desk.',
      'Turn doors, windows, stairs, furniture, devices and shapes smoothly all the way round: drag the round handle (hold Shift for 15° steps), use the turn slider or type the angle in the right panel.',
      'Left and right doors (Shapes window → Floor Plan), and Hinge Left / Right in the right panel to switch any door.',
      'Double doors (Shapes window → Floor Plan): two leaves meeting in the middle that snap into walls like a door; tick Double door in the right panel to change any door.',
      'Rotate Left and Right work on windows too, and turn several selected items together around their middle.',
      'Doors and windows snap into walls drawn at an angle, and everything turned stays turned in PDF, Word and Visio exports.',
    ],
  },
  {
    version: '1.26.0',
    title: 'Fixes from a full test of every part of RackDraw',
    items: [
      'Ctrl+Z now undoes everything in a client: contacts, renewals, compliance, the IP plan, field names, page look, layers, page names and order, rack sizes and the title block, each as its own step.',
      'Your files are safer: Save asks before replacing a file that changed since you last saved it, a client restored from a backup is never linked to its old file, and Close checks the file is still there before removing the client.',
      'The Proposal PDF now has the quote with prices, labor and totals; Quote what\'s planned includes new racks and counts cable labor per run.',
      'Switch configuration: trunks always carry the management VLAN, link bundles (LAG) become port-channels, and IPv6 addresses are written; the IP plan handles IPv6 subnets.',
      'Find and Replace has Whole word (10.0.0.1 no longer changes inside 10.0.0.15) and leaves locked items alone.',
      'Excel dates, day-first dates, "1,200 W" and serial numbers survive import and export; the device list exports to Excel with its own fields.',
      'Racks: UPS runtime with power cords drawn, PDU amps and outlets in use, Change Shape updates the rack, and a planned device can take a retired one\'s units.',
      'Tidy Diagram keeps devices in their rooms and leaves locked items alone; every dialog and menu works from the keyboard.',
    ],
  },
  {
    version: '1.25.0',
    title: 'Switch output, failure impact and cutover plans',
    items: [
      'Data → Excel Data → Import from switch output: paste show cdp / lldp neighbors, the MAC address table and the ARP table (Cisco, Aruba / HPE, Juniper, Dell, UniFi / Netgear, Extreme, FortiSwitch, MikroTik), or open a saved terminal log of several switches, and the cables (and missing devices, sized for their ports) are drawn for you. Nothing connects to the switch.',
      'Right-click a device → What if this fails?: what goes down (cables and rack power cords) is outlined in red, what runs on a backup in amber. Review → Failure Impact lists every single point of failure.',
      'Review → Cutover Plan: the job from Current vs Proposed as a numbered work order (mount, move each cable from port to port in the order it can be done, connect, remove, check), with the way back and warnings for power left on equipment that comes out. Print, Word or CSV.',
      'File → Share → Contractor copy: a copy of the client without IPs, serials, contacts, costs, notes, your own fields and photos (also where they were typed into shapes, and passwords or codes typed after their label), to send to a cabling contractor or a prospect.',
      'File → Share → Export for IT Glue: equipment, contacts and the site (address split into city, region and postal code) as IT Glue import files, in a .zip with how to import them.',
      'Cable schedules: port numbers like "05", Juniper, Dell OS10 and ESXi names, stack members drawn as switches of their own, and a second "Port" column are all understood.',
    ],
  },
  {
    version: '1.24.0',
    title: 'Renewals, contacts and cable schedules',
    items: [
      'Data → Lifecycle → Renewals: licences, domains, SSL certificates, subscriptions and support contracts with their expiry dates; Check Diagram warns before they lapse.',
      'Data → Contacts: who to call (and after hours) and how to get into the site. Printed first in the PDF and Word reports.',
      'Data → Excel Data → Import cable schedule: turn a cable list from Excel or CSV into cables, matching devices by name and ports by label.',
      'Floor plans show each camera’s field of view as a cone (set its direction, angle and range in Shape Data → Camera view).',
      'Racks can be cabinets, open frames, 2-post relay racks or wall-mount, with a depth; vertical PDUs and cable managers mount in the side channels (0U).',
    ],
  },
  {
    version: '1.23.0',
    title: 'Backgrounds and more themes',
    items: [
      'Design → Backgrounds: 10 page designs behind the diagram (gradient, header wash, side stripe, wave, corners, graph paper, dot grid, blueprint, pinstripe, network mesh).',
      'Backgrounds take the theme’s colour, so applying a theme recolours them, or pick a colour of your own.',
      'They print, and appear on the PDF report’s diagram and rack sheets, under your border and title block.',
      'Three new themes: Navy & Gold, Berry and Sand.',
      'Sharp PDFs and printouts: the PDF report and Print now carry diagrams and racks as real lines and text, crisp at any zoom (and the PDF is smaller).',
      'Safer editing: shortcuts no longer reach the drawing behind an open dialog, Esc closes only the top dialog and cancels table edits, and clicking into a field no longer clears Redo.',
      'More accurate numbers: free ports in the Bill of Materials match the Port Map, retired equipment is left out of the BOM, chained PDUs add up correctly, and IPs written on ports count in Check Diagram and Next free IP.',
    ],
  },
  {
    version: '1.22.1',
    title: 'Polish',
    items: [
      'Photo viewer: the arrow keys and Delete act on the photos only, never on the device behind them.',
      'Photos are made smaller when added, so clients with many photos stay quick to save.',
      'Focus never fades an export, PDF or printout, and Esc first closes an open dialog.',
      'Racks Overview counts free ports like Sites and the Port Map, and blanking panels count as free space.',
      'Rack from Diagram puts a device with no location (an ISP modem, say) in the rack of what it is cabled to, instead of a rack of its own.',
      'Esc closes Reports, Print and the import windows. On laptops the IP Plan columns no longer overlap, and long circuit names stay inside their Sites card.',
    ],
  },
  {
    version: '1.22.0',
    title: 'Focus, photos and a racks overview',
    items: [
      'View → Focus: pick a VLAN or subnet and everything not on it fades, devices and cables both, with a count of what is on it. Also a Focus button on each row of the IP Plan. Esc shows everything again.',
      'Site photos: add photos of the closet, a label or the serial plate to a device (Shape Data → Photos) or a rack (Racks view), by picking or dropping files. Each has a caption; the hover card shows them, and the PDF and Word reports print them.',
      'Data → Racks Overview: every rack on one screen with bars for space, circuit and UPS load, power, heat, weight and free switch ports, flagging racks that are nearly full or above 80%. Click a rack to open it. The reports’ rack table shows the same.',
      'File → New shows a picture of every template (your own templates too), four across, with its page and rack count.',
    ],
  },
  {
    version: '1.21.0',
    title: 'A smoother first hour',
    items: [
      'A first start shows a welcome with three ways to begin (a client from a template, open a file, draw from scratch) instead of release notes.',
      'Fits laptops: View → Interface size makes the ribbon, panes and text smaller or larger. Auto (the default) draws them at 80-90% on laptop screens, where 100% left little room for the drawing; the window also opens no larger than the screen.',
      'Search commands (Alt+Q or Ctrl+K, the box in the title bar): type what you want to do ("vlan", "word report", "pan zoom") and press Enter. It finds every ribbon and File command by its name or tooltip, goes to its tab and lights it up so you learn where it lives.',
      'Messages and questions are RackDraw’s own boxes instead of plain Windows pop-ups, with buttons that say what they do ("Delete", "Restore", "Open as another client"). Deleting is a red button, and Enter picks Cancel for those.',
      'Pages open with the whole drawing in view and never zoomed past 100%: a new template client no longer opens at 400% on the Internet cloud, and dropping the first device no longer zooms in on it.',
      'Cleaner canvas: Pan & Zoom is off for new installs (View → Pan & Zoom) and smaller when on and the library watermark is gone.',
      'Fitting a page leaves room for the legend, so no device sits underneath it.',
      'Quick info opens on the left of a device near the right edge, instead of being cut off.',
      'File: "Open…" is a short label again (the file types it opens are in its tooltip).',
      'Racks: "On the diagram, not racked" lists rack gear only; PCs, phones, access points and the Internet are one click away.',
    ],
  },
  {
    version: '1.20.0',
    title: 'Visio containers for zones and HA groups',
    items: [
      'Save as Visio: zones and HA pairs / stacks are Visio containers with their devices as members. Move the zone in Visio and its devices go with it; it grows if a device is moved past its edge.',
      'LAG ovals and their labels stay on their cables when devices move in Visio; zone headings move with their zone.',
      'Opening a Visio drawing RackDraw saved no longer turns HA outlines and LAG ovals into plain shapes: RackDraw draws them again from the cables.',
    ],
  },
  {
    version: '1.19.0',
    title: 'Visio cables stay connected',
    items: [
      'Save as Visio: each cable is a Visio connector glued to the port it plugs into. Move a device in Visio and its cables follow, re-routed at right angles.',
      'Until something moves, each cable keeps the path RackDraw drew; cables leave the side of the device their port is on.',
      'A device\'s label, info box and tags move with it in Visio, and cable labels and port names follow their cable.',
    ],
  },
  {
    version: '1.18.0',
    title: 'Before-and-after proposals',
    items: [
      'File → Proposal PDF (before and after): every diagram page and rack as the network is today, after the job, and the changes, then the tables. Sheets are numbered NW-01C / NW-01P / NW-01X.',
      'The rack view follows Review → Scenario: Current leaves planned equipment out, Proposed leaves retired equipment out, and Changes outlines what is new (green, NEW) and going (red, REMOVE).',
      'Rack pictures and PDF rack sheets show the chosen scenario too, with patch and power cords to hidden equipment left out.',
    ],
  },
  {
    version: '1.17.0',
    title: 'Compliance scope and data flows',
    items: [
      'Data → Compliance: pick PCI DSS, HIPAA, CMMC or your own scope, and mark each network in scope, connected or out of scope.',
      'Record the data flows (to a payment processor, a cloud backup…): numbered arrows on the Logical network page, red when not encrypted, with a flow table.',
      'Check Diagram flags guest Wi-Fi in scope, in-scope networks with no firewall in front, and unencrypted flows leaving the network.',
      'The PDF report lists the scope and the flows; the legend now sits at the bottom left, clear of the drawing.',
    ],
  },
  {
    version: '1.16.0',
    title: 'Current vs proposed',
    items: [
      'Review → Scenario shows the network as it is today, as proposed after the job, or the changes between them.',
      'Changes: new equipment outlined green and tagged NEW, equipment going red and tagged REMOVE, new cables green, removed cables red and dashed.',
      'New is a device with Status Planned, going is Retired; a cable can be marked New or Remove. PDFs, pictures and Visio drawings follow the view.',
      'Bill of Materials → Quote what\'s planned: everything that stays counts as already on site, so the quote covers only the new work.',
    ],
  },
  {
    version: '1.15.0',
    title: 'Document set: cover, sheet index, revisions',
    items: [
      'The PDF report opens with a cover page (client, site, your company and logo, document number, revision, date) and an index of every sheet.',
      'Every sheet has a drawing number: NW-01 for network pages, LG- logical, FP- floor plans, RK- racks, TB- tables, shown in the title block.',
      'Revision history under the title block: "New revision" adds the next one (A → B) dated today; it is printed after the sheet index.',
      'The legend only lists HA pairs and stacks that are actually outlined on the page.',
    ],
  },
  {
    version: '1.14.0',
    title: 'Link speed, HA pairs, stacks and LAGs',
    items: [
      'Faster links are drawn heavier: set a cable\'s Speed, or let RackDraw read it from its ports (SFP+ is 10G, SFP28 25G, QSFP 40G).',
      'HA firewall pairs, switch stacks and server clusters get a dashed outline with their name: found from the cable joining them, or marked in Home → Arrange → Redundancy.',
      'Two or more cables between the same two devices are marked as a link bundle (LAG) with an oval across them.',
      'Tidy Diagram keeps each pair or stack side by side; the legend explains speeds, outlines and bundles.',
    ],
  },
  {
    version: '1.13.0',
    title: 'Finished pages: legend, title block, port names',
    items: [
      'The legend is built from each page: the cable types (or VLANs) actually used, device colours, planned equipment, and the zones of a Logical network page.',
      'The title block is drawn on the page while you work, and is on for new clients. Visio drawings include it and the legend.',
      'Port names at the cable ends no longer overlap where cables leave a device side by side: they are written along the cable.',
      'Tidy Diagram → Finish the page turns on the title block, the legend and the port names in one go.',
    ],
  },
  {
    version: '1.12.0',
    title: 'Logical network page and zones',
    items: [
      'Insert → Logical Network adds a page that draws the client\'s networks from its data: each VLAN with its subnet, gateway, DHCP range and devices, under the firewall and the Internet.',
      'Networks are grouped into zones (DMZ, Servers, LAN, Voice, Management, IoT & cameras, Guest), guessed from the VLAN name or set in the IP Plan\'s new Zone column.',
      'The page is never out of date: change an IP or a VLAN and it redraws. Drag things to arrange it; double-click a device to go to it.',
    ],
  },
  {
    version: '1.11.0',
    title: 'Tidy Diagram and network icons',
    items: [
      'Design → Tidy Diagram lays the page out in one click: top-down by cabling, fitted to the sheets, each rack boxed. One Ctrl+Z undoes it.',
      'Design → Device Look → Icons draws switches, firewalls, servers, UPSes and PDUs as network symbols on that page; the rack keeps the faceplates.',
      'Tidy can show UPS and PDU network connections that were in the rack only, and add the Internet above the modem.',
      'Saved Visio drawings no longer get an empty extra page beside the drawing when the client has rack-only patch panels.',
    ],
  },
  {
    version: '1.10.2',
    title: 'Visio drawings open in Visio',
    items: [
      'Drawings saved with "Save as Visio drawing" now open in Microsoft Visio (Visio refused them as having missing parts).',
      'Device names no longer break in the middle of a word in Visio.',
      'Drawings saved by Visio keep their layers when you open them in RackDraw.',
    ],
  },
  {
    version: '1.10.1',
    title: 'Tidier info boxes',
    items: [
      'Info boxes line up long port names ("RJ45 38", "NIC 1 RJ45", "SFP28 49") in their own column, so they no longer run into what the port connects to; long lines wrap.',
      'A device whose shape has a front and a back is named without "- Front" (also when its back is combined into it).',
    ],
  },
  {
    version: '1.10.0',
    title: 'Move cords in the rack',
    items: [
      'Drag a cord\'s plug to another port, outlet or power supply to re-plug it; a cord already there swaps over (patch cords move on the diagram too).',
      'Drag the handle in the middle of a cord to run it down the left or right post, or straight across; double-click it for automatic.',
      'Automatic cords now go down the nearer post, each in its own lane, so they no longer sit on top of each other.',
    ],
  },
  {
    version: '1.9.0',
    title: 'One device, front and back',
    items: [
      'Shapes that come as a pair ("… - Front" / "… - Rear") become one device: the front on the diagram, the front and the back in the rack, its real height once.',
      'The back\'s ports are the device\'s too: cables to them hang on the back of the rack, power cords plug into the back picture\'s power inlets.',
      'Shape Data → Show on the diagram: Front or Back. Edit shape → Back view to pair shapes yourself. A back placed as its own device can be combined with its front.',
    ],
  },
  {
    version: '1.8.0',
    title: 'Power cords in the rack',
    items: [
      'Plug each device\'s power supplies into a PDU or UPS outlet (select it in the rack), or click Plug in everything: PDUs into the UPS, two power supplies on two different PDUs.',
      'The cords are drawn on the back of the rack, coloured by feed, and the rack shows the load on each PDU and UPS, what isn\'t plugged in, and missing redundancy.',
      'PDUs and UPSes can have any number of outlets; the bill of materials counts a power cord for each supply plugged in.',
    ],
  },
  {
    version: '1.7.1',
    title: 'Your own shapes: full width, rack kit or shelf',
    items: [
      'Edit shape → In a rack: a full-width 19 in faceplate, a desktop unit mounted with a rack-mount kit (with the kit\'s name for the bill of materials), or a desktop unit on a shelf.',
      'A shape of your own with a rack height (e.g. a copy of the SonicWall set to 1U) is mounted in the rack with its kit instead of being put on a shelf.',
    ],
  },
  {
    version: '1.7.0',
    title: 'Patch panels in the rack only, small gear on shelves or kits',
    items: [
      'Patch panels (and any device) can be shown in the rack only: Shape Data → Show on, or "Patch panels on the diagram" in the rack view. On the diagram, a cable run through them becomes one line "via PP-A 12".',
      'They still count in the bill of materials, port maps, labels and cable paths. Patch panels added from the rack view start as rack only.',
      'Small equipment (ISP modem, desktop firewall, 8-port switch) sits on a shelf in the rack at its real size, side by side, instead of being stretched into a 19 in faceplate.',
      'Or mount it with its rack-mount kit (Mounting, on the rack item): drawn with brackets, and the kit is added to the bill of materials. The SonicWall TZ570/TZ670 uses its kit by default.',
    ],
  },
  {
    version: '1.6.2',
    title: 'Clearer patch cords in the rack',
    items: [
      'Imported switch faceplates fill the rack from post to post, so their ports (and the cords on them) line up with the equipment around them.',
      'Patch cords between equipment that is not next to each other run along the side of the rack instead of across the equipment in between.',
      'The back of the rack no longer shows "- Front" in the names of imported shapes.',
    ],
  },
  {
    version: '1.6.1',
    title: 'Imported switches: SFP ports, and into the rack',
    items: [
      'Importing a vendor switch stencil (e.g. USW-Pro-24-PoE) now finds its SFP uplink ports, so the bill of materials counts transceivers for them.',
      'Connection points named in the stencil keep their name and type: power inlets, console and USB ports are no longer RJ45 ports.',
      'Rack from Diagram mounts imported switches and firewalls too: a picture or stencil of a faceplate gets its rack size from its shape.',
      'When the client already has a rack, Rack from Diagram asks whether to add the equipment to it or build a new rack, and it names any rack equipment it had to leave out.',
    ],
  },
  {
    version: '1.6.0',
    title: 'Quote only what the job supplies',
    items: [
      'Bill of Materials: mark each line New or Client has it (or how many the client has). Only new items are priced, and labor counts only them.',
      'Replacing a few things? Click Client has everything, then mark the switch, the firewall or the patch cords New. A new installation is Everything is new.',
      'The Word quote, Excel, CSV and the reports list what is already on site separately, not priced.',
    ],
  },
  {
    version: '1.5.3',
    title: 'Close a client your way',
    items: [
      'File → Close this client: a client saved in its own file just closes (the file stays, open it again from Recent). Unsaved changes can be saved first or left out.',
      'File → Delete this client: a client with no file can be deleted with a copy saved first, or without a copy.',
    ],
  },
  {
    version: '1.5.2',
    title: 'Racks: no more duplicate devices',
    items: [
      'Dragging a shape into a rack now mounts the device of that kind that is already on the diagram, instead of adding a second one. Drag it in again to add another.',
    ],
  },
  {
    version: '1.5.1',
    title: 'Up-to-date desktop engine',
    items: [
      'The desktop app runs on Electron 45.5 (the latest Chromium security fixes).',
      'On a small screen, ribbon menus that are taller than the window (like Borders & Titles) scroll instead of running off the bottom.',
      'RackDraw\'s home on GitHub is now github.com/crlsgeraldino/rackdraw (the old address still works).',
    ],
  },
  {
    version: '1.5.0',
    title: 'Borders, titles and outlines',
    items: [
      'Design → Borders & Titles has 12 designs (classic, title strip, corners, side band, footer band, tab, rounded, modern and more) with the page name, client, date and "Page n of m".',
      'The borders show on the page, in print and in the PDF report, where the page numbers count the report\'s pages. Switch the date or page number off in the same menu.',
      'Home → Line, Weight and the dash patterns now put an outline round devices; "No line" removes it. Zones take a line weight too.',
    ],
  },
  {
    version: '1.4.4',
    title: 'Ready to share',
    items: [
      'RackDraw is free and open source: Help → About lists the open-source libraries it uses, and their licences are installed next to RackDraw.exe (THIRD-PARTY-NOTICES.md).',
      'Shapes window: the library export button names the right file type (.rackdraw-stencils.json).',
    ],
  },
  {
    version: '1.4.3',
    title: 'Fewer surprises when editing',
    items: [
      'Select All, Delete, Cut and the arrow keys no longer reach items on hidden or locked layers.',
      'Deleting a device is one Undo step (the device comes back with its cables), and deleting a layer can be undone.',
      'Fit Page and "zoom to" from Find, Check Diagram, Comments and the Device Table leave a margin around the drawing again.',
      'Rack power counts PoE only on ports with a cable plugged in (and switched on). Prices like "1.200" or "€ 1.234" are read as thousands.',
      'Copied callouts point at the copied item, and a duplicated page keeps its callouts attached.',
      'Exports: line breaks in Shape Data reach Visio, CSV cells like "-48 VDC" open as text in Excel, and file names keep accents ("Café Río").',
      'Opening a file never replaces your own stencils; lengths like "1,5 m" and impossible dates are handled; rack items are whole units.',
    ],
  },
  {
    version: '1.4.2',
    title: 'Opens more files, never freezes on bad ones',
    items: [
      'Insert → CAD Drawing reads large floor plans (hundreds of thousands of lines) that used to fail, and a damaged DXF shows a message instead of freezing RackDraw.',
      'Link Data and Network Scan import read big sheets and scans quickly; a damaged Excel or nmap file no longer freezes the app.',
      'Visio stencils with damaged pictures inside, and pictures or PDFs with impossible sizes, are refused with a clear message instead of using up memory.',
      'A client file with damaged fields opens and works in Check Diagram, the IP plan, the bill of materials, port maps and labels.',
      'Escape now closes every dialog and panel, including Number Shapes, Define Shape Data, the Bill of Materials, Check Diagram and Comments.',
    ],
  },
  {
    version: '1.4.1',
    title: 'Your data, safer',
    items: [
      'Delete client saves the copy first and deletes only once it is saved: cancelling the copy keeps the client. A protected client\'s copy stays protected.',
      'Back up everything says whether the backup was really saved, and warns before putting password-protected clients into a backup without a password.',
      'In a browser, RackDraw open in a second tab no longer overwrites the first one\'s clients: "Use RackDraw here" moves it over safely.',
      'If your saved diagrams can\'t be read, starting empty never deletes them; diagrams saved by a newer RackDraw are left as they are.',
      'Version History problems are shown instead of silently losing versions. Password protection is remembered in a browser too, and "Forgot it?" saves a new copy with a new password.',
      'Files that can\'t be opened (too large, in use, offline) now say so, and a file with damaged items is opened without overwriting it on Save.',
    ],
  },
  {
    version: '1.4.0',
    title: 'Safer with files from anywhere',
    items: [
      'Files from other people are checked before they are used: colours, numbers, stencils and very large or deeply nested files can no longer break RackDraw or run anything inside it.',
      'The desktop app only runs its own code: nothing in an opened file can start a script, even in printouts and port maps.',
      'Save writes without asking only to files you opened or saved yourself. After this update the first Save of an older file may show the Save dialog once.',
      'Password-protected files with unusual protection settings are refused or re-saved with RackDraw\'s own.',
    ],
  },
  {
    version: '1.3.0',
    title: 'Password-protected files',
    items: [
      'File → Protect with password: anyone opening the client\'s .rackdraw file needs the password — from email, a shared folder or a USB stick. Saving keeps it protected; a lock shows next to the file name.',
      'File → Back up everything can protect the backup with a password too; Restore asks for it.',
      'A forgotten password can\'t be recovered: keep it in your password manager. The copy RackDraw keeps on this computer and exports (PDF, Visio, Word…) are not protected.',
    ],
  },
  {
    version: '1.2.1',
    title: 'Faster on big drawings',
    items: ['Pages with hundreds of cables re-draw much faster after a move: spacing parallel cables and line jumps now take a fraction of the time (several times faster at 500 cables, far more for big bundles of patch cords). The drawing is exactly the same.'],
  },
  {
    version: '1.2.0',
    title: 'Switch configuration starter',
    items: [
      'Data → Switch Config (also from a switch\'s Port Map): a starting configuration written from your documentation — VLANs with their names, port descriptions (where each port leads), access and trunk ports, PoE, ports turned off and the management address.',
      'Cisco IOS / IOS-XE, Aruba AOS-CX, or a port table for UniFi and other web-managed switches. Copy, save one, or save every switch at once. Review it before applying: RackDraw never connects to a switch and writes no passwords.',
    ],
  },
  {
    version: '1.1.0',
    title: 'Wi-Fi planning',
    items: [
      'Data → Wi-Fi Plan: on a floor plan with a drawing scale, a map of the estimated Wi-Fi signal from your access points, with walls taken into account.',
      'How much of the floor gets signal good enough for calls and video, and how many access points the floor needs (for coverage and for the number of people), with a button to place the suggested ones.',
      'Select a wall to set what it is made of (drywall, glass, brick, concrete…), and an access point to set its band and power.',
    ],
  },
  {
    version: '1.0.0',
    title: 'RackDraw 1.0',
    items: [
      'Help (F1 or the ? button next to the ribbon tabs): every ribbon tab explained, files and saving, keyboard shortcuts.',
      'This What\'s new window, after each update (and any time from Help).',
    ],
  },
  {
    version: '0.109.0',
    title: 'Client files',
    items: [
      'The title bar shows the client\'s file, with a dot while there are changes not saved to it.',
      'File → Recent lists the client files you opened or saved lately (also on the taskbar icon\'s right-click list), and File shows Open file location.',
    ],
  },
  {
    version: '0.108.0',
    title: 'RackDraw files (.rackdraw)',
    items: [
      'Save (Ctrl+S) writes a .rackdraw file: the first time it asks where, then it saves back to the same file. Save As (Ctrl+Shift+S) always asks.',
      'Double-click a .rackdraw file in Explorer to open it. Older .rackdraw.json files still open.',
    ],
  },
  {
    version: '0.107.0',
    title: 'Port names at cable ends',
    items: ['Design → Cable Text → Port names at the ends: each cable shows the port it plugs into at both ends.'],
  },
  {
    version: '0.106.0',
    title: 'Cable function and text',
    items: [
      'Every cable knows what it is for (WAN uplink, Uplink, Access, Patch, Backbone…), worked out from what it connects; change it in Shape Data → Function.',
      'Design → Cable Text shows the function, the cable type or both on every cable ("WAN uplink · Cat6").',
    ],
  },
  {
    version: '0.105.0',
    title: 'Replacement budget',
    items: ['Data → Lifecycle → Replacement budget: what is due for replacement each year for the next five years, and what it costs, from your price book.'],
  },
  {
    version: '0.104.0',
    title: 'Security',
    items: ['The desktop app loads nothing from the internet, grants only the permissions it needs, and refuses to start if its files were tampered with.'],
  },
  {
    version: '0.103.0',
    title: 'Sites',
    items: ['Data → Sites: the network place by place (HQ, branches, IDFs), with equipment, free switch ports, power, circuits and the links between sites.'],
  },
  {
    version: '0.102.0',
    title: 'Documentation pack',
    items: ['PDF, Word and printed reports include port maps and the last 90 days of changes; Shape Data shows each device\'s history.'],
  },
  {
    version: '0.101.0',
    title: 'Network scan import',
    items: ['Data → Network Scan: open an nmap or IP-scanner export; new hosts become devices and drawn devices are updated.'],
  },
  {
    version: '0.100.0',
    title: 'Change log',
    items: ['Review → Change Log: what changed in each client and when, with notes of your own (ticket numbers, site visits).'],
  },
];

/** -1, 0 or 1, comparing "1.2.10" and "1.10.0" as versions (not text). */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((x) => parseInt(x, 10) || 0), pb = b.split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

/**
 * The notes to show after an update from `lastSeen` to `current` (newest first, at most `max`). Nothing when the
 * version hasn't changed. With no version seen yet: a new user gets only the newest release; someone who already has
 * clients (updating from a version before this window existed) gets the last few.
 */
export function notesSince(lastSeen: string, current: string, max = 6, existingUser = false): ReleaseNotes[] {
  if (!current || (lastSeen && compareVersions(lastSeen, current) >= 0)) return [];
  const upTo = RELEASES.filter((r) => compareVersions(r.version, current) <= 0);
  if (!lastSeen) return existingUser ? upTo.slice(0, 4) : [];
  return upTo.filter((r) => compareVersions(r.version, lastSeen) > 0).slice(0, max);
}

/** The running version (from package.json, put in at build time). */
export const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION ?? '';
