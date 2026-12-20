import { requireOptionalNativeModule } from 'expo';
import { File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat, type ImageRef } from 'expo-image-manipulator';
import { launchImageLibraryAsync } from 'expo-image-picker';

const maxBytes = 200_000;

// Only process freshly encoded JPEGs. An encoder may add an APP1 segment even
// when the picker was asked not to return EXIF. Never forward such metadata.
function stripMetadata(bytes: Uint8Array) {
  if (bytes[0] !== 255 || bytes[1] !== 216) throw new Error();
  let offset = 2, kept = 2;
  while (offset + 4 <= bytes.length && bytes[offset] === 255) {
    const marker = bytes[offset + 1];
    if (marker === 218) {
      bytes.copyWithin(kept, offset);
      return bytes.subarray(0, kept + bytes.length - offset);
    }
    const size = (bytes[offset + 2] << 8) + bytes[offset + 3];
    const next = offset + size + 2;
    if (size < 2 || next > bytes.length) throw new Error();
    if (marker !== 225 && marker !== 237 && marker !== 254) {
      bytes.copyWithin(kept, offset, next);
      kept += next - offset;
    }
    offset = next;
  }
  throw new Error();
}

async function encode(image: ImageRef, source: string, compress: number) {
  const result = await image.saveAsync({ format: SaveFormat.JPEG, compress });
  const file = new File(result.uri);
  // Both native encoders write a new UUID-named JPG in this cache directory.
  if (source === result.uri || !/^[0-9a-f-]{36}\.jpg$/i.test(file.name) ||
      file.uri !== new File(Paths.cache, 'ImageManipulator', file.name).uri) throw new Error();
  try {
    if (file.size > maxBytes) return null;
    const bytes = await file.bytes();
    const clean = stripMetadata(bytes);
    if (clean.length !== bytes.length) file.write(clean.slice());
    if (file.size !== clean.length || clean.length < 32 || clean.length > maxBytes) throw new Error();
    return await file.base64();
  } finally {
    if (file.exists) file.delete();
  }
}

export async function selectPhoto(camera = false): Promise<string | null> {
  if (camera) {
    const native = requireOptionalNativeModule<{ capture(): Promise<string | null> }>('TaejangFieldPhoto');
    if (!native) throw new Error('NO_CAMERA');
    const name = await native.capture();
    if (name === null) return null;
    if (!/^[a-f0-9-]{36}\.jpg$/i.test(name)) throw new Error('INVALID_CAPTURE');
    const file = new File(Paths.cache, 'FieldPhoto', name);
    try {
      return await preparePhoto(file.uri);
    } finally {
      if (file.exists) file.delete();
    }
  }
  try {
    const picked = await launchImageLibraryAsync({
      mediaTypes: ['images'], allowsEditing: false, allowsMultipleSelection: false, exif: false,
    });
    if (picked.canceled) return null;
    const source = picked.assets[0]?.uri;
    if (!source) throw new Error();
    return await preparePhoto(source);
  } catch {
    throw new Error('사진을 불러오지 못했습니다. 다른 사진을 선택해 주세요.');
  }
}

async function preparePhoto(source: string): Promise<string> {
  const context = ImageManipulator.manipulate(source);
  try {
    // Use the decoded orientation; the picker can report zero dimensions.
    const original = await context.renderAsync();
    const { width, height } = original;
    original.release();
    for (const [limit, quality] of [[1440, 0.82], [1080, 0.72], [768, 0.62], [512, 0.55]]) {
      const edge = Math.min(limit, Math.max(width, height));
      context.resize(width >= height ? { width: edge } : { height: edge });
      const image = await context.renderAsync();
      try {
        if (Math.max(image.width, image.height) > 1440) throw new Error();
        const jpeg = await encode(image, source, quality);
        if (jpeg) return jpeg;
      } finally {
        image.release();
      }
    }
  } finally {
    context.release();
  }
  throw new Error('사진 용량이 큽니다. 더 작은 사진을 선택해 주세요.');
}
