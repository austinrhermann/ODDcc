# ODDCC

2045. 0-MEGA ships anywhere. The drones do the rest. You take what's left.

A browser motorcycle-courier racer on an overgrown, abandoned freeway. Deliver the package down a
procedurally generated route before the timer runs out and before the rival 0-MEGA drone. On the
way you dodge:
- wrecks, fall-through holes and broken deck edges;
- crashing bomber drones;
- package thieves (ride one down to snatch the box back).

Tunnels and narrow chutes swoop the camera down into first person.

Play it at https://oddcc.vercel.app.

## Controls

- **Keyboard:**
  - W/↑ to accelerate, S/↓ or Space to brake.
  - A/D or ←/→ to steer.
  - Shift to boost.
  - Esc or P to pause.
- **Phone:**
  - One floating joystick on the left: push up for gas, pull down to brake, and left or right to steer.
  - Hold the boost button on the right. Its ring shows the tank.

## Develop

```bash
npm install
npm run dev     # http://localhost:5173
npm run build   # static site in dist/
```

URL parameters for testing: `?level=3`, `?seed=1234`, `?fpv`.

`CLAUDE.md` explains how the code is laid out, the conventions to follow, the performance work and
how to debug. Read it before changing anything.

## Assets

`public/assets` holds the models, textures and screens exported from the original art files.
`npm run assets` rebuilds them by running Blender headless (`tools/blender/*.py`) and then
`tools/process_textures.py`. The source art folder (`REF/`) is not part of this repository.
