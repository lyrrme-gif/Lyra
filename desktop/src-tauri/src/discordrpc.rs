// Discord voice pill, part 1 (step J2): the "frame codec". Discord's desktop app talks to other programs on this PC through a local pipe. Every message on that pipe is one FRAME: 4 bytes "what kind of message" (the opcode), 4 bytes "how long is the text", then the text itself (JSON). This file only turns frames into bytes and bytes back into frames. It does no network and no pipe work yet (that is step J3), so it can be tested alone.
// The module is not used by the rest of the program yet, so Rust would warn "never used" for everything: this line silences that until step J3 connects it.
#![allow(dead_code)]

// The kinds of message (opcodes) Discord's pipe knows. HANDSHAKE is the first message we send ("hello, this is my application id").
pub const OP_HANDSHAKE: u32 = 0;
// A normal message: a command we send, or an answer / event Discord sends.
pub const OP_FRAME: u32 = 1;
// Discord closes the connection (it sends this with a reason).
pub const OP_CLOSE: u32 = 2;
// Discord asks "are you alive?" ...
pub const OP_PING: u32 = 3;
// ... and we answer with the same text.
pub const OP_PONG: u32 = 4;

// The biggest text we accept in one frame (1 MB). A broken or hostile length number can then never make us reserve gigabytes of memory.
const MAX_PAYLOAD: usize = 1024 * 1024;

// Build the bytes of one frame: opcode, length, text.
pub fn encode_frame(op: u32, json: &str) -> Vec<u8> {
    // The text as raw bytes (UTF-8).
    let body = json.as_bytes();
    // A box for the answer, with room reserved for the 8 header bytes plus the text.
    let mut out = Vec::with_capacity(8 + body.len());
    // First 4 bytes: the opcode, "little endian" (the smallest byte first, the way Windows and Discord write numbers).
    out.extend_from_slice(&op.to_le_bytes());
    // Next 4 bytes: how many bytes of text follow, written the same way.
    out.extend_from_slice(&(body.len() as u32).to_le_bytes());
    // Then the text itself.
    out.extend_from_slice(body);
    // Hand the finished bytes back.
    out
}

// What decoding one frame can answer.
#[derive(Debug, PartialEq)]
pub enum Decoded {
    // Not enough bytes yet (the rest of the frame is still on its way): read more from the pipe and try again.
    NeedMore,
    // The length number is absurd (bigger than MAX_PAYLOAD): the connection is broken, drop it.
    TooBig,
    // A whole frame: its opcode, its text, and how many bytes of the buffer it used (so the caller can throw those away and look for the next frame).
    Frame { op: u32, json: String, used: usize },
}

// Try to read ONE frame from the start of "buf" (the bytes received so far).
pub fn decode_frame(buf: &[u8]) -> Decoded {
    // The header is 8 bytes. With fewer, we cannot even know the length yet.
    if buf.len() < 8 {
        return Decoded::NeedMore;
    }
    // The first 4 bytes are the opcode (copied into a small array, then read as a number).
    let op = u32::from_le_bytes([buf[0], buf[1], buf[2], buf[3]]);
    // The next 4 bytes are the length of the text.
    let len = u32::from_le_bytes([buf[4], buf[5], buf[6], buf[7]]) as usize;
    // A length bigger than our limit means something is wrong: refuse it.
    if len > MAX_PAYLOAD {
        return Decoded::TooBig;
    }
    // The whole frame is the 8 header bytes plus the text. If the buffer is shorter, wait for more bytes.
    if buf.len() < 8 + len {
        return Decoded::NeedMore;
    }
    // Cut the text out and turn it into a String. "lossy" means a broken character becomes a "?" sign instead of an error, so one odd byte never kills the connection.
    let json = String::from_utf8_lossy(&buf[8..8 + len]).into_owned();
    // Give back the frame and how many bytes it used.
    Decoded::Frame { op, json, used: 8 + len }
}

// ---- Step J3 part 1: talking to the pipe (Windows only, like the whole project). ----

// The file tools we need: File to hold the open pipe, OpenOptions to open it for reading and writing, Read and Write for the bytes.
use std::fs::{File, OpenOptions};
use std::io::{Read, Write};

// Discord's pipes are called discord-ipc-0, discord-ipc-1 ... up to 9 (the number is higher when another Discord program already took the earlier one). We try them one by one and take the first that opens.
pub fn open_pipe() -> Option<File> {
    // Go through the ten possible numbers.
    for n in 0..10 {
        // The Windows address of that pipe.
        let path = format!(r"\\.\pipe\discord-ipc-{}", n);
        // Open it for reading AND writing. If Discord is not running, or the number is not used, this fails and we try the next number.
        if let Ok(file) = OpenOptions::new().read(true).write(true).open(&path) {
            // The first one that opens is ours.
            return Some(file);
        }
    }
    // None of the ten opened: Discord is not running (or not logged in).
    None
}

// Send one frame (opcode + text) into the pipe.
pub fn send_frame(pipe: &mut File, op: u32, json: &str) -> std::io::Result<()> {
    // Turn it into bytes with the codec above and write all of them.
    pipe.write_all(&encode_frame(op, json))
}

// Windows' own "is there anything to read in this pipe?" question. Declared by hand so no extra crate is needed. Returns 0 (false) when the pipe is broken.
extern "system" {
    // handle = the pipe; the three pointers we do not need are passed as null; "available" receives the number of waiting bytes.
    fn PeekNamedPipe(handle: *mut std::ffi::c_void, buffer: *mut u8, size: u32, read: *mut u32, available: *mut u32, left: *mut u32) -> i32;
}

// Sleep in short steps until the pipe holds at least one byte, then say how many. An Err means the pipe broke (Discord closed or quit).
fn wait_for_bytes(pipe: &File) -> Result<usize, String> {
    // Windows needs the raw handle of the open pipe.
    use std::os::windows::io::AsRawHandle;
    // Look again and again.
    loop {
        // Where Windows writes the answer.
        let mut available: u32 = 0;
        // Ask. Nothing is read or removed by this question.
        let ok = unsafe { PeekNamedPipe(pipe.as_raw_handle(), std::ptr::null_mut(), 0, std::ptr::null_mut(), &mut available, std::ptr::null_mut()) };
        // 0 = the question failed = the pipe is closed.
        if ok == 0 {
            return Err("pipe closed".to_string());
        }
        // Something is waiting: go and read it.
        if available > 0 {
            return Ok(available as usize);
        }
        // Nothing yet: rest 10 ms (writes can go through in this gap), then ask again.
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
}
// Read ONE whole frame from the pipe. "pending" keeps bytes that arrived but are not used yet (a pipe can hand over half a frame, or two at once), so the caller must keep the same box between calls.
pub fn read_frame(pipe: &mut File, pending: &mut Vec<u8>) -> Result<(u32, String), String> {
    // Keep going until one whole frame is there.
    loop {
        // Look at what we already have.
        match decode_frame(pending) {
            // A whole frame: throw away the bytes it used and hand it over.
            Decoded::Frame { op, json, used } => {
                pending.drain(..used);
                return Ok((op, json));
            }
            // A crazy length: the connection is broken.
            Decoded::TooBig => return Err("frame too big".to_string()),
            // Not enough yet: read more bytes from the pipe below.
            Decoded::NeedMore => {}
        }
        // Wait until the pipe really holds bytes. We must NOT sit inside a blocking read: a normal Windows pipe handle does one call at a time, so a waiting read would hold up every write (mute / deafen / leave) until Discord happened to send something. Same fix as Lyra's PipeTransport.
        let waiting = wait_for_bytes(pipe)?;
        // A small box for the next bytes (never bigger than what is waiting, so the read below returns at once).
        let mut chunk = [0u8; 4096];
        // Read only what is there; an error means the pipe broke.
        let got = pipe.read(&mut chunk[..waiting.min(4096)]).map_err(|e| e.to_string())?;
        // Zero bytes means Discord closed the pipe.
        if got == 0 {
            return Err("pipe closed".to_string());
        }
        // Add the new bytes behind the old ones and look again.
        pending.extend_from_slice(&chunk[..got]);
    }
}

// Is this text a usable application id? Only digits, not empty. Refusing anything else also means a typo can never break the JSON text we build for the hello.
pub fn valid_client_id(id: &str) -> bool {
    // Not empty, and every character is a digit.
    !id.is_empty() && id.chars().all(|c| c.is_ascii_digit())
}

// The hello: tell Discord which application we are (the id of the free developer app) and wait for its answer text. On success Discord answers with a READY event; a wrong id gets an error or a close.
pub fn handshake(pipe: &mut File, pending: &mut Vec<u8>, client_id: &str) -> Result<String, String> {
    // Refuse a bad id before anything is sent.
    if !valid_client_id(client_id) {
        return Err("client id must be digits only".to_string());
    }
    // Build the hello text by hand (version 1 + our id).
    let hello = format!(r#"{{"v":1,"client_id":"{}"}}"#, client_id);
    // Send it as a HANDSHAKE frame.
    send_frame(pipe, OP_HANDSHAKE, &hello).map_err(|e| e.to_string())?;
    // Wait for the first answer frame.
    let (op, json) = read_frame(pipe, pending)?;
    // Discord says goodbye with a CLOSE frame: report its text as the error.
    if op == OP_CLOSE {
        return Err(format!("Discord closed: {}", json));
    }
    // Otherwise hand the answer text back.
    Ok(json)
}
// The tests: run them with "cargo test" in src-tauri. They only exist while testing, not in the finished program.
#[cfg(test)]
mod tests {
    // Use everything from the file above.
    use super::*;

    // A frame we encode must decode back to the same opcode and text.
    #[test]
    fn round_trip() {
        // A small message like the real handshake.
        let bytes = encode_frame(OP_HANDSHAKE, r#"{"v":1,"client_id":"123"}"#);
        // The header is 8 bytes, the text is 25 bytes long.
        assert_eq!(bytes.len(), 8 + 25);
        // Decoding gives the same opcode and text back, and uses all bytes.
        assert_eq!(decode_frame(&bytes), Decoded::Frame { op: OP_HANDSHAKE, json: r#"{"v":1,"client_id":"123"}"#.to_string(), used: bytes.len() });
    }

    // The bytes must be exactly what Discord expects: opcode 1 and length 2, little endian, then "{}".
    #[test]
    fn exact_bytes() {
        // Encode an empty JSON object as a normal frame.
        let bytes = encode_frame(OP_FRAME, "{}");
        // 1,0,0,0 = opcode 1; 2,0,0,0 = length 2; then the two characters.
        assert_eq!(bytes, vec![1, 0, 0, 0, 2, 0, 0, 0, b'{', b'}']);
    }

    // Half a frame must say "wait", never crash or return rubbish.
    #[test]
    fn needs_more() {
        // Fewer than 8 bytes: no header yet.
        assert_eq!(decode_frame(&[1, 0, 0]), Decoded::NeedMore);
        // A full header that promises 5 bytes of text, but only 2 arrived.
        assert_eq!(decode_frame(&[1, 0, 0, 0, 5, 0, 0, 0, b'a', b'b']), Decoded::NeedMore);
    }

    // Two frames glued together (this happens on a pipe): decoding takes the first and says how far it got, so the caller can decode the second.
    #[test]
    fn two_frames_in_one_buffer() {
        // First frame.
        let mut buf = encode_frame(OP_FRAME, "{\"a\":1}");
        // Second frame glued behind it.
        buf.extend(encode_frame(OP_PING, "{}"));
        // The first one comes out alone.
        let first = decode_frame(&buf);
        // It used exactly its own bytes (8 header + 7 text = 15).
        assert_eq!(first, Decoded::Frame { op: OP_FRAME, json: "{\"a\":1}".to_string(), used: 15 });
        // Decoding what is left gives the second frame.
        assert_eq!(decode_frame(&buf[15..]), Decoded::Frame { op: OP_PING, json: "{}".to_string(), used: 10 });
    }

    // A crazy length number is refused instead of waiting for gigabytes.
    #[test]
    fn too_big() {
        // Opcode 1, length 0xFFFFFFFF.
        assert_eq!(decode_frame(&[1, 0, 0, 0, 255, 255, 255, 255]), Decoded::TooBig);
    }

    // A client id with letters is refused before anything is sent.
    #[test]
    fn bad_client_id_text() {
        // A real-looking id passes.
        assert!(valid_client_id("123456789012345678"));
        // Letters, quotes and empty text are refused.
        assert!(!valid_client_id("12a"));
        assert!(!valid_client_id("1\",\"x"));
        assert!(!valid_client_id(""));
    }

    // LIVE test, needs Discord running on this PC, so it is skipped unless asked: "cargo test live_pipe -- --ignored --nocapture". It opens the pipe and sends a handshake with a fake id; Discord must answer with SOMETHING (an error or a close), which proves the pipe + codec talk to the real Discord.
    #[test]
    #[ignore]
    fn live_pipe() {
        // Open the pipe (fails the test if Discord is not running).
        let mut pipe = open_pipe().expect("Discord pipe not found: is Discord running?");
        // A box for half-received bytes.
        let mut pending = Vec::new();
        // Hello with a fake id, then show what came back.
        let answer = handshake(&mut pipe, &mut pending, "111111111111111111");
        println!("handshake answer: {:?}", answer);
    }
}
