// shazam_sig.rs: turns a short piece of sound into a "signature" that Shazam can recognise. No Windows and no internet in here: only maths on numbers, so it can be tested alone.
// How it works, in plain words (the steps follow the open-source SongRec program, which learned Shazam's format by looking at it):
// 1. The sound is 16000 numbers per second (mono). We take it 128 numbers at a time.
// 2. Every 128 numbers we look at the last 2048 numbers and ask "how much of each pitch is in there?" (that is the FFT, 1025 pitches from low to high).
// 3. A "peak" is a pitch that is clearly louder than the pitches around it AND louder than the same pitch a moment earlier and later. Those peaks are the song's fingerprint.
// 4. The peaks are written into Shazam's own binary format, sorted into 4 pitch bands, and the bytes are turned into text (base64) to send.

// Bring in the base64 writer (turns bytes into text) the same way icon.rs does.
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
// Pi, for the window and the FFT.
use std::f64::consts::PI;

// How many numbers the FFT looks at at once.
const FFT_SIZE: usize = 2048;
// How many pitches come out of it (0 to 1024 inclusive).
const BINS: usize = 1025;
// How many past spectra we remember (a ring: the newest one replaces the oldest). A power of two so "& 255" wraps around.
const RING: usize = 256;
// How many new numbers arrive for every FFT.
const HOP: usize = 128;

// One peak: in which FFT round it happened, how loud it was and at which (finely measured) pitch.
pub struct Peak {
    // The round number (counted from the start of the sample).
    pub pass: u32,
    // The loudness in Shazam's own units.
    pub magnitude: u16,
    // The pitch, in 1/64 of an FFT bin.
    pub bin: u16,
}

// A whole signature: how many numbers of sound it covers and the peaks of the 4 pitch bands (250-520 Hz, 520-1450 Hz, 1450-3500 Hz, 3500-5500 Hz).
pub struct Signature {
    // How many sound numbers (at 16000 per second) the signature covers.
    pub samples: u32,
    // The peaks, one list per band, in the order they happened.
    pub bands: [Vec<Peak>; 4],
}

// ---------------------------------------------------------------- FFT

// A tiny FFT (fast Fourier transform) for exactly 2048 numbers. It answers "how much of each pitch is in this sound?".
struct Fft {
    // Where each number goes first (the numbers are shuffled before the maths starts: "bit reversal").
    reverse: Vec<usize>,
    // The turning factors (cosine and sine) the maths uses.
    cos: Vec<f32>,
    sin: Vec<f32>,
}

impl Fft {
    // Prepare the shuffle order and the factors once.
    fn new() -> Fft {
        // 2048 = 2 to the power 11, so every position has 11 bits.
        let bits = FFT_SIZE.trailing_zeros();
        // For each position, its 11 bits written backwards.
        let reverse = (0..FFT_SIZE).map(|i| i.reverse_bits() >> (usize::BITS - bits)).collect();
        // The factors for half a turn around the circle (the second half is the mirror image).
        let cos = (0..FFT_SIZE / 2).map(|k| (-2.0 * PI * k as f64 / FFT_SIZE as f64).cos() as f32).collect();
        let sin = (0..FFT_SIZE / 2).map(|k| (-2.0 * PI * k as f64 / FFT_SIZE as f64).sin() as f32).collect();
        // Done.
        Fft { reverse, cos, sin }
    }

    // Do the transform in place: "re" holds the sound going in, and the real and imaginary halves of each pitch coming out ("im" must start as zeros).
    fn forward(&self, re: &mut [f32], im: &mut [f32]) {
        // Shuffle the numbers into the starting order.
        for i in 0..FFT_SIZE {
            // Swap each pair only once (when the partner comes later).
            let j = self.reverse[i];
            if j > i {
                re.swap(i, j);
                im.swap(i, j);
            }
        }
        // Combine pairs, then pairs of pairs, and so on: sizes 2, 4, 8 ... 2048.
        let mut size = 2;
        while size <= FFT_SIZE {
            // Half of the current block size.
            let half = size / 2;
            // How far apart the factors are for this block size.
            let step = FFT_SIZE / size;
            // Walk over all blocks of this size.
            let mut start = 0;
            while start < FFT_SIZE {
                // Combine the first half of the block with the second half.
                for k in 0..half {
                    // The turning factor for this position.
                    let (c, s) = (self.cos[k * step], self.sin[k * step]);
                    // The two numbers that are combined.
                    let (a, b) = (start + k, start + k + half);
                    // The second one, turned by the factor.
                    let tr = re[b] * c - im[b] * s;
                    let ti = re[b] * s + im[b] * c;
                    // The new first and second numbers.
                    re[b] = re[a] - tr;
                    im[b] = im[a] - ti;
                    re[a] += tr;
                    im[a] += ti;
                }
                // Next block.
                start += size;
            }
            // Next, bigger block size.
            size *= 2;
        }
    }
}

// ---------------------------------------------------------------- the signature maker

// The maker keeps a memory of the last sounds and spectra while the sample goes through it.
struct Maker {
    // The last 2048 sound numbers (a ring) and where the next 128 go.
    sound: Vec<i16>,
    sound_pos: usize,
    // The "window" (a soft hill from 0 up to 1 and back to 0) that the sound is multiplied with before the FFT, so its two ends do not make fake pitches.
    window: Vec<f32>,
    // The FFT and its working space.
    fft: Fft,
    re: Vec<f32>,
    im: Vec<f32>,
    // The last 256 spectra (how loud each pitch was) and where the next one goes.
    spectra: Vec<Vec<f32>>,
    spectra_pos: usize,
    // The same spectra after "spreading" (each pitch takes the loudest value of its neighbours, in pitch and in time), used to decide what is a clear peak.
    spread: Vec<Vec<f32>>,
    spread_pos: usize,
    // How many rounds are done.
    rounds: u32,
    // The result so far.
    signature: Signature,
}

impl Maker {
    // A new maker with empty memories.
    fn new(samples: u32) -> Maker {
        Maker {
            sound: vec![0; FFT_SIZE],
            sound_pos: 0,
            // The Hanning window: 0.5 - 0.5 * cos(2 * pi * (i + 1) / 2049). It starts and ends near 0 and is 1 in the middle.
            window: (0..FFT_SIZE).map(|i| (0.5 - 0.5 * (2.0 * PI * (i as f64 + 1.0) / (FFT_SIZE as f64 + 1.0)).cos()) as f32).collect(),
            fft: Fft::new(),
            re: vec![0.0; FFT_SIZE],
            im: vec![0.0; FFT_SIZE],
            spectra: vec![vec![0.0; BINS]; RING],
            spectra_pos: 0,
            spread: vec![vec![0.0; BINS]; RING],
            spread_pos: 0,
            rounds: 0,
            signature: Signature { samples, bands: [Vec::new(), Vec::new(), Vec::new(), Vec::new()] },
        }
    }

    // Step 2: take 128 new sound numbers and store how loud each pitch is in the last 2048 numbers.
    fn analyse(&mut self, chunk: &[i16]) {
        // Put the 128 new numbers into the ring.
        self.sound[self.sound_pos..self.sound_pos + HOP].copy_from_slice(chunk);
        // The next 128 go after them (wrapping round at 2048).
        self.sound_pos = (self.sound_pos + HOP) & (FFT_SIZE - 1);
        // Read the ring from the oldest number to the newest and multiply with the window.
        for i in 0..FFT_SIZE {
            self.re[i] = self.sound[(i + self.sound_pos) & (FFT_SIZE - 1)] as f32 * self.window[i];
            self.im[i] = 0.0;
        }
        // Which pitches are in it?
        self.fft.forward(&mut self.re, &mut self.im);
        // Loudness of each pitch = real squared + imaginary squared (scaled down; never exactly 0 because we take a logarithm later).
        let row = &mut self.spectra[self.spectra_pos];
        for k in 0..BINS {
            row[k] = ((self.re[k] * self.re[k] + self.im[k] * self.im[k]) / (1u32 << 17) as f32).max(0.000_000_000_1);
        }
        // The next spectrum goes in the next slot.
        self.spectra_pos = (self.spectra_pos + 1) & (RING - 1);
    }

    // Step 3a: "spread" the newest spectrum: every pitch takes the loudest of itself and its two higher neighbours, and the older spectra take the loudest of what came after them.
    fn spread_newest(&mut self) {
        // The newest spectrum (the slot before the next one).
        let newest = &self.spectra[(self.spectra_pos + RING - 1) & (RING - 1)];
        // Start from a copy of it.
        let row = &mut self.spread[self.spread_pos];
        row.copy_from_slice(newest);
        // Spread over pitch: each takes the maximum of itself and the next two (going upward, so the next ones are still the original numbers).
        for k in 0..=1022 {
            row[k] = row[k].max(row[k + 1]).max(row[k + 2]);
        }
        // Spread over time: the spectra 1, 3 and 6 rounds ago also take this one's loudness where it is bigger.
        let copy = row.clone();
        for back in [1usize, 3, 6] {
            let old = &mut self.spread[(self.spread_pos + RING - back) & (RING - 1)];
            for k in 0..BINS {
                old[k] = old[k].max(copy[k]);
            }
        }
        // The next spread spectrum goes in the next slot.
        self.spread_pos = (self.spread_pos + 1) & (RING - 1);
    }

    // Step 3b: look for peaks in the spectrum from 46 rounds ago (the spreading needs that much "future" to judge it).
    fn find_peaks(&mut self) {
        // The spectrum we judge, and the spread spectrum 49 rounds back that we compare it with.
        let judged = &self.spectra[(self.spectra_pos + RING - 46) & (RING - 1)];
        let around = &self.spread[(self.spread_pos + RING - 49) & (RING - 1)];
        // Walk over the pitches that can be peaks (not the very lowest and highest).
        for bin in 10..=1014 {
            // Loud enough to matter, and not smaller than the spread value just below it.
            if judged[bin] < 1.0 / 64.0 || judged[bin] < around[bin - 1] {
                continue;
            }
            // Louder than its neighbours in pitch (spread values at these distances).
            let mut loudest = 0.0f32;
            for offset in [-10i32, -7, -4, -3, 1, 2, 5, 8] {
                loudest = loudest.max(around[(bin as i32 + offset) as usize]);
            }
            if judged[bin] <= loudest {
                continue;
            }
            // Louder than the same pitch in other moments (spread spectra a bit before and a lot after).
            for offset in [-53i32, -45, 165, 172, 179, 186, 193, 200, 214, 221, 228, 235, 242, 249] {
                let other = &self.spread[((self.spread_pos as i32 + offset) & (RING as i32 - 1)) as usize];
                loudest = loudest.max(other[bin - 1]);
            }
            if judged[bin] <= loudest {
                continue;
            }
            // It IS a peak. Its loudness (and its two neighbours' loudness) in Shazam's units: a logarithm, stretched and shifted.
            let units = |value: f32| value.ln().max(1.0 / 64.0) * 1477.3 + 6144.0;
            let here = units(judged[bin]);
            let before = units(judged[bin - 1]);
            let after = units(judged[bin + 1]);
            // The pitch between two bins, found from how the neighbours lean (a parabola through the three points).
            let curve = here * 2.0 - before - after;
            let lean = (after - before) * 32.0 / curve;
            // Pitch in 1/64 bins.
            let fine = ((bin as i32 * 64) + lean as i32) as u16;
            // In Hertz: 16000 numbers per second, 1024 useful bins, and we multiplied by 64.
            let hertz = fine as f32 * (16000.0 / 2.0 / 1024.0 / 64.0);
            // Which band? Peaks outside 250 to 5500 Hz are thrown away.
            let band = match hertz as i32 {
                250..=519 => 0,
                520..=1449 => 1,
                1450..=3499 => 2,
                3500..=5500 => 3,
                _ => continue,
            };
            // Store it.
            self.signature.bands[band].push(Peak { pass: self.rounds - 46, magnitude: here as u16, bin: fine });
        }
    }
}

// Make the signature of 16 kHz mono sound (16000 numbers per second).
pub fn make_signature(sound: &[i16]) -> Signature {
    // The maker, told how long the sample is.
    let mut maker = Maker::new(sound.len() as u32);
    // Feed it 128 numbers at a time (a rest shorter than 128 is ignored).
    for chunk in sound.chunks_exact(HOP) {
        // Which pitches are in it now?
        maker.analyse(chunk);
        // Spread them.
        maker.spread_newest();
        // One more round done.
        maker.rounds += 1;
        // From round 46 on there is enough history to find peaks.
        if maker.rounds >= 46 {
            maker.find_peaks();
        }
    }
    // The finished signature.
    maker.signature
}

// ---------------------------------------------------------------- writing the signature

// The CRC-32 check number of some bytes (Shazam wants it in the header, so it can see the data arrived whole).
fn crc32(bytes: &[u8]) -> u32 {
    // Start with all bits on.
    let mut crc = 0xFFFF_FFFFu32;
    // Mix in every byte, bit by bit.
    for byte in bytes {
        crc ^= *byte as u32;
        for _ in 0..8 {
            // 0xEDB88320 is the standard CRC-32 recipe number.
            crc = if crc & 1 == 1 { (crc >> 1) ^ 0xEDB8_8320 } else { crc >> 1 };
        }
    }
    // Flip all bits at the end.
    !crc
}

// Add a 32-bit number to the bytes, smallest byte first (that is the order Shazam's format uses).
fn put_u32(bytes: &mut Vec<u8>, value: u32) {
    bytes.extend_from_slice(&value.to_le_bytes());
}

// The signature as Shazam's binary format: a 48-byte header, then for each band its peaks.
pub fn to_bytes(signature: &Signature) -> Vec<u8> {
    let mut out: Vec<u8> = Vec::new();
    // Header: fixed magic number, room for the check number (filled in later), room for the size (later), another magic number.
    put_u32(&mut out, 0xcafe_2580);
    put_u32(&mut out, 0);
    put_u32(&mut out, 0);
    put_u32(&mut out, 0x9411_9c00);
    // Three unused numbers.
    put_u32(&mut out, 0);
    put_u32(&mut out, 0);
    put_u32(&mut out, 0);
    // The sample rate: the number 3 means 16000 Hz, written shifted up by 27 bits.
    put_u32(&mut out, 3 << 27);
    // Two more unused numbers.
    put_u32(&mut out, 0);
    put_u32(&mut out, 0);
    // The length: the number of sound numbers plus 0.24 seconds' worth (3840).
    put_u32(&mut out, signature.samples + (16000.0f32 * 0.24) as u32);
    // A fixed number.
    put_u32(&mut out, (15 << 19) + 0x40000);
    // The start of the list of bands: a marker and the size again (filled in later).
    put_u32(&mut out, 0x4000_0000);
    put_u32(&mut out, 0);
    // Each band that has peaks, from low to high pitch.
    for (index, peaks) in signature.bands.iter().enumerate() {
        // A band with no peaks is left out completely.
        if peaks.is_empty() {
            continue;
        }
        // The peaks of this band as bytes.
        let mut data: Vec<u8> = Vec::new();
        // The round number of the last peak written.
        let mut last_pass = 0u32;
        for peak in peaks {
            // A gap of 255 rounds or more does not fit in one byte: write a "jump" (0xff) and the exact round number.
            if peak.pass - last_pass >= 255 {
                data.push(0xff);
                data.extend_from_slice(&peak.pass.to_le_bytes());
                last_pass = peak.pass;
            }
            // How many rounds after the previous peak.
            data.push((peak.pass - last_pass) as u8);
            // The loudness and the pitch, two bytes each.
            data.extend_from_slice(&peak.magnitude.to_le_bytes());
            data.extend_from_slice(&peak.bin.to_le_bytes());
            // Remember where we are.
            last_pass = peak.pass;
        }
        // The band marker (0x60030040 + band number) and how many bytes follow.
        put_u32(&mut out, 0x6003_0040 + index as u32);
        put_u32(&mut out, data.len() as u32);
        // The bytes, padded with zeros up to a multiple of 4.
        out.extend_from_slice(&data);
        for _ in 0..((4 - data.len() % 4) % 4) {
            out.push(0);
        }
    }
    // Now the two sizes are known: everything after the 48-byte header.
    let size = (out.len() - 48) as u32;
    out[8..12].copy_from_slice(&size.to_le_bytes());
    out[52..56].copy_from_slice(&size.to_le_bytes());
    // And the check number over everything after the first 8 bytes.
    let crc = crc32(&out[8..]);
    out[4..8].copy_from_slice(&crc.to_le_bytes());
    // Done.
    out
}

// The signature as the text Shazam's web address wants: a fixed start and the bytes in base64.
pub fn to_uri(signature: &Signature) -> String {
    format!("data:audio/vnd.shazam.sig;base64,{}", STANDARD.encode(to_bytes(signature)))
}

// ---------------------------------------------------------------- from any sound to 16 kHz mono

// Turn sound of any rate and any number of channels (numbers between -1 and 1, channels side by side) into 16 kHz mono 16-bit numbers.
// Each new number is the AVERAGE of the old numbers that fall in its time slot, which also removes the very high pitches that could not be kept at 16 kHz.
pub fn to_16k_mono(samples: &[f32], channels: usize, rate: u32) -> Vec<i16> {
    // Nothing to do for no sound or a broken format.
    if channels == 0 || rate == 0 {
        return Vec::new();
    }
    // First mix all channels into one.
    let mono: Vec<f32> = samples.chunks_exact(channels).map(|frame| frame.iter().sum::<f32>() / channels as f32).collect();
    // How many old numbers make one new number (for 48000 Hz it is exactly 3).
    let ratio = rate as f64 / 16000.0;
    // How many new numbers we get.
    let count = (mono.len() as f64 / ratio) as usize;
    // Build them.
    (0..count)
        .map(|j| {
            // The slot of old numbers [from, to) that belongs to the new number j.
            let from = (j as f64 * ratio) as usize;
            let to = (((j + 1) as f64 * ratio) as usize).clamp(from + 1, mono.len());
            // The average, turned into a 16-bit number (loud peaks are cut at the limits).
            let average = mono[from..to].iter().sum::<f32>() / (to - from) as f32;
            (average.clamp(-1.0, 1.0) * 32767.0) as i16
        })
        .collect()
}

// ---------------------------------------------------------------- tests

#[cfg(test)]
mod tests {
    use super::*;

    // The window must match the numbers of the reference program (first three values and the mirror image at the end).
    #[test]
    fn window_matches_the_reference() {
        let maker = Maker::new(0);
        // Values copied from SongRec's table.
        assert!((maker.window[0] - 0.000_002_350_8).abs() < 1e-9);
        assert!((maker.window[1] - 0.000_009_403_2).abs() < 1e-9);
        assert!((maker.window[2] - 0.000_021_157).abs() < 1e-8);
        // The window is symmetric: the last value equals the first.
        assert!((maker.window[2047] - maker.window[0]).abs() < 1e-9);
    }

    // A pure tone must show up in the right pitch bin of the FFT.
    #[test]
    fn fft_finds_a_tone() {
        let fft = Fft::new();
        // A sine that repeats exactly 100 times in the 2048 numbers = pitch bin 100.
        let mut re: Vec<f32> = (0..FFT_SIZE).map(|i| (2.0 * PI * 100.0 * i as f64 / FFT_SIZE as f64).sin() as f32).collect();
        let mut im = vec![0.0f32; FFT_SIZE];
        fft.forward(&mut re, &mut im);
        // The loudest bin among the first half.
        let loudest = (0..BINS).max_by(|a, b| (re[*a].powi(2) + im[*a].powi(2)).total_cmp(&(re[*b].powi(2) + im[*b].powi(2)))).unwrap();
        assert_eq!(loudest, 100);
    }

    // The written bytes must have the header Shazam expects: the magic number, the right size and a matching check number.
    #[test]
    fn bytes_have_a_correct_header() {
        // Four seconds of two changing tones, so there are peaks.
        let sound: Vec<i16> = (0..64000)
            .map(|i| {
                let t = i as f64 / 16000.0;
                let pitch = 600.0 + 400.0 * (t * 3.0).sin();
                (((2.0 * PI * pitch * t).sin() * 9000.0) + ((2.0 * PI * 2300.0 * t).sin() * 6000.0)) as i16
            })
            .collect();
        let signature = make_signature(&sound);
        // There must be some peaks somewhere.
        assert!(signature.bands.iter().map(|b| b.len()).sum::<usize>() > 0);
        let bytes = to_bytes(&signature);
        // Magic number first.
        assert_eq!(u32::from_le_bytes(bytes[0..4].try_into().unwrap()), 0xcafe_2580);
        // The size field = everything after the 48-byte header.
        assert_eq!(u32::from_le_bytes(bytes[8..12].try_into().unwrap()) as usize, bytes.len() - 48);
        // The check number matches the bytes after the first 8.
        assert_eq!(u32::from_le_bytes(bytes[4..8].try_into().unwrap()), crc32(&bytes[8..]));
        // The text version starts as Shazam wants.
        assert!(to_uri(&signature).starts_with("data:audio/vnd.shazam.sig;base64,"));
    }

    // The standard test value of CRC-32: the text "123456789" gives 0xCBF43926.
    #[test]
    fn crc_is_the_standard_one() {
        assert_eq!(crc32(b"123456789"), 0xCBF4_3926);
    }

    // 48000 Hz stereo becomes 16000 Hz mono: one third of the numbers, the loudness kept.
    #[test]
    fn resampling_keeps_length_and_level() {
        // 1 second of a constant 0.5 on both channels.
        let loud = vec![0.5f32; 48000 * 2];
        let out = to_16k_mono(&loud, 2, 48000);
        assert_eq!(out.len(), 16000);
        assert!((out[100] as i32 - 16383).abs() < 3);
    }
}
