# Dominion · The Sunward Sea

A real-time strategy game for Apple Pi. Requires WebGL 2. Add **Dominion** from the App library, review the page and open it. No account, agent or external service is needed to play.

## The crossing to Apricot Quay

Time starts paused. Select **Fleet** (F), choose **Move** (M) and tap the gold island just left and below the center of the chart. Choose **Tailwind** beside Nia to accelerate nearby ships. Start time with **Begin** (P). Center the fleet with Space. Hold the island’s center for ten uncontested seconds. Now open **Build** (B) and put an ore mill there: the right resource doubles its output.

Your capital’s shipyard commissions reinforcements. Set its rally point, queue ships, or click a queued job for a refund. A shipyard adds five berths. An academy unlocks fleet research and siege ships. A Sun lance blocks capture. Destroy all defending lances and any citadel before claiming a hostile island. Hold six islands and destroy Vesper’s northeastern citadel without losing your own. After victory you can keep playing. **Menu → New campaign** also offers Peaceful play with no opponents.

- Drag a box to select. Double-click for a class. Shift toggles a ship or queues the next destination. Right-click to attack along a route or focus fire. Move sails through combat; Patrol turns back. Hold fires without chasing; Stop clears orders. Esc cancels targeting.
- Select Nia (Z), Sora (C) or Irio (V) by portrait. Their maneuvers affect nearby allies at the moment of activation. Keep ships close to race over open sky, concentrate fire or weather a barrage. A rescued captain boards the next newly commissioned ship of the same class.
- Shift + 1–9 stores a control group for this session. Tap its number to recall, twice to center. WASD or arrows pan; Q/E rotate; wheel or +/− zoom. Home returns to Solenne. Press ? for the field guide.
- On touch, drag to pan, pinch to zoom, hold then drag for a selection box. Hold a command to inspect it. Tap an order and then a destination on the world or chart.

## Crew and saves

Crew reads workspace records. Link an agent to a ship and a task to a charted island. Select linked ships and plot a course to that island; **Draft orders** prepares a brief for review in Apple Pi. Check the recipients, references and scope before sending. Sending can start paid work. Moving ships, firing weapons, winning and losing never send instructions or change tasks or agents. A lost hull loses its game link, not the real agent. Linked statuses refresh while the game is open; stale or unavailable records aren’t proof of progress.

One campaign per app installation, **shared with other workspace users**. The save includes links, sound and lighting. It autosaves during play and on pause. Pause and check the menu for save status before closing. If someone else saved first, reopen rather than overwriting their progress. Starting a new campaign replaces the slot. Time does not advance while closed.

## Build

`npm run build` includes the game. Run `node scripts/build-dominion.mjs` to bundle only `apps/dominion/Dominion.html`. The page includes Three.js and its license, procedural models, illustrations and Web Audio; it needs no external assets. Open the generated file directly for solo play. Outside Apple Pi, saving depends on browser storage and Web Locks, and Crew is unavailable.
