<div align="center">
  <img src="docs/assets/comic-studio-mark.svg" width="48" height="48" alt="">
  <h1>Comic Studio</h1>
  <p><strong>Turn your artwork into stories.</strong></p>
  <p>A local-first comic editor for creating illustrated stories with your own artwork.</p>
  <p><img src="docs/assets/comic-studio-badges.svg" width="271" height="25" alt="Rust, JavaScript, Canvas 2D, and local-first storage"></p>
  <p><a href="#getting-started">Getting Started</a> · <a href="#features">Features</a> · <a href="https://github.com/ttp2410/comic-studio/releases">Releases</a></p>
</div>

![Comic Studio editor showing two pages of a sample comic, with the asset library and panel properties open](docs/assets/editor-preview.jpg)

## Getting Started

<table>
  <tr>
    <td width="50%">
      <strong>Download</strong>
      <p>Get a prebuilt release for Windows x64 or macOS with Apple Silicon.</p>
      <a href="https://github.com/ttp2410/comic-studio/releases/latest">View releases</a>
    </td>
    <td width="50%">
      <strong>Build from Source</strong>
      <p>Clone the repository and start the editor with <code>cargo run</code>.</p>
      <a href="#build-from-source">View commands</a>
    </td>
  </tr>
</table>

### Download

Get the ZIP for your platform from [GitHub Releases](https://github.com/ttp2410/comic-studio/releases/latest).

| Platform | Launcher |
| --- | --- |
| macOS with Apple Silicon | `Start Comic Studio.command` |
| Windows x64 | `Start Comic Studio.cmd` |

Extract the entire ZIP into a writable folder and open the launcher. If the browser does not open automatically, use the local address printed in the terminal.

For other platforms, build Comic Studio from source using the instructions below.

### Build from Source

Make sure you have [Git](https://git-scm.com/), [Rust](https://www.rust-lang.org/tools/install), and a modern web browser installed.

```sh
git clone https://github.com/ttp2410/comic-studio.git
cd comic-studio
cargo run
```

Open [**http://localhost:4173**](http://localhost:4173/) in your browser.

The first launch compiles the application. Keep the terminal running while using Comic Studio and press `Ctrl+C` to stop the server.

> On Windows, use the Rust MSVC toolchain and install Visual Studio Build Tools with the **Desktop development with C++** workload.

## Features

- **Flexible layouts** — Arrange and customize comic panels in portrait, square, or landscape formats.
- **Creative workspace** — Compose scenes using your own characters, backgrounds, and artwork.
- **Dialogue** — Add dialogue and bring your characters to life, with Vietnamese text support.
- **Multi-page editing** — Create anything from a single comic strip to an entire chapter.
- **Digital and print export** — Save PNG pages, a CBZ archive, or a PDF with a paper size, bleed, and safe margins.
- **Video export** — Trim clips, set page durations, and export MP4 with the clips’ audio. Combining pages into one MP4 requires FFmpeg.
- **Local-first** — Keep your projects, artwork, and exports on your own computer.

No accounts. No cloud storage required. Your stories stay yours.

## How It Works

Comic Studio combines a browser-based editing experience with a local Rust server.

The browser handles the interactive canvas, while Rust manages project persistence, source artwork, and exported files.

Everything is stored locally, so you can close the editor and pick up where you left off the next time you launch it.

## Local Storage

| Directory  | Description                                          |
| ---------- | ---------------------------------------------------- |
| `data/`    | Editable projects, source artwork, and local history |
| `data/…/<comic>/exports/` | Rendered pages and documents saved directly in each comic's export folder with timestamped filenames |

The `data/` directory is excluded from Git. Back it up to preserve both editable projects and their exports.

## Configuration

Comic Studio runs on port `4173` by default. To use a different port, set `PORT` before starting the app.

**macOS / Linux**

```sh
PORT=8080 cargo run
```

**Windows PowerShell**

```powershell
$env:PORT = "8080"
cargo run
```

### Access over a local network

Comic Studio can also be accessed from another device connected to the same local network.

**macOS / Linux**

```sh
COMIC_BIND_IP=192.168.1.50 cargo run
```

**Windows PowerShell**

```powershell
$env:COMIC_BIND_IP = "192.168.1.50"
cargo run
```

Replace the example IP with your host computer's LAN address, then open the address printed by the server on your other device.

> Comic Studio does not include authentication. Anyone who can reach the server can view and edit projects. Only use this feature on trusted networks.

## Development

`cargo run` reloads the browser after frontend edits and rebuilds the local server after Rust edits. Comic Studio waits for active editing and saves before refreshing.

Build an optimized release binary.

```sh
cargo build --release --locked
```

Run JavaScript tests.

```sh
node --test tests/studio.test.mjs
```

## Releases

Browse the [release history](https://github.com/ttp2410/comic-studio/releases) for new features, improvements, bug fixes, and prebuilt packages.

---

**Every story starts with a blank page.**

Make it yours.
