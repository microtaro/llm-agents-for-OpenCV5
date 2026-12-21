let pending: string | null = null;

export function focusImageNext(imageId: string) {
  pending = imageId;
}

export function takeFocusImage(): string | null {
  const id = pending;
  pending = null;
  return id;
}
