# Track model delivery

GitHub Pages limits each published site to 1 GB. The CursorRacing game export is over that limit when every large track
GLB is copied into one site, so large models are served from the free, same-origin project site at
`https://notparthyt.github.io/cursorracing-assets/`. Their source files remain in `public/tracks/` in this repository
and are tracked with Git LFS.

The model mirror is the public repository [`notparthyt/cursorracing-assets`](https://github.com/notparthyt/cursorracing-assets).
Its Pages workflow checks out Git LFS content and publishes the GLBs plus a small index page. The game build rewrites each
externally hosted track's `metadata.mesh.url` in its generated `out/tracks/*/track_data.json` file and removes the model
copy from the game Pages artifact. Local development and source track data continue to use the repository files.

The hosted track models are Algarve/Portimao 2023, Buddh, COTA, Daytona's 24-hour road course and oval, Lusail 2025,
Nürburgring GP 2016, Nürburgring Nordschleife, Shanghai, Qiddiya, Oschersleben, Red Bull Ring full, south and inner
layouts, and Sachsenring full and short layouts. The asset site also serves the RB22 LOD models and AMG GT3 model.

The additional 2027-season and user-requested circuits stay in this repository's Git LFS. The Pages build rewrites
their generated track-data URLs to `media.githubusercontent.com` and removes those model copies from the game Pages
artifact. The public media endpoint sends cross-origin resource headers for these LFS objects. This keeps the existing
asset Pages site below its 1 GB artifact limit while the Windows package continues to bundle every local map. The
served circuits are Abu Dhabi 2024, Bahrain, COTA Reboot, Hungaroring 2024, Interlagos VHE, Istanbul Park 2021,
Jeddah Nukedrop 2024, Las Vegas F1 2024, Melbourne F1 2025, Melbourne GPK, Mexico City 2023, Miami 2023, Montreal
GPK, Montreal F1 Alpha, Nürburgring 24h, Nürburgring Nordschleife FN, Silverstone 2024, Singapore GPK F1 2023,
and Suzuka 2026.

When a hosted model changes, copy the updated GLB into `site/` in the asset repository, commit and push it to `main`,
and wait for the asset Pages workflow to deploy before publishing the game repository branch. Keep each filename stable.
The asset site shares the `notparthyt.github.io` origin with the game, so the browser can fetch its models without a
cross-origin request. For models served from Git LFS, publish the source branch first, then the game branch so each
referenced media URL resolves to its pushed LFS object.
