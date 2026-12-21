use std::{
    collections::{HashMap, HashSet},
    env,
    ffi::OsStr,
    io,
    io::{Read, Seek, SeekFrom},
    net::{Ipv4Addr, Ipv6Addr, SocketAddr},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::Arc,
    time::{Duration, Instant},
};

use axum::{
    Router,
    body::{Body, Bytes, to_bytes},
    extract::{ConnectInfo, Query, Request, State},
    http::{HeaderValue, Method, StatusCode, header},
    response::{IntoResponse, Response},
};
use chrono::{Local, Utc};
use futures_util::{StreamExt, stream};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::{Value, json};
use tokio::{
    fs,
    io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt},
    net::TcpListener,
    sync::{Mutex, RwLock, Semaphore},
    task::JoinSet,
};
use unicode_normalization::{UnicodeNormalization, char::is_combining_mark};
use uuid::Uuid;

#[cfg(debug_assertions)]
mod dev;
mod image_metadata;

const JSON_LIMIT: usize = 8 * 1024 * 1024;
const IMAGE_LIMIT: usize = 24 * 1024 * 1024;
const VIDEO_LIMIT: usize = 100 * 1024 * 1024;
const APP_CSP: &str = "default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'";
const ASSET_CSP: &str = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
const PNG: &[u8] = b"\x89PNG\r\n\x1a\n";

type Result<T> = std::result::Result<T, Failure>;

#[derive(Debug)]
struct Failure(StatusCode, String);

impl Failure {
    fn bad(message: &str) -> Self {
        Self(StatusCode::BAD_REQUEST, message.into())
    }
    fn missing() -> Self {
        Self(StatusCode::NOT_FOUND, "Không tìm thấy.".into())
    }
    fn conflict(message: &str) -> Self {
        Self(StatusCode::CONFLICT, message.into())
    }
    fn internal(error: impl std::fmt::Display) -> Self {
        eprintln!("{error}");
        Self(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Không thể hoàn tất thao tác trên ổ đĩa.".into(),
        )
    }
}

impl From<io::Error> for Failure {
    fn from(error: io::Error) -> Self {
        if error.kind() == io::ErrorKind::NotFound {
            Self::missing()
        } else {
            Self::internal(error)
        }
    }
}

impl IntoResponse for Failure {
    fn into_response(self) -> Response {
        reply(self.0, json!({"error": self.1}))
    }
}

fn reply(status: StatusCode, payload: Value) -> Response {
    (
        status,
        [(header::CACHE_CONTROL, "no-store")],
        axum::Json(payload),
    )
        .into_response()
}

fn ok(payload: Value) -> Response {
    reply(StatusCode::OK, payload)
}
fn created(payload: Value) -> Response {
    reply(StatusCode::CREATED, payload)
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Project {
    id: Uuid,
    title: String,
    pages: Vec<Value>,
    assets: Vec<Value>,
    updated_at: String,
    #[serde(default)]
    meta: Value,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    export_folder: Option<String>,
    #[serde(default)]
    trashed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    folder_id: Option<Uuid>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateProject {
    title: Option<String>,
    folder_id: Option<Uuid>,
    layout: Option<String>,
    size: Option<String>,
    chapter: Option<String>,
    #[serde(default)]
    use_folder_layout: bool,
    #[serde(default)]
    meta: Value,
}
#[derive(Deserialize)]
struct SaveProject {
    #[serde(rename = "updatedAt")]
    updated_at: Option<String>,
    #[serde(default)]
    meta: Value,
    title: Option<String>,
    pages: Vec<Value>,
    assets: Vec<Value>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Folder {
    id: Uuid,
    name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    parent_id: Option<Uuid>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    template: Option<FolderDefaults>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FolderDefaults {
    frame_defaults: Value,
    repeated_text: Value,
}

const FOLDER_BORDER_FIELDS: [&str; 4] = ["borderColor", "borderWidth", "borderStyle", "radius"];

fn keep_folder_borders(defaults: &mut Value) {
    if let Some(fields) = defaults.as_object_mut() {
        fields.retain(|key, _| FOLDER_BORDER_FIELDS.contains(&key.as_str()));
    }
}

struct Catalog {
    projects: HashMap<Uuid, PathBuf>,
    folders: HashMap<Uuid, (PathBuf, Folder)>,
}

struct Studio {
    data: PathBuf,
    authorities: Vec<String>,
    catalog: RwLock<Catalog>,
    writes: Mutex<()>,
    preview_slots: Semaphore,
    jobs: Mutex<HashMap<Uuid, Arc<Mutex<ExportJob>>>>,
    #[cfg(debug_assertions)]
    live: Option<dev::LiveReload>,
}

struct ExportJob {
    project: Uuid,
    count: usize,
    video: bool,
    join_video: bool,
    video_input_webm: bool,
    transcode: Option<PathBuf>,
    written: HashSet<usize>,
    staging: String,
    prefix: String,
    started: Instant,
    closed: bool,
}

async fn load<T: DeserializeOwned>(path: &Path) -> Result<T> {
    serde_json::from_slice(&fs::read(path).await?).map_err(Failure::internal)
}

async fn save(path: &Path, value: &impl Serialize) -> Result<()> {
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    let temp = path.with_file_name(format!(".{name}.{}.tmp", Uuid::new_v4()));
    let bytes = serde_json::to_vec_pretty(value).map_err(Failure::internal)?;
    let result = async {
        fs::write(&temp, bytes).await?;
        fs::rename(&temp, path).await
    }
    .await;
    if result.is_err() {
        let _ = fs::remove_file(temp).await;
    }
    Ok(result?)
}

fn title(input: Option<String>, fallback: &str) -> String {
    let text: String = input.unwrap_or_default().trim().chars().take(100).collect();
    if text.is_empty() {
        fallback.into()
    } else {
        text
    }
}

fn folder_name(text: &str, id: Uuid) -> String {
    let normalized: String = text
        .to_lowercase()
        .replace('đ', "d")
        .nfd()
        .filter(|&c| !is_combining_mark(c))
        .map(|c| if c.is_ascii_alphanumeric() { c } else { ' ' })
        .collect();
    let slug: String = normalized
        .split_whitespace()
        .collect::<Vec<_>>()
        .join("-")
        .chars()
        .take(65)
        .collect();
    let short = id.simple().to_string();
    let prefix = if slug.is_empty() {
        "comic"
    } else {
        slug.trim_end_matches('-')
    };
    format!("{prefix}-{}", &short[..8])
}

async fn project_directory(
    parent: &Path,
    name: &str,
    id: Uuid,
    current: Option<&Path>,
) -> io::Result<PathBuf> {
    let preferred = parent.join(folder_name(name, id));
    if current == Some(preferred.as_path()) || !fs::try_exists(&preferred).await? {
        return Ok(preferred);
    }
    let fallback = parent.join(format!("{}-{id}", folder_name(name, id)));
    if current == Some(fallback.as_path()) || !fs::try_exists(&fallback).await? {
        return Ok(fallback);
    }
    Err(io::Error::new(
        io::ErrorKind::AlreadyExists,
        format!("Comic folder already exists at {}", fallback.display()),
    ))
}

#[derive(Deserialize)]
struct ProjectDirectory {
    id: Uuid,
    title: String,
    #[serde(default, rename = "exportFolder")]
    export_folder: Option<String>,
}

async fn scan_projects(path: &Path, into: &mut HashMap<Uuid, PathBuf>) -> io::Result<()> {
    let mut entries = fs::read_dir(path).await?;
    let mut projects = Vec::new();
    while let Some(entry) = entries.next_entry().await? {
        if !entry.file_type().await?.is_dir() {
            continue;
        }
        let source = entry.path();
        if let Ok(metadata) = load::<ProjectDirectory>(&source.join("project.json")).await {
            projects.push((source, metadata));
        }
    }
    for (mut source, project) in projects {
        let legacy = source
            .file_name()
            .is_some_and(|name| Uuid::parse_str(&name.to_string_lossy()) == Ok(project.id));
        if legacy {
            let migration = async {
                let target = project_directory(path, &project.title, project.id, None).await?;
                fs::rename(&source, &target).await?;
                Ok::<_, io::Error>(target)
            }
            .await;
            match migration {
                Ok(target) => source = target,
                Err(error) => eprintln!(
                    "Could not rename comic folder {}: {error}",
                    source.display()
                ),
            }
        }
        into.insert(project.id, source);
    }
    Ok(())
}

async fn flatten_folders(root: &Path, catalog: &Catalog) -> io::Result<bool> {
    let mut nested: Vec<_> = catalog
        .folders
        .values()
        .filter(|(path, folder)| path.parent() != Some(root) || folder.parent_id.is_some())
        .collect();
    // Move the deepest directories first so every source path stays valid.
    nested.sort_by_key(|(path, _)| std::cmp::Reverse(path.components().count()));
    for (path, folder) in &nested {
        let mut names = vec![folder.name.as_str()];
        let mut seen = HashSet::from([folder.id]);
        let mut parent_id = folder.parent_id;
        while let Some(id) = parent_id.filter(|id| seen.insert(*id)) {
            let Some((_, parent)) = catalog.folders.get(&id) else {
                break;
            };
            names.push(&parent.name);
            parent_id = parent.parent_id;
        }
        names.reverse();
        let flat = Folder {
            id: folder.id,
            name: names.join(" · "),
            parent_id: None,
            template: folder.template.clone(),
        };
        let target = if path.parent() == Some(root) {
            path.to_path_buf()
        } else {
            let target = root.join(format!("{}-{}", folder_name(&flat.name, flat.id), flat.id));
            if target.try_exists()? {
                return Err(io::Error::new(
                    io::ErrorKind::AlreadyExists,
                    format!("Folder already exists at {}", target.display()),
                ));
            }
            fs::rename(path, &target).await?;
            target
        };
        // A failed write leaves the old parent ID in place for a retry on startup.
        save(&target.join("folder.json"), &flat)
            .await
            .map_err(|error| io::Error::other(error.1))?;
    }
    Ok(!nested.is_empty())
}

async fn catalog_at(root: &Path) -> io::Result<Catalog> {
    let folders_root = root.join("folders");
    fs::create_dir_all(&folders_root).await?;
    let catalog = scan_catalog(root, &folders_root).await?;
    if flatten_folders(&folders_root, &catalog).await? {
        return scan_catalog(root, &folders_root).await;
    }
    Ok(catalog)
}

async fn scan_catalog(root: &Path, folders_root: &Path) -> io::Result<Catalog> {
    let mut catalog = Catalog {
        projects: HashMap::new(),
        folders: HashMap::new(),
    };
    scan_projects(root, &mut catalog.projects).await?;
    let mut pending = vec![folders_root.to_path_buf()];
    while let Some(parent) = pending.pop() {
        let mut entries = fs::read_dir(parent).await?;
        while let Some(entry) = entries.next_entry().await? {
            let path = entry.path();
            if !entry.file_type().await?.is_dir() {
                continue;
            }
            if let Ok(folder) = load::<Folder>(&path.join("folder.json")).await {
                scan_projects(&path, &mut catalog.projects).await?;
                pending.push(path.clone());
                catalog.folders.insert(folder.id, (path, folder));
            }
        }
    }
    Ok(catalog)
}

async fn read_body(body: Body, limit: usize) -> Result<Bytes> {
    to_bytes(body, limit).await.map_err(|_| {
        Failure(
            StatusCode::PAYLOAD_TOO_LARGE,
            "Tệp quá lớn hoặc bị gián đoạn.".into(),
        )
    })
}

async fn decode<T: DeserializeOwned>(body: Body) -> Result<T> {
    serde_json::from_slice(&read_body(body, JSON_LIMIT).await?)
        .map_err(|_| Failure::bad("Dữ liệu gửi lên không hợp lệ."))
}

fn uuid(text: &str) -> Result<Uuid> {
    Uuid::parse_str(text).map_err(|_| Failure::missing())
}

fn encode(payload: impl Serialize) -> Result<Value> {
    serde_json::to_value(payload).map_err(Failure::internal)
}

fn file_response(bytes: impl Into<Body>, content_type: &'static str, asset: bool) -> Response {
    let (cache, csp) = if asset {
        ("private, max-age=31536000, immutable", ASSET_CSP)
    } else {
        ("no-cache", APP_CSP)
    };
    (
        [
            (header::CONTENT_TYPE, content_type),
            (header::CACHE_CONTROL, cache),
            (header::CONTENT_SECURITY_POLICY, csp),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        ],
        bytes.into(),
    )
        .into_response()
}

async fn static_file(path: &str) -> Option<Response> {
    #[cfg(debug_assertions)]
    if path == "/dev-reload.js" {
        let script = fs::read(dev::source_root()?.join("public/dev-reload.js"))
            .await
            .ok()?;
        return Some(file_response(
            script,
            "text/javascript; charset=utf-8",
            false,
        ));
    }
    let (bytes, kind): (&'static [u8], &str) = match path {
        "/" => (
            include_bytes!("../public/index.html"),
            "text/html; charset=utf-8",
        ),
        "/style.css" => (
            include_bytes!("../public/style.css"),
            "text/css; charset=utf-8",
        ),
        "/app.js" => (
            include_bytes!("../public/app.js"),
            "text/javascript; charset=utf-8",
        ),
        "/ids.js" => (
            include_bytes!("../public/ids.js"),
            "text/javascript; charset=utf-8",
        ),
        "/i18n.js" => (
            include_bytes!("../public/i18n.js"),
            "text/javascript; charset=utf-8",
        ),
        "/messages-en.js" => (
            include_bytes!("../public/messages-en.js"),
            "text/javascript; charset=utf-8",
        ),
        "/fonts/BeVietnamPro.ttf" => (
            include_bytes!("../public/fonts/BeVietnamPro.ttf"),
            "font/ttf",
        ),
        "/fonts/Roboto.ttf" => (include_bytes!("../public/fonts/Roboto.ttf"), "font/ttf"),
        "/fonts/PatrickHandSC.ttf" => (
            include_bytes!("../public/fonts/PatrickHandSC.ttf"),
            "font/ttf",
        ),
        "/fonts/Nunito.ttf" => (include_bytes!("../public/fonts/Nunito.ttf"), "font/ttf"),
        "/fonts/PatrickHand.ttf" => (
            include_bytes!("../public/fonts/PatrickHand.ttf"),
            "font/ttf",
        ),
        "/studio.js" => (
            include_bytes!("../public/studio.js"),
            "text/javascript; charset=utf-8",
        ),
        "/exports.js" => (
            include_bytes!("../public/exports.js"),
            "text/javascript; charset=utf-8",
        ),
        "/drawing.js" => (
            include_bytes!("../public/drawing.js"),
            "text/javascript; charset=utf-8",
        ),
        "/geometry.js" => (
            include_bytes!("../public/geometry.js"),
            "text/javascript; charset=utf-8",
        ),
        "/icons.js" => (
            include_bytes!("../public/icons.js"),
            "text/javascript; charset=utf-8",
        ),
        _ => return None,
    };
    #[cfg(debug_assertions)]
    if let Some(root) = dev::source_root() {
        let name = if path == "/" {
            "index.html"
        } else {
            path.trim_start_matches('/')
        };
        if let Ok(latest) = fs::read(root.join("public").join(name)).await {
            if path == "/" {
                let mut html = String::from_utf8_lossy(&latest).into_owned();
                let position = html.find("</head>").unwrap_or(html.len());
                html.insert_str(
                    position,
                    "<script type=\"module\" src=\"/dev-reload.js\"></script>\n",
                );
                return Some(file_response(html, kind, false));
            }
            return Some(file_response(latest, kind, false));
        }
    }
    Some(file_response(bytes, kind, false))
}

const CAN_OPEN_FOLDER: bool = cfg!(any(target_os = "macos", windows));

#[cfg(target_os = "macos")]
fn open_with_system(target: &OsStr) -> io::Result<()> {
    let status = Command::new("/usr/bin/open").arg(target).status()?;
    if status.success() {
        Ok(())
    } else {
        Err(io::Error::other("macOS could not open the target"))
    }
}

#[cfg(windows)]
fn open_with_system(target: &OsStr) -> io::Result<()> {
    use std::{os::windows::ffi::OsStrExt, ptr::null_mut};
    use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};

    let target: Vec<u16> = target.encode_wide().chain(std::iter::once(0)).collect();
    // The wide string is null-terminated and lives through the call. Let Windows
    // choose its default handler for either a folder or a localhost URL.
    let result = unsafe {
        ShellExecuteW(
            null_mut(),
            std::ptr::null(),
            target.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        )
    } as isize;
    if result > 32 {
        Ok(())
    } else {
        Err(io::Error::other(format!("ShellExecuteW error {result}")))
    }
}

#[cfg(not(any(target_os = "macos", windows)))]
fn open_with_system(_target: &OsStr) -> io::Result<()> {
    Err(io::Error::new(
        io::ErrorKind::Unsupported,
        "System launcher unavailable",
    ))
}

async fn open_folder(path: PathBuf) -> Result<Response> {
    if !CAN_OPEN_FOLDER {
        return Err(Failure::missing());
    }
    tokio::task::spawn_blocking(move || open_with_system(path.as_os_str()))
        .await
        .map_err(Failure::internal)??;
    Ok(ok(json!({})))
}

async fn list_projects(studio: &Studio) -> Result<Response> {
    let paths: Vec<_> = studio
        .catalog
        .read()
        .await
        .projects
        .values()
        .cloned()
        .collect();
    let mut projects = Vec::new();
    for path in paths {
        let project: Project = load(&path.join("project.json")).await?;
        projects.push(json!({
            "id": project.id, "title": project.title, "pages": project.pages.len(),
            "updatedAt": project.updated_at, "folderId": project.folder_id, "trashed": project.trashed,
            "completedPages": project.pages.iter().filter(|p|p.get("status").and_then(Value::as_str)==Some("done")).count(),
            "layout": project.pages.first().and_then(|page| page.get("layout")).and_then(Value::as_str).unwrap_or("classic")
        }));
    }
    projects.sort_by(|a, b| b["updatedAt"].as_str().cmp(&a["updatedAt"].as_str()));
    Ok(ok(json!(projects)))
}

async fn comic_folder_path(studio: &Studio, id: Option<Uuid>) -> Result<PathBuf> {
    let Some(id) = id else {
        return Ok(studio.data.clone());
    };
    studio
        .catalog
        .read()
        .await
        .folders
        .get(&id)
        .map(|(path, _)| path.clone())
        .ok_or_else(Failure::missing)
}

async fn create_project(studio: &Studio, body: Body) -> Result<Response> {
    let mut input: CreateProject = decode(body).await?;
    let _write_guard = studio.writes.lock().await;
    let id = Uuid::new_v4();
    let parent = comic_folder_path(studio, input.folder_id).await?;
    if input.use_folder_layout {
        let catalog = studio.catalog.read().await;
        let mut template = input
            .folder_id
            .and_then(|id| catalog.folders.get(&id))
            .and_then(|(_, folder)| folder.template.clone())
            .ok_or_else(|| Failure::bad("Thư mục này chưa có thiết lập chung."))?;
        keep_folder_borders(&mut template.frame_defaults);
        input.meta = json!({"frameDefaults": template.frame_defaults, "repeatedText": template.repeated_text});
    }
    let layout = input
        .layout
        .as_deref()
        .filter(|layout| {
            [
                "classic", "splash", "duo", "columns", "strips", "grid", "six", "left", "diagonal",
            ]
            .contains(layout)
        })
        .unwrap_or("classic");
    let name = title(input.title, "Truyện chưa đặt tên");
    let path_name = project_directory(&parent, &name, id, None).await?;
    let mut page = json!({
        "id":Uuid::new_v4(), "layout":layout, "panels":[], "items":[],
        "chapter":title(input.chapter, "")
    });
    if let Some(size) = input
        .size
        .filter(|size| ["classic", "story", "square", "landscape", "wide"].contains(&size.as_str()))
    {
        page["size"] = json!(size);
    }
    for key in [
        "borderColor",
        "borderWidth",
        "borderStyle",
        "radius",
        "spacing",
    ] {
        if let Some(value) = input.meta["frameDefaults"].get(key) {
            page[key] = value.clone();
        }
    }
    let project = Project {
        id,
        export_folder: Some(folder_name(&name, id)),
        trashed: false,
        title: name,
        folder_id: input.folder_id,
        updated_at: Utc::now().to_rfc3339(),
        pages: vec![page],
        assets: vec![],
        meta: if input.meta.is_object() {
            input.meta
        } else {
            json!({})
        },
    };
    fs::create_dir(&path_name).await?;
    fs::create_dir(path_name.join("assets")).await?;
    save(&path_name.join("project.json"), &project).await?;
    studio.catalog.write().await.projects.insert(id, path_name);
    Ok(created(encode(project)?))
}

async fn snapshot(path: &std::path::Path, project: &Project, force: bool) -> Result<()> {
    let folder = path.join("history");
    fs::create_dir_all(&folder).await?;
    let mut dir = fs::read_dir(&folder).await?;
    let mut latest = 0i64;
    while let Some(entry) = dir.next_entry().await? {
        if let Some(stem) = entry.path().file_stem().and_then(|s| s.to_str()) {
            latest = latest.max(stem.parse::<i64>().unwrap_or(0));
        }
    }
    let now = Utc::now().timestamp_millis();
    if force || now - latest > 300_000 {
        save(&folder.join(format!("{now}.json")), project).await?;
    }
    Ok(())
}

fn preview_tool(name: &str) -> Option<PathBuf> {
    let name = if cfg!(windows) {
        format!("{name}.exe")
    } else {
        name.to_owned()
    };
    // Finder-launched apps may not inherit the Homebrew paths from the shell.
    env::var_os("PATH")
        .into_iter()
        .flat_map(|path| env::split_paths(&path).collect::<Vec<_>>())
        .chain([
            PathBuf::from("/opt/homebrew/bin"),
            PathBuf::from("/usr/local/bin"),
        ])
        .map(|dir| dir.join(&name))
        .find(|path| path.is_file())
}

// APNG announces animation before the first image-data chunk.
fn is_animated_png(path: &Path) -> io::Result<bool> {
    let mut file = std::fs::File::open(path)?;
    let mut prefix = [0u8; 8];
    file.read_exact(&mut prefix)?;
    if prefix != PNG {
        return Err(io::Error::other("Invalid PNG signature"));
    }
    let mut chunk = [0u8; 8];
    loop {
        file.read_exact(&mut chunk)?;
        match &chunk[4..] {
            b"acTL" => return Ok(true),
            b"IDAT" | b"IEND" => return Ok(false),
            _ => {
                let size = u32::from_be_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]);
                file.seek(SeekFrom::Current(i64::from(size) + 4))?;
            }
        }
    }
}

fn render_asset_preview(source: &Path, target: &Path, size: u32) -> io::Result<()> {
    let ffmpeg = preview_tool("ffmpeg")
        .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "FFmpeg unavailable"))?;
    let filter = format!(
        "scale=w='min(iw,{size})':h='min(ih,{size})':force_original_aspect_ratio=decrease:flags=bicubic"
    );
    let demuxer = if source.extension().and_then(|ext| ext.to_str()) == Some("png") {
        if is_animated_png(source)? {
            return Err(io::Error::other("Keep animated PNG original"));
        }
        "png_pipe"
    } else {
        "jpeg_pipe"
    };
    let mut resize = Command::new(ffmpeg);
    resize
        .args([
            "-nostdin",
            "-hide_banner",
            "-loglevel",
            "error",
            "-threads",
            "1",
            "-filter_threads",
            "1",
            "-max_pixels",
            "100000000",
            "-protocol_whitelist",
            "file",
            "-f",
            demuxer,
            "-i",
        ])
        .arg(source)
        .args([
            "-frames:v",
            "1",
            "-vf",
            &filter,
            "-c:v",
            "png",
            "-threads",
            "1",
            "-compression_level",
            "2",
            "-update",
            "1",
            "-f",
            "image2",
        ])
        .arg(target);
    run_preview_tool(&mut resize)?;

    // Some FFmpeg builds lack libwebp. Use cwebp when available and keep PNG as a fallback.
    if let Some(cwebp) = preview_tool("cwebp") {
        let webp = target.with_extension("webp");
        if run_preview_tool(
            Command::new(cwebp)
                .args(["-quiet", "-q", "86", "-m", "2"])
                .arg(target)
                .arg("-o")
                .arg(&webp),
        )
        .is_ok()
            && std::fs::metadata(&webp)?.len() < std::fs::metadata(target)?.len()
        {
            let _ = std::fs::rename(&webp, target);
        }
        let _ = std::fs::remove_file(&webp);
    }
    Ok(())
}

fn run_preview_tool(command: &mut Command) -> io::Result<()> {
    let mut child = command
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    let deadline = Instant::now() + Duration::from_secs(15);
    loop {
        if let Some(status) = child.try_wait()? {
            return if status.success() {
                Ok(())
            } else {
                Err(io::Error::other("Could not create preview"))
            };
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            return Err(io::Error::new(io::ErrorKind::TimedOut, "Preview timed out"));
        }
        std::thread::sleep(Duration::from_millis(25));
    }
}

fn preview_response(bytes: Vec<u8>) -> Response {
    let content_type = if bytes.starts_with(PNG) {
        "image/png"
    } else {
        "image/webp"
    };
    file_response(bytes, content_type, true)
}

#[derive(Clone, Serialize, Deserialize)]
struct CharacterImage {
    id: Uuid,
    key: String,
    character: String,
    state: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    kind: Option<String>,
}

#[derive(Deserialize)]
struct CharacterLabels {
    character: String,
    state: String,
}

fn asset_key(key: &str) -> Result<(Uuid, &'static str)> {
    let (name, extension) = key.split_once('.').ok_or_else(Failure::missing)?;
    let id = if let Some((display, id)) = name.rsplit_once("--") {
        if display.is_empty()
            || display.len() > 110
            || !display
                .bytes()
                .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
        {
            return Err(Failure::missing());
        }
        uuid(id)?
    } else {
        uuid(name)?
    };
    let kind = match extension {
        "png" => "image/png",
        "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        _ => return Err(Failure::bad("Định dạng tệp không hỗ trợ.")),
    };
    Ok((id, kind))
}

async fn store_asset(file: &Path, body: Body) -> Result<()> {
    let bytes = read_body(body, IMAGE_LIMIT).await?;
    if bytes.is_empty() {
        return Err(Failure::bad("Ảnh trống."));
    }
    let temp = file.with_extension(format!("{}.tmp", Uuid::new_v4()));
    let result = async {
        let cleaned = image_metadata::cleaned_image(&bytes);
        fs::write(&temp, cleaned.as_deref().unwrap_or(&bytes)).await?;
        fs::hard_link(&temp, file).await
    }
    .await;
    let _ = fs::remove_file(&temp).await;
    match result {
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
            Err(Failure::conflict("Ảnh này đã được lưu."))
        }
        result => Ok(result?),
    }
}

async fn store_video(file: &Path, body: Body) -> Result<()> {
    let temp = file.with_extension(format!("{}.tmp", Uuid::new_v4()));
    let result = async {
        let mut output = fs::File::create_new(&temp).await?;
        let mut stream = body.into_data_stream();
        let mut size = 0;
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|_| Failure::bad("Tải video bị gián đoạn."))?;
            size += chunk.len();
            if size > VIDEO_LIMIT {
                return Err(Failure(
                    StatusCode::PAYLOAD_TOO_LARGE,
                    "Video tối đa 100 MB.".into(),
                ));
            }
            output.write_all(&chunk).await?;
        }
        if size == 0 {
            return Err(Failure::bad("Video trống."));
        }
        output.flush().await?;
        drop(output);
        fs::hard_link(&temp, file).await?;
        Ok(())
    }
    .await;
    let _ = fs::remove_file(temp).await;
    result
}

fn video_range(header: &HeaderValue, size: u64) -> Option<(u64, u64)> {
    let (start, end) = header
        .to_str()
        .ok()?
        .strip_prefix("bytes=")?
        .split_once('-')?;
    if size == 0 {
        return None;
    }
    if start.is_empty() {
        let suffix = end.parse::<u64>().ok()?;
        return (suffix > 0).then(|| (size.saturating_sub(suffix), size - 1));
    }
    let start = start.parse::<u64>().ok()?;
    let end = if end.is_empty() {
        size - 1
    } else {
        end.parse::<u64>().ok()?.min(size - 1)
    };
    (start <= end).then_some((start, end))
}

async fn video_response(
    path: &Path,
    kind: &'static str,
    range: Option<&HeaderValue>,
) -> Result<Response> {
    let mut file = fs::File::open(path).await?;
    let size = file.metadata().await?.len();
    let (status, start, length) = if let Some(range) = range {
        let Some((start, end)) = video_range(range, size) else {
            return Ok((
                StatusCode::RANGE_NOT_SATISFIABLE,
                [(header::CONTENT_RANGE, format!("bytes */{size}"))],
            )
                .into_response());
        };
        file.seek(SeekFrom::Start(start)).await?;
        (StatusCode::PARTIAL_CONTENT, start, end - start + 1)
    } else {
        (StatusCode::OK, 0, size)
    };
    let stream = stream::try_unfold((file, length), |(mut file, remaining)| async move {
        if remaining == 0 {
            return Ok::<_, io::Error>(None);
        }
        let mut bytes = vec![0; remaining.min(64 * 1024) as usize];
        file.read_exact(&mut bytes).await?;
        let remaining = remaining - bytes.len() as u64;
        Ok(Some((Bytes::from(bytes), (file, remaining))))
    });
    let mut response = file_response(Body::from_stream(stream), kind, true);
    *response.status_mut() = status;
    let headers = response.headers_mut();
    headers.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    headers.insert(header::CONTENT_LENGTH, HeaderValue::from(length));
    if status == StatusCode::PARTIAL_CONTENT {
        let end = start + length - 1;
        headers.insert(
            header::CONTENT_RANGE,
            format!("bytes {start}-{end}/{size}")
                .parse()
                .map_err(Failure::internal)?,
        );
    }
    Ok(response)
}

async fn character_images(library: &Path) -> Result<Vec<CharacterImage>> {
    match fs::read(library.join("library.json")).await {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(Failure::internal),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(error) => Err(error.into()),
    }
}

async fn link_asset(source: &Path, destination: &Path) -> Result<()> {
    match fs::hard_link(source, destination).await {
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => Ok(()),
        result => Ok(result?),
    }
}

async fn character_request(
    studio: &Studio,
    folder: Uuid,
    method: Method,
    rest: &[&str],
    uri: &axum::http::Uri,
    body: Body,
) -> Result<Response> {
    let _write_guard = if method != Method::GET {
        Some(studio.writes.lock().await)
    } else {
        None
    };
    let library = comic_folder_path(studio, Some(folder))
        .await?
        .join(".characters");
    let endpoint = format!("/api/folders/{folder}/characters");
    match (method, rest) {
        (Method::GET, []) => Ok(ok(encode(character_images(&library).await?)?)),
        (Method::GET, [key, variant @ ("thumb" | "preview")]) => {
            let size = if *variant == "thumb" { 240 } else { 1200 };
            asset_preview(studio, &endpoint, &library, key, size).await
        }
        (Method::GET, [key]) => {
            let (_, kind) = asset_key(key)?;
            Ok(file_response(
                fs::read(library.join("assets").join(key)).await?,
                kind,
                true,
            ))
        }
        (Method::PATCH, [key]) => {
            let (id, _) = asset_key(key)?;
            let input: Value = decode(body).await?;
            let state = title(input["state"].as_str().map(str::to_owned), "");
            if state.is_empty() {
                return Err(Failure::bad("Nhập tên ảnh."));
            }
            let mut images = character_images(&library).await?;
            let image = images
                .iter_mut()
                .find(|image| image.id == id && image.key == *key)
                .ok_or_else(Failure::missing)?;
            image.state = state;
            let image = image.clone();
            save(&library.join("library.json"), &images).await?;
            Ok(ok(encode(image)?))
        }
        (Method::PUT, [key]) => {
            let (id, kind) = asset_key(key)?;
            if !kind.starts_with("image/") {
                return Err(Failure::bad("Định dạng ảnh không hỗ trợ."));
            }
            let Query(labels) = Query::<CharacterLabels>::try_from_uri(uri)
                .map_err(|_| Failure::bad("Nhập tên nhân vật và trạng thái."))?;
            let character = title(Some(labels.character), "");
            let state = title(Some(labels.state), "");
            if character.is_empty() || state.is_empty() {
                return Err(Failure::bad("Nhập tên nhân vật và trạng thái."));
            }
            let mut images = character_images(&library).await?;
            if images.iter().any(|image| image.id == id) {
                return Err(Failure::conflict("Ảnh này đã được lưu."));
            }
            let image = CharacterImage {
                id,
                key: (*key).to_owned(),
                character,
                state,
                kind: Some("character".into()),
            };
            let assets = library.join("assets");
            fs::create_dir_all(&assets).await?;
            let target = assets.join(key);
            store_asset(&target, body).await?;
            images.push(image.clone());
            if let Err(error) = save(&library.join("library.json"), &images).await {
                let _ = fs::remove_file(target).await;
                return Err(error);
            }
            Ok(created(encode(image)?))
        }
        _ => Err(Failure::missing()),
    }
}

async fn asset_preview(
    studio: &Studio,
    endpoint: &str,
    path: &Path,
    key: &str,
    size: u32,
) -> Result<Response> {
    let (_, kind) = asset_key(key)?;
    let original = || {
        (
            StatusCode::TEMPORARY_REDIRECT,
            [
                (header::LOCATION, format!("{endpoint}/{key}")),
                (header::CACHE_CONTROL, "no-store".to_owned()),
            ],
        )
            .into_response()
    };
    // Leave animated GIF/WebP and vector SVG on their original decoding paths.
    if !matches!(kind, "image/png" | "image/jpeg") {
        return Ok(original());
    }
    let source = path.join("assets").join(key);
    fs::metadata(&source).await?;
    let cache = path.join(".previews");
    let target = cache.join(format!("{key}-{size}-v2.preview"));
    if let Ok(bytes) = fs::read(&target).await {
        return Ok(preview_response(bytes));
    }

    let _permit = studio
        .preview_slots
        .acquire()
        .await
        .map_err(Failure::internal)?;
    if let Ok(bytes) = fs::read(&target).await {
        return Ok(preview_response(bytes));
    }
    if fs::create_dir_all(&cache).await.is_err() {
        return Ok(original());
    }
    let temp = cache.join(format!("{}.png", Uuid::new_v4()));
    let work_file = temp.clone();
    if !matches!(
        tokio::task::spawn_blocking(move || render_asset_preview(&source, &work_file, size)).await,
        Ok(Ok(()))
    ) {
        let _ = fs::remove_file(&temp).await;
        return Ok(original());
    }
    let result = fs::read(&temp).await;
    if result.is_ok() {
        let _ = fs::rename(&temp, &target).await;
    }
    let _ = fs::remove_file(&temp).await;
    Ok(match result {
        Ok(bytes) => preview_response(bytes),
        Err(_) => original(),
    })
}

async fn save_project_at(
    studio: &Studio,
    current: &Path,
    target: &Path,
    project: &Project,
) -> Result<()> {
    if current == target {
        return save(&current.join("project.json"), project).await;
    }
    let mut catalog = studio.catalog.write().await;
    fs::rename(current, target).await?;
    if let Err(error) = save(&target.join("project.json"), project).await {
        if let Err(rollback) = fs::rename(target, current).await {
            catalog.projects.insert(project.id, target.to_path_buf());
            return Err(Failure::internal(rollback));
        }
        return Err(error);
    }
    catalog.projects.insert(project.id, target.to_path_buf());
    Ok(())
}

async fn project_request(
    studio: &Studio,
    id: Uuid,
    method: Method,
    rest: &[&str],
    range: Option<&HeaderValue>,
    body: Body,
) -> Result<Response> {
    let _write_guard = if method != Method::GET {
        Some(studio.writes.lock().await)
    } else {
        None
    };
    let path = studio
        .catalog
        .read()
        .await
        .projects
        .get(&id)
        .cloned()
        .ok_or_else(Failure::missing)?;
    let file = path.join("project.json");
    match (method, rest) {
        (Method::POST, ["manage"]) => {
            let input: Value = decode(body).await?;
            let mut project: Project = load(&file).await?;
            if input["updatedAt"].as_str() != Some(project.updated_at.as_str()) {
                return Err(Failure::conflict(
                    "Dự án đã thay đổi. Tải lại dashboard rồi thử lại.",
                ));
            }
            let mut target = path.clone();
            match input["action"].as_str() {
                Some("trash") => project.trashed = true,
                Some("restore") => project.trashed = false,
                Some("rename") => {
                    let name = input["title"].as_str().unwrap_or("").trim();
                    if name.is_empty() {
                        return Err(Failure::bad("Nhập tên truyện."));
                    }
                    let parent = path.parent().ok_or_else(Failure::missing)?;
                    project.title = title(Some(name.to_owned()), "Truyện chưa đặt tên");
                    target = project_directory(parent, &project.title, id, Some(&path)).await?;
                }
                Some("move") => {
                    let folder = input["folderId"].as_str().map(uuid).transpose()?;
                    let parent = comic_folder_path(studio, folder).await?;
                    target = project_directory(&parent, &project.title, id, Some(&path)).await?;
                    project.folder_id = folder;
                }
                _ => return Err(Failure::bad("Thao tác không hợp lệ.")),
            }
            project.updated_at = Utc::now().to_rfc3339();
            save_project_at(studio, &path, &target, &project).await?;
            Ok(ok(json!({})))
        }
        (Method::GET, []) => {
            let project: Project = load(&file).await?;
            if project.trashed {
                return Err(Failure::bad(
                    "Truyện đang ở thùng rác. Khôi phục từ dashboard để mở lại.",
                ));
            }
            Ok(ok(encode(project)?))
        }
        (Method::GET, ["cover"]) => {
            let project: Project = load(&file).await?;
            let page = project.pages.first().ok_or_else(Failure::missing)?;
            let ids: HashSet<_> = page["items"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|item| item["type"] == "image" && item["hidden"] != true)
                .filter_map(|item| item["asset"].as_str())
                .collect();
            let assets: Vec<_> = project
                .assets
                .iter()
                .filter(|asset| asset["id"].as_str().is_some_and(|id| ids.contains(id)))
                .collect();
            Ok(ok(json!({
                "page": page,
                "assets": assets,
                "repeatedText": project.meta["repeatedText"]
            })))
        }
        (Method::PUT, []) => {
            let input: SaveProject = decode(body).await?;
            if input.pages.is_empty()
                || input.pages.len() > 200
                || input.pages.iter().any(|page| {
                    page.get("items").and_then(Value::as_array).is_none()
                        || page
                            .get("id")
                            .and_then(Value::as_str)
                            .and_then(|s| Uuid::parse_str(s).ok())
                            .is_none()
                })
            {
                return Err(Failure::bad("Dự án cần có từ 1 đến 200 trang hợp lệ."));
            }
            let mut project: Project = load(&file).await?;
            if input
                .updated_at
                .as_ref()
                .is_some_and(|version| version != &project.updated_at)
            {
                return Err(Failure::conflict(
                    "Dự án đã được lưu ở tab khác. Bản nháp đang được giữ trên trình duyệt; mở lại dự án trước khi khôi phục.",
                ));
            }
            if project.export_folder.is_none() {
                project.export_folder = Some(folder_name(&project.title, id));
            }
            snapshot(&path, &project, false).await?;
            project.meta = input.meta;
            let name = title(input.title, "Truyện chưa đặt tên");
            let target = if name != project.title {
                let parent = path.parent().ok_or_else(Failure::missing)?;
                project_directory(parent, &name, id, Some(&path)).await?
            } else {
                path.clone()
            };
            project.title = name;
            project.assets = input.assets;
            project.pages = input.pages;
            project.updated_at = Utc::now().to_rfc3339();
            save_project_at(studio, &path, &target, &project).await?;
            Ok(ok(json!({"updatedAt":project.updated_at})))
        }
        (Method::GET, ["history"]) => {
            let mut versions = Vec::new();
            if let Ok(mut dir) = fs::read_dir(path.join("history")).await {
                while let Some(entry) = dir.next_entry().await? {
                    if let Some(name) = entry.file_name().to_str() {
                        if name.ends_with(".json") {
                            versions.push(name.to_string());
                        }
                    }
                }
            }
            versions.sort();
            versions.reverse();
            Ok(ok(json!(versions)))
        }
        (Method::POST, ["history"]) => {
            snapshot(&path, &load::<Project>(&file).await?, true).await?;
            Ok(ok(json!({})))
        }
        (Method::GET, ["history", version]) => {
            let stem = version.strip_suffix(".json").ok_or_else(Failure::missing)?;
            stem.parse::<i64>().map_err(|_| Failure::missing())?;
            Ok(ok(encode(
                load::<Project>(&path.join("history").join(version)).await?,
            )?))
        }
        (Method::POST, ["finder"]) => open_folder(path).await,
        (Method::POST, ["share-character"]) => {
            let input: Value = decode(body).await?;
            let character = input["character"].as_str().ok_or_else(Failure::missing)?;
            let project: Project = load(&file).await?;
            let folder = project.folder_id.ok_or_else(Failure::missing)?;
            let library = comic_folder_path(studio, Some(folder))
                .await?
                .join(".characters");
            let mut images = character_images(&library).await?;
            let mut added = 0;
            for asset in project
                .assets
                .iter()
                .filter(|asset| asset["character"] == character)
            {
                let image: CharacterImage =
                    serde_json::from_value(asset.clone()).map_err(Failure::internal)?;
                let (_, kind) = asset_key(&image.key)?;
                if !kind.starts_with("image/") || images.iter().any(|entry| entry.id == image.id) {
                    continue;
                }
                let assets = library.join("assets");
                fs::create_dir_all(&assets).await?;
                link_asset(
                    &path.join("assets").join(&image.key),
                    &assets.join(&image.key),
                )
                .await?;
                images.push(image);
                added += 1;
            }
            if added > 0 {
                save(&library.join("library.json"), &images).await?;
            }
            Ok(ok(json!({"added": added, "images": images})))
        }
        (Method::POST, ["use-character-image", image_id]) => {
            let image_id = uuid(image_id)?;
            let project: Project = load(&file).await?;
            let folder = project.folder_id.ok_or_else(Failure::missing)?;
            let library = comic_folder_path(studio, Some(folder))
                .await?
                .join(".characters");
            let image = character_images(&library)
                .await?
                .into_iter()
                .find(|image| image.id == image_id)
                .ok_or_else(Failure::missing)?;
            asset_key(&image.key)?;
            link_asset(
                &library.join("assets").join(&image.key),
                &path.join("assets").join(&image.key),
            )
            .await?;
            Ok(ok(encode(image)?))
        }
        (Method::GET, ["assets", key, variant @ ("thumb" | "preview")]) => {
            let size = if *variant == "thumb" { 240 } else { 1200 };
            asset_preview(
                studio,
                &format!("/api/projects/{id}/assets"),
                &path,
                key,
                size,
            )
            .await
        }
        (method @ (Method::GET | Method::PUT), ["assets", key]) => {
            let (_, kind) = asset_key(key)?;
            let file = path.join("assets").join(key);
            if kind.starts_with("video/") {
                if method == Method::GET {
                    return video_response(&file, kind, range).await;
                }
                store_video(&file, body).await?;
                return Ok(created(json!({"key":key})));
            }
            if method == Method::GET {
                return Ok(file_response(fs::read(file).await?, kind, true));
            }
            store_asset(&file, body).await?;
            Ok(created(json!({"key":key})))
        }
        (Method::GET, ["exports"]) => Ok(ok(json!({"folder": path.join("exports")}))),
        (Method::POST, ["exports"]) => begin_export(studio, id, &path, body).await,
        (Method::POST, ["exports", "finder"]) => open_folder(path.join("exports")).await,
        (method, ["exports", token, tail @ ..]) => {
            export_request(studio, id, &path, uuid(token)?, method, tail, body).await
        }
        _ => Err(Failure::missing()),
    }
}

async fn migrate_legacy_exports(root: &Path, catalog: &Catalog) -> io::Result<()> {
    for path in catalog.projects.values() {
        let destination = path.join("exports");
        let mut entries = fs::read_dir(path).await?;
        while let Some(entry) = entries.next_entry().await? {
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if entry.file_type().await?.is_file()
                && name.split_at_checked(22).is_some_and(|(prefix, filename)| {
                    valid_export_prefix(prefix)
                        && filename
                            .strip_prefix('-')
                            .is_some_and(valid_export_filename)
                })
            {
                move_export_file(&entry.path(), &destination.join(name.as_ref())).await?;
            }
        }
        migrate_export_sessions(&destination, &destination).await?;
    }
    if !fs::try_exists(root).await? {
        return Ok(());
    }
    let mut destinations = HashMap::new();
    for path in catalog.projects.values() {
        let Ok(project) = load::<ProjectDirectory>(&path.join("project.json")).await else {
            continue;
        };
        let name = project
            .export_folder
            .filter(|name| {
                !name.is_empty() && name.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
            })
            .unwrap_or_else(|| folder_name(&project.title, project.id));
        destinations
            .entry(name)
            .and_modify(|entry| *entry = None)
            .or_insert_with(|| Some(path.join("exports")));
    }
    let mut parents = Vec::new();
    let mut folders = fs::read_dir(root).await?;
    while let Some(folder) = folders.next_entry().await? {
        if folder.file_type().await?.is_dir() {
            parents.push(folder.path());
        }
    }
    drop(folders);
    for source in parents {
        if let Some(destination) = legacy_export_destination(&source, &destinations) {
            migrate_export_sessions(&source, destination).await?;
            continue;
        }
        let mut children = fs::read_dir(&source).await?;
        while let Some(child) = children.next_entry().await? {
            if child.file_type().await?.is_dir()
                && let Some(destination) = legacy_export_destination(&child.path(), &destinations)
            {
                migrate_export_sessions(&child.path(), destination).await?;
            }
        }
        drop(children);
        remove_empty_export_dir(&source).await;
    }
    remove_empty_export_dir(root).await;
    Ok(())
}

fn legacy_export_destination<'a>(
    path: &Path,
    destinations: &'a HashMap<String, Option<PathBuf>>,
) -> Option<&'a Path> {
    destinations.get(path.file_name()?.to_str()?)?.as_deref()
}

async fn remove_empty_export_dir(path: &Path) {
    if let Ok(mut entries) = fs::read_dir(path).await {
        while let Ok(Some(entry)) = entries.next_entry().await {
            if entry.file_name() != ".DS_Store" {
                return;
            }
        }
    }
    let _ = fs::remove_file(path.join(".DS_Store")).await;
    let _ = fs::remove_dir(path).await;
}

fn valid_export_filename(name: &str) -> bool {
    matches!(name, "truyen.pdf" | "truyen.cbz" | "truyen.mp4")
        || name
            .strip_prefix("trang-")
            .and_then(|number| {
                number
                    .strip_suffix(".png")
                    .or_else(|| number.strip_suffix(".mp4"))
            })
            .is_some_and(|number| number.len() == 3 && number.bytes().all(|c| c.is_ascii_digit()))
}

fn valid_export_prefix(name: &str) -> bool {
    name.rsplit_once('-').is_some_and(|(stamp, suffix)| {
        suffix.len() == 6
            && suffix.bytes().all(|c| c.is_ascii_hexdigit())
            && chrono::NaiveDateTime::parse_from_str(stamp, "%Y%m%d-%H%M%S").is_ok()
    })
}

async fn move_export_file(original: &Path, target: &Path) -> io::Result<()> {
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).await?;
    }
    match fs::hard_link(original, target).await {
        Ok(()) => fs::remove_file(original).await?,
        Err(error) => eprintln!("Could not move export {}: {error}", original.display()),
    }
    Ok(())
}

async fn export_files(directory: &Path) -> io::Result<Vec<String>> {
    let mut entries = fs::read_dir(directory).await?;
    let mut files = Vec::new();
    while let Some(entry) = entries.next_entry().await? {
        if entry.file_type().await?.is_file()
            && let Ok(name) = entry.file_name().into_string()
            && valid_export_filename(&name)
        {
            files.push(name);
        }
    }
    files.sort();
    Ok(files)
}

async fn migrate_export_sessions(source: &Path, destination: &Path) -> io::Result<()> {
    if !fs::try_exists(source).await? {
        return Ok(());
    }
    let mut entries = fs::read_dir(source).await?;
    while let Some(entry) = entries.next_entry().await? {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if !valid_export_prefix(&name) || !entry.file_type().await?.is_dir() {
            continue;
        }
        let session = entry.path();
        for file in export_files(&session).await? {
            let target = destination.join(format!("{name}-{file}"));
            move_export_file(&session.join(file), &target).await?;
        }
        remove_empty_export_dir(&session).await;
    }
    drop(entries);
    if source != destination {
        remove_empty_export_dir(source).await;
    }
    Ok(())
}

async fn publish_exports(staging: &Path, destination: &Path, prefix: &str) -> Result<Vec<String>> {
    let files = export_files(staging).await?;
    fs::create_dir_all(destination).await?;
    let mut written = Vec::with_capacity(files.len());
    for file in files {
        let name = format!("{prefix}-{file}");
        if let Err(error) = fs::hard_link(staging.join(file), destination.join(&name)).await {
            for created in written {
                let _ = fs::remove_file(destination.join(created)).await;
            }
            return Err(error.into());
        }
        written.push(name);
    }
    if let Err(error) = fs::remove_dir_all(staging).await {
        eprintln!(
            "Could not remove export staging folder {}: {error}",
            staging.display()
        );
    }
    Ok(written)
}

async fn begin_export(studio: &Studio, id: Uuid, path: &Path, body: Body) -> Result<Response> {
    let input: Value = decode(body).await?;
    let count = input["count"]
        .as_u64()
        .filter(|n| (1..=200).contains(n))
        .ok_or_else(|| Failure::bad("Số trang xuất không hợp lệ."))? as usize;
    let token = Uuid::new_v4();
    let join_video = input["format"] == "mp4-joined";
    let video = join_video || input["format"] == "mp4";
    let video_input_webm = input["transcode"] == true;
    let transcode = if video && (video_input_webm || join_video) {
        let message = if join_video {
            "Cần FFmpeg để ghép các trang thành MP4."
        } else {
            "Cần FFmpeg để xuất MP4 trên trình duyệt này."
        };
        Some(preview_tool("ffmpeg").ok_or_else(|| Failure::bad(message))?)
    } else {
        None
    };
    let stamp = Local::now().format("%Y%m%d-%H%M%S");
    let job = ExportJob {
        project: id,
        count,
        video,
        join_video,
        video_input_webm,
        transcode,
        written: HashSet::new(),
        staging: format!(".export-{token}"),
        prefix: format!("{stamp}-{}", &token.simple().to_string()[..6]),
        started: Instant::now(),
        closed: false,
    };
    let mut jobs = studio.jobs.lock().await;
    #[cfg(debug_assertions)]
    if studio
        .live
        .as_ref()
        .is_some_and(dev::LiveReload::is_draining)
    {
        return Err(Failure(
            StatusCode::SERVICE_UNAVAILABLE,
            "Máy chủ đang cập nhật. Thử lại sau giây lát.".into(),
        ));
    }
    let staging = path.join(&job.staging);
    if join_video {
        fs::create_dir_all(staging.join("parts")).await?;
    } else {
        fs::create_dir(staging).await?;
    }
    let catalog = studio.catalog.read().await;
    jobs.retain(|_, entry| {
        if let Ok(entry) = entry.try_lock() {
            if entry.started.elapsed() > Duration::from_secs(1800) {
                if let Some(path) = catalog.projects.get(&entry.project) {
                    let staging = path.join(&entry.staging);
                    tokio::spawn(async move {
                        let _ = fs::remove_dir_all(staging).await;
                    });
                }
                return false;
            }
        }
        true
    });
    jobs.insert(token, Arc::new(Mutex::new(job)));
    Ok(created(json!({"token":token})))
}

async fn store_export_video(
    file: PathBuf,
    body: Body,
    ffmpeg: Option<&Path>,
    webm: bool,
) -> Result<()> {
    let Some(ffmpeg) = ffmpeg else {
        return store_video(&file, body).await;
    };
    let source = file.with_extension("recording");
    store_video(&source, body).await?;
    let input = source.clone();
    let output = file.clone();
    let command = ffmpeg.to_owned();
    let encoded = tokio::task::spawn_blocking(move || {
        Command::new(command)
            .args([
                "-nostdin",
                "-loglevel",
                "error",
                "-y",
                "-protocol_whitelist",
                "file",
                "-f",
                if webm { "matroska" } else { "mov" },
                "-i",
            ])
            .arg(input)
            .args([
                "-map",
                "0:v:0",
                "-map",
                "0:a:0?",
                "-r",
                "30",
                "-c:v",
                "libx264",
                "-preset",
                "fast",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
                "-b:a",
                "160k",
                "-ar",
                "48000",
                "-ac",
                "2",
                "-movflags",
                "+faststart",
            ])
            .arg(output)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
    })
    .await;
    let _ = fs::remove_file(source).await;
    if matches!(encoded, Ok(Ok(status)) if status.success()) {
        Ok(())
    } else {
        let _ = fs::remove_file(file).await;
        Err(Failure::bad("FFmpeg không tạo được tệp MP4."))
    }
}

async fn combine_export_video(staging: &Path, count: usize, ffmpeg: &Path) -> Result<()> {
    let parts = staging.join("parts");
    let list: String = (1..=count)
        .map(|index| format!("file trang-{index:03}.mp4\n"))
        .collect();
    fs::write(parts.join("pages.ffconcat"), list).await?;
    let command = ffmpeg.to_owned();
    let encoded = tokio::task::spawn_blocking(move || {
        Command::new(command)
            .current_dir(parts)
            .args([
                "-nostdin",
                "-loglevel",
                "error",
                "-y",
                "-protocol_whitelist",
                "file",
                "-f",
                "concat",
                "-safe",
                "1",
                "-i",
                "pages.ffconcat",
                "-c",
                "copy",
                "-movflags",
                "+faststart",
                "../truyen.mp4",
            ])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
    })
    .await;
    if matches!(encoded, Ok(Ok(status)) if status.success()) {
        Ok(())
    } else {
        let _ = fs::remove_file(staging.join("truyen.mp4")).await;
        Err(Failure::bad("Không thể ghép các trang thành MP4."))
    }
}

async fn export_request(
    studio: &Studio,
    id: Uuid,
    project_path: &Path,
    token: Uuid,
    method: Method,
    rest: &[&str],
    body: Body,
) -> Result<Response> {
    let job = studio
        .jobs
        .lock()
        .await
        .get(&token)
        .cloned()
        .ok_or_else(Failure::missing)?;
    let mut job = job.lock().await;
    if job.closed || job.project != id {
        return Err(Failure::missing());
    }
    let staging = project_path.join(&job.staging);
    match (method, rest) {
        (Method::PUT, ["document", name]) => {
            let valid = !job.video && matches!(*name, "truyen.pdf" | "truyen.cbz");
            if !valid {
                return Err(Failure::missing());
            }
            let bytes = read_body(body, 256 * 1024 * 1024).await?;
            fs::write(staging.join(name), bytes).await?;
            Ok(ok(json!({})))
        }
        (Method::PUT, [index]) => {
            let index: usize = index
                .parse()
                .ok()
                .filter(|i| (1..=job.count).contains(i))
                .ok_or_else(|| Failure::bad("Số thứ tự trang không hợp lệ."))?;
            if job.written.contains(&index) {
                return Err(Failure::conflict("Trang này đã được gửi."));
            }
            if job.video {
                let directory = if job.join_video {
                    staging.join("parts")
                } else {
                    staging.clone()
                };
                let file = directory.join(format!("trang-{index:03}.mp4"));
                store_export_video(file, body, job.transcode.as_deref(), job.video_input_webm)
                    .await?;
            } else {
                let bytes = read_body(body, IMAGE_LIMIT).await?;
                if !bytes.starts_with(PNG) {
                    return Err(Failure::bad("Trang xuất phải là ảnh PNG."));
                }
                fs::write(staging.join(format!("trang-{index:03}.png")), bytes).await?;
            }
            job.written.insert(index);
            Ok(ok(json!({"index":index})))
        }
        (Method::POST, []) => {
            if job.written.len() != job.count {
                return Err(Failure::conflict("Chưa ghi đủ trang."));
            }
            if job.join_video
                && let Some(ffmpeg) = &job.transcode
            {
                combine_export_video(&staging, job.count, ffmpeg).await?;
            }
            let output = project_path.join("exports");
            let files = publish_exports(&staging, &output, &job.prefix).await?;
            job.closed = true;
            studio.jobs.lock().await.remove(&token);
            Ok(ok(json!({
                "folder": output, "files": files, "count": job.count, "finder": CAN_OPEN_FOLDER
            })))
        }
        (Method::DELETE, []) => {
            fs::remove_dir_all(&staging).await?;
            job.closed = true;
            studio.jobs.lock().await.remove(&token);
            Ok(ok(json!({})))
        }
        _ => Err(Failure::missing()),
    }
}

async fn route(
    State(studio): State<Arc<Studio>>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    request: Request,
) -> Result<Response> {
    let host = request
        .headers()
        .get(header::HOST)
        .and_then(|value| value.to_str().ok())
        .filter(|host| studio.authorities.iter().any(|allowed| allowed == host));
    let Some(host) = host else {
        return Err(Failure(
            StatusCode::FORBIDDEN,
            "Địa chỉ truy cập Comic Studio không được phép.".into(),
        ));
    };
    let can_open_folder = CAN_OPEN_FOLDER && peer.ip().is_loopback();
    if request.method() != Method::GET {
        let origin = request.headers().get(header::ORIGIN);
        if request
            .headers()
            .get("x-comic-studio")
            .is_none_or(|value| value != "1")
            || origin.is_some_and(|value| {
                value
                    .to_str()
                    .ok()
                    .and_then(|value| value.strip_prefix("http://"))
                    != Some(host)
            })
            || (!can_open_folder && request.uri().path().ends_with("/finder"))
        {
            return Err(Failure(
                StatusCode::FORBIDDEN,
                "Yêu cầu không được phép.".into(),
            ));
        }
    }
    let (parts, body) = request.into_parts();
    let path = parts.uri.path();
    if parts.method == Method::GET {
        if let Some(file) = static_file(path).await {
            return Ok(file);
        }
    }
    let path: Vec<_> = path.trim_start_matches('/').split('/').collect();
    match (parts.method, path.as_slice()) {
        (Method::GET, ["api", "runtime"]) => {
            #[cfg(debug_assertions)]
            let live_reload = studio.live.is_some();
            #[cfg(not(debug_assertions))]
            let live_reload = false;
            Ok(ok(json!({
                "engine":"rust","version":env!("CARGO_PKG_VERSION"),
                "canOpenFolder":can_open_folder,"liveReload":live_reload,
            })))
        }
        #[cfg(debug_assertions)]
        (Method::POST, ["api", "dev-revision"]) => {
            let live = studio.live.as_ref().ok_or_else(Failure::missing)?;
            let input: Value = decode(body).await?;
            Ok(ok(
                json!({"revision":live.revision(input["busy"].as_bool() == Some(true))}),
            ))
        }
        (Method::GET, ["api", "projects"]) => list_projects(&studio).await,
        (Method::POST, ["api", "projects"]) => create_project(&studio, body).await,
        (method, ["api", "projects", id, rest @ ..]) => {
            project_request(
                &studio,
                uuid(id)?,
                method,
                rest,
                parts.headers.get(header::RANGE),
                body,
            )
            .await
        }
        (method, ["api", "folders", id, "characters", rest @ ..]) => {
            character_request(&studio, uuid(id)?, method, rest, &parts.uri, body).await
        }
        (Method::GET, ["api", "folders"]) => {
            let mut folders: Vec<_> = studio
                .catalog
                .read()
                .await
                .folders
                .values()
                .map(|(_, folder)| folder.clone())
                .collect();
            folders.sort_by(|a, b| a.name.cmp(&b.name));
            Ok(ok(encode(folders)?))
        }
        (Method::POST, ["api", "folders"]) => {
            let input: Value = decode(body).await?;
            let name = title(input["name"].as_str().map(str::to_owned), "");
            if name.is_empty() {
                return Err(Failure::bad("Nhập tên thư mục."));
            }
            if !input["parentId"].is_null() {
                return Err(Failure::bad("Các thư mục nằm cùng một cấp."));
            }
            let _write_guard = studio.writes.lock().await;
            let id = Uuid::new_v4();
            let folder = Folder {
                id,
                name,
                parent_id: None,
                template: None,
            };
            let path = studio
                .data
                .join("folders")
                .join(folder_name(&folder.name, id));
            fs::create_dir(&path).await?;
            save(&path.join("folder.json"), &folder).await?;
            studio
                .catalog
                .write()
                .await
                .folders
                .insert(id, (path, folder.clone()));
            Ok(created(encode(folder)?))
        }
        (Method::PATCH, ["api", "folders", id]) => {
            let id = uuid(id)?;
            let input: Value = decode(body).await?;
            let name = title(input["name"].as_str().map(str::to_owned), "");
            if name.is_empty() {
                return Err(Failure::bad("Nhập tên thư mục."));
            }
            let _write_guard = studio.writes.lock().await;
            let mut catalog = studio.catalog.write().await;
            let (path, folder) = catalog.folders.get_mut(&id).ok_or_else(Failure::missing)?;
            let renamed = Folder {
                name,
                ..folder.clone()
            };
            save(&path.join("folder.json"), &renamed).await?;
            *folder = renamed;
            Ok(ok(encode(folder)?))
        }
        (Method::PUT, ["api", "folders", id, "layout"]) => {
            let id = uuid(id)?;
            let mut template: Option<FolderDefaults> = decode(body).await?;
            if let Some(template) = &mut template {
                if !template.frame_defaults.is_object()
                    || !(template.repeated_text.is_null() || template.repeated_text.is_object())
                {
                    return Err(Failure::bad("Thiết lập thư mục không hợp lệ."));
                }
                keep_folder_borders(&mut template.frame_defaults);
            }
            let _write_guard = studio.writes.lock().await;
            let mut catalog = studio.catalog.write().await;
            let (path, folder) = catalog.folders.get_mut(&id).ok_or_else(Failure::missing)?;
            let updated = Folder {
                template,
                ..folder.clone()
            };
            save(&path.join("folder.json"), &updated).await?;
            *folder = updated;
            Ok(ok(encode(folder)?))
        }
        (Method::DELETE, ["api", "folders", id]) => {
            let id = uuid(id)?;
            let _write_guard = studio.writes.lock().await;
            let mut catalog = studio.catalog.write().await;
            let (path, folder) = catalog.folders.get(&id).ok_or_else(Failure::missing)?;
            let mut entries = fs::read_dir(path).await?;
            while let Some(entry) = entries.next_entry().await? {
                if entry.file_name() != "folder.json" && entry.file_name() != ".characters" {
                    return Err(Failure::conflict(
                        "Chỉ xóa được thư mục trống. Hãy chuyển truyện ra trước.",
                    ));
                }
            }
            drop(entries);
            match fs::remove_dir_all(path.join(".characters")).await {
                Ok(()) => {}
                Err(error) if error.kind() == io::ErrorKind::NotFound => {}
                Err(error) => return Err(error.into()),
            }
            let metadata = path.join("folder.json");
            fs::remove_file(&metadata).await?;
            if let Err(error) = fs::remove_dir(path).await {
                save(&metadata, folder).await?;
                return Err(error.into());
            }
            catalog.folders.remove(&id);
            Ok(ok(json!({})))
        }
        (Method::POST, ["api", "folders", id, "finder"]) => {
            let path = studio
                .catalog
                .read()
                .await
                .folders
                .get(&uuid(id)?)
                .map(|(path, _)| path.clone())
                .ok_or_else(Failure::missing)?;
            open_folder(path).await
        }
        _ => Err(Failure::missing()),
    }
}

fn path_env(var: &str, default: &str) -> io::Result<PathBuf> {
    let root = match env::var_os("COMIC_ROOT") {
        Some(root) => PathBuf::from(root),
        None => env::current_dir()?,
    };
    let path = env::var_os(var)
        .map(PathBuf::from)
        .unwrap_or_else(|| root.join(default));
    std::path::absolute(path)
}

fn main() -> std::result::Result<(), Box<dyn std::error::Error>> {
    let port = env::var("PORT")
        .unwrap_or_else(|_| "4173".into())
        .parse::<u16>()?;
    #[cfg(debug_assertions)]
    if dev::supervise(port)? {
        return Ok(());
    }
    run_server(port)
}

#[tokio::main]
async fn run_server(port: u16) -> std::result::Result<(), Box<dyn std::error::Error>> {
    let data = path_env("COMIC_DATA_DIR", "data")?;
    let exports = path_env("COMIC_EXPORT_DIR", "exports")?;
    let bind_ip = env::var_os("COMIC_BIND_IP")
        .map(|value| {
            value
                .to_str()
                .and_then(|value| value.parse::<Ipv4Addr>().ok())
                .filter(|ip| {
                    !ip.is_unspecified()
                        && !ip.is_multicast()
                        && !ip.is_broadcast()
                        && !ip.is_loopback()
                })
                .ok_or("Set COMIC_BIND_IP to a specific local IPv4 address, such as 192.168.1.50.")
        })
        .transpose()?;
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, port)).await?;
    let port = listener.local_addr()?.port();
    let mut listeners = vec![listener];
    match TcpListener::bind((Ipv6Addr::LOCALHOST, port)).await {
        Ok(listener) => listeners.push(listener),
        Err(error)
            if matches!(
                error.kind(),
                io::ErrorKind::AddrNotAvailable | io::ErrorKind::Unsupported
            ) => {}
        Err(error) => return Err(error.into()),
    }
    let mut hosts = vec!["localhost".into(), "127.0.0.1".into(), "[::1]".into()];
    if let Some(ip) = bind_ip {
        listeners.push(TcpListener::bind((ip, port)).await?);
        hosts.push(ip.to_string());
    }
    let mut authorities: Vec<_> = hosts.iter().map(|host| format!("{host}:{port}")).collect();
    if port == 80 {
        authorities.extend(hosts);
    }
    let catalog = catalog_at(&data).await?;
    if let Err(error) = migrate_legacy_exports(&exports, &catalog).await {
        eprintln!("Could not migrate legacy exports: {error}");
    }
    let studio = Arc::new(Studio {
        data,
        authorities,
        catalog: RwLock::new(catalog),
        writes: Mutex::new(()),
        preview_slots: Semaphore::new(2),
        jobs: Mutex::new(HashMap::new()),
        #[cfg(debug_assertions)]
        live: dev::LiveReload::new(),
    });
    let url = format!("http://localhost:{port}");
    println!("Comic Studio · Rust · {url}");
    if let Some(ip) = bind_ip {
        println!("Comic Studio · LAN · http://{ip}:{port}");
    }
    if CAN_OPEN_FOLDER && env::args().any(|argument| argument == "--open") {
        tokio::task::spawn_blocking(move || {
            if let Err(error) = open_with_system(OsStr::new(&url)) {
                eprintln!("Could not open the browser: {error}. Open {url} manually.");
            }
        });
    }
    let (shutdown, shutdown_requested) = tokio::sync::watch::channel(false);
    #[cfg(debug_assertions)]
    if let Some(mut stopped) = dev::worker_shutdown() {
        let studio = studio.clone();
        let shutdown = shutdown.clone();
        tokio::spawn(async move {
            let _ = stopped.wait_for(|closed| *closed).await;
            // Give browsers a chance to report active editing before switching builds.
            tokio::time::sleep(Duration::from_secs(1)).await;
            loop {
                let jobs = studio.jobs.lock().await;
                let active_export = jobs.values().any(|job| {
                    job.try_lock().map_or(true, |job| {
                        job.started.elapsed() <= Duration::from_secs(1800)
                    })
                });
                if !active_export
                    && !studio
                        .live
                        .as_ref()
                        .is_some_and(dev::LiveReload::browser_busy)
                {
                    if let Some(live) = &studio.live {
                        live.start_draining();
                    }
                    let _ = shutdown.send(true);
                    break;
                }
                drop(jobs);
                tokio::time::sleep(Duration::from_millis(250)).await;
            }
        });
    }
    let router = Router::new().fallback(route).with_state(studio);
    let mut servers = JoinSet::new();
    for listener in listeners {
        let service = router
            .clone()
            .into_make_service_with_connect_info::<SocketAddr>();
        let mut requested = shutdown_requested.clone();
        servers.spawn(async move {
            axum::serve(listener, service)
                .with_graceful_shutdown(async move {
                    let _ = requested.wait_for(|requested| *requested).await;
                })
                .await
        });
    }
    while let Some(result) = servers.join_next().await {
        result??;
    }
    drop(shutdown);
    Ok(())
}
