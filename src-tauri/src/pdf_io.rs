use serde::Serialize;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

const ALLOWED_EXPORT_EXTENSIONS: &[&str] = &[
    "docx", "xlsx", "pptx", "csv", "png", "jpg", "jpeg", "html", "txt", "zip",
];

fn has_allowed_extension(path: &Path, allowed: &[&str]) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| allowed.iter().any(|candidate| ext.eq_ignore_ascii_case(candidate)))
        .unwrap_or(false)
}

fn reject_symlink(path: &Path) -> Result<(), String> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.file_type().is_symlink() => Err(format!(
            "ReadFailed:Accès refusé aux liens symboliques : {}",
            path.display()
        )),
        _ => Ok(()),
    }
}

pub const MAX_PDF_BYTES_HARD_LIMIT: u64 = 100 * 1024 * 1024; // 100 MiB
pub const MAX_EXPORT_BYTES_HARD_LIMIT: usize = 256 * 1024 * 1024; // 256 MiB

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LoadedPdfFile {
    pub path: String,
    pub file_name: String,
    pub bytes: Vec<u8>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WrittenPdfResult {
    pub path: String,
    pub file_name: String,
    pub byte_length: usize,
}

fn has_pdf_magic_header(bytes: &[u8]) -> bool {
    let inspect_len = bytes.len().min(1024);
    bytes[..inspect_len].windows(5).any(|w| w == b"%PDF-")
}

/// Reads a local PDF file with pre-read size bounds and `%PDF-` magic header checks.
pub fn read_pdf_file_bounded_impl(path: &Path, max_bytes: u64) -> Result<LoadedPdfFile, String> {
    reject_symlink(path)?;
    if !has_allowed_extension(path, &["pdf"]) {
        return Err(
            "InvalidPdfHeader:Extension de fichier invalide : seul le format .pdf est autorisé."
                .to_string(),
        );
    }
    if !path.is_file() {
        return Err(format!("ReadFailed:Fichier PDF introuvable : {}", path.display()));
    }

    let file =
        File::open(path).map_err(|e| format!("ReadFailed:Impossible d'ouvrir le fichier ({e})"))?;
    let meta = file
        .metadata()
        .map_err(|e| format!("ReadFailed:Impossible de lire les métadonnées ({e})"))?;
    let effective_limit = max_bytes.min(MAX_PDF_BYTES_HARD_LIMIT).max(1024);

    if meta.len() == 0 {
        return Err("EmptyFile:Le fichier PDF sélectionné est vide (0 octet).".to_string());
    }
    if meta.len() > effective_limit {
        return Err(format!(
            "FileTooLarge:Fichier trop volumineux ({} octets, plafond {} octets).",
            meta.len(),
            effective_limit
        ));
    }

    let mut bytes = Vec::with_capacity(meta.len().min(effective_limit) as usize);
    file.take(effective_limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("ReadFailed:Erreur de lecture disque ({e})"))?;

    if bytes.is_empty() {
        return Err("EmptyFile:Le fichier PDF sélectionné est vide (0 octet).".to_string());
    }
    if (bytes.len() as u64) > effective_limit {
        return Err(format!(
            "FileTooLarge:Fichier trop volumineux (> {} octets).",
            effective_limit
        ));
    }

    if !has_pdf_magic_header(&bytes) {
        return Err(
            "InvalidPdfHeader:En-tête %PDF- absent : le fichier n'est pas un PDF valide.".to_string(),
        );
    }

    let canonical = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let file_name = canonical
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("document.pdf")
        .to_string();

    Ok(LoadedPdfFile {
        path: canonical.to_string_lossy().to_string(),
        file_name,
        bytes,
    })
}

/// Shared atomic staging write + sync_all + rename replacement for PDF and export artifacts.
fn write_bytes_atomic_inner(
    path: &Path,
    bytes: &[u8],
    default_file_name: &str,
) -> Result<WrittenPdfResult, String> {
    reject_symlink(path)?;

    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    if !parent.exists() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("OverwriteFailed:Répertoire cible inaccessible ({e})"))?;
    }

    let file_name = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or(default_file_name)
        .to_string();
    let safe_tmp_stem: String = file_name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_' { c } else { '_' })
        .collect();

    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp_path = parent.join(format!(
        ".{safe_tmp_stem}.openpdf.tmp.{}.{}",
        std::process::id(),
        nonce
    ));

    let write_res: Result<(), String> = (|| {
        let mut tmp_file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp_path)
            .map_err(|e| format!("OverwriteFailed:Impossible de créer le fichier temporaire ({e})"))?;
        tmp_file
            .write_all(bytes)
            .map_err(|e| format!("OverwriteFailed:Échec d'écriture des octets ({e})"))?;
        tmp_file
            .sync_all()
            .map_err(|e| format!("OverwriteFailed:Échec de synchronisation disque ({e})"))?;
        Ok(())
    })();

    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(err);
    }

    if let Err(err) = fs::rename(&tmp_path, path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!(
            "OverwriteFailed:Impossible de remplacer le fichier cible ({err})"
        ));
    }

    let final_path = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    Ok(WrittenPdfResult {
        path: final_path.to_string_lossy().to_string(),
        file_name,
        byte_length: bytes.len(),
    })
}

/// Atomically writes validated PDF bytes via a flushed staging file + rename replacement.
pub fn write_pdf_atomic_impl(path: &Path, bytes: &[u8]) -> Result<WrittenPdfResult, String> {
    if !has_allowed_extension(path, &["pdf"]) {
        return Err(
            "InvalidPdfHeader:Extension cible invalide : seul le format .pdf est autorisé pour l'enregistrement."
                .to_string(),
        );
    }
    if bytes.is_empty() {
        return Err("EmptyFile:Impossible d'écrire un PDF vide (0 octet).".to_string());
    }
    if !has_pdf_magic_header(bytes) {
        return Err(
            "InvalidPdfHeader:En-tête %PDF- manquant dans le flux compilé : écriture refusée."
                .to_string(),
        );
    }
    write_bytes_atomic_inner(path, bytes, "document.pdf")
}

/// Atomically writes arbitrary non-empty export artifacts (.docx, .xlsx, .pptx, images, etc.).
pub fn write_binary_file_atomic_impl(
    path: &Path,
    bytes: &[u8],
) -> Result<WrittenPdfResult, String> {
    if !has_allowed_extension(path, ALLOWED_EXPORT_EXTENSIONS) {
        return Err(
            "ConversionFailed:Extension d'export non autorisée (autorisées : docx, xlsx, pptx, csv, png, jpg, jpeg, html, txt, zip)."
                .to_string(),
        );
    }
    if bytes.is_empty() {
        return Err("ConversionFailed:Impossible d'écrire un fichier exporté vide (0 octet).".to_string());
    }
    if bytes.len() > MAX_EXPORT_BYTES_HARD_LIMIT {
        return Err(
            "ConversionFailed:Le fichier exporté dépasse la limite autorisée (256 Mio)."
                .to_string(),
        );
    }
    write_bytes_atomic_inner(path, bytes, "export.bin")
}

/// Extracts existing `.pdf` file arguments passed on CLI launch (`Ouvrir avec`), resolving relative paths against optional `cwd`.
pub fn extract_launch_pdf_paths_with_cwd<I>(args: I, cwd: Option<&Path>) -> Vec<String>
where
    I: Iterator<Item = String>,
{
    args.skip(1)
        .filter(|arg| !arg.starts_with('-'))
        .filter_map(|raw| {
            let candidate = Path::new(&raw);
            let resolved = if candidate.is_absolute() {
                candidate.to_path_buf()
            } else if let Some(base) = cwd {
                base.join(candidate)
            } else {
                candidate.to_path_buf()
            };
            let is_pdf = resolved
                .extension()
                .and_then(|e| e.to_str())
                .map(|ext| ext.eq_ignore_ascii_case("pdf"))
                .unwrap_or(false);
            if is_pdf && resolved.is_file() {
                Some(
                    fs::canonicalize(&resolved)
                        .unwrap_or(resolved)
                        .to_string_lossy()
                        .to_string(),
                )
            } else {
                None
            }
        })
        .collect()
}

/// Extracts existing `.pdf` file arguments passed on CLI launch (`Ouvrir avec`).
pub fn extract_launch_pdf_paths<I>(args: I) -> Vec<String>
where
    I: Iterator<Item = String>,
{
    extract_launch_pdf_paths_with_cwd(args, None)
}

const MAX_FONT_BYTES_HARD_LIMIT: u64 = 24 * 1024 * 1024; // 24 MiB

/// Maps normalized font family/style strictly to an allowlisted static Windows TrueType filename.
/// Caller strings never reach filesystem path construction.
pub fn resolve_allowlisted_windows_font_filename(
    family: &str,
    bold: bool,
    italic: bool,
) -> Option<&'static str> {
    let key: String = family
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_lowercase())
        .collect();

    let (regular, bold_f, italic_f, bold_italic_f) = match key.as_str() {
        "calibri" => ("calibri.ttf", "calibrib.ttf", "calibrii.ttf", "calibriz.ttf"),
        "arial" | "helvetica" | "liberationsans" | "nimbussans" | "sansserif" => {
            ("arial.ttf", "arialbd.ttf", "ariali.ttf", "arialbi.ttf")
        }
        "timesnewroman" | "timesroman" | "times" | "liberationserif" | "nimbusroman" | "serif" => {
            ("times.ttf", "timesbd.ttf", "timesi.ttf", "timesbi.ttf")
        }
        "couriernew" | "courier" | "liberationmono" | "nimbusmono" | "monospace" => {
            ("cour.ttf", "courbd.ttf", "couri.ttf", "courbi.ttf")
        }
        "segoeui" | "systemui" => ("segoeui.ttf", "segoeuib.ttf", "segoeuii.ttf", "segoeuiz.ttf"),
        "georgia" => ("georgia.ttf", "georgiab.ttf", "georgiai.ttf", "georgiaz.ttf"),
        "verdana" => ("verdana.ttf", "verdanab.ttf", "verdanai.ttf", "verdanaz.ttf"),
        "tahoma" => ("tahoma.ttf", "tahomabd.ttf", "tahoma.ttf", "tahomabd.ttf"),
        "trebuchetms" => ("trebuc.ttf", "trebucbd.ttf", "trebucit.ttf", "trebucbi.ttf"),
        "consolas" => ("consola.ttf", "consolab.ttf", "consolai.ttf", "consolaz.ttf"),
        _ => return None,
    };

    Some(match (bold, italic) {
        (true, true) => bold_italic_f,
        (true, false) => bold_f,
        (false, true) => italic_f,
        (false, false) => regular,
    })
}

pub fn read_windows_font_bytes_impl(
    family: &str,
    bold: bool,
    italic: bool,
) -> Result<Option<Vec<u8>>, String> {
    let Some(file_name) = resolve_allowlisted_windows_font_filename(family, bold, italic) else {
        return Ok(None);
    };

    #[cfg(not(target_os = "windows"))]
    {
        let _ = file_name;
        return Ok(None);
    }

    #[cfg(target_os = "windows")]
    {
        let sys_root = std::env::var_os("SystemRoot")
            .or_else(|| std::env::var_os("WINDIR"))
            .unwrap_or_else(|| std::ffi::OsString::from(r"C:\Windows"));
        let font_path = Path::new(&sys_root).join("Fonts").join(file_name);
        if !font_path.exists() {
            return Ok(None);
        }
        reject_symlink(&font_path)?;
        let meta = fs::metadata(&font_path)
            .map_err(|e| format!("ReadFailed:Impossible d'inspecter la police {}: {}", file_name, e))?;
        if !meta.is_file() || meta.len() == 0 || meta.len() > MAX_FONT_BYTES_HARD_LIMIT {
            return Ok(None);
        }
        let f = File::open(&font_path)
            .map_err(|e| format!("ReadFailed:Impossible d'ouvrir la police {}: {}", file_name, e))?;
        let mut buf = Vec::with_capacity(meta.len() as usize);
        f.take(MAX_FONT_BYTES_HARD_LIMIT + 1)
            .read_to_end(&mut buf)
            .map_err(|e| format!("ReadFailed:Lecture police interrompue: {}", e))?;
        Ok(Some(buf))
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn allowlisted_windows_fonts_reject_traversal_and_resolve_variants() {
        assert_eq!(
            super::resolve_allowlisted_windows_font_filename("Times New Roman", true, false),
            Some("timesbd.ttf")
        );
        assert_eq!(
            super::resolve_allowlisted_windows_font_filename("Calibri", false, true),
            Some("calibrii.ttf")
        );
        assert_eq!(
            super::resolve_allowlisted_windows_font_filename("Arial", true, true),
            Some("arialbi.ttf")
        );
        assert_eq!(
            super::resolve_allowlisted_windows_font_filename("..\\..\\Windows\\System32\\cmd.exe", false, false),
            None
        );
        assert_eq!(
            super::resolve_allowlisted_windows_font_filename("UnknownProprietaryFont", false, false),
            None
        );
    }
    use super::*;

    fn temp_test_dir(tag: &str) -> std::path::PathBuf {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("openpdf_test_{tag}_{nonce}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn reads_valid_pdf_and_rejects_empty_or_oversized_or_non_pdf() {
        let dir = temp_test_dir("read");
        let valid_path = dir.join("ok.pdf");
        fs::write(&valid_path, b"%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF").unwrap();

        let loaded = read_pdf_file_bounded_impl(&valid_path, 1024 * 1024).unwrap();
        assert_eq!(loaded.file_name, "ok.pdf");
        assert!(loaded.bytes.starts_with(b"%PDF-1.7"));

        let empty_path = dir.join("empty.pdf");
        fs::write(&empty_path, b"").unwrap();
        let err_empty = read_pdf_file_bounded_impl(&empty_path, 1024 * 1024).unwrap_err();
        assert!(err_empty.starts_with("EmptyFile:"));

        let err_large = read_pdf_file_bounded_impl(&valid_path, 1024);
        assert!(err_large.is_ok());
        // Larger than 1024 effective floor
        let big_path = dir.join("big.pdf");
        fs::write(&big_path, vec![b'%'; 2048]).unwrap();
        let err_too_big = read_pdf_file_bounded_impl(&big_path, 1024).unwrap_err();
        assert!(err_too_big.starts_with("FileTooLarge:"));

        let fake_path = dir.join("fake.pdf");
        fs::write(&fake_path, b"NOT A PDF DOCUMENT").unwrap();
        let err_fake = read_pdf_file_bounded_impl(&fake_path, 1024 * 1024).unwrap_err();
        assert!(err_fake.starts_with("InvalidPdfHeader:"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn writes_atomically_and_preserves_target_on_invalid_payload() {
        let dir = temp_test_dir("write");
        let target = dir.join("contract.pdf");
        let v1 = b"%PDF-1.4\n%original\n%%EOF";
        let v2 = b"%PDF-1.7\n%updated\n%%EOF";

        let r1 = write_pdf_atomic_impl(&target, v1).unwrap();
        assert_eq!(r1.file_name, "contract.pdf");
        assert_eq!(fs::read(&target).unwrap(), v1);

        // Invalid payload must not touch v1 target
        let err_invalid = write_pdf_atomic_impl(&target, b"CORRUPTED").unwrap_err();
        assert!(err_invalid.starts_with("InvalidPdfHeader:"));
        assert_eq!(fs::read(&target).unwrap(), v1);

        // Atomic overwrite succeeds and leaves zero staging temp files
        let r2 = write_pdf_atomic_impl(&target, v2).unwrap();
        assert_eq!(r2.byte_length, v2.len());
        assert_eq!(fs::read(&target).unwrap(), v2);

        let leftovers: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().contains("openpdf.tmp"))
            .collect();
        assert!(leftovers.is_empty());

        let export_target = dir.join("export.docx");
        let export_res = write_binary_file_atomic_impl(&export_target, b"PK\x03\x04mock-docx").unwrap();
        assert_eq!(export_res.file_name, "export.docx");
        assert_eq!(fs::read(&export_target).unwrap(), b"PK\x03\x04mock-docx");
        assert!(write_binary_file_atomic_impl(&export_target, b"").is_err());

        // Reject dangerous executable extensions and non-PDF write/read targets
        let bad_export = dir.join("payload.exe");
        assert!(write_binary_file_atomic_impl(&bad_export, b"MZfake").is_err());
        let bad_pdf_write = dir.join("not_a_pdf.txt");
        assert!(write_pdf_atomic_impl(&bad_pdf_write, v1).is_err());
        fs::write(&bad_pdf_write, v1).unwrap();
        assert!(read_pdf_file_bounded_impl(&bad_pdf_write, 1024 * 1024).is_err());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn extracts_only_existing_pdf_launch_args() {
        let dir = temp_test_dir("args");
        let pdf_file = dir.join("doc.PDF");
        let txt_file = dir.join("note.txt");
        fs::write(&pdf_file, b"%PDF-1.7\n").unwrap();
        fs::write(&txt_file, b"hello").unwrap();

        let args = vec![
            "openpdf.exe".to_string(),
            "--flag".to_string(),
            txt_file.to_string_lossy().to_string(),
            dir.join("missing.pdf").to_string_lossy().to_string(),
            pdf_file.to_string_lossy().to_string(),
        ];
        let found = extract_launch_pdf_paths(args.into_iter());
        assert_eq!(found.len(), 1);
        assert!(found[0].to_lowercase().ends_with("doc.pdf"));

        let rel_found = extract_launch_pdf_paths_with_cwd(
            vec!["openpdf.exe".to_string(), "doc.PDF".to_string()].into_iter(),
            Some(&dir),
        );
        assert_eq!(rel_found.len(), 1);

        let _ = fs::remove_dir_all(&dir);
    }
}
