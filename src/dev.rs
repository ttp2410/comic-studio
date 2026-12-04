//! Development mode for `cargo run`. Release binaries continue to embed the UI.
use std::{
    env, fs,
    hash::{DefaultHasher, Hash, Hasher},
    io,
    net::{Ipv4Addr, TcpListener},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

use tokio::sync::watch;
use uuid::Uuid;

const WORKER: &str = "COMIC_DEV_WORKER";
const POLL: Duration = Duration::from_millis(400);

pub fn source_root() -> Option<&'static Path> {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    root.join("Cargo.toml").is_file().then_some(root)
}

fn stamp(paths: &[PathBuf]) -> u64 {
    let mut hasher = DefaultHasher::new();
    for path in paths {
        hash_path(path, &mut hasher);
    }
    hasher.finish()
}

fn hash_path(path: &Path, hasher: &mut DefaultHasher) {
    path.hash(hasher);
    let Ok(meta) = fs::symlink_metadata(path) else {
        return;
    };
    if meta.is_dir() {
        if let Ok(entries) = fs::read_dir(path) {
            let mut children: Vec<_> = entries.flatten().map(|entry| entry.path()).collect();
            children.sort_unstable();
            for child in children {
                hash_path(&child, hasher);
            }
        }
    } else {
        meta.len().hash(hasher);
        meta.modified().ok().hash(hasher);
    }
}

struct Worker {
    process: Child,
    executable_copy: Option<PathBuf>,
}

impl Worker {
    fn start(exe: &Path, port: u16, args: &[std::ffi::OsString], copy: bool) -> io::Result<Self> {
        let process = Command::new(exe)
            .args(args)
            .env(WORKER, "1")
            .env("PORT", port.to_string())
            .stdin(Stdio::piped())
            .spawn()?;
        Ok(Self {
            process,
            executable_copy: copy.then(|| exe.to_owned()),
        })
    }

    fn stop(&mut self) -> io::Result<()> {
        // EOF lets the worker finish serving active requests before releasing its port.
        drop(self.process.stdin.take());
        self.process.wait()?;
        if let Some(path) = self.executable_copy.take() {
            let _ = fs::remove_file(path);
        }
        Ok(())
    }
}

pub fn supervise(port: u16) -> io::Result<bool> {
    let Some(root) = source_root() else {
        return Ok(false);
    };
    if env::var_os(WORKER).is_some() {
        return Ok(false);
    }

    // Keep the same URL across worker restarts even if the caller used PORT=0.
    let port = if port == 0 {
        TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?
            .local_addr()?
            .port()
    } else {
        port
    };
    let args: Vec<_> = env::args_os().skip(1).collect();
    let restart_args: Vec<_> = args
        .iter()
        .filter(|arg| *arg != "--open")
        .cloned()
        .collect();
    let paths = [
        root.join("src"),
        root.join("Cargo.toml"),
        root.join("Cargo.lock"),
    ];
    let mut revision = stamp(&paths);
    let mut worker = Worker::start(&env::current_exe()?, port, &args, false)?;
    let target = root.join("target").join("comic-live");
    let name = format!("comic-studio{}", env::consts::EXE_SUFFIX);

    loop {
        thread::sleep(POLL);
        if let Some(status) = worker.process.try_wait()? {
            worker.stop()?;
            return if status.success() {
                Ok(true)
            } else {
                Err(io::Error::other(status.to_string()))
            };
        }
        if stamp(&paths) == revision {
            continue;
        }
        thread::sleep(Duration::from_millis(300));
        revision = stamp(&paths);
        println!("Comic Studio · Rust changed, building…");
        // Build away from the running executable so this also works on Windows.
        let cargo = env::var_os("CARGO").unwrap_or_else(|| "cargo".into());
        let build = Command::new(cargo)
            .current_dir(root)
            .args(["build", "--locked", "--target-dir"])
            .arg(&target)
            .status();
        match build {
            Ok(status) if status.success() => {}
            _ => {
                eprintln!("Comic Studio · Build failed. The last working server is still running.");
                continue;
            }
        }
        if stamp(&paths) != revision {
            continue;
        }
        let copies = target.join("workers");
        fs::create_dir_all(&copies)?;
        let exe = copies.join(format!("{}-{name}", Uuid::new_v4()));
        fs::copy(target.join("debug").join(&name), &exe)?;
        println!("Comic Studio · Restarting after active work finishes…");
        worker.stop()?;
        worker = match Worker::start(&exe, port, &restart_args, true) {
            Ok(worker) => worker,
            Err(error) => {
                let _ = fs::remove_file(exe);
                return Err(error);
            }
        };
    }
}

pub struct LiveReload {
    boot: Uuid,
    assets: PathBuf,
    busy_until: Mutex<Option<Instant>>,
    draining: AtomicBool,
}

impl LiveReload {
    pub fn new() -> Option<Self> {
        Some(Self {
            boot: Uuid::new_v4(),
            assets: source_root()?.join("public"),
            busy_until: Mutex::new(None),
            draining: AtomicBool::new(false),
        })
    }

    pub fn revision(&self, busy: bool) -> String {
        if busy {
            *self.busy_until.lock().unwrap() = Some(Instant::now() + Duration::from_secs(3));
        }
        format!(
            "{}-{:x}",
            self.boot,
            stamp(std::slice::from_ref(&self.assets))
        )
    }

    pub fn browser_busy(&self) -> bool {
        self.busy_until
            .lock()
            .unwrap()
            .is_some_and(|until| until > Instant::now())
    }

    pub fn start_draining(&self) {
        self.draining.store(true, Ordering::Relaxed);
    }

    pub fn is_draining(&self) -> bool {
        self.draining.load(Ordering::Relaxed)
    }
}

pub fn worker_shutdown() -> Option<watch::Receiver<bool>> {
    env::var_os(WORKER)?;
    let (closed, receiver) = watch::channel(false);
    thread::spawn(move || {
        let _ = io::copy(&mut io::stdin().lock(), &mut io::sink());
        let _ = closed.send(true);
    });
    Some(receiver)
}
