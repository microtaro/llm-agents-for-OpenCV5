import { t } from "@/i18n";

export const formats = ".png,.jpg,.jpeg,.bmp,.ppm,.pgm,.pbm,.pnm";
export interface Upload {
  files: File[];
  folder?: string;
}

export function imageSetName(path: string, file = true) {
  const base = path.trim().split(/[/\\]/).filter(Boolean).pop() ?? "";
  const stem = file ? base.replace(/\.[^.]+$/, "") : base;
  return Array.from(stem || base)
    .slice(0, 100)
    .join("");
}

async function collect(folder: FileSystemDirectoryEntry, images: FileSystemFileEntry[]) {
  const reader = folder.createReader();
  const children: FileSystemDirectoryEntry[] = [];
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>
      reader.readEntries(resolve, reject),
    );
    if (!batch.length) break;
    for (const item of batch) {
      if (item.name === "dataset.json" || item.name === "app.json")
        throw new Error(t("import.restore"));
      if (item.isDirectory) children.push(item as FileSystemDirectoryEntry);
      else if (
        item.isFile &&
        formats.split(",").some((ext) => item.name.toLowerCase().endsWith(ext))
      ) {
        images.push(item as FileSystemFileEntry);
        if (images.length > 1000) throw new Error(t("quick.limit"));
      }
    }
  }
  for (const child of children) await collect(child, images);
}

export async function dropSelection(data: DataTransfer): Promise<Upload> {

  const items = [...data.items]
    .filter((item) => item.kind === "file")
    .map((item) => {
      const entry = item.webkitGetAsEntry?.();
      return entry?.isDirectory ? (entry as FileSystemDirectoryEntry) : item.getAsFile();
    });
  const files: File[] = items.length ? [] : [...data.files];
  let folder: string | undefined;
  const images: FileSystemFileEntry[] = [];
  for (const item of items) {
    if (!item) continue;
    if ("isDirectory" in item) {
      if (items.length === 1) folder = item.name;
      await collect(item, images);
    } else files.push(item);
  }
  if (images.length + files.length > 1000) throw new Error(t("quick.limit"));
  images.sort((a, b) => (a.fullPath || a.name).localeCompare(b.fullPath || b.name));
  files.push(
    ...(await Promise.all(
      images.map((item) => new Promise<File>((resolve, reject) => item.file(resolve, reject))),
    )),
  );
  if (!files.length) throw new Error(t("import.empty"));
  return { files, folder };
}
