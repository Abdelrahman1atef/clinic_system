// T029-01 (079 WP-06), step 2: the local certificate authority, on the machine that has to trust it.
//
// EDGE_MODE=local serves HTTPS from a certificate authority Caddy creates on the clinic's own machine (`deploy/modes/local.caddy`). Nothing
// public signs it, so Windows refuses the server's certificate until that root is in the machine's trust store - and until then the shell's
// window has nothing to show but the webview's certificate error. This module stands between those two states, under three rules:
//
// 1. **Nothing is installed that has not been shown.** The root is read from the clinic's own server, fingerprinted, and the fingerprint is on
//    screen before any install can be asked for. `install` takes the root that was displayed, not a fresh read, so the two cannot differ.
// 2. **Nothing is installed without a click.** There is no first-run install, no installer hook and no repair at startup: the only caller of
//    `install` is the command the page runs from its button, and Windows' own consent prompt is the second gate.
// 3. **It is reversible.** `remove` takes the same certificate out again by the thumbprint the install addressed it by, and the page prints
//    that command before it is pressed.
//
// The read is made over the connection the certificate is meant to make trustworthy, so certificate verification is off for exactly one
// request: one path, one address - the one compiled into this build. What comes back is not trusted on that basis. It is fingerprinted and
// shown, and the SHA-256 on screen is the same value `deploy/local/trust-root.sh` prints on the server, so a person can compare the two before
// pressing install. That comparison is the actual check; the display is what makes it possible.
use std::io::{Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use tauri::Url;

/// Where the local edge serves the authority's root (`deploy/Caddyfile`, `@localCaRoot`).
///
/// One constant because two files have to agree on it, and `desktop/tests/ca-route.test.mjs` fails when the Caddyfile stops serving this path.
pub const ROOT_PATH: &str = "/local-ca.crt";

const CONNECT_TIMEOUT: Duration = Duration::from_secs(3);
const IO_TIMEOUT: Duration = Duration::from_secs(5);
/// Name resolution has no timeout of its own in the standard library, so it is given one here: a resolver that hangs must not leave the page
/// with no answer at all.
const RESOLVE_TIMEOUT: Duration = Duration::from_secs(3);

/// A root certificate read from the clinic's server, with the two digests the page and the store need.
#[derive(Clone)]
pub struct Root {
    /// The certificate exactly as served: this is the file `certutil` is given, so what was hashed is what is installed.
    pub pem: String,
    /// SHA-256 over the DER, uppercase hex with colons - the value shown on screen.
    pub sha256: String,
    /// SHA-1 over the DER, uppercase hex with no separators - the thumbprint a Windows store addresses an entry by.
    pub sha1: String,
}

/// Read the authority's root from the address this build opens.
pub fn fetch(address: &Url) -> Result<Root, String> {
    let host = address.host_str().ok_or("the address compiled into this build has no host")?.to_string();
    let port = address
        .port_or_known_default()
        .ok_or("the address compiled into this build has no port and no default for its scheme")?;
    let host_header = if port == 443 { host.clone() } else { format!("{host}:{port}") };
    let request = format!(
        "GET {ROOT_PATH} HTTP/1.1\r\nHost: {host_header}\r\nAccept: */*\r\nAccept-Encoding: identity\r\nConnection: close\r\n\r\n"
    );
    let body = https_get(&host, port, &request)?;
    let pem = String::from_utf8(body).map_err(|_| "the server's answer is not text, so it is not a certificate".to_string())?;
    let der = decode_pem(&pem)?;
    Ok(Root { sha256: fingerprint(&der), sha1: thumbprint(&der), pem })
}

/// Whether this machine's trust store already holds this root.
///
/// Asked of the store WebView2 itself reads, by the thumbprint that store addresses a certificate by - not by re-implementing certificate
/// verification here, which would answer a different question and could disagree with the webview in either direction.
///
/// `None` means this build cannot ask: the shell ships for Windows, and the store question is Windows'. A development build on another platform
/// says so on the page instead of guessing.
pub fn is_trusted(sha1: &str) -> Option<bool> {
    #[cfg(windows)]
    {
        // The store is listed and searched for the thumbprint, rather than asking certutil about one certificate and reading its exit code.
        // Those are different questions: an exit code that is zero for a certificate that is not there reads as "trusted", and the page would then
        // send the clinic to the webview's certificate error - the exact thing this page exists to replace. A listing that does not contain the
        // thumbprint answers "not trusted", which is the safe direction to be wrong in.
        let listed = run("certutil", &["-store".to_string(), "Root".to_string()]).ok()?;
        if !listed.status.success() {
            return None;
        }
        let text: String = String::from_utf8_lossy(&listed.stdout)
            .to_lowercase()
            .chars()
            .filter(|character| !character.is_whitespace())
            .collect();
        Some(text.contains(&sha1.to_lowercase()))
    }
    #[cfg(not(windows))]
    {
        let _ = sha1;
        None
    }
}

/// Install the root that was shown, from the certificate written next to the app.
pub fn install(root: &Root, directory: &Path) -> Result<PathBuf, String> {
    let path = write_certificate(root, directory)?;
    let target = path.to_str().ok_or("the certificate path is not text")?.to_string();
    run_elevated(&["-addstore".to_string(), "-f".to_string(), "Root".to_string(), target])?;
    Ok(path)
}

/// Take the same certificate out again.
pub fn remove(sha1: &str) -> Result<(), String> {
    run_elevated(&["-delstore".to_string(), "Root".to_string(), sha1.to_string()])
}

/// The file `certutil` is given, and the file a person can install by hand if elevation is refused.
fn write_certificate(root: &Root, directory: &Path) -> Result<PathBuf, String> {
    std::fs::create_dir_all(directory).map_err(|e| format!("could not create {}: {e}", directory.display()))?;
    let path = directory.join("clinic-local-ca.crt");
    std::fs::write(&path, root.pem.as_bytes()).map_err(|e| format!("could not write {}: {e}", path.display()))?;
    Ok(path)
}

/// `certutil` with the arguments it was given, run elevated.
///
/// Elevation is the operating system's, through `Start-Process -Verb RunAs`: the consent prompt a clinic sees is Windows', not a box this app
/// draws and then ignores. `-Wait -PassThru` is what makes the exit code reachable, so a refusal is reported as a refusal instead of a success.
fn run_elevated(args: &[String]) -> Result<(), String> {
    #[cfg(not(windows))]
    {
        // Built and then refused: the command line is the part that can be wrong on any platform, so it is constructed here too rather than only
        // on the one platform that runs it. What is Windows-only is the elevation, not the arguments.
        elevated_certutil(args)?;
        Err("installing a certificate into this machine's trust store is a Windows step, and this build is not running on Windows".to_string())
    }
    #[cfg(windows)]
    {
        let (program, argv) = elevated_certutil(args)?;
        let output = run(&program, &argv)?;
        let code = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if output.status.success() && code == "0" {
            return Ok(());
        }
        Err(format!(
            "certutil did not complete (exit code {}): the certificate is unchanged",
            if code.is_empty() { output.status.to_string() } else { code }
        ))
    }
}

/// The elevated command, as (program, arguments). Pure, so the arguments can be asserted on a machine with no Windows on it; the part this
/// sandbox cannot check is the elevation itself, not the command line.
pub fn elevated_certutil(args: &[String]) -> Result<(String, Vec<String>), String> {
    if let Some(bad) = args.iter().find(|arg| arg.contains('\'') || arg.contains('"') || arg.contains('\n') || arg.contains('\r')) {
        return Err(format!("an argument contains a character this command cannot carry: {bad}"));
    }
    // Each element carries its own double quotes, so `Start-Process` joins them into a command line in which a path with a space is still one
    // argument. Without them the array element is one string here and two arguments in the child, which is what a data folder under a profile
    // name with a space in it looks like.
    let list = args.iter().map(|arg| format!("'\"{arg}\"'")).collect::<Vec<_>>().join(",");
    let script = format!(
        "Start-Process -FilePath 'certutil.exe' -ArgumentList {list} -Verb RunAs -Wait -PassThru | Select-Object -ExpandProperty ExitCode"
    );
    Ok((
        "powershell".to_string(),
        vec!["-NoProfile".to_string(), "-NonInteractive".to_string(), "-Command".to_string(), script],
    ))
}

#[cfg(windows)]
fn run(program: &str, args: &[String]) -> Result<std::process::Output, String> {
    std::process::Command::new(program)
        .args(args)
        .output()
        .map_err(|e| format!("could not run {program}: {e}"))
}

/// The one TLS configuration in this build: a client that accepts the certificate it is about to be asked to trust.
///
/// `ClientConfig::builder` is deprecated in current rustls in favour of `builder_with_provider`, which asks the caller to name a crypto provider.
/// This crate compiles exactly one in (`ring`), so naming it again would be a second place to keep in step, and the deprecation's reason - a
/// post-quantum default - is not a property this one request depends on. The allowance is on this function and nowhere else, so any other
/// deprecated call in the file still fails the build.
#[allow(deprecated)]
fn client_config() -> rustls::ClientConfig {
    rustls::ClientConfig::builder()
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(AcceptAnyCertificate))
        .with_no_client_auth()
}

/// One HTTPS GET, and the body it answered with.
fn https_get(host: &str, port: u16, request: &str) -> Result<Vec<u8>, String> {
    let config = client_config();
    let name = rustls::pki_types::ServerName::try_from(host.to_string()).map_err(|e| format!("{host} is not a server name: {e}"))?;
    let connection = rustls::ClientConnection::new(Arc::new(config), name).map_err(|e| format!("could not start TLS: {e}"))?;
    let stream = connect(host, port)?;
    let mut tls = rustls::StreamOwned::new(connection, stream);
    tls.write_all(request.as_bytes()).map_err(|e| format!("could not send the request: {e}"))?;
    tls.flush().map_err(|e| format!("could not send the request: {e}"))?;
    let mut raw = Vec::new();
    tls.read_to_end(&mut raw).map_err(|e| format!("the server stopped before it answered: {e}"))?;
    parse_response(&raw)
}

fn connect(host: &str, port: u16) -> Result<TcpStream, String> {
    let addresses = resolve_within(host, port)?;
    let mut last = format!("{host} did not resolve to an address");
    for address in addresses {
        match TcpStream::connect_timeout(&address, CONNECT_TIMEOUT) {
            Ok(stream) => {
                stream.set_read_timeout(Some(IO_TIMEOUT)).map_err(|e| format!("could not set a read timeout: {e}"))?;
                stream.set_write_timeout(Some(IO_TIMEOUT)).map_err(|e| format!("could not set a write timeout: {e}"))?;
                return Ok(stream);
            }
            Err(error) => last = format!("could not reach {address}: {error}"),
        }
    }
    Err(last)
}

/// Resolve a name, but not forever.
///
/// The work happens on a thread of its own because the standard library offers no timeout for it, and the wait is bounded so a machine whose
/// resolver is unreachable gets an answer - "resolving took longer than 3s" - rather than a page that never finishes loading.
fn resolve_within(host: &str, port: u16) -> Result<Vec<std::net::SocketAddr>, String> {
    let (sender, receiver) = std::sync::mpsc::channel();
    let name = host.to_string();
    std::thread::spawn(move || {
        let resolved = (name.as_str(), port)
            .to_socket_addrs()
            .map(|addresses| addresses.collect::<Vec<_>>())
            .map_err(|error| error.to_string());
        let _ = sender.send(resolved);
    });
    match receiver.recv_timeout(RESOLVE_TIMEOUT) {
        Ok(Ok(addresses)) if !addresses.is_empty() => Ok(addresses),
        Ok(Ok(_)) => Err(format!("{host} did not resolve to an address")),
        Ok(Err(error)) => Err(format!("could not resolve {host}: {error}")),
        Err(_) => Err(format!("resolving {host} took longer than {}s", RESOLVE_TIMEOUT.as_secs())),
    }
}

/// The certificate accepted for one request, to the one address this build opens, for one path.
///
/// It exists so the root can be read from a server that is not trusted yet - which is the situation the page is for. It is not used to decide
/// anything: the bytes it lets through are fingerprinted and shown, and the install happens from the click that follows.
#[derive(Debug)]
struct AcceptAnyCertificate;

impl rustls::client::danger::ServerCertVerifier for AcceptAnyCertificate {
    fn verify_server_cert(
        &self,
        _end_entity: &rustls::pki_types::CertificateDer<'_>,
        _intermediates: &[rustls::pki_types::CertificateDer<'_>],
        _server_name: &rustls::pki_types::ServerName<'_>,
        _ocsp_response: &[u8],
        _now: rustls::pki_types::UnixTime,
    ) -> Result<rustls::client::danger::ServerCertVerified, rustls::Error> {
        Ok(rustls::client::danger::ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        _message: &[u8],
        _certificate: &rustls::pki_types::CertificateDer<'_>,
        _signature: &rustls::DigitallySignedStruct,
    ) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        Ok(rustls::client::danger::HandshakeSignatureValid::assertion())
    }

    fn verify_tls13_signature(
        &self,
        _message: &[u8],
        _certificate: &rustls::pki_types::CertificateDer<'_>,
        _signature: &rustls::DigitallySignedStruct,
    ) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        Ok(rustls::client::danger::HandshakeSignatureValid::assertion())
    }

    /// The signature algorithms this client will accept from the server.
    ///
    /// Spelled out rather than taken from the crypto provider: the provider's accessor is deprecated in current rustls (for a post-quantum
    /// default this crate does not use), and what a server has to sign with here is a short, stable list. Everything a local Caddy issues is in it.
    fn supported_verify_schemes(&self) -> Vec<rustls::SignatureScheme> {
        vec![
            rustls::SignatureScheme::ECDSA_NISTP256_SHA256,
            rustls::SignatureScheme::ECDSA_NISTP384_SHA384,
            rustls::SignatureScheme::ED25519,
            rustls::SignatureScheme::RSA_PSS_SHA256,
            rustls::SignatureScheme::RSA_PSS_SHA384,
            rustls::SignatureScheme::RSA_PSS_SHA512,
            rustls::SignatureScheme::RSA_PKCS1_SHA256,
            rustls::SignatureScheme::RSA_PKCS1_SHA384,
            rustls::SignatureScheme::RSA_PKCS1_SHA512,
        ]
    }
}

/// The body of a one-shot HTTP/1.1 answer, or the reason there is none.
///
/// Both framings a server can choose are handled, because the alternative is a parser that works against today's Caddy and silently returns a
/// truncated certificate against another: `Content-Length`, and `Transfer-Encoding: chunked`.
pub fn parse_response(raw: &[u8]) -> Result<Vec<u8>, String> {
    let split = raw
        .windows(4)
        .position(|window| window == b"\r\n\r\n")
        .ok_or("the answer had no header block")?;
    let head = String::from_utf8_lossy(&raw[..split]).to_string();
    let body = &raw[split + 4..];
    let mut lines = head.split("\r\n");
    let status = lines.next().unwrap_or_default().to_string();
    if status.split_whitespace().nth(1) != Some("200") {
        return Err(format!("the server answered {status:?} for {ROOT_PATH}"));
    }
    let mut chunked = false;
    let mut length: Option<usize> = None;
    for line in lines {
        let Some((name, value)) = line.split_once(':') else { continue };
        let name = name.trim().to_ascii_lowercase();
        let value = value.trim();
        if name == "transfer-encoding" && value.to_ascii_lowercase().contains("chunked") {
            chunked = true;
        }
        if name == "content-length" {
            length = value.parse().ok();
        }
    }
    if chunked {
        return dechunk(body);
    }
    Ok(match length {
        Some(declared) if declared <= body.len() => body[..declared].to_vec(),
        _ => body.to_vec(),
    })
}

fn dechunk(body: &[u8]) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    let mut rest = body;
    loop {
        let end = rest.windows(2).position(|window| window == b"\r\n").ok_or("a chunk header was cut short")?;
        let header = std::str::from_utf8(&rest[..end]).map_err(|_| "a chunk header was not text".to_string())?;
        let size_text = header.split(';').next().unwrap_or_default().trim();
        let size = usize::from_str_radix(size_text, 16).map_err(|_| format!("a chunk size was not hexadecimal: {size_text:?}"))?;
        rest = &rest[end + 2..];
        if size == 0 {
            return Ok(out);
        }
        if rest.len() < size + 2 {
            return Err("a chunk was cut short".to_string());
        }
        out.extend_from_slice(&rest[..size]);
        rest = &rest[size + 2..];
    }
}

/// The DER inside a PEM certificate, refusing anything that is not one.
///
/// The refusal matters more than the decode: this is the bytes that will be handed to the trust store, so a page that said "the server answered
/// something that is not a certificate" is the outcome wanted, not a digest of an error page.
pub fn decode_pem(pem: &str) -> Result<Vec<u8>, String> {
    const BEGIN: &str = "-----BEGIN CERTIFICATE-----";
    const END: &str = "-----END CERTIFICATE-----";
    let start = pem.find(BEGIN).ok_or("the server's answer is not a certificate: it has no BEGIN line")? + BEGIN.len();
    let end = pem[start..].find(END).ok_or("the server's answer is not a certificate: it has no END line")? + start;
    let body: String = pem[start..end].chars().filter(|character| !character.is_whitespace()).collect();
    if body.is_empty() {
        return Err("the certificate has no body".to_string());
    }
    use base64::Engine as _;
    let der = base64::engine::general_purpose::STANDARD
        .decode(body.as_bytes())
        .map_err(|error| format!("the certificate body is not base64: {error}"))?;
    if der.first() != Some(&0x30) {
        return Err("the certificate body is not DER: it does not start with a SEQUENCE".to_string());
    }
    Ok(der)
}

/// SHA-256, uppercase hex with colons: the form on screen, and the form `trust-root.sh` prints on the server.
pub fn fingerprint(der: &[u8]) -> String {
    use sha2::Digest as _;
    sha2::Sha256::digest(der).iter().map(|byte| format!("{byte:02X}")).collect::<Vec<_>>().join(":")
}

/// SHA-1, uppercase hex: the thumbprint `certutil` addresses a store entry by.
pub fn thumbprint(der: &[u8]) -> String {
    use sha2::Digest as _;
    sha1::Sha1::digest(der).iter().map(|byte| format!("{byte:02X}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pem_of(der: &[u8]) -> String {
        use base64::Engine as _;
        let body = base64::engine::general_purpose::STANDARD.encode(der);
        format!("-----BEGIN CERTIFICATE-----\n{body}\n-----END CERTIFICATE-----\n")
    }

    #[test]
    fn a_certificate_round_trips_through_pem() {
        let der = [0x30u8, 0x03, 0x02, 0x01, 0x00];
        assert_eq!(decode_pem(&pem_of(&der)).unwrap(), der);
    }

    #[test]
    fn text_that_is_not_a_certificate_is_refused_rather_than_hashed() {
        assert!(decode_pem("<html>not found</html>").is_err());
        assert!(decode_pem("-----BEGIN CERTIFICATE-----\n-----END CERTIFICATE-----\n").is_err());
        // A body that decodes but is not DER: base64 of "hello".
        assert!(decode_pem("-----BEGIN CERTIFICATE-----\naGVsbG8=\n-----END CERTIFICATE-----\n").is_err());
    }

    #[test]
    fn the_digests_are_the_ones_the_page_and_the_store_use() {
        // Known values for the empty input, so the formatting is asserted rather than described.
        assert_eq!(fingerprint(b""), "E3:B0:C4:42:98:FC:1C:14:9A:FB:F4:C8:99:6F:B9:24:27:AE:41:E4:64:9B:93:4C:A4:95:99:1B:78:52:B8:55");
        assert_eq!(thumbprint(b""), "DA39A3EE5E6B4B0D3255BFEF95601890AFD80709");
    }

    #[test]
    fn a_content_length_answer_is_cut_to_its_length() {
        let raw = b"HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nhello and more";
        assert_eq!(parse_response(raw).unwrap(), b"hello");
    }

    #[test]
    fn a_chunked_answer_is_put_back_together() {
        let raw = b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n6\r\n world\r\n0\r\n\r\n";
        assert_eq!(parse_response(raw).unwrap(), b"hello world");
    }

    #[test]
    fn anything_but_200_is_a_reason_not_a_certificate() {
        let raw = b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n";
        assert!(parse_response(raw).unwrap_err().contains("404"));
        assert!(parse_response(b"not http at all").is_err());
    }

    #[test]
    fn the_elevated_command_carries_the_arguments_and_the_consent_prompt() {
        let args = vec!["-addstore".to_string(), "-f".to_string(), "Root".to_string(), "C:\\Users\\clinic\\clinic-local-ca.crt".to_string()];
        let (program, argv) = elevated_certutil(&args).unwrap();
        assert_eq!(program, "powershell");
        let script = argv.last().unwrap();
        assert!(script.contains("'\"-addstore\"','\"-f\"','\"Root\"','\"C:\\Users\\clinic\\clinic-local-ca.crt\"'"));
        assert!(script.contains("-Verb RunAs"));
        assert!(script.contains("-Wait"));
        // An argument that could end the quoting is refused, not escaped into a different command.
        assert!(elevated_certutil(&["-addstore".to_string(), "it's".to_string()]).is_err());
        assert!(elevated_certutil(&["-addstore".to_string(), "say \"hi\"".to_string()]).is_err());
    }

    #[test]
    fn a_path_with_a_space_reaches_certutil_as_one_argument() {
        // The shape a Windows profile makes: `C:\\Users\\Man Atef\\AppData\\...`. The quotes have to be in the element, not around the list.
        let args = vec!["-addstore".to_string(), "-f".to_string(), "Root".to_string(), "C:\\Users\\Man Atef\\clinic-local-ca.crt".to_string()];
        let (_, argv) = elevated_certutil(&args).unwrap();
        let script = argv.last().unwrap();
        assert!(script.contains("'\"C:\\Users\\Man Atef\\clinic-local-ca.crt\"'"));
        assert!(!script.contains("'C:\\Users\\Man Atef"));
    }
}
