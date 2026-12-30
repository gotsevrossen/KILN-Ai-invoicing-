// The web version has no app folder: a photo stays in the browser's memory until it uploads,
// and a closed tab loses one that hasn't. (Phones keep theirs; see photo-file.ts.)

export function keepOnPhone(uri: string): string {
  return uri;
}

export function findOnPhone(uri: string, _id: string): string | null {
  return uri;
}

export function removeFromPhone(uri: string): void {
  if (uri.startsWith('blob:')) URL.revokeObjectURL(uri);
}

export async function photoBytes(uri: string): Promise<ArrayBuffer> {
  return (await fetch(uri)).arrayBuffer();
}
