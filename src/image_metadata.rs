pub fn cleaned_image(bytes: &[u8]) -> Option<Vec<u8>> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        clean_png(bytes)
    } else if bytes.starts_with(b"\xff\xd8") {
        clean_jpeg(bytes)
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        clean_webp(bytes)
    } else {
        None
    }
}

fn clean_png(bytes: &[u8]) -> Option<Vec<u8>> {
    let mut out = bytes[..8].to_vec();
    let mut remaining = &bytes[8..];
    while !remaining.is_empty() {
        let size = u32::from_be_bytes(remaining.get(..4)?.try_into().ok()?) as usize;
        let end = size.checked_add(12)?;
        let chunk = remaining.get(..end)?;
        let kind = &chunk[4..8];
        if !matches!(kind, b"tEXt" | b"zTXt" | b"iTXt" | b"caBX") {
            out.extend_from_slice(chunk);
        }
        if kind == b"IEND" {
            return (end == remaining.len() && out.len() < bytes.len()).then_some(out);
        }
        remaining = &remaining[end..];
    }
    None
}

fn clean_jpeg(bytes: &[u8]) -> Option<Vec<u8>> {
    let mut out = bytes[..2].to_vec();
    let mut remaining = &bytes[2..];
    while remaining.first() == Some(&0xff) {
        let marker_offset = remaining.iter().position(|byte| *byte != 0xff)?;
        let marker = remaining[marker_offset];
        if matches!(marker, 0xda | 0xd9) {
            out.extend_from_slice(remaining);
            return (out.len() < bytes.len()).then_some(out);
        }
        let data = &remaining[marker_offset + 1..];
        let size = u16::from_be_bytes(data.get(..2)?.try_into().ok()?) as usize;
        let segment = data.get(2..size)?;
        let metadata = marker == 0xfe
            || (marker == 0xe1 && segment.starts_with(b"http://ns.adobe.com/xap/1.0/\0"))
            || (marker == 0xe1 && segment.starts_with(b"http://ns.adobe.com/xmp/extension/\0"))
            || (marker == 0xeb && segment.starts_with(b"JP"));
        let end = marker_offset + 1 + size;
        if !metadata {
            out.extend_from_slice(&remaining[..end]);
        }
        remaining = &remaining[end..];
    }
    None
}

fn clean_webp(bytes: &[u8]) -> Option<Vec<u8>> {
    let size = u32::from_le_bytes(bytes.get(4..8)?.try_into().ok()?) as usize;
    if size.checked_add(8)? != bytes.len() {
        return None;
    }
    let mut out = bytes[..12].to_vec();
    let mut remaining = &bytes[12..];
    let mut flags = None;
    let mut removed_xmp = false;
    while !remaining.is_empty() {
        let kind = remaining.get(..4)?;
        let size = u32::from_le_bytes(remaining.get(4..8)?.try_into().ok()?) as usize;
        let end = size.checked_add(8 + size % 2)?;
        let chunk = remaining.get(..end)?;
        match kind {
            b"XMP " => removed_xmp = true,
            b"C2PA" => {}
            _ => {
                if kind == b"VP8X" && size == 10 {
                    flags = Some(out.len() + 8);
                }
                out.extend_from_slice(chunk);
            }
        }
        remaining = &remaining[end..];
    }
    if out.len() == bytes.len() {
        return None;
    }
    if let Some(index) = flags.filter(|_| removed_xmp) {
        out[index] &= !0x04;
    }
    let new_size = (out.len() - 8) as u32;
    out[4..8].copy_from_slice(&new_size.to_le_bytes());
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png_chunk(kind: &[u8; 4], data: &[u8]) -> Vec<u8> {
        let mut chunk = (data.len() as u32).to_be_bytes().to_vec();
        chunk.extend_from_slice(kind);
        chunk.extend_from_slice(data);
        chunk.extend_from_slice(&[0; 4]); // Test chunk boundaries, independent of CRC calculation.
        chunk
    }

    #[test]
    fn png_removes_metadata_and_preserves_image_chunks() {
        let pixels = png_chunk(b"IDAT", b"pixels");
        let end = png_chunk(b"IEND", b"");
        let mut input = b"\x89PNG\r\n\x1a\n".to_vec();
        input.extend(png_chunk(b"caBX", b"credentials"));
        input.extend(png_chunk(b"iTXt", b"generated"));
        input.extend(&pixels);
        input.extend(&end);
        let expected = [b"\x89PNG\r\n\x1a\n".as_slice(), &pixels, &end].concat();
        assert_eq!(cleaned_image(&input), Some(expected));
        assert_eq!(cleaned_image(&input[..input.len() - 1]), None);
    }

    #[test]
    fn jpeg_preserves_exif_and_the_encoded_scan() {
        let exif = b"\xff\xe1\x00\x08Exif\0\0";
        let scan = b"\xff\xda\0\x02\xff\x00\xff\xd9";
        let input = [b"\xff\xd8\xff\xeb\x00\x06JPxx".as_slice(), exif, scan].concat();
        let expected = [b"\xff\xd8".as_slice(), exif, scan].concat();
        assert_eq!(cleaned_image(&input), Some(expected));
    }

    #[test]
    fn webp_clears_only_the_xmp_feature_flag() {
        let input =
            b"RIFF\x28\0\0\0WEBPVP8X\x0a\0\0\0\x14\0\0\0\0\0\0\0\0\0XMP \x01\0\0\0x\0VP8L\0\0\0\0";
        let expected = b"RIFF\x1e\0\0\0WEBPVP8X\x0a\0\0\0\x10\0\0\0\0\0\0\0\0\0VP8L\0\0\0\0";
        assert_eq!(cleaned_image(input).as_deref(), Some(expected.as_slice()));
    }
}
