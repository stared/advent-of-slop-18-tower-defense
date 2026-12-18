# Snowman March

A minimal tile-based tower defense game for [Advent of AI Slop, Day 18](https://advent-of-slop.quesma.com/day/18/).
Snowmen move continuously toward Santa's Workshop; protect it for 60 seconds.

## Play

- **Tree — 2 gold** blocks a tile and reroutes snowmen. A tree cannot seal every route.
- **Campfire — 4 gold** damages snowmen in the surrounding eight tiles on each march.
- **Firework — 3 gold** explodes when a snowman steps on it, damaging nearby snowmen.
- **Remove** takes an item back and refunds its gold.

Click a tool, then click a tile. You start with 20 gold and three lives.

## Sources

No external data, images, or sounds are used. All game graphics are drawn with Canvas.

## How it was made

- Model: Mistral 5 Nano 95B-A7B BF16-MXFP4
- Agent: OpenCode
- Tokens: not measured in this session

## Development

```sh
pnpm install
pnpm dev      # http://localhost:5173/
pnpm build    # typecheck and build to dist/
```
