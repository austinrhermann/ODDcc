# ODDCC

2045. 0-MEGA ships anywhere. The drones do the rest. You take what's left.

A browser motorcycle-courier racer on an overgrown, abandoned freeway. Deliver the package down a procedurally generated route before the timer runs out and before the rival 0-MEGA drone, while dodging wrecks, holes, parked-car rows, crashing drones and package thieves. Tunnels and narrow chutes swoop the camera down into first person.

## Play locally

```bash
npm install
npm run dev
```

Open http://localhost:5173.

Controls: W/S or ↑/↓ to accelerate and brake, A/D or ←/→ to steer, Esc/P to pause. On phones, one joystick: push up for gas, down to brake, left and right to steer.

Debug URL params: `?level=3`, `?seed=1234`, `?fpv`.

## Build

```bash
npm run build
```

The static site lands in `dist/` (Vite, relative base path).

## Assets

`public/assets` holds models and textures exported from the original art files. They are rebuilt with `npm run assets`, which runs Blender headless (`tools/blender/*.py`) and `tools/process_textures.py`. The source art folder is not part of this repository.
