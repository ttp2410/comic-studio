# Comic Studio

Comic Studio is a local-first editor for creating comic pages and exporting them as PNG, PDF, or CBZ. A Rust server handles local files, and the editor runs in your browser using Canvas 2D.

## Run locally

Install Git and a stable Rust toolchain with Cargo. Use a modern web browser. On Windows, use the Rust MSVC toolchain and install Visual Studio Build Tools with **Desktop development with C++**.

1. Clone the repository and start the local server.

   ```sh
   git clone https://github.com/ttp2410/comic-studio.git
   cd comic-studio
   cargo run
   ```

2. When the server prints its address, open **[http://localhost:4173/](http://localhost:4173/)** in your browser. The default port is `4173`.

The first run compiles the application. Keep the terminal open while editing. Press **Ctrl+C** in that terminal to stop the server.

Comic Studio opens in English by default. Use the flag menu in the workspace or editor to switch to Vietnamese. The browser remembers your choice.

On macOS, you can also double-click **Mở Comic Studio.command** in Finder to build and open the editor.

FFmpeg and `cwebp` are optional and speed up image previews.

## Local files

| Directory | Contents |
| --- | --- |
| `data/` | Editable projects, source images, and local history |
| `exports/` | Rendered files, organized into a new folder for each export |

These directories are ignored by Git. Back up `data/` to keep an editable copy of your work.

<details>
<summary>Optional network settings</summary>

Set `PORT` before running `cargo run` to use a different port.

To access Comic Studio from another device on your local network, set `COMIC_BIND_IP` to this computer's LAN IPv4 address. Replace `192.168.1.50` in these examples with that address.

```sh
COMIC_BIND_IP=192.168.1.50 cargo run
```

```powershell
$env:COMIC_BIND_IP = "192.168.1.50"
cargo run
```

Open the LAN address printed by the server on the other device. Projects and exports are stored on the host computer.

Comic Studio has no sign-in. Anyone who can reach the LAN address can view and edit projects, so use a trusted network.

</details>

## Development checks

Build the release binary with `cargo build --release --locked`. To run the JavaScript tests, use Node.js:

```sh
node --test tests/studio.test.mjs
```
