# Track model delivery

GitHub Pages limits each published site to 1 GB. The CursorRacing game export is over that limit when every large track
GLB is copied into one site, so the Nürburgring and Shanghai models are served from the free, same-origin project site
at `https://notparthyt.github.io/cursorracing-assets/`. Their source files remain in `public/tracks/` in this repository
and are tracked with Git LFS.

The model mirror is the public repository [`notparthyt/cursorracing-assets`](https://github.com/notparthyt/cursorracing-assets).
Its Pages workflow checks out Git LFS content and publishes only the two GLBs plus a small index page. The game build
rewrites those two `metadata.mesh.url` values in the generated `out/tracks/*/track_data.json` files and removes their
copies from the game Pages artifact. Local development and the source track data continue to use the repository files.

When either model changes, copy the updated GLB into `site/` in the asset repository, commit and push it to `main`, and
wait for the asset Pages workflow to deploy before publishing the game repository branch. Keep the filename stable.
The asset site shares the `notparthyt.github.io` origin with the game, so the browser can fetch the models without a
cross-origin request.
