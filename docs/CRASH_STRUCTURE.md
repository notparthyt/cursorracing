# Crash structures and debris

The collision solver uses a reduced-order elastoplastic loading curve. Normal
impact energy determines elastic recovery and permanent crush, with hardening
and finite stroke. Car-to-car contact envelopes shrink with the stored crush.
Damage still affects aero, steering and tyre grip. The RB22 exterior samples a
spring-constrained lattice in each damaged zone, so adjoining panels share the
same deformation field.

Front and rear wing flaps and individual RB22 wheels can separate at their
damage thresholds. Released meshes follow ballistic trajectories with ground
rebounds and rolling friction. The replay buffer records release poses and
damage, allowing seeking and flashback. Local AI carries the same damage state
through the simulation worker.

This is a game-scale approximation. It does not solve a continuous finite
element mesh, fracture arbitrary triangles, or simulate debris-to-car contacts.
Ground for debris is approximated by the release elevation. Other vehicle models
retain their existing damage visuals. Material parameters are game tuning and
are not validated crash-test data.

Run the focused checks with

```text
node --import tsx --test test/crash-structure.test.ts test/rb22-impact-deformation.test.ts test/replay-wing-events.test.mjs test/replay-history.test.mjs
npm run typecheck
```
