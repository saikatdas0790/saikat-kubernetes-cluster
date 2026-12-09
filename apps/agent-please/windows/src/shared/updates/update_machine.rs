use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::mpsc::{Receiver, Sender};
use std::thread;
use std::time::Duration;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use ed25519_dalek::{Signature, VerifyingKey};
use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use ureq::http::Uri;

#[cfg(target_os = "linux")]
use std::fs::File;
#[cfg(unix)]
use std::os::unix::fs::PermissionsExt;
#[cfg(any(target_os = "macos", target_os = "windows"))]
use std::process::Command;

const MANIFEST_TIMEOUT: Duration = Duration::from_secs(30);
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(30 * 60);
const DOWNLOAD_CONNECT_TIMEOUT: Duration = Duration::from_secs(20);
const DOWNLOAD_RESPONSE_TIMEOUT: Duration = Duration::from_secs(30);
const MAXIMUM_MANIFEST_BYTES: u64 = 1024 * 1024;
const MAXIMUM_ARTIFACT_BYTES: u64 = 1024 * 1024 * 1024;
const NOT_CONFIGURED_MESSAGE: &str = "Updates are not configured for this build.";

#[cfg(target_os = "macos")]
const INSTALLER_EXTENSION: &str = "pkg";
#[cfg(target_os = "windows")]
const INSTALLER_EXTENSION: &str = "msi";
#[cfg(target_os = "linux")]
const INSTALLER_EXTENSION: &str = "AppImage";

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Release {
    pub version: String,
    pub notes: String,
    pub url: String,
    pub sha256: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DownloadedUpdate {
    pub release: Release,
    pub installer_path: PathBuf,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UpdatePayload {
    pub version: String,
    pub notes: String,
    pub url: String,
    pub sha256: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct UpdateConfiguration {
    pub manifest_url: Option<String>,
    pub public_key_hex: Option<String>,
    pub current_version: String,
    pub cache_directory: PathBuf,
}

impl UpdateConfiguration {
    pub fn from_build(cache_directory: PathBuf) -> Self {
        Self {
            manifest_url: option_env!("AGENT_PLEASE_UPDATE_MANIFEST_URL")
                .filter(|value| !value.trim().is_empty())
                .map(str::to_string),
            public_key_hex: option_env!("AGENT_PLEASE_UPDATE_PUBLIC_KEY_HEX")
                .filter(|value| !value.trim().is_empty())
                .map(str::to_string),
            current_version: env!("CARGO_PKG_VERSION").to_string(),
            cache_directory,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum State {
    Idle,
    Checking,
    UpToDate,
    Available { release: Release },
    Downloading { release: Release },
    Downloaded { downloaded: DownloadedUpdate },
    Installing { release: Release },
    InstallLaunched { release: Release },
    NotConfigured { message: String },
    Failed { message: String },
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Event {
    CheckRequested,
    CheckCompleted(Result<Option<Release>, String>),
    DownloadRequested,
    DownloadCompleted(Result<DownloadedUpdate, String>),
    InstallRequested,
    InstallCompleted(Result<(), String>),
    Dismissed,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Effect {
    Check,
    Download { release: Release },
    Install { downloaded: DownloadedUpdate },
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Transition {
    pub state: State,
    pub effects: Vec<Effect>,
}

pub type CheckActor = dyn Fn() -> Result<Option<Release>, String> + Send + Sync + 'static;
pub type DownloadActor =
    dyn Fn(Release) -> Result<DownloadedUpdate, String> + Send + Sync + 'static;
pub type InstallActor = dyn Fn(DownloadedUpdate) -> Result<(), String> + Send + Sync + 'static;

pub struct Actors {
    pub check: Arc<CheckActor>,
    pub download: Arc<DownloadActor>,
    pub install: Arc<InstallActor>,
}

pub struct UpdateMachine {
    pub state: State,
    actors: Actors,
    sender: Sender<Event>,
    receiver: Receiver<Event>,
}

impl UpdateMachine {
    pub fn new(configuration: UpdateConfiguration) -> Self {
        let check_configuration = configuration.clone();
        let download_configuration = configuration.clone();
        let actors = Actors {
            check: Arc::new(move || check_for_update(&check_configuration)),
            download: Arc::new(move |release| download_update(&download_configuration, &release)),
            install: Arc::new(install_update),
        };
        Self::with_actors(configuration, actors)
    }

    pub fn with_actors(configuration: UpdateConfiguration, actors: Actors) -> Self {
        let (sender, receiver) = std::sync::mpsc::channel();
        Self {
            state: initial_state(&configuration),
            actors,
            sender,
            receiver,
        }
    }

    pub fn transition(state: &State, event: &Event) -> Transition {
        transition(state, event)
    }

    pub fn send(&mut self, event: Event) {
        let next = Self::transition(&self.state, &event);
        self.state = next.state;
        for effect in next.effects {
            self.run_effect(effect);
        }
    }

    pub fn drain_events(&mut self) {
        while let Ok(event) = self.receiver.try_recv() {
            self.send(event);
        }
    }

    fn run_effect(&self, effect: Effect) {
        let sender = self.sender.clone();
        match effect {
            Effect::Check => {
                let check = Arc::clone(&self.actors.check);
                thread::spawn(move || {
                    let _ = sender.send(Event::CheckCompleted(check()));
                });
            }
            Effect::Download { release } => {
                let download = Arc::clone(&self.actors.download);
                thread::spawn(move || {
                    let _ = sender.send(Event::DownloadCompleted(download(release)));
                });
            }
            Effect::Install { downloaded } => {
                let install = Arc::clone(&self.actors.install);
                thread::spawn(move || {
                    let _ = sender.send(Event::InstallCompleted(install(downloaded)));
                });
            }
        }
    }
}

pub fn transition(state: &State, event: &Event) -> Transition {
    match (state, event) {
        (State::Idle | State::UpToDate | State::Failed { .. }, Event::CheckRequested) => {
            Transition {
                state: State::Checking,
                effects: vec![Effect::Check],
            }
        }
        (State::Checking, Event::CheckCompleted(Ok(None))) => Transition {
            state: State::UpToDate,
            effects: Vec::new(),
        },
        (State::Checking, Event::CheckCompleted(Ok(Some(release)))) => Transition {
            state: State::Available {
                release: release.clone(),
            },
            effects: Vec::new(),
        },
        (State::Checking, Event::CheckCompleted(Err(message))) => Transition {
            state: State::Failed {
                message: message.clone(),
            },
            effects: Vec::new(),
        },
        (State::Available { release }, Event::DownloadRequested) => Transition {
            state: State::Downloading {
                release: release.clone(),
            },
            effects: vec![Effect::Download {
                release: release.clone(),
            }],
        },
        (State::Downloading { .. }, Event::DownloadCompleted(Ok(downloaded))) => Transition {
            state: State::Downloaded {
                downloaded: downloaded.clone(),
            },
            effects: Vec::new(),
        },
        (State::Downloading { .. }, Event::DownloadCompleted(Err(message))) => Transition {
            state: State::Failed {
                message: message.clone(),
            },
            effects: Vec::new(),
        },
        (State::Downloaded { downloaded }, Event::InstallRequested) => Transition {
            state: State::Installing {
                release: downloaded.release.clone(),
            },
            effects: vec![Effect::Install {
                downloaded: downloaded.clone(),
            }],
        },
        (State::Installing { release }, Event::InstallCompleted(Ok(()))) => Transition {
            state: State::InstallLaunched {
                release: release.clone(),
            },
            effects: Vec::new(),
        },
        (State::Installing { .. }, Event::InstallCompleted(Err(message))) => Transition {
            state: State::Failed {
                message: message.clone(),
            },
            effects: Vec::new(),
        },
        (State::Downloading { .. } | State::Installing { .. }, Event::Dismissed) => Transition {
            state: state.clone(),
            effects: Vec::new(),
        },
        (_, Event::Dismissed) => Transition {
            state: State::Idle,
            effects: Vec::new(),
        },
        _ => Transition {
            state: state.clone(),
            effects: Vec::new(),
        },
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SignedManifest {
    payload: UpdatePayload,
    signature: String,
}

pub fn verify_manifest(json: &[u8], public_key_hex: &str) -> Result<UpdatePayload, String> {
    let manifest: SignedManifest = serde_json::from_slice(json)
        .map_err(|error| format!("The update manifest is invalid: {error}"))?;
    let public_key_bytes = decode_public_key(public_key_hex)?;
    let verifying_key = VerifyingKey::from_bytes(&public_key_bytes)
        .map_err(|_| "The update public key is invalid.".to_string())?;
    let signature_bytes = BASE64_STANDARD
        .decode(manifest.signature.as_bytes())
        .map_err(|_| "The update manifest signature is not valid base64.".to_string())?;
    let signature = Signature::from_slice(&signature_bytes)
        .map_err(|_| "The update manifest signature has an invalid length.".to_string())?;
    let signed_payload = serde_json::to_vec(&manifest.payload)
        .map_err(|error| format!("Couldn't encode the update payload: {error}"))?;
    verifying_key
        .verify_strict(&signed_payload, &signature)
        .map_err(|_| "The update manifest signature is invalid.".to_string())?;
    validate_secure_url(&manifest.payload.url, "update download")?;
    decode_sha256(&manifest.payload.sha256)?;
    Ok(manifest.payload)
}

fn initial_state(configuration: &UpdateConfiguration) -> State {
    let has_manifest_url = configuration
        .manifest_url
        .as_deref()
        .is_some_and(|value| !value.trim().is_empty());
    let has_public_key = configuration
        .public_key_hex
        .as_deref()
        .is_some_and(|value| !value.trim().is_empty());
    if has_manifest_url && has_public_key {
        State::Idle
    } else {
        State::NotConfigured {
            message: NOT_CONFIGURED_MESSAGE.to_string(),
        }
    }
}

fn check_for_update(configuration: &UpdateConfiguration) -> Result<Option<Release>, String> {
    let manifest_url = configuration
        .manifest_url
        .as_deref()
        .ok_or_else(|| NOT_CONFIGURED_MESSAGE.to_string())?;
    let public_key_hex = configuration
        .public_key_hex
        .as_deref()
        .ok_or_else(|| NOT_CONFIGURED_MESSAGE.to_string())?;
    validate_secure_url(manifest_url, "update manifest")?;
    let manifest = fetch_manifest(manifest_url)?;
    let payload = verify_manifest(&manifest, public_key_hex)?;
    release_from_payload(payload, &configuration.current_version)
}

fn fetch_manifest(manifest_url: &str) -> Result<Vec<u8>, String> {
    let agent = ureq::Agent::new_with_config(
        ureq::Agent::config_builder()
            .timeout_global(Some(MANIFEST_TIMEOUT))
            .build(),
    );
    let mut response = agent
        .get(manifest_url)
        .header("Accept", "application/json")
        .call()
        .map_err(|error| format!("Couldn't fetch the update manifest: {error}"))?;
    let mut bytes = Vec::new();
    response
        .body_mut()
        .as_reader()
        .take(MAXIMUM_MANIFEST_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| format!("Couldn't read the update manifest: {error}"))?;
    if bytes.len() as u64 > MAXIMUM_MANIFEST_BYTES {
        return Err("The update manifest is larger than 1 MiB.".to_string());
    }
    Ok(bytes)
}

fn release_from_payload(
    payload: UpdatePayload,
    current_version: &str,
) -> Result<Option<Release>, String> {
    let current_version = Version::parse(current_version)
        .map_err(|_| format!("The installed version '{current_version}' is not semantic."))?;
    let available_version = Version::parse(&payload.version)
        .map_err(|_| format!("The update version '{}' is not semantic.", payload.version))?;
    if available_version <= current_version {
        return Ok(None);
    }
    Ok(Some(Release {
        version: payload.version,
        notes: payload.notes,
        url: payload.url,
        sha256: payload.sha256,
    }))
}

fn decode_public_key(public_key_hex: &str) -> Result<[u8; 32], String> {
    if public_key_hex.len() != 64 || !public_key_hex.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("The update public key must be 32 bytes of hexadecimal.".to_string());
    }
    let mut public_key = [0_u8; 32];
    for (index, byte) in public_key.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&public_key_hex[index * 2..index * 2 + 2], 16)
            .map_err(|_| "The update public key is invalid.".to_string())?;
    }
    Ok(public_key)
}

fn decode_sha256(value: &str) -> Result<[u8; 32], String> {
    if value.len() != 64
        || !value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    {
        return Err(
            "The update manifest SHA-256 must be 64 lowercase hexadecimal characters.".to_string(),
        );
    }
    let mut decoded = [0_u8; 32];
    for (index, byte) in decoded.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&value[index * 2..index * 2 + 2], 16)
            .map_err(|_| "The update manifest SHA-256 is invalid.".to_string())?;
    }
    Ok(decoded)
}

fn validate_secure_url(value: &str, purpose: &str) -> Result<(), String> {
    let uri: Uri = value
        .parse()
        .map_err(|_| format!("The {purpose} URL is invalid."))?;
    let scheme = uri
        .scheme_str()
        .ok_or_else(|| format!("The {purpose} URL must use HTTPS."))?;
    let host = uri
        .host()
        .filter(|host| !host.is_empty())
        .ok_or_else(|| format!("The {purpose} URL is invalid."))?;
    if scheme.eq_ignore_ascii_case("https") {
        return Ok(());
    }
    if scheme.eq_ignore_ascii_case("http") && is_loopback_host(host) {
        return Ok(());
    }
    Err(format!("The {purpose} URL must use HTTPS."))
}

fn is_loopback_host(host: &str) -> bool {
    let normalized_host = host
        .strip_prefix('[')
        .and_then(|value| value.strip_suffix(']'))
        .unwrap_or(host);
    normalized_host.eq_ignore_ascii_case("localhost")
        || normalized_host
            .parse::<std::net::IpAddr>()
            .is_ok_and(|address| address.is_loopback())
}

fn download_update(
    configuration: &UpdateConfiguration,
    release: &Release,
) -> Result<DownloadedUpdate, String> {
    validate_secure_url(&release.url, "update download")?;
    let expected_sha256 = decode_sha256(&release.sha256)?;
    Version::parse(&release.version)
        .map_err(|_| format!("The update version '{}' is not semantic.", release.version))?;
    let cache_directory = std::path::absolute(&configuration.cache_directory).map_err(|error| {
        format!(
            "Couldn't resolve the update cache directory {}: {error}",
            configuration.cache_directory.display()
        )
    })?;
    fs::create_dir_all(&cache_directory).map_err(|error| {
        format!(
            "Couldn't create the update cache directory {}: {error}",
            cache_directory.display()
        )
    })?;
    let installer_path = cache_directory.join(format!(
        "agent-please-update-{}.{}",
        release.version, INSTALLER_EXTENSION
    ));
    let staging_path = cache_directory.join(format!(
        ".agent-please-download-{}.part",
        uuid::Uuid::new_v4()
    ));
    let download_result = download_to_staging(&release.url, &staging_path, &expected_sha256);
    if let Err(error) = download_result {
        let _ = fs::remove_file(&staging_path);
        return Err(error);
    }
    if let Err(error) = replace_staged_file(&staging_path, &installer_path) {
        let _ = fs::remove_file(&staging_path);
        return Err(error);
    }
    Ok(DownloadedUpdate {
        release: release.clone(),
        installer_path,
    })
}

fn download_to_staging(
    download_url: &str,
    staging_path: &Path,
    expected_sha256: &[u8; 32],
) -> Result<(), String> {
    let agent = ureq::Agent::new_with_config(
        ureq::Agent::config_builder()
            .timeout_global(Some(DOWNLOAD_TIMEOUT))
            .timeout_connect(Some(DOWNLOAD_CONNECT_TIMEOUT))
            .timeout_recv_response(Some(DOWNLOAD_RESPONSE_TIMEOUT))
            .build(),
    );
    let mut response = agent
        .get(download_url)
        .call()
        .map_err(|error| format!("Couldn't download the update: {error}"))?;
    let mut installer_file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(staging_path)
        .map_err(|error| {
            format!(
                "Couldn't create the staged update {}: {error}",
                staging_path.display()
            )
        })?;
    let mut hasher = Sha256::new();
    let mut total_bytes = 0_u64;
    let mut buffer = [0_u8; 64 * 1024];
    let mut reader = response
        .body_mut()
        .as_reader()
        .take(MAXIMUM_ARTIFACT_BYTES + 1);
    loop {
        let bytes_read = reader
            .read(&mut buffer)
            .map_err(|error| format!("Couldn't read the update download: {error}"))?;
        if bytes_read == 0 {
            break;
        }
        total_bytes += bytes_read as u64;
        if total_bytes > MAXIMUM_ARTIFACT_BYTES {
            return Err("The update installer is larger than 1 GiB.".to_string());
        }
        installer_file
            .write_all(&buffer[..bytes_read])
            .map_err(|error| format!("Couldn't write the staged update: {error}"))?;
        hasher.update(&buffer[..bytes_read]);
    }
    #[cfg(unix)]
    installer_file
        .set_permissions(fs::Permissions::from_mode(0o755))
        .map_err(|error| format!("Couldn't make the staged update executable: {error}"))?;
    installer_file
        .sync_all()
        .map_err(|error| format!("Couldn't flush the staged update: {error}"))?;
    let actual_sha256 = hasher.finalize();
    if actual_sha256[..] != expected_sha256[..] {
        return Err("The update installer failed SHA-256 verification.".to_string());
    }
    Ok(())
}

fn replace_staged_file(staging_path: &Path, installer_path: &Path) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    if installer_path.exists() {
        fs::remove_file(installer_path).map_err(|error| {
            format!(
                "Couldn't replace the previous installer {}: {error}",
                installer_path.display()
            )
        })?;
    }
    fs::rename(staging_path, installer_path).map_err(|error| {
        format!(
            "Couldn't move the verified update into {}: {error}",
            installer_path.display()
        )
    })
}

fn install_update(downloaded: DownloadedUpdate) -> Result<(), String> {
    install_platform(&downloaded)
}

#[cfg(target_os = "macos")]
fn install_platform(downloaded: &DownloadedUpdate) -> Result<(), String> {
    Command::new("/usr/bin/open")
        .arg(&downloaded.installer_path)
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("Couldn't open the macOS installer: {error}"))
}

#[cfg(target_os = "windows")]
fn install_platform(downloaded: &DownloadedUpdate) -> Result<(), String> {
    Command::new("msiexec")
        .arg("/i")
        .arg(&downloaded.installer_path)
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("Couldn't start the Windows installer: {error}"))
}

#[cfg(target_os = "linux")]
fn install_platform(downloaded: &DownloadedUpdate) -> Result<(), String> {
    if let Some(appimage_path) = current_appimage_path() {
        return replace_with_staged_copy(&downloaded.installer_path, &appimage_path);
    }
    let current_executable = std::env::current_exe()
        .map_err(|error| format!("Couldn't locate the running application: {error}"))?;
    let executable_directory = current_executable
        .parent()
        .ok_or_else(|| installer_downloaded_message(&downloaded.installer_path))?;
    ensure_user_writable_directory(executable_directory, &downloaded.installer_path)?;
    replace_with_staged_copy(&downloaded.installer_path, &current_executable)
}

#[cfg(target_os = "linux")]
fn current_appimage_path() -> Option<PathBuf> {
    let appimage_path = PathBuf::from(std::env::var_os("APPIMAGE")?);
    if !appimage_path.is_file() {
        return None;
    }
    if let Some(app_directory) = std::env::var_os("APPDIR") {
        let current_executable = std::env::current_exe().ok()?;
        if !current_executable.starts_with(PathBuf::from(app_directory)) {
            return None;
        }
    }
    Some(appimage_path)
}

#[cfg(target_os = "linux")]
fn ensure_user_writable_directory(directory: &Path, installer_path: &Path) -> Result<(), String> {
    let probe_path = directory.join(format!(".agent-please-write-test-{}", uuid::Uuid::new_v4()));
    match OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&probe_path)
    {
        Ok(probe_file) => {
            drop(probe_file);
            fs::remove_file(&probe_path).map_err(|error| {
                format!(
                    "Couldn't clean up the update write check in {}: {error}",
                    directory.display()
                )
            })?;
            Ok(())
        }
        Err(_) => Err(installer_downloaded_message(installer_path)),
    }
}

#[cfg(target_os = "linux")]
fn installer_downloaded_message(installer_path: &Path) -> String {
    format!(
        "The update was downloaded to {}. Install it through your package manager because Agent Please cannot replace the current application.",
        installer_path.display()
    )
}

#[cfg(target_os = "linux")]
fn replace_with_staged_copy(source: &Path, target: &Path) -> Result<(), String> {
    let target_directory = target.parent().ok_or_else(|| {
        format!(
            "Couldn't locate the installation directory for {}.",
            target.display()
        )
    })?;
    let target_name = target.file_name().ok_or_else(|| {
        format!(
            "Couldn't locate the installer name for {}.",
            target.display()
        )
    })?;
    let staging_path = target_directory.join(format!(
        ".{}.{}.update",
        target_name.to_string_lossy(),
        uuid::Uuid::new_v4()
    ));
    let replacement_result = (|| -> Result<(), String> {
        let mut source_file = File::open(source)
            .map_err(|error| format!("Couldn't open the downloaded installer: {error}"))?;
        #[cfg(unix)]
        let source_permissions = source_file
            .metadata()
            .map_err(|error| format!("Couldn't inspect the downloaded installer: {error}"))?
            .permissions();
        let mut staged_file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&staging_path)
            .map_err(|error| {
                format!(
                    "Couldn't stage the update in {}: {error}",
                    target_directory.display()
                )
            })?;
        std::io::copy(&mut source_file, &mut staged_file)
            .map_err(|error| format!("Couldn't copy the update into place: {error}"))?;
        #[cfg(unix)]
        staged_file
            .set_permissions(source_permissions)
            .map_err(|error| format!("Couldn't preserve the installer permissions: {error}"))?;
        staged_file
            .sync_all()
            .map_err(|error| format!("Couldn't flush the staged installer: {error}"))?;
        drop(staged_file);
        fs::rename(&staging_path, target).map_err(|error| {
            format!(
                "Couldn't replace the running application {}: {error}",
                target.display()
            )
        })?;
        let parent_directory = File::open(target_directory).map_err(|error| {
            format!(
                "Couldn't open the installation directory {} for syncing: {error}",
                target_directory.display()
            )
        })?;
        parent_directory.sync_all().map_err(|error| {
            format!(
                "Couldn't sync the installation directory {}: {error}",
                target_directory.display()
            )
        })?;
        Ok(())
    })();
    if replacement_result.is_err() {
        let _ = fs::remove_file(&staging_path);
    }
    replacement_result
}

#[cfg(test)]
#[path = "update_machine.test.rs"]
mod tests;
