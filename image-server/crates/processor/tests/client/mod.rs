//! A client that sends one request per connection, and lets a test hang up or
//! stop reading in the middle of one.

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::time::Duration;

use serde_json::Value;

/// Longer than any answer a test waits for.
const PATIENCE: Duration = Duration::from_secs(60);

pub struct Reply {
    pub status: u16,
    pub head: String,
    pub body: Vec<u8>,
}

impl Reply {
    /// The value of the header `name`, given in lower case.
    pub fn header(&self, name: &str) -> Option<&str> {
        self.head.lines().find_map(|line| {
            let (found, value) = line.split_once(':')?;
            found.eq_ignore_ascii_case(name).then(|| value.trim())
        })
    }

    /// The status and the code of an error.
    pub fn error(&self) -> (u16, String) {
        let body: Value = serde_json::from_slice(&self.body).expect("an error is JSON");
        assert!(body["message"].is_string(), "{body}");
        let code = body["code"].as_str().expect("an error has a code");
        (self.status, code.to_owned())
    }
}

pub fn get(address: SocketAddr, path: &str) -> Reply {
    let mut stream = connect(address);
    write!(
        stream,
        "GET {path} HTTP/1.1\r\nhost: test\r\nconnection: close\r\n\r\n"
    )
    .expect("the request is sent");
    reply(stream).expect("an answer")
}

pub fn convert(address: SocketAddr, query: &str, content_type: &str, body: &[u8]) -> Reply {
    reply(send(address, query, content_type, body)).expect("an answer")
}

/// Sends a conversion request, and leaves its answer to be read.
pub fn send(address: SocketAddr, query: &str, content_type: &str, body: &[u8]) -> TcpStream {
    let mut stream = connect(address);
    let head = format!(
        "POST /v1/convert?{query} HTTP/1.1\r\nhost: test\r\nconnection: close\r\n\
         content-type: {content_type}\r\ncontent-length: {}\r\n\
         traceparent: 00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01\r\n\r\n",
        body.len()
    );
    stream.write_all(head.as_bytes()).expect("the head is sent");
    stream.write_all(body).expect("the body is sent");
    stream
}

/// Sends a conversion request as `send` does, once the service holds it: it
/// asks for the body only of a request it has a place for.
pub fn send_held(address: SocketAddr, query: &str, content_type: &str, body: &[u8]) -> TcpStream {
    const CONTINUE: &[u8] = b"HTTP/1.1 100 Continue\r\n\r\n";

    let mut stream = connect(address);
    write!(
        stream,
        "POST /v1/convert?{query} HTTP/1.1\r\nhost: test\r\nconnection: close\r\n\
         content-type: {content_type}\r\ncontent-length: {}\r\n\
         expect: 100-continue\r\n\r\n",
        body.len()
    )
    .expect("the head is sent");
    let mut answer = [0; CONTINUE.len()];
    stream.read_exact(&mut answer).expect("an answer");
    assert_eq!(answer, CONTINUE);
    stream.write_all(body).expect("the body is sent");
    stream
}

/// Reads the answer, or `None` when the connection closes without a whole one.
pub fn reply(mut stream: TcpStream) -> Option<Reply> {
    let mut bytes = Vec::new();
    stream.read_to_end(&mut bytes).ok()?;
    let end = bytes.windows(4).position(|window| window == b"\r\n\r\n")?;
    let body = bytes.split_off(end + 4);
    let head = String::from_utf8(bytes).expect("the head is text");
    let status = head.split(' ').nth(1)?.parse().ok()?;
    let reply = Reply { status, head, body };
    let length = reply.header("content-length")?.parse::<usize>().ok()?;
    (reply.body.len() == length).then_some(reply)
}

pub fn connect(address: SocketAddr) -> TcpStream {
    let stream = TcpStream::connect(address).expect("the service listens");
    stream.set_read_timeout(Some(PATIENCE)).expect("a timeout");
    stream.set_write_timeout(Some(PATIENCE)).expect("a timeout");
    stream
}
