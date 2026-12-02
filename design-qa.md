# Daybreak desktop walkthrough

**Final result** · Passed

## Visual comparison

Compared the approved 1122 × 1402 image as two 1122 × 701 desktop frames against the production application in the in-app browser. The viewport override was 1122 × 701 CSS pixels. The browser exported 1121 × 701 JPEGs. The comparison aligned the top-left corners at native size and retained the one-pixel right-edge difference. The owner selected Team Coffee Break at Market Kitchen with the 12 → 10 proposal pending. [Approved reference](docs/design/checkpoint-01/daybreak-desktop-compact-drawer.png) · [Light graph](docs/design/checkpoint-03/daybreak-graph-light.jpg) · [Dark graph](docs/design/checkpoint-03/daybreak-graph-dark.jpg)

- The full-frame comparison placed the canvas/drawer divider at about x=735 in all four views. The toolbar, selected Market Kitchen node, offering, eligibility rule, source and approval action remained visible at this desktop size. The narrow metadata rows and 20 px values keep the drawer readable. The live result strip and Apps tab provide access to the two real client reads.
- Arial with a system sans-serif fallback reproduces the compact headings, two-line offering label and short body lines. The interface follows the system appearance. Dark mode uses neutral charcoal surfaces. Graph color distinguishes offering, location, rule, evidence and linked fields. Cytoscape supplies the interactive nodes and edges, and Radix supplies interface icons. There is no rasterized interface text.
- During the first comparison, field endpoints had lost their category colors. The renderer also reported a nonstandard font weight and wheel sensitivity. The final render inherits the field colors and uses supported type and zoom settings. Both graph captures above were taken after these fixes. The final walkthrough produced no console errors or warnings.
- The review inspector expanded the Kitchen order sheet without shifting the approval button out of view. In the approved state, longer evidence and revision history scroll within the inspector while the footer stays available. The client cards show revision, minimum and visible pickup entry count at both stages.

## Interaction checks

1. Granted access from the consent screen. Before approval, both clients returned ineligible.
2. Followed Team Coffee Break to Market Kitchen from the index, switched back to graph, opened evidence, then opened Apps with the same rule selected.
3. Approved the Market Kitchen change while viewing both client responses. Both updated to eligible on revision 2. Support alone showed the Oak Street pickup instruction.
4. Revoked Promotions and refreshed both clients. Promotions displayed HTTP 401 and cleared its previous answer. Support continued to show its eligible answer and one pickup entry.
5. Restored the original browser viewport and system appearance. The live review tab remains at the refreshed final state.

[Before approval](docs/design/checkpoint-03/daybreak-before.jpg) · [After approval](docs/design/checkpoint-03/daybreak-after.jpg) · [After revocation](docs/design/checkpoint-03/daybreak-revoked.jpg) · [HTTP and CLI proof](docs/design/checkpoint-03/daybreak-proof.json)

final result: passed

## Company graph navigation

Compared the supplied Sales hover reference with the local Growth focus state. The reference is cropped to the graph. UPBI uses its own workspace chrome, palette, and eight equally spaced function icons. The highlighted function keeps its branch readable while other branches recede. Both sample businesses displayed their names in the hub.

- Relayboard completed its simulated scan with 393 catalog fields. Operations opened the relocated Equipment register without removing the other function nodes from the ring.
- Harbor & Pine Floral displayed the Growth highlight in system dark mode. In light mode, Operations → Equipment register → Equipment profile → Asset ID kept a clear path through the graph. Switching to the index expanded that path and preserved the selected field.
- The layout tests verified clearance across compact concentric rows for 401 nodes and preserved published field IDs across all eight groups. The production build passed.

final result: passed
