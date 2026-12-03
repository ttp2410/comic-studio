# Comic Studio

Comic Studio is a local-first editor for creating comic pages and exporting them as PNG, PDF, or CBZ. A Rust server handles local files, and the editor runs in your browser using Canvas 2D.

## Download for macOS

The [Releases page](https://github.com/ttp2410/comic-studio/releases) provides a prebuilt ZIP for macOS on Apple Silicon. Extract it to a writable folder and double-click **Start Comic Studio.command**. The launcher opens the editor in your browser. Keep its Terminal window open while you work.

## Build from source

### Requirements

- A stable Rust toolchain with Cargo.
- A modern web browser.
- Git, if you are cloning the repository.

The editor runs without a Node.js installation. FFmpeg and `cwebp` are optional. Studio uses FFmpeg to resize previews of large PNG and JPEG files, and `cwebp` to compress those previews when available. Exports use the original images.

### Quick start

Clone the repository and start the local server:

```sh
git clone https://github.com/ttp2410/comic-studio.git
cd comic-studio
cargo run --release --locked
```

Open [Comic Studio](http://127.0.0.1:4173/) in your browser. The first run compiles the application. Keep the terminal open while editing, and press **Ctrl+C** in that terminal to stop the server.

On macOS, you can also double-click **Mở Comic Studio.command** in Finder to build and open the editor.

## Local files

| Directory | Contents |
| --- | --- |
| `data/` | Editable projects, source images, and local history |
| `exports/` | Rendered files, organized into a new folder for each export |

These directories are ignored by Git. Back up `data/` to keep an editable copy of your work.

If port 4173 is already in use, choose another port and open the corresponding localhost address:

```sh
PORT=4174 cargo run --release --locked
```

## Development checks

Build the release binary with `cargo build --release --locked`. To run the JavaScript tests, use Node.js:

```sh
node --test tests/studio.test.mjs
```
