import { Directory, File, Paths } from 'expo-file-system';

// Phones: a photo waiting to upload is kept in the app's own folder (the cache folder can be
// cleared by the phone), so it survives having no signal and the app closing.

const folder = () => new Directory(Paths.document, 'photos');

/** Moves a freshly saved photo into the app's folder and returns its new address. */
export function keepOnPhone(uri: string, id: string): string {
  const dir = folder();
  dir.create({ idempotent: true, intermediates: true });
  const dest = new File(dir, `${id}.jpg`);
  if (dest.exists) dest.delete();
  const source = new File(uri);
  source.copy(dest);
  if (source.exists) source.delete();
  return dest.uri;
}

/**
 * Where a kept photo is now, or null if it's gone (an app reinstall clears the folder). An app update
 * can move the whole folder on iPhone, so the saved address is only the second place to look.
 */
export function findOnPhone(uri: string, id: string): string | null {
  const kept = new File(folder(), `${id}.jpg`);
  if (kept.exists) return kept.uri;
  try { return new File(uri).exists ? uri : null; } catch { return null; }
}

/** Once it's uploaded, the phone's copy isn't needed. */
export function removeFromPhone(uri: string): void {
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // already gone
  }
}

export function photoBytes(uri: string): Promise<ArrayBuffer> {
  return new File(uri).arrayBuffer();
}
