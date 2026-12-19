# Snowman March

A minimal tile-based tower defense game for [Advent of AI Slop, Day 18](https://advent-of-slop.quesma.com/day/18/).
Snowmen move continuously toward Santa's Workshop; protect it for 60 seconds.

## Play

- **Tree — 2 gold** blocks a tile and reroutes snowmen. A tree cannot seal every route.
- **Campfire — 4 gold** damages snowmen in the surrounding eight tiles on each march.
- **Firework — 3 gold** explodes when a snowman steps on it, damaging nearby snowmen.
- **Remove** takes an item back and refunds its gold.

Click a tool, then click a tile. You start with 20 gold and three lives. Each snowman shows its remaining health as red buttons on its belly; every hit removes one button.

## Sources

- Pixel-art technique: [How to Make Real Pixel Art Games with AI](https://mopan.ai/blog/how-to-make-real-pixel-art-games-with-ai).
- Pixel font: [Press Start 2P](https://fonts.google.com/specimen/Press+Start+2P), licensed under SIL OFL 1.1; the license is included in `public/fonts/OFL.txt`.
- Game sprites are original code-drawn Canvas pixel art; item icons are original SVG. No external data, pictures, or sounds are used.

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
