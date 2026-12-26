//! `publira-image-processor healthcheck`, which a container runs to ask its own
//! service whether it is ready: the image has no shell and no HTTP client.

use std::io::{self, Read, Write};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, TcpStream};
use std::time::Duration;

/// How long the service is given to take the connection, and then to send each
/// part of its answer.
const TIMEOUT: Duration = Duration::from_secs(2);

/// Asks the service listening on `address` for `/readyz`.
///
/// # Errors
///
/// The service does not answer, or answers anything but `200`.
pub(crate) fn run(address: SocketAddr) -> io::Result<()> {
    let mut stream = TcpStream::connect_timeout(&reachable(address), TIMEOUT)?;
    stream.set_read_timeout(Some(TIMEOUT))?;
    stream.set_write_timeout(Some(TIMEOUT))?;
    stream.write_all(b"GET /readyz HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n")?;

    let mut status = [0; "HTTP/1.1 200 ".len()];
    stream.read_exact(&mut status)?;
    if &status == b"HTTP/1.1 200 " {
        return Ok(());
    }
    Err(io::Error::other(format!(
        "/readyz answered {:?}",
        String::from_utf8_lossy(&status)
    )))
}

/// The address to connect to for a service that listens on `address`, which
/// may be every interface.
fn reachable(mut address: SocketAddr) -> SocketAddr {
    if address.ip().is_unspecified() {
        address.set_ip(match address.ip() {
            IpAddr::V4(_) => Ipv4Addr::LOCALHOST.into(),
            IpAddr::V6(_) => Ipv6Addr::LOCALHOST.into(),
        });
    }
    address
}

#[cfg(test)]
mod tests {
    use std::net::TcpListener;
    use std::thread;

    use super::*;

    /// Runs the check against a server that gives `answer` to one request.
    fn check(answer: &'static str) -> io::Result<()> {
        let listener = TcpListener::bind("127.0.0.1:0")?;
        let address = listener.local_addr()?;
        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("a connection");
            let mut request = [0; 1024];
            let _ = stream.read(&mut request).expect("a request");
            stream.write_all(answer.as_bytes()).expect("an answer");
        });
        let result = run(address);
        server.join().expect("the server ends");
        result
    }

    #[test]
    fn only_a_200_is_ready() {
        check("HTTP/1.1 200 OK\r\n\r\n").expect("ready");
        let error = check("HTTP/1.1 503 Service Unavailable\r\n\r\n").expect_err("not ready");
        assert!(error.to_string().contains("503"), "{error}");
        check("").expect_err("no answer");
    }

    #[test]
    fn every_interface_is_asked_on_the_loopback() {
        for (listening, asked) in [
            ("0.0.0.0:8090", "127.0.0.1:8090"),
            ("[::]:8090", "[::1]:8090"),
            ("192.0.2.1:9000", "192.0.2.1:9000"),
        ] {
            let listening = listening.parse().expect("an address");
            assert_eq!(reachable(listening).to_string(), asked);
        }
    }
}
