# Sharing songs

Press **Share** (next to Export) in Tactus to get a link. Whoever opens it hears the song in their browser, played live by the same engine, and can see its notes, scenes and code. They don't need an account or the app.

## Two kinds of link

| | Song link | GitHub link |
| --- | --- | --- |
| Looks like | `…/play/#song=1.…` | `…/play/?repo=user/name` |
| Where the song is | Compressed inside the link | A public repository |
| Your own recordings | Left out, so they are silent | Included |
| After you change the song | Copy a new link | The same link plays the latest version |

The part of a link after `#` stays in the browser, so a song link doesn't send the song to any server. Anyone who has the link can open the song.

### GitHub links

Push the saved project folder to a public repository. The song can be at the top of the repository or in a folder. If there are several songs, the page asks which one to play, or the link can say.

| Setting | Meaning | Example |
| --- | --- | --- |
| `repo` | The repository | `repo=ann/my-song` |
| `ref` | A branch, tag or commit | `ref=v1` |
| `path` | The song's folder | `path=songs/My%20Song.tactus` |
| `embed` | A compact player for an `<iframe>` | `embed=1` |

A song can be up to 8 MB, each recording up to 10 MB, and all recordings together up to 40 MB. Recordings stored with Git LFS don't load.

The Share dialog also copies a "Listen on Tactus" badge for the song's README and the embed code. GitHub doesn't allow embeds in a README, so use the badge there.

## Opening a shared song in the app

On the player page, press **Open in Tactus** and copy the song link. In the app's home screen, press **Open link** and paste it. You get your own copy. The app reads the song out of the link and doesn't go online for it.

## Shared songs are data

Nothing in a song is ever run. [`src/share/safe.ts`](../src/share/safe.ts) checks every shared song before it loads: it limits sizes, clamps values to playable ranges, and only allows sounds from the factory pack or the song's own `samples` folder. When you add something to the song format, unknown fields pass through as plain data. Add a check there if the engine relies on a range.

## The player site

The player is `player/index.html` and `src/play/`, built separately from the desktop app.

```bash
npm run player         # run it locally
npm run build:player   # build it into dist-player/
```

The [Player workflow](../.github/workflows/player.yml) builds it on every change to `main` and publishes it to the `site` branch, which any static host can serve. The same build puts the rest of the website around it ([`scripts/build-site.mjs`](../scripts/build-site.mjs)): the landing page in [`site/`](../site), and this folder's language guide and privacy policy as pages. The address used in links is `PLAYER_URL` in [`src/brand.ts`](../src/brand.ts).
