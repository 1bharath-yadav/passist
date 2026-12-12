# Glint: drawing on the user's screen with `glint-cli`

Glint is a transparent overlay. You can draw real 3D models, animations, diagrams and
live-updating cards, not only arrows. Run everything through the `shell` tool.
Full spec: ~/projects/glint/docs/glint-scene-language.md (long; `grep -n` it for a section).

## Workflow (do all of it, do not stop after one command)
1. Write the scene to a file with a heredoc, then draw it. Quoting JSON inline breaks easily.
2. `draw` starts Glint by itself. Never run `open` first and never ask permission to show something.
3. Check the exit code. If `draw` fails, read stderr, fix the payload and retry once or twice.
4. Refine with `patch` and `control` instead of redrawing. Finish with a one-sentence spoken summary.
5. `glint-cli clear` when the user is done or asks to remove it.

## Pick the adapter
- Simulation, animation, waves, physics, charts, formulas -> `html` with an inline `<canvas>` and
  `requestAnimationFrame` script (scripts run). Example topics: double-slit interference, orbits, sorting.
- Physical object, mechanism, anatomy, hardware -> `three-cutaway` (3D, orbit with the mouse).
- Pipeline, workflow, architecture -> `xyflow-flow`. Wiring, network, schematic -> `drawio-diagram`.

## html
```
cat > /tmp/glint-scene.html <<'EOF'
<div class="glint-card" id="main" style="width:420px"><h3 class="glint-title">Title</h3>
<canvas id="c" width="380" height="220"></canvas>
<script>/* draw on #c, animate with requestAnimationFrame */</script></div>
EOF
glint-cli draw /tmp/glint-scene.html --title "Title" --snap right
```
Classes: `.glint-card .glint-title .glint-desc .glint-badge .glint-stat-row .glint-grid-2 .glint-code
.glint-stepper .glint-step`. Keep the background transparent or dark. Keep one scene to one idea.

## three-cutaway
```
cat > /tmp/glint-scene.json <<'EOF'
{"primitives":[
 {"id":"base","type":"box","pos":[0,0,0],"size":[2,0.2,1],"color":"#64748b"},
 {"id":"rotor","type":"cylinder","pos":[0,0.6,0],"size":[0.3,0.3,0.8],"color":"#10a37f","animate":{"spin":{"axis":"y","rps":0.5}}}],
 "callouts":[{"id":"c1","label":"Rotor","desc":"One-line explanation","part":"rotor"}]}
EOF
glint-cli draw --adapter three-cutaway --title "Title" --payload "$(cat /tmp/glint-scene.json)"
```
Types: box [w,h,d], cylinder [rTop,rBottom,h], sphere [r], cone [r,h], torus [radius,tube],
capsule [r,len]. Options: `rot` degrees, `metalness`, `roughness`, `cutaway:true` (see-through shell),
`animate.spin`, `animate.travel {from,to,duration}`. Every callout `part` must match a primitive `id`.

## Live changes (never start Glint; they need it running)
- `glint-cli control explode 0.7` pulls a 3D assembly apart; `control explode 0` puts it back.
- `glint-cli control focus_camera --target_part rotor`, `control highlight --target_part rotor`,
  `control reset`, `control opacity 0.8`, `control step 2` (advance a `.glint-step` stepper).
- `glint-cli patch --action style --selector "#main" --style '{"borderColor":"#10a37f"}'`
- `glint-cli patch --action append|patch --selector "#main" --html "<p>new</p>"`, `--action remove --selector "#x"`.
- 3D parts: `patch --action add_part|update_part|remove_part|add_callout|remove_callout`.

## Pointing at things
- `glint-cli point X Y --note "here"` and `glint-cli highlight X Y W H` take 0 to 1000 across the screen.
- Find the spot with `screenshot` or `agent-desktop`, point, then check with `glint-cli look`.
- `glint-cli status` never starts anything. `glint-cli look fullscreen` captures what is drawn.
