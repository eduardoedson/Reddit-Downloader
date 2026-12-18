# Reddit Downloader

A Chrome extension that adds a download button to Reddit posts and comments, so you can save images, galleries, GIFs and videos (with sound) in one click.

## Features

- One-click download from posts on `www.reddit.com`, `old.reddit.com` and the other Reddit subdomains
- Reddit videos saved **with sound**: the video and audio tracks are combined locally (FFmpeg.wasm, no re-encoding)
- Galleries, images pasted inside text posts, crossposts and comment images/GIFs
- External hosts: RedGifs, Streamable, Imgur (`.gifv` → `.mp4`) and Giphy
- **Shift+click or right-click** the button to choose single files from a gallery
- **Right-click menu** on any Reddit page: "Download media from this post"
- **Keyboard shortcut** (`Alt+Shift+D` by default) for the post under the pointer
- **Bulk download** of every post loaded on the page, from the popup
- Settings (popup or extension options):
  - button on every post or only on posts with media; buttons on comments
  - original images or Reddit previews; best / medium / smallest video
  - file name template: `{author} {postId} {subreddit} {title} {n} {type} {date} {postDate}`
  - subfolder in Downloads, with `{subreddit}` and `{author}` (e.g. `Reddit/{subreddit}`)
  - galleries as one `.zip`, a `.json` with the post's metadata, "ask where to save"
  - history of downloaded posts (buttons marked as downloaded), error messages, debug log
- Messages in English, Brazilian Portuguese and European Portuguese

## Requirements

- Node.js 18+
- Google Chrome (or a Chromium-based browser with Manifest V3 and offscreen documents)

## Installation (developer mode)

```bash
npm install
npm run build
```

Then open `chrome://extensions`, enable **Developer mode**, click **Load unpacked** and select `dist/`.

## Development

```bash
npm run dev        # Vite watcher
npm run typecheck  # TypeScript
npm test           # Vitest (parser, DOM detection, naming, DASH, zip)
npm run build      # production build in dist/
```

## Project structure

```
src/
├── background/index.ts      # downloads, RedGifs/Streamable resolution, jobs, context menu, shortcut
├── content/                 # content script entry and styles
├── offscreen/               # video + audio mux and gallery zip, outside the page
├── popup/                   # settings, history, bulk download
└── modules/
    ├── reddit/
    │   ├── content.ts       # buttons, menus, downloads, bulk, messages
    │   ├── detect.ts        # posts, comments, IDs and action bars (new, old and shreddit layouts)
    │   ├── dom-media.ts     # media read from the page (fallback, comments)
    │   ├── parser.ts        # media read from the post JSON (pure, tested)
    │   ├── urls.ts          # host checks and URL normalization
    │   ├── dash.ts          # DASH manifest: renditions and audio
    │   ├── mux.ts           # FFmpeg.wasm mux
    │   └── naming.ts        # file name and folder templates, metadata
    └── shared/              # settings, history, i18n, toasts/menus, downloads, zip
public/_locales/             # en, pt_BR, pt_PT
tests/                       # Vitest suites
```

## Permissions

- `downloads`: save files
- `storage`: settings and download history
- `offscreen`: combine video/audio and build zip files off the page
- `contextMenus`: right-click entry
- Hosts: Reddit (`reddit.com`, `*.reddit.com`, `*.redd.it`), RedGifs and Streamable APIs, `i.imgur.com`, `*.giphy.com`

## Troubleshooting

- **No button appears:** reload the page. With "only posts with media" enabled, text posts have no button.
- **A download fails:** turn on "debug log" in the popup and check the page console (`[RDT]` lines).
- **"The extension was updated":** reload the Reddit tab after reloading the extension.

## Privacy

- No login required, no backend, no analytics
- Requests go only to Reddit and to the host of the media you download

## Legal

Use this extension for personal and lawful purposes only. You are responsible for complying with Reddit's terms and respecting creators' rights and copyright.
